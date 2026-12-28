namespace Coffer.Api.Contracts;

// The Holdings performance report's read shapes: each holding's time-weighted return over a
// window, abstracted from how it was bought and sold, and one combined line for the holdings
// together. Every figure that can be missing is null with its reason beside it; a figure that
// needs a missing exchange rate is null with ADR-0114 D9's RateUnavailable naming the pair and
// day, and is never a partial sum. Returns are FRACTIONS (a tenth is +10%).

/// <summary>
/// One holding of the report: a security, measured as one holding however many of the
/// selected accounts hold it and however it was bought and sold.
/// </summary>
/// <remarks>
/// <para>The return is the time-weighted chain (the one the Returns report runs) over the
/// instants this security's shares or income moved. A purchase and a sale are money in and
/// out at the day's valuation price, not the price paid, so the row measures the holding and
/// not the execution (a sale in full, which leaves nothing to value, is at the position just
/// before it, the same day's price); income (dividends, distributions, interest) is a distribution out of
/// the holding on its pay date and a fee posted against the security is negative income, so
/// both are inside the return. The holding is measured while it is held: stretches with
/// nothing held are skipped (<see cref="CoveredDays"/>).</para>
/// <para><see cref="Gain"/> is <see cref="EndValue"/> (zero once sold) −
/// <see cref="StartValue"/> − <see cref="NetBought"/> + <see cref="Income"/>, exactly,
/// in the report's currency.</para>
/// </remarks>
/// <param name="SecurityId">The security.</param>
/// <param name="Ticker">Its ticker; null when it has none.</param>
/// <param name="Name">Its name.</param>
/// <param name="EndShares">Shares held at the window's end, the selected accounts together;
/// null once the holding is sold in full.</param>
/// <param name="EndValue">What they are worth at the window's end; null once the holding is
/// sold in full, or when it needs a missing rate.</param>
/// <param name="StartValue">The holding's value at the last instant before the window opens
/// (zero when it was bought inside it); null when it needs a missing rate.</param>
/// <param name="NetBought">Money in less money out over the window at valuation prices:
/// purchases and shares arriving in kind (from an account outside the selection) less sales
/// and shares leaving in kind. Moves between two selected accounts are in neither.</param>
/// <param name="Income">Income in the window net of fees posted against the security
/// (a fee is negative income).</param>
/// <param name="Gain">The change in value the holding's own price movement and income made.</param>
/// <param name="TimeWeightedCumulative">The cumulative time-weighted return over the days it was
/// held, a fraction; null with <see cref="Reason"/> when there is none.</param>
/// <param name="TimeWeightedAnnualized">The same, annualized; given only when at least a year
/// was covered, else null with <c>under_a_year_covered</c>.</param>
/// <param name="Reason">Why a figure is missing; null when both are present.
/// <c>under_a_year_covered</c> leaves the cumulative figure in place.</param>
/// <param name="VersusBenchmark">The cumulative figure less the picked benchmark's over the
/// same covered days, as a fraction (a tenth is 10 points); null without a benchmark or when
/// either figure is missing.</param>
/// <param name="VersusBenchmarkReason">Why <paramref name="VersusBenchmark"/> is null when a
/// benchmark was asked for.</param>
/// <param name="CoveredFrom">Where the first held stretch begins; null when never held.</param>
/// <param name="CoveredTo">Where the last held stretch ends.</param>
/// <param name="CoveredDays">The days actually held (gaps are not counted).</param>
/// <param name="SoldOn">The day the holding was sold in full; null while it is held.</param>
/// <param name="AddedOn">The day the position began, when it began inside the window; null when
/// it was already held as the window opened.</param>
/// <param name="PricedAtCost">A position at the window's start or end had no price and was
/// carried at its cost basis.</param>
/// <param name="RateUnavailable">Each missing exchange rate the row needed; empty when none.</param>
public sealed record HoldingPerformanceRow(
    Guid SecurityId,
    string? Ticker,
    string Name,
    decimal? EndShares,
    decimal? EndValue,
    decimal? StartValue,
    decimal? NetBought,
    decimal? Income,
    decimal? Gain,
    double? TimeWeightedCumulative,
    double? TimeWeightedAnnualized,
    string? Reason,
    double? VersusBenchmark,
    string? VersusBenchmarkReason,
    DateTime? CoveredFrom,
    DateTime? CoveredTo,
    int? CoveredDays,
    DateOnly? SoldOn,
    DateOnly? AddedOn,
    bool PricedAtCost,
    IReadOnlyList<RateUnavailable> RateUnavailable);

/// <summary>
/// The holdings together: the same figures as a <see cref="HoldingPerformanceRow"/>, for the
/// pooled chain of every holding shown (securities and their income; no brokerage cash, and
/// no income or fee that belongs to no security).
/// </summary>
/// <remarks>It uses exactly the per-security rules the rows use, pooled, so it does NOT equal
/// the Returns report's line for the same accounts, which also holds cash and every income and
/// fee.</remarks>
public sealed record HoldingsPerformanceCombined(
    decimal? StartValue,
    decimal? EndValue,
    decimal? NetBought,
    decimal? Income,
    decimal? Gain,
    double? TimeWeightedCumulative,
    double? TimeWeightedAnnualized,
    string? Reason,
    double? VersusBenchmark,
    string? VersusBenchmarkReason,
    DateTime? CoveredFrom,
    DateTime? CoveredTo,
    int? CoveredDays,
    IReadOnlyList<RateUnavailable> RateUnavailable);

/// <summary>
/// Income and fees on the selected accounts that belong to no security, which no holding's row
/// carries and no line includes. Shown beside the table so they are neither dropped nor spread.
/// Both are positive magnitudes in the report's currency; null when a figure needs a missing
/// rate.
/// </summary>
/// <remarks>Not narrowed by the report's securities filter: they belong to no security.</remarks>
public sealed record HoldingsPerformanceUnattributed(
    decimal? Income,
    decimal? Fees,
    IReadOnlyList<RateUnavailable> RateUnavailable);

/// <summary>The combined line at each date: its cumulative return, or null with the reason.</summary>
/// <param name="Values">One per date, aligned to <see cref="HoldingsPerformanceSeries.Dates"/>.</param>
/// <param name="Reasons">One per date; null where the value is present.</param>
public sealed record HoldingsPerformanceCombinedLine(
    IReadOnlyList<double?> Values,
    IReadOnlyList<string?> Reasons);

/// <summary>One holding's cumulative return at each date; null where it is not held (or needs
/// a missing rate), which breaks the line.</summary>
public sealed record HoldingsPerformanceHoldingLine(Guid SecurityId, IReadOnlyList<double?> Values);

/// <summary>The benchmark's cumulative return at each date, chained over the combined line's
/// invested time and converted unhedged, from 0% at its first invested date.</summary>
public sealed record HoldingsPerformanceBenchmarkLine(
    IReadOnlyList<double?> Values,
    IReadOnlyList<string?> Reasons);

/// <summary>
/// Every holding's line at the end of each period. The dates are given once; every line holds
/// one value per date. All holdings are always returned: which of them a chart draws is the
/// reader's choice, never a request key.
/// </summary>
/// <param name="Dates">The period ends (the last instant of each period; the last is the last
/// instant the window counts).</param>
/// <param name="Holdings">In the order of <see cref="HoldingsPerformanceResult.Holdings"/>.</param>
/// <param name="Benchmark">Null when no benchmark was asked for.</param>
public sealed record HoldingsPerformanceSeries(
    IReadOnlyList<DateTime> Dates,
    HoldingsPerformanceCombinedLine Combined,
    IReadOnlyList<HoldingsPerformanceHoldingLine> Holdings,
    HoldingsPerformanceBenchmarkLine? Benchmark);

/// <summary>
/// Holdings performance: one row per security, one combined line, and the cumulative lines for
/// charting, over [<see cref="From"/>, <see cref="To"/>].
/// </summary>
/// <remarks>
/// <para>The window is the Returns report's: an explicit end is exclusive, <see cref="To"/> is
/// the last instant the window counts (clamped to the caller's today), and a since-inception
/// window starts at the first share movement of the holdings the request names (hiding inactive
/// securities does not move it). A window that opens after
/// today has no rows and no dates.</para>
/// <para><see cref="CurrencyCode"/> is the reporting currency, or the account's own when
/// exactly one account is selected: each position converts from its price's currency into its
/// account's and then into it at the instant's day rate, and each flow at its own day's,
/// before anything is pooled or chained (ADR-0114 D7, D9; unhedged). A figure that needs a
/// missing rate is null with <c>rate_unavailable</c>, the other rows intact.</para>
/// <para>Rows are ordered by the server: holdings still held by end value, largest first, then
/// the rest by the day they were sold, latest first.</para>
/// </remarks>
/// <param name="Scope"><c>ledger</c>, <c>account</c> or <c>accounts</c>, as the Returns report.</param>
/// <param name="Benchmark">The benchmark asked for, as the Returns series names it; null when
/// none.</param>
/// <param name="HiddenInactive">Present only when hiding inactive securities (ADR-0127 D13) left
/// no holding: how many of the hidden securities had share movements in the selected accounts up
/// to the window's end. Absent otherwise, so an answer without the filter is unchanged.</param>
public sealed record HoldingsPerformanceResult(
    DateTime From,
    DateTime To,
    string Interval,
    string Scope,
    string CurrencyCode,
    IReadOnlyList<HoldingPerformanceRow> Holdings,
    HoldingsPerformanceCombined Combined,
    HoldingsPerformanceUnattributed Unattributed,
    HoldingsPerformanceSeries Series,
    ReturnsBenchmark? Benchmark,
    DateTime ComputedAt,
    string EngineVersion,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    int? HiddenInactive = null) : IReportProvenance;
