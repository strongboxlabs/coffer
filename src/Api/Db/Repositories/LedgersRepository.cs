using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// API-side gateway to <c>ledgers</c> + <c>user_ledger_grants</c>.
/// Reads go through the <c>user_visible_ledgers</c> view introduced in
/// migration 014 (with <c>security_invoker = true</c> after migration
/// 017 so RLS on its underlying tables applies); per-user scoping is
/// one SQL predicate, not a join that endpoint code has to remember to
/// write.
/// </summary>
/// <remarks>
/// <see cref="CreateWithOwnerAsync"/> uses the service-role factory:
/// the ledger INSERT and the grant INSERT happen across an RLS
/// boundary (the new ledger.id isn't in the user's grant set yet at
/// the moment the WITH CHECK on <c>ledgers_per_user</c> would fire),
/// so the authenticated endpoint escalates this single write to
/// coffer_service. The caller's user-id is supplied explicitly so the
/// grant is minted for the right user.
/// </remarks>
public sealed class LedgersRepository
{
    private readonly AppDbContext _db;
    private readonly ServiceDbContextFactory _serviceFactory;
    private readonly Crypto.LedgerKeyService _ledgerKeys;
    private readonly TimeProvider _clock;

    public LedgersRepository(
        AppDbContext db,
        ServiceDbContextFactory serviceFactory,
        Crypto.LedgerKeyService ledgerKeys,
        TimeProvider clock)
    {
        _db = db;
        _serviceFactory = serviceFactory;
        _ledgerKeys = ledgerKeys;
        _clock = clock;
    }

    /// <summary>
    /// Every ledger the user has any grant on, keyed by id. Backed by
    /// the <c>user_visible_ledgers</c> view; security_invoker means the
    /// view runs with the caller's permissions and the underlying RLS
    /// policies on <c>user_ledger_grants</c> + <c>ledgers</c> apply.
    /// </summary>
    public async Task<IReadOnlyList<LedgerSummary>> GetVisibleAsync(
        Guid userId, CancellationToken cancellationToken = default) =>
        await (
            from v in _db.UserVisibleLedgers
            join l in _db.Ledgers on v.LedgerId equals l.Id
            where v.UserId == userId
            orderby v.LedgerName, v.LedgerId
            select new LedgerSummary(v.LedgerId, v.LedgerName, v.Role, l.CurrencyCode))
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

    /// <summary>
    /// Look up one ledger only if the user has a grant. Returns null
    /// when the user can't see it (or it doesn't exist) — same
    /// contract RLS itself enforces.
    /// </summary>
    public async Task<LedgerSummary?> GetVisibleByIdAsync(
        Guid userId, Guid ledgerId, CancellationToken cancellationToken = default) =>
        await (
            from v in _db.UserVisibleLedgers
            join l in _db.Ledgers on v.LedgerId equals l.Id
            where v.UserId == userId && v.LedgerId == ledgerId
            select new LedgerSummary(v.LedgerId, v.LedgerName, v.Role, l.CurrencyCode))
            .FirstOrDefaultAsync(cancellationToken)
            .ConfigureAwait(false);

    /// <summary>
    /// Create a ledger and grant the supplied user <c>owner</c> in one
    /// transaction. Runs as coffer_service: <c>ledgers</c> and
    /// <c>user_ledger_grants</c> are SELECT-only for coffer_app under
    /// migration 017, and the deferred ≥1-owner trigger checks the
    /// pair at COMMIT — neither the ledger insert nor the grant
    /// insert would otherwise satisfy a WITH CHECK predicate while
    /// the other hasn't landed yet.
    /// </summary>
    /// <param name="currencyCode">The reporting currency (ADR-0114 D7), already in
    /// <see cref="Quotes.CurrencyCodes"/>' stored form; USD when omitted.</param>
    public async Task<LedgerSummary> CreateWithOwnerAsync(
        Guid userId, string name, string currencyCode = DisplayCurrency.Fallback,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        RequireStoredCurrency(currencyCode);

        // Held until the ledger and its wrapped LEK are committed (FU-078).
        using var sealing = _ledgerKeys.EnterSealing();
        await using var db = _serviceFactory.Create();
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken)
                                                          .ConfigureAwait(false);

        // Freshly-generated LEK wrapped under the current master KEK
        // (ADR-0026). Persisted in the same transaction as the ledger
        // + grant so a partial commit can't leave a ledger without
        // its crypto material.
        var ledger = new LedgerRow
        {
            Id = Guid.NewGuid(),
            Name = name,
            WrappedLek = _ledgerKeys.CreateWrappedLek(),
            LekKekId = _ledgerKeys.CurrentKekId,
            LekCreatedAt = _clock.GetUtcNow().UtcDateTime,
            CurrencyCode = currencyCode,
        };
        db.Ledgers.Add(ledger);

        var grant = new UserLedgerGrantRow
        {
            UserId = userId,
            LedgerId = ledger.Id,
            Role = "owner",
        };
        db.UserLedgerGrants.Add(grant);

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);

        return new LedgerSummary(ledger.Id, ledger.Name, "owner", ledger.CurrencyCode);
    }

    /// <summary>
    /// Set a ledger's reporting currency (ADR-0114 D7). Service role, as a rename is; the
    /// endpoint has already verified the caller is an <c>owner</c>. Returns whether the
    /// code changed.
    /// </summary>
    /// <remarks>
    /// The ledger write lock (migration 275) is taken first. A budget target stamps the
    /// reporting currency it reads (ADR-0114 D12) under the same lock
    /// (<see cref="BudgetTargetsRepository"/>), so a target written beside this change
    /// either commits before it, in the old code, or waits for it and reads the new one:
    /// none is stamped with a code that was already replaced when it committed. A wait past
    /// the lock's bound throws <see cref="LedgerWriteBusyException"/>, answered as the busy
    /// refusal, with nothing changed.
    /// </remarks>
    /// <param name="currencyCode">Already in <see cref="Quotes.CurrencyCodes"/>' stored form.</param>
    public async Task<bool> SetReportingCurrencyAsync(
        Guid ledgerId, string currencyCode, CancellationToken cancellationToken = default)
    {
        RequireStoredCurrency(currencyCode);
        await using var db = _serviceFactory.Create();
        await using var write = await db.BeginLedgerWriteAsync(ledgerId, cancellationToken)
                                        .ConfigureAwait(false);
        var changed = await db.Ledgers
            .Where(l => l.Id == ledgerId && l.CurrencyCode != currencyCode)
            .ExecuteUpdateAsync(s => s.SetProperty(l => l.CurrencyCode, currencyCode), cancellationToken)
            .ConfigureAwait(false);
        await write.CommitAsync(cancellationToken).ConfigureAwait(false);
        return changed > 0;
    }

    private static void RequireStoredCurrency(string currencyCode)
    {
        if (!Quotes.CurrencyCodes.TryNormalize(currencyCode, out var normal)
            || !string.Equals(normal, currencyCode, StringComparison.Ordinal))
            throw new ArgumentException($"'{currencyCode}' is not a currency code in stored form.", nameof(currencyCode));
    }

    /// <summary>
    /// Rename a ledger. Service role — same rationale as
    /// <see cref="CreateWithOwnerAsync"/> (coffer_app can't UPDATE
    /// <c>ledgers</c> under migration 017). The caller (endpoint) must
    /// have already verified the user is an <c>owner</c> of the ledger.
    /// </summary>
    public async Task RenameAsync(
        Guid ledgerId, string name, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        await using var db = _serviceFactory.Create();
        await db.Ledgers
            .Where(l => l.Id == ledgerId)
            .ExecuteUpdateAsync(s => s.SetProperty(l => l.Name, name), cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// Delete a ledger and its entire footprint via the
    /// <c>ledger_delete</c> TVF (migration 141) — a complete, FK-ordered
    /// wipe in one transaction. Service role (the wipe spans every
    /// ledger-scoped table + the <c>ledgers</c> row, across RLS). The
    /// caller (endpoint) must have already verified the user is an
    /// <c>owner</c>. Destructive + irreversible.
    /// </summary>
    /// <remarks>
    /// The wipe takes the ledger write lock (migration 275) as its transaction's first
    /// statement. It deletes every row of the ledger, so a write in flight that holds the
    /// lock and rows the wipe reaches, and then needs a row the wipe has already deleted or
    /// locked, would otherwise wait for it while it waited for that write. With the lock
    /// first, the wipe waits for the write in flight to commit, and a write that starts
    /// after it waits for the wipe and then finds the ledger gone. A wait past the lock's
    /// bound throws <see cref="LedgerWriteBusyException"/>, answered as the busy refusal,
    /// with nothing deleted.
    /// </remarks>
    public async Task DeleteAsync(
        Guid ledgerId, CancellationToken cancellationToken = default)
    {
        await using var db = _serviceFactory.Create();
        await using var write = await db.BeginLedgerWriteAsync(ledgerId, cancellationToken)
                                        .ConfigureAwait(false);
        await db.LedgerDelete(ledgerId)
            .Select(r => r.LedgerId)
            .SingleAsync(cancellationToken)
            .ConfigureAwait(false);
        await write.CommitAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Wrap a LEK for every ledger that still has none. Returns how many rows
    /// were given one.
    /// </summary>
    /// <remarks>
    /// <para><c>wrapped_lek</c> is nullable (migration 035), and no migration can
    /// backfill it and set NOT NULL, because wrapping a LEK needs the master KEK
    /// and SQL does not have it. So the backfill has to
    /// live here, in the process that holds the key, and the constraint can
    /// only follow in a LATER release — migrations run before this code on the
    /// same boot, so a NOT NULL added today would fail on the very rows it is
    /// waiting for.</para>
    ///
    /// <para>WHERE THE NULLS COME FROM.
    /// <see cref="CreateWithOwnerAsync"/> has wrapped a LEK in the ledger's own
    /// INSERT since ADR-0026, so nothing the API's own repositories create is
    /// ever NULL. The gap is the Moneydance import: the importer library writes
    /// through its own Dapper repository, which inserts <c>ledgers (id, name)</c>
    /// directly and has no access to the master KEK, so every ledger an import
    /// creates starts without one. Migration-seeded ledgers (014, 055) are the
    /// same shape.</para>
    ///
    /// <para>Idempotent, and safe to run on every boot: the conditional UPDATE
    /// matches only NULL rows, so a second run touches nothing.</para>
    ///
    /// <para>AND THE COLUMN STAYS NULLABLE. Migration 035's promised NOT NULL is
    /// not deferred here, it is declined. ADR-0088 removed the seeded default
    /// ledger, so a Moneydance import into a fresh install has to CREATE its
    /// ledger, and the importer library cannot supply a wrapped LEK — it has no
    /// access to the master KEK. A NOT NULL would therefore not be waiting on
    /// legacy rows; it would reject the import. The only way to satisfy it is to
    /// hand the master key to the importer, which trades a real widening of the
    /// key's blast radius for a constraint.
    /// This backfill is the resolution instead: the window where a ledger lacks
    /// a LEK is bounded by the next boot, and nothing can seal a secret for it
    /// in the meantime without going through the lazy path below.</para>
    /// </remarks>
    public async Task<int> BackfillMissingWrappedLeksAsync(
        Crypto.LedgerKeyService ledgerKeys,
        CancellationToken cancellationToken = default)
    {
        await using var db = _serviceFactory.Create();

        var ledgerIds = await db.Ledgers
            .AsNoTracking()
            .Where(l => l.WrappedLek == null)
            .Select(l => l.Id)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var wrapped = 0;
        foreach (var ledgerId in ledgerIds)
        {
            // One fresh LEK per ledger — never a shared key. Conditional on
            // still-NULL so a concurrent EnsureWrappedLekAsync cannot be
            // overwritten: whoever lands first owns it.
            using var sealing = ledgerKeys.EnterSealing();   // FU-078
            var freshWrapped = ledgerKeys.CreateWrappedLek();
            var now = _clock.GetUtcNow().UtcDateTime;
            var touched = await db.Ledgers
                .Where(l => l.Id == ledgerId && l.WrappedLek == null)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(l => l.WrappedLek, freshWrapped)
                    .SetProperty(l => l.LekKekId, ledgerKeys.CurrentKekId)
                    .SetProperty(l => l.LekCreatedAt, now),
                    cancellationToken)
                .ConfigureAwait(false);
            wrapped += touched;
        }

        return wrapped;
    }

    /// <summary>
    /// Lazy LEK backfill (ADR-0026 follow-through). Returns the
    /// ledger's wrapped LEK, generating one if the row pre-dates
    /// migration 035 and still carries NULL. Atomic against
    /// concurrent callers via a conditional UPDATE — whichever
    /// caller wins the race owns the LEK and subsequent callers
    /// read the surviving value.
    ///
    /// <para>Still needed alongside
    /// <see cref="BackfillMissingWrappedLeksAsync"/>: an importer run can
    /// create a ledger while the API is already up, so a NULL can appear
    /// between boots.</para>
    /// </summary>
    /// <returns>The wrapped LEK bytes, or null if the ledger row
    /// itself doesn't exist (caller should have already passed a
    /// ledger-grant check).</returns>
    public async Task<byte[]?> EnsureWrappedLekAsync(
        Guid ledgerId,
        Crypto.LedgerKeyService ledgerKeys,
        CancellationToken cancellationToken = default)
    {
        // Service role: the row UPDATE crosses coffer_app's RLS WITH
        // CHECK on `ledgers` (the user has a grant but can't
        // generally mutate the row), and master-KEK material lives
        // in this process anyway — no privilege gain.
        await using var db = _serviceFactory.Create();

        var existing = await db.Ledgers
            .AsNoTracking()
            .Where(l => l.Id == ledgerId)
            .Select(l => l.WrappedLek)
            .FirstOrDefaultAsync(cancellationToken)
            .ConfigureAwait(false);
        if (existing is not null) return existing;

        // Generate + try-conditional-UPDATE. ExecuteUpdate with a
        // WHERE wrapped_lek IS NULL clause is atomic at the SQL
        // level — Postgres serialises concurrent updates on the
        // same row and the second one matches zero rows.
        using var sealing = ledgerKeys.EnterSealing();   // FU-078
        var freshWrapped = ledgerKeys.CreateWrappedLek();
        var kekId = ledgerKeys.CurrentKekId;
        var now = _clock.GetUtcNow().UtcDateTime;

        var rowsTouched = await db.Ledgers
            .Where(l => l.Id == ledgerId && l.WrappedLek == null)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(l => l.WrappedLek, freshWrapped)
                .SetProperty(l => l.LekKekId, kekId)
                .SetProperty(l => l.LekCreatedAt, now),
                cancellationToken)
            .ConfigureAwait(false);

        if (rowsTouched == 1) return freshWrapped;

        // Either the ledger row vanished (race with delete — rare,
        // returns null) or another concurrent caller backfilled
        // first. Re-read to get the surviving value.
        return await db.Ledgers
            .AsNoTracking()
            .Where(l => l.Id == ledgerId)
            .Select(l => l.WrappedLek)
            .FirstOrDefaultAsync(cancellationToken)
            .ConfigureAwait(false);
    }

    // ── Membership management (ADR-0083) ──────────────────────────────────────
    // user_ledger_grants is SELECT-only + self-scoped for coffer_app (mig 017), so
    // listing ALL members and mutating grants both run as the service role. The
    // endpoint gates authority first: listing = any member (read), role/remove =
    // owner (AsLedgerOwner). The ≥1-owner invariant (ADR-0020 / ADR-0083 D4) is
    // enforced here in API code (its DB trigger was dropped in mig 087 / ADR-0032).

    private static readonly string[] GrantRoles = ["owner", "editor", "viewer"];

    /// <summary>Outcome of a member role/remove mutation.</summary>
    /// <remarks><see cref="Unchanged"/>: the member already had that role, so nothing was
    /// written — and nothing is audited.</remarks>
    public enum MemberChangeResult { Ok, Unchanged, InvalidRole, NotAMember, LastOwner, SystemUser }

    /// <summary>Every HUMAN member of the ledger with their role (service role — the
    /// caller's membership is verified by the endpoint's read gate). The synthetic system
    /// service identity holds an owner grant for service-role flows but is NOT a
    /// manageable member, so it's hidden here.</summary>
    public async Task<IReadOnlyList<LedgerMember>> ListMembersAsync(
        Guid ledgerId, CancellationToken cancellationToken = default)
    {
        await using var db = _serviceFactory.Create();
        return await (
            from g in db.UserLedgerGrants
            join u in db.Users on g.UserId equals u.Id
            where g.LedgerId == ledgerId && g.UserId != UserRow.SystemUserId
            orderby u.DisplayName
            select new LedgerMember(g.UserId, u.DisplayName, u.Username, g.Role))
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>Change an existing member's role. Rejects an unknown role, a non-member
    /// (invite them first), and demoting the ledger's last owner.</summary>
    /// <remarks>Counted and changed in one SERIALIZABLE transaction (FU-090): two owners
    /// demoting each other at once each counted two owners and left none.</remarks>
    public Task<MemberChangeResult> SetMemberRoleAsync(
        Guid ledgerId, Guid userId, string role, CancellationToken cancellationToken = default)
    {
        if (userId == UserRow.SystemUserId) return Task.FromResult(MemberChangeResult.SystemUser);
        if (!GrantRoles.Contains(role)) return Task.FromResult(MemberChangeResult.InvalidRole);

        return SerializableTransaction.RunAsync(_serviceFactory, async (db, ct) =>
        {
            var current = await db.UserLedgerGrants.AsNoTracking()
                .Where(g => g.LedgerId == ledgerId && g.UserId == userId)
                .Select(g => g.Role)
                .FirstOrDefaultAsync(ct)
                .ConfigureAwait(false);
            if (current is null) return MemberChangeResult.NotAMember;
            if (current == role) return MemberChangeResult.Unchanged;

            if (current == "owner" && role != "owner"
                && await HumanOwnerCountAsync(db, ledgerId, ct).ConfigureAwait(false) <= 1)
                return MemberChangeResult.LastOwner;

            await db.UserLedgerGrants
                .Where(g => g.LedgerId == ledgerId && g.UserId == userId)
                .ExecuteUpdateAsync(s => s.SetProperty(g => g.Role, role), ct)
                .ConfigureAwait(false);
            return MemberChangeResult.Ok;
        }, cancellationToken);
    }

    /// <summary>Remove a member's grant, and hand over their saved reports on the ledger.
    /// Rejects removing the ledger's last owner.</summary>
    /// <param name="removedBy">The owner removing them, who inherits their shared reports;
    /// when that is the member themselves, the ledger's longest-standing other human owner
    /// does.</param>
    /// <remarks>
    /// <para>One SERIALIZABLE transaction, like <see cref="SetMemberRoleAsync"/>.</para>
    /// <para>The saved reports (ADR-0104 D3): only an owner may write a saved report, so a
    /// removed member's shared reports would stay visible to everyone with nobody able to
    /// rename or delete them. <c>saved_reports_hand_over</c> (migration 306) passes them to
    /// the heir, renamed where the heir already uses the name, and deletes the member's
    /// private reports and their pins on the ledger. In the same transaction, after the
    /// grant goes (it refuses while the member still holds one), so a removal never
    /// commits without it.</para>
    /// </remarks>
    public Task<MemberChangeResult> RemoveMemberAsync(
        Guid ledgerId, Guid userId, Guid removedBy, CancellationToken cancellationToken = default)
    {
        if (userId == UserRow.SystemUserId) return Task.FromResult(MemberChangeResult.SystemUser);

        return SerializableTransaction.RunAsync(_serviceFactory, async (db, ct) =>
        {
            var grant = await db.UserLedgerGrants
                .FirstOrDefaultAsync(g => g.LedgerId == ledgerId && g.UserId == userId, ct)
                .ConfigureAwait(false);
            if (grant is null) return MemberChangeResult.NotAMember;

            if (grant.Role == "owner"
                && await HumanOwnerCountAsync(db, ledgerId, ct).ConfigureAwait(false) <= 1)
                return MemberChangeResult.LastOwner;

            db.UserLedgerGrants.Remove(grant);
            await db.SaveChangesAsync(ct).ConfigureAwait(false);

            _ = await db.SavedReportsHandOver(ledgerId, userId, removedBy)
                .SingleAsync(ct).ConfigureAwait(false);
            return MemberChangeResult.Ok;
        }, cancellationToken);
    }

    // HUMAN owners only: the system identity's owner grant (for service-role flows)
    // must NOT satisfy the ≥1-owner invariant — a ledger has to keep a real human owner.
    private static Task<int> HumanOwnerCountAsync(AppDbContext db, Guid ledgerId, CancellationToken ct) =>
        db.UserLedgerGrants.CountAsync(
            g => g.LedgerId == ledgerId && g.Role == "owner" && g.UserId != UserRow.SystemUserId, ct);
}
