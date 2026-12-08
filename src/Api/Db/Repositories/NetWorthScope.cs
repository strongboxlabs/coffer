using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// The one definition of which accounts a figure about the ledger's worth reads
/// (FU-113, ADR-0118): every real account, and of those the ones net worth counts.
/// </summary>
/// <remarks>
/// <para>A real account is any account but a category and a holdings sibling, whose value
/// folds into its brokerage (ADR-0019). Inactive accounts are real accounts: a valuation
/// never asks whether an account is open (ADR-0085).</para>
/// <para>An account the owner left out of net worth (<see cref="AccountRow.CountsInNetWorth"/>
/// false) is still a real account: its register, the sidebar's type and folder totals and
/// Cash ahead keep it. Only the figures that ARE net worth (the overview's net worth,
/// assets and liabilities, the history, the Net worth and Account balances reports'
/// totals, MCP's net worth tools) pick their accounts through <see cref="NetWorthAccounts"/>
/// or <see cref="Counted{T}"/>. <c>NetWorthReaderCatalogTests</c> holds every reader of the
/// account set to a list, each with its reason: a total must call one of the two, a reader
/// that only carries the flag must read it.</para>
/// </remarks>
public static class NetWorthScope
{
    /// <summary>Real accounts: not a category, not a holdings sibling.</summary>
    public static IQueryable<AccountRow> RealAccounts(AppDbContext db, Guid ledgerId)
    {
        ArgumentNullException.ThrowIfNull(db);
        return db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledgerId
                        && a.AccountType != "category"
                        && !db.Accounts.Any(o => o.LedgerId == ledgerId && o.HoldingsAccountId == a.Id));
    }

    /// <summary>Net worth's accounts: the <see cref="RealAccounts"/> that count in it.</summary>
    public static IQueryable<AccountRow> NetWorthAccounts(AppDbContext db, Guid ledgerId) =>
        RealAccounts(db, ledgerId).Where(a => a.CountsInNetWorth);

    /// <summary>
    /// The values a net worth total sums: those of accounts that count in it. The same
    /// predicate as <see cref="NetWorthAccounts"/>, over accounts already read and valued
    /// (the overview's rows, the shared valuation's points), so every total picks its
    /// accounts by one named call the gate can see.
    /// </summary>
    internal static IEnumerable<T> Counted<T>(IEnumerable<T> values)
        where T : ICountsInNetWorth =>
        values.Where(v => v.CountsInNetWorth);
}

/// <summary>A value read off an account that carries its net worth flag
/// (<see cref="AccountRow.CountsInNetWorth"/>), for <see cref="NetWorthScope.Counted{T}"/>.</summary>
internal interface ICountsInNetWorth
{
    bool CountsInNetWorth { get; }
}
