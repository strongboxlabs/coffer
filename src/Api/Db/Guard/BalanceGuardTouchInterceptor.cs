using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Diagnostics;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db.Guard;

/// <summary>
/// The balance guard's runtime rule (ADR-0119, C4): a save that changes an input of the
/// guard's frame while no guard is open on the transaction is refused, and one inside a
/// guard is recorded, so the guard can refuse a write that touched a row or a cell its
/// declaration does not name. Registered before the recompute interceptors, on every
/// context the app writes through.
/// </summary>
/// <remarks>
/// <para>The frame's inputs are what the guard's sums read: a header's posted instant,
/// hidden and merged flags and pending flag; a leg's header, account, posting, amount,
/// security and shares; a reconciliation row's status; and any such row added or
/// deleted. A test holds these lists to the guard's own read
/// (<c>BalanceGuardTouchCatalogTests</c>).</para>
/// <para>A reminder's template is in no sum, so its rows are written with no guard (the
/// reminder writers). Under a guard, a template's frame changing is refused: a transaction
/// writer reached a template, which the guard cannot see.</para>
/// <para>Set-based statements (<c>ExecuteUpdate</c>, <c>ExecuteDelete</c>), the database's
/// cascades and database functions reach no interceptor, so nothing records what they
/// touch. The guard's catalog holds each set-based statement that sets a frame field to a
/// guard whose comparison covers every row it can reach: every day of the selection's
/// accounts (<see cref="BalanceEffect.WholeAccounts"/>), or the whole account or security it
/// is keyed by; and each mapped database function and live trigger to the frame columns it
/// writes, through the functions it calls.</para>
/// </remarks>
public sealed class BalanceGuardTouchInterceptor : SaveChangesInterceptor
{
    /// <summary>The header properties the frame reads.</summary>
    internal static readonly IReadOnlySet<string> HeaderFrame = new HashSet<string>(StringComparer.Ordinal)
    {
        nameof(TxnHeaderRow.PostedAt),
        nameof(TxnHeaderRow.IsHidden),
        nameof(TxnHeaderRow.IsMergedInto),
        nameof(TxnHeaderRow.IsPending),
    };

    /// <summary>The leg properties the frame reads.</summary>
    internal static readonly IReadOnlySet<string> LegFrame = new HashSet<string>(StringComparer.Ordinal)
    {
        nameof(TxnLegRow.HeaderId),
        nameof(TxnLegRow.AccountId),
        nameof(TxnLegRow.PostingIndex),
        nameof(TxnLegRow.Amount),
        nameof(TxnLegRow.SecurityId),
        nameof(TxnLegRow.Quantity),
    };

    /// <summary>The reconciliation properties the frame reads.</summary>
    internal static readonly IReadOnlySet<string> ReconFrame = new HashSet<string>(StringComparer.Ordinal)
    {
        nameof(TxnLegReconRow.Status),
    };

    /// <summary>What a refusal of an unguarded save says.</summary>
    internal const string UnguardedDetail =
        "A save changed a transaction's money with no balance guard open (ADR-0119): every writer of transactions opens one.";

    public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
    {
        if (eventData.Context is AppDbContext db) await InspectAsync(db, cancellationToken).ConfigureAwait(false);
        return result;
    }

    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        if (eventData.Context is AppDbContext db) InspectAsync(db, CancellationToken.None).GetAwaiter().GetResult();
        return result;
    }

    private static async Task InspectAsync(AppDbContext db, CancellationToken ct)
    {
        var headers = db.ChangeTracker.Entries<TxnHeaderRow>()
            .Where(e => e.State is EntityState.Added or EntityState.Deleted
                || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && HeaderFrame.Contains(p.Metadata.Name))))
            .ToList();
        var legs = db.ChangeTracker.Entries<TxnLegRow>()
            .Where(e => e.State is EntityState.Added or EntityState.Deleted
                || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && LegFrame.Contains(p.Metadata.Name))))
            .ToList();
        var recons = db.ChangeTracker.Entries<TxnLegReconRow>()
            .Where(e => e.State is EntityState.Added or EntityState.Deleted
                || (e.State == EntityState.Modified && e.Properties.Any(p => p.IsModified && ReconFrame.Contains(p.Metadata.Name))))
            .ToList();
        if (headers.Count == 0 && legs.Count == 0 && recons.Count == 0) return;

        var touches = await TouchesAsync(db, headers, legs, recons, ct).ConfigureAwait(false);
        var guard = db.ActiveBalanceGuard;
        if (guard is null)
        {
            if (touches.Any(t => !t.Template)) throw new InvalidOperationException(UnguardedDetail);
            return;
        }
        var templates = touches.Where(t => t.Template).Select(t => t.Touch.HeaderId.ToString()).Distinct().ToList();
        if (templates.Count > 0)
            throw new BalanceGuardViolation(guard.Writer, guard.LedgerId, guard.Effect.ToString(),
                "a reminder's template changed under a balance guard", templates);
        guard.Record(touches.Select(t => t.Touch));
    }

    private sealed record HeaderFacts(DateOnly? OldDay, DateOnly? NewDay, bool Template);

    private static async Task<List<(BalanceTouch Touch, bool Template)>> TouchesAsync(
        AppDbContext db,
        List<EntityEntry<TxnHeaderRow>> headers,
        List<EntityEntry<TxnLegRow>> legs,
        List<EntityEntry<TxnLegReconRow>> recons,
        CancellationToken ct)
    {
        // The facts of every header involved: tracked ones from the tracker (old and new
        // posted day), the rest from the store.
        var facts = new Dictionary<Guid, HeaderFacts>();
        // Every tracked header the save adds, read once: a save of thousands of rows (a file
        // import) asks of every leg whether its header is new.
        var addedHeaders = new HashSet<Guid>();
        foreach (var e in db.ChangeTracker.Entries<TxnHeaderRow>())
        {
            if (e.State == EntityState.Added) addedHeaders.Add(e.Entity.Id);
            var oldDay = e.State == EntityState.Added ? (DateOnly?)null
                : HeaderDates.UtcDay((DateTime)e.OriginalValues[nameof(TxnHeaderRow.PostedAt)]!);
            var newDay = e.State == EntityState.Deleted ? (DateOnly?)null : HeaderDates.UtcDay(e.Entity.PostedAt);
            facts[e.Entity.Id] = new HeaderFacts(oldDay, newDay, e.Entity.IsRecurringTemplate);
        }

        // The leg each reconciliation row belongs to: tracked, or from the store.
        var reconLegIds = recons.Select(r => r.Entity.LegId).Distinct().ToList();
        var trackedLegs = db.ChangeTracker.Entries<TxnLegRow>().ToDictionary(e => e.Entity.Id, e => e.Entity);
        var reconLegs = new Dictionary<Guid, (Guid HeaderId, Guid AccountId, Guid? SecurityId, decimal? Quantity)>();
        foreach (var id in reconLegIds.Where(trackedLegs.ContainsKey))
        {
            var l = trackedLegs[id];
            reconLegs[id] = (l.HeaderId, l.AccountId, l.SecurityId, l.Quantity);
        }
        var untrackedRecon = reconLegIds.Where(id => !reconLegs.ContainsKey(id)).ToList();
        if (untrackedRecon.Count > 0)
        {
            foreach (var l in await db.TxnLegs.AsNoTracking().Where(l => untrackedRecon.Contains(l.Id))
                         .Select(l => new { l.Id, l.HeaderId, l.AccountId, l.SecurityId, l.Quantity })
                         .ToListAsync(ct).ConfigureAwait(false))
                reconLegs[l.Id] = (l.HeaderId, l.AccountId, l.SecurityId, l.Quantity);
        }

        var needed = legs.SelectMany(e => new[]
            {
                (Guid)e.OriginalValues[nameof(TxnLegRow.HeaderId)]!,
                e.Entity.HeaderId,
            })
            .Concat(reconLegs.Values.Select(v => v.HeaderId))
            .Where(id => !facts.ContainsKey(id))
            .Distinct()
            .ToList();
        if (needed.Count > 0)
        {
            foreach (var h in await db.TxnHeaders.AsNoTracking().Where(h => needed.Contains(h.Id))
                         .Select(h => new { h.Id, h.PostedAt, h.IsRecurringTemplate })
                         .ToListAsync(ct).ConfigureAwait(false))
            {
                var day = HeaderDates.UtcDay(h.PostedAt);
                facts[h.Id] = new HeaderFacts(day, day, h.IsRecurringTemplate);
            }
        }

        // The stored legs of every header whose own change moves them: a delete takes them
        // with it (the cascade), a date or flag change moves or re-counts them.
        var movedHeaders = headers.Where(e => e.State != EntityState.Added).Select(e => e.Entity.Id).ToList();
        var storedLegs = movedHeaders.Count == 0
            ? []
            : await db.TxnLegs.AsNoTracking().Where(l => movedHeaders.Contains(l.HeaderId))
                .Select(l => new { l.HeaderId, l.AccountId, l.SecurityId, l.Quantity })
                .ToListAsync(ct).ConfigureAwait(false);

        static Guid? Sec(Guid? security, decimal? quantity) => security is not null && quantity is not null ? security : null;

        // Built once: every header asks which stored legs it moves.
        var storedByHeader = storedLegs.ToLookup(l => l.HeaderId);

        var touches = new List<(BalanceTouch, bool)>();
        foreach (var e in headers)
        {
            var f = facts[e.Entity.Id];
            var cells = new List<(Guid, Guid?, DateOnly)>();
            foreach (var l in storedByHeader[e.Entity.Id])
            {
                if (f.OldDay is { } o) cells.Add((l.AccountId, Sec(l.SecurityId, l.Quantity), o));
                if (f.NewDay is { } n && n != f.OldDay) cells.Add((l.AccountId, Sec(l.SecurityId, l.Quantity), n));
            }
            touches.Add((new BalanceTouch(e.Entity.Id, e.State == EntityState.Added, cells), f.Template));
        }
        foreach (var e in legs)
        {
            var cells = new List<(Guid, Guid?, DateOnly)>();
            var oldHeader = (Guid)e.OriginalValues[nameof(TxnLegRow.HeaderId)]!;
            if (e.State != EntityState.Added && facts.TryGetValue(oldHeader, out var of) && of.OldDay is { } od)
                cells.Add(((Guid)e.OriginalValues[nameof(TxnLegRow.AccountId)]!,
                    Sec((Guid?)e.OriginalValues[nameof(TxnLegRow.SecurityId)], (decimal?)e.OriginalValues[nameof(TxnLegRow.Quantity)]), od));
            if (e.State != EntityState.Deleted && facts.TryGetValue(e.Entity.HeaderId, out var nf) && nf.NewDay is { } nd)
                cells.Add((e.Entity.AccountId, Sec(e.Entity.SecurityId, e.Entity.Quantity), nd));
            var template = facts.TryGetValue(e.Entity.HeaderId, out var hf) && hf.Template;
            var added = e.State == EntityState.Added && addedHeaders.Contains(e.Entity.HeaderId);
            touches.Add((new BalanceTouch(e.Entity.HeaderId, added, cells), template));
        }
        foreach (var e in recons)
        {
            if (!reconLegs.TryGetValue(e.Entity.LegId, out var leg)) continue;
            var f = facts.GetValueOrDefault(leg.HeaderId);
            var cells = new List<(Guid, Guid?, DateOnly)>();
            var onDay = f?.NewDay ?? f?.OldDay;
            if (onDay is { } day) cells.Add((leg.AccountId, Sec(leg.SecurityId, leg.Quantity), day));
            touches.Add((new BalanceTouch(leg.HeaderId, false, cells), f?.Template ?? false));
        }
        return touches;
    }
}
