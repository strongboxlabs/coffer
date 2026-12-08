using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Domain.Money;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// transfer_shares (in-kind, ADR-0065). Drives the live investment-create path
/// (which runs the FIFO recompute engine) to prove the three guarantees that
/// separate a real in-kind transfer from the sell+buy mis-model it replaces:
///   1. Per-lot carry — each moved lot keeps its acquired_at + unit_cost at the
///      destination (not collapsed to a transfer-date single lot).
///   2. Zero realized gain — the source records NO realized_gains row.
///   3. Availability gate — a destination sale dated BEFORE the transfer-in
///      can't consume a not-yet-arrived inherited lot.
/// </summary>
/// <remarks>
/// Every case touching a share count or an amount runs at each <see cref="Boundary"/>
/// magnitude (engineering standards 5.2.1), through <see cref="Units"/>: a count is that
/// many of one typical share (a seven-place fraction at the large magnitude), an amount
/// scales with it, rounded at the currency's places, and a lot's cost is the amount over
/// the shares at the column's twelve places. A figure a holding stores is at the holdings
/// column's four places; a sale's cost is rounded once at the currency's.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class InKindTransferTests : DatabaseTest
{
    public InKindTransferTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> AuthedClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 12, 0, 0, DateTimeKind.Utc);

    /// <summary>The figures a test trades at one <see cref="Boundary.Position"/>.</summary>
    private sealed record Units(Boundary.Position P)
    {
        private decimal U => P.Quantity / Boundary.Typical.Quantity;

        /// <summary><paramref name="k"/> of the tests' shares as stored.</summary>
        public decimal S(decimal k) => k * U;

        /// <summary>The amount a test names as <paramref name="typical"/> at this magnitude,
        /// rounded at <paramref name="currency"/>'s places.</summary>
        public decimal Money(decimal typical, string currency = "USD") =>
            CurrencyMinorUnits.RoundAwayFromZero(typical * U, currency);

        /// <summary>A lot's per-share cost, as the lots table holds it: the amount over the
        /// shares at the column's twelve places.</summary>
        public static decimal UnitCost(decimal amount, decimal shares) =>
            Math.Round(amount / shares, Boundary.QuantityScale, MidpointRounding.AwayFromZero);

        /// <summary>A holding's basis: <paramref name="shares"/> at a lot's cost, at the
        /// holdings column's four places.</summary>
        public static decimal Held(decimal shares, decimal unitCost) =>
            Math.Round(shares * unitCost, 4, MidpointRounding.AwayFromZero);

        /// <summary>A trade of <paramref name="k"/> of the tests' shares for the amount
        /// named <paramref name="typical"/> (negative <paramref name="k"/> for a sale).</summary>
        public CreateInvestmentTransactionRequest Trade(Guid brokerage, Guid security, string action, decimal k,
            decimal typical, DateTime at, string currency = "USD")
        {
            var amount = Money(typical, currency);
            return new()
            {
                BrokerageAccountId = brokerage, Action = action, SecurityId = security,
                Shares = S(k), Price = amount / S(Math.Abs(k)), Amount = amount, PostedAt = at,
            };
        }
    }

    private static async Task<Guid> PostAsync(HttpClient client, SyntheticLedger ledger, CreateInvestmentTransactionRequest req)
    {
        var resp = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions", req);
        Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
        return (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
    }

    private static CreateInvestmentTransactionRequest Move(Guid from, Guid to, Guid security, decimal shares, DateTime at) =>
        new()
        {
            BrokerageAccountId = from, Action = "transfer_shares", SecurityId = security,
            Shares = shares, TransferAccountId = to, PostedAt = at,
        };

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Transfer_shares_carries_lots_per_lot_with_zero_realized_gain(Boundary.Position p)
    {
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source IRA");
        var dest = await ledger.AddInvestmentAccountAsync("Dest IRA");
        var sourceHoldings = source.HoldingsAccountId!.Value;
        var destHoldings = dest.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Source acquires two equal-sized lots: a cheap one (2020), then one at
        // twice the price (2022).
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 10m, 1000m, Utc(2020, 1, 1)));
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 10m, 2000m, Utc(2022, 1, 1)));
        var cheap = Units.UnitCost(u.Money(1000m), u.S(10m));
        var dear = Units.UnitCost(u.Money(2000m), u.S(10m));

        // Transfer one and a half lots' worth in-kind to the destination (2025).
        // FIFO moves the whole cheap lot + half of the dear one.
        await PostAsync(client, ledger, Move(source.Id, dest.Id, security, u.S(15m), Utc(2025, 1, 1)));

        await using var db = Db.NewDbContext();

        // Source: the unmoved half of the dear lot is left, at that lot's unit cost
        // (FIFO consumed the cheap lot + the other half of the dear one).
        var srcHolding = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == sourceHoldings && h.SecurityId == security);
        Assert.Equal(u.S(5m), srcHolding.Quantity);
        Assert.Equal(Units.Held(u.S(5m), dear), srcHolding.CostBasis);

        // Destination: the moved shares, basis = the cheap lot's whole basis + half
        // the dear lot's (carried).
        var dstHolding = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == destHoldings && h.SecurityId == security);
        Assert.Equal(u.S(15m), dstHolding.Quantity);
        Assert.Equal(Math.Round(u.S(10m) * cheap + u.S(5m) * dear, 4, MidpointRounding.AwayFromZero), dstHolding.CostBasis);
        if (p == Boundary.Typical) Assert.Equal((5m, 1000m, 15m, 2000m), (srcHolding.Quantity, srcHolding.CostBasis, dstHolding.Quantity, dstHolding.CostBasis));

        // Per-lot carry: the destination has TWO open lots with the ORIGINAL
        // acquisition dates + unit costs — not one transfer-date lot.
        var destLots = await db.Lots.AsNoTracking()
            .Where(l => !l.IsClosed && db.Holdings.Any(h =>
                h.Id == l.HoldingId && h.AccountId == destHoldings && h.SecurityId == security))
            .OrderBy(l => l.AcquiredAt)
            .ToListAsync();
        Assert.Equal(2, destLots.Count);
        Assert.Equal((Utc(2020, 1, 1), u.S(10m), cheap), (destLots[0].AcquiredAt, destLots[0].Quantity, destLots[0].UnitCost));
        Assert.Equal((Utc(2022, 1, 1), u.S(5m), dear), (destLots[1].AcquiredAt, destLots[1].Quantity, destLots[1].UnitCost));

        // Zero realized gain: a transfer is NOT a disposition.
        var realized = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        Assert.Empty(realized.Rows);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Transfer_shares_rounds_a_fractional_carried_basis_at_the_brokerages_places(Boundary.Position p)
    {
        // A lot whose basis does not divide evenly by its quantity has a high-
        // precision unit_cost (mig 152 derives unit_cost = amount / quantity), so
        // quantity × unit_cost does not fit the currency. The transfer producer
        // rounds the carried basis once at the brokerage's places, a two-place
        // currency here (ADR-0114 D15); an unrounded basis past the database's
        // three-place ceiling throws a 23514 check-constraint violation on non-round
        // values, which round-number tests never exercise.
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var destHoldings = dest.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Three shares for a round total that does not divide by three → unit_cost
        // is a repeating decimal (high precision).
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 3m, 100m, Utc(2020, 1, 1)));
        // Transfer them all in-kind: carried basis = quantity × that repeating
        // unit_cost, which falls just short of the round total → the producer
        // rounds it back to the currency's minor unit.
        var transfer = await PostAsync(client, ledger, Move(source.Id, dest.Id, security, u.S(3m), Utc(2025, 1, 1)));
        var cost = Units.UnitCost(u.Money(100m), u.S(3m));

        await using var db = Db.NewDbContext();
        var arriving = await db.TxnLegs.AsNoTracking()
            .SingleAsync(l => l.HeaderId == transfer && l.AccountId == destHoldings);
        Assert.Equal(u.Money(100m), arriving.Amount);
        Assert.Equal(CurrencyMinorUnits.RoundAwayFromZero(u.S(3m) * cost, "USD"), arriving.Amount);

        // Destination holds every share at the basis they carry.
        var dst = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == destHoldings && h.SecurityId == security);
        Assert.Equal(u.S(3m), dst.Quantity);
        Assert.Equal(Units.Held(u.S(3m), cost), dst.CostBasis);
        if (p == Boundary.Typical) Assert.Equal(100.00m, dst.CostBasis);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Inherited_lot_drives_fifo_holding_period_on_later_sale(Boundary.Position p)
    {
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var destHoldings = dest.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Source buys a lot (2019), transfers all of it to dest (2025), then dest
        // sells all of it at three times the price (2026).
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 10m, 1000m, Utc(2019, 1, 1)));
        await PostAsync(client, ledger, Move(source.Id, dest.Id, security, u.S(10m), Utc(2025, 1, 1)));
        await PostAsync(client, ledger, u.Trade(dest.Id, security, "sell", -10m, 3000m, Utc(2026, 1, 1)));

        // The sale's cost basis is the INHERITED unit cost (carried from 2019), not
        // a transfer-date market value: the gain is the proceeds less the original
        // buy's basis.
        var cost = CurrencyMinorUnits.RoundAwayFromZero(u.S(10m) * Units.UnitCost(u.Money(1000m), u.S(10m)), "USD");
        var realized = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        var row = Assert.Single(realized.Rows);
        Assert.Equal(u.Money(3000m), row.Proceeds);
        Assert.Equal(cost, row.CostBasisSold);
        Assert.Equal(u.Money(3000m) - cost, row.RealizedGain);
        if (p == Boundary.Typical) Assert.Equal((3000m, 1000m, 2000m), (row.Proceeds, row.CostBasisSold, row.RealizedGain));

        // Destination position fully closed.
        await using var db = Db.NewDbContext();
        var dstHolding = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == destHoldings && h.SecurityId == security);
        Assert.Equal(0m, dstHolding.Quantity);
        Assert.Equal(0m, dstHolding.CostBasis);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Sale_before_transfer_in_does_not_consume_unarrived_lot(Boundary.Position p)
    {
        // Availability gate (ADR-0065 D3). The destination holds its OWN lot,
        // sells some BEFORE an in-kind transfer arrives. That earlier sale must
        // consume the dest's own (already-arrived) lot — NOT the inherited lot,
        // even though the inherited lot's acquired_at is older.
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var destHoldings = dest.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Source buys a lot in 2010 (the future inherited lot — very old).
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 10m, 1000m, Utc(2010, 1, 1)));
        // Dest buys its own equal-sized lot at half that price in 2021.
        await PostAsync(client, ledger, u.Trade(dest.Id, security, "buy", 10m, 500m, Utc(2021, 1, 1)));
        // Dest sells that many shares in 2023, at a price between the two lots' —
        // BEFORE the transfer-in arrives.
        await PostAsync(client, ledger, u.Trade(dest.Id, security, "sell", -10m, 800m, Utc(2023, 1, 1)));
        // Source transfers its 2010 lot in-kind to dest in 2025.
        await PostAsync(client, ledger, Move(source.Id, dest.Id, security, u.S(10m), Utc(2025, 1, 1)));

        // Only the 2023 dest sale realizes a gain (the transfer realizes none),
        // so the ledger has exactly one realized_gains row.
        var realized = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        var row = Assert.Single(realized.Rows);
        // The 2023 sale consumed the dest's OWN cheaper lot (arrived 2021), NOT the
        // inherited dearer lot (arrived 2025), so it books a gain: the proceeds less
        // the own lot's basis. Without the availability gate it would wrongly consume
        // the older-dated 2010 lot, whose basis exceeds the proceeds → a fabricated
        // loss.
        var own = CurrencyMinorUnits.RoundAwayFromZero(u.S(10m) * Units.UnitCost(u.Money(500m), u.S(10m)), "USD");
        Assert.Equal(u.Money(800m), row.Proceeds);
        Assert.Equal(own, row.CostBasisSold);
        Assert.Equal(u.Money(800m) - own, row.RealizedGain);
        if (p == Boundary.Typical) Assert.Equal((800m, 500m, 300m), (row.Proceeds, row.CostBasisSold, row.RealizedGain));

        // After the transfer, the dest holds the inherited lot at its original basis.
        await using var db = Db.NewDbContext();
        var dstHolding = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == destHoldings && h.SecurityId == security);
        Assert.Equal(u.S(10m), dstHolding.Quantity);
        Assert.Equal(Units.Held(u.S(10m), Units.UnitCost(u.Money(1000m), u.S(10m))), dstHolding.CostBasis);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Transfer_shares_rejects_more_than_held(Boundary.Position p)
    {
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 5m, 500m, Utc(2024, 1, 1)));

        // More than the source holds.
        var resp = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/investment-transactions",
            Move(source.Id, dest.Id, security, u.S(10m), Utc(2025, 1, 1)));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Scrub_detects_and_converts_a_sell_buy_pair_to_an_in_kind_transfer(Boundary.Position p)
    {
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var sourceHoldings = source.HoldingsAccountId!.Value;
        var destHoldings = dest.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // The mis-model: source bought a lot (2020), then a 2024 in-kind transfer
        // was recorded as a sell-in-source + buy-in-dest, both at the same, higher
        // transfer-day price.
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 10m, 1000m, Utc(2020, 1, 1)));
        var sellId = await PostAsync(client, ledger, u.Trade(source.Id, security, "sell", -10m, 1500m, Utc(2024, 6, 1)));
        var buyId = await PostAsync(client, ledger, u.Trade(dest.Id, security, "buy", 10m, 1500m, Utc(2024, 6, 1)));
        var cost = Units.UnitCost(u.Money(1000m), u.S(10m));

        // The mis-model fabricates a realized gain in the source (the sale's
        // proceeds less the original basis).
        var before = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        Assert.Equal(u.Money(1500m) - CurrencyMinorUnits.RoundAwayFromZero(u.S(10m) * cost, "USD"), before.TotalRealizedGain);
        if (p == Boundary.Typical) Assert.Equal(500m, before.TotalRealizedGain);

        // Detection finds exactly this pair.
        var candidates = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .FindInKindTransferCandidatesAsync(ledger.LedgerId);
        var candidate = Assert.Single(candidates);
        Assert.Equal(sellId, candidate.SellHeaderId);
        Assert.Equal(buyId, candidate.BuyHeaderId);
        Assert.Equal(source.Id, candidate.SourceAccountId);
        Assert.Equal(dest.Id, candidate.DestAccountId);
        Assert.Equal(u.S(10m), candidate.Quantity);

        // Convert it.
        var convert = await InKindConvert.ConvertAsync(Db, ledger, sellId, buyId);
        Assert.True(convert.Ok, convert.RefusalDetail);

        await using var db = Db.NewDbContext();

        // The fabricated gain is gone (a transfer realizes nothing).
        var after = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        Assert.Empty(after.Rows);

        // Source emptied; destination holds the carried 2020 lot at its original
        // unit cost (NOT the transfer-day price).
        var src = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == sourceHoldings && h.SecurityId == security);
        Assert.Equal(0m, src.Quantity);
        var dst = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == destHoldings && h.SecurityId == security);
        Assert.Equal(u.S(10m), dst.Quantity);
        Assert.Equal(Units.Held(u.S(10m), cost), dst.CostBasis);

        var dstLot = await db.Lots.AsNoTracking()
            .Where(l => !l.IsClosed && db.Holdings.Any(h =>
                h.Id == l.HoldingId && h.AccountId == destHoldings && h.SecurityId == security))
            .SingleAsync();
        Assert.Equal(Utc(2020, 1, 1), dstLot.AcquiredAt);
        Assert.Equal(cost, dstLot.UnitCost);
        if (p == Boundary.Typical) Assert.Equal((1000m, 100m), (dst.CostBasis, dstLot.UnitCost));

        // Re-running detection finds nothing (the pair is gone).
        var none = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .FindInKindTransferCandidatesAsync(ledger.LedgerId);
        Assert.Empty(none);
    }

    /// <summary>
    /// The transfer takes the sell's entered tax date (ADR-0116), the sell being the
    /// disposal it replaces; a sell with none gives a transfer with none. The buy's is
    /// not taken.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Converting_a_pair_carries_the_sells_entered_tax_date(bool sellHasTaxDate)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        DateTime? sellTaxDate = sellHasTaxDate ? Utc(2024, 5, 30) : null;
        await PostAsync(client, ledger, new() { BrokerageAccountId = source.Id, Action = "buy", SecurityId = security, Shares = 10m, Price = 100m, PostedAt = Utc(2020, 1, 1) });
        var sellId = await PostAsync(client, ledger, new()
        {
            BrokerageAccountId = source.Id, Action = "sell", SecurityId = security, Shares = -10m, Price = 150m,
            PostedAt = Utc(2024, 6, 1), TransactedAt = sellTaxDate,
        });
        var buyId = await PostAsync(client, ledger, new()
        {
            BrokerageAccountId = dest.Id, Action = "buy", SecurityId = security, Shares = 10m, Price = 150m,
            PostedAt = Utc(2024, 6, 1), TransactedAt = Utc(2024, 5, 28),
        });

        var convert = await InKindConvert.ConvertAsync(Db, ledger, sellId, buyId);
        Assert.True(convert.Ok, convert.RefusalDetail);

        await using var db = Db.NewDbContext();
        var transfer = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.LedgerId == ledger.LedgerId && h.Action == "transfer_shares");
        Assert.Equal(Utc(2024, 6, 1), transfer.PostedAt);
        Assert.Equal(sellTaxDate, transfer.TransactedAt);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Convert_succeeds_when_both_brokerages_are_since_closed(Boundary.Position p)
    {
        // A historical in-kind correction targets transactions on accounts that
        // can be since closed (e.g. an account emptied by a transfer). The inactive-account
        // write gate must NOT block convert where every account it writes is already on
        // the sale or the buy (ADR-0065 D4 amended): nothing new lands on a closed
        // account. A normal create to an inactive brokerage still 422s — proved by
        // InactiveAccountGateTests.
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Old 401k (closed)");
        var dest = await ledger.AddInvestmentAccountAsync("Rollover IRA (closed)");
        var destHoldings = dest.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // The mis-model, recorded while the accounts were open.
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 10m, 1000m, Utc(2020, 1, 1)));
        var sellId = await PostAsync(client, ledger, u.Trade(source.Id, security, "sell", -10m, 1500m, Utc(2024, 6, 1)));
        var buyId = await PostAsync(client, ledger, u.Trade(dest.Id, security, "buy", 10m, 1500m, Utc(2024, 6, 1)));

        // Both accounts are since closed.
        await ledger.SetIsActiveAsync(source.Id, false);
        await ledger.SetIsActiveAsync(dest.Id, false);

        // Convert still succeeds; it is not refused with brokerage-inactive.
        var convert = await InKindConvert.ConvertAsync(Db, ledger, sellId, buyId);
        Assert.True(convert.Ok, convert.RefusalDetail);

        // The fabricated gain is gone and the carried lot lands at the dest at its
        // original cost.
        var after = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        Assert.Empty(after.Rows);

        await using var db = Db.NewDbContext();
        var dst = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == destHoldings && h.SecurityId == security);
        Assert.Equal(u.S(10m), dst.Quantity);
        Assert.Equal(Units.Held(u.S(10m), Units.UnitCost(u.Money(1000m), u.S(10m))), dst.CostBasis);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Transfer_carries_basis_exact_to_the_minor_unit_for_a_large_high_precision_lot(Boundary.Position p)
    {
        // Mig 180. The transfer reconstructs the carried basis as quantity ×
        // unit_cost, rounded once at the brokerage's places (ADR-0114 D15). At
        // NUMERIC(19,4) a large lot whose basis doesn't divide evenly by its quantity
        // drifts by up to quantity × 5e-5 — here a six-figure basis would be carried
        // whole units of currency short. Mig 180 widens unit_cost to NUMERIC(25,12),
        // making the carry exact to the minor unit.
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var sourceHoldings = source.HoldingsAccountId!.Value;
        var destHoldings = dest.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Bond Fund", "BDFA");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // A large share count at a per-share cost with more than 4 significant
        // decimals: basis = quantity × price, rounded at the brokerage's places.
        const decimal price = 1.371742111111m;
        var shares = u.S(90000m);
        var basis = CurrencyMinorUnits.RoundAwayFromZero(shares * price, "USD");
        await PostAsync(client, ledger, new() { BrokerageAccountId = source.Id, Action = "buy", SecurityId = security, Shares = shares, Price = price, PostedAt = Utc(2015, 1, 1) });

        await using (var db = Db.NewDbContext())
        {
            // Source basis is the exact buy leg amount (buys fold `amount` directly,
            // not via unit_cost) — the exact ground truth to carry.
            var src = await db.Holdings.AsNoTracking()
                .SingleAsync(h => h.AccountId == sourceHoldings && h.SecurityId == security);
            Assert.Equal(basis, src.CostBasis);
            if (p == Boundary.Typical) Assert.Equal(123456.79m, src.CostBasis);
        }

        // Transfer the whole lot in-kind.
        var transfer = await PostAsync(client, ledger, Move(source.Id, dest.Id, security, shares, Utc(2025, 1, 1)));

        await using (var db = Db.NewDbContext())
        {
            // Exact carry to the minor unit: the arriving leg is the source's basis.
            // Pre-mig-180 (19,4) unit_cost this came out whole units of currency short.
            var arriving = await db.TxnLegs.AsNoTracking()
                .SingleAsync(l => l.HeaderId == transfer && l.AccountId == destHoldings);
            Assert.Equal(basis, arriving.Amount);
            var dst = await db.Holdings.AsNoTracking()
                .SingleAsync(h => h.AccountId == destHoldings && h.SecurityId == security);
            Assert.Equal(shares, dst.Quantity);
            // The holding keeps the shares at the carried cost, at its column's four
            // places: within half a minor unit of the basis carried.
            Assert.Equal(Units.Held(shares, Units.UnitCost(basis, shares)), dst.CostBasis);
            Assert.InRange(dst.CostBasis - basis, -0.005m, 0.005m);
            if (p == Boundary.Typical) Assert.Equal(123456.79m, dst.CostBasis);
        }
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Transfer_shares_rejects_same_account(Boundary.Position p)
    {
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 1m, 100m, Utc(2024, 1, 1)));
        // To the account it leaves.
        var resp = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/investment-transactions",
            Move(source.Id, source.Id, security, u.S(1m), Utc(2025, 1, 1)));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Convert_carries_basis_with_multilot_source_and_a_later_dest_sale(Boundary.Position p)
    {
        // The shape this pins: a multi-lot source, the in-kind move recorded as
        // sell(source)+buy(dest) same day/qty, THEN a later dividend buy in the
        // destination, THEN a destination sale that disposes MORE than was
        // transferred. A correct convert carries the source's basis to the
        // destination, so the later sale nets roughly zero realized gain. A convert
        // that carries roughly zero basis makes the later sale show a large phantom
        // gain.
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var security = await ledger.AddSecurityAsync("Conv Fund", "CNV");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Source accumulates two lots at one price: a large one and a top-up a
        // tenth its size.
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 5000m, 50000m, Utc(2025, 2, 10)));
        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 500m, 5000m, Utc(2025, 5, 5)));
        // Later: the in-kind move, mis-recorded as sell(source) + buy(dest) on one day.
        var sellId = await PostAsync(client, ledger, u.Trade(source.Id, security, "sell", -5500m, 55000m, Utc(2025, 11, 12)));
        var buyId = await PostAsync(client, ledger, u.Trade(dest.Id, security, "buy", 5500m, 55000m, Utc(2025, 11, 12)));
        // After the move: a small dividend reinvest in the destination, at the same price.
        await PostAsync(client, ledger, u.Trade(dest.Id, security, "buy", 50m, 500m, Utc(2025, 12, 1)));
        // After the reinvest: sell the WHOLE destination position (the transferred
        // shares plus the reinvest), still at the same price.
        await PostAsync(client, ledger, u.Trade(dest.Id, security, "sell", -5550m, 55500m, Utc(2025, 12, 8)));

        // Every trade is at one price, so each sale's proceeds are its cost but for the
        // rounding of each figure at the currency's places: within the position's
        // tolerance per sale. A phantom gain would be the size of a whole basis.
        var before = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        Assert.InRange(before.TotalRealizedGain!.Value, -2m * p.Tolerance, 2m * p.Tolerance);

        // Convert the mis-recorded pair into a true in-kind transfer.
        var convert = await InKindConvert.ConvertAsync(Db, ledger, sellId, buyId);
        Assert.True(convert.Ok, convert.RefusalDetail);

        // A correct convert carries the source's whole basis to the destination, so
        // the destination sale still nets roughly zero. Carrying the basis onto lots
        // but leaving the destination's FIFO/realized rebuild stale (lots created
        // after the recompute fired) would make the sale oversell and book a phantom
        // gain the size of the whole transferred basis.
        var after = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        Assert.InRange(after.TotalRealizedGain!.Value, -p.Tolerance, p.Tolerance);
        if (p == Boundary.Typical) Assert.Equal((0m, 0m), (before.TotalRealizedGain, after.TotalRealizedGain));

        // And the destination is internally consistent (no stranded open lots):
        // fully sold, zero remaining quantity + basis.
        await using var db = Db.NewDbContext();
        var destHolding = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == dest.HoldingsAccountId!.Value && h.SecurityId == security);
        Assert.Equal(0m, destHolding.Quantity);
        Assert.Equal(0m, Math.Round(destHolding.CostBasis, 2));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Candidates_leave_out_a_pair_whose_brokerages_are_in_different_currencies(Boundary.Position p)
    {
        // ADR-0114 D13, ADR-0065 D4. One sale in a brokerage, and a buy of the same
        // security, day and quantity in each of two others: one in the sale's currency,
        // which is offered (the anchor), and one in another currency, which is not.
        var u = new Units(p);
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source", currencyCode: "USD");
        var sameCurrency = await ledger.AddInvestmentAccountAsync("Dest A", currencyCode: "USD");
        var otherCurrency = await ledger.AddInvestmentAccountAsync("Dest B", currencyCode: "EUR");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        await PostAsync(client, ledger, u.Trade(source.Id, security, "buy", 10m, 1000m, Utc(2020, 1, 1)));
        var sellId = await PostAsync(client, ledger, u.Trade(source.Id, security, "sell", -10m, 1500m, Utc(2024, 6, 1)));
        var sameBuyId = await PostAsync(client, ledger, u.Trade(sameCurrency.Id, security, "buy", 10m, 1500m, Utc(2024, 6, 1)));
        await PostAsync(client, ledger, u.Trade(otherCurrency.Id, security, "buy", 10m, 1400m, Utc(2024, 6, 1), "EUR"));

        var candidates = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .FindInKindTransferCandidatesAsync(ledger.LedgerId);

        var candidate = Assert.Single(candidates);
        Assert.Equal(sellId, candidate.SellHeaderId);
        Assert.Equal(sameBuyId, candidate.BuyHeaderId);
        Assert.Equal(sameCurrency.Id, candidate.DestAccountId);
    }

    /// <summary>
    /// A transfer of shares that takes several lots is one row of every share it moves, on
    /// both registers and in the MCP activity feed, at the moved lots' weighted average
    /// cost: not the first lot's slice (each slice is a leg of its own). Over every
    /// boundary magnitude (engineering standards 5.2.1): at
    /// <see cref="Boundary.LargeFractional"/> the counts are fractional and each slice's
    /// price is its lot's twelve-place unit cost.
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_multi_lot_transfer_shows_its_total_shares_at_their_average_cost(Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Three lots at three costs; the transfer takes the first two whole and half of
        // the third, so it is three slices.
        await PostAsync(client, ledger, new() { BrokerageAccountId = source.Id, Action = "buy", SecurityId = security, Shares = p.Quantity, Price = p.BuyPrice, PostedAt = Utc(2020, 1, 1) });
        await PostAsync(client, ledger, new() { BrokerageAccountId = source.Id, Action = "buy", SecurityId = security, Shares = p.Quantity, Price = p.BuyPrice * 2m, PostedAt = Utc(2021, 1, 1) });
        await PostAsync(client, ledger, new() { BrokerageAccountId = source.Id, Action = "buy", SecurityId = security, Shares = p.Quantity, Price = p.BuyPrice * 4m, PostedAt = Utc(2022, 1, 1) });
        var moved = p.Quantity * 2.5m;
        var transfer = await PostAsync(client, ledger, Move(source.Id, dest.Id, security, moved, Utc(2025, 1, 1)));

        var average = await AverageOfSlicesAsync(transfer, moved, slices: 3);
        if (p == Boundary.Typical)
            // (10 x 180 + 10 x 360 + 5 x 720) / 25 = 360: the rule, worked by hand once.
            Assert.Equal(360m, average);

        await AssertShowsTotalAtAverageAsync(client, ledger, source.Id, dest.Id, transfer, moved, average);
    }

    /// <summary>
    /// The same, over the shapes a transfer must handle (<see cref="TransferShapes"/>): a
    /// transfer of every share of 1, 11 or 99 three-place lots at twelve-place prices,
    /// including one whose counts summed as doubles miss their sum and one whose counts
    /// leave a residue subtracted one by one as doubles.
    /// </summary>
    [Theory]
    [MemberData(nameof(TransferShapes.LotShapes), MemberType = typeof(TransferShapes))]
    public async Task A_transfer_of_a_real_shape_shows_its_total_shares_at_their_average_cost(TransferShapes.Shape shape)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var sourceHoldings = source.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        await ledger.AddHoldingAsync(sourceHoldings, security, quantity: 0m, costBasis: 0m);
        for (var i = 0; i < shape.Lots.Count; i++)
        {
            var (quantity, price) = shape.Lots[i];
            await ledger.AddInvestmentBuyAsync(source.Id, sourceHoldings, security, quantity, price, Utc(2015, 1, 1).AddDays(7 * i));
        }
        await ledger.RecomputeHoldingsAsync();

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var transfer = await PostAsync(client, ledger, Move(source.Id, dest.Id, security, shape.Shares, Utc(2026, 5, 15)));

        var average = await AverageOfSlicesAsync(transfer, shape.Shares, slices: shape.Lots.Count);
        await AssertShowsTotalAtAverageAsync(client, ledger, source.Id, dest.Id, transfer, shape.Shares, average);
    }

    /// <summary>The arriving slices' own shares and prices, as stored: the average is
    /// theirs, weighted by shares, at the 12 places of the unit_price column.</summary>
    private async Task<decimal> AverageOfSlicesAsync(Guid transfer, decimal moved, int slices)
    {
        await using var db = Db.NewDbContext();
        var stored = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == transfer && l.Quantity > 0m)
            .Select(l => new { Quantity = l.Quantity!.Value, UnitPrice = l.UnitPrice!.Value })
            .ToListAsync();
        Assert.Equal(slices, stored.Count);
        Assert.Equal(moved, stored.Sum(s => s.Quantity));
        return Math.Round(stored.Sum(s => s.Quantity * s.UnitPrice) / moved,
            Coffer.Domain.Investment.InvestmentEventProjector.UnitPriceScale, MidpointRounding.AwayFromZero);
    }

    /// <summary>Both registers' row of <paramref name="transfer"/>, and its MCP activity
    /// events, show every share moved at <paramref name="average"/>.</summary>
    private async Task AssertShowsTotalAtAverageAsync(HttpClient client, SyntheticLedger ledger, Guid source, Guid dest,
        Guid transfer, decimal moved, decimal average)
    {
        async Task<System.Text.Json.JsonElement> RegisterRowAsync(Guid accountId)
        {
            var resp = await client.GetAsync(
                $"/api/ledgers/{ledger.LedgerId}/transactions?account_id={accountId}&limit=500");
            var body = await resp.Content.ReadAsStringAsync();
            Assert.True(resp.StatusCode == HttpStatusCode.OK, body);
            using var doc = System.Text.Json.JsonDocument.Parse(body);
            return doc.RootElement.GetProperty("entries").EnumerateArray()
                .Select(e => e.GetProperty("txn"))
                .Single(t => t.GetProperty("headerId").GetGuid() == transfer)
                .Clone();
        }

        // Each figure is sent as a decimal a JavaScript number reads exactly (at most 15
        // significant digits), so the register prints the count stored.
        static decimal Exact(System.Text.Json.JsonElement e)
        {
            var raw = e.GetRawText();
            var value = decimal.Parse(raw, System.Globalization.CultureInfo.InvariantCulture);
            Assert.Equal(value, (decimal)double.Parse(raw, System.Globalization.CultureInfo.InvariantCulture));
            return value;
        }

        var sourceRow = await RegisterRowAsync(source);
        Assert.Equal(-moved, Exact(sourceRow.GetProperty("quantity")));
        Assert.Equal(average, sourceRow.GetProperty("unitPrice").GetDecimal());

        var destRow = await RegisterRowAsync(dest);
        Assert.Equal(moved, Exact(destRow.GetProperty("quantity")));
        Assert.Equal(average, destRow.GetProperty("unitPrice").GetDecimal());

        // The MCP activity tool reads the same projection, one event per brokerage.
        var activity = await Coffer.Api.Mcp.InvestmentTools.Activity(
            new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System), ledger.LedgerId);
        var events = activity.Events.Where(e => e.HeaderId == transfer).ToList();
        var outbound = Assert.Single(events, e => e.AccountId == source);
        Assert.Equal(-moved, outbound.Quantity);
        Assert.Equal(average, outbound.UnitPrice);
        var inbound = Assert.Single(events, e => e.AccountId == dest);
        Assert.Equal(moved, inbound.Quantity);
        Assert.Equal(average, inbound.UnitPrice);
    }
}
