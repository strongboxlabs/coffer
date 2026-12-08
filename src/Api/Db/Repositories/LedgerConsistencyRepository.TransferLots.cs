using Coffer.Api.Contracts;

namespace Coffer.Api.Db.Repositories;

public sealed partial class LedgerConsistencyRepository
{
    /// <summary>
    /// Each live transfer of shares against the lots its source held where it stands
    /// (<see cref="ConsistencyProjections.TransferLots"/>), by the one rule every writer of
    /// a transfer of shares also reads (<see cref="TransferLots"/>).
    /// </summary>
    /// <remarks>
    /// <para>One mismatch per transfer that disagrees, on its source brokerage, with
    /// Stored the basis its arriving legs carry and Expected the basis the lots it should
    /// hold cost.</para>
    /// <para>Not listed: a transfer whose source held fewer shares than it moves (an
    /// oversold position, listed there), and one that is hidden, merged away or a
    /// reminder's template, which no walk reads.</para>
    /// <para>The transfers and the walks read one state (<see cref="ReadSnapshot"/>), as
    /// the holdings check reads its two.</para>
    /// </remarks>
    internal async Task<CheckResult> CheckTransferLotsAsync(
        Guid ledgerId, CancellationToken cancellationToken)
    {
        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken, requireRepeatableRead: true)
            .ConfigureAwait(false);

        var subjects = await TransferLots.SubjectsAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);
        var mismatched = new List<(TransferLots.Subject Subject, decimal Carried, decimal Planned)>();
        foreach (var subject in subjects)
        {
            var verdict = await TransferLots.JudgeAsync(_db, subject, cancellationToken).ConfigureAwait(false);
            if (verdict is { Agrees: false } v) mismatched.Add((subject, v.Carried, v.Planned));
        }

        if (snapshot is not null) await snapshot.RollbackAsync(CancellationToken.None).ConfigureAwait(false);

        var accounts = await TradingAccountsAsync(ledgerId, cancellationToken).ConfigureAwait(false);
        var securities = await SecurityLabelsAsync(ledgerId, cancellationToken).ConfigureAwait(false);
        var mismatches = mismatched.Select(m =>
        {
            (Guid Id, string Name) source = accounts.GetValueOrDefault(m.Subject.SourceHoldingsId, (m.Subject.SourceHoldingsId, "(account)"));
            (Guid Id, string Name) dest = accounts.GetValueOrDefault(m.Subject.DestHoldingsId, (m.Subject.DestHoldingsId, "(account)"));
            return new ConsistencyMismatch(
                $"{source.Name} → {dest.Name} / {securities.GetValueOrDefault(m.Subject.SecurityId, "(security)")} · "
                + DateOnly.FromDateTime(m.Subject.PostedAt).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                "lots",
                m.Carried,
                m.Planned,
                AccountId: source.Id,
                SecurityId: m.Subject.SecurityId,
                HeaderId: m.Subject.HeaderId,
                Reason: ConsistencyReasons.ValueDiffers);
        }).ToList();
        return Build(ConsistencyProjections.TransferLots, subjects.Count, mismatches);
    }

    /// <summary>
    /// Re-plan every transfer the check lists, oldest first: each from its own date and
    /// place in the walk's order, in a transaction of its own, the way an edit that
    /// changes it re-plans it. A transfer's plan reads only what stands before it, so a
    /// re-plan never disturbs an earlier one; it can change a later one that takes the
    /// lots this one brings, so the check is read again after each. A transfer still
    /// listed after its own re-plan is reported as not repaired, and the repair stops.
    /// </summary>
    private async Task RepairTransferLotsAsync(
        Guid ledgerId, List<ConsistencyMismatch> notRepaired, CancellationToken cancellationToken)
    {
        var investments = new InvestmentTransactionsRepository(_db, _clock);
        var replanned = new HashSet<Guid>();
        while (true)
        {
            var next = (await CheckTransferLotsAsync(ledgerId, cancellationToken).ConfigureAwait(false))
                .AllMismatches.FirstOrDefault();
            if (next is null) return;
            if (!replanned.Add(next.HeaderId!.Value))
            {
                notRepaired.Add(next);
                return;
            }
            var outcome = await investments.ReplanTransferSharesAsync(ledgerId, next.HeaderId!.Value, cancellationToken)
                .ConfigureAwait(false);
            _db.ChangeTracker.Clear();
            if (!outcome.Succeeded)
            {
                notRepaired.Add(next);
                return;
            }
        }
    }
}
