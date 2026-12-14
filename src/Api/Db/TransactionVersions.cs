using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db;

/// <summary>
/// How a transaction write treats the header's edit version (ADR-0125, migration 316).
/// </summary>
/// <remarks>
/// <para>Three states, one value. <see cref="System"/> (the default): a system writer (an
/// ingest, a re-plan, a repair, an import, a restore, the Demo's seeding) neither checks nor
/// bumps. <see cref="User"/> with no version: a person's or client's write that sent none (an
/// MCP client, an old web client) is unconditional but still counts, so another client's stale
/// version is refused after it. <see cref="User"/> with a version: the write is refused, with
/// nothing written, when the row's version is another.</para>
/// <para>Check and bump are made by the repository's entry methods, inside the ledger write
/// lock, never by a shared core on its own: a core that user and system paths both reach takes
/// this value and does what it says.</para>
/// </remarks>
/// <param name="Bumps">True for a write a person or an API client makes.</param>
/// <param name="Expected">The version the client read, or null for none.</param>
/// <param name="PartnerExpected">A merge's other row (the survivor): the version the client read of it.</param>
public readonly record struct EditStamp(bool Bumps, long? Expected = null, long? PartnerExpected = null)
{
    /// <summary>A system write: no check, no bump.</summary>
    public static EditStamp System => default;

    /// <summary>A background write (an ingest, a re-plan, a repair, a merge of a shared entity)
    /// that changes a field a transaction editor loads and can send back: it bumps the header
    /// and checks nothing, so an editor open on the row is refused when it saves (ADR-0125 D6).
    /// The same value as an unversioned user write; named so the call site says which it is.</summary>
    public static EditStamp Background => new(true);

    /// <summary>A user-visible write, checked against <paramref name="expected"/> when it is given.</summary>
    public static EditStamp User(long? expected = null) => new(true, expected);

    /// <summary>A merge: the row at the route (the folded row) and the survivor, each checked when given.</summary>
    public static EditStamp Merge(long? expected, long? survivorExpected) => new(true, expected, survivorExpected);

    /// <summary>True when the write has a version to check.</summary>
    public bool Checks => Bumps && (Expected is not null || PartnerExpected is not null);
}

/// <summary>
/// <see cref="EditStamp"/> for a write over several headers: <see cref="System"/> (the default)
/// neither checks nor bumps; <see cref="User"/> bumps each header it writes and, when it names
/// versions, refuses the whole batch if any named header's version differs, nothing written.
/// </summary>
/// <param name="Bumps">True for a write a person or an API client makes.</param>
/// <param name="Expected">Header id to the version the client read, or null for none.</param>
public readonly record struct BatchStamp(bool Bumps, IReadOnlyDictionary<Guid, long>? Expected = null)
{
    /// <summary>A system write: no check, no bump.</summary>
    public static BatchStamp System => default;

    /// <summary>A user-visible write over several headers.</summary>
    public static BatchStamp User(IReadOnlyDictionary<Guid, long>? expected = null) => new(true, expected);

    /// <summary>The stamp of one header of the batch: its own version, when one was named.</summary>
    public EditStamp For(Guid headerId) =>
        !Bumps ? EditStamp.System
        : EditStamp.User(Expected is not null && Expected.TryGetValue(headerId, out var v) ? v : null);

    /// <summary>True when the write has versions to check.</summary>
    public bool Checks => Bumps && Expected is { Count: > 0 };
}

/// <summary>
/// A write that named the version of a transaction another write has since moved on: nothing
/// was written. Answered as a 409 <c>transaction-version-conflict</c> with the header's
/// current version and entries (<c>TransactionVersionConflictExceptionHandler</c>), and in the
/// same words over MCP.
/// </summary>
public sealed class TransactionVersionConflictException(
    Guid headerId, long currentVersion, Guid? originatingAccountId = null)
    : InvalidOperationException(Detail)
{
    /// <summary>The words every refusal reads.</summary>
    public const string Detail =
        "This transaction was changed by another edit since it was read. Nothing was changed. "
        + "Reload it and apply the edit again.";

    public Guid HeaderId { get; } = headerId;

    public long CurrentVersion { get; } = currentVersion;

    /// <summary>The header's originating account: the register the refusal's entries are read
    /// from when the request names none.</summary>
    public Guid? OriginatingAccountId { get; } = originatingAccountId;
}

/// <summary>
/// A bulk write over an explicit selection that named versions at least one of which is stale:
/// the whole batch was refused and nothing was written. Answered as a 409
/// <c>bulk-version-conflict</c>.
/// </summary>
public sealed class BulkVersionConflictException(IReadOnlyList<Guid> staleHeaderIds, int staleCount)
    : InvalidOperationException(Detail)
{
    /// <summary>The words every refusal reads.</summary>
    public const string Detail =
        "Some of the selected transactions were changed by another edit since they were read. "
        + "Nothing was changed. Reload them and apply the edit again.";

    /// <summary>At most <see cref="ListLimit"/> of the stale headers, in id order.</summary>
    public IReadOnlyList<Guid> StaleHeaderIds { get; } = staleHeaderIds;

    public int StaleCount { get; } = staleCount;

    /// <summary>How many stale headers a refusal names.</summary>
    public const int ListLimit = 50;
}

/// <summary>
/// The version check, made by a repository entry method under the ledger write lock.
/// </summary>
internal static class TransactionVersions
{
    /// <summary>
    /// Refuse a write whose <paramref name="expected"/> version is not the header's. No
    /// refusal when none is named, or when the header is not in the ledger or is merged away:
    /// the caller's own not-in-ledger branch answers those.
    /// </summary>
    public static async Task RefuseStaleAsync(
        AppDbContext db, Guid ledgerId, Guid headerId, long? expected, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (expected is not { } named) return;
        var stored = await db.TxnHeaders.AsNoTracking().NotMergedAway()
            .Where(h => h.Id == headerId && h.LedgerId == ledgerId)
            .Select(h => new { h.Version, h.OriginatingAccountId })
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (stored is not null && stored.Version != named)
            throw new TransactionVersionConflictException(headerId, stored.Version, stored.OriginatingAccountId);
    }

    /// <summary>Refuse a write whose <paramref name="expected"/> version is not the loaded
    /// <paramref name="header"/>'s.</summary>
    public static void RefuseStale(TxnHeaderRow header, long? expected)
    {
        ArgumentNullException.ThrowIfNull(header);
        if (expected is { } named && header.Version != named)
            throw new TransactionVersionConflictException(header.Id, header.Version, header.OriginatingAccountId);
    }

    /// <summary>
    /// Refuse a batch when any listed header's version differs: every header is read once, and
    /// the refusal counts them all. A header that is absent or merged away is not stale: the
    /// batch's own selection leaves it out, as it does for an unknown id.
    /// </summary>
    public static async Task RefuseAnyStaleAsync(
        AppDbContext db, Guid ledgerId, IReadOnlyDictionary<Guid, long>? expected, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (expected is null || expected.Count == 0) return;
        var ids = expected.Keys.ToArray();
        var stored = await db.TxnHeaders.AsNoTracking().NotMergedAway()
            .Where(h => h.LedgerId == ledgerId && ids.Contains(h.Id))
            .Select(h => new { h.Id, h.Version })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var stale = stored.Where(h => expected[h.Id] != h.Version).Select(h => h.Id).Order().ToList();
        if (stale.Count > 0)
            throw new BulkVersionConflictException(
                stale.Take(BulkVersionConflictException.ListLimit).ToList(), stale.Count);
    }
}
