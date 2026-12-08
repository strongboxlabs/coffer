using System.Text.Json.Serialization;

namespace Coffer.Api.Contracts;

/// <summary>
/// A kind of line the Transactions report can be narrowed to (its Kinds filter): what the
/// line's money went to or came from.
/// </summary>
public enum ReportLineKind
{
    /// <summary>A line whose other side is an expense category.</summary>
    Expense,

    /// <summary>A line whose other side is an income category.</summary>
    Income,

    /// <summary>A line whose other side is another of the ledger's accounts.</summary>
    Transfer,
}

/// <summary>A category kind as a report names it: a <see cref="ReportGroupBy.CategoryKind"/>
/// group, and the kind of a drilled line.</summary>
public enum ReportCategoryKind { Expense, Income, Adjustment }

/// <summary>What the Transactions report's lines are ordered by.</summary>
public enum ReportLinesSort
{
    /// <summary>The date the report counts each line on: posted, or the implied tax date
    /// on the tax-date basis.</summary>
    Date,

    /// <summary>The amount as the line shows it, in its own currency, signed.</summary>
    Amount,

    /// <summary>The payee, exactly as written; a line with no payee sorts after every
    /// payee going up and before them going down.</summary>
    Payee,
}

/// <summary>Which of a drill's figure's group selectors names it (<see cref="ReportDrill"/>).</summary>
public enum ReportDrillBy
{
    /// <summary>The Total row: every posting the report counts.</summary>
    Total,

    /// <summary>A group by its id (<see cref="ReportDrill.GroupId"/>): a category (its subtree
    /// under rollup), an account or a tag.</summary>
    Group,

    /// <summary>A payee by its exact name (<see cref="ReportDrill.Payee"/>).</summary>
    Payee,

    /// <summary>The group of transactions with no payee.</summary>
    NoPayee,

    /// <summary>The group of postings with no tag in play.</summary>
    Untagged,

    /// <summary>A category kind (<see cref="ReportDrill.Kind"/>).</summary>
    Kind,

    /// <summary>Other: everything a top-N cut did not draw.</summary>
    Rest,
}

/// <summary>
/// One figure of a summary, as a drill-down into it names it: the group, the period and the
/// window. The summary is the spec beside it, as the figure was drawn.
/// </summary>
public sealed class ReportDrill
{
    /// <summary>Which selector names the group; <see cref="ReportDrillBy.Total"/> is no group.</summary>
    public ReportDrillBy By { get; init; } = ReportDrillBy.Total;

    /// <summary>With <see cref="ReportDrillBy.Group"/>: the group's id.</summary>
    public Guid? GroupId { get; init; }

    /// <summary>With <see cref="ReportDrillBy.Payee"/>: the payee, exactly.</summary>
    public string? Payee { get; init; }

    /// <summary>With <see cref="ReportDrillBy.Kind"/>: the category kind.</summary>
    public ReportCategoryKind? Kind { get; init; }

    /// <summary>The period, labelled as <see cref="ReportRow.Period"/> is; null for the
    /// whole range (a Total cell).</summary>
    public string? Period { get; init; }

    /// <summary>The figure is the compared window's (a Previous figure), not this window's.</summary>
    public bool Previous { get; init; }
}

/// <summary>
/// What <c>GET /reports/lines</c> lists: the postings behind one figure of a summary (a
/// drill-down), or the Transactions report's lines.
/// </summary>
public sealed class ReportLinesQuery
{
    /// <summary>The most lines one page of <c>GET /reports/lines</c> or an MCP tool holds, and
    /// the default page. The budget's list behind a row keeps its own ceiling.</summary>
    public const int MaxLimit = 100;

    /// <summary>The report's question: for a drill, the spec the figure was drawn with; for
    /// the Transactions report, its range, date basis and filters (its measure, grouping,
    /// period, roll-up, cut and comparison are inert).</summary>
    public required ReportSpec Spec { get; init; }

    /// <summary>The figure a drill-down lists; null for the Transactions report.</summary>
    public ReportDrill? Drill { get; init; }

    /// <summary>The Transactions report's kinds; null or empty lists every line, those of an
    /// adjustment category among them. Inert on a drill.</summary>
    public IReadOnlyList<ReportLineKind>? Kinds { get; init; }

    public ReportLinesSort SortBy { get; init; } = ReportLinesSort.Date;
    public bool Descending { get; init; } = true;
    public int Offset { get; init; }
    public int Limit { get; init; } = MaxLimit;
}

/// <summary>
/// One line of a drill-down or of the Transactions report: a posting from the side of the
/// real account the money moved in, its memo and tags as that account's register shows
/// them (the stored presentation, <see cref="ITransactionLineNotes"/>).
/// </summary>
/// <param name="HeaderId">The transaction.</param>
/// <param name="LegId">The line's leg on <paramref name="AccountId"/>: unique per line.</param>
/// <param name="PostedAt">The posted instant.</param>
/// <param name="TransactedAt">The tax date entered, null when none was (ADR-0116).</param>
/// <param name="TaxDate">The tax date used: the entered one, else the posted day (UTC).</param>
/// <param name="AccountId">The real account the money moved in; for a posting between two
/// categories, the other category.</param>
/// <param name="AccountName">Its name.</param>
/// <param name="CounterpartyAccountId">A drill's line: the category the posting counted on.
/// The Transactions report's: the account on the line's other side, or null where that is
/// the brokerage's own Holdings account, which its register does not name either.</param>
/// <param name="CounterpartyAccountName">Its whole path, as the register names it.</param>
/// <param name="Status">The status of the real account's leg (<c>cleared</c>,
/// <c>uncleared</c>, <c>reconciling</c>); null for a posting between two categories.</param>
/// <param name="IsSplit">The transaction has more than one posting.</param>
/// <param name="Kind"><c>Expense</c>, <c>Income</c> or <c>Adjustment</c>, the category's kind;
/// <c>Transfer</c> for a Transactions report line between two of the ledger's accounts.</param>
/// <param name="Amount">In <paramref name="CurrencyCode"/>. A drill's line is in the report's
/// sign, as its figure counts it (under Spending an expense is positive; under Income and
/// Net income is). The Transactions report's is the register's: money in is positive.</param>
/// <param name="CurrencyCode">The currency of <paramref name="Amount"/>: the real account's.</param>
/// <param name="ConvertedAmount"><paramref name="Amount"/> in the reporting currency, at the
/// rate of the day the report dates the line on (ADR-0114 D7), rounded on its own at the four
/// places a converted figure keeps (ADR-0114 D15); null when that rate is missing. A figure
/// converts each day's sum once, so its lines' converted amounts can differ from it by up to
/// half a unit in the fourth place per line that converts.</param>
/// <param name="CountedTag">On a report grouped by tag, a line of the Total (any period's, or
/// the compared window's) or of Other: the tag the figure counts the line's money under. Such
/// a figure counts a posting once for each tag it carries, so it lists the posting once for
/// each, and its lines make up the figure. Null on every other line, and on a line of the
/// untagged group.</param>
public sealed record ReportLine(
    Guid HeaderId,
    Guid LegId,
    DateTime PostedAt,
    DateOnly? TransactedAt,
    DateOnly TaxDate,
    Guid AccountId,
    string AccountName,
    Guid? CounterpartyAccountId,
    string? CounterpartyAccountName,
    string? Payee,
    string? Memo,
    string? TransactionMemo,
    IReadOnlyList<string> Tags,
    string? Status,
    bool IsPending,
    bool IsSplit,
    string Kind,
    decimal Amount,
    string CurrencyCode,
    decimal? ConvertedAmount,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ReportCountedTag? CountedTag = null)
    : ITransactionLineNotes;

/// <summary>The tag a line of a Tag report's Total or Other is counted under
/// (<see cref="ReportLine.CountedTag"/>).</summary>
public sealed record ReportCountedTag(Guid Id, string Name);

/// <summary>A page of lines, with what the whole list comes to.</summary>
/// <param name="Count">Every matching line, not only this page's.</param>
/// <param name="Total">A drill's: the figure drilled into, from the same code that computed
/// it, in <paramref name="CurrencyCode"/>; null when it needs a missing rate. Null on the
/// Transactions report.</param>
/// <param name="CurrencyCode">The currency of <paramref name="Total"/> (an account's own for a
/// group by account), or of the Transactions report's totals: the reporting currency.</param>
/// <param name="MoneyIn">The Transactions report's money in: every line above zero, converted;
/// null when one needs a missing rate. Null on a drill.</param>
/// <param name="MoneyOut">Its money out, as a negative figure, on the same terms.</param>
/// <param name="Net"><paramref name="MoneyIn"/> plus <paramref name="MoneyOut"/>.</param>
/// <param name="RateUnavailable">Every missing rate a line's conversion needs, across every
/// page: why a converted figure is null. Absent when none is.</param>
/// <param name="FromUtc">The window the lines cover: the report's, or the compared one, cut to
/// the drilled period.</param>
/// <param name="ToUtc">Its exclusive end.</param>
public sealed record ReportLinesResult(
    IReadOnlyList<ReportLine> Lines,
    int Count,
    decimal? Total,
    string CurrencyCode,
    decimal? MoneyIn,
    decimal? MoneyOut,
    decimal? Net,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable,
    DateTime? FromUtc,
    DateTime? ToUtc,
    int Offset,
    int Limit,
    bool HasMore);
