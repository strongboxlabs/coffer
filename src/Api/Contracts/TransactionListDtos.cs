namespace Coffer.Api.Contracts;

/// <summary>How <see cref="TransactionQuery"/> orders results.</summary>
public enum TransactionSort
{
    /// <summary>By posted date (then header seq) — the register order.</summary>
    Date,
    /// <summary>By signed amount.</summary>
    Amount,
    /// <summary>By absolute amount (largest movements regardless of sign).</summary>
    AbsAmount,
}

/// <summary>
/// Cash-flow direction filter, by sign: above zero is an inflow, below it an outflow,
/// zero neither. A transaction line (<see cref="TransactionQuery"/>) is judged by its own
/// amount; a register entry (<c>GET /transactions/entries</c>) by the amount its row
/// shows on its account.
/// </summary>
public enum TransactionDirection { All, Inflow, Outflow }

/// <summary>
/// Filter/sort/page parameters for the transaction line-drill (ADR-0063 §D5 v2).
/// Reads the override-aware <c>resolved_transactions</c> view. No date window is
/// required. Filters compose:
/// <list type="bullet">
///   <item><see cref="AccountId"/> — lines on that account's register (any type;
///   a category id works too), shown as that register shows them. When omitted,
///   only real-account legs are returned (category legs excluded), on the accounts a
///   person reads, as the Transactions report lists them: not a brokerage's Holdings
///   account, which the sidebar does not list, unless <see cref="AccountIds"/> names
///   it. Every investment event has a leg on its brokerage beside each one on that
///   account, so every event is still listed. A transaction
///   against categories appears once per line, from the money side (a split with
///   several category lines appears once for each); a transfer between two real
///   accounts appears once per account, both lines shown as the outflow leg's
///   register shows the transfer (for a zero amount, the originating side's
///   leg).</item>
///   <item><see cref="CategoryId"/> — lines whose counterparty is that category
///   ("what I spent on X"); composes with <see cref="AccountId"/>. Without an
///   account, each line is shown as that category's register shows it.</item>
///   <item><see cref="Text"/> substring: what the register's
///   search matches (payee, the memo the line shows and the transaction memo on a split's
///   own lines, check number, the name of the account or category on the line's other
///   side, and the tags in play), as written, case-insensitive.</item>
///   <item><see cref="MinAmount"/>/<see cref="MaxAmount"/> bound the <b>absolute</b>
///   amount; <see cref="Direction"/> filters by sign.</item>
///   <item>The report filters (<see cref="AccountIds"/>, <see cref="CategorySubtrees"/>,
///   <see cref="Payees"/>, <see cref="TagIds"/>, <see cref="Cleared"/>,
///   <see cref="Kinds"/>, <see cref="DateBasis"/>), read from the line as the Transactions
///   report reads its lines. Within one, any value matches; across them, all must hold.
///   <see cref="Payee"/> and <see cref="TagId"/>, the legacy one-value forms, are added to
///   <see cref="Payees"/> and <see cref="TagIds"/>, not filters of their own.</item>
/// </list>
/// </summary>
public sealed class TransactionQuery
{
    public required Guid LedgerId { get; init; }
    public Guid? AccountId { get; init; }

    /// <summary>Restrict to lines on any of these accounts, each line's own account. Null or
    /// empty = any; with <see cref="AccountId"/> both must hold. A brokerage's Holdings
    /// account given here, or as <see cref="AccountId"/>, is listed as its register; when the
    /// query gives no account, it is not.</summary>
    public IReadOnlyCollection<Guid>? AccountIds { get; init; }

    public Guid? CategoryId { get; init; }

    /// <summary>
    /// Restrict to lines facing one of these categories or a category beneath one of them:
    /// the listing expands each into its subtree, from one read of the ledger's categories,
    /// as a report's category filter does. Null or empty = any. Like
    /// <see cref="CategoryId"/>, with no account in scope each line is shown as the
    /// category's register shows it.
    /// </summary>
    public IReadOnlyCollection<Guid>? CategorySubtrees { get; init; }
    /// <summary>Restrict to lines this tag is in play for (ADR-0077): what the line's register shows, and on a split's own lines the transaction's tags. Null = any.</summary>
    public Guid? TagId { get; init; }

    /// <summary>Restrict to lines any of these tags is in play for, as <see cref="TagId"/>
    /// reads one (the two lists are one). Null or empty = any. With <see cref="Untagged"/>,
    /// a line with no tag in play matches as well.</summary>
    public IReadOnlyCollection<Guid>? TagIds { get; init; }

    /// <summary>Also match a line with no tag in play: alone, only those; with tags, those
    /// as well.</summary>
    public bool Untagged { get; init; }
    /// <summary>
    /// Present every line from its own leg, as its own account's register does, with no
    /// account chosen. By default a line between two real accounts is read from the posting's
    /// outflow leg, so both lines of a transfer show that side's notes. A list that is meant to
    /// agree with every register it links to (a tag's lines, ADR-0111 D6) sets this, so a tag
    /// held on one side of a transfer only is found on that side's line.
    /// </summary>
    public bool PresentFromOwnLeg { get; init; }
    public string? Payee { get; init; }

    /// <summary>Restrict to transactions whose payee is exactly one of these, case-sensitive,
    /// as <see cref="Payee"/> matches one (the two are one list). Null or empty = any. With
    /// <see cref="NoPayee"/>, a transaction with no payee matches as well.</summary>
    public IReadOnlyCollection<string>? Payees { get; init; }

    /// <summary>Also match a transaction with no payee: alone, only those; with payees,
    /// those as well.</summary>
    public bool NoPayee { get; init; }

    public string? Text { get; init; }
    public decimal? MinAmount { get; init; }
    public decimal? MaxAmount { get; init; }
    public TransactionDirection Direction { get; init; } = TransactionDirection.All;

    /// <summary>
    /// Keep a line by the reconciliation status of the real account's leg: the line's own
    /// on a real account; on a category's line, the real account's on its other side. A
    /// posting between two categories has none and matches neither value. Reconciling and
    /// pending count as not cleared. Null = any.
    /// </summary>
    public ReportCleared? Cleared { get; init; }

    /// <summary>
    /// Keep the lines of these kinds: <see cref="ReportLineKind.Expense"/> or
    /// <see cref="ReportLineKind.Income"/>, a line on, or paid to or from, a category of
    /// that kind; <see cref="ReportLineKind.Transfer"/>, a real account's line whose other
    /// side is not a category. Null or empty keeps every line, those of an adjustment
    /// category among them.
    /// </summary>
    public IReadOnlyCollection<ReportLineKind>? Kinds { get; init; }

    /// <summary>The date <see cref="FromUtc"/>, <see cref="ToUtc"/> and the date sort read:
    /// the posted date, or the implied tax date (ADR-0116).</summary>
    public ReportDateBasis DateBasis { get; init; } = ReportDateBasis.Posted;

    public DateTime? FromUtc { get; init; }
    public DateTime? ToUtc { get; init; }
    /// <summary>The order: <see cref="TransactionSort.Date"/> reads the date
    /// <see cref="DateBasis"/> names.</summary>
    public TransactionSort Sort { get; init; } = TransactionSort.Date;
    public bool Descending { get; init; } = true;
    public int Limit { get; init; } = 200;
    public int Offset { get; init; }
}

/// <summary>One transaction line (a leg) from the override-aware view.</summary>
/// <param name="AccountName">The leg's own account.</param>
/// <param name="CounterpartyAccountId">The account on the posting's other side. Null, with
/// <paramref name="CounterpartyAccountName"/>, on a brokerage's line against its own
/// Holdings account, which the brokerage's register does not name either.</param>
/// <param name="CounterpartyAccountName">The other side of the posting (the
/// category for a cash leg, the account for a category leg). Full path.</param>
/// <param name="Memo">The memo the register of the leg in scope shows (see <see cref="ITransactionLineNotes"/>).
/// The budget's lines are a report drill's lines (<c>BudgetEndpoints.AsBudgetLine</c>) and
/// carry the memo the drill presents: the paying account's register's, or for a posting
/// between two categories that of the category leg the row counts.</param>
/// <param name="Status">The clearing status of the real account's leg (<c>cleared</c>,
/// <c>uncleared</c>, <c>reconciling</c>): the line's own on a real account's line; on a
/// category's line, whose leg is never reconciled, that of the account on the posting's
/// other side, which paid it. Null for a posting between two categories, which no real
/// account paid.</param>
/// <param name="TransactionMemo">The transaction's memo, on split-side lines only.</param>
/// <param name="Tags">The tags in play for the line, each once.</param>
/// <param name="LegId">The line's own leg, on <paramref name="AccountId"/>: unique per
/// line, where <paramref name="HeaderId"/> with <paramref name="AccountId"/> is not (a
/// split's lines share both), so it is what names a line.</param>
/// <param name="CurrencyCode">The ISO 4217 currency <paramref name="Amount"/> is in: that
/// of <paramref name="AccountId"/>, the line's own account, unless that is a category. A
/// category holds no money of its own, so a category's line (listed when a category is the
/// account in scope) is in the currency of <paramref name="CounterpartyAccountId"/>, the
/// account on the posting's other side; only a line between two categories takes the
/// category's own code. Nothing converts it: lines in different currencies sit in one
/// listing and do not sum.</param>
/// <param name="TransactedAt">The tax date entered on the transaction, null when none was
/// (ADR-0116).</param>
/// <param name="TaxDate">The tax date used: the entered one, else the posted day (UTC).</param>
public sealed record TransactionLine(
    Guid HeaderId,
    DateTime PostedAt,
    string? Payee,
    Guid AccountId,
    string AccountName,
    Guid? CounterpartyAccountId,
    string? CounterpartyAccountName,
    decimal Amount,
    string? Memo,
    string? Status,
    string? TransactionMemo,
    IReadOnlyList<string> Tags,
    Guid LegId,
    string CurrencyCode,
    DateOnly? TransactedAt,
    DateOnly TaxDate) : ITransactionLineNotes;

/// <summary>A page of transaction lines + paging cursor (offset-based;
/// <paramref name="HasMore"/> reflects a peek one past <c>Limit</c>).</summary>
public sealed record TransactionLinesResult(
    IReadOnlyList<TransactionLine> Lines,
    int Limit,
    int Offset,
    bool HasMore);
