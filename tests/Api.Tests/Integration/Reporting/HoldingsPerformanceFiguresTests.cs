using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsPerformanceSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The Holdings performance report's figures, each worked out here by hand from the trades and
/// prices a case stores and never read back from the engine: a holding is measured by the
/// time-weighted chain over the instants its shares or income moved, a purchase and a sale
/// are money in and out at the day's valuation price, and income and fees are a distribution
/// out of the holding and a cost against it.
/// </summary>
/// <remarks>
/// <para>The common case is ten shares bought at 100 on 2024-01-10 and priced 110 from
/// 2024-03-01, read to the end of March: a tenth is +10%. Every other case moves one thing
/// from it and says what the chain does.</para>
/// <para>Synthetic data only; the cases are named by what they pin.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsPerformanceFiguresTests : DatabaseTest
{
    public HoldingsPerformanceFiguresTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime EndOfMarch = Utc(2024, 4, 1);

    private sealed record Seed(SyntheticLedger Ledger, AccountRow Brokerage, Guid Security);

    private async Task<Seed> LedgerAsync(string ticker = "GRW")
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var security = await ledger.AddSecurityAsync("Growth", ticker);
        return new Seed(ledger, brokerage, security);
    }

    private static Task BuyAsync(Seed s, decimal shares, decimal price, DateTime at, Guid? security = null) =>
        s.Ledger.AddInvestmentBuyAsync(
            s.Brokerage.Id, s.Brokerage.HoldingsAccountId!.Value, security ?? s.Security, shares, price, at);

    private static Task SellAsync(Seed s, decimal shares, decimal price, DateTime at, Guid? security = null) =>
        s.Ledger.AddInvestmentSellAsync(
            s.Brokerage.Id, s.Brokerage.HoldingsAccountId!.Value, security ?? s.Security, shares, price, at);

    /// <summary>Ten shares bought at 100 on January 10, priced 110 from March 1.</summary>
    private async Task<Seed> FundedAsync()
    {
        var s = await LedgerAsync();
        await BuyAsync(s, 10m, 100m, Utc(2024, 1, 10));
        await s.Ledger.AddSecurityPriceAsync(s.Security, 110m, Utc(2024, 3, 1));
        return s;
    }

    private Task<HoldingsPerformanceResult> ReadAsync(Seed s, DateTime? from = null, DateTime? to = null) =>
        RunAsync(Db, s.Ledger, from, to ?? EndOfMarch);

    private static HoldingPerformanceRow Only(HoldingsPerformanceResult r) => Assert.Single(r.Holdings);

    // ----- the plain holding ---------------------------------------------------------------

    /// <summary>
    /// Ten shares bought at 100 and worth 110: the holding is +10% and made 100, the purchase
    /// is the only money in, and the row's window is the stretch it was held. A short stretch
    /// keeps its cumulative figure and gives no annual one.
    /// </summary>
    [Fact]
    public async Task A_price_only_holding_is_measured_by_its_price()
    {
        var s = await FundedAsync();

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal("GRW", row.Ticker);
        Assert.Equal(10m, row.EndShares);
        Assert.Equal(1100m, row.EndValue);
        Assert.Equal(0m, row.StartValue);
        Assert.Equal(1000m, row.NetBought);
        Assert.Equal(0m, row.Income);
        Assert.Equal(100m, row.Gain);
        Assert.Equal(0.10, row.TimeWeightedCumulative!.Value, 9);
        Assert.Null(row.TimeWeightedAnnualized);
        Assert.Equal(ReturnsSeriesReasons.UnderAYearCovered, row.Reason);
        Assert.Equal(Utc(2024, 1, 10), row.CoveredFrom);
        Assert.Equal(LastBefore(EndOfMarch), row.CoveredTo);
        Assert.Equal(Utc(2024, 1, 10), r.From);
        Assert.Equal(LastBefore(EndOfMarch), r.To);
        Assert.Equal("ledger", r.Scope);
        Assert.Equal("USD", r.CurrencyCode);
        Assert.False(row.PricedAtCost);
        Assert.Null(row.SoldOn);
        Assert.Empty(row.RateUnavailable);

        // One holding: the combined line is the holding.
        Assert.Equal(row.TimeWeightedCumulative, r.Combined.TimeWeightedCumulative);
        Assert.Equal(row.Gain, r.Combined.Gain);
        Assert.Equal(row.EndValue, r.Combined.EndValue);
        Assert.Equal(0m, r.Unattributed.Income);
        Assert.Equal(0m, r.Unattributed.Fees);

        // Flat until the March price, then up a tenth: the line is what the price did.
        AssertConsistent(r);
        Assert.Equal(3, r.Series.Dates.Count);
        Assert.Equal(0.0, r.Series.Combined.Values[0]!.Value, 9);
        Assert.Equal(0.0, r.Series.Combined.Values[1]!.Value, 9);
        Assert.Equal(0.10, r.Series.Combined.Values[2]!.Value, 9);
    }

    /// <summary>
    /// A cash dividend of 50 on ten shares worth 1000 the day it is paid is 5% on top of the
    /// price's 10%: the two growths multiply. It is income of 50 and adds 50 to the gain.
    /// </summary>
    [Fact]
    public async Task A_cash_dividend_is_part_of_the_return()
    {
        var s = await FundedAsync();
        var dividends = await s.Ledger.AddCategoryAsync("Dividends", "income");
        await s.Ledger.AddInvestmentDividendAsync(s.Brokerage.Id, s.Security, dividends.Id, 50m, Utc(2024, 2, 15));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal(1.05 * 1.10 - 1.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(50m, row.Income);
        Assert.Equal(1000m, row.NetBought);
        Assert.Equal(150m, row.Gain);
        AssertConsistent(r);
        // At the end of February the dividend is in and the price has not moved.
        Assert.Equal(0.05, r.Series.Combined.Values[1]!.Value, 9);
    }

    /// <summary>
    /// A dividend reinvested the day it is paid buys half a share at the day's 100: money in 50
    /// and income 50, which cancel, so the return is the same as when the cash is kept.
    /// </summary>
    [Fact]
    public async Task A_reinvested_dividend_is_the_same_return_as_a_kept_one()
    {
        var s = await FundedAsync();
        var dividends = await s.Ledger.AddCategoryAsync("Dividends", "income");
        await s.Ledger.AddInvestmentDividendAsync(s.Brokerage.Id, s.Security, dividends.Id, 50m, Utc(2024, 2, 15));
        await BuyAsync(s, 0.5m, 100m, Utc(2024, 2, 15));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal(1.05 * 1.10 - 1.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(10.5m, row.EndShares);
        Assert.Equal(1155m, row.EndValue);
        Assert.Equal(1050m, row.NetBought);
        Assert.Equal(50m, row.Income);
        Assert.Equal(155m, row.Gain);
        AssertConsistent(r);
    }

    /// <summary>
    /// A fee of 5 against the security is negative income: the row's income is -5, the gain is
    /// 95, and the return is the fee's half a percent down, then the price's 10% up.
    /// </summary>
    [Fact]
    public async Task A_fee_on_a_security_is_negative_income()
    {
        var s = await FundedAsync();
        var fees = await s.Ledger.AddCategoryAsync("Fees", "expense");
        await AddFeeAsync(s.Ledger, s.Brokerage.Id, s.Security, fees.Id, 5m, Utc(2024, 2, 15));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal(0.995 * 1.10 - 1.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(-5m, row.Income);
        Assert.Equal(95m, row.Gain);
        Assert.Equal(0m, r.Unattributed.Fees);
        AssertConsistent(r);
    }

    /// <summary>
    /// Selling four of ten at 120 is money out at the day's price: the holding is still +10%
    /// (the sale does not change what the price did), the net bought is 1000 less 480, and the
    /// gain is the 80 made on the four and the 60 on the six.
    /// </summary>
    [Fact]
    public async Task A_partial_sale_does_not_change_the_return()
    {
        var s = await FundedAsync();
        await SellAsync(s, 4m, 120m, Utc(2024, 2, 15));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal(0.10, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(6m, row.EndShares);
        Assert.Equal(660m, row.EndValue);
        Assert.Equal(520m, row.NetBought);
        Assert.Equal(140m, row.Gain);
        Assert.Null(row.SoldOn);
        AssertConsistent(r);
    }

    /// <summary>
    /// A holding sold in full stays in the table: its return runs to the sale (bought at 100,
    /// sold at 120, +20%), its end shares and value are null, and it names the day it was sold.
    /// Its line ends there.
    /// </summary>
    [Fact]
    public async Task A_holding_sold_in_full_stays_with_its_return_up_to_the_sale()
    {
        var s = await FundedAsync();
        await SellAsync(s, 10m, 120m, Utc(2024, 2, 15));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal(0.20, row.TimeWeightedCumulative!.Value, 9);
        Assert.Null(row.EndShares);
        Assert.Null(row.EndValue);
        Assert.Equal(D(2024, 2, 15), row.SoldOn);
        Assert.Equal(-200m, row.NetBought);
        Assert.Equal(200m, row.Gain);
        Assert.Equal(Utc(2024, 2, 15), row.CoveredTo);
        Assert.Equal(ReturnsSeriesReasons.UnderAYearCovered, row.Reason);

        var line = Assert.Single(r.Series.Holdings).Values;
        Assert.Equal(0.0, line[0]!.Value, 9);   // end of January: held, flat
        Assert.Null(line[1]);                   // end of February: sold
        Assert.Null(line[2]);
    }

    /// <summary>
    /// A dividend paid after the holding was sold in full (it went ex before the sale) is
    /// counted at the sale: the sale's fifth up and the dividend's fiftieth of the cost make
    /// +22% together, and the gain is that share of the cost, so the money and the percentage
    /// describe the same thing, and the stretch the row is covered over still ends on the sale.
    /// </summary>
    [Fact]
    public async Task Income_paid_after_a_sale_in_full_counts_at_the_sale()
    {
        var s = await FundedAsync();
        await SellAsync(s, 10m, 120m, Utc(2024, 2, 15));
        var dividends = await s.Ledger.AddCategoryAsync("Dividends", "income");
        await s.Ledger.AddInvestmentDividendAsync(s.Brokerage.Id, s.Security, dividends.Id, 20m, Utc(2024, 3, 5));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal(0.22, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(20m, row.Income);
        Assert.Equal(-200m, row.NetBought);
        Assert.Equal(220m, row.Gain);
        Assert.Equal(Utc(2024, 2, 15), row.CoveredTo);
        Assert.Equal((double)row.Gain!.Value / 1000.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(row.TimeWeightedCumulative, r.Combined.TimeWeightedCumulative);
        AssertConsistent(r);
    }

    /// <summary>
    /// Sold in full and bought again: the days between are not counted, and the two stretches
    /// chain, a fifth up (100 to 120) then a tenth up (130 to 143).
    /// </summary>
    [Fact]
    public async Task A_holding_sold_and_bought_again_skips_the_days_it_was_not_held()
    {
        var s = await LedgerAsync();
        await BuyAsync(s, 10m, 100m, Utc(2024, 1, 10));
        await SellAsync(s, 10m, 120m, Utc(2024, 2, 1));
        await BuyAsync(s, 10m, 130m, Utc(2024, 3, 1));
        await s.Ledger.AddSecurityPriceAsync(s.Security, 143m, Utc(2024, 3, 31));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal(1.20 * 1.10 - 1.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(10m, row.EndShares);
        Assert.Equal(1430m, row.EndValue);
        Assert.Equal(1100m, row.NetBought);
        Assert.Equal(330m, row.Gain);
        Assert.Null(row.SoldOn);
        // 22 days to the sale, then the 31 of March: fewer than the 82 of the window.
        Assert.Equal(53, row.CoveredDays);
        Assert.True((r.To - r.From).TotalDays > 81);
        AssertConsistent(r);
    }

    /// <summary>
    /// Bought inside the window: it is measured from the purchase, its start value is zero, it
    /// says the day it was added, and a figure for under a year is a cumulative one only.
    /// </summary>
    [Fact]
    public async Task A_holding_bought_mid_window_is_measured_from_its_purchase()
    {
        var s = await LedgerAsync();
        await BuyAsync(s, 10m, 100m, Utc(2024, 3, 1));
        await s.Ledger.AddSecurityPriceAsync(s.Security, 120m, Utc(2024, 6, 1));

        var r = await RunAsync(Db, s.Ledger, Utc(2024, 1, 1), Utc(2024, 7, 1));

        var row = Only(r);
        Assert.Equal(0.20, row.TimeWeightedCumulative!.Value, 9);
        Assert.Null(row.TimeWeightedAnnualized);
        Assert.Equal(ReturnsSeriesReasons.UnderAYearCovered, row.Reason);
        Assert.Equal(Utc(2024, 3, 1), row.CoveredFrom);
        Assert.Equal(D(2024, 3, 1), row.AddedOn);
        Assert.Equal(0m, row.StartValue);
        Assert.Equal(Utc(2024, 1, 1), r.From);

        // Nothing held in January or February: no line there, and the combined line says why.
        var line = Assert.Single(r.Series.Holdings).Values;
        Assert.Null(line[0]);
        Assert.Null(line[1]);
        Assert.Null(r.Series.Combined.Values[0]);
        Assert.NotNull(r.Series.Combined.Reasons[0]);
        AssertConsistent(r);
    }

    /// <summary>
    /// A holding held as the window opens starts from its value then: 105 a share at the end of
    /// February, 121 at the end of June, and nothing bought or sold between.
    /// </summary>
    [Fact]
    public async Task A_holding_already_held_starts_from_its_value_as_the_window_opens()
    {
        var s = await LedgerAsync();
        await BuyAsync(s, 10m, 100m, Utc(2024, 1, 10));
        await s.Ledger.AddSecurityPriceAsync(s.Security, 105m, Utc(2024, 2, 1));
        await s.Ledger.AddSecurityPriceAsync(s.Security, 110m, Utc(2024, 3, 1));
        await s.Ledger.AddSecurityPriceAsync(s.Security, 121m, Utc(2024, 6, 1));

        var r = await RunAsync(Db, s.Ledger, Utc(2024, 3, 1), Utc(2024, 7, 1));

        var row = Only(r);
        Assert.Equal(1050m, row.StartValue);
        Assert.Equal(1210m, row.EndValue);
        Assert.Equal(0m, row.NetBought);
        Assert.Equal(160m, row.Gain);
        Assert.Equal(1210.0 / 1050.0 - 1.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Null(row.AddedOn);
        AssertConsistent(r);
    }

    /// <summary>
    /// Held across two years: the annualized figure is given, the cumulative growth taken to a
    /// year's length over the days it was held.
    /// </summary>
    [Fact]
    public async Task A_holding_held_over_a_year_has_an_annualized_figure()
    {
        var s = await LedgerAsync();
        await BuyAsync(s, 10m, 100m, Utc(2023, 1, 10));
        await s.Ledger.AddSecurityPriceAsync(s.Security, 121m, Utc(2024, 12, 31));

        var r = await RunAsync(Db, s.Ledger, null, Utc(2025, 1, 1));

        var row = Only(r);
        Assert.Equal(0.21, row.TimeWeightedCumulative!.Value, 9);
        Assert.Null(row.Reason);
        var days = row.CoveredDays!.Value;
        Assert.InRange(days, 720, 724);
        Assert.Equal(Math.Pow(1.21, 365.0 / days) - 1.0, row.TimeWeightedAnnualized!.Value, 3);
        AssertConsistent(r);
    }

    /// <summary>
    /// Shares that arrive with no price are carried at what they cost: the row is flagged, and
    /// a position valued at its cost has not moved.
    /// </summary>
    [Fact]
    public async Task A_position_priced_at_cost_is_flagged()
    {
        var s = await LedgerAsync();
        var bank = await s.Ledger.AddBankAccountAsync("Checking");
        await s.Ledger.AddSharesInAsync(
            s.Brokerage.Id, s.Brokerage.HoldingsAccountId!.Value, bank.Id, s.Security, 10m, 1000m, Utc(2024, 1, 10));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.True(row.PricedAtCost);
        Assert.Equal(1000m, row.EndValue);
        Assert.Equal(0.0, row.TimeWeightedCumulative!.Value, 9);
    }

    // ----- what belongs to a holding -----------------------------------------------------

    /// <summary>
    /// The same security in two accounts is one holding: one row, the shares and values added,
    /// the income of both.
    /// </summary>
    [Fact]
    public async Task The_same_security_in_two_accounts_is_one_row()
    {
        var s = await FundedAsync();
        var second = await s.Ledger.AddInvestmentAccountAsync("Second Brokerage");
        await s.Ledger.AddInvestmentBuyAsync(
            second.Id, second.HoldingsAccountId!.Value, s.Security, 5m, 100m, Utc(2024, 1, 10));
        var dividends = await s.Ledger.AddCategoryAsync("Dividends", "income");
        await s.Ledger.AddInvestmentDividendAsync(s.Brokerage.Id, s.Security, dividends.Id, 20m, Utc(2024, 2, 15));
        await s.Ledger.AddInvestmentDividendAsync(second.Id, s.Security, dividends.Id, 10m, Utc(2024, 2, 15));

        var r = await ReadAsync(s);

        var row = Only(r);
        Assert.Equal(15m, row.EndShares);
        Assert.Equal(1650m, row.EndValue);
        Assert.Equal(1500m, row.NetBought);
        Assert.Equal(30m, row.Income);
        Assert.Equal(180m, row.Gain);
        AssertConsistent(r);
    }

    /// <summary>
    /// A security sold before the window opens and never touched in it is not in the table;
    /// the one held across it is.
    /// </summary>
    [Fact]
    public async Task A_holding_gone_before_the_window_opens_is_not_in_the_table()
    {
        var s = await FundedAsync();
        var gone = await s.Ledger.AddSecurityAsync("Gone", "GON");
        await BuyAsync(s, 10m, 100m, Utc(2024, 1, 10), gone);
        await SellAsync(s, 10m, 110m, Utc(2024, 2, 1), gone);

        var r = await RunAsync(Db, s.Ledger, Utc(2024, 3, 1), EndOfMarch);

        Assert.Equal("GRW", Only(r).Ticker);
    }

    /// <summary>
    /// Income and fees that belong to no security are shown beside the table, in no row and no
    /// line, and a security filter does not narrow them.
    /// </summary>
    [Fact]
    public async Task Income_and_fees_with_no_security_are_beside_the_table_and_not_narrowed_by_a_filter()
    {
        var s = await FundedAsync();
        var other = await s.Ledger.AddSecurityAsync("Other", "OTH");
        await BuyAsync(s, 10m, 100m, Utc(2024, 1, 10), other);
        var interest = await s.Ledger.AddCategoryAsync("Interest", "income");
        var fees = await s.Ledger.AddCategoryAsync("Fees", "expense");
        await AddInterestAsync(s.Ledger, s.Brokerage.Id, interest.Id, 12m, Utc(2024, 2, 15));
        await AddFeeAsync(s.Ledger, s.Brokerage.Id, null, fees.Id, 3m, Utc(2024, 2, 20));

        var all = await ReadAsync(s);
        var filtered = await RunAsync(Db, s.Ledger, null, EndOfMarch, securityIds: [s.Security]);

        Assert.Equal(2, all.Holdings.Count);
        Assert.Equal(12m, all.Unattributed.Income);
        Assert.Equal(3m, all.Unattributed.Fees);
        Assert.All(all.Holdings, h => Assert.Equal(0m, h.Income));
        // The security filter narrows the rows and the combined line, not what has no security.
        Assert.Equal("GRW", Only(filtered).Ticker);
        Assert.Equal(12m, filtered.Unattributed.Income);
        Assert.Equal(3m, filtered.Unattributed.Fees);
        Assert.Equal(0.10, filtered.Combined.TimeWeightedCumulative!.Value, 9);
    }

    /// <summary>
    /// The combined line is the holdings pooled on one chain, not their average, and the table
    /// is in the server's order: held by end value, largest first, then the sold by the day
    /// they were sold, latest first. Its money is the rows' money.
    /// </summary>
    [Fact]
    public async Task The_combined_line_pools_the_holdings_and_the_rows_are_in_the_servers_order()
    {
        var s = await LedgerAsync("AAA");
        var b = await s.Ledger.AddSecurityAsync("Second", "BBB");
        var c = await s.Ledger.AddSecurityAsync("Third", "CCC");
        var d = await s.Ledger.AddSecurityAsync("Fourth", "DDD");
        await BuyAsync(s, 10m, 100m, Utc(2024, 1, 10));
        await BuyAsync(s, 20m, 50m, Utc(2024, 1, 10), b);
        await BuyAsync(s, 10m, 100m, Utc(2024, 1, 10), c);
        await BuyAsync(s, 10m, 100m, Utc(2024, 1, 10), d);
        await SellAsync(s, 10m, 120m, Utc(2024, 2, 1), c);
        await SellAsync(s, 10m, 130m, Utc(2024, 3, 1), d);
        await s.Ledger.AddSecurityPriceAsync(s.Security, 110m, Utc(2024, 3, 1));
        await s.Ledger.AddSecurityPriceAsync(b, 60m, Utc(2024, 3, 1));

        var r = await ReadAsync(s);

        Assert.Equal(["BBB", "AAA", "DDD", "CCC"], r.Holdings.Select(h => h.Ticker).ToList());
        Assert.Equal(
            [0.20, 0.10, 0.30, 0.20],
            r.Holdings.Select(h => Math.Round(h.TimeWeightedCumulative!.Value, 9)).ToList());
        // 4000 in on January 10; a twentieth up to the February sale, a fifth up to the March one.
        Assert.Equal(1.05 * 1.20 - 1.0, r.Combined.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(2300m, r.Combined.EndValue);
        Assert.Equal(1500m, r.Combined.NetBought);
        Assert.Equal(800m, r.Combined.Gain);
        Assert.Equal(r.Holdings.Sum(h => h.Gain!.Value), r.Combined.Gain);
        Assert.Equal(r.Holdings.Sum(h => h.NetBought!.Value), r.Combined.NetBought);
        AssertConsistent(r);
    }

    // ----- the window ----------------------------------------------------------------------

    /// <summary>A window that opens after today has no rows and no dates; so has a ledger with no holdings.</summary>
    [Fact]
    public async Task A_window_with_nothing_in_it_is_empty()
    {
        var s = await FundedAsync();

        var afterNow = await RunAsync(Db, s.Ledger, Utc(2031, 1, 1), Utc(2032, 1, 1));
        var none = await RunAsync(Db, (await SyntheticLedger.CreateAsync(Db)), null, EndOfMarch);

        foreach (var r in new[] { afterNow, none })
        {
            Assert.Empty(r.Holdings);
            Assert.Empty(r.Series.Holdings);
            Assert.Null(r.Combined.TimeWeightedCumulative);
            Assert.NotNull(r.Combined.Reason);
            AssertConsistent(r);
        }
        Assert.Empty(afterNow.Series.Dates);
    }
}
