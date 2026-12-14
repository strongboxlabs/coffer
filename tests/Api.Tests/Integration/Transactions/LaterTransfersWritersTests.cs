using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Guard;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Integration.MarketSeries;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// Every writer that takes the later transfers' step (ADR-0119 D13, FU-114) leaves the
/// Transfer lots finding healthy, a chain included: a write on the first brokerage before a
/// transfer to the second changes that transfer's lots, and so the lots of a later transfer
/// from the second brokerage to the third. Each test names its writer, held to its guard over
/// the whole ledger (<see cref="BalanceEffects.AssertTransferLotsHealthyAsync"/>). Every
/// ledger here is synthetic.
/// </summary>
/// <remarks>
/// <para>The chain: the first brokerage buys ten shares early (the lot a disposal takes
/// first) and ten later; the second buys ten of its own between them. The first moves ten
/// to the second, which then moves fifteen to the third: the first move's lots arrive before
/// the second's own, so a write that changes which lot the first move takes changes what
/// the second one takes too.</para>
/// <para>A row the write changes that a user enters through an import (an imported row, a
/// merge's loser) is made through the OFX importer and the investment edit, as the app makes
/// it, never written raw.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class LaterTransfersWritersTests : DatabaseTest
{
    public LaterTransfersWritersTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private readonly MarketDataFake _fake = new(TimeProvider.System);

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private static readonly DateTime EarlyLot = Utc(2025, 1, 1);
    private static readonly DateTime OwnLot = Utc(2025, 3, 1);
    private static readonly DateTime LaterLot = Utc(2025, 6, 1);
    /// <summary>The OFX statement's trade date, before the first move.</summary>
    private static readonly DateTime Imported = Utc(2026, 1, 20);
    private static readonly DateTime FirstMoveAt = Utc(2026, 2, 1);
    private static readonly DateTime SecondMoveAt = Utc(2026, 3, 1);

    private sealed record Rig(
        SyntheticLedger Ledger, HttpClient Client, ApiFactory Factory,
        Guid A, Guid AHoldings, Guid B, Guid BHoldings, Guid C, Guid Security, Guid Fees, Boundary.Position P) : IAsyncDisposable
    {
        public Guid Id => Ledger.LedgerId;

        /// <summary>One of the tests' shares at this magnitude.</summary>
        public decimal U => P.Quantity / Boundary.Typical.Quantity;

        /// <summary><paramref name="k"/> of the tests' shares as stored.</summary>
        public decimal S(decimal k) => k * U;

        /// <summary>The price a test names as <paramref name="k"/>: that figure with twelve
        /// places more, so no buy's amount and no lot's cost is round.</summary>
        public static decimal Px(decimal k) => k + 0.123456789012m;

        public async Task<Guid> PostAsync(CreateInvestmentTransactionRequest req)
        {
            var resp = await Client.PostAsJsonAsync($"/api/ledgers/{Id}/investment-transactions", req);
            Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
        }

        public Task<Guid> BuyAsync(Guid brokerage, decimal shares, decimal price, DateTime at, decimal? fee = null, Guid? security = null) =>
            PostAsync(new()
            {
                BrokerageAccountId = brokerage, Action = "buy", SecurityId = security ?? Security, Shares = S(shares), Price = Px(price),
                PostedAt = at, FeeAccountId = fee is null ? null : Fees, FeeAmount = fee,
            });

        public Task<Guid> SellAsync(Guid brokerage, decimal shares, decimal price, DateTime at) =>
            PostAsync(new() { BrokerageAccountId = brokerage, Action = "sell", SecurityId = Security, Shares = -S(shares), Price = Px(price), PostedAt = at });

        public Task<Guid> MoveAsync(Guid from, Guid to, decimal shares, DateTime at) =>
            PostAsync(new() { BrokerageAccountId = from, Action = "transfer_shares", SecurityId = Security, Shares = S(shares), TransferAccountId = to, PostedAt = at });

        /// <summary>The two moves of the chain: ten from the first brokerage to the second,
        /// then fifteen from the second to the third.</summary>
        public async Task<(Guid First, Guid Second)> ChainAsync() =>
            (await MoveAsync(A, B, 10m, FirstMoveAt), await MoveAsync(B, C, 15m, SecondMoveAt));

        public async Task OkAsync(HttpResponseMessage resp)
        {
            Assert.True(resp.IsSuccessStatusCode, $"{(int)resp.StatusCode}: {await resp.Content.ReadAsStringAsync()}");
        }

        public async Task PatchAsync(Guid header, PatchInvestmentTransactionRequest body) =>
            await OkAsync(await Client.PatchAsJsonAsync($"/api/ledgers/{Id}/investment-transactions/{header}?account_id={A}", body));

        /// <summary>The OFX importer's one reinvest row on the first brokerage, awaiting
        /// review, bank-shaped: what a statement leaves for the register.</summary>
        public async Task<Guid> ImportAsync(TestDatabase db)
        {
            var content = new MultipartFormDataContent();
            var body = new ByteArrayContent(Encoding.UTF8.GetBytes(OfxReinvestStatement));
            body.Headers.ContentType = new MediaTypeHeaderValue("application/x-ofx");
            content.Add(body, "file", "statement.qfx");
            content.Add(new StringContent(A.ToString()), "accountId");
            content.Add(new StringContent("inv:brokerX:INV-0001"), "providerAccountId");
            await OkAsync(await Client.PostAsync($"/api/ledgers/{Id}/ingest/ofx/import", content));
            await using var context = db.NewDbContext();
            return (await context.TxnHeaders.AsNoTracking()
                .SingleAsync(h => h.LedgerId == Id && h.ExternalId == "INV-FITID-REPLAN-REINV")).Id;
        }

        /// <summary>The imported row edited, while it awaits review, into a sale of ten of
        /// the first brokerage's shares on its own date: it then takes the early lot before
        /// the first move.</summary>
        public Task EditIntoSaleAsync(Guid imported) => PatchAsync(imported, new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = A, Action = "sell", SecurityId = Security, Shares = -S(10m), Price = Px(30m), PostedAt = Imported,
        });

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private async Task<Rig> RigAsync(Boundary.Position p, string bCurrency = "USD", string cCurrency = "USD", string aCurrency = "USD")
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var a = await ledger.AddInvestmentAccountAsync("First", currencyCode: aCurrency);
        var b = await ledger.AddInvestmentAccountAsync("Second", currencyCode: bCurrency);
        var c = await ledger.AddInvestmentAccountAsync("Third", currencyCode: cCurrency);
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var fees = await ledger.AddCategoryAsync("Commissions", kind: "expense");
        var factory = _fake.Install(new ApiFactory(Db).WithoutDevAuth());
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return new Rig(ledger, client, factory, a.Id, a.HoldingsAccountId!.Value, b.Id, b.HoldingsAccountId!.Value,
            c.Id, security, fees.Id, p);
    }

    /// <summary>The first brokerage's early and later lots, and the second's own lot between
    /// them; the early buy's id.</summary>
    private static async Task<Guid> LotsAsync(Rig rig, decimal? earlyFee = null)
    {
        var early = await rig.BuyAsync(rig.A, 10m, 10m, EarlyLot, fee: earlyFee);
        await rig.BuyAsync(rig.B, 10m, 50m, OwnLot);
        await rig.BuyAsync(rig.A, 10m, 20m, LaterLot);
        return early;
    }

    /// <summary>
    /// The arriving lots of one transfer, in the tests' shares and by purchase date, ordered.
    /// Each slice's cost is held to its plan here: its arrival carries the source's cost in
    /// one currency, and across two the source's cost at the euro-to-dollar rate every test
    /// types, within the minor unit the two roundings may differ by. A transfer a
    /// test leaves as an earlier release left it is read with <see cref="SnapshotAsync"/>.
    /// </summary>
    private async Task<List<(decimal Shares, DateTime AcquiredAt)>> CarriedAsync(Rig rig, Guid transferId)
    {
        await using var db = Db.NewDbContext();
        var legs = (await (
                from l in db.TxnLegs.AsNoTracking()
                join a in db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                where l.HeaderId == transferId && l.Quantity != null
                select new { l.PostingIndex, Quantity = l.Quantity!.Value, l.Amount, l.CarriedAcquiredAt, a.CurrencyCode })
            .ToListAsync())
            .OrderBy(l => l.PostingIndex)
            .ToList();
        var sources = legs.Where(l => l.Quantity < 0m).ToList();
        var arrivals = legs.Where(l => l.Quantity > 0m).ToList();
        Assert.Equal(sources.Count, arrivals.Count);
        for (var i = 0; i < arrivals.Count; i++)
        {
            var (source, arrival) = (sources[i], arrivals[i]);
            Assert.Equal(-source.Quantity, arrival.Quantity);
            Assert.Equal(rig.S(arrival.Quantity / rig.U), arrival.Quantity);
            if (source.CurrencyCode == arrival.CurrencyCode)
                Assert.Equal(-source.Amount, arrival.Amount);
            else
            {
                var priced = -source.Amount * (source.CurrencyCode == "USD" ? 0.8m : 1.25m);
                Assert.True(Math.Abs(arrival.Amount - priced) <= 0.01m,
                    $"slice {i} carries {arrival.Amount}, the source's cost at the rate is {priced}");
            }
        }
        return [.. arrivals
            .Select(a => (a.Quantity / rig.U, DateTime.SpecifyKind(a.CarriedAcquiredAt!.Value, DateTimeKind.Utc)))
            .OrderBy(l => l.Item2).ThenBy(l => l.Item1)];
    }

    /// <summary>One transfer's arriving legs as stored, for a test that compares a transfer
    /// before and after a write that must leave it as it was.</summary>
    private async Task<List<(decimal Quantity, decimal Amount, DateTime? AcquiredAt, decimal? UnitCost)>> SnapshotAsync(Guid transferId)
    {
        await using var db = Db.NewDbContext();
        return (await db.TxnLegs.AsNoTracking()
                .Where(l => l.HeaderId == transferId && l.Quantity > 0m)
                .Select(l => new { Quantity = l.Quantity!.Value, l.Amount, l.CarriedAcquiredAt, l.CarriedUnitCost })
                .ToListAsync())
            .Select(l => (l.Quantity, l.Amount, l.CarriedAcquiredAt, l.CarriedUnitCost))
            .OrderBy(l => l.CarriedAcquiredAt).ThenBy(l => l.Quantity)
            .ToList();
    }

    // ---- The investment writers ----------------------------------------------------------

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_buy_before_a_chain_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.Create, () => rig.BuyAsync(rig.A, 10m, 1m, Utc(2024, 6, 1)));
        Assert.Equal([(10m, Utc(2024, 6, 1))], await CarriedAsync(rig, first));
        // The second move now takes the first's arrival, bought earliest, and five of its own.
        Assert.Equal([(10m, Utc(2024, 6, 1)), (5m, OwnLot)], await CarriedAsync(rig, second));
    }

    /// <summary>
    /// The step recomputes the stored holdings, lots, realized gains, running balances and
    /// trade prices once, after its last re-plan, not after each (ADR-0119 D13, its cost):
    /// after a chain is re-planned, every such stored row of the ledger is what a fresh
    /// recompute derives, a sale after the chain on the third brokerage included, whose gain
    /// the second move's new lots change, and the holdings accounts' balances, which the moves'
    /// new costs change.
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_chain_re_planned_leaves_every_stored_holding_lot_and_gain_as_a_fresh_recompute_derives_them(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        await rig.SellAsync(rig.C, 12m, 70m, Utc(2026, 4, 1));

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.Create, () => rig.BuyAsync(rig.A, 10m, 1m, Utc(2024, 6, 1)));
        // Both moves were re-planned: the stored rows below are the step's.
        Assert.Equal([(10m, Utc(2024, 6, 1))], await CarriedAsync(rig, first));
        Assert.Equal([(10m, Utc(2024, 6, 1)), (5m, OwnLot)], await CarriedAsync(rig, second));

        var stored = await StoredDerivedAsync(rig.Id);
        Assert.NotEmpty(stored.Gains);
        Assert.NotEmpty(stored.Balances);
        await using (var db = Db.NewDbContext())
        {
            var positions = await db.Holdings.AsNoTracking()
                .Where(h => h.LedgerId == rig.Id)
                .Select(h => new { h.AccountId, h.SecurityId })
                .ToListAsync();
            await new HoldingsRecomputeService(db).RecomputeAsync(positions.Select(h => (h.AccountId, h.SecurityId)));
            var accounts = await db.Accounts.AsNoTracking().Where(a => a.LedgerId == rig.Id).Select(a => a.Id).ToListAsync();
            await new LegDerivedRecomputeService(db)
                .RecomputeAsync(accounts.Select(a => (a, new DateTime(1, 1, 1, 0, 0, 0, DateTimeKind.Utc))));
            var tradeDays = (await (
                    from l in db.TxnLegs.AsNoTracking()
                    join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                    where h.LedgerId == rig.Id && l.SecurityId != null && l.Quantity != null
                    select new { l.SecurityId, h.PostedAt })
                .ToListAsync())
                .Select(x => (rig.Id, x.SecurityId!.Value, DateOnly.FromDateTime(x.PostedAt)));
            await new TradePriceRecomputeService(db).ReseedAsync(tradeDays);
        }
        var fresh = await StoredDerivedAsync(rig.Id);

        Assert.Equal(fresh.Holdings, stored.Holdings);
        Assert.Equal(fresh.Lots, stored.Lots);
        Assert.Equal(fresh.Gains, stored.Gains);
        Assert.Equal(fresh.Balances, stored.Balances);
        Assert.Equal(fresh.Prices, stored.Prices);
    }

    /// <summary>Every stored holding, lot, realized gain, running balance and trade price of the
    /// ledger, in a fixed order.</summary>
    private async Task<(List<string> Holdings, List<string> Lots, List<string> Gains, List<string> Balances, List<string> Prices)>
        StoredDerivedAsync(Guid ledgerId)
    {
        await using var db = Db.NewDbContext();
        var holdings = (await db.Holdings.AsNoTracking().Where(h => h.LedgerId == ledgerId).ToListAsync())
            .Select(h => $"{h.AccountId}/{h.SecurityId}: {h.Quantity} {h.CostBasis}")
            .Order(StringComparer.Ordinal).ToList();
        var lots = (await db.Lots.AsNoTracking().Where(l => l.LedgerId == ledgerId).ToListAsync())
            .Select(l => $"{l.HoldingId}/{l.LegId}: {l.Quantity} {l.UnitCost} {l.AcquiredAt:O} {l.IsClosed}")
            .Order(StringComparer.Ordinal).ToList();
        var gains = (await db.RealizedGains.AsNoTracking().Where(g => g.LedgerId == ledgerId).ToListAsync())
            .Select(g => $"{g.SellLegId}: {g.Quantity} {g.Proceeds} {g.CostBasisSold} {g.RealizedGain} {g.ProceedsLt} {g.CostBasisSoldLt} {g.RealizedGainLt}")
            .Order(StringComparer.Ordinal).ToList();
        var balances = (await db.TxnHeaderAccountBalances.AsNoTracking().Where(b => b.LedgerId == ledgerId).ToListAsync())
            .Select(b => $"{b.HeaderId}/{b.AccountId}: {b.BalanceAfter} {b.NetAmount}")
            .Order(StringComparer.Ordinal).ToList();
        var prices = (await db.SecurityPrices.AsNoTracking().Where(p => p.LedgerId == ledgerId && p.Source == "trade").ToListAsync())
            .Select(p => $"{p.SecurityId}/{p.PriceDate:yyyy-MM-dd}: {p.Price} {p.CurrencyCode}")
            .Order(StringComparer.Ordinal).ToList();
        return (holdings, lots, gains, balances, prices);
    }

    /// <summary>
    /// A chain that moves a real shape (<see cref="TransferShapes"/>: 1, 11 or 99 three-place
    /// lots at twelve-place prices, the many-lot and exact-cover shapes, in a 0- and a 3-place
    /// currency too): the first brokerage moves every lot to the second, which moves them all
    /// on to the third. A buy before every lot is taken first by both moves, which then leave
    /// as many shares of the newest lots behind, each slice its lot's cost exactly.
    /// </summary>
    [Theory]
    [MemberData(nameof(TransferShapes.Shapes), MemberType = typeof(TransferShapes))]
    public async Task A_buy_before_a_chain_of_a_real_shape_re_plans_both_moves_lot_by_lot(TransferShapes.Shape shape)
    {
        // The tests' unit is one share: the shape's counts are the counts stored.
        await using var rig = await RigAsync(Boundary.Typical, bCurrency: shape.Currency, cCurrency: shape.Currency, aCurrency: shape.Currency);
        var start = Utc(2015, 1, 1);
        await rig.Ledger.AddHoldingAsync(rig.AHoldings, rig.Security, quantity: 0m, costBasis: 0m);
        for (var i = 0; i < shape.Lots.Count; i++)
        {
            var (quantity, price) = shape.Lots[i];
            await rig.Ledger.AddInvestmentBuyAsync(rig.A, rig.AHoldings, rig.Security, quantity, price, start.AddDays(7 * i));
        }
        await rig.Ledger.RecomputeHoldingsAsync();
        var lots = shape.Lots.Select((l, i) => (l.Quantity, AcquiredAt: start.AddDays(7 * i))).ToList();
        var first = await rig.MoveAsync(rig.A, rig.B, shape.Shares, FirstMoveAt);
        var second = await rig.MoveAsync(rig.B, rig.C, shape.Shares, SecondMoveAt);
        Assert.Equal(lots, await CarriedAsync(rig, first));
        Assert.Equal(lots, await CarriedAsync(rig, second));

        // The new lot, the first lot's count, is taken first; the moves then take the shape's
        // lots oldest first until their count is met.
        var earliest = start.AddDays(-7);
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.Create,
            () => rig.BuyAsync(rig.A, lots[0].Quantity, 1m, earliest));
        var expected = new List<(decimal, DateTime)>();
        var left = shape.Shares;
        foreach (var (quantity, at) in lots.Prepend((lots[0].Quantity, earliest)))
        {
            if (left == 0m) break;
            var take = Math.Min(quantity, left);
            expected.Add((take, at));
            left -= take;
        }
        Assert.Equal(expected, await CarriedAsync(rig, first));
        Assert.Equal(expected, await CarriedAsync(rig, second));
    }

    private static readonly Guid FirstId =new("00000000-0000-4000-8000-000000000001");
    private static readonly Guid LastId = new("ffffffff-ffff-4fff-bfff-fffffffffffe");

    /// <summary>Every <see cref="Boundary.All"/> position, with the second move's header
    /// sorting after the first's and before it.</summary>
    public static TheoryData<Boundary.Position, bool> PositionsBySortSide
    {
        get
        {
            var data = new TheoryData<Boundary.Position, bool>();
            foreach (var p in Boundary.All)
            {
                data.Add(p, false);
                data.Add(p, true);
            }
            return data;
        }
    }

    /// <summary>A move of <paramref name="shares"/> of the tests' shares saved through the
    /// create writer with the header id given.</summary>
    private async Task<Guid> MoveWithIdAsync(Rig rig, Guid id, Guid from, Guid to, decimal shares, DateTime at)
    {
        await using var context = Db.NewRequestDbContextAsUser(rig.Ledger.UserId);
        var made = await new InvestmentTransactionsRepository(context, TimeProvider.System).CreateAsync(
            rig.Id,
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = from, Action = "transfer_shares", SecurityId = rig.Security,
                Shares = rig.S(shares), TransferAccountId = to, PostedAt = at,
            },
            headerIdOverride: id);
        Assert.Null(made.Failure);
        return id;
    }

    /// <summary>The chain's two moves at one instant: the walk takes the first's arrival at
    /// the second brokerage before every transfer leaving it then, so the second move takes
    /// it whichever header sorts first; the step judges the second after the first's re-plan,
    /// later in the same pass or in the next.</summary>
    [Theory]
    [MemberData(nameof(PositionsBySortSide))]
    public async Task A_buy_before_a_chain_at_one_instant_re_plans_both_moves_whichever_header_sorts_first(
        Boundary.Position p, bool secondSortsFirst)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        // Each move saved through the create writer with a header id chosen for its place
        // among the transfers at the instant, as a request's context saves it.
        var (firstId, secondId) = secondSortsFirst ? (LastId, FirstId) : (FirstId, LastId);
        var first = await MoveWithIdAsync(rig, firstId, rig.A, rig.B, 10m, FirstMoveAt);
        var second = await MoveWithIdAsync(rig, secondId, rig.B, rig.C, 15m, FirstMoveAt);
        Assert.Equal(secondSortsFirst, WalkOrder.Compare(second, first) < 0);
        Assert.Equal([(10m, EarlyLot), (5m, OwnLot)], await CarriedAsync(rig, second));

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.Create, () => rig.BuyAsync(rig.A, 10m, 1m, Utc(2024, 6, 1)));
        Assert.Equal([(10m, Utc(2024, 6, 1))], await CarriedAsync(rig, first));
        Assert.Equal([(10m, Utc(2024, 6, 1)), (5m, OwnLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_move_from_a_second_brokerage_naming_the_same_holdings_account_is_re_planned_from_its_own_brokerage(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        // A second brokerage keeps its shares in the first's holdings account, a shape
        // HoldingsAccountCurrency allows: its move takes the first's lots.
        var twin = Guid.NewGuid();
        await using (var seed = Db.NewDbContext())
        {
            seed.Accounts.Add(new Coffer.Api.Db.Entities.AccountRow
            {
                Id = twin, LedgerId = rig.Id, Name = "First Twin", AccountType = "investment", CurrencyCode = "USD",
                OpeningBalance = 0m, IsActive = true, HoldingsAccountId = rig.AHoldings,
            });
            await seed.SaveChangesAsync();
        }
        var move = await rig.MoveAsync(twin, rig.B, 10m, FirstMoveAt);
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, move));

        // A buy before it re-plans it, from the brokerage it was written for, not from
        // either brokerage that names the holdings account.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.Create, () => rig.BuyAsync(rig.A, 10m, 1m, Utc(2024, 6, 1)));
        Assert.Equal([(10m, Utc(2024, 6, 1))], await CarriedAsync(rig, move));
        await using var db = Db.NewDbContext();
        var brokerages = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == move && l.SecurityId == null)
            .Select(l => l.AccountId)
            .Distinct()
            .ToListAsync();
        Assert.Equal(new[] { twin, rig.B }.Order(), brokerages.Order());
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_edit_of_the_lot_a_chain_takes_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var early = await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        Assert.Equal([(10m, EarlyLot), (5m, OwnLot)], await CarriedAsync(rig, second));

        // Re-dated past both moves, the early lot is no longer the first move's.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.InvestmentPatch, () => rig.PatchAsync(early, new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.A, Action = "buy", SecurityId = rig.Security, Shares = rig.S(10m), Price = Rig.Px(10m), PostedAt = Utc(2026, 6, 1),
        }));
        Assert.Equal([(10m, LaterLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, OwnLot), (5m, LaterLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_delete_of_a_lot_before_a_chain_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var earliest = await rig.BuyAsync(rig.A, 10m, 1m, Utc(2024, 6, 1));
        var (first, second) = await rig.ChainAsync();
        Assert.Equal([(10m, Utc(2024, 6, 1))], await CarriedAsync(rig, first));

        // Deleted, the earliest lot leaves both moves: the first takes the early lot again,
        // and the second the first's arrival with it.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.InvestmentDelete, async () =>
            await rig.OkAsync(await rig.Client.DeleteAsync($"/api/ledgers/{rig.Id}/investment-transactions/{earliest}")));
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, EarlyLot), (5m, OwnLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_reminder_fired_as_a_buy_before_a_chain_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        var at = Utc(2024, 6, 15);
        var shape = new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.A, Action = "buy", SecurityId = rig.Security, Shares = rig.S(10m), Price = Rig.Px(1m), PostedAt = at,
        };
        var made = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/reminders/investment",
            new CreateInvestmentReminderRequest { Rrule = "FREQ=MONTHLY;BYMONTHDAY=15", StartDate = DateOnly.FromDateTime(at), Transaction = shape });
        Assert.True(made.StatusCode == HttpStatusCode.Created, await made.Content.ReadAsStringAsync());
        var reminderId = (await made.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;

        // The fired buy is the first brokerage's oldest lot: the fire's own set re-plans the
        // first move onto it, and the second onto the first's new arrival.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.Create, async () => await rig.OkAsync(
            await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/reminders/{reminderId}/fire/investment",
                new FireInvestmentReminderRequest { OccurrenceDate = DateOnly.FromDateTime(at), Transaction = shape })));
        Assert.Equal([(10m, at)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, at), (5m, OwnLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_investment_merge_that_moves_its_winner_before_a_chain_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        // A sale after the first move takes the later lot; the imported row on the statement's
        // date is its twin.
        var winner = await rig.SellAsync(rig.A, 10m, 30m, Utc(2026, 2, 15));
        var loser = await rig.ImportAsync(Db);

        // The winner takes the loser's date, before the first move, and the early lot with it.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.InvestmentMerge, async () => await rig.OkAsync(await rig.Client.PostAsJsonAsync(
            $"/api/ledgers/{rig.Id}/investment-transactions/{loser}/merge", new MergeTransactionRequest { FromHeaderId = winner })));
        Assert.Equal([(10m, LaterLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, OwnLot), (5m, LaterLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_bank_merge_into_an_investment_winner_before_a_chain_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var (first, _) = await rig.ChainAsync();
        var winner = await rig.SellAsync(rig.A, 10m, 30m, Utc(2026, 2, 15));
        var loser = await rig.ImportAsync(Db);

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.BankMerge, async () => await rig.OkAsync(await rig.Client.PostAsJsonAsync(
            $"/api/ledgers/{rig.Id}/transactions/{loser}/merge", new MergeTransactionRequest { FromHeaderId = winner })));
        Assert.Equal([(10m, LaterLot)], await CarriedAsync(rig, first));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_transfer_re_planned_alone_re_plans_the_later_transfer_its_arrivals_change(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var early = await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        // The early lot moved past both moves by a write that re-plans nothing: the first move
        // is out of step, and the second still agrees with what the first carries.
        await using (var context = Db.NewServiceFactory().Create())
        {
            var row = await context.TxnHeaders.SingleAsync(h => h.Id == early);
            row.PostedAt = Utc(2026, 6, 1);
            await context.SaveUncheckedUnderGuardAsync(rig.Id,
                "a lot re-dated by a write that re-plans no later transfer, which leaves the first move out of step");
        }
        var stale = await BalanceEffects.TransferLotsAsync(Db, rig.Id);
        Assert.Equal(first, Assert.Single(stale.Mismatches).HeaderId);

        // The first move's re-plan changes what arrives at the second brokerage, so the second
        // move is re-planned with it, in the same write.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.TransferReplan, async () =>
        {
            await using var context = Db.NewRequestDbContextAsUser(rig.Ledger.UserId);
            var result = await new InvestmentTransactionsRepository(context, TimeProvider.System)
                .ReplanTransferSharesAsync(rig.Id, first, CancellationToken.None);
            Assert.True(result.Succeeded);
        }, healthyBefore: false);
        Assert.Equal([(10m, LaterLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, OwnLot), (5m, LaterLot)], await CarriedAsync(rig, second));
    }

    /// <summary>
    /// A re-plan rewrites the slices and legs of the transfers it plans again, which their editors
    /// load: each is bumped once (ADR-0125 D6, background bump), an editor open on one is refused
    /// when it saves, and a repair that finds the chain healthy bumps nothing.
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_re_plan_bumps_each_transfer_it_rewrites_once_and_a_healthy_repair_bumps_none(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var early = await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        await using (var context = Db.NewServiceFactory().Create())
        {
            var row = await context.TxnHeaders.SingleAsync(h => h.Id == early);
            row.PostedAt = Utc(2026, 6, 1);
            await context.SaveUncheckedUnderGuardAsync(rig.Id,
                "a lot re-dated by a write that re-plans no later transfer, which leaves the first move out of step");
        }
        async Task<(long First, long Second)> VersionsAsync()
        {
            await using var db = Db.NewDbContext();
            var rows = await db.TxnHeaders.AsNoTracking().Where(h => h.Id == first || h.Id == second)
                .ToDictionaryAsync(h => h.Id, h => h.Version);
            return (rows[first], rows[second]);
        }
        var opened = await VersionsAsync();

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.TransferReplan, async () =>
        {
            await using var context = Db.NewRequestDbContextAsUser(rig.Ledger.UserId);
            Assert.True((await new InvestmentTransactionsRepository(context, TimeProvider.System)
                .ReplanTransferSharesAsync(rig.Id, first, CancellationToken.None)).Succeeded);
        }, healthyBefore: false);

        // The first move and the second it changes: one bump each.
        Assert.Equal((opened.First + 1, opened.Second + 1), await VersionsAsync());

        // An editor opened before the re-plan is refused, and nothing changes.
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var cookie = await rig.Ledger.IssueSessionCookieAsync();
        using var stale = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        stale.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        var request = new HttpRequestMessage(HttpMethod.Delete, $"/api/ledgers/{rig.Id}/investment-transactions/{first}");
        request.Headers.TryAddWithoutValidation("If-Match", $"\"{opened.First}\"");
        var refused = await stale.SendAsync(request);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal((opened.First + 1, opened.Second + 1), await VersionsAsync());

        // The ledger is healthy, so the Transfer lots repair finds nothing to re-plan.
        await using (var context = Db.NewRequestDbContextAsUser(rig.Ledger.UserId))
        {
            var consistency = new LedgerConsistencyRepository(
                context, new RegisterRepository(context, TimeProvider.System), new HoldingsRecomputeService(context), TimeProvider.System);
            await consistency.RewriteAsync(rig.Id, ConsistencyProjections.TransferLots, default, CancellationToken.None);
        }
        Assert.Equal((opened.First + 1, opened.Second + 1), await VersionsAsync());
    }

    /// <summary>A sale of five on the first brokerage and a buy of five on the second, one
    /// instant, after the chain is planned: the convert's move brings five of the early lot to
    /// the second brokerage before its own move out, where the hidden buy brought a late lot.
    /// The second move's lots, and the sale and the buy.</summary>
    private async Task<(Guid Second, Guid Sale, Guid Buy, List<(decimal, decimal, DateTime?, decimal?)> Before)> ConvertibleAsync(Rig rig)
    {
        await LotsAsync(rig);
        var (_, second) = await rig.ChainAsync();
        var sale = await rig.SellAsync(rig.A, 5m, 30m, Imported);
        var buy = await rig.BuyAsync(rig.B, 5m, 30m, Imported);
        return (second, sale, buy, await SnapshotAsync(second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_in_kind_convert_re_plans_a_later_transfer_out_of_the_destination(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var (second, sale, buy, before) = await ConvertibleAsync(rig);

        InKindConversionResult? converted = null;
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.InKindConvert, async () =>
            converted = await InKindConvert.ConvertAsync(Db, rig.Ledger, sale, buy));
        Assert.True(converted!.Ok, converted.RefusalDetail);
        Assert.NotEqual(before, await SnapshotAsync(second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_in_kind_undo_re_plans_a_later_transfer_out_of_the_destination(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var (second, sale, buy, before) = await ConvertibleAsync(rig);
        var converted = await InKindConvert.ConvertAsync(Db, rig.Ledger, sale, buy);
        Assert.True(converted.Ok, converted.RefusalDetail);
        Assert.NotEqual(before, await SnapshotAsync(second));

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.InKindUndo, async () => await rig.OkAsync(
            await rig.Client.DeleteAsync($"/api/ledgers/{rig.Id}/investment-transactions/{converted.TransferHeaderId}")));
        Assert.Equal(before, await SnapshotAsync(second));
    }

    // ---- The set-based writers -----------------------------------------------------------

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_bulk_delete_of_the_lot_a_chain_takes_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var early = await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.BulkDelete, async () => await rig.OkAsync(await rig.Client.PostAsJsonAsync(
            $"/api/ledgers/{rig.Id}/transactions/bulk-delete",
            new BulkDeleteRequest { Selection = new SelectionRequest { Kind = "explicit", AccountId = rig.A, HeaderIds = [early] } })));
        Assert.Equal([(10m, LaterLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, OwnLot), (5m, LaterLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_undo_import_of_a_row_edited_into_a_sale_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var imported = await rig.ImportAsync(Db);
        await rig.EditIntoSaleAsync(imported);
        // The sale takes the early lot, so the first move takes the later one.
        var (first, _) = await rig.ChainAsync();
        Assert.Equal([(10m, LaterLot)], await CarriedAsync(rig, first));
        Guid operation;
        await using (var db = Db.NewDbContext())
            operation = (await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == imported)).LedgerOperationId!.Value;

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.UndoImport, async () => await rig.OkAsync(await rig.Client.PostAsync(
            $"/api/ledgers/{rig.Id}/ledger-operations/{operation}/undo-import", content: null)));
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_bulk_unhide_of_a_sale_before_a_chain_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var imported = await rig.ImportAsync(Db);
        await rig.EditIntoSaleAsync(imported);
        // A deleted imported row is hidden, not removed: the chain is planned without it.
        var selection = new SelectionRequest { Kind = "explicit", AccountId = rig.A, HeaderIds = [imported] };
        await rig.OkAsync(await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/transactions/bulk-delete",
            new BulkDeleteRequest { Selection = selection }));
        var (first, second) = await rig.ChainAsync();
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.BulkUnhide, async () => await rig.OkAsync(await rig.Client.PostAsJsonAsync(
            $"/api/ledgers/{rig.Id}/transactions/bulk-unhide", new BulkUnhideRequest { Selection = selection })));
        Assert.Equal([(10m, LaterLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, OwnLot), (5m, LaterLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_bulk_date_edit_of_a_bank_row_on_a_brokerage_before_a_chain_leaves_both_moves_healthy(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        // The statement's bank-shaped row holds no shares: moving it across the chain's dates
        // takes the later transfers' step, finds nothing to re-plan, and leaves both moves as
        // they were.
        var imported = await rig.ImportAsync(Db);
        var (first, second) = await rig.ChainAsync();
        var before = (await CarriedAsync(rig, first), await CarriedAsync(rig, second));

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.BulkEdit, async () => await rig.OkAsync(await rig.Client.PostAsJsonAsync(
            $"/api/ledgers/{rig.Id}/transactions/bulk-set-date", new BulkSetDateRequest
            {
                Selection = new SelectionRequest { Kind = "explicit", AccountId = rig.A, HeaderIds = [imported] },
                Date = new DateOnly(2026, 2, 15),
            })));
        Assert.Equal(before.Item1, await CarriedAsync(rig, first));
        Assert.Equal(before.Item2, await CarriedAsync(rig, second));
        await using var db = Db.NewDbContext();
        Assert.Equal(new DateOnly(2026, 2, 15),
            DateOnly.FromDateTime((await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == imported)).PostedAt));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_bank_delete_of_a_winner_whose_merged_row_was_edited_into_a_sale_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        // A bank row, and the imported row, edited into a sale while it awaited review, folded
        // into it (the investment merge takes any settled row as its winner): merged away, the
        // sale is out of the walk.
        var checking = await rig.Ledger.AddBankAccountAsync("Checking");
        var created = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/transactions", new CreateTransactionRequest
        {
            PostedAt = Imported, SourceAccountId = checking.Id,
            Postings = [new TransactionPosting { CounterpartyAccountId = rig.Fees, Amount = -1m }],
        });
        Assert.True(created.StatusCode == HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        var winner = (await created.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>()).GetProperty("headerId").GetGuid();
        var imported = await rig.ImportAsync(Db);
        await rig.EditIntoSaleAsync(imported);
        await rig.OkAsync(await rig.Client.PostAsJsonAsync(
            $"/api/ledgers/{rig.Id}/investment-transactions/{imported}/merge", new MergeTransactionRequest { FromHeaderId = winner }));
        var (first, _) = await rig.ChainAsync();
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));

        // The winner deleted, the sale is back before the first move and takes the early lot.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.BankDelete, async () =>
            await rig.OkAsync(await rig.Client.DeleteAsync($"/api/ledgers/{rig.Id}/transactions/{winner}")));
        Assert.Equal([(10m, LaterLot)], await CarriedAsync(rig, first));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_security_merge_that_brings_an_earlier_lot_into_a_chain_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var other = await rig.Ledger.AddSecurityAsync("Index Fund Admiral", "IDXA");
        await rig.BuyAsync(rig.A, 10m, 1m, Utc(2024, 6, 1), security: other);
        var (first, second) = await rig.ChainAsync();

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.MergeSecurities, async () =>
        {
            await using var context = Db.NewRequestDbContextAsUser(rig.Ledger.UserId);
            var outcome = await new SecuritiesRepository(context, TimeProvider.System)
                .MergeSecuritiesAsync(rig.Id, other, rig.Security, dryRun: false);
            Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.Ok, outcome.Result);
        });
        Assert.Equal([(10m, Utc(2024, 6, 1))], await CarriedAsync(rig, first));
        Assert.Equal([(10m, Utc(2024, 6, 1)), (5m, OwnLot)], await CarriedAsync(rig, second));
    }

    /// <summary>
    /// A security merge bumps every header with a line on the folded security (ADR-0125 D6) and
    /// re-plans the transfers whose lots change, which bumps each of those once: a transfer that is
    /// both on the folded security and re-planned is bumped once, not twice, and so is each transfer
    /// that is only re-planned and each header that is only on the folded security.
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_security_merge_bumps_a_transfer_that_is_both_on_the_folded_security_and_re_planned_once(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        var other = await rig.Ledger.AddSecurityAsync("Index Fund Admiral", "IDXA");
        var otherBuy = await rig.BuyAsync(rig.A, 10m, 1m, Utc(2024, 6, 1), security: other);
        var (first, second) = await rig.ChainAsync();
        // The folded security's own move of ten, after the chain's first: it carries the folded buy's lot.
        var otherMove = await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.A, Action = "transfer_shares", SecurityId = other, Shares = rig.S(10m),
            TransferAccountId = rig.C, PostedAt = Utc(2026, 2, 10),
        });
        async Task<Dictionary<Guid, long>> VersionsAsync()
        {
            await using var db = Db.NewDbContext();
            return await db.TxnHeaders.AsNoTracking().Where(h => h.LedgerId == rig.Id).ToDictionaryAsync(h => h.Id, h => h.Version);
        }
        var before = await VersionsAsync();
        var carriedBefore = await CarriedAsync(rig, otherMove);

        await using (var context = Db.NewRequestDbContextAsUser(rig.Ledger.UserId))
        {
            var outcome = await new SecuritiesRepository(context, TimeProvider.System)
                .MergeSecuritiesAsync(rig.Id, other, rig.Security, dryRun: false);
            Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.Ok, outcome.Result);
        }

        // The move of the folded security now takes an older lot of the merged one: it was re-planned.
        Assert.NotEqual(carriedBefore, await CarriedAsync(rig, otherMove));
        var after = await VersionsAsync();
        foreach (var header in new[] { otherBuy, otherMove, first, second })
            Assert.Equal(before[header] + 1, after[header]);
        // Nothing else of the ledger moved.
        foreach (var header in before.Keys.Except([otherBuy, otherMove, first, second]))
            Assert.Equal(before[header], after[header]);
    }

    // ---- The account and repair writers --------------------------------------------------

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_trade_commission_switch_re_plans_both_moves_onto_the_fee_it_counts(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig, earlyFee: 7m);
        var (first, second) = await rig.ChainAsync();
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.TradeCommission, async () => await rig.OkAsync(await TradeCommission.PatchAsync(rig.Factory, rig.Id, rig.A, enabled: true)));
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, EarlyLot), (5m, OwnLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_category_amounts_repair_re_plans_both_moves_onto_the_fee_it_mirrors(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.OkAsync(await TradeCommission.PatchAsync(rig.Factory, rig.Id, rig.A, enabled: true));
        var early = await LotsAsync(rig, earlyFee: 7m);
        // The fee's category line no longer the cash line negated: what the finding repairs.
        await using (var context = Db.NewServiceFactory().Create())
        {
            var line = await context.TxnLegs.SingleAsync(l => l.HeaderId == early && l.AccountId == rig.Fees);
            line.Amount = 3m;
            await context.SaveUncheckedUnderGuardAsync(rig.Id,
                "a fee's category line left unmirrored by an earlier release, which the category-amounts finding lists");
        }
        var (first, _) = await rig.ChainAsync();
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.CategoryAmountsRepair, async () => await rig.OkAsync(await rig.Client.PostAsync(
            $"/api/ledgers/{rig.Id}/balances/consistency/{ConsistencyProjections.CategoryAmounts}/repair", content: null)));
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_currency_edit_that_puts_a_move_in_one_currency_re_plans_both_moves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p, bCurrency: "EUR", cCurrency: "EUR");
        // A dollar is eighty euro cents on every lot's day.
        foreach (var day in new[] { "2025-01-01", "2025-03-01", "2025-06-01" })
        {
            var typed = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/fx-rates",
                new { fromCurrency = "EUR", toCurrency = "USD", date = day, rate = 1.25m });
            Assert.True(typed.StatusCode == HttpStatusCode.Created, await typed.Content.ReadAsStringAsync());
        }
        await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        // Across currencies the first move's lots arrive priced in euros.
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));

        // The second brokerage in dollars: the first move is in one currency and carries the
        // source's cost, and the second, now across currencies, re-prices what it takes.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.AccountCurrency, async () => await rig.OkAsync(await rig.Client.PatchAsJsonAsync(
            $"/api/ledgers/{rig.Id}/accounts/{rig.B}", new UpdateAccountRequest { CurrencyCode = "USD" })));
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, EarlyLot), (5m, OwnLot)], await CarriedAsync(rig, second));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_holdings_currency_repair_re_plans_a_move_whose_brokerage_changed_currency_after_it_was_planned(Boundary.Position p)
    {
        await using var rig = await EuroRigAsync(p, "2025-01-01", "2025-03-01", "2025-06-01");
        await LotsAsync(rig);
        var (first, second) = await rig.ChainAsync();
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));
        // A release before the holdings account kept its brokerage's currency put the second
        // brokerage in dollars and left its holdings account in euros, re-planning nothing:
        // the moves still read across currencies, by shares and dates, and agree.
        await using (var db = Db.NewDbContext())
            await db.Accounts.Where(a => a.Id == rig.B).ExecuteUpdateAsync(s => s.SetProperty(a => a.CurrencyCode, "USD"));
        Assert.True((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Healthy);

        // Aligned, the first move stands between two holdings accounts in dollars and carries
        // a cost priced for euros: the repair re-plans it onto the source's cost, and the
        // second, now across currencies, onto what the first brings.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.HoldingsCurrencyRepair, async () =>
            await rig.OkAsync(await rig.Client.PostAsync(
                $"/api/ledgers/{rig.Id}/balances/consistency/{ConsistencyProjections.HoldingsCurrency}/repair", content: null)));
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));
        Assert.Equal([(10m, EarlyLot), (5m, OwnLot)], await CarriedAsync(rig, second));
    }

    // ---- Refusals -------------------------------------------------------------------------

    /// <summary>The second and third brokerages in euros, and a rate typed for each of
    /// <paramref name="days"/> only: the first move, across currencies, can be planned on the
    /// early lot and on no lot of a day without a rate.</summary>
    private async Task<Rig> EuroRigAsync(Boundary.Position p, params string[] days)
    {
        var rig = await RigAsync(p, bCurrency: "EUR", cCurrency: "EUR");
        foreach (var day in days)
        {
            var typed = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/fx-rates",
                new { fromCurrency = "EUR", toCurrency = "USD", date = day, rate = 1.25m });
            Assert.True(typed.StatusCode == HttpStatusCode.Created, await typed.Content.ReadAsStringAsync());
        }
        return rig;
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_bulk_delete_whose_later_transfer_needs_a_missing_rate_is_a_422_that_names_it_and_changes_nothing(Boundary.Position p)
    {
        await using var rig = await EuroRigAsync(p, "2025-01-01");
        var early = await LotsAsync(rig);
        var (first, _) = await rig.ChainAsync();
        Assert.Equal([(10m, EarlyLot)], await CarriedAsync(rig, first));
        var before = await SnapshotAsync(first);

        // Without the early lot the first move takes the later one, whose day has no rate.
        var resp = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/transactions/bulk-delete",
            new BulkDeleteRequest { Selection = new SelectionRequest { Kind = "explicit", AccountId = rig.A, HeaderIds = [early] } });
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.StatusCode == HttpStatusCode.UnprocessableEntity, $"{(int)resp.StatusCode}: {body}");
        using var problem = System.Text.Json.JsonDocument.Parse(body);
        Assert.Equal("rate-unavailable", problem.RootElement.GetProperty("code").GetString());
        Assert.Equal(first, problem.RootElement.GetProperty("transferHeaderId").GetGuid());
        var missing = Assert.Single(problem.RootElement.GetProperty("rateUnavailable").EnumerateArray());
        Assert.Equal("2025-06-01", missing.GetProperty("date").GetString());
        Assert.Contains("2025-06-01", problem.RootElement.GetProperty("detail").GetString(), StringComparison.Ordinal);

        await using var db = Db.NewDbContext();
        Assert.True(await db.TxnHeaders.AsNoTracking().AnyAsync(h => h.Id == early && !h.IsHidden));
        Assert.Equal(before, await SnapshotAsync(first));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_transfer_out_of_step_before_a_write_that_still_lacks_a_rate_is_left_listed_and_does_not_block_the_write(Boundary.Position p)
    {
        await using var rig = await EuroRigAsync(p, "2025-01-01");
        var early = await LotsAsync(rig);
        var (first, _) = await rig.ChainAsync();
        // The early lot moved past both moves by a write that re-plans nothing: the first move
        // is out of step, and its re-plan needs the later lot's rate, which is missing.
        await using (var context = Db.NewServiceFactory().Create())
        {
            var row = await context.TxnHeaders.SingleAsync(h => h.Id == early);
            row.PostedAt = Utc(2026, 6, 1);
            await context.SaveUncheckedUnderGuardAsync(rig.Id,
                "a lot re-dated by a write that re-plans no later transfer, which leaves the first move out of step");
        }
        Assert.Equal(first, Assert.Single((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Mismatches).HeaderId);
        var stale = await SnapshotAsync(first);

        // The trade-commission switch judges every transfer out of the brokerage from its
        // start: the first move is left as the write found it, listed, and the switch saves.
        await BalanceEffects.AssertBalanceEffectAsync(rig.Id, BalanceWriter.TradeCommission, async () => await rig.OkAsync(
            await TradeCommission.PatchAsync(rig.Factory, rig.Id, rig.A, enabled: true)));
        Assert.Equal(first, Assert.Single((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Mismatches).HeaderId);
        Assert.Equal(stale, await SnapshotAsync(first));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_category_amounts_repair_reports_a_fee_line_whose_later_transfer_needs_a_missing_rate_and_mirrors_the_rest(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.OkAsync(await TradeCommission.PatchAsync(rig.Factory, rig.Id, rig.A, enabled: true));
        var early = await LotsAsync(rig, earlyFee: 7m);
        // A bank row with a category line, beside the trade: no transfer reads it.
        var checking = await rig.Ledger.AddBankAccountAsync("Checking");
        var created = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/transactions", new CreateTransactionRequest
        {
            PostedAt = Imported, SourceAccountId = checking.Id,
            Postings = [new TransactionPosting { CounterpartyAccountId = rig.Fees, Amount = -4m }],
        });
        Assert.True(created.StatusCode == HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        var bankRow = (await created.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>()).GetProperty("headerId").GetGuid();
        // Both category lines no longer the cash line negated: what the finding repairs.
        await using (var context = Db.NewServiceFactory().Create())
        {
            foreach (var header in new[] { early, bankRow })
                (await context.TxnLegs.SingleAsync(l => l.HeaderId == header && l.AccountId == rig.Fees)).Amount = 3m;
            await context.SaveUncheckedUnderGuardAsync(rig.Id,
                "category lines left unmirrored by an earlier release, which the category-amounts finding lists");
        }
        var (first, _) = await rig.ChainAsync();
        // The second brokerage then in euros, no rate typed: the first move, planned in one
        // currency, is across two and still holds its lots by shares and dates.
        await rig.OkAsync(await rig.Client.PatchAsJsonAsync($"/api/ledgers/{rig.Id}/accounts/{rig.B}",
            new UpdateAccountRequest { CurrencyCode = "EUR" }));
        var before = await SnapshotAsync(first);

        // Mirrored, the trade's fee changes the early lot's cost, which the first move must
        // carry, priced in euros on a day with no rate: the trade's line is reported, not
        // repaired, and the bank row's is mirrored.
        var resp = await rig.Client.PostAsync(
            $"/api/ledgers/{rig.Id}/balances/consistency/{ConsistencyProjections.CategoryAmounts}/repair", content: null);
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.StatusCode == HttpStatusCode.OK, $"{(int)resp.StatusCode}: {body}");
        using var result = System.Text.Json.JsonDocument.Parse(body);
        var left = Assert.Single(result.RootElement.GetProperty("notRepaired").EnumerateArray());
        Assert.Equal(early, left.GetProperty("headerId").GetGuid());
        Assert.Equal(ConsistencyReasons.RateUnavailable, left.GetProperty("reason").GetString());
        Assert.Contains("2025-01-01", left.GetProperty("field").GetString(), StringComparison.Ordinal);

        await using var db = Db.NewDbContext();
        Assert.Equal(3m, (await db.TxnLegs.AsNoTracking().SingleAsync(l => l.HeaderId == early && l.AccountId == rig.Fees)).Amount);
        Assert.Equal(4m, (await db.TxnLegs.AsNoTracking().SingleAsync(l => l.HeaderId == bankRow && l.AccountId == rig.Fees)).Amount);
        Assert.Equal(before, await SnapshotAsync(first));
        Assert.True((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Healthy);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_currency_edit_that_puts_a_transfer_already_out_of_step_across_currencies_leaves_it_listed_and_saves(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var early = await LotsAsync(rig);
        var (first, _) = await rig.ChainAsync();
        // In one currency, the first move out of step by a write that re-plans nothing.
        await using (var context = Db.NewServiceFactory().Create())
        {
            var row = await context.TxnHeaders.SingleAsync(h => h.Id == early);
            row.PostedAt = Utc(2026, 6, 1);
            await context.SaveUncheckedUnderGuardAsync(rig.Id,
                "a lot re-dated by a write that re-plans no later transfer, which leaves the first move out of step");
        }
        Assert.Equal(first, Assert.Single((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Mismatches).HeaderId);
        var stale = await SnapshotAsync(first);

        // The second brokerage in euros, no rate typed: the first move, now across
        // currencies, cannot be priced. It was out of step before the edit, judged so before
        // the relabel, so it is left listed and the edit saves.
        await BalanceEffects.AssertBalanceEffectAsync(rig.Id, BalanceWriter.AccountCurrency, async () => await rig.OkAsync(
            await rig.Client.PatchAsJsonAsync($"/api/ledgers/{rig.Id}/accounts/{rig.B}", new UpdateAccountRequest { CurrencyCode = "EUR" })));
        Assert.Equal(first, Assert.Single((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Mismatches).HeaderId);
        Assert.Equal(stale, await SnapshotAsync(first));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_write_to_a_position_that_joins_a_guard_declaring_no_later_transfers_is_refused(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await LotsAsync(rig);
        await rig.ChainAsync();

        // A caller's guard that declares no set, around a write that touches a position, would
        // re-plan nothing: the joined step refuses rather than find nothing.
        await using var context = Db.NewRequestDbContextAsUser(rig.Ledger.UserId);
        await using var write = await context.BeginLedgerWriteAsync(rig.Id);
        _ = await context.BeginBalanceGuardAsync(write, rig.Id, BalanceWriter.Create, BalanceEffect.Inserts(1), CancellationToken.None);
        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => LaterTransfers.FindAsync(
            context, TimeProvider.System, rig.Id,
            [WalkPlace.At(rig.AHoldings, rig.Security, Utc(2024, 1, 1), null)], null, null, CancellationToken.None));
        Assert.Contains("declares no later transfers", refused.Message, StringComparison.Ordinal);
    }

    private const string OfxReinvestStatement = """
        OFXHEADER:100
        DATA:OFXSGML
        VERSION:102
        SECURITY:NONE
        ENCODING:USASCII
        CHARSET:1252
        COMPRESSION:NONE
        OLDFILEUID:NONE
        NEWFILEUID:NONE

        <OFX>
        <SIGNONMSGSRSV1>
        <SONRS>
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <DTSERVER>20260201120000
        <LANGUAGE>ENG
        </SONRS>
        </SIGNONMSGSRSV1>
        <INVSTMTMSGSRSV1>
        <INVSTMTTRNRS>
        <TRNUID>0
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <INVSTMTRS>
        <DTASOF>20260131120000
        <CURDEF>USD
        <INVACCTFROM>
        <BROKERID>brokerX
        <ACCTID>INV-0001
        </INVACCTFROM>
        <INVTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        <REINVEST>
        <INVTRAN>
        <FITID>INV-FITID-REPLAN-REINV
        <DTTRADE>20260120
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <INCOMETYPE>DIV
        <TOTAL>-108.47
        <SUBACCTSEC>CASH
        <UNITS>4.321
        <UNITPRICE>25.10
        </REINVEST>
        </INVTRANLIST>
        </INVSTMTRS>
        </INVSTMTTRNRS>
        </INVSTMTMSGSRSV1>
        <SECLISTMSGSRSV1>
        <SECLIST>
        <STOCKINFO>
        <SECINFO>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SECNAME>Fake Test Stock
        <TICKER>FAKE
        </SECINFO>
        </STOCKINFO>
        </SECLIST>
        </SECLISTMSGSRSV1>
        </OFX>
        """;
}
