namespace Coffer.Api.Contracts;

/// <summary>
/// The Account balances report (<c>GET /reports/balances</c>, ADR-0118): every account's
/// balance at the end of one day, grouped by type or by folder, with net worth.
/// </summary>
/// <remarks>
/// <para>Each account is valued as the net-worth history values a point
/// (<c>AccountsReportingRepository.ValuePointsAsync</c>), at the end of <see cref="AsOf"/>,
/// so the report's net worth on a month end equals the history's point there, and a
/// history point's drill (this report on its day) equals the point.</para>
/// <para>Figures that combine accounts are in <see cref="CurrencyCode"/>: the ledger's
/// reporting currency, or the one account's when the report names exactly one. Each part
/// converts at <see cref="AsOf"/>'s rate (today's and later at the latest), summed, rounded
/// once (ADR-0114 D7); a figure that needs a missing rate is null and names it (ADR-0114 D9).</para>
/// </remarks>
/// <param name="AsOf">The day valued, resolved from the report's As of.</param>
/// <param name="AsOfUtc">The instant valued: the end of that day, the last instant the
/// register does not call Scheduled on it.</param>
/// <param name="Grouping">Type or Folder.</param>
/// <param name="Groups">Type: in the overview's type order; Folder: by folder path
/// (ordinal), the accounts in no folder last.</param>
/// <param name="NetWorth">The accounts listed that count in net worth.</param>
/// <param name="GroupsTotal">Every account listed, counted or not: what the group
/// subtotals add up to.</param>
/// <param name="ExcludedAccounts">The listed accounts left out of net worth, by name, each
/// with its balance in <see cref="CurrencyCode"/>.</param>
/// <param name="RateUnavailable">What <see cref="NetWorth"/> or
/// <see cref="GroupsTotal"/> needed and is missing; empty when nothing is.</param>
public sealed record BalancesResult(
    DateOnly AsOf,
    DateTime AsOfUtc,
    string Grouping,
    string CurrencyCode,
    IReadOnlyList<BalanceGroup> Groups,
    decimal? NetWorth,
    decimal? GroupsTotal,
    IReadOnlyList<NetWorthExcludedAccount> ExcludedAccounts,
    IReadOnlyList<RateUnavailable> RateUnavailable);

/// <summary>One group of the Account balances report.</summary>
/// <param name="Key">Type: the account type code; Folder: the folder's id; null for the
/// accounts in no folder.</param>
/// <param name="FolderPath">Folder: the folder's name and its ancestors', from the top
/// folder down; null for a type and for the accounts in no folder.</param>
/// <param name="Subtotal">Every account in the group, counted in net worth or not, as the
/// sidebar's totals keep it (FU-113, ADR-0118 D6), in the result's currency.</param>
/// <param name="Accounts">By name (ordinal), then id.</param>
public sealed record BalanceGroup(
    string? Key,
    IReadOnlyList<string>? FolderPath,
    decimal? Subtotal,
    IReadOnlyList<BalanceAccountRow> Accounts,
    IReadOnlyList<RateUnavailable> RateUnavailable);

/// <summary>One account of the Account balances report, in its own currency.</summary>
/// <param name="Balance">Cash plus, on a brokerage, its positions converted into its
/// currency at the day's rate; null when that needs a missing rate. An account whose dated
/// opening balance had not arrived by the instant holds nothing then.</param>
/// <param name="LastHeaderId">The last transaction counted in the balance at the instant,
/// which the register opens at; null when the balance is the opening balance alone.</param>
public sealed record BalanceAccountRow(
    Guid AccountId,
    string Name,
    string AccountType,
    string CurrencyCode,
    decimal? Balance,
    bool CountsInNetWorth,
    bool IsActive,
    Guid? LastHeaderId,
    IReadOnlyList<RateUnavailable> RateUnavailable);
