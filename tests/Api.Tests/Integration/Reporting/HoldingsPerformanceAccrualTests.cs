using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsPerformanceSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// Income and fees paid to an accruing holding (money market, bond, unclassified) are spread over
/// the slice's interval by share-days (ADR-0131), so a payment is measured against the capital
/// that earned it and not the capital held the day it was paid. Every expected figure is worked
/// out in the test from that rule: a payment's piece is its share of the shares x overnight days,
/// counted where the segment ends, and a piece's return is the piece over the pooled value held
/// through that segment (the value before the flow at the instant it lands on).
/// </summary>
/// <remarks>
/// Synthetic data only; the price is flat so only the payments move a figure. Mutation caught:
/// the payment counted on its pay date (each shape reads its inflated figure), and the pieces
/// weighted by days alone.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsPerformanceAccrualTests : DatabaseTest
{
    public HoldingsPerformanceAccrualTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    public static TheoryData<Boundary.Position> Positions => Boundary.Positions;

    public static TheoryData<string?> AccruingClasses => new() { null, "cash", "fixed_income" };

    private sealed record Pool(SyntheticLedger Ledger, AccountRow A, AccountRow B, Guid Security, Guid Income);

    private async Task<Pool> PoolAsync(decimal heldInA, string? assetClass = null, int shareDecimals = 0, decimal price = 1m,
        string? vehicleType = null)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var a = await ledger.AddInvestmentAccountAsync("Account A");
        var b = await ledger.AddInvestmentAccountAsync("Account B");
        var security = await ledger.AddSecurityAsync(
            "Fund", "FND", assetClass, shareDecimals: shareDecimals, vehicleType: vehicleType);
        var income = await ledger.AddCategoryAsync("Interest", "income");
        if (heldInA > 0m)
        {
            await ledger.AddInvestmentBuyAsync(a.Id, a.HoldingsAccountId!.Value, security, heldInA, price, Utc(2024, 1, 10));
            await ledger.AddSecurityPriceAsync(security, price, Utc(2024, 1, 10));
        }
        return new Pool(ledger, a, b, security, income.Id);
    }

    private static async Task PriceAsync(Pool p, decimal price, params DateTime[] days)
    {
        foreach (var d in days) await p.Ledger.AddSecurityPriceAsync(p.Security, price, d);
    }

    private static Task BuyB(Pool p, decimal quantity, decimal price, DateTime at) =>
        p.Ledger.AddInvestmentBuyAsync(p.B.Id, p.B.HoldingsAccountId!.Value, p.Security, quantity, price, at);

    private static Task SellB(Pool p, decimal quantity, decimal price, DateTime at) =>
        p.Ledger.AddInvestmentSellAsync(p.B.Id, p.B.HoldingsAccountId!.Value, p.Security, quantity, price, at);

    private static Task PayB(Pool p, decimal amount, DateTime at) =>
        p.Ledger.AddInvestmentDividendAsync(p.B.Id, p.Security, p.Income, amount, at);

    private async Task<Coffer.Api.Contracts.HoldingsPerformanceResult> ReadAsync(
        Pool p, DateTime? from = null)
    {
        await p.Ledger.RecomputeHoldingsAsync();
        return await RunAsync(Db, p.Ledger, from, Utc(2024, 3, 1));
    }

    /// <summary>The chain of the sub-period returns, as the report multiplies them.</summary>
    private static double Chain(params double[] steps) => steps.Aggregate(1.0, (all, s) => all * (1.0 + s)) - 1.0;

    /// <summary>
    /// The reported shape: a hundred shares held in A, a hundred thousand bought in B and all sold
    /// the next day, ten dollars of interest paid three days later. The whole payment is counted
    /// at the sale, against what the sale emptied (about a hundred thousand and a hundred).
    /// </summary>
    [Theory]
    [MemberData(nameof(AccruingClasses))]
    public async Task Interest_paid_to_an_emptied_slice_is_counted_at_the_sale(string? assetClass)
    {
        var p = await PoolAsync(100m, assetClass);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 2));
        await PayB(p, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10m, row.Income);
        Assert.Equal(10m, row.Gain);
        Assert.Equal(10.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(row.TimeWeightedCumulative, r.Combined.TimeWeightedCumulative);
        AssertConsistent(r);
    }

    /// <summary>
    /// Sold down almost entirely and a small balance bought back before the pay date (the case
    /// ADR-0130 does not reach: the slice holds shares when it is paid). Nearly every share-day
    /// is the large day, so nearly the whole payment is counted at the sale, against the value
    /// held through that day.
    /// </summary>
    [Theory]
    [MemberData(nameof(AccruingClasses))]
    public async Task Interest_paid_after_a_sell_down_and_a_small_buy_back_is_counted_mostly_at_the_sell_down(
        string? assetClass)
    {
        var p = await PoolAsync(100m, assetClass);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 3), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 99_990m, 1m, Utc(2024, 2, 2));
        await BuyB(p, 5m, 1m, Utc(2024, 2, 3));
        await PayB(p, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        // The two small pieces round down to nothing in cents and the spare cent goes to the
        // largest remainder, the sell down's: the whole payment is counted there, over the pool
        // held through that day.
        var row = Assert.Single(r.Holdings);
        Assert.Equal(10.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(10m, row.Income);
        AssertConsistent(r);
    }

    /// <summary>The same shape in one account, nothing pooled: the residual a payment is
    /// measured against was never the capital that earned it.</summary>
    [Fact]
    public async Task Interest_paid_after_a_sell_down_in_one_account_is_counted_mostly_at_the_sell_down()
    {
        var p = await PoolAsync(0m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 99_900m, 1m, Utc(2024, 2, 2));
        await PayB(p, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        // In whole cents the payment is two pieces, the spare cent going to the larger remainder.
        var row = Assert.Single(r.Holdings);
        Assert.Equal(Chain(9.97 / 100_000.0, 0.03 / 100.0), row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>Sold down partway, another account still holding: the slice is not empty, so
    /// the payment is spread, not counted on its pay date against the residual.</summary>
    [Fact]
    public async Task Interest_paid_after_a_partial_sell_down_is_spread_by_share_days()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 99_900m, 1m, Utc(2024, 2, 2));
        await PayB(p, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        // In whole cents the payment is two pieces, the spare cent going to the larger remainder.
        var row = Assert.Single(r.Holdings);
        Assert.Equal(Chain(9.97 / 100_100.0, 0.03 / 200.0), row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>Interest reinvested the day it is paid (a money market's shares): the shares it
    /// buys did not earn it, so the payment is still counted at the sale.</summary>
    [Fact]
    public async Task Interest_reinvested_after_the_slice_is_emptied_is_counted_at_the_sale()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 2));
        await PayB(p, 10m, Utc(2024, 2, 5));
        await BuyB(p, 10m, 1m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        Assert.Equal(10.0 / 100_100.0, Assert.Single(r.Holdings).TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>The pay date in the month after the sale, as a monthly series reads it.</summary>
    [Fact]
    public async Task Interest_paid_in_the_month_after_the_sale_is_counted_at_the_sale()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 1, 29), Utc(2024, 1, 30), Utc(2024, 2, 3));
        await BuyB(p, 100_000m, 1m, Utc(2024, 1, 29));
        await SellB(p, 100_000m, 1m, Utc(2024, 1, 30));
        await PayB(p, 10m, Utc(2024, 2, 3));

        var r = await ReadAsync(p);

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
        // January's end already carries it: the capital that earned it was held in January.
        Assert.Equal(10.0 / 100_100.0, r.Series.Holdings.Single().Values[0]!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>No price is stored for any day: the positions are priced off the trades.</summary>
    [Fact]
    public async Task Interest_is_counted_at_the_sale_with_no_stored_prices()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var a = await ledger.AddInvestmentAccountAsync("Account A");
        var b = await ledger.AddInvestmentAccountAsync("Account B");
        var security = await ledger.AddSecurityAsync("Fund", "FND", null, shareDecimals: 0);
        var income = await ledger.AddCategoryAsync("Interest", "income");
        await ledger.AddInvestmentBuyAsync(a.Id, a.HoldingsAccountId!.Value, security, 100m, 1m, Utc(2024, 1, 10));
        await ledger.AddInvestmentBuyAsync(b.Id, b.HoldingsAccountId!.Value, security, 100_000m, 1m, Utc(2024, 2, 1));
        await ledger.AddInvestmentSellAsync(b.Id, b.HoldingsAccountId!.Value, security, 100_000m, 1m, Utc(2024, 2, 2));
        await ledger.AddInvestmentDividendAsync(b.Id, security, income.Id, 10m, Utc(2024, 2, 5));
        await ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, ledger, null, Utc(2024, 3, 1));

        Assert.Equal(10.0 / 100_100.0, Assert.Single(r.Holdings).TimeWeightedCumulative!.Value, 9);
    }

    /// <summary>A fee posted after the sale is a cost against the same capital.</summary>
    [Fact]
    public async Task A_fee_paid_to_an_emptied_slice_is_counted_at_the_sale()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 2));
        var fees = await p.Ledger.AddCategoryAsync("Fees", "expense");
        await AddFeeAsync(p.Ledger, p.B.Id, p.Security, fees.Id, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        var row = Assert.Single(r.Holdings);
        Assert.Equal(-10m, row.Gain);
        Assert.Equal(-10.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>Two payments to one slice on one date are one payment: the second does not find
    /// an interval of no days and fall on its pay date.</summary>
    [Fact]
    public async Task Two_payments_on_one_date_are_counted_as_one()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 2));
        await PayB(p, 6m, Utc(2024, 2, 5));
        await PayB(p, 4m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10m, row.Income);
        Assert.Equal(10.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
    }

    /// <summary>
    /// Mixed times of day: the shares are held overnight whatever each trade's stamp says. Bought
    /// at 15:00 and sold at 09:00 the next day is one day of the large position, and paid at
    /// 00:00 or at 23:00 changes nothing.
    /// </summary>
    [Theory]
    [InlineData(0)]
    [InlineData(23)]
    public async Task Share_days_count_calendar_dates_whatever_the_times_of_day(int payHour)
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1).AddHours(15));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 2).AddHours(9));
        await PayB(p, 10m, Utc(2024, 2, 5).AddHours(payHour));

        var r = await ReadAsync(p);

        Assert.Equal(10.0 / 100_100.0, Assert.Single(r.Holdings).TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>
    /// A holding whose slices change place inside one account selection: most of A's shares
    /// move in kind to C, and the interest is paid to A eight days later. The pool never changes
    /// size, so the piece at the move and the piece at the pay date are both measured against
    /// the same pool.
    /// </summary>
    [Fact]
    public async Task Interest_paid_after_shares_moved_to_another_selected_account_is_spread_by_what_each_held()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var a = await ledger.AddInvestmentAccountAsync("Account A");
        var c = await ledger.AddInvestmentAccountAsync("Account C");
        var security = await ledger.AddSecurityAsync("Fund", "FND", null, shareDecimals: 0);
        var income = await ledger.AddCategoryAsync("Interest", "income");
        foreach (var d in new[] { Utc(2024, 1, 10), Utc(2024, 2, 20), Utc(2024, 2, 28) })
            await ledger.AddSecurityPriceAsync(security, 1m, d);
        await ledger.AddInvestmentBuyAsync(a.Id, a.HoldingsAccountId!.Value, security, 1_000m, 1m, Utc(2024, 1, 10));
        await ledger.AddTransferSharesAsync(
            a.Id, a.HoldingsAccountId!.Value, c.Id, c.HoldingsAccountId!.Value, security, 900m, 1m, Utc(2024, 2, 20));
        await ledger.AddInvestmentDividendAsync(a.Id, security, income.Id, 6m, Utc(2024, 2, 28));
        await ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, ledger, null, Utc(2024, 3, 1));

        // A holds the whole pool for 41 days and a tenth of it for 8; in whole cents the spare
        // cent goes to the larger remainder.
        var row = Assert.Single(r.Holdings);
        Assert.Equal(Chain(5.89 / 1_000.0, 0.11 / 1_000.0), row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(6m, row.Income);
        AssertConsistent(r);
    }

    /// <summary>A record-date fund (an equity one) keeps its payment where it is paid: the
    /// shares held shortly before the pay date earned it, so the 100 shares held then are its
    /// base (the ADR-0130 rule, unchanged).</summary>
    [Fact]
    public async Task A_record_date_fund_pays_against_the_capital_held_on_the_pay_date()
    {
        var p = await PoolAsync(100m, "equity");
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 99_900m, 1m, Utc(2024, 2, 2));
        await PayB(p, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        Assert.Equal(10.0 / 200.0, Assert.Single(r.Holdings).TimeWeightedCumulative!.Value, 9);
    }

    /// <summary>
    /// The shapes above at every magnitude of the boundary matrix (engineering standards 5.2.1):
    /// A holds the position, B buys the same, sells all but a thousandth the next day, and is
    /// paid half a slice's value three days later. B holds Q for a day and Q/1000 for three, so
    /// the payment splits by those weights: the larger part at the sale over twice a slice's
    /// value E, the rest on the pay date over a thousandth more than E.
    /// </summary>
    [Theory]
    [MemberData(nameof(Positions))]
    public async Task A_sell_down_and_a_payment_split_by_share_days_at_every_magnitude(Boundary.Position position)
    {
        var price = position.SellPrice;
        var p = await PoolAsync(position.Quantity, null, Boundary.QuantityScale, price);
        var residual = decimal.Round(position.Quantity / 1000m, Boundary.QuantityScale);
        await PriceAsync(p, price, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, position.Quantity, price, Utc(2024, 2, 1));
        await SellB(p, position.Quantity - residual, price, Utc(2024, 2, 2));
        var each = decimal.Round(position.Quantity * price, Boundary.MoneyScale);
        var income = decimal.Round(each / 2m, Boundary.MoneyScale);
        await PayB(p, income, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        var e = (double)each;
        var total = 1.0 + 0.003;
        var first = (double)income / total;
        var second = (double)income * 0.003 / total;
        var row = Assert.Single(r.Holdings);
        Assert.Equal(income, row.Income);
        Assert.Equal(Chain(first / (2.0 * e), second / (1.001 * e)), row.TimeWeightedCumulative!.Value, 4);
        AssertConsistent(r);
    }

    /// <summary>A sale in full earlier on the pay date (earlier in the day than the payment)
    /// ends the last segment: the capital that earned the payment is measured before it left.</summary>
    [Fact]
    public async Task A_sale_earlier_on_the_pay_date_counts_the_payment_against_the_capital_before_it_left()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 5).AddHours(9));
        await PayB(p, 10m, Utc(2024, 2, 5).AddHours(15));

        var r = await ReadAsync(p);

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10m, row.Income);
        Assert.Equal(10.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>A second payment to a slice that held nothing since the first is counted where
    /// the first was (ADR-0130's placement), not on its own pay date.</summary>
    [Fact]
    public async Task A_second_payment_to_an_emptied_slice_is_counted_at_the_sale_too()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5), Utc(2024, 2, 7));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 2));
        await PayB(p, 10m, Utc(2024, 2, 5));
        await PayB(p, 3m, Utc(2024, 2, 7));

        var r = await ReadAsync(p);

        var row = Assert.Single(r.Holdings);
        Assert.Equal(13m, row.Income);
        Assert.Equal(13.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>A zero payment moves nothing and does not start a new interval: the next payment
    /// is still spread from the window's start.</summary>
    [Fact]
    public async Task A_zero_payment_does_not_restart_the_interval()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 3), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 99_900m, 1m, Utc(2024, 2, 2));
        await PayB(p, 0m, Utc(2024, 2, 3));
        await PayB(p, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        // The same figure as the partial sell down with no zero payment.
        var row = Assert.Single(r.Holdings);
        Assert.Equal(Chain(9.97 / 100_100.0, 0.03 / 200.0), row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>A record-date fund's payments stay one leg each on their own pay instants:
    /// two on one date either side of a sale are not merged into the later one.</summary>
    [Fact]
    public async Task Record_date_payments_on_one_date_stay_separate_legs()
    {
        var p = await PoolAsync(100m, "equity");
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 5));
        await BuyB(p, 900m, 1m, Utc(2024, 2, 1));
        await SellB(p, 900m, 1m, Utc(2024, 2, 5).AddHours(12));
        await PayB(p, 5m, Utc(2024, 2, 5).AddHours(9));
        await PayB(p, 5m, Utc(2024, 2, 5).AddHours(16));

        var r = await ReadAsync(p);

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10m, row.Income);
        Assert.Equal(Chain(5.0 / 1_000.0, 5.0 / 1_000.0), row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>A second payment is spread from the first one's date, not from the window's
    /// start: the days before it already earned the first.</summary>
    [Fact]
    public async Task A_second_payment_is_spread_from_the_first_ones_date()
    {
        var p = await PoolAsync(100m);
        await BuyB(p, 100m, 1m, Utc(2024, 1, 20));
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 4), Utc(2024, 2, 6), Utc(2024, 2, 7), Utc(2024, 2, 10));
        await PayB(p, 2m, Utc(2024, 2, 4));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 6));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 7));
        await PayB(p, 10m, Utc(2024, 2, 10));

        var r = await ReadAsync(p, from: Utc(2024, 2, 1));

        // The second payment is spread from the first one's date over three segments (the
        // small holding, the day of the large one, the small holding again); in whole cents the
        // two spare cents go to the largest remainders. The pieces land on the buy, the sale
        // and the pay date, over the pool held through each segment.
        var row = Assert.Single(r.Holdings);
        Assert.Equal(12m, row.Income);
        AssertConsistent(r);
        Assert.Equal(
            Chain(2.0 / 200.0, 0.02 / 200.0, 9.95 / 100_200.0, 0.03 / 200.0),
            row.TimeWeightedCumulative!.Value, 9);
    }

    /// <summary>The emptied-slice shape at every magnitude of the boundary matrix (standards
    /// 5.2.1): the payment is counted at the sale, over what the sale emptied (2E).</summary>
    [Theory]
    [MemberData(nameof(Positions))]
    public async Task An_emptied_slice_pays_at_the_sale_at_every_magnitude(Boundary.Position position)
    {
        var price = position.SellPrice;
        var p = await PoolAsync(position.Quantity, null, Boundary.QuantityScale, price);
        await PriceAsync(p, price, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, position.Quantity, price, Utc(2024, 2, 1));
        await SellB(p, position.Quantity, price, Utc(2024, 2, 2));
        var each = decimal.Round(position.Quantity * price, Boundary.MoneyScale);
        var income = decimal.Round(each / 2m, Boundary.MoneyScale);
        await PayB(p, income, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        var row = Assert.Single(r.Holdings);
        Assert.Equal(income, row.Income);
        Assert.Equal((double)income / (2.0 * (double)each), row.TimeWeightedCumulative!.Value, 4);
        AssertConsistent(r);
    }

    /// <summary>The vehicle type decides over the asset class: a money market accrues even
    /// when its class says equity, and a stock with no class is paid on its record date.</summary>
    [Theory]
    [InlineData("equity", "money_market", true)]
    [InlineData("equity", "bond", true)]
    [InlineData(null, "stock", false)]
    [InlineData("equity", "etf", false)]
    public async Task The_vehicle_type_decides_whether_a_fund_accrues(string? assetClass, string? vehicleType, bool accrues)
    {
        var p = await PoolAsync(100m, assetClass, vehicleType: vehicleType);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 99_900m, 1m, Utc(2024, 2, 2));
        await PayB(p, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p);

        var expected = accrues
            ? Chain(9.97 / 100_100.0, 0.03 / 200.0)   // spread by share-days
            : 10.0 / 200.0;                             // against the 200 held on the pay date
        Assert.Equal(expected, Assert.Single(r.Holdings).TimeWeightedCumulative!.Value, 9);
    }

    /// <summary>The money never moves: a window that opens inside the interval keeps the whole
    /// payment as income and gain, counted over what the window saw.</summary>
    [Fact]
    public async Task A_window_that_opens_inside_the_interval_keeps_the_payment_as_money()
    {
        var p = await PoolAsync(100m);
        await PriceAsync(p, 1m, Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 3), Utc(2024, 2, 5));
        await BuyB(p, 100_000m, 1m, Utc(2024, 2, 1));
        await SellB(p, 100_000m, 1m, Utc(2024, 2, 2));
        await PayB(p, 10m, Utc(2024, 2, 5));

        var r = await ReadAsync(p, from: Utc(2024, 2, 3));

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10m, row.Income);
        Assert.Equal(10m, row.Gain);
        AssertConsistent(r);
    }
}
