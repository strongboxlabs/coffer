using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsPerformanceSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// What the Holdings performance report counts as inside the holdings it shows: the accounts and
/// securities it is filtered to, shares moving in kind across the edge of the accounts picked and
/// between two inside it, positions in another currency, and the benchmark beside it. Each
/// expected value is worked out here from what a case stores.
/// </summary>
/// <remarks>Synthetic data only. The common stock is ten shares bought at 100 on 2024-01-10 and
/// priced 110 from 2024-03-01, read to the end of March.</remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsPerformancePerimeterTests : DatabaseTest
{
    public HoldingsPerformancePerimeterTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime EndOfMarch = Utc(2024, 4, 1);

    private static HoldingPerformanceRow Only(HoldingsPerformanceResult r) => Assert.Single(r.Holdings);

    // ----- accounts and securities ---------------------------------------------------------

    private sealed record Pair(
        SyntheticLedger Ledger, AccountRow First, AccountRow Second, Guid FirstSecurity, Guid SecondSecurity);

    /// <summary>Two brokerages, each holding its own security: ten at 100, then 110 and 120.</summary>
    private async Task<Pair> TwoBrokeragesAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var first = await ledger.AddInvestmentAccountAsync("First Brokerage");
        var second = await ledger.AddInvestmentAccountAsync("Second Brokerage");
        var x = await ledger.AddSecurityAsync("Alpha", "ALP");
        var y = await ledger.AddSecurityAsync("Beta", "BET");
        await ledger.AddInvestmentBuyAsync(first.Id, first.HoldingsAccountId!.Value, x, 10m, 100m, Utc(2024, 1, 10));
        await ledger.AddInvestmentBuyAsync(second.Id, second.HoldingsAccountId!.Value, y, 10m, 100m, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(x, 110m, Utc(2024, 3, 1));
        await ledger.AddSecurityPriceAsync(y, 120m, Utc(2024, 3, 1));
        return new Pair(ledger, first, second, x, y);
    }

    /// <summary>
    /// The accounts picked and the securities picked narrow the rows and the combined line, and
    /// the scope says which: none is the ledger, one is the account (in its own currency), more
    /// is a group.
    /// </summary>
    [Fact]
    public async Task The_account_and_security_filters_narrow_the_rows_and_the_combined_line()
    {
        var p = await TwoBrokeragesAsync();

        var ledger = await RunAsync(Db, p.Ledger, null, EndOfMarch);
        var firstOnly = await RunAsync(Db, p.Ledger, null, EndOfMarch, accountIds: [p.First.Id]);
        var both = await RunAsync(Db, p.Ledger, null, EndOfMarch, accountIds: [p.First.Id, p.Second.Id]);
        var secondSecurity = await RunAsync(Db, p.Ledger, null, EndOfMarch, securityIds: [p.SecondSecurity]);
        var neither = await RunAsync(Db, p.Ledger, null, EndOfMarch, accountIds: [p.First.Id], securityIds: [p.SecondSecurity]);

        Assert.Equal(("ledger", 2), (ledger.Scope, ledger.Holdings.Count));
        Assert.Equal(("account", 1), (firstOnly.Scope, firstOnly.Holdings.Count));
        Assert.Equal(("accounts", 2), (both.Scope, both.Holdings.Count));
        Assert.Equal("ALP", Only(firstOnly).Ticker);
        Assert.Equal(0.10, firstOnly.Combined.TimeWeightedCumulative!.Value, 9);
        Assert.Equal("BET", Only(secondSecurity).Ticker);
        Assert.Equal(0.20, secondSecurity.Combined.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(0.15, ledger.Combined.TimeWeightedCumulative!.Value, 9);   // 2300 over 2000: pooled
        Assert.Empty(neither.Holdings);
        foreach (var r in new[] { ledger, firstOnly, both, secondSecurity, neither }) AssertConsistent(r);
    }

    /// <summary>An id that is not one of the ledger's brokerages is refused, never read as an empty portfolio.</summary>
    [Fact]
    public async Task An_account_that_is_not_a_brokerage_is_refused()
    {
        var p = await TwoBrokeragesAsync();
        var bank = await p.Ledger.AddBankAccountAsync("Checking");

        await Assert.ThrowsAsync<ReportRequestException>(
            () => RunAsync(Db, p.Ledger, null, EndOfMarch, accountIds: [bank.Id]));
        await Assert.ThrowsAsync<ReportRequestException>(
            () => RunAsync(Db, p.Ledger, null, EndOfMarch, accountIds: [p.First.Id, bank.Id]));
        await Assert.ThrowsAsync<ReportRequestException>(
            () => RunAsync(Db, p.Ledger, null, EndOfMarch, accountIds: [Guid.NewGuid()]));
    }

    // ----- shares moving in kind -------------------------------------------------------------

    /// <summary>
    /// Ten shares bought in the first brokerage on January 10, moved in kind to the second on
    /// February 15 carrying a price of 105, and priced 110 from March 1.
    /// </summary>
    private async Task<Pair> MovedInKindAsync()
    {
        var p = await TwoBrokeragesAsync();
        var moved = await p.Ledger.AddSecurityAsync("Moved", "MOV");
        await p.Ledger.AddInvestmentBuyAsync(
            p.First.Id, p.First.HoldingsAccountId!.Value, moved, 10m, 100m, Utc(2024, 1, 10));
        await p.Ledger.AddTransferSharesAsync(
            p.First.Id, p.First.HoldingsAccountId!.Value, p.Second.Id, p.Second.HoldingsAccountId!.Value,
            moved, 10m, 105m, Utc(2024, 2, 15));
        await p.Ledger.AddSecurityPriceAsync(moved, 110m, Utc(2024, 3, 1));
        return p with { SecondSecurity = moved };
    }

    /// <summary>
    /// A move between two accounts picked is no money across the edge: the holding is read as
    /// if it had stayed, +10% on 1000, one row, and the shares are where they ended.
    /// </summary>
    [Fact]
    public async Task A_move_between_two_selected_accounts_cancels()
    {
        var p = await MovedInKindAsync();

        var r = await RunAsync(Db, p.Ledger, null, EndOfMarch, securityIds: [p.SecondSecurity]);

        var row = Only(r);
        Assert.Equal(0.10, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(10m, row.EndShares);
        Assert.Equal(1100m, row.EndValue);
        Assert.Equal(1000m, row.NetBought);
        Assert.Equal(100m, row.Gain);
        Assert.Equal(Utc(2024, 1, 10), row.CoveredFrom);
        AssertConsistent(r);
    }

    /// <summary>
    /// Shares arriving from an account that is not picked are money in at the day's valuation
    /// price (100: a move prices no day), and the holding is measured from then: 100 to 110.
    /// </summary>
    [Fact]
    public async Task Shares_arriving_in_kind_from_outside_are_money_in_at_the_valuation_price()
    {
        var p = await MovedInKindAsync();

        var r = await RunAsync(
            Db, p.Ledger, null, EndOfMarch, accountIds: [p.Second.Id], securityIds: [p.SecondSecurity]);

        var row = Only(r);
        Assert.Equal(0.10, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(1000m, row.NetBought);
        Assert.Equal(1100m, row.EndValue);
        Assert.Equal(Utc(2024, 2, 15), row.CoveredFrom);
        Assert.Equal(D(2024, 2, 15), row.AddedOn);
        AssertConsistent(r);
    }

    /// <summary>
    /// Shares leaving in kind in full to an account that is not picked are money out at the
    /// position's value just before the move (ten shares at the day's price of 150), never at
    /// what the move carries: the holding was bought at 100 and left worth 150, +50%, whether
    /// the move carries the lots' basis (as the writer does), a made-up price, or nothing.
    /// </summary>
    [Theory]
    [InlineData(100)]
    [InlineData(105)]
    [InlineData(0)]
    public async Task Shares_leaving_in_kind_are_money_out_at_the_valuation_price_not_the_carried_amount(int carried)
    {
        var p = await TwoBrokeragesAsync();
        var moved = await p.Ledger.AddSecurityAsync("Moved", "MOV");
        await p.Ledger.AddInvestmentBuyAsync(
            p.First.Id, p.First.HoldingsAccountId!.Value, moved, 10m, 100m, Utc(2024, 1, 10));
        await p.Ledger.AddSecurityPriceAsync(moved, 150m, Utc(2024, 2, 1));
        await p.Ledger.AddTransferSharesAsync(
            p.First.Id, p.First.HoldingsAccountId!.Value, p.Second.Id, p.Second.HoldingsAccountId!.Value,
            moved, 10m, carried, Utc(2024, 2, 15));

        var r = await RunAsync(
            Db, p.Ledger, null, EndOfMarch, accountIds: [p.First.Id], securityIds: [moved]);

        var row = Only(r);
        Assert.Equal(0.50, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(-500m, row.NetBought);
        Assert.Equal(500m, row.Gain);
        Assert.Null(row.EndShares);
        Assert.Equal(D(2024, 2, 15), row.SoldOn);
        Assert.Equal(row.TimeWeightedCumulative, r.Combined.TimeWeightedCumulative);
        AssertConsistent(r);

        // The same shares arriving are valued at the same day's price: money in 1500, so the
        // two ends of one move are one figure.
        var arriving = await RunAsync(
            Db, p.Ledger, null, EndOfMarch, accountIds: [p.Second.Id], securityIds: [moved]);
        Assert.Equal(1500m, Only(arriving).NetBought);
    }

    /// <summary>
    /// The same full move out at every magnitude of the boundary matrix: ten (or a fractional
    /// count of) shares bought at the position's buy price, worth its sell price when they leave
    /// in kind carrying the lots' basis, return the price's move and are measured at the
    /// position's value, not at the basis they carry.
    /// </summary>
    [Theory]
    [MemberData(nameof(Positions))]
    public async Task A_full_move_out_in_kind_is_measured_at_the_valuation_price_at_every_magnitude(Boundary.Position position)
    {
        var p = await TwoBrokeragesAsync();
        var moved = await p.Ledger.AddSecurityAsync("Moved", "MOV", shareDecimals: Boundary.QuantityScale);
        await p.Ledger.AddBoundaryPositionAsync(
            p.First.Id, p.First.HoldingsAccountId!.Value, moved, position, Utc(2024, 1, 10));
        await p.Ledger.AddSecurityPriceAsync(moved, position.SellPrice, Utc(2024, 2, 1));
        await p.Ledger.AddTransferSharesAsync(
            p.First.Id, p.First.HoldingsAccountId!.Value, p.Second.Id, p.Second.HoldingsAccountId!.Value,
            moved, position.Quantity, position.BuyPrice, Utc(2024, 2, 15));
        await p.Ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(
            Db, p.Ledger, null, EndOfMarch, accountIds: [p.First.Id], securityIds: [moved]);

        var row = Only(r);
        Assert.Equal((double)position.Ratio - 1.0, row.TimeWeightedCumulative!.Value, 6);
        Assert.Null(row.EndShares);
        var tolerance = (double)position.Tolerance + 0.01;
        Assert.Equal((double)position.Basis, (double)(row.NetBought!.Value + position.Proceeds), tolerance);
        Assert.Equal((double)position.Gain, (double)row.Gain!.Value, tolerance);
        AssertConsistent(r);
    }

    public static TheoryData<Boundary.Position> Positions => Boundary.Positions;

    // ----- currencies --------------------------------------------------------------------------

    private sealed record Currencies(SyntheticLedger Ledger, AccountRow Euro, AccountRow Dollar);

    /// <summary>
    /// A euro brokerage and a dollar one in a dollar ledger, each holding ten shares bought at
    /// 100 on January 10: the euro one priced 110 euros from March 1, the dollar one 120 dollars.
    /// </summary>
    private async Task<Currencies> EuroAndDollarAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var euro = await ledger.AddInvestmentAccountAsync("Euro Brokerage", currencyCode: "EUR");
        var dollar = await ledger.AddInvestmentAccountAsync("Dollar Brokerage");
        var inEuro = await ledger.AddSecurityAsync("Euro Fund", "EUF");
        var inDollar = await ledger.AddSecurityAsync("Dollar Fund", "DOF");
        await ledger.AddInvestmentBuyAsync(euro.Id, euro.HoldingsAccountId!.Value, inEuro, 10m, 100m, Utc(2024, 1, 10));
        await ledger.AddInvestmentBuyAsync(dollar.Id, dollar.HoldingsAccountId!.Value, inDollar, 10m, 100m, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(inEuro, 110m, Utc(2024, 3, 1), currencyCode: "EUR");
        await ledger.AddSecurityPriceAsync(inDollar, 120m, Utc(2024, 3, 1));
        return new Currencies(ledger, euro, dollar);
    }

    /// <summary>
    /// A position in another currency converts at each instant's own day before anything is
    /// pooled: a euro worth a dollar when the shares were bought and a fifth more at the end
    /// turns +10% into +32%, and the pool is 2520 over 2000.
    /// </summary>
    [Fact]
    public async Task A_position_in_another_currency_converts_at_each_days_rate()
    {
        var c = await EuroAndDollarAsync();
        await BenchmarkSeed.SeedRatesAsync(
            Db, c.Ledger, "EUR", "USD", D(2024, 1, 1), D(2024, 4, 1), D(2024, 4, 1),
            day => day < D(2024, 3, 1) ? 1.00m : 1.20m);

        var r = await RunAsync(Db, c.Ledger, null, EndOfMarch);

        Assert.Equal("USD", r.CurrencyCode);
        var euro = r.Holdings.Single(h => h.Ticker == "EUF");
        Assert.Equal(1.32 - 1.0, euro.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(1320m, euro.EndValue);
        Assert.Equal(1000m, euro.NetBought);
        Assert.Equal(320m, euro.Gain);
        Assert.Equal(0.20, r.Holdings.Single(h => h.Ticker == "DOF").TimeWeightedCumulative!.Value, 9);
        Assert.Equal(2520.0 / 2000.0 - 1.0, r.Combined.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(2520m, r.Combined.EndValue);
        AssertConsistent(r);

        // One account is in its own currency, with nothing converted.
        var alone = await RunAsync(Db, c.Ledger, null, EndOfMarch, accountIds: [c.Euro.Id]);
        Assert.Equal("EUR", alone.CurrencyCode);
        Assert.Equal(0.10, Only(alone).TimeWeightedCumulative!.Value, 9);
        Assert.Equal(1100m, Only(alone).EndValue);
    }

    /// <summary>
    /// With no euro rate stored the euro row has no figure and names the missing pair and day;
    /// the dollar row is whole; and the combined line is not a partial sum but null with the
    /// same reason, on every date.
    /// </summary>
    [Fact]
    public async Task A_missing_rate_stops_that_row_and_the_combined_line_and_no_other()
    {
        var c = await EuroAndDollarAsync();

        var r = await RunAsync(Db, c.Ledger, null, EndOfMarch);

        var euro = r.Holdings.Single(h => h.Ticker == "EUF");
        Assert.Null(euro.TimeWeightedCumulative);
        Assert.Null(euro.EndValue);
        Assert.Null(euro.NetBought);
        Assert.Null(euro.Gain);
        Assert.Equal(ReturnsSeriesReasons.RateUnavailable, euro.Reason);
        Assert.NotEmpty(euro.RateUnavailable);
        Assert.All(euro.RateUnavailable, w => Assert.Equal(("EUR", "USD"), (w.FromCurrency, w.ToCurrency)));
        var dollar = r.Holdings.Single(h => h.Ticker == "DOF");
        Assert.Equal(0.20, dollar.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(1200m, dollar.EndValue);
        Assert.Empty(dollar.RateUnavailable);
        Assert.Equal(["DOF", "EUF"], r.Holdings.Select(h => h.Ticker).ToList());   // the one with no value last

        Assert.Null(r.Combined.TimeWeightedCumulative);
        Assert.Equal(ReturnsSeriesReasons.RateUnavailable, r.Combined.Reason);
        Assert.NotEmpty(r.Combined.RateUnavailable);
        Assert.All(r.Series.Combined.Values, v => Assert.Null(v));
        Assert.All(r.Series.Combined.Reasons, w => Assert.Equal(ReturnsSeriesReasons.RateUnavailable, w));
        Assert.All(r.Series.Holdings.Single(h => h.SecurityId == euro.SecurityId).Values, v => Assert.Null(v));
        Assert.Equal(0.20, r.Series.Holdings.Single(h => h.SecurityId == dollar.SecurityId).Values[^1]!.Value, 9);
    }

    // ----- the benchmark ---------------------------------------------------------------------

    private static decimal Ordinary(DateOnly day) => 1m + (((day.DayNumber % 7) - 3) * 0.001m);

    /// <summary>
    /// The benchmark's return over the days a line was held, worked out from the growth stored
    /// for it: the holding less the benchmark, as a fraction, on the row and on the combined
    /// line, and the benchmark's own line ends at the figure the combined line is compared with.
    /// With none asked for there is no benchmark and no comparison.
    /// </summary>
    [Fact]
    public async Task A_benchmark_is_compared_over_the_days_the_line_was_held()
    {
        var p = await TwoBrokeragesAsync();
        await BenchmarkSeed.AddBenchmarkAsync(Db, p.Ledger, "BMK");
        var stored = await BenchmarkSeed.SeedGrowthAsync(
            Db, p.Ledger, "BMK", D(2024, 1, 1), D(2024, 6, 30), Ordinary);
        var benchmark = BenchmarkSeed.Growth(stored, D(2024, 1, 10), D(2024, 3, 31)) - 1.0;

        var r = await RunAsync(Db, p.Ledger, null, EndOfMarch, benchmark: "BMK");

        Assert.Equal("BMK", r.Benchmark!.Symbol);
        Assert.Null(r.Benchmark.UnavailableReason);
        foreach (var row in r.Holdings)
        {
            Assert.Equal(row.TimeWeightedCumulative!.Value - benchmark, row.VersusBenchmark!.Value, 9);
            Assert.Null(row.VersusBenchmarkReason);
        }
        Assert.Equal(0.15 - benchmark, r.Combined.VersusBenchmark!.Value, 9);
        Assert.Equal(benchmark, r.Series.Benchmark!.Values[^1]!.Value, 9);
        AssertConsistent(r);

        var without = await RunAsync(Db, p.Ledger, null, EndOfMarch);
        Assert.Null(without.Benchmark);
        Assert.Null(without.Series.Benchmark);
        Assert.All(without.Holdings, h => Assert.Null(h.VersusBenchmark));
        Assert.Null(without.Combined.VersusBenchmark);
    }
}
