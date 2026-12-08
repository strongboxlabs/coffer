using System.ComponentModel;

using ModelContextProtocol.Server;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Endpoints;

namespace Coffer.Api.Mcp;

/// <summary>
/// MCP tools over the shared reporting layer (ADR-0063 §D5). Read-only: each
/// tool maps a model request onto a <see cref="ReportSpec"/> and returns the
/// deterministic aggregation — the financial math runs here, never in the LLM
/// (ADR-0063 §D4). RLS scopes every read to the bearer's user; an out-of-grant
/// <c>ledgerId</c> simply yields empty rows.
/// </summary>
/// <remarks>
/// <para>The summary takes every setting the app's Income and Expenses report takes, so a
/// report the app shows can be asked for here. The parameters are the tool's own, not the
/// stored spec's keys: <c>timeBucket</c>, <c>fromUtc</c> and <c>toUtc</c> are the spec's
/// <c>bucket</c>, <c>from</c> and <c>to</c>, and the legacy <c>tagId</c> is added to
/// <c>tagIds</c> as the spec reader adds it. A range is fixed unless <c>dateMode</c> says
/// 'sliding', which is how the tool has always read a range, while a stored spec without a
/// <c>dateMode</c> reads as sliding. So a saved report is not passed here setting by
/// setting: <c>run_saved_report</c> runs it as the app reads it.</para>
/// <para>No local date reaches MCP: a sliding window ends where the register's Scheduled
/// begins on the server's UTC date, the register's own fallback (ADR-0104 D5).</para>
/// </remarks>
[McpServerToolType]
public static class ReportingTools
{
    [McpServerTool(Name = "transaction_summary"), Description(
        "Summarize categorized transactions for a ledger: income, expense (spending), " +
        "or net, optionally bucketed by period ('day', 'month', 'quarter' or 'year', for every " +
        "groupBy) and grouped by 'category', 'account', 'payee', 'tag' or 'categoryKind', with " +
        "an optional top-N cut. 'Spending' = expense-category postings only (transfers " +
        "excluded). groupBy='account' attributes each " +
        "categorized posting to the real account that paid it; groupBy='payee' groups " +
        "by payee text, with transactions that have none in one row named '(no payee)' that " +
        "carries noPayee=true (a payee typed as '(no payee)' is its own row, without it); " +
        "groupBy='tag' has a row per tag in play and one named '(untagged)' (groupId null) for " +
        "postings with none, and a posting counts under every tag it carries, so the total is " +
        "the sum of the tag rows and can be more than the same spending grouped any other way; " +
        "groupBy='categoryKind' has a row per kind, each " +
        "carrying kind ('Expense', 'Income' or 'Adjustment'). rollup=true (category only) makes each parent category's total " +
        "include its subcategories, returning the whole tree (rows carry parentId; the " +
        "overall total stays the true sum of postings — don't re-sum parent rows). " +
        "Each row carries groupId (the category/account/tag id; null for payee and kind), " +
        "parentId, and groupPath: a category's names from its top-level category down " +
        "to its own (groupName is only the last of them, which can be ambiguous — name a " +
        "category to the user by its path), or the one name for any other groupBy; " +
        "group totals and rest.only carry groupPath too. With topN, every row also carries drawn, and the result carries " +
        "rest {count, total, byPeriod}: the drawn rows never overlap, and for each " +
        "period they plus rest.byPeriod equal periodTotals, so read 'everything else' " +
        "from rest rather than summing rows. Without rollup every kept row is drawn; " +
        "with rollup a kept row is drawn only when no kept row lies below it, and a " +
        "kept parent with a kept row below it gets extra rows with isDirect=true (its " +
        "own groupId) holding its own postings, one per period. rest.count is how many " +
        "groups the rest folds together (with rollup, a dropped parent and its " +
        "children count once); when it is 1, rest.only {groupId, groupName, isDirect} " +
        "names that group (isDirect: the own postings of a category with a kept row " +
        "below it; otherwise a whole group, or a dropped subtree named at its highest " +
        "category). Each row and group total carries currencyCode, the currency its " +
        "amount is in. With groupBy='account' a row and its group total are that " +
        "account's own figure, in the account's own currency, unconverted, so rows of " +
        "accounts in different currencies do not sum. Every other figure combines " +
        "accounts and is in the ledger's reporting currency (the result's currencyCode): " +
        "the total, periodTotals and rest always, and the rows and group totals of every " +
        "other groupBy. A posting paid from an account in another currency converts at " +
        "the exchange rate for its own date (today's or a later posting at the latest " +
        "rate), then is summed and rounded once. With groupBy='account', drawn rows plus " +
        "rest.byPeriod equal periodTotals only after each row is converted, so read the " +
        "combined figures from the totals. A converted figure that needs a missing " +
        "exchange rate is null and carries rateUnavailable naming the currency pair and " +
        "day; it is never a partial sum. Amounts are positive magnitudes. " +
        "RANGE: fixed by default (dateMode 'static': fromUtc inclusive, toUtc exclusive, either " +
        "open), or dateMode 'sliding', measured back from the end of today (UTC) as the " +
        "register counts it: windowCount windowUnits, aligned to whole periods (the current one " +
        "to date) unless windowAlign=false, and with windowComplete=true the whole periods " +
        "before the current one (last month: windowCount 1, windowUnit 'month', " +
        "windowComplete true). The result's fromUtc and toUtc are the resolved window (toUtc " +
        "exclusive): quote those, never your own arithmetic. dateBasis 'tax' dates each posting " +
        "on its tax date (the one entered on the transaction, else its posted date) for the " +
        "range, the periods and the exchange-rate day. " +
        "FILTERS, as the app's report has them: within one, any value matches; across them, " +
        "all must hold. " +
        "FIGURES the server computes, never to be recomputed: periodCount (the periods in the " +
        "range, a partial first or last one counted whole; null without a bucket or with an " +
        "open end), averageTotal and each group total's average (per period), and each group " +
        "total's percent (its share of the total, 1 decimal; null under 'net'). With compare, " +
        "the result carries previous {fromUtc, toUtc, total, change, changePercent} for the " +
        "compared window, and each group total carries previous, change, changePercent (null " +
        "when previous is 0 at the currency's places) and isNew (nothing in the previous " +
        "window); a range open at its end is then counted to date, as the window before it " +
        "is. A group with money only in the previous window is a group total with amount 0 " +
        "and previousOnly; with topN it is kept when the cut has room after every group with " +
        "money now, and otherwise its money is in rest.previous. " +
        "Use list_ledgers first to resolve ledgerId.")]
    public static async Task<ReportSummaryDto> TransactionSummary(
        ReportingRepository repository,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        [Description("Measure: 'spending' (expense), 'income', or 'net'. Default 'spending'.")]
        string measure = "spending",
        [Description("Time bucket: 'none', 'day', 'month', 'quarter', or 'year'. Default 'month'.")]
        string timeBucket = "month",
        [Description("Group by: 'category' (default), 'account', 'payee', 'tag', or 'categoryKind'.")]
        string groupBy = "category",
        [Description("Roll subcategory totals up into their parent (category grouping only). Default false.")]
        bool rollup = false,
        [Description("Inclusive start (UTC ISO-8601, e.g. 2026-01-01), with dateMode 'static'. Omit for no lower bound.")]
        DateTime? fromUtc = null,
        [Description("Exclusive end (UTC ISO-8601), with dateMode 'static'. Omit for no upper bound.")]
        DateTime? toUtc = null,
        [Description("Legacy: one tag, the same as tagIds with one id. Prefer tagIds.")]
        Guid? tagId = null,
        [Description("Keep only the N largest groups by absolute amount. Omit for all.")]
        int? topN = null,
        [Description("Date range: 'static' (default; fromUtc/toUtc) or 'sliding' (windowCount, " +
                     "windowUnit, windowAlign, windowComplete, measured back from the end of today, UTC).")]
        string dateMode = "static",
        [Description("Sliding only: how many windowUnits the window spans. Default 12.")]
        int? windowCount = null,
        [Description("Sliding only: 'day', 'month', 'quarter', or 'year'. Default 'month'.")]
        string? windowUnit = null,
        [Description("Sliding only: true (default) snaps the start to a period boundary, so the " +
                     "window is whole periods, the current one to date; false is exactly windowCount " +
                     "units back, to the day.")]
        bool? windowAlign = null,
        [Description("Sliding and aligned only: end where the current period starts, so the window " +
                     "is that many whole periods before it (last month, last quarter, last year). " +
                     "Default false.")]
        bool windowComplete = false,
        [Description("The date each posting is counted on: 'posted' (default) or 'tax' (the tax date " +
                     "entered on the transaction, else its posted date).")]
        string dateBasis = "posted",
        [Description("Compare with 'previousPeriod' (a window of the same length just before; for a " +
                     "to-date window, the same span of the period before) or 'previousYear' (the same " +
                     "dates a year earlier). Needs a range with a start. Omit for no comparison.")]
        string? compare = null,
        [Description("Restrict to postings paid from any of these real accounts (GUIDs from " +
                     "list_accounts; closed accounts too). Omit for any.")]
        Guid[]? accountIds = null,
        [Description("Restrict to postings on any of these categories or a subcategory of one " +
                     "(GUIDs from list_accounts with categories). Omit for any.")]
        Guid[]? categoryIds = null,
        [Description("Restrict to transactions whose payee is exactly one of these (case-sensitive). " +
                     "Omit for any.")]
        string[]? payees = null,
        [Description("Also match transactions with no payee (alone: only those). Default false.")]
        bool noPayee = false,
        [Description("Restrict to postings any of these tags counts for (GUIDs from list_tags): the " +
                     "tags the paying account's register shows for the posting; on a split entered " +
                     "from that account, the transaction's tags count for every line. A posting " +
                     "between two categories counts the tags of the category it is grouped under. " +
                     "Omit for any.")]
        Guid[]? tagIds = null,
        [Description("Also match postings with no tag in play (alone: only those). Default false.")]
        bool untagged = false,
        [Description("Keep postings whose amount is at least this large, whatever its sign, in the " +
                     "posting's own currency. Omit for no lower bound.")]
        decimal? minAmount = null,
        [Description("Keep postings whose amount is at most this large, whatever its sign, in the " +
                     "posting's own currency. Omit for no upper bound.")]
        decimal? maxAmount = null,
        [Description("Case-insensitive text, matched as written (no wildcards), over what the " +
                     "register's search matches from the paying account's side: payee, memo, check " +
                     "number, category name and tag names. Omit for any.")]
        string? text = null,
        [Description("The paying account's status: 'cleared', or 'notCleared' (uncleared, " +
                     "reconciling or pending). A posting between two categories has none and " +
                     "matches neither. Omit for any.")]
        string? cleared = null,
        CancellationToken cancellationToken = default)
    {
        var mode = McpArgs.ParseEnum<ReportDateMode>(dateMode, "dateMode");
        var sliding = mode == ReportDateMode.Sliding;
        // Refused rather than ignored: a window setting on a fixed range, or a date on a
        // sliding one, would be a different report from the one asked for, with nothing to
        // say so.
        if (!sliding && (windowCount is not null || windowUnit is not null || windowAlign is not null))
            throw new McpRefusalException(
                "windowCount, windowUnit and windowAlign apply only to dateMode 'sliding'.");
        if (sliding && (fromUtc is not null || toUtc is not null))
            throw new McpRefusalException(
                "fromUtc and toUtc apply only to dateMode 'static'; a sliding window is measured back from today.");

        var spec = new ReportSpec
        {
            LedgerId = ledgerId,
            Measure = McpArgs.ParseEnum<ReportMeasure>(measure, "measure"),
            TimeBucket = McpArgs.ParseEnum<ReportTimeBucket>(timeBucket, "timeBucket"),
            GroupBy = McpArgs.ParseEnum<ReportGroupBy>(groupBy, "groupBy"),
            Rollup = rollup,
            FromUtc = NormalizeUtc(fromUtc),
            ToUtc = NormalizeUtc(toUtc),
            TopN = topN,
            // The sliding window's absent settings take the app's defaults.
            DateMode = mode,
            WindowCount = sliding ? windowCount ?? ReportsEndpoints.DefaultWindowCount : null,
            WindowUnit = windowUnit is null
                ? ReportWindowUnit.Month
                : McpArgs.ParseEnum<ReportWindowUnit>(windowUnit, "windowUnit"),
            WindowAlignToPeriod = sliding && (windowAlign ?? true),
            WindowComplete = windowComplete,
            DateBasis = McpArgs.ParseEnum<ReportDateBasis>(dateBasis, "dateBasis"),
            Compare = compare is null ? null : McpArgs.ParseEnum<ReportCompare>(compare, "compare"),
            AccountIds = Ids(accountIds),
            CategoryIds = Ids(categoryIds),
            Payees = Names(payees),
            NoPayee = noPayee,
            TagIds = Ids([.. tagIds ?? [], .. tagId is { } legacy ? [legacy] : Array.Empty<Guid>()]),
            Untagged = untagged,
            MinAmount = Size(minAmount, nameof(minAmount)),
            MaxAmount = Size(maxAmount, nameof(maxAmount)),
            Text = string.IsNullOrWhiteSpace(text) ? null : text.Trim(),
            Cleared = cleared is null ? null : McpArgs.ParseEnum<ReportCleared>(cleared, "cleared"),
        };
        // Through the same wrapper as the app's endpoint, so a figure withheld for a
        // missing rate is withheld here too. No local date reaches MCP: the window ends
        // where the register's Scheduled begins on the server's UTC date.
        return await repository.SummaryAsync(spec, today: null, cancellationToken).ConfigureAwait(false);
    }

    [McpServerTool(Name = "list_transactions"), Description(
        "List individual transaction lines for a ledger — the drill-down behind a " +
        "summary total. Filters compose: accountId (that account's register; a " +
        "category id works too), categoryId (lines categorized as that category), " +
        "text (substring over what the register's search matches), " +
        "minAmount/maxAmount (bound the ABSOLUTE amount), direction ('inflow' | 'outflow' | " +
        "'all'), fromUtc/toUtc (optional — no date window required), and the report filters " +
        "transaction_summary takes (accountIds, categoryIds with their subcategories, payees, " +
        "noPayee, tagIds, untagged, cleared), each read from the line itself: its own account, " +
        "the category on its other side, its own amount. kinds keeps lines whose category is " +
        "an expense or an income one, or transfers between two of the ledger's accounts. " +
        "dateBasis 'tax' windows and sorts by each line's tax date instead of its posted date. " +
        "Within one filter any value matches; across them all must hold. The legacy payee and " +
        "tagId are not filters of their own: each is added to payees or tagIds. Sort by 'date' " +
        "(default), 'amount' (signed), or 'absAmount' (largest movements), descending unless " +
        "ascending=true. Returns up to 'limit' (default 200, max 500) lines from 'offset' (a " +
        "count of lines to skip, not a cursor), with hasMore for paging. When no accountId is given, only money-side legs are " +
        "returned, on the accounts list_accounts lists with includeInactive (never a brokerage's " +
        "holdings account unless accountIds names it; every investment event still has a line on " +
        "its brokerage): a transaction against categories appears once per line (a split with " +
        "three category lines appears three times), a transfer between two real accounts " +
        "once per account. Each line is read as the register of the leg in " +
        "scope shows it: accountId's; else categoryId's (or with categoryIds, the category's); else the line's own, and for a " +
        "transfer between two real accounts the outflow leg's (for a zero amount, the leg " +
        "of the account the transaction belongs to), so both of its lines read the same. Each line carries " +
        "counterpartyAccountName (the account or category on its other side; null on a brokerage's line " +
        "against its own holdings account, which its register does not name), status (that of the real " +
        "account's leg, as cleared reads it: the line's own, or on a category's line the account's on its " +
        "other side; null on a posting between two categories), memo (what that register shows), transactionMemo (the " +
        "transaction's memo, only when that register is the account that split it), " +
        "tags (the tags in play there), legId (the line's own leg, which names it: " +
        "a split's lines share headerId and accountId), transactedAt (the tax date entered on " +
        "the transaction, yyyy-MM-dd, or null), taxDate (the tax date used: transactedAt, else " +
        "the posted day) and currencyCode (the ISO 4217 " +
        "currency of the line's account; a category holds no money of its own, so with a " +
        "category as accountId each line is in the currency of the account on its other " +
        "side, and only a line between two categories takes the category's). Each amount " +
        "is in its line's currencyCode, unconverted, so lines in different currencies do " +
        "not sum; positive = inflow to the line's account. Resolve ids via list_accounts.")]
    public static async Task<TransactionLinesResult> ListTransactions(
        ReportingRepository repository,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        [Description("Restrict to this account's register (GUID). Omit for all money-side lines.")]
        Guid? accountId = null,
        [Description("Restrict to lines categorized as this category (GUID).")]
        Guid? categoryId = null,
        [Description("Legacy: one tag, added to tagIds (a line matches any of them). Prefer tagIds.")]
        Guid? tagId = null,
        [Description("Legacy: one payee, added to payees (exact; any of them matches). Prefer payees.")]
        string? payee = null,
        [Description("Case-insensitive substring, matched as written (no wildcards), over what the " +
                     "register's search matches: payee, the memo the line is shown with and its " +
                     "transactionMemo, check number, the name of the account or category on the " +
                     "line's other side, and the tags in play. Omit for any.")]
        string? text = null,
        [Description("Minimum absolute amount. Omit for no lower bound.")] decimal? minAmount = null,
        [Description("Maximum absolute amount. Omit for no upper bound.")] decimal? maxAmount = null,
        [Description("Direction: 'all' (default), 'inflow' (positive), or 'outflow' (negative).")]
        string direction = "all",
        [Description("Inclusive start (UTC ISO-8601). Omit for no lower bound.")]
        DateTime? fromUtc = null,
        [Description("Exclusive end (UTC ISO-8601). Omit for no upper bound.")]
        DateTime? toUtc = null,
        [Description("Sort field: 'date' (default), 'amount', or 'absAmount'.")]
        string sort = "date",
        [Description("Sort ascending instead of descending. Default false (descending).")]
        bool ascending = false,
        [Description("Max rows to return (default 200, max 500).")] int limit = 200,
        [Description("Rows to skip for paging. Default 0.")] int offset = 0,
        [Description("Restrict to lines on any of these accounts, each line's own (GUIDs from " +
                     "list_accounts). Omit for any.")]
        Guid[]? accountIds = null,
        [Description("Restrict to lines categorized as any of these categories or a subcategory of " +
                     "one (GUIDs). Omit for any.")]
        Guid[]? categoryIds = null,
        [Description("Restrict to transactions whose payee is exactly one of these (case-sensitive). " +
                     "Omit for any.")]
        string[]? payees = null,
        [Description("Also match transactions with no payee (alone: only those). Default false.")]
        bool noPayee = false,
        [Description("Restrict to lines any of these tags is in play for (GUIDs from list_tags): the " +
                     "tags the register the line is read from shows, and on a split's own lines the " +
                     "transaction's tags too. Omit for any.")]
        Guid[]? tagIds = null,
        [Description("Also match lines with no tag in play (alone: only those). Default false.")]
        bool untagged = false,
        [Description("The status of the real account's leg (the line's own; a category's line reads " +
                     "the account on its other side): 'cleared', or 'notCleared' (uncleared, " +
                     "reconciling or pending). Omit for any.")]
        string? cleared = null,
        [Description("Keep lines of these kinds: 'expense' or 'income' (the line's category is of " +
                     "that kind), 'transfer' (a real account's line whose other side is another " +
                     "account). Omit for every line, those of an adjustment category included.")]
        string[]? kinds = null,
        [Description("The date fromUtc, toUtc and the date sort read: 'posted' (default) or 'tax' " +
                     "(the tax date entered on the transaction, else its posted date).")]
        string dateBasis = "posted",
        CancellationToken cancellationToken = default)
    {
        // The legacy one-value forms are given to the query beside the lists, and it adds
        // each to its list (a line matches any of them), as the one spec reader and
        // transaction_summary add a legacy tagId.
        var query = new TransactionQuery
        {
            LedgerId = ledgerId,
            AccountId = accountId,
            AccountIds = Ids(accountIds),
            CategoryId = categoryId,
            CategorySubtrees = Ids(categoryIds),
            TagId = tagId,
            TagIds = Ids(tagIds),
            Untagged = untagged,
            Payee = payee,
            Payees = Names(payees),
            NoPayee = noPayee,
            Text = string.IsNullOrWhiteSpace(text) ? null : text.Trim(),
            MinAmount = minAmount,
            MaxAmount = maxAmount,
            Direction = McpArgs.ParseEnum<TransactionDirection>(direction, "direction"),
            Cleared = cleared is null ? null : McpArgs.ParseEnum<ReportCleared>(cleared, "cleared"),
            Kinds = kinds is null
                ? null
                : [.. kinds.Select(k => McpArgs.ParseEnum<ReportLineKind>(k, "kinds")).Distinct()],
            DateBasis = McpArgs.ParseEnum<ReportDateBasis>(dateBasis, "dateBasis"),
            FromUtc = NormalizeUtc(fromUtc),
            ToUtc = NormalizeUtc(toUtc),
            Sort = McpArgs.ParseEnum<TransactionSort>(sort, "sort"),
            Descending = !ascending,
            Limit = limit,
            Offset = offset,
        };
        return await repository.ListTransactionsAsync(query, cancellationToken).ConfigureAwait(false);
    }

    // The model may pass a bare date ("2026-01-01") that deserializes as Unspecified
    // kind; treat the wall-clock value as UTC so the repository's UTC range filter
    // compares like-for-like.
    private static DateTime? NormalizeUtc(DateTime? value) =>
        value is { } v
            ? DateTime.SpecifyKind(v, DateTimeKind.Utc)
            : null;

    /// <summary>Each id once, in the order given; none is no filter.</summary>
    private static IReadOnlyList<Guid>? Ids(IEnumerable<Guid>? ids) =>
        ids?.Distinct().ToList() is { Count: > 0 } list ? list : null;

    /// <summary>Each payee once, exactly as given, blanks skipped; none is no filter.</summary>
    private static IReadOnlyList<string>? Names(IEnumerable<string>? names) =>
        names?.Where(n => !string.IsNullOrEmpty(n)).Distinct(StringComparer.Ordinal).ToList() is { Count: > 0 } list
            ? list
            : null;

    /// <summary>An amount bound, a size: refused below zero rather than read as no bound.</summary>
    private static decimal? Size(decimal? amount, string name) =>
        amount is < 0m ? throw new McpRefusalException($"{name} must be 0 or more: it bounds an amount's size.") : amount;
}
