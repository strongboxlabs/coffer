using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// FIFO cost basis + realized gains (ADR-0064). Drives the live investment-create
/// path (which runs the recompute engine) with a buy-low / buy-high / partial-sell
/// history, then checks that realized gain consumes the OLDEST lot (FIFO) and the
/// remaining holding basis is the newer lot — the discriminator vs average cost.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class RealizedGainsTests : DatabaseTest
{
    public RealizedGainsTests(PostgresFixture fixture, ITestOutputHelper output)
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

    [Fact]
    public async Task Partial_sale_realizes_fifo_gain_and_leaves_newer_lot_basis()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var holdings = brokerage.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        async Task Trade(string action, decimal shares, decimal price, DateTime at)
        {
            var resp = await client.PostAsJsonAsync(
                $"/api/ledgers/{ledger.LedgerId}/investment-transactions",
                new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = brokerage.Id,
                    Action = action,
                    SecurityId = security,
                    Shares = shares,
                    Price = price,
                    PostedAt = at,
                });
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        }

        // Buy a lot (lot 1), buy an equal-sized lot at twice the price (lot 2), then
        // sell one lot's worth of shares at a price above both.
        await Trade("buy", 10m, 100m, new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc));
        await Trade("buy", 10m, 200m, new DateTime(2026, 2, 1, 12, 0, 0, DateTimeKind.Utc));
        await Trade("sell", -10m, 250m, new DateTime(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc));

        // Realized gain: FIFO consumes the cheaper lot 1 → the gain is the proceeds
        // less lot 1's basis. (Average cost would subtract the mean of the two lots'
        // bases and give a smaller gain — this asserts FIFO.)
        var realized = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        var row = Assert.Single(realized.Rows);
        Assert.Equal(security, row.SecurityId);
        Assert.Equal(2500m, row.Proceeds);
        Assert.Equal(1000m, row.CostBasisSold);
        Assert.Equal(1500m, row.RealizedGain);
        Assert.Equal(1500m, realized.TotalRealizedGain);

        // Remaining holding: lot 2's shares at lot 2's own basis (FIFO), not the
        // average of the two lots' bases.
        await using var db = Db.NewDbContext();
        var holding = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == holdings && h.SecurityId == security);
        Assert.Equal(10m, holding.Quantity);
        Assert.Equal(2000m, holding.CostBasis);
    }

    /// <summary>
    /// Realized gains read back correctly at BOTH magnitudes (<see cref="Boundary"/>).
    /// </summary>
    /// <remarks>
    /// Mig 182. The FIFO recompute computes
    /// <c>cost_basis_sold = consumed_qty × unit_cost</c>. Both are NUMERIC(25,12)
    /// (quantity always; unit_cost since mig 180), so a FRACTIONAL-share lot times a
    /// 12dp unit_cost yields up to 24 decimal places. At a seven-figure position that
    /// is around 30 significant digits — past .NET decimal's ceiling — so an
    /// unconstrained numeric column would store the 24dp value and RealizedGainsAsync
    /// would throw System.OverflowException reading it back. mig 182 constrains the
    /// money columns to NUMERIC(19,2), so the value is stored 2dp and reads fine.
    /// <para>
    /// The typical case runs the same assertions at whole shares and three-figure
    /// money, so a failure distinguishes "broken at scale" from "broken everywhere".
    /// </para>
    /// </remarks>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Realized_gains_read_without_decimal_overflow(Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var security = await ledger.AddSecurityAsync("Bond Fund", "BDFA");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        async Task Trade(string action, decimal shares, decimal price, DateTime at)
        {
            var resp = await client.PostAsJsonAsync(
                $"/api/ledgers/{ledger.LedgerId}/investment-transactions",
                new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = brokerage.Id, Action = action, SecurityId = security,
                    Shares = shares, Price = price, PostedAt = at,
                });
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        }

        // Buy the whole position, then sell all of it, so cost_basis_sold consumes the
        // lot in full — the multiplication that overflowed.
        await Trade("buy",   p.Quantity, p.BuyPrice,  new DateTime(2020, 1, 1, 12, 0, 0, DateTimeKind.Utc));
        await Trade("sell", -p.Quantity, p.SellPrice, new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc));

        // The read itself is the assertion: with unconstrained columns this line throws OverflowException.
        var realized = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        var single = Assert.Single(realized.Rows);
        // A single-currency ledger converts nothing, so every figure is present.
        var row = (Proceeds: single.Proceeds!.Value, CostBasisSold: single.CostBasisSold!.Value,
            RealizedGain: single.RealizedGain!.Value);

        // Money is stored at MoneyScale (no 24dp noise survived) ...
        Assert.Equal(Math.Round(row.Proceeds, Boundary.MoneyScale), row.Proceeds);
        Assert.Equal(Math.Round(row.CostBasisSold, Boundary.MoneyScale), row.CostBasisSold);
        Assert.Equal(Math.Round(row.RealizedGain, Boundary.MoneyScale), row.RealizedGain);
        // ... and matches the expected totals. The tolerance is a cent only where the
        // basis doesn't divide evenly, because unit_cost is re-derived from the stored
        // 2dp basis and the recomputed total can land either side.
        Assert.True(Math.Abs(row.CostBasisSold - p.Basis) <= p.Tolerance,
            $"{p.Name}: cost {row.CostBasisSold}, expected {p.Basis}");
        Assert.True(Math.Abs(row.Proceeds - p.Proceeds) <= p.Tolerance,
            $"{p.Name}: proceeds {row.Proceeds}, expected {p.Proceeds}");
        Assert.Equal(row.Proceeds - row.CostBasisSold, row.RealizedGain);
    }

    [Fact]
    public async Task Sale_straddling_one_year_splits_gain_short_vs_long_term()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        async Task Trade(string action, decimal shares, decimal price, DateTime at)
        {
            var resp = await client.PostAsJsonAsync(
                $"/api/ledgers/{ledger.LedgerId}/investment-transactions",
                new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = brokerage.Id,
                    Action = action,
                    SecurityId = security,
                    Shares = shares,
                    Price = price,
                    PostedAt = at,
                });
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        }

        // Lot 1 held more than two years (long-term). Lot 2, an equal-sized lot at
        // twice the price, held about a month (short-term). Sell one and a half
        // lots' worth at a higher price → FIFO consumes all of lot 1 (LT) + half of
        // lot 2 (ST), straddling the one-year line.
        await Trade("buy", 10m, 100m, new DateTime(2024, 1, 1, 12, 0, 0, DateTimeKind.Utc));
        await Trade("buy", 10m, 200m, new DateTime(2026, 2, 1, 12, 0, 0, DateTimeKind.Utc));
        await Trade("sell", -15m, 300m, new DateTime(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc));

        var realized = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, null, null, null, null);
        var row = Assert.Single(realized.Rows);

        // Total: the cost is lot 1's whole basis plus half of lot 2's — two equal
        // parts, since half the shares at twice the price cost the same — and the
        // gain is the proceeds less that cost.
        Assert.Equal(4500m, row.Proceeds);
        Assert.Equal(2000m, row.CostBasisSold);
        Assert.Equal(2500m, row.RealizedGain);

        // Long-term: lot 1's shares take their pro-rata share of the proceeds (by
        // quantity) less lot 1's basis. Short-term: the half of lot 2 takes the rest
        // of the proceeds less its half of lot 2's basis.
        Assert.Equal(2000m, row.RealizedGainLongTerm);
        Assert.Equal(500m, row.RealizedGainShortTerm);
        Assert.Equal(2000m, realized.TotalRealizedGainLongTerm);
        Assert.Equal(500m, realized.TotalRealizedGainShortTerm);
    }

    /// <summary>
    /// Every stored realized-gains figure must be bounded to the money scale. The
    /// columns are plain NUMERIC — nothing in the schema constrains them — and the
    /// values are products of a division (take x unit_cost, unit_cost = amount /
    /// quantity), a shape Postgres will take past 30 digits. System.Decimal holds
    /// 28-29 and Npgsql throws rather than truncate, so an unbounded value is an
    /// unreadable one. Asserted so the property is enforced rather than being a
    /// lucky feature of the current data.
    /// </summary>
    [Fact]
    public async Task Stored_realized_gains_are_bounded_to_the_money_scale()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var holdings = brokerage.HoldingsAccountId!.Value;
        var sec = await ledger.AddSecurityAsync("Fractional", "FRAC");

        // Large, non-terminating, and consumed fractionally — the shape that pushes
        // take x unit_cost past the decimal limit.
        await ledger.AddTransactionPairAsync(brokerage.Id, bank.Id, 500_000_000m, new DateTime(2020, 1, 10, 0, 0, 0, DateTimeKind.Utc));
        await ledger.AddHoldingAsync(holdings, sec, 0m, 0m);
        await ledger.AddInvestmentBuyAsync(
            brokerage.Id, holdings, sec, 7.000000000001m, 14_285_714.285714m, new DateTime(2020, 1, 10, 0, 0, 0, DateTimeKind.Utc));
        await ledger.AddInvestmentBuyAsync(
            brokerage.Id, holdings, sec, -3.333333333333m, 40_000_000m, new DateTime(2022, 6, 1, 0, 0, 0, DateTimeKind.Utc));
        await ledger.RecomputeHoldingsAsync();

        await using var conn = Db.OpenServiceConnection();
        var rows = (await Dapper.SqlMapper.QueryAsync<string>(conn,
            """
            SELECT unnest(ARRAY[
                proceeds::text, cost_basis_sold::text, realized_gain::text,
                proceeds_lt::text, cost_basis_sold_lt::text, realized_gain_lt::text])
            FROM realized_gains WHERE ledger_id = @l
            """, new { l = ledger.LedgerId })).ToList();

        Assert.NotEmpty(rows);
        foreach (var v in rows)
        {
            var dot = v.IndexOf('.');
            var scale = dot < 0 ? 0 : v.Length - dot - 1;
            Assert.True(scale <= 4, $"stored money value {v} has scale {scale}, expected <= 4");
            // And it must round-trip into a decimal, which is the failure this guards.
            Assert.True(decimal.TryParse(v, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out _),
                $"stored value {v} does not fit System.Decimal");
        }
    }

    [Fact]
    public async Task Realized_gain_is_rounded_once_to_the_scale_its_column_has()
    {
        // The realized_gains money columns are NUMERIC(19,2) (mig 182). Rounding to
        // 4dp first makes Postgres round a SECOND time on assignment, and double
        // rounding shifts the stored value by a cent whenever the tail sits in the
        // band where the two orders disagree. Mig 209 rounds once, at the column's
        // own scale.
        //
        // Only a disposal whose tail lands in that band is hit, and fixtures that
        // produce clean 2dp values never reach it. So this fixture is built to land
        // IN the band rather than near it:
        //
        //   buy  one share at a round price  -> the unit cost is exact
        //   sell a seven-decimal fraction of that share at the same price
        //        -> proceeds are rounded to the cent and lose the sub-cent tail;
        //           basis is fraction x unit cost and keeps it;
        //           so the gain is a negative tail just UNDER half a cent
        //
        //   ROUND(gain, 4) lifts that tail to exactly half a cent, which the (19,2)
        //   column then rounds away from zero to minus one cent       (double rounding)
        //   ROUND(gain, 2) gives zero, and zero is what is stored          (correct)
        //
        // The odd share count is the whole point; a round quantity cannot reach the band.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var security = await ledger.AddSecurityAsync("Fractional Fund", "FRAC");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        async Task Trade(string action, decimal shares, decimal price, DateTime at)
        {
            var resp = await client.PostAsJsonAsync(
                $"/api/ledgers/{ledger.LedgerId}/investment-transactions",
                new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = brokerage.Id,
                    Action = action,
                    SecurityId = security,
                    Shares = shares,
                    Price = price,
                    PostedAt = at,
                });
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        }

        await Trade("buy", 1m, 100m, new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc));
        await Trade("sell", -0.1000496m, 100m, new DateTime(2026, 2, 1, 12, 0, 0, DateTimeKind.Utc));

        await using var db = Db.NewDbContext();
        var stored = await db.RealizedGains.AsNoTracking()
            .Where(r => r.LedgerId == ledger.LedgerId && r.SecurityId == security)
            .Select(r => r.RealizedGain)
            .SingleAsync();

        // Zero, not minus a cent. Rounding twice is the only way to reach a whole cent
        // from a tail that is under half a cent.
        Assert.Equal(0.00m, stored);
    }

    /// <summary>
    /// The engine behind MCP <c>realized_gains</c> (ADR-0118): several brokerages, the sales
    /// under the tax treatments asked for (a brokerage with none is NotSet, never Taxable),
    /// each security's row naming the treatments among its sales, and each sale with its
    /// lots on request, newest first.
    /// </summary>
    [Fact]
    public async Task Realized_gains_for_several_brokerages_by_tax_treatment_with_each_sale()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var taxable = await ledger.AddInvestmentAccountAsync("Brokerage");
        var unset = await ledger.AddInvestmentAccountAsync("Second Brokerage");
        var other = await ledger.AddInvestmentAccountAsync("Third Brokerage");
        await using (var ctx = Db.NewDbContext())
        {
            await ctx.Accounts.Where(a => a.Id == taxable.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.TaxStatus, "taxable"));
        }
        var fund = await ledger.AddSecurityAsync("Index Fund", "IDX");
        foreach (var (brokerage, sold) in new[] { (taxable, 3m), (unset, 4m), (other, 5m) })
        {
            var holdings = brokerage.HoldingsAccountId!.Value;
            await ledger.AddHoldingAsync(holdings, fund, 0m, 0m);
            await ledger.AddInvestmentBuyAsync(brokerage.Id, holdings, fund, 10m, 100m, new DateTime(2025, 1, 6, 0, 0, 0, DateTimeKind.Utc));
            await ledger.AddInvestmentSellAsync(
                brokerage.Id, holdings, fund, sold, 120m, new DateTime(2026, 2, (int)sold, 0, 0, 0, DateTimeKind.Utc));
        }
        await ledger.RecomputeHoldingsAsync();
        var repo = new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System);

        var two = await repo.RealizedGainsAsync(
            ledger.LedgerId, null, null, [taxable.Id, unset.Id], null, null, includeSales: true, today: null, default);
        var row = Assert.Single(two.Rows);
        Assert.Equal(7m * 20m, row.RealizedGain);
        Assert.Equal(["Taxable", "NotSet"], row.TaxTreatments!);
        Assert.Equal(
            [(unset.Id, "NotSet", 4m, 80m), (taxable.Id, "Taxable", 3m, 60m)],
            two.Sales!.Select(s => (s.AccountId, s.TaxTreatment, s.Quantity, s.Figures.Gain!.Value)));
        Assert.All(two.Sales!, s => Assert.Equal(s.Figures.Cost, Assert.Single(s.Lots).Cost));

        var notSet = await repo.RealizedGainsAsync(
            ledger.LedgerId, null, null, null, null, [ReportTaxTreatment.NotSet], includeSales: false, today: null, default);
        Assert.Equal(9m * 20m, notSet.TotalRealizedGain);
        Assert.Null(notSet.Sales);

        await Assert.ThrowsAsync<ReportRequestException>(() => repo.RealizedGainsAsync(
            ledger.LedgerId, null, null, [taxable.HoldingsAccountId!.Value], null, null, false, null, default));
    }
}
