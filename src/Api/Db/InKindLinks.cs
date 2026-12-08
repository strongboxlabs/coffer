using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db;

/// <summary>
/// The rows an in-kind conversion holds together (migration 310, ADR-0065 D4 amended,
/// ADR-0119 D11): the originals it hid, the corrections carrying their cash (the source
/// brokerage's and the destination brokerage's, each when it had a line to carry), and the
/// transfer of shares it wrote. While the conversion stands, an original or a correction is
/// locked: no edit, delete, merge, move, unhide or recategorize reaches it on its own, and
/// the transfer takes memo and tag edits only. Deleting the transfer is the undo.
/// </summary>
/// <remarks>
/// <para>Each write path a user aims at a transaction by id calls
/// <see cref="RefuseLockedAsync(AppDbContext, IReadOnlyCollection{Guid}, bool, CancellationToken)"/>
/// under the ledger write lock, before it reads anything: a locked row is refused in one set
/// of words, <see cref="InKindLockedException"/>, answered as
/// <c>in-kind-row-locked</c>, rather than as an id the user can see but the write cannot
/// find. The bulk selection treats every row a conversion names as read-only
/// (<see cref="NotInKindLinked"/>): an explicit selection that names one is refused, and a
/// select-all leaves it out. A merge offers none as its winner and refuses one. Each
/// correction's reconciliation status stays its account's to set. A fail-closed catalog
/// test holds the writers to these gates; the database's references refuse a delete of a
/// header a conversion names, whatever path tries.</para>
/// </remarks>
internal static class InKindLinks
{
    /// <summary>
    /// Refuse a write aimed at an original an in-kind conversion hid, or at either correction
    /// it wrote unless <paramref name="correctionAllowed"/> (a reconciliation status, its
    /// account's to set). Ids no conversion names pass, unknown ids included: the caller's
    /// own not-found branch answers those.
    /// </summary>
    public static async Task RefuseLockedAsync(
        AppDbContext db, IReadOnlyCollection<Guid> headerIds, bool correctionAllowed, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(headerIds);
        if (headerIds.Count == 0) return;
        var ids = headerIds.ToArray();
        var original = await db.InKindConversionOriginals.AsNoTracking()
            .Where(o => ids.Contains(o.HeaderId))
            .OrderBy(o => o.HeaderId)
            .Select(o => (Guid?)o.HeaderId)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (original is { } o) throw new InKindLockedException(o, isOriginal: true);
        if (correctionAllowed) return;
        var correction = await db.InKindConversions.AsNoTracking()
            .Where(c => c.SourceCorrectionHeaderId != null && ids.Contains(c.SourceCorrectionHeaderId.Value))
            .Select(c => c.SourceCorrectionHeaderId!.Value)
            .Concat(db.InKindConversions.AsNoTracking()
                .Where(c => c.DestinationCorrectionHeaderId != null && ids.Contains(c.DestinationCorrectionHeaderId.Value))
                .Select(c => c.DestinationCorrectionHeaderId!.Value))
            .OrderBy(id => id)
            .Select(id => (Guid?)id)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (correction is { } c) throw new InKindLockedException(c, isOriginal: false);
    }

    /// <summary><see cref="RefuseLockedAsync(AppDbContext, IReadOnlyCollection{Guid}, bool, CancellationToken)"/>
    /// for one transaction, either correction included.</summary>
    public static Task RefuseLockedAsync(AppDbContext db, Guid headerId, CancellationToken cancellationToken) =>
        RefuseLockedAsync(db, [headerId], correctionAllowed: false, cancellationToken);

    /// <summary>The headers that are not an original an in-kind conversion hid: each
    /// correction's reconciliation status is its account's to set.</summary>
    public static IQueryable<TxnHeaderRow> NotInKindOriginal(this IQueryable<TxnHeaderRow> headers, AppDbContext db) =>
        headers.Where(h => !db.InKindConversionOriginals.Any(o => o.HeaderId == h.Id));

    /// <summary>The headers no in-kind conversion names in any role. A bulk action and a
    /// merge's winner reach none of them: an original and either correction are locked, and
    /// the transfer's own delete is the undo, which a bulk delete does not run.</summary>
    public static IQueryable<TxnHeaderRow> NotInKindLinked(this IQueryable<TxnHeaderRow> headers, AppDbContext db) =>
        headers.Where(h => !db.InKindConversionOriginals.Any(o => o.HeaderId == h.Id)
                        && !db.InKindConversions.Any(c => c.TransferHeaderId == h.Id
                                                          || c.SourceCorrectionHeaderId == h.Id
                                                          || c.DestinationCorrectionHeaderId == h.Id));

    /// <summary>The conversion whose transfer of shares is <paramref name="headerId"/>, if any.</summary>
    public static IQueryable<InKindConversionRow> OfTransfer(AppDbContext db, Guid headerId) =>
        db.InKindConversions.Where(c => c.TransferHeaderId == headerId);
}

/// <summary>
/// A write aimed at a row an in-kind conversion locks (<see cref="InKindLinks"/>). Nothing
/// was written. Answered as a 422 with <c>in-kind-row-locked</c> over HTTP, and as an error
/// result in the same words over MCP.
/// </summary>
public sealed class InKindLockedException(Guid headerId, bool isOriginal)
    : InvalidOperationException(isOriginal ? InKindLockedException.OriginalDetail : InKindLockedException.CorrectionDetail)
{
    /// <summary>The words for an original the conversion hid.</summary>
    public const string OriginalDetail =
        "This transaction was replaced by an in-kind transfer of shares and is kept, hidden, so the "
        + "conversion can be undone. To change it, delete that transfer first: that brings this "
        + "transaction back. Nothing was changed.";

    /// <summary>The words for a correction the conversion wrote, the source brokerage's or
    /// the destination brokerage's.</summary>
    public const string CorrectionDetail =
        "This transaction carries the cash of an in-kind transfer of shares. To change it, delete "
        + "that transfer first: that undoes the conversion and removes this transaction. Nothing "
        + "was changed.";

    public Guid HeaderId { get; } = headerId;

    public bool IsOriginal { get; } = isOriginal;
}
