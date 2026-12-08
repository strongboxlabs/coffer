using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Guard;

namespace Coffer.Api.Db.Repositories;

public sealed partial class LedgerConsistencyRepository
{
    /// <summary>A reconciliation row on a line no register reconciles.</summary>
    private sealed record StrayMark(
        Guid LegId, Guid HeaderId, Guid AccountId, string AccountName, DateTime PostedAt, decimal Amount, bool Hidden);

    /// <summary>Every reconciliation row, of any status, on a category's line or a holdings account's
    /// (<see cref="ConsistencyProjections.StrayClearedMarks"/>): a category holds no money of
    /// its own and a holdings account's is its brokerage's, so neither is reconciled
    /// (ADR-0082), and the writers that set a status refuse both.</summary>
    private IQueryable<StrayMark> StrayMarks(Guid ledgerId) =>
        from r in _db.TxnLegRecon.AsNoTracking()
        join l in _db.TxnLegs.AsNoTracking() on r.LegId equals l.Id
        join a in _db.Accounts.AsNoTracking() on l.AccountId equals a.Id
        join h in _db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
        where r.LedgerId == ledgerId
              && (a.AccountType == CategoryType || _db.Accounts.Any(b => b.HoldingsAccountId == a.Id))
        orderby h.PostedAt, l.Id
        select new StrayMark(r.LegId, l.HeaderId, l.AccountId, a.Name, h.PostedAt, l.Amount, h.IsHidden || h.IsMergedInto != null);

    /// <summary>
    /// Reconciliation rows on lines no register reconciles
    /// (<see cref="ConsistencyProjections.StrayClearedMarks"/>), one mismatch per row, on
    /// its account, with Stored the line's amount and Expected none: a cleared mark there
    /// counts money in a cleared figure no statement backs, and a reconciling one stands in
    /// a reconciliation no register can open.
    /// </summary>
    /// <remarks>An older ledger holds such rows two ways: migration 171's backfill copied
    /// each header's status onto every leg that is not a category's, holdings legs
    /// included, and a line moved to another account kept its status before the writers
    /// dropped it on a change of account (ADR-0119). The repair removes them.</remarks>
    internal async Task<CheckResult> CheckStrayClearedMarksAsync(Guid ledgerId, CancellationToken cancellationToken)
    {
        var marks = await StrayMarks(ledgerId).ToListAsync(cancellationToken).ConfigureAwait(false);
        var checkedCount = await _db.TxnLegRecon.AsNoTracking()
            .CountAsync(r => r.LedgerId == ledgerId, cancellationToken)
            .ConfigureAwait(false);
        var mismatches = marks.Select(m => new ConsistencyMismatch(
                $"{m.AccountName} · {DateOnly.FromDateTime(m.PostedAt).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)}",
                "reconciliation mark",
                m.Amount,
                0m,
                AccountId: m.AccountId,
                HeaderId: m.HeaderId,
                Reason: ConsistencyReasons.NotDerived,
                Hidden: m.Hidden))
            .ToList();
        return Build(ConsistencyProjections.StrayClearedMarks, checkedCount, mismatches);
    }

    /// <summary>
    /// Remove every reconciliation row the check lists, read again under the ledger write
    /// lock, in one transaction, under the balance guard: each account's cleared figure
    /// loses the lines that leave cleared, and nothing else moves (ADR-0119). The delete is
    /// set-based and keyed by the rows read, so it reaches no interceptor, and the guard
    /// compares every day of their accounts, as every bulk writer's does.
    /// </summary>
    private async Task RepairStrayClearedMarksAsync(Guid ledgerId, CancellationToken cancellationToken)
    {
        await using var write = await _db.BeginLedgerWriteAsync(ledgerId, cancellationToken).ConfigureAwait(false);
        var stray = await StrayMarks(ledgerId)
            .Select(m => new { m.LegId, m.HeaderId, m.AccountId })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        if (stray.Count > 0)
        {
            var effect = stray.GroupBy(s => s.AccountId)
                .Select(g => BalanceEffect.SetRecon(g.Key, [.. g.Select(s => s.HeaderId).Distinct()], "uncleared"))
                .Aggregate((a, b) => a + b) + BalanceEffect.WholeAccounts;
            var guard = await _db.BeginBalanceGuardAsync(write, ledgerId, BalanceWriter.StrayReconRepair, effect, cancellationToken)
                .ConfigureAwait(false);
            var legIds = stray.Select(s => s.LegId).ToList();
            await _db.TxnLegRecon
                .Where(r => r.LedgerId == ledgerId && legIds.Contains(r.LegId))
                .ExecuteDeleteAsync(cancellationToken)
                .ConfigureAwait(false);
            await guard.VerifyAsync(cancellationToken).ConfigureAwait(false);
        }
        await write.CommitAsync(cancellationToken).ConfigureAwait(false);
    }
}
