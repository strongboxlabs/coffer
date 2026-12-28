namespace Coffer.Domain.Investment;

/// <summary>
/// Pure boundary building for the holdings-performance report: one security (or a pool
/// of securities already converted to one currency) is measured with the existing
/// time-weighted chain (<see cref="ReturnsCalculator.Twr"/> /
/// <see cref="ReturnsCalculator.TwrChain"/>), so a row measures the HOLDING and not how
/// it was bought or sold.
/// </summary>
/// <remarks>
/// <para>Everything here is arithmetic over values the caller has already read. There is
/// no clock, no database and no rate lookup: money arrives in one currency, and a missing
/// value is reported as <see cref="BuildOutcome.MissingValue"/>, never guessed.</para>
/// <para>The model. At each instant a holding is valued INCLUDING the events of that
/// instant (<c>V(t)</c>, what a valuation at the instant reads). Purchases and shares
/// arriving in kind are money in at the same-day valuation unit price; sales and shares
/// leaving in kind are money out at the same price (<see cref="NetBought"/>). Income and
/// fees on the holding are a distribution out of it and a cost against it, so their net
/// is added back to the pre-flow value and to the flow:
/// <c>ValueBeforeFlow = V − netBought + netIncome</c>, <c>Flow = −netBought + netIncome</c>
/// (investor sign: negative is money in). The base the next sub-period starts from,
/// <c>ValueBeforeFlow − Flow</c>, is then exactly <c>V(t)</c>: income is treated as
/// reinvested at the day's close, the way a dividend-adjusted benchmark close is.</para>
/// <para>A full sale leaves no position at the instant, so <c>V(t)</c> is 0 and the
/// sale's <see cref="NetBought"/> is the negative of the shares sold at the same-day
/// close; <c>V − netBought</c> is then the value the shares had just before the sale.
/// <see cref="PreSaleValue"/> builds that figure from the quantity held before. The caller
/// takes the same day's close, else the price the position just before the instant was held
/// at when that was a close; for a sale with neither it falls back to the sale's own price
/// (the valuation rule's last tier). A move takes the basis it carries only when no
/// position was held (ADR-0127 D2).</para>
/// <para>Several events on one security and instant are netted into one boundary, because
/// the chain takes one flow per boundary.</para>
/// </remarks>
public static class HoldingBoundaries
{
    /// <summary>
    /// What happened to a holding at one instant, in the report currency.
    /// </summary>
    /// <param name="Instant">When it posted.</param>
    /// <param name="NetBought">Money in minus money out at the same-day valuation unit
    /// price: positive for purchases and shares arriving in kind, negative for sales and
    /// shares leaving in kind. Zero for an event that moves no value (a split).</param>
    /// <param name="Income">Dividends, distributions and interest paid on the holding
    /// (never negative).</param>
    /// <param name="Fee">Fees posted against the holding (never negative); they count as
    /// negative income.</param>
    public readonly record struct Event(DateTime Instant, decimal NetBought, decimal Income, decimal Fee)
    {
        /// <summary>Income less fees: what the holding paid out net of what it cost.</summary>
        public decimal NetIncome => Income - Fee;
    }

    /// <summary>
    /// One additive slice of what is measured: a security in one account, a whole
    /// security, or a pool. Slices of one measured holding are listed side by side and
    /// summed per instant, which is how the same security held in several accounts
    /// becomes one holding.
    /// </summary>
    /// <param name="Events">Its events, in any order. Events before the window start or
    /// after its end are ignored.</param>
    /// <param name="ValueAt">Its value <c>V(t)</c> (events of the instant included) at
    /// every instant the build needs: the window start, the window end and every
    /// instant that any slice in the build has an event at. A slice that holds nothing at
    /// an instant supplies 0.</param>
    public sealed record Slice(IReadOnlyList<Event> Events, IReadOnlyDictionary<DateTime, decimal> ValueAt);

    /// <summary>Whether <see cref="Build"/> produced boundaries.</summary>
    public enum BuildOutcome
    {
        /// <summary>The boundaries are complete.</summary>
        Built = 0,

        /// <summary>A slice had no value at an instant the chain needs. No boundaries
        /// are returned; a partial chain would read as a smaller holding.</summary>
        MissingValue,
    }

    /// <summary>The boundaries for <see cref="ReturnsCalculator.TwrChain.Build"/>, or the
    /// first instant a value was missing at.</summary>
    public readonly record struct BuildResult(
        IReadOnlyList<ReturnsCalculator.Boundary> Boundaries,
        BuildOutcome Outcome,
        DateTime? MissingValueAt);

    /// <summary>
    /// Builds the chain boundaries for the slices pooled together: the window start, the
    /// window end and every instant a slice has an event at, each valued before its own
    /// flow, with the events of one instant netted into one boundary.
    /// </summary>
    /// <remarks>Events at the window start fold into the start boundary (the same
    /// formula applies there); events before it and after the end are ignored. A window
    /// of no length yields a single boundary, which the chain reports as too few.</remarks>
    public static BuildResult Build(IReadOnlyList<Slice> slices, DateTime windowStart, DateTime windowEnd)
    {
        ArgumentNullException.ThrowIfNull(slices);
        if (windowEnd < windowStart)
            throw new ArgumentException("The window ends before it starts.", nameof(windowEnd));

        var instants = new SortedSet<DateTime> { windowStart, windowEnd };
        var netBought = new Dictionary<DateTime, decimal>();
        var netIncome = new Dictionary<DateTime, decimal>();
        foreach (var slice in slices)
        {
            foreach (var e in slice.Events)
            {
                if (e.Instant < windowStart || e.Instant > windowEnd) continue;
                instants.Add(e.Instant);
                netBought[e.Instant] = netBought.GetValueOrDefault(e.Instant) + e.NetBought;
                netIncome[e.Instant] = netIncome.GetValueOrDefault(e.Instant) + e.NetIncome;
            }
        }

        var boundaries = new List<ReturnsCalculator.Boundary>(instants.Count);
        foreach (var t in instants)
        {
            var value = 0m;
            foreach (var slice in slices)
            {
                if (!slice.ValueAt.TryGetValue(t, out var v))
                    return new BuildResult([], BuildOutcome.MissingValue, t);
                value += v;
            }
            var bought = netBought.GetValueOrDefault(t);
            var income = netIncome.GetValueOrDefault(t);
            boundaries.Add(new ReturnsCalculator.Boundary(t, value - bought + income, -bought + income, income));
        }
        return new BuildResult(boundaries, BuildOutcome.Built, null);
    }

    /// <summary>
    /// The money an in-kind or traded quantity represents at a unit price:
    /// <paramref name="quantityDelta"/> × <paramref name="unitPrice"/>. Positive for
    /// shares coming in (money in), negative for shares going out (money out). The
    /// result is not rounded; the caller rounds at the destination scale.
    /// </summary>
    public static decimal NetBought(decimal quantityDelta, decimal unitPrice) => quantityDelta * unitPrice;

    /// <summary>
    /// The value of a position at a unit price. For a full sale this is the pre-sale
    /// value: the quantity held BEFORE the sale at the same-day close, since the
    /// valuation at the instant finds no position.
    /// </summary>
    public static decimal PreSaleValue(decimal quantityBefore, decimal unitPrice) => quantityBefore * unitPrice;

    /// <summary>What the events add up to over a window, for the gain arithmetic.</summary>
    /// <param name="NetBought">Money in less money out at valuation prices.</param>
    /// <param name="Income">Income paid, gross of fees.</param>
    /// <param name="Fee">Fees posted.</param>
    public readonly record struct Totals(decimal NetBought, decimal Income, decimal Fee)
    {
        /// <summary>Income less fees (the figure a row reports as income).</summary>
        public decimal NetIncome => Income - Fee;
    }

    /// <summary>
    /// Sums the events after <paramref name="windowStart"/> up to and including
    /// <paramref name="windowEnd"/>. An event at the start instant is not included: the
    /// start value already contains it, so counting it again would double it.
    /// </summary>
    public static Totals TotalsOver(IEnumerable<Event> events, DateTime windowStart, DateTime windowEnd)
    {
        ArgumentNullException.ThrowIfNull(events);
        decimal bought = 0m, income = 0m, fee = 0m;
        foreach (var e in events)
        {
            if (e.Instant <= windowStart || e.Instant > windowEnd) continue;
            bought += e.NetBought;
            income += e.Income;
            fee += e.Fee;
        }
        return new Totals(bought, income, fee);
    }

    /// <summary>
    /// The gain in money over the window: end value − start value − net bought at
    /// valuation prices + income − fees. It telescopes the chain's own sub-period
    /// gains, so the table's money and its percentage describe the same thing.
    /// </summary>
    public static decimal GainInMoney(decimal startValue, decimal endValue, Totals totals) =>
        endValue - startValue - totals.NetBought + totals.NetIncome;

    /// <summary>Why a holding's return figure is missing or partial.</summary>
    public enum ReturnReason
    {
        /// <summary>The window is shorter than two boundaries (no length).</summary>
        TooFewBoundaries = 1,

        /// <summary>The holding was never invested in the window (no positive base).</summary>
        NoInvestedBase,

        /// <summary>The invested stretches span no elapsed time.</summary>
        ZeroLengthCoverage,

        /// <summary>The cumulative growth went below zero (worth less than nothing).</summary>
        NegativeCumulativeGrowth,

        /// <summary>The cumulative return is given, but less than a year was invested, so
        /// no annualized figure is.</summary>
        UnderAYearCovered,
    }

    /// <summary>A holding's time-weighted result, ready for a row.</summary>
    /// <param name="Cumulative">The cumulative return over the covered days as a
    /// fraction (a tenth is +10%); null when <paramref name="Reason"/> is anything but
    /// <see cref="ReturnReason.UnderAYearCovered"/>.</param>
    /// <param name="Annualized">The annualized fraction, only when at least a year was
    /// covered.</param>
    /// <param name="Reason">Why a figure is missing; null when both are present.</param>
    /// <param name="CoveredFrom">Start of the first invested stretch.</param>
    /// <param name="CoveredTo">End of the last invested stretch.</param>
    /// <param name="CoveredDays">The days actually invested; gaps while nothing was held
    /// are not counted.</param>
    /// <param name="Chain">The chain, for reading a series at period ends.</param>
    public sealed record Evaluation(
        double? Cumulative,
        double? Annualized,
        ReturnReason? Reason,
        DateTime? CoveredFrom,
        DateTime? CoveredTo,
        double CoveredDays,
        ReturnsCalculator.TwrChain Chain);

    /// <summary>Days in a year, the day count the chain annualizes by.</summary>
    private const double DaysInYear = 365.0;

    /// <summary>
    /// Runs the chain over <paramref name="boundaries"/> and shapes the outcome: the
    /// annualized figure is given only when at least a year was covered (a short stretch
    /// annualized is a short stretch magnified), with the cumulative figure kept.
    /// </summary>
    public static Evaluation Evaluate(IReadOnlyList<ReturnsCalculator.Boundary> boundaries)
    {
        ArgumentNullException.ThrowIfNull(boundaries);
        var chain = ReturnsCalculator.TwrChain.Build(boundaries);
        var twr = ReturnsCalculator.Twr(boundaries);
        // The chain's own day count, not CoveredYears x 365, which can land a ulp short
        // of a whole year.
        var days = chain.FinalCoveredDays;
        if (twr.Outcome != ReturnsCalculator.TwrOutcome.Solved)
        {
            var reason = twr.Outcome switch
            {
                ReturnsCalculator.TwrOutcome.TooFewBoundaries => ReturnReason.TooFewBoundaries,
                ReturnsCalculator.TwrOutcome.NoInvestedSubPeriod => ReturnReason.NoInvestedBase,
                ReturnsCalculator.TwrOutcome.ZeroLengthCoverage => ReturnReason.ZeroLengthCoverage,
                _ => ReturnReason.NegativeCumulativeGrowth,
            };
            return new Evaluation(null, null, reason, twr.CoveredFrom, twr.CoveredTo, days, chain);
        }
        var annualized = days >= DaysInYear ? twr.Rate : null;
        return new Evaluation(
            twr.Cumulative,
            annualized,
            annualized is null ? ReturnReason.UnderAYearCovered : null,
            twr.CoveredFrom,
            twr.CoveredTo,
            days,
            chain);
    }

    /// <summary>
    /// The holding's cumulative return less the benchmark's over the same covered days,
    /// as a fraction (a tenth is 10 points). Null when either side is missing.
    /// </summary>
    public static double? DifferenceToBenchmark(double? cumulative, double? benchmarkCumulative) =>
        cumulative is { } c && benchmarkCumulative is { } b ? c - b : null;
}
