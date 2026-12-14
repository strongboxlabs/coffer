using Microsoft.EntityFrameworkCore;

namespace Coffer.Api.Db;

/// <summary>
/// The background bump of ADR-0125 D6: a write no person drives (a merge of a shared entity,
/// a consistency repair) that changes a field a transaction editor loads and can send back
/// raises the version of every header it changed, once, so an editor open on one is refused
/// when it saves. It checks nothing. Set-based (<c>ExecuteUpdate</c>), for writers that
/// rewrite rows without the change tracker; a writer that holds the tracked header bumps it
/// with <see cref="Entities.TxnHeaderRow.BumpVersion"/> or an <see cref="EditStamp.Background"/>
/// instead.
/// </summary>
/// <remarks>
/// Under the ledger write lock, in the writer's own transaction, after the rows it changed
/// are known: the bump commits or rolls back with the write. One bump per header per
/// operation: ids are de-duplicated here, and a header an operation already bumped another
/// way (a later transfer the operation's re-plan rewrote, <see cref="LaterTransfers.Replanned"/>)
/// is passed as <c>except</c>.
/// </remarks>
internal static class TransactionBackgroundBumps
{
    /// <summary>
    /// Add one to the version of each of <paramref name="headerIds"/> in the ledger, other than
    /// <paramref name="except"/>. Returns how many headers were bumped.
    /// </summary>
    public static async Task<int> BumpAsync(
        AppDbContext db, Guid ledgerId, IEnumerable<Guid> headerIds, CancellationToken cancellationToken,
        IReadOnlySet<Guid>? except = null)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(headerIds);
        var ids = headerIds.Where(id => except is null || !except.Contains(id)).Distinct().ToArray();
        if (ids.Length == 0) return 0;
        var bumped = await db.TxnHeaders
            .Where(h => h.LedgerId == ledgerId && ids.Contains(h.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(h => h.Version, h => h.Version + 1), cancellationToken)
            .ConfigureAwait(false);
        // A reminder's template header is one of these: the reminder editor holds the SERIES'
        // version, not the header's, so the series is bumped with it (ADR-0126 D2 rule (b)).
        await BumpReminderSeriesAsync(db, ledgerId, ids, cancellationToken).ConfigureAwait(false);
        return bumped;
    }

    /// <summary>
    /// Add one to the version of each reminder series whose template header is among
    /// <paramref name="headerIds"/>, once per series however many of its template rows changed.
    /// A merge or a repair that rewrites a template's legs, tags or notes changes what the
    /// reminder editor loads and sends back, and that editor checks the series row only.
    /// <see cref="BumpAsync"/> calls it, so every background writer of headers gets it; a header
    /// that is no template matches no series and bumps nothing. Returns how many series were
    /// bumped.
    /// </summary>
    public static async Task<int> BumpReminderSeriesAsync(
        AppDbContext db, Guid ledgerId, IEnumerable<Guid> headerIds, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(headerIds);
        var ids = headerIds.Distinct().ToArray();
        if (ids.Length == 0) return 0;
        return await db.RecurringTransactions
            .Where(r => r.LedgerId == ledgerId && r.TemplateHeaderId != null && ids.Contains(r.TemplateHeaderId.Value))
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.Version, r => r.Version + 1), cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// The headers with a leg on <paramref name="securityId"/>, read before a merge repoints
    /// them, for <see cref="BumpAsync"/> once it has.
    /// </summary>
    public static async Task<List<Guid>> HeadersOnSecurityAsync(
        AppDbContext db, Guid ledgerId, Guid securityId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        return await db.TxnLegs.AsNoTracking()
            .Where(l => l.LedgerId == ledgerId && l.SecurityId == securityId)
            .Select(l => l.HeaderId)
            .Distinct()
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
    }
}
