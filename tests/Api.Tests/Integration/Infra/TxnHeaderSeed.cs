using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Guard;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// Adding a header a test builds through the <see cref="TxnHeaderRow"/> factories, with
/// its <c>created_at</c> pinned.
/// </summary>
/// <remarks>
/// The factories are the only way to build a header (migration 263), and they leave
/// <c>created_at</c> to the column default, as every writer does. Tests that pin it —
/// so a timestamp predicate cannot race the container's clock — set it on the tracked
/// entry instead of on the object.
/// </remarks>
internal static class TxnHeaderSeed
{
    public static void AddHeader(this AppDbContext db, TxnHeaderRow header, DateTime? createdAt = null)
    {
        var entry = db.TxnHeaders.Add(header);
        if (createdAt is { } at) entry.Property(h => h.CreatedAt).CurrentValue = at;
    }

    /// <summary>
    /// Save <paramref name="db"/>'s pending changes in a transaction that takes
    /// <paramref name="ledgerId"/>'s write lock first (migration 275), as every writer that
    /// can recompute does, and commit it. Returns what <c>SaveChangesAsync</c> returned.
    /// </summary>
    /// <remarks>
    /// <para>A save whose interceptors recompute balances or holdings is refused without the
    /// lock: the recompute functions take it, and refuse a transaction that wrote before
    /// taking it. Inside a transaction the caller opened, the lock is taken in that
    /// transaction (it must be the first statement there too) and the caller commits.</para>
    /// <para>It opens no balance guard. On a context wired as production's (a request or
    /// service context), which carries the balance guard's touch interceptor, a save that
    /// changes a transaction's money with no guard open is refused (ADR-0119): there, save
    /// through <see cref="SaveCreatedUnderGuardAsync"/> or
    /// <see cref="SaveUncheckedUnderGuardAsync"/>. This one serves contexts built with the
    /// recompute interceptors alone.</para>
    /// </remarks>
    public static async Task<int> SaveChangesUnderLedgerLockAsync(
        this AppDbContext db, Guid ledgerId, CancellationToken cancellationToken = default)
    {
        var saved = 0;
        await db.SeedUnderLedgerLockAsync(
            ledgerId, async () => saved = await db.SaveChangesAsync(cancellationToken), cancellationToken);
        return saved;
    }

    /// <summary>
    /// Run <paramref name="seed"/> (raw SQL, explicit recompute calls, saves) in a
    /// transaction that takes <paramref name="ledgerId"/>'s write lock first, and commit it;
    /// inside a transaction the caller opened, take the lock there and leave the commit to
    /// the caller.
    /// </summary>
    /// <remarks>It opens no balance guard, so an EF save in <paramref name="seed"/> on a
    /// context wired as production's is refused (see
    /// <see cref="SaveChangesUnderLedgerLockAsync"/>).</remarks>
    public static async Task SeedUnderLedgerLockAsync(
        this AppDbContext db, Guid ledgerId, Func<Task> seed, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(seed);
        await using var write = await db.BeginLedgerWriteAsync(ledgerId, cancellationToken);
        await seed();
        await write.CommitAsync(cancellationToken);
    }

    /// <summary>
    /// Open a write on <paramref name="db"/> as every writer of transactions opens one
    /// (ADR-0119): <paramref name="ledgerId"/>'s write lock first, as the transaction's
    /// first statement, then the balance guard, with <paramref name="writer"/>'s declaration
    /// <paramref name="effect"/>, before anything is written. A writer called inside it
    /// joins it, as it joins a reminder fire's or an import's.
    /// </summary>
    /// <remarks>The caller saves, then commits through
    /// <see cref="GuardedLedgerWrite.CommitAsync"/>, which verifies the guard first;
    /// disposal rolls back a write not committed. Inside a transaction the caller opened,
    /// the guard must already be open there (a joined writer's caller opens it), or this
    /// is refused.</remarks>
    public static async Task<GuardedLedgerWrite> BeginGuardedWriteAsync(
        this AppDbContext db, Guid ledgerId, BalanceWriter writer, BalanceEffect effect, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(effect);
        var write = await db.BeginLedgerWriteAsync(ledgerId, ct);
        try
        {
            return new GuardedLedgerWrite(write, await db.BeginBalanceGuardAsync(write, ledgerId, writer, effect, ct));
        }
        catch
        {
            await write.DisposeAsync();
            throw;
        }
    }

    /// <summary>
    /// <see cref="BeginGuardedWriteAsync"/> with a create's declaration: up to
    /// <paramref name="inserts"/> new transactions, and nothing that exists touched
    /// (<see cref="BalanceWriter.Create"/>, <see cref="BalanceEffect.Inserts"/>), as every
    /// create path declares.
    /// </summary>
    public static Task<GuardedLedgerWrite> BeginCreateWriteAsync(
        this AppDbContext db, Guid ledgerId, int inserts = 1, CancellationToken ct = default) =>
        db.BeginGuardedWriteAsync(ledgerId, BalanceWriter.Create, BalanceEffect.Inserts(inserts), ct);

    /// <summary>
    /// <see cref="BeginCreateWriteAsync"/> for a test that calls the app's investment writer
    /// inside it: the create's declaration, plus the later transfers of every position of the
    /// ledger, found from each position's start, as a caller's guard must declare when a
    /// write it joins changes a holdings position (ADR-0119 D13). The joined writer finds
    /// nothing itself; <see cref="GuardedLedgerWrite.CommitAsync"/> re-plans the set before
    /// it verifies.
    /// </summary>
    public static async Task<GuardedLedgerWrite> BeginTradeWriteAsync(
        this AppDbContext db, Guid ledgerId, int inserts = 1, CancellationToken ct = default)
    {
        var write = await db.BeginLedgerWriteAsync(ledgerId, ct);
        try
        {
            var holdings = await db.Accounts.AsNoTracking()
                .Where(a => a.LedgerId == ledgerId && a.HoldingsAccountId != null)
                .Select(a => a.HoldingsAccountId!.Value)
                .Distinct()
                .ToListAsync(ct);
            var later = await LaterTransfers.FindAsync(db, TimeProvider.System, ledgerId,
                await WalkPlaces.OfPositionsFromStartAsync(db, ledgerId, holdings, null, ct), null, null, ct);
            var guard = await db.BeginBalanceGuardAsync(write, ledgerId, BalanceWriter.Create,
                BalanceEffect.Inserts(inserts) + later.Effect, ct);
            return new GuardedLedgerWrite(write, guard, later);
        }
        catch
        {
            await write.DisposeAsync();
            throw;
        }
    }

    /// <summary>
    /// Save <paramref name="db"/>'s pending changes, which add transactions and touch
    /// nothing that exists, under a create's guard (<see cref="BeginCreateWriteAsync"/>,
    /// with the count of headers the save adds), and commit them. Returns what
    /// <c>SaveChangesAsync</c> returned.
    /// </summary>
    /// <remarks>A save that changes a stored transaction's money is refused by the guard, and
    /// one that adds no transaction fails here: open the declaration the app's writer of that
    /// change makes (<see cref="BeginGuardedWriteAsync"/>), or, when no declaration isolates
    /// the test's subject, save through <see cref="SaveUncheckedUnderGuardAsync"/> and say
    /// why.</remarks>
    public static async Task<int> SaveCreatedUnderGuardAsync(
        this AppDbContext db, Guid ledgerId, CancellationToken ct = default)
    {
        var inserts = db.ChangeTracker.Entries<TxnHeaderRow>().Count(e => e.State == EntityState.Added);
        Assert.True(inserts > 0, "The save adds no transaction: declare what it changes, or save it through SaveUncheckedUnderGuardAsync and say why.");
        await using var write = await db.BeginCreateWriteAsync(ledgerId, inserts, ct);
        var saved = await db.SaveChangesAsync(ct);
        await write.CommitAsync(ct);
        return saved;
    }

    /// <summary>
    /// Save <paramref name="db"/>'s pending changes under a fixture's guard that compares
    /// nothing (<see cref="BalanceWriter.Fixture"/>, <see cref="BalanceEffect.Unchecked"/>
    /// with <paramref name="reason"/>), and commit them. Returns what
    /// <c>SaveChangesAsync</c> returned.
    /// </summary>
    /// <remarks>For a save whose subject is not a writer's declaration (an interceptor, the
    /// lock order) and that changes what no create declares. The save is left out of the
    /// whole-ledger backstop; later guarded writes in the test are still compared.</remarks>
    public static async Task<int> SaveUncheckedUnderGuardAsync(
        this AppDbContext db, Guid ledgerId, string reason, CancellationToken ct = default)
    {
        await using var write = await db.BeginGuardedWriteAsync(
            ledgerId, BalanceWriter.Fixture, BalanceEffect.Unchecked(reason), ct);
        var saved = await db.SaveChangesAsync(ct);
        await write.CommitAsync(ct);
        return saved;
    }

    /// <summary>
    /// A header with no legs, written immediately as SQL: it names no account, so its
    /// originating account is NULL (mig 263) — the one state the factories, which every
    /// writer goes through, cannot build. For tests whose subject is the header alone.
    /// </summary>
    public static Task InsertLeglessHeaderAsync(
        AppDbContext db, Guid id, Guid ledgerId, string? externalId, string payee, string? memo,
        DateTime postedAt, bool isTemplate, Guid? seriesId = null, DateOnly? occurrenceDate = null) =>
        db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO txn_headers (id, ledger_id, origin, external_id, payee, memo, posted_at,
                                     is_recurring_template, recurring_transaction_id, occurrence_date,
                                     originating_account_id)
            VALUES ({id}, {ledgerId}, 'manual', {externalId}, {payee}, {memo}, {postedAt},
                    {isTemplate}, {seriesId}, {occurrenceDate}, NULL)
            """);
}

/// <summary>
/// A test's write held under the ledger write lock and a balance guard
/// (<see cref="TxnHeaderSeed.BeginGuardedWriteAsync"/>): what a writer of transactions holds
/// between its lock and its commit (ADR-0119).
/// </summary>
internal sealed class GuardedLedgerWrite : IAsyncDisposable
{
    private readonly LedgerWriteScope _write;
    private readonly BalanceGuardHandle _guard;
    private readonly LaterTransfers? _later;

    internal GuardedLedgerWrite(LedgerWriteScope write, BalanceGuardHandle guard, LaterTransfers? later = null)
    {
        _write = write;
        _guard = guard;
        _later = later;
    }

    /// <summary>Re-plan the later transfers the write declared, if any, verify the guard,
    /// then commit the transaction the lock opened. A write the guard refuses throws
    /// <see cref="BalanceGuardViolation"/> and is not committed; inside a caller's
    /// transaction, both are the caller's.</summary>
    public async Task CommitAsync(CancellationToken ct = default)
    {
        if (_later is not null && await _later.ReplanAsync(ct) is { } refused) throw LaterTransfers.Refused(refused);
        await _guard.VerifyAsync(ct);
        await _write.CommitAsync(ct);
    }

    /// <summary>Roll back the transaction the lock opened unless it was committed, and end
    /// its guard.</summary>
    public ValueTask DisposeAsync() => _write.DisposeAsync();
}
