namespace Coffer.Api.Contracts;

/// <summary>
/// One account in the catalog (ADR-0063 §D5 v2 <c>list_accounts</c>). Balances
/// are Overview-consistent: investment accounts include holdings market value
/// (cash + MV). <see cref="Balance"/> is null for categories (they carry flows,
/// not a balance — use transaction_summary). <see cref="ParentId"/> gives the
/// category tree; real accounts are grouped by sidebar folder instead
/// (<see cref="FolderId"/>). <see cref="Class"/> is asset/liability/none.
/// </summary>
public sealed record AccountInfo(
    Guid Id,
    string Name,
    string AccountType,
    string? CategoryKind,
    Guid? ParentId,
    string CurrencyCode,
    bool IsActive,
    decimal? Balance,
    string Class,
    string? TaxStatus,
    /// <summary>The account's Start Date — the as-of date of its opening balance
    /// (mig 127 / ADR-0050). Null when unknown, which is every account imported
    /// before the Moneydance importer began seeding it. Null for categories,
    /// which have no opening balance.</summary>
    DateOnly? OpenedOn,
    /// <summary>The sidebar folder the account sits in directly (mig 258), or null
    /// when it is in none. Always null for categories.</summary>
    Guid? FolderId,
    /// <summary>That folder's own name (not its path), or null.</summary>
    string? FolderName,
    /// <summary>Why <see cref="Balance"/> is null for an account that has one: a
    /// position priced in another currency needs a missing rate (ADR-0114 D9). The
    /// balance is in the account's own <see cref="CurrencyCode"/>.</summary>
    IReadOnlyList<RateUnavailable> RateUnavailable,
    /// <summary>Whether the account counts in net worth (FU-113, ADR-0118); false when
    /// its owner left it out. Its balance is unchanged either way. Inert on a
    /// category.</summary>
    bool CountsInNetWorth = true);

/// <summary>One line in the net-worth breakdown, in the account's own
/// <see cref="CurrencyCode"/> (ADR-0114 D7). Null, with <see cref="RateUnavailable"/>,
/// when a position priced in another currency needs a missing rate.</summary>
/// <param name="CountsInNetWorth">False for an account left out of net worth (FU-113,
/// ADR-0118): listed with its balance, which the totals do not include.</param>
public sealed record NetWorthLine(
    Guid AccountId, string Name, string AccountType, string Class, decimal? Balance,
    string CurrencyCode, IReadOnlyList<RateUnavailable> RateUnavailable, bool CountsInNetWorth = true);

/// <summary>
/// Net worth (ADR-0063 §D5 v2 <c>net_worth</c>), reusing the Overview computation
/// so it matches the app's Overview screen exactly. Liabilities are negative, so
/// <see cref="NetWorth"/> = assets + liabilities. Current (as-of-now). An account left
/// out of net worth (FU-113) is in <see cref="Breakdown"/>, marked, and in none of
/// the totals but <see cref="InvestmentsValue"/>, which is not a net worth figure.
/// </summary>
/// <remarks>The totals are in the ledger's reporting currency, <see cref="CurrencyCode"/>:
/// each account converted at the latest rate, summed, rounded once (ADR-0114 D7). A total
/// that needs a missing rate is null and <see cref="RateUnavailable"/> names it
/// (ADR-0114 D9).</remarks>
public sealed record McpNetWorth(
    decimal? NetWorth,
    decimal? TotalAssets,
    decimal? TotalLiabilities,
    decimal? InvestmentsValue,
    string CurrencyCode,
    IReadOnlyList<NetWorthLine> Breakdown,
    IReadOnlyList<RateUnavailable> RateUnavailable);

/// <summary>
/// One point in a net-worth-over-time series: net worth AS OF <see cref="AsOf"/>.
/// <see cref="UnpricedSecurityCount"/> counts held positions that had NO price at
/// all at that date, neither a close nor a trade at one (carried at their cost basis
/// since migration 259, as every current value carries them; before it, at 0); 0
/// means every position was priced (a market close or the security's last trade).
/// <see cref="NoHistory"/> is set when <see cref="AsOf"/> precedes the ledger's
/// first dated fact: the point values a ledger that did not exist yet, so its zero
/// is not a net worth.
/// <see cref="NetWorth"/> is in the series' reporting currency, each account converted
/// at the point's day's rate (ADR-0114 D7); null when one is missing, named in
/// <see cref="RateUnavailable"/> (ADR-0114 D9).
/// Only the accounts that count in net worth are in it (FU-113, ADR-0118).
/// </summary>
/// <param name="Assets">The counted asset-type accounts (bank, cash, investment, asset),
/// by TYPE not by sign, as the overview's total assets: an overdrawn bank account stays
/// here. Converted as <see cref="NetWorth"/> is; null when it needs a missing rate.</param>
/// <param name="Liabilities">The counted liability-type accounts (credit card, liability,
/// loan), stored negative. Null when it needs a missing rate.</param>
/// <param name="Change">Net worth less the point before's: the previous point in the
/// series, or for the first the series' <see cref="NetWorthHistory.Previous"/>. Null when
/// either figure is null or the earlier point has no history; null on
/// <see cref="NetWorthHistory.Previous"/> itself.</param>
public sealed record NetWorthHistoryPoint(
    DateTime AsOf,
    decimal? NetWorth,
    int UnpricedSecurityCount,
    bool NoHistory,
    IReadOnlyList<RateUnavailable> RateUnavailable,
    decimal? Assets = null,
    decimal? Liabilities = null,
    decimal? Change = null);

/// <summary>An account in a net-worth report's scope that its owner left out of net worth
/// (FU-113, ADR-0118), named so the report can say so.</summary>
/// <param name="Balance">Its balance at the report's instant, in the report's currency;
/// null on the net-worth history, which values no single instant, and when it needs a
/// missing rate.</param>
public sealed record NetWorthExcludedAccount(Guid AccountId, string Name, decimal? Balance);

/// <summary>
/// Net worth over time (Track-2 historical valuations). Each point is net worth
/// as of the END of an interval period (month/quarter/year) within
/// [<see cref="FromUtc"/>, <see cref="ToUtc"/>], with the final point clamped to
/// <see cref="ToUtc"/>. Assembled from the migration-172 as-of feeder: cash
/// balance as of the instant + split-adjusted holdings market value, using the
/// same Overview-consistent classification as <c>net_worth</c> (investment
/// accounts include holdings value; holdings-sibling shadow accounts are never
/// double-counted). An account whose dated non-zero opening balance has not arrived by a
/// point before the register's now (the end of the caller's today, or of the server's UTC
/// today when no date is sent) is left out of that point and needs no rate there
/// (<c>OpeningBalanceArrival</c>); from that instant on every account is held, as
/// <c>net_worth</c> holds it (ADR-0085, 2026-11-24 amendment). In the ledger's reporting
/// currency (<see cref="CurrencyCode"/>),
/// each point converted at its own day's rate (ADR-0114 D7). An account left out of net
/// worth (FU-113, ADR-0118) is in no point; <see cref="ExcludedAccounts"/> names it.
/// </summary>
/// <param name="Interval">day, month, quarter or year.</param>
/// <param name="Previous">Net worth at the end of the period before the first point's
/// period, which the first point's change is against; its own change is null. Null only
/// when that period would begin before the calendar does.</param>
/// <param name="ExcludedAccounts">The accounts in scope left out of net worth, by name
/// (ordinal), then id; each balance null.</param>
public sealed record NetWorthHistory(
    DateTime FromUtc,
    DateTime ToUtc,
    string Interval,
    string CurrencyCode,
    IReadOnlyList<NetWorthHistoryPoint> Points,
    NetWorthHistoryPoint? Previous = null,
    IReadOnlyList<NetWorthExcludedAccount>? ExcludedAccounts = null);
