using System.Text.Json.Serialization;

namespace Coffer.Api.Contracts;

/// <summary>
/// Reusable reporting layer (ADR-0063 + follow-ups "Reporting"). A serializable
/// report spec + result that BOTH the MCP tools and a future in-app Reports /
/// "memorized reports" feature consume — one aggregation engine, not a parallel
/// one. v2 generalizes the dimension (category / account / payee) and adds
/// category-tree rollup; balances/investment reports are separate repositories.
/// </summary>
public enum ReportMeasure
{
    /// <summary>Outflows to expense-category accounts (positive magnitude).</summary>
    Spending,
    /// <summary>Inflows to income-category accounts (positive magnitude).</summary>
    Income,
    /// <summary>Income − spending (net savings); income rows positive, expense negative.</summary>
    Net,
}

/// <summary>Time granularity for the series. <see cref="None"/> = a single total
/// per group (no time axis).
/// <para><see cref="Day"/> is supported for every dimension. The day is in the SQL
/// grouping key only for a daily series, and for a posting in another currency than the
/// reporting one, which converts at its own day's rate: putting it there for every caller
/// would multiply the row count by up to 31 for callers that collapse the days away
/// again.</para>
/// <para>Day buckets are only trustworthy because the session timezone is
/// pinned to UTC (see AppUserDbConnectionInterceptor): Postgres extracts date
/// parts from a timestamptz in the session zone, so an unpinned session would
/// put a late-evening transaction on the wrong DAY for anyone west of UTC —
/// visible every day, unlike the month-boundary version of the same bug.</para>
/// </summary>
public enum ReportTimeBucket { None, Month, Quarter, Year, Day }

/// <summary>
/// The dimension a transaction summary groups by. The measure (spending/income/
/// net) always selects category-leg postings by kind; <see cref="ReportGroupBy"/>
/// only changes the grouping key:
/// <list type="bullet">
///   <item><see cref="Category"/> — the expense/income category (the default;
///   nests via parent_id, so <see cref="ReportSpec.Rollup"/> applies here).</item>
///   <item><see cref="Account"/> — the real account paired with the categorized
///   posting (the cash/credit-card account that "paid"), via the view's
///   counterparty. Real accounts are flat (no parent).</item>
///   <item><see cref="Payee"/> — the transaction payee text.</item>
///   <item><see cref="CategoryKind"/> — income vs expense vs adjustment, which
///   is the cash-flow question.</item>
/// </list>
/// </summary>
public enum ReportGroupBy
{
    Category,
    Account,
    Payee,
    /// <summary>
    /// One row per tag, spanning BOTH levels (ADR-0103). A posting is counted
    /// under its header's tags and its own leg's tags, so a transaction can
    /// appear under more than one row and the column total can exceed the same
    /// period's spending total. That is correct and has to be said on the
    /// report, or it reads as a bug.
    /// </summary>
    Tag,

    /// <summary>
    /// One row per category KIND — income, expense, adjustment — which is what
    /// a cash-flow report is: money in against money out, per period.
    /// </summary>
    /// <remarks>
    /// <para>It is its own dimension because <c>ReportRow</c> carries no kind.
    /// Every cell computes it (the measure's allow-list is built on it), and
    /// grouping by it is the only way a client can ask the question. "Cash flow" grouped by CATEGORY instead is net-per-category
    /// under a familiar name.</para>
    ///
    /// <para><see cref="ReportSpec.Rollup"/> does not apply: a kind has no
    /// parent, so there is nothing to roll up into.</para>
    /// </remarks>
    CategoryKind,
}

/// <summary>
/// How a report's date range is expressed (ADR-0104 D5).
/// </summary>
public enum ReportDateMode
{
    /// <summary>Fixed bounds — <see cref="ReportSpec.FromUtc"/> / <see cref="ReportSpec.ToUtc"/>.</summary>
    Static,

    /// <summary>
    /// A window measured back from the moment the report RUNS, resolved at
    /// query time and never at save time. "Groceries, 12 months" means the last
    /// twelve from today; a spec that froze Oct–Sep would return a
    /// progressively staler answer every month while looking like it worked.
    /// </summary>
    Sliding,
}

/// <summary>The unit a sliding window counts in.</summary>
public enum ReportWindowUnit { Day, Month, Quarter, Year }

/// <summary>
/// The date a report counts each posting on: the range it falls in, the period it is
/// grouped under and the day its exchange rate is read for.
/// </summary>
public enum ReportDateBasis
{
    /// <summary>The posted date.</summary>
    Posted,

    /// <summary>
    /// The implied tax date (ADR-0116 D1): the tax date entered on the transaction,
    /// otherwise its posted date, on the UTC calendar day.
    /// </summary>
    Tax,
}

/// <summary>
/// The window a summary's figures are compared with (<see cref="ReportSpec.PreviousWindow"/>):
/// the result then carries that window's total and each group's figure in it, beside the
/// change.
/// </summary>
public enum ReportCompare
{
    /// <summary>A window of the same length immediately before.</summary>
    PreviousPeriod,

    /// <summary>The same bounds one calendar year earlier.</summary>
    PreviousYear,
}

/// <summary>
/// A cleared filter: the reconciliation status of the real account that paid, as its
/// register shows it.
/// </summary>
public enum ReportCleared
{
    /// <summary>Cleared, and not pending.</summary>
    Cleared,

    /// <summary>Uncleared or reconciling, or pending whatever its status.</summary>
    NotCleared,
}

/// <summary>
/// Parameters for a transaction-aggregation report. Shaped to anticipate the full
/// Moneydance-style settings surface (date range, filters) so canned + memorized
/// reports reuse it.
/// </summary>
/// <remarks>
/// <para>The initial values below are what code that builds a spec directly gets (budget
/// progress, the MCP summary tool). A spec READ from a request or a saved report gets the
/// one default set instead, for every key it does not carry
/// (<c>ReportsEndpoints.ReadSpec</c>): the same set the SPA fills in, so a saved report
/// asks the same question wherever it is read.</para>
/// <para>Every filter is "no filter" when unset, so a caller that sets none counts what
/// it always counted. Within one filter the values match any of them; across filters all
/// must hold.</para>
/// </remarks>
public sealed class ReportSpec
{
    public required Guid LedgerId { get; init; }
    /// <summary>Inclusive lower bound (UTC). Null = open-ended. Ignored when
    /// <see cref="DateMode"/> is <see cref="ReportDateMode.Sliding"/>.</summary>
    public DateTime? FromUtc { get; init; }
    /// <summary>Exclusive upper bound (UTC). Null = open-ended. Ignored when
    /// <see cref="DateMode"/> is <see cref="ReportDateMode.Sliding"/>.</summary>
    public DateTime? ToUtc { get; init; }

    /// <summary>Restrict to postings any of these tags counts for (ADR-0077), as the
    /// paying account's register shows them. Null or empty = any. With
    /// <see cref="Untagged"/>, a posting with no tag in play matches as well.</summary>
    public IReadOnlyList<Guid>? TagIds { get; init; }

    /// <summary>Also match a posting with no tag in play, as the paying account's register
    /// shows it: alone, only those; with <see cref="TagIds"/>, those as well.</summary>
    public bool Untagged { get; init; }

    /// <summary>Restrict to postings paid from any of these real accounts: the account
    /// the money moved in, the key a report grouped by account groups on. Closed accounts
    /// count like any other (ADR-0085). Null or empty = any.</summary>
    public IReadOnlyList<Guid>? AccountIds { get; init; }

    /// <summary>Restrict to postings on any of these categories or on a category beneath
    /// one of them. Null or empty = any.</summary>
    public IReadOnlyList<Guid>? CategoryIds { get; init; }

    /// <summary>Restrict to transactions whose payee is exactly one of these names,
    /// case-sensitive, as a report grouped by payee keys its rows. Null or empty = any.
    /// With <see cref="NoPayee"/>, a transaction with no payee matches as well.</summary>
    public IReadOnlyList<string>? Payees { get; init; }

    /// <summary>Also match a transaction with no payee: alone, only those; with
    /// <see cref="Payees"/>, those as well.</summary>
    public bool NoPayee { get; init; }

    /// <summary>Keep a posting whose counted amount is at least this large, in the
    /// posting's own currency, whatever its sign. Null = no lower bound.</summary>
    public decimal? MinAmount { get; init; }

    /// <summary>Keep a posting whose counted amount is at most this large, in the
    /// posting's own currency, whatever its sign. Null = no upper bound.</summary>
    public decimal? MaxAmount { get; init; }

    /// <summary>Keep a posting whose payee, memo shown, check number, category name or
    /// in-play tag name contains this text, case-insensitive: what the register's search
    /// matches, from the paying account's side (ADR-0108 D2). Null or blank = any.</summary>
    public string? Text { get; init; }

    /// <summary>Keep a posting by the reconciliation status of the real account that paid
    /// it. A posting between two categories has no such account and matches neither
    /// value. Null = any.</summary>
    public ReportCleared? Cleared { get; init; }

    /// <summary>The date each posting is counted on: its range, its period and the day of
    /// its exchange rate.</summary>
    public ReportDateBasis DateBasis { get; init; } = ReportDateBasis.Posted;

    /// <summary>The window the figures are compared with (<see cref="PreviousWindow"/>);
    /// null = no comparison.</summary>
    public ReportCompare? Compare { get; init; }

    /// <summary>
    /// End a sliding window where its CURRENT period starts, so it covers whole periods
    /// only: "Last month" is one aligned month, complete. Needs
    /// <see cref="ReportDateMode.Sliding"/> and <see cref="WindowAlignToPeriod"/>;
    /// <see cref="ResolveWindow(DateTime, DateTime)"/> refuses it otherwise.
    /// </summary>
    public bool WindowComplete { get; init; }

    public ReportMeasure Measure { get; init; } = ReportMeasure.Spending;
    public ReportTimeBucket TimeBucket { get; init; } = ReportTimeBucket.None;
    public ReportGroupBy GroupBy { get; init; } = ReportGroupBy.Category;

    /// <summary>
    /// Static by default, so every caller written before ADR-0104 keeps the
    /// behaviour it had and a saved row with no mode reads as the fixed range
    /// it was written with.
    /// </summary>
    public ReportDateMode DateMode { get; init; } = ReportDateMode.Static;

    /// <summary>How many <see cref="WindowUnit"/>s the sliding window spans.
    /// Required (and >= 1) when <see cref="DateMode"/> is Sliding.</summary>
    public int? WindowCount { get; init; }

    public ReportWindowUnit WindowUnit { get; init; } = ReportWindowUnit.Month;

    /// <summary>
    /// Snap the window's start to a period boundary. False gives a rolling
    /// window — exactly N units back from this instant. True gives the
    /// calendar reading: "12 months" becomes the start of the month 11 back
    /// through now, which is the one that makes a monthly series show twelve
    /// whole columns instead of thirteen partial ones.
    /// </summary>
    public bool WindowAlignToPeriod { get; init; }

    /// <summary>Category-tree rollup: when true (and <see cref="GroupBy"/> is
    /// <see cref="ReportGroupBy.Category"/>), each parent category's amount
    /// includes all its descendants', and rows carry the full set of ancestor
    /// nodes. Ignored for the flat account/payee dimensions. The result
    /// <see cref="ReportResult.Total"/> stays the sum of the cells before rollup
    /// (for every dimension but Tag, the true sum of underlying postings) —
    /// parent rows are subtotals, not to be re-summed.</summary>
    public bool Rollup { get; init; }
    /// <summary>Keep only the top-N groups by absolute total over the range (the
    /// time series is limited to those groups). Null = all. With a cut (a value of
    /// 1 or more), every row carries <see cref="ReportRow.Drawn"/> and the result
    /// carries <see cref="ReportResult.Rest"/>, so a chart can draw the kept groups
    /// and one series for everything else without summing rows.</summary>
    public int? TopN { get; init; }

    /// <summary>
    /// The bounds this spec means at <paramref name="nowUtc"/>.
    /// </summary>
    /// <remarks>
    /// Resolution happens HERE, at query time, and not in the client before a
    /// save. Resolving at save time is the same defect as a frozen range one
    /// layer up: the row would record absolute dates and there would be no way
    /// left to tell a window the author wanted to slide from one they wanted
    /// fixed.
    /// </remarks>
    public (DateTime? FromUtc, DateTime? ToUtc) ResolveWindow(DateTime nowUtc) =>
        ResolveWindow(nowUtc, nowUtc);

    /// <summary>
    /// The bounds this spec means when the window ends at <paramref name="endUtc"/>
    /// and its current period is the one holding <paramref name="snapAtUtc"/>.
    /// </summary>
    /// <remarks>
    /// Two instants because a caller's day ends at an exclusive boundary: the
    /// window ends AT the boundary (the caller's tomorrow at midnight) and a
    /// rolling window counts back from it, while an aligned window snaps from the
    /// last instant BEFORE it. Snapping from the boundary itself would put an
    /// aligned window a period late on a period's last day, and every day for
    /// <see cref="ReportWindowUnit.Day"/>.
    /// <para>A complete window (<see cref="WindowComplete"/>) ignores the end: it stops
    /// where the current period starts, and counts its periods back from there. On a
    /// period's first day and on its last it is the same window, because both snap
    /// into the same current period.</para>
    /// </remarks>
    public (DateTime? FromUtc, DateTime? ToUtc) ResolveWindow(DateTime snapAtUtc, DateTime endUtc)
    {
        // Refused, not ignored: a stored "last complete month" on a fixed or rolling
        // range would otherwise read as a different range with nothing to say so.
        if (WindowComplete && (DateMode != ReportDateMode.Sliding || !WindowAlignToPeriod))
            throw new ReportRequestException(
                "Complete periods need a sliding date range aligned to its periods.");

        if (DateMode != ReportDateMode.Sliding) return (FromUtc, ToUtc);

        if (WindowCount is not { } count || count < 1)
            throw new ReportRequestException(
                "A sliding date range needs a WindowCount of at least 1.");

        var snapAt = DateTime.SpecifyKind(snapAtUtc, DateTimeKind.Utc);
        var end = DateTime.SpecifyKind(endUtc, DateTimeKind.Utc);
        if (WindowComplete)
        {
            var current = StartOfPeriod(snapAt);
            return (Shift(current, -count), current);
        }
        var from = WindowAlignToPeriod
            ? StartOfPeriod(Shift(StartOfPeriod(snapAt), -(count - 1)))
            : Shift(end, -count);
        return (from, end);
    }

    /// <summary>
    /// The window <see cref="Compare"/> compares the resolved window, <paramref name="fromUtc"/>
    /// to <paramref name="toUtc"/>, with; null when the spec compares nothing.
    /// </summary>
    /// <param name="fromUtc">The resolved window's start (<see cref="ResolveWindow(DateTime, DateTime)"/>).</param>
    /// <param name="toUtc">The resolved window's exclusive end; null when it is open.</param>
    /// <param name="endUtc">Where the report's day ends, as passed to
    /// <see cref="ResolveWindow(DateTime, DateTime)"/>. A range open at its end is compared
    /// as if it ended there, to date, as <see cref="ComparedWindow"/> counts it: shifted, an
    /// open end would still be open and the two windows would overlap.</param>
    /// <remarks>
    /// <para><see cref="ReportCompare.PreviousPeriod"/> is a window of the same length
    /// immediately before:</para>
    /// <list type="bullet">
    ///   <item>A rolling window, or whole periods (<see cref="WindowComplete"/>): as many
    ///   units immediately before, so Last month is the month before it.</item>
    ///   <item>A window aligned to its periods that runs to date: the same span of the
    ///   periods before, ending as far into its last period, so Quarter to date on 25
    ///   November is 1 July to 25 August. A day the shorter period lacks is its last day:
    ///   Month to date on 30 March is all of February. Comparing it with the whole of the
    ///   periods before would set a part against a whole.</item>
    ///   <item>A fixed range of whole months (a calendar month, quarter or year among them):
    ///   as many whole months immediately before, so 2025 is compared with 2024, which has
    ///   a day more. Any other fixed range: the same number of days immediately before.</item>
    /// </list>
    /// <para><see cref="ReportCompare.PreviousYear"/> is the same bounds one calendar year
    /// earlier; 29 February is 28 February.</para>
    /// <para>The end moves as the last instant it bounds, then back to an exclusive bound
    /// (<see cref="ShiftEnd"/>), so a window through 28 February 2028 is compared with one
    /// through 28 February 2027 rather than one that stops a day short.</para>
    /// <para>A range with no start (All time, or a fixed range open at its start) has no
    /// window before it, and is refused rather than compared with nothing.</para>
    /// </remarks>
    public (DateTime FromUtc, DateTime ToUtc)? PreviousWindow(DateTime? fromUtc, DateTime? toUtc, DateTime endUtc)
    {
        if (Compare is not { } compare) return null;
        if (fromUtc is not { } start) throw new ReportRequestException("Compare needs a range with a start.");

        var from = DateTime.SpecifyKind(start, DateTimeKind.Utc);
        var end = DateTime.SpecifyKind(endUtc, DateTimeKind.Utc);
        var to = toUtc is { } bound ? DateTime.SpecifyKind(bound, DateTimeKind.Utc) : ToDate(from, end);

        if (compare == ReportCompare.PreviousYear)
            return (from.AddYears(-1), ShiftEnd(to, at => at.AddYears(-1)));

        if (DateMode == ReportDateMode.Sliding)
        {
            if (WindowCount is not { } count || count < 1)
                throw new ReportRequestException(
                    "A sliding date range needs a WindowCount of at least 1.");
            return WindowAlignToPeriod && !WindowComplete
                ? (Shift(from, -count), ShiftEnd(to, at => Shift(at, -count)))
                : (Shift(from, -count), from);
        }

        if (to <= from) return (from, from);
        return WholeMonths(from, to) is { } months
            ? (from.AddMonths(-months), from)
            : (from - (to - from), from);
    }

    /// <summary>
    /// The window a comparison counts as its own: the resolved window,
    /// <paramref name="fromUtc"/> to <paramref name="toUtc"/>, with an open end closed where
    /// the report's day ends, <paramref name="endUtc"/>. A comparison sets two windows of one
    /// span side by side, and the one before (<see cref="PreviousWindow"/>) runs to date, so
    /// this one does too: counted to its open end, it would hold the scheduled rows dated
    /// after today, which the window before has no counterpart for. Without a comparison, or
    /// with both bounds, the window as resolved.
    /// </summary>
    public (DateTime? FromUtc, DateTime? ToUtc) ComparedWindow(DateTime? fromUtc, DateTime? toUtc, DateTime endUtc) =>
        Compare is null || toUtc is not null || fromUtc is not { } start
            ? (fromUtc, toUtc)
            : (fromUtc, ToDate(DateTime.SpecifyKind(start, DateTimeKind.Utc), DateTime.SpecifyKind(endUtc, DateTimeKind.Utc)));

    /// <summary>
    /// Where a range from <paramref name="from"/> that is open at its end stops when it runs to
    /// date: at <paramref name="end"/>, where the report's day ends. A range that has not
    /// started yet stops at its own start: empty, and so is the window before it.
    /// </summary>
    private static DateTime ToDate(DateTime from, DateTime end) => end > from ? end : from;

    /// <summary>
    /// The exclusive bound <paramref name="end"/>, moved by <paramref name="shift"/>: the
    /// last instant it bounds (one microsecond before it, timestamptz's resolution) is
    /// moved, and the bound is the instant after that. Moving the bound itself would put the
    /// end of a window through 30 March at 28 February, a day short of February's last.
    /// </summary>
    private static DateTime ShiftEnd(DateTime end, Func<DateTime, DateTime> shift) =>
        shift(end.AddTicks(-TimeSpan.TicksPerMicrosecond)).AddTicks(TimeSpan.TicksPerMicrosecond);

    /// <summary>How many whole months <paramref name="from"/> to <paramref name="to"/> spans
    /// when both are the start of a month; null otherwise.</summary>
    private static int? WholeMonths(DateTime from, DateTime to) =>
        from is { Day: 1, TimeOfDay.Ticks: 0 } && to is { Day: 1, TimeOfDay.Ticks: 0 }
            ? ((to.Year - from.Year) * 12) + to.Month - from.Month
            : null;

    private DateTime Shift(DateTime at, int units) => WindowUnit switch
    {
        ReportWindowUnit.Day => at.AddDays(units),
        ReportWindowUnit.Month => at.AddMonths(units),
        ReportWindowUnit.Quarter => at.AddMonths(units * 3),
        _ => at.AddYears(units),
    };

    private DateTime StartOfPeriod(DateTime at) => WindowUnit switch
    {
        ReportWindowUnit.Day => new DateTime(at.Year, at.Month, at.Day, 0, 0, 0, DateTimeKind.Utc),
        ReportWindowUnit.Month => new DateTime(at.Year, at.Month, 1, 0, 0, 0, DateTimeKind.Utc),
        ReportWindowUnit.Quarter => new DateTime(at.Year, ((at.Month - 1) / 3 * 3) + 1, 1, 0, 0, 0, DateTimeKind.Utc),
        _ => new DateTime(at.Year, 1, 1, 0, 0, 0, DateTimeKind.Utc),
    };
}

/// <summary>One aggregated cell: a (period?, group) bucket with its total.
/// <see cref="Period"/> is null when <see cref="ReportSpec.TimeBucket"/> is None;
/// otherwise an ISO-ish label (<c>2026-05-14</c>, <c>2026-05</c>, <c>2026-Q2</c>,
/// <c>2026</c>). <see cref="GroupId"/> is the category/account id, or null for the payee
/// dimension. <see cref="ParentId"/> is the category's parent (null for roots /
/// the flat dimensions).</summary>
/// <param name="Drawn">
/// Set only when the spec has a top-N cut; null, and absent from the JSON, without
/// one. True on the rows a chart draws. Drawn rows never overlap, so with
/// <see cref="ReportResult.Rest"/> they come to each period's total. Without
/// rollup every kept row is drawn. Under rollup a kept row holds its whole
/// subtree, so it is drawn only when no kept row lies below it; otherwise its
/// kept descendants and its <see cref="IsDirect"/> rows draw it.
/// </param>
/// <param name="IsDirect">
/// True on a row holding a rolled-up kept parent's own postings, added by a
/// top-N cut when a kept row lies below the parent: the parent's subtree row is
/// then not drawn, and without these rows its own postings would be drawn
/// nowhere. One per period the parent has postings in, with the parent's
/// <see cref="GroupId"/>, name and <see cref="ParentId"/>, and always drawn.
/// Absent from the JSON when false.
/// </param>
/// <param name="Amount">In <see cref="CurrencyCode"/>. A row grouped by account is a
/// per-account figure, so it stays in that account's own currency, unconverted, and never
/// needs a rate. Every other row combines accounts, so it is in the ledger's reporting
/// currency: each posting converted at its own date's rate, summed, rounded once
/// (ADR-0114 D7), and null when a posting needs a missing rate (ADR-0114 D9).</param>
/// <param name="RateUnavailable">Every missing rate <see cref="Amount"/> needed; absent
/// from the JSON when none is.</param>
/// <param name="CurrencyCode">The currency <see cref="Amount"/> is in: the account's own
/// for a row grouped by account, else the ledger's reporting currency. Set on every row a
/// summary returns.</param>
/// <param name="GroupPath">The group's full name, as a list (ADR-0104 amendment
/// 2026-11-20): for a category, each name from its top-level category down to its own
/// (<c>["Salary", "Base"]</c>); for every other dimension, the one name. Set on every
/// row a summary returns. A list rather than a joined string, so a name that contains the
/// separator cannot be split wrongly; the client chooses whether to show the leaf or the
/// whole path. <see cref="GroupName"/> stays the leaf.</param>
/// <param name="NoPayee">
/// True on the row of transactions with no payee, which a report grouped by payee names
/// "(no payee)". A payee someone typed as "(no payee)" is its own row, with the same name
/// and this false: the flag, not the name, says which is which. Absent from the JSON
/// when false.
/// </param>
/// <param name="Kind">
/// On a report grouped by <see cref="ReportGroupBy.CategoryKind"/>, the kind the row is,
/// as a name (<c>Expense</c>, <c>Income</c>, <c>Adjustment</c>): the group has no id, and
/// its name is the stored kind's spelling, which is not a label. Absent from the JSON on
/// every other grouping.
/// </param>
public sealed record ReportRow(
    string? Period, Guid? GroupId, string GroupName, Guid? ParentId, decimal? Amount,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Drawn = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool IsDirect = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null,
    string? CurrencyCode = null,
    IReadOnlyList<string>? GroupPath = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool NoPayee = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Kind = null);

/// <summary>Aggregation result: the rows, the overall total, and the totals per
/// period and per group. For every dimension but Tag the total is the sum of the
/// underlying postings; a Tag result counts a posting once per tag it carries, so
/// its total (and each period's) is the sum of the tag rows.</summary>
/// <param name="FromUtc">
/// The RESOLVED lower bound this result covers — the sliding window worked out
/// against the instant it ran, not the spec's literal field. Null when the
/// range was open-ended.
/// </param>
/// <param name="ToUtc">
/// The resolved exclusive upper bound. Null when open-ended. With a comparison a range open
/// at its end is counted to date, and this says where it stopped
/// (<see cref="ReportSpec.ComparedWindow"/>).
/// </param>
/// <remarks>
/// The bounds are here so a caller can draw the whole axis. A period with no
/// postings produces no row, so a client that took its columns from the rows
/// alone silently dropped empty months: a gap read as no column rather than as
/// zero, and adjacent columns then looked like adjacent months. Only the
/// server knows where a sliding window landed, so only the server can say how
/// many columns the answer has.
/// <para><see cref="PeriodTotals"/> and <see cref="GroupTotals"/> are taken
/// before top-N, like <see cref="Total"/>, so a chart's column heights and a
/// legend's figures never come from re-summing rows that overlap (rollup) or
/// were cut (top-N). Period totals are also taken before rollup; group totals
/// after it, so a parent's figure is its subtree's, as its rows are. One group a cut does
/// decide: a group with money only in the compared window is a group total when the cut
/// keeps it, and is the rest's when it does not (<see cref="ReportGroupTotal.PreviousOnly"/>).</para>
/// <para><see cref="Rest"/> is set only when the spec has a top-N cut, and is
/// absent from the JSON otherwise.</para>
/// </remarks>
/// <param name="Total">Null when a posting needs a missing rate; <see cref="RateUnavailable"/>
/// names every one.</param>
/// <param name="PeriodCount">
/// How many periods of the time bucket the window holds, a partial first or last one
/// counted whole: what a per-period average divides by. One for each of
/// <see cref="PeriodTotals"/>. Null with no time bucket, and for a window open at either
/// end, whose periods are not known.
/// </param>
/// <param name="AverageTotal"><see cref="Total"/> over <see cref="PeriodCount"/>, rounded once
/// at the reporting currency's places; null when either is null.</param>
/// <param name="Previous">The window the spec compares with, and its figures; null when the
/// spec compares nothing.</param>
public sealed record ReportResult(
    IReadOnlyList<ReportRow> Rows,
    decimal? Total,
    DateTime? FromUtc = null,
    DateTime? ToUtc = null,
    IReadOnlyList<ReportPeriodTotal>? PeriodTotals = null,
    IReadOnlyList<ReportGroupTotal>? GroupTotals = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ReportRest? Rest = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null,
    int? PeriodCount = null,
    decimal? AverageTotal = null,
    ReportPrevious? Previous = null);

/// <summary>
/// The window a summary is compared with (<see cref="ReportSpec.Compare"/>) and its total.
/// </summary>
/// <param name="FromUtc">The previous window's start, resolved (<see cref="ReportSpec.PreviousWindow"/>).</param>
/// <param name="ToUtc">Its exclusive end.</param>
/// <param name="Total">The previous window's total, on the same footing as
/// <see cref="ReportResult.Total"/>: the same filters, converted at each posting's day's
/// rate; null when a posting needs a missing rate, named in <see cref="RateUnavailable"/>.</param>
/// <param name="Change">The result's total less this one, rounded once at the reporting
/// currency's places; null when either is null.</param>
/// <param name="ChangePercent"><see cref="Change"/> as a percentage of this total's size, to
/// one decimal; null when this total is zero at the reporting currency's places
/// (<see cref="IsNew"/>) or null, where there is nothing to be a percentage of.</param>
/// <param name="RateUnavailable">Every missing rate <see cref="Total"/> needed; absent from the
/// JSON when none is.</param>
/// <param name="IsNew">This total is zero at the reporting currency's places, as it is shown:
/// nothing to take a percentage of, as <see cref="ReportGroupTotal.IsNew"/>. Absent from the
/// JSON when false.</param>
public sealed record ReportPrevious(
    DateTime FromUtc,
    DateTime ToUtc,
    decimal? Total,
    decimal? Change,
    decimal? ChangePercent,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool IsNew = false);

/// <summary>One period's total, labelled as <see cref="ReportRow.Period"/> is.
/// Every period the window spans when it has both bounds, zero where nothing
/// posted; empty for a result with no time bucket. Null, with
/// <see cref="RateUnavailable"/>, when a posting in it needs a missing rate
/// (ADR-0114 D9).</summary>
public sealed record ReportPeriodTotal(
    string Period, decimal? Amount,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>
/// What a top-N cut leaves undrawn: the postings no <see cref="ReportRow.Drawn"/>
/// row holds, which a chart shows as one series.
/// </summary>
/// <remarks>
/// For every period, the drawn rows plus <see cref="ByPeriod"/> equal
/// <see cref="ReportResult.PeriodTotals"/>, with rollup and without. The rest is
/// summed from the undrawn postings themselves rather than taken as the period
/// total less the drawn rows, so that equality is a check that drawn rows and
/// the rest partition the money, not arithmetic that holds whatever is drawn.
/// For Tag it is on the same footing as the totals: sums of tag cells, so a
/// posting with two tags counts under each.
/// <para>Its figures combine groups, so they are in the reporting currency, converted
/// (ADR-0114 D7), even where the rows are accounts kept in their own currencies; a
/// figure that needs a missing rate is null, named in <see cref="RateUnavailable"/>
/// (ADR-0114 D9). The partition above holds in the reporting currency: a row of an
/// account in another currency counts at its converted value.</para>
/// </remarks>
/// <param name="Count">
/// How many series the rest folds together, at the level the drawn rows are
/// drawn at: without rollup, each group the cut dropped. Under rollup, each
/// category whose whole subtree is in the rest, counted once at the highest such
/// category, so a dropped parent and its children are one series; and each
/// category that is not kept but has a kept row below it, whose own postings are
/// in the rest. Zero when nothing is left out.
/// </param>
/// <param name="Total">The rest across the window; null when it needs a missing rate.</param>
/// <param name="ByPeriod">
/// The rest per period, one entry for each of <see cref="ReportResult.PeriodTotals"/>
/// in the same order, zero where everything was drawn. Empty with no time bucket.
/// </param>
/// <param name="Only">
/// The one series the rest holds, set only when <see cref="Count"/> is 1 and absent
/// from the JSON otherwise, so a chart can name it. Under rollup the browser cannot
/// work out which group that is.
/// </param>
/// <param name="Average"><see cref="Total"/> per period, as <see cref="ReportGroupTotal.Average"/>.</param>
/// <param name="Percent"><see cref="Total"/>'s share of the result's total, as
/// <see cref="ReportGroupTotal.Percent"/>.</param>
/// <param name="Previous">
/// With a comparison, the same series' money in the previous window: what the cut on THIS
/// window leaves undrawn there, so the kept groups' figures and the rest's line up across
/// the two windows. A group with money only in the previous window ranks after every group
/// with money in this one; a cut with room keeps it (it is then a group total of its own,
/// <see cref="ReportGroupTotal.PreviousOnly"/>), and one without folds its money in here.
/// <see cref="Count"/>, <see cref="ByPeriod"/> and <see cref="Only"/> describe this window,
/// so the rest can hold previous money with a count of zero. Null without a comparison, and
/// when a figure needs a missing rate (<see cref="PreviousRateUnavailable"/>).
/// </param>
/// <param name="Change"><see cref="Total"/> less <see cref="Previous"/>, as
/// <see cref="ReportGroupTotal.Change"/>.</param>
/// <param name="ChangePercent">As <see cref="ReportGroupTotal.ChangePercent"/>.</param>
/// <param name="PreviousRateUnavailable">Every missing rate <see cref="Previous"/> needed;
/// absent from the JSON when none is.</param>
/// <param name="IsNew">As <see cref="ReportGroupTotal.IsNew"/>: the rest's previous money is
/// zero at the reporting currency's places. Absent from the JSON when false.</param>
public sealed record ReportRest(
    int Count,
    decimal? Total,
    IReadOnlyList<ReportPeriodTotal>? ByPeriod,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ReportRestGroup? Only = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null,
    decimal? Average = null,
    decimal? Percent = null,
    decimal? Previous = null,
    decimal? Change = null,
    decimal? ChangePercent = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? PreviousRateUnavailable = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool IsNew = false);

/// <summary>The group that names a rest holding one series.</summary>
/// <param name="GroupId">The group's id, as <see cref="ReportRow.GroupId"/> carries it; null where that is.</param>
/// <param name="GroupName">The group's name.</param>
/// <param name="IsDirect">
/// True when the series is the own postings of a category that is not kept but has
/// a kept row below it. False when it is a whole group, or under rollup a dropped
/// subtree, named at its highest category.
/// </param>
/// <param name="GroupPath">The group's full name, as <see cref="ReportRow.GroupPath"/> carries it.</param>
/// <param name="NoPayee">True when the series is the transactions with no payee, as on
/// <see cref="ReportRow.NoPayee"/>; absent from the JSON when false.</param>
public sealed record ReportRestGroup(
    Guid? GroupId, string GroupName, bool IsDirect, IReadOnlyList<string>? GroupPath = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool NoPayee = false);

/// <summary>One group's total across the window, whether or not top-N kept its
/// rows. <see cref="GroupId"/> is null where <see cref="ReportRow.GroupId"/> is. In
/// <see cref="CurrencyCode"/>, as the group's rows are: the account's own currency for a
/// group by account, else the reporting currency (ADR-0114 D7). Set on every group total
/// a summary returns, as is <see cref="GroupPath"/>, the group's full name as
/// <see cref="ReportRow.GroupPath"/> carries it. <see cref="NoPayee"/> marks the group of
/// transactions with no payee, as on <see cref="ReportRow.NoPayee"/>; absent from the
/// JSON when false. <see cref="Kind"/> names a category-kind group, as on
/// <see cref="ReportRow.Kind"/>.</summary>
/// <remarks>
/// Every figure beside the amount is the server's (ADR-0109 D8), so no screen divides or
/// subtracts rounded figures. Each is computed from the unrounded figures and rounded once
/// at its destination: money at its currency's places, a percentage to one decimal. None
/// adds two currencies: a group by account keeps its own currency for its average, its
/// previous figure and its change, while its share of the total, which is in the reporting
/// currency, is taken from its converted figure.
/// <para>With a comparison, a group that had money only in the previous window is here
/// with an amount of zero, marked <see cref="PreviousOnly"/>, and has no rows. Under a top-N
/// cut it ranks after every group with money in this window: it is here when the cut has
/// room for it, and otherwise its previous money is the rest's
/// (<see cref="ReportRest.Previous"/>) and it is not here, so no figure counts it twice.
/// Every other group is here whether or not the cut kept it. Groups are matched across the
/// two windows by their key (the id; for a payee, the name), never by a label.</para>
/// <para>"Nothing" is judged as the figure is shown, at its currency's places: a converted
/// figure can hold a residue under one minor unit (a purchase and its refund converted at
/// two days' rates), which is shown as zero and is nothing to take a percentage of.</para>
/// </remarks>
/// <param name="Average"><see cref="Amount"/> over <see cref="ReportResult.PeriodCount"/>, in
/// <see cref="CurrencyCode"/>; null when the count is null or the amount is.</param>
/// <param name="Percent">The group's share of <see cref="ReportResult.Total"/>, %, to one
/// decimal, from converted figures (a group by account in another currency included). Null
/// under <see cref="ReportMeasure.Net"/>, whose total can be near zero or negative; when the
/// total is zero at the reporting currency's places, or null; and when the group's
/// converted figure needs a missing rate.
/// Under rollup a parent's share is its subtree's. It can exceed 100 where refunds make
/// the total smaller than one group's figure.</param>
/// <param name="Previous">With a comparison, the group's figure in the previous window, in
/// <see cref="CurrencyCode"/> and on the same footing as <see cref="Amount"/> (under rollup,
/// its subtree's); zero when it had nothing there. Null without a comparison, and when it
/// needs a missing rate (named on <see cref="PreviousRateUnavailable"/>).</param>
/// <param name="Change"><see cref="Amount"/> less <see cref="Previous"/>, in
/// <see cref="CurrencyCode"/>; null when either is null.</param>
/// <param name="ChangePercent"><see cref="Change"/> as a percentage of
/// <see cref="Previous"/>'s size, to one decimal; null when the previous figure is zero
/// (<see cref="IsNew"/>) or null.</param>
/// <param name="IsNew">With a comparison, the group's previous figure is zero at
/// <see cref="CurrencyCode"/>'s places: nothing to take a percentage of. Absent from the JSON
/// when false.</param>
/// <param name="PreviousRateUnavailable">Every missing rate <see cref="Previous"/> needed, from
/// the previous window's postings, as <see cref="RateUnavailable"/> names this window's.
/// Absent from the JSON when none is.</param>
/// <param name="PreviousOnly">With a comparison, the group had money only in the previous
/// window: no posting in this one, so no rows, and an amount of zero. Absent from the JSON
/// when false.</param>
public sealed record ReportGroupTotal(
    Guid? GroupId, string GroupName, decimal? Amount,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null,
    string? CurrencyCode = null,
    IReadOnlyList<string>? GroupPath = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool NoPayee = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Kind = null,
    decimal? Average = null,
    decimal? Percent = null,
    decimal? Previous = null,
    decimal? Change = null,
    decimal? ChangePercent = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool IsNew = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? PreviousRateUnavailable = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool PreviousOnly = false);

/// <summary>
/// A summary report as the app receives it: the result, and the ledger's reporting
/// currency, which every figure that combines accounts is in (ADR-0114 D7).
/// </summary>
/// <remarks>
/// The endpoint and the MCP tool both build this through
/// <see cref="Coffer.Api.Db.Repositories.ReportingRepository.SummaryAsync"/>. The total,
/// period totals and rest are converted, and so are the rows and group totals of every
/// dimension but Account: a row or group total by account is a per-account figure, so it
/// stays in the account's own currency, named on it. A converted figure that needs a
/// missing rate is null and names it (ADR-0114 D9), on the row or total that carries it.
/// <para><see cref="PeriodCount"/>, <see cref="AverageTotal"/> and <see cref="Previous"/>
/// are always on the wire, null where they do not apply, so a reader never mistakes a
/// missing field for a figure.</para>
/// </remarks>
public sealed record ReportSummaryDto(
    IReadOnlyList<ReportRow> Rows,
    decimal? Total,
    DateTime? FromUtc,
    DateTime? ToUtc,
    IReadOnlyList<ReportPeriodTotal> PeriodTotals,
    IReadOnlyList<ReportGroupTotal> GroupTotals,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ReportRest? Rest,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null,
    int? PeriodCount = null,
    decimal? AverageTotal = null,
    ReportPrevious? Previous = null)
{
    public static ReportSummaryDto From(ReportResult result, string currencyCode)
    {
        ArgumentNullException.ThrowIfNull(result);
        return new ReportSummaryDto(
            result.Rows, result.Total, result.FromUtc, result.ToUtc,
            result.PeriodTotals ?? [], result.GroupTotals ?? [], result.Rest, currencyCode,
            result.RateUnavailable, result.PeriodCount, result.AverageTotal, result.Previous);
    }
}

/// <summary>
/// A report request the reporting code refuses as asked: a daily bucket where only
/// monthly ones exist, a sliding window with no length, more points than a series carries.
/// Its message is written for the caller and is safe to return (FU-095).
/// </summary>
/// <remarks>
/// Its own type, so the endpoints catch exactly these. Catching ArgumentException and
/// InvalidOperationException, which the framework and EF also throw with messages that
/// name internals, would send any of those to the browser as a 400. Derives from
/// ArgumentException so a caller that already treats these as bad arguments still does.
/// </remarks>
public sealed class ReportRequestException(string message) : ArgumentException(message);
