using Coffer.Api.Tests.Integration.Infra;
using Coffer.Domain.Investment;

using Event = Coffer.Domain.Investment.HoldingBoundaries.Event;
using Reason = Coffer.Domain.Investment.HoldingBoundaries.ReturnReason;
using Slice = Coffer.Domain.Investment.HoldingBoundaries.Slice;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// The boundaries a holding's time-weighted return is chained over
/// (<see cref="HoldingBoundaries"/>). Every expected figure is worked out by hand in the
/// test, from the sub-period rule alone: a sub-period's growth is its end value before
/// the flow over its base, and the base is the previous value before the flow less that
/// flow (investor sign: money in is negative).
/// </summary>
public sealed class HoldingBoundariesTests
{
    private static readonly DateTime Origin = new(2025, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    private static DateTime Day(int n) => Origin.AddDays(n);

    private static Event Ev(int day, decimal bought = 0m, decimal income = 0m, decimal fee = 0m) =>
        new(Day(day), bought, income, fee);

    private static Slice One(Event[] events, params (int Day, decimal Value)[] values) =>
        new(events, values.ToDictionary(v => Day(v.Day), v => v.Value));

    private static HoldingBoundaries.BuildResult Build(int end, params Slice[] slices) =>
        HoldingBoundaries.Build(slices, Day(0), Day(end));

    private static void AssertBoundary(ReturnsCalculator.Boundary b, int day, decimal valueBeforeFlow, decimal flow)
    {
        Assert.Equal(Day(day), b.Date);
        Assert.Equal(valueBeforeFlow, b.ValueBeforeFlow);
        Assert.Equal(flow, b.Flow);
    }

    [Fact]
    public void A_price_move_alone_is_the_value_ratio_over_the_covered_days()
    {
        // 1000 at the start, 1100 at day 100, nothing else: a tenth over 100 days.
        var built = Build(100, One([], (0, 1000m), (100, 1100m)));

        Assert.Equal(HoldingBoundaries.BuildOutcome.Built, built.Outcome);
        Assert.Equal(2, built.Boundaries.Count);
        AssertBoundary(built.Boundaries[0], 0, 1000m, 0m);
        AssertBoundary(built.Boundaries[1], 100, 1100m, 0m);

        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(1100.0 / 1000.0 - 1.0, eval.Cumulative!.Value, 12);
        Assert.Equal(100.0, eval.CoveredDays, 9);
        Assert.Equal(Day(0), eval.CoveredFrom);
        Assert.Equal(Day(100), eval.CoveredTo);
        Assert.Null(eval.Annualized);
        Assert.Equal(Reason.UnderAYearCovered, eval.Reason);
    }

    [Fact]
    public void Income_alone_is_a_distribution_out_that_the_return_still_counts()
    {
        // Value flat at 1000; 20 paid on day 50. The pre-flow value is 1020 against a 1000
        // base (+2%); the 1000 left after the payout then holds flat.
        var built = Build(100, One([Ev(50, income: 20m)], (0, 1000m), (50, 1000m), (100, 1000m)));

        Assert.Equal(3, built.Boundaries.Count);
        AssertBoundary(built.Boundaries[1], 50, 1020m, 20m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(1020.0 / 1000.0 * (1000.0 / 1000.0) - 1.0, eval.Cumulative!.Value, 12);

        var totals = HoldingBoundaries.TotalsOver(One([Ev(50, income: 20m)]).Events, Day(0), Day(100));
        Assert.Equal(20m, HoldingBoundaries.GainInMoney(1000m, 1000m, totals));
    }

    /// <summary>
    /// A holding sold down to a residual and then credited with income larger than the
    /// residual: the step on the residual is not chained, so the return stays what the
    /// real position earned. The sizes scale together, so a residual of any size reads alike.
    /// </summary>
    /// <remarks>Mutation caught: Earnings not set on the boundary (the 146% step compounds in);
    /// the income read as a flow instead of an earning.</remarks>
    [Theory]
    [InlineData(1)]
    [InlineData(100)]
    [InlineData(1_000_000)]
    public void Income_on_a_sold_down_residual_does_not_compound_into_the_return(int scale)
    {
        decimal s = scale;
        // 1000 earns 10% to day 60, where 1087 is sold and 13 is left. On day 100 a 19
        // distribution is reinvested (V = 13 + 19 = 32), and the 32 earns 1% to day 160.
        Event[] events = [Ev(60, bought: -1087m * s), Ev(100, bought: 19m * s, income: 19m * s)];
        var built = Build(160, One(events, (0, 1000m * s), (60, 13m * s), (100, 32m * s), (160, 32.32m * s)));

        Assert.Equal(19m * s, built.Boundaries[2].Earnings);
        Assert.Equal(0m, built.Boundaries[1].Earnings);

        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(1.1 * 1.01 - 1.0, eval.Cumulative!.Value, 12);
        Assert.Equal(120.0, eval.CoveredDays, 9);
    }

    [Fact]
    public void Fees_larger_than_the_residual_do_not_compound_into_the_return_either()
    {
        // 1000 flat to day 60 (all but 13 sold), then a 20 fee on the 13 (the shares keep
        // their value; the fee is a cost against the holding): the step the fee makes on the
        // 13 base (13 - 20 over 13) is not chained, and the flat 13 after it is.
        Event[] events = [Ev(60, bought: -987m), Ev(100, fee: 20m)];
        var built = Build(160, One(events, (0, 1000m), (60, 13m), (100, 13m), (160, 13m)));

        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(0.0, eval.Cumulative!.Value, 12);
        Assert.Equal(120.0, eval.CoveredDays, 9);
    }

    [Fact]
    public void A_reinvested_dividend_nets_to_no_flow()
    {
        // 20 of income and a 20 purchase on the same day: V(50) is 1000 + 20 = 1020 with the
        // new shares in it, so the pre-flow value is 1020 - 20 + 20 and the flow is -20 + 20.
        var built = Build(100, One([Ev(50, bought: 20m, income: 20m)], (0, 1000m), (50, 1020m), (100, 1020m)));

        AssertBoundary(built.Boundaries[1], 50, 1020m, 0m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(1020.0 / 1000.0 - 1.0, eval.Cumulative!.Value, 12);
    }

    [Fact]
    public void A_partial_sale_is_money_out_at_the_same_day_price_and_the_return_ignores_it()
    {
        // 10 shares at 100 (1000). Day 50: price 110, 4 sold, 6 left (660); the sale is 440
        // out. Pre-flow value 660 + 440 = 1100 (+10%), base afterwards 660. Day 100: price
        // 121, 726 (+10% on 660). Chain 1.1 x 1.1 = 1.21.
        var sale = HoldingBoundaries.NetBought(-4m, 110m);
        Assert.Equal(-440m, sale);
        Event[] events = [new(Day(50), sale, 0m, 0m)];
        var built = Build(100, One(events, (0, 1000m), (50, 660m), (100, 726m)));

        AssertBoundary(built.Boundaries[1], 50, 1100m, 440m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(1.1 * 1.1 - 1.0, eval.Cumulative!.Value, 12);

        // Money gain: 6 shares at 121 plus 440 of proceeds against 1000 put in.
        var totals = HoldingBoundaries.TotalsOver(events, Day(0), Day(100));
        Assert.Equal(726m + 440m - 1000m, HoldingBoundaries.GainInMoney(1000m, 726m, totals));
    }

    [Fact]
    public void The_money_gain_is_the_sum_of_the_sub_period_gains_the_chain_measures()
    {
        // The sum of (value before flow - base) over the sub-periods, written out by hand,
        // is the money result: (1100 - 1000) + (726 - 660) = 166.
        Event[] events = [Ev(50, bought: -440m)];
        var built = Build(100, One(events, (0, 1000m), (50, 660m), (100, 726m)));
        var b = built.Boundaries;
        var bySubPeriod = (b[1].ValueBeforeFlow - (b[0].ValueBeforeFlow - b[0].Flow))
            + (b[2].ValueBeforeFlow - (b[1].ValueBeforeFlow - b[1].Flow));

        Assert.Equal(166m, bySubPeriod);
        var totals = HoldingBoundaries.TotalsOver(events, Day(0), Day(100));
        Assert.Equal(bySubPeriod, HoldingBoundaries.GainInMoney(1000m, 726m, totals));
    }

    [Fact]
    public void A_full_sale_then_a_re_buy_skips_the_gap_and_counts_only_the_days_held()
    {
        // 10 shares at 100. Day 30: all sold at 120, so the valuation finds nothing (0) and
        // the pre-sale value is the 10 shares at that close, 1200 (+20%). Day 60: 5 shares
        // bought at 130 (650 in). Day 90: price 143 (715, +10% on 650). Days 30 to 60 held
        // nothing and are skipped: 1.2 x 1.1 over 30 + 30 days.
        var sale = -HoldingBoundaries.PreSaleValue(10m, 120m);
        var buy = HoldingBoundaries.NetBought(5m, 130m);
        Event[] events = [new(Day(30), sale, 0m, 0m), new(Day(60), buy, 0m, 0m)];
        var built = Build(90, One(events, (0, 1000m), (30, 0m), (60, 650m), (90, 715m)));

        Assert.Equal(4, built.Boundaries.Count);
        AssertBoundary(built.Boundaries[1], 30, 1200m, 1200m);
        AssertBoundary(built.Boundaries[2], 60, 0m, -650m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(1200.0 / 1000.0 * (715.0 / 650.0) - 1.0, eval.Cumulative!.Value, 12);
        Assert.Equal(60.0, eval.CoveredDays, 9);
        Assert.Equal(Day(0), eval.CoveredFrom);
        Assert.Equal(Day(90), eval.CoveredTo);
    }

    [Fact]
    public void A_holding_bought_inside_the_window_starts_its_chain_at_the_purchase()
    {
        // Nothing at the start; 10 shares at 100 bought on day 40 (1000 in); 1100 at day 100.
        Event[] events = [Ev(40, bought: 1000m)];
        var built = Build(100, One(events, (0, 0m), (40, 1000m), (100, 1100m)));

        AssertBoundary(built.Boundaries[0], 0, 0m, 0m);
        AssertBoundary(built.Boundaries[1], 40, 0m, -1000m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(1100.0 / 1000.0 - 1.0, eval.Cumulative!.Value, 12);
        Assert.Equal(60.0, eval.CoveredDays, 9);
        Assert.Equal(Day(40), eval.CoveredFrom);

        var totals = HoldingBoundaries.TotalsOver(events, Day(0), Day(100));
        Assert.Equal(100m, HoldingBoundaries.GainInMoney(0m, 1100m, totals));
    }

    [Fact]
    public void A_sale_on_the_first_day_folds_into_the_start_boundary_and_not_into_the_gain()
    {
        // The window opens on day 0 and 4 of 10 shares are sold that day at 110: V(0) is
        // 660 (6 shares), the pre-flow value 1100, the flow 440 out. Base afterwards 660;
        // 726 at day 100 is +10% on it. The sale is not part of the window's gain: the start
        // value already has it.
        Event[] events = [Ev(0, bought: -440m)];
        var built = Build(100, One(events, (0, 660m), (100, 726m)));

        Assert.Equal(2, built.Boundaries.Count);
        AssertBoundary(built.Boundaries[0], 0, 1100m, 440m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(726.0 / 660.0 - 1.0, eval.Cumulative!.Value, 12);

        var totals = HoldingBoundaries.TotalsOver(events, Day(0), Day(100));
        Assert.Equal(0m, totals.NetBought);
        Assert.Equal(66m, HoldingBoundaries.GainInMoney(660m, 726m, totals));
    }

    [Fact]
    public void Several_events_on_one_instant_across_slices_are_netted_into_one_boundary()
    {
        // Two accounts hold the same security. Day 50, slice one: 100 bought, 30 sold, 5 of
        // income. Slice two: 8 bought, 2 of fees. Net bought 100 - 30 + 8 = 78; net income
        // 5 - 2 = 3. Values at day 50: 600 and 400 (1000). Pre-flow 1000 - 78 + 3 = 925,
        // flow -78 + 3 = -75.
        var one = One([Ev(50, bought: 100m), Ev(50, bought: -30m, income: 5m)], (0, 800m), (50, 600m), (100, 700m));
        var two = One([Ev(50, bought: 8m, fee: 2m)], (0, 200m), (50, 400m), (100, 400m));
        var built = Build(100, one, two);

        Assert.Equal(3, built.Boundaries.Count);
        AssertBoundary(built.Boundaries[0], 0, 1000m, 0m);
        AssertBoundary(built.Boundaries[1], 50, 925m, -75m);
        AssertBoundary(built.Boundaries[2], 100, 1100m, 0m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(925.0 / 1000.0 * (1100.0 / 1000.0) - 1.0, eval.Cumulative!.Value, 12);
    }

    [Fact]
    public void A_fee_counts_as_negative_income()
    {
        // Value flat at 1000; a 10 fee on day 50: pre-flow 1000 + (0 - 10) = 990, flow -10,
        // the base after is 1000 again. 990 / 1000 over the first stretch is -1%.
        var built = Build(100, One([Ev(50, fee: 10m)], (0, 1000m), (50, 1000m), (100, 1000m)));

        AssertBoundary(built.Boundaries[1], 50, 990m, -10m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(990.0 / 1000.0 - 1.0, eval.Cumulative!.Value, 12);

        var totals = HoldingBoundaries.TotalsOver(One([Ev(50, fee: 10m)]).Events, Day(0), Day(100));
        Assert.Equal(-10m, totals.NetIncome);
        Assert.Equal(-10m, HoldingBoundaries.GainInMoney(1000m, 1000m, totals));
    }

    [Fact]
    public void Pooled_slices_already_in_one_currency_chain_as_one_holding()
    {
        // Slice A is worth 600, 660 on day 50 (a payout of 10 that day), 660 at the end.
        // Slice B: 400, 400, 440. Pooled: 1000, then 1060 + 10 = 1070 pre-flow, then 1100.
        var a = One([Ev(50, income: 10m)], (0, 600m), (50, 660m), (100, 660m));
        var b = One([], (0, 400m), (50, 400m), (100, 440m));
        var built = Build(100, a, b);

        AssertBoundary(built.Boundaries[1], 50, 1070m, 10m);
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal(1070.0 / 1000.0 * (1100.0 / 1060.0) - 1.0, eval.Cumulative!.Value, 12);
    }

    [Fact]
    public void A_total_wipeout_is_minus_all_and_annualizes_to_minus_all()
    {
        // 400 days held, worth nothing at the end: the chain is a real zero, not a skip.
        var built = Build(400, One([], (0, 1000m), (400, 0m)));
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);

        Assert.Equal(-1.0, eval.Cumulative!.Value, 12);
        Assert.Equal(-1.0, eval.Annualized!.Value, 12);
        Assert.Null(eval.Reason);
    }

    [Fact]
    public void A_negative_cumulative_stays_null_with_its_reason()
    {
        // Worth less than nothing at the end (borrowed against): no growth factor exists.
        var built = Build(100, One([], (0, 1000m), (100, -200m)));
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);

        Assert.Null(eval.Cumulative);
        Assert.Null(eval.Annualized);
        Assert.Equal(Reason.NegativeCumulativeGrowth, eval.Reason);
    }

    [Fact]
    public void A_holding_never_invested_has_no_base()
    {
        var built = Build(100, One([], (0, 0m), (100, 0m)));
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);

        Assert.Null(eval.Cumulative);
        Assert.Equal(Reason.NoInvestedBase, eval.Reason);
        Assert.Null(eval.CoveredFrom);
        Assert.Equal(0.0, eval.CoveredDays);
    }

    [Fact]
    public void A_window_of_no_length_has_too_few_boundaries()
    {
        var built = HoldingBoundaries.Build([One([], (0, 1000m))], Day(0), Day(0));
        var eval = HoldingBoundaries.Evaluate(built.Boundaries);

        Assert.Single(built.Boundaries);
        Assert.Equal(Reason.TooFewBoundaries, eval.Reason);
    }

    [Fact]
    public void A_window_that_ends_before_it_starts_is_refused()
    {
        Assert.Throws<ArgumentException>(() => HoldingBoundaries.Build([One([], (0, 1m))], Day(10), Day(0)));
    }

    [Fact]
    public void A_missing_value_stops_the_build_and_names_the_instant()
    {
        // No value at the event instant: no partial chain.
        var built = Build(100, One([Ev(50, bought: 10m)], (0, 1000m), (100, 1100m)));

        Assert.Equal(HoldingBoundaries.BuildOutcome.MissingValue, built.Outcome);
        Assert.Equal(Day(50), built.MissingValueAt);
        Assert.Empty(built.Boundaries);
    }

    [Fact]
    public void One_slice_missing_a_pooled_instant_stops_the_build()
    {
        var a = One([Ev(50, income: 1m)], (0, 100m), (50, 100m), (100, 100m));
        var b = One([], (0, 100m), (100, 100m));
        var built = Build(100, a, b);

        Assert.Equal(HoldingBoundaries.BuildOutcome.MissingValue, built.Outcome);
        Assert.Equal(Day(50), built.MissingValueAt);
    }

    [Fact]
    public void Events_outside_the_window_make_no_boundary()
    {
        var built = HoldingBoundaries.Build(
            [One([Ev(-5, bought: 99m), Ev(120, income: 99m)], (0, 1000m), (100, 1100m))], Day(0), Day(100));

        Assert.Equal(2, built.Boundaries.Count);
        AssertBoundary(built.Boundaries[0], 0, 1000m, 0m);
        AssertBoundary(built.Boundaries[1], 100, 1100m, 0m);
    }

    [Fact]
    public void An_event_on_the_end_instant_is_netted_into_the_end_boundary()
    {
        // All 10 shares sold on the last day at 120: V is 0, the pre-flow value 1200.
        var sale = -HoldingBoundaries.PreSaleValue(10m, 120m);
        var built = Build(100, One([new Event(Day(100), sale, 0m, 0m)], (0, 1000m), (100, 0m)));

        Assert.Equal(2, built.Boundaries.Count);
        AssertBoundary(built.Boundaries[1], 100, 1200m, 1200m);
        Assert.Equal(1200.0 / 1000.0 - 1.0, HoldingBoundaries.Evaluate(built.Boundaries).Cumulative!.Value, 12);
    }

    [Fact]
    public void The_annualized_figure_waits_for_a_whole_year_covered()
    {
        // 364 days: cumulative only. Exactly 365: annualized equals the cumulative (one
        // year). 400 days: annualized by the 365-day count.
        var short364 = HoldingBoundaries.Evaluate(Build(364, One([], (0, 1000m), (364, 1100m))).Boundaries);
        Assert.Null(short364.Annualized);
        Assert.Equal(Reason.UnderAYearCovered, short364.Reason);
        Assert.NotNull(short364.Cumulative);

        var year = HoldingBoundaries.Evaluate(Build(365, One([], (0, 1000m), (365, 1100m))).Boundaries);
        Assert.Equal(1100.0 / 1000.0 - 1.0, year.Annualized!.Value, 9);
        Assert.Null(year.Reason);

        var long400 = HoldingBoundaries.Evaluate(Build(400, One([], (0, 1000m), (400, 1210m))).Boundaries);
        Assert.Equal(Math.Pow(1210.0 / 1000.0, 365.0 / 400.0) - 1.0, long400.Annualized!.Value, 9);
    }

    [Fact]
    public void The_benchmark_difference_is_the_gap_in_fractions_and_null_without_either_side()
    {
        Assert.Equal(0.21 - 0.10, HoldingBoundaries.DifferenceToBenchmark(0.21, 0.10)!.Value, 12);
        Assert.Equal(-0.05, HoldingBoundaries.DifferenceToBenchmark(0.05, 0.10)!.Value, 12);
        Assert.Null(HoldingBoundaries.DifferenceToBenchmark(null, 0.10));
        Assert.Null(HoldingBoundaries.DifferenceToBenchmark(0.21, null));
    }

    [Fact]
    public void A_hundred_lot_transfer_nets_to_one_boundary_with_an_exact_decimal_sum()
    {
        // 100 in-kind lots of a 12dp fractional quantity at a 2dp price land on one instant.
        // The flow is the lots' exact decimal sum, written as 100 x one lot.
        var lot = HoldingBoundaries.NetBought(0.123456789012m, 8.10m);
        var events = Enumerable.Range(0, 100).Select(_ => new Event(Day(50), lot, 0m, 0m)).ToArray();
        var total = 100m * (0.123456789012m * 8.10m);
        var built = Build(100, One(events, (0, 0m), (50, total), (100, total)));

        Assert.Equal(3, built.Boundaries.Count);
        AssertBoundary(built.Boundaries[1], 50, 0m, -total);
    }

    [Fact]
    public void Ten_events_of_a_tenth_sum_exactly_where_a_float_sum_would_not()
    {
        // Ten tenths summed as floating point fall a hair short of one.
        var events = Enumerable.Range(0, 10).Select(_ => new Event(Day(50), 0.1m, 0m, 0m)).ToArray();
        var built = Build(100, One(events, (0, 0m), (50, 1m), (100, 1m)));

        Assert.Equal(-1.0m, built.Boundaries[1].Flow);
        Assert.Equal(0m, built.Boundaries[1].ValueBeforeFlow);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public void A_position_bought_and_fully_sold_measures_the_price_ratio_at_every_magnitude(
        Boundary.Position p)
    {
        // Held from the start at the buy price, all sold at the end at the sell price: V is 0
        // after the sale, the pre-sale value Q x sell, and the return the price ratio.
        var start = p.Quantity * p.BuyPrice;
        var sale = -HoldingBoundaries.PreSaleValue(p.Quantity, p.SellPrice);
        Event[] events = [new(Day(100), sale, 0m, 0m)];
        var built = Build(100, One(events, (0, start), (100, 0m)));

        var eval = HoldingBoundaries.Evaluate(built.Boundaries);
        Assert.Equal((double)p.SellPrice / (double)p.BuyPrice - 1.0, eval.Cumulative!.Value, 9);

        var totals = HoldingBoundaries.TotalsOver(events, Day(0), Day(100));
        var gain = HoldingBoundaries.GainInMoney(start, 0m, totals);
        Assert.InRange(Math.Abs(Math.Round(gain, Boundary.MoneyScale) - p.Gain), 0m, p.Tolerance);
    }
}
