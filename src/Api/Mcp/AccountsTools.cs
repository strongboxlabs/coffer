using System.ComponentModel;

using ModelContextProtocol.Server;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Mcp;

/// <summary>
/// MCP tools over the account catalog + net worth (ADR-0063 §D5 v2). Read-only;
/// balances are Overview-consistent (investment accounts include holdings market
/// value), so a sum of accounts and the dedicated net_worth agree and both match
/// the app. RLS scopes every read to the bearer's user.
/// </summary>
[McpServerToolType]
public static class AccountsTools
{
    [McpServerTool(Name = "list_accounts"), Description(
        "List a ledger's accounts (and optionally categories): id, name, type, " +
        "categoryKind, parentId (the category tree), " +
        "folderId and folderName (the sidebar folder a real account sits in directly, " +
        "the folder's own name; folders nest, hold one account type, and are a grouping " +
        "only, with no balance or transactions of their own; null when in none), " +
        "currency, active flag, class ('asset' | 'liability' | 'none'), taxStatus " +
        "('taxable' | 'tax_deferred' | 'tax_free' | 'other'; null = unknown), openedOn " +
        "(the account's Start Date — the as-of date of its opening balance; null when " +
        "unknown, and null for categories), countsInNetWorth (false for an account the user " +
        "left out of net worth: net_worth and net_worth_history leave its balance out of their " +
        "totals, while its own balance here is unchanged), and balance. " +
        "Balances are Overview-consistent — investment accounts include holdings " +
        "market value (cash + positions), not just cash. Balances are as of today (UTC): " +
        "a transaction, trade or price dated later is not counted until its date, " +
        "exactly as the register shows such a row as Scheduled. " +
        "Categories have a null " +
        "balance (they carry flows; use transaction_summary). Excludes internal " +
        "holdings-sibling accounts. Use this to resolve account ids for the other " +
        "tools. Each balance is in its own account's currency; a position priced in " +
        "another currency converts into the account's at the latest exchange rate, and " +
        "when that rate is missing the balance is null and rateUnavailable names the " +
        "currency pair and day. For totals use net_worth, which converts.")]
    public static async Task<IReadOnlyList<AccountInfo>> ListAccounts(
        AccountsReportingRepository repository,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        [Description("Include budget categories too. Default false (real accounts only).")]
        bool includeCategories = false,
        [Description("Include archived/inactive accounts. Default false.")]
        bool includeInactive = false,
        [Description("Restrict to one account type (e.g. 'bank', 'investment', 'credit_card'). Omit for all.")]
        string? type = null,
        CancellationToken cancellationToken = default) =>
        // No date: an MCP caller gets the register's own fallback (ScheduledBoundary).
        await repository.ListAccountsAsync(
                ledgerId, includeCategories, includeInactive, type, today: null, cancellationToken)
            .ConfigureAwait(false);

    [McpServerTool(Name = "net_worth"), Description(
        "Current net worth for a ledger: total assets, total liabilities (stored " +
        "negative, so net worth = assets + liabilities), investments value, and a " +
        "per-account breakdown. Investment accounts include holdings market value. " +
        "This is the authoritative figure — it matches the app's Overview screen — so " +
        "prefer it over summing list_accounts yourself. As of today (UTC): anything " +
        "dated later is not counted until its date. The totals are in the ledger's " +
        "reporting currency, named by currencyCode: each account converts at the latest " +
        "exchange rate (the newest stored rate on or before today), then they are summed " +
        "and rounded once. Each breakdown line stays in its own account's currency, named " +
        "by its currencyCode. A figure that needs a missing rate is null and " +
        "rateUnavailable names the currency pair and day; it is never a partial sum. " +
        "An account the user left out of net worth (Count in net worth off in the app) is still " +
        "in the breakdown, with countsInNetWorth false, and in no total but investmentsValue; " +
        "every other line has countsInNetWorth true.")]
    public static async Task<McpNetWorth> NetWorth(
        AccountsReportingRepository repository,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        CancellationToken cancellationToken = default) =>
        await repository.NetWorthAsync(ledgerId, today: null, cancellationToken).ConfigureAwait(false);

    [McpServerTool(Name = "net_worth_history"), Description(
        "Net worth OVER TIME: a series of points, each the ledger's net worth as of the " +
        "end of a period (interval 'month' | 'quarter' | 'year') within [fromUtc, toUtc], " +
        "the final point clamped to toUtc. Each point = cash balances as of that date + " +
        "split-adjusted holdings market value, Overview-consistent (investment accounts " +
        "include positions; a security is priced at the last market close on/before the " +
        "date, else its last trade price in the ledger). unpricedSecurityCount flags points " +
        "where a held security had neither at that date (carried at its cost basis, so " +
        "net worth shows those at cost). noHistory flags points before the ledger's first " +
        "dated fact, whose zero is not a net worth. Prefer a wider interval over long " +
        "ranges. In the ledger's reporting currency, named by currencyCode: at each point " +
        "every account (and a position priced in another currency) converts at the " +
        "exchange rate for that point's day. A point that needs a missing rate has a null " +
        "netWorth and rateUnavailable naming the currency pair and day. A non-zero opening " +
        "balance with a start date counts at a point before the end of today (UTC) only from " +
        "that date, or from an earlier posting on its account; at every point from the end of " +
        "today on it counts whatever its date, as net_worth counts it. " +
        "Each point also carries assets and liabilities (the counted accounts of asset and of " +
        "liability types, by type not by sign; liabilities negative; each converted and rounded " +
        "once, so their sum can differ from netWorth in the last place) and change (netWorth " +
        "less the point before's; the first point's is against previous; null when either is " +
        "null or the earlier point is noHistory). previous is the point at the end of the " +
        "period before the first point's. Only accounts that count in net worth are in any " +
        "figure: excludedAccounts names each account left out of net worth (countsInNetWorth " +
        "false in list_accounts) by accountId and name, by name; its balance is null here.")]
    public static async Task<NetWorthHistory> NetWorthHistory(
        AccountsReportingRepository repository,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        [Description("Window start, UTC ISO-8601 (e.g. 2020-01-01T00:00:00Z).")] DateTime fromUtc,
        [Description("Inclusive window end, UTC ISO-8601: the last point is at toUtc itself and " +
                     "counts anything dated at it. The range tools (transaction_summary, returns, " +
                     "returns_series) read their end as exclusive instead.")] DateTime toUtc,
        [Description("Interval between points: 'month' (default), 'quarter', or 'year'.")]
        string interval = "month",
        CancellationToken cancellationToken = default) =>
        await repository.NetWorthHistoryAsync(
            ledgerId, fromUtc, toUtc,
            McpArgs.ParseEnum<ReportTimeBucket>(interval, "interval", McpArgs.SeriesIntervals),
            cancellationToken).ConfigureAwait(false);

    [McpServerTool(Name = "account_portfolio"), Description(
        "Portfolio for one investment (brokerage) account: cash balance, each " +
        "position (security, quantity, cost basis, latest price, market value, " +
        "unrealized gain), and a summary (portfolio value, cost, unrealized gain %, " +
        "cash, total = cash + positions). This is the 'investment balance by account' " +
        "view. As of today (UTC): positions as held today, at the latest price dated on " +
        "or before today, else the security's last trade price (a position with neither " +
        "has a null price and counts at cost basis). Resolve accountId via list_accounts " +
        "(type 'investment'). In the account's own currency, named by currencyCode. A " +
        "position priced in another currency names it in priceCurrencyCode (its currentPrice " +
        "and currentValue stay in it) and adds accountValue, converted into the account's currency " +
        "at the latest rate, which its gain and the summary use. A missing rate makes that " +
        "position's accountValue and gain, and the summary's value, gain and total, null, " +
        "named in rateUnavailable.")]
    public static async Task<HoldingsViewDto> AccountPortfolio(
        HoldingsRepository repository,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        [Description("Investment account id (GUID) from list_accounts.")] Guid accountId,
        CancellationToken cancellationToken = default)
    {
        var result = await repository
            .GetByBrokerageAsync(ledgerId, accountId, today: null, cancellationToken)
            .ConfigureAwait(false);
        return result.Kind switch
        {
            HoldingsRepository.ResultKind.Ok => result.View!,
            HoldingsRepository.ResultKind.AccountNotInLedger =>
                throw new McpRefusalException("No such account in this ledger. Use list_accounts to find one."),
            HoldingsRepository.ResultKind.NotAnInvestmentAccount =>
                throw new McpRefusalException("That account is not an investment account. Filter list_accounts by type 'investment'."),
            HoldingsRepository.ResultKind.NoHoldingsSibling =>
                throw new McpRefusalException("That investment account has no holdings recorded."),
            _ => throw new InvalidOperationException("Unexpected portfolio result."),
        };
    }
}
