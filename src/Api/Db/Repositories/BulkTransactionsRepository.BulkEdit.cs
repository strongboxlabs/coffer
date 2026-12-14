using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Guard;
using Coffer.Domain.Annotations;

namespace Coffer.Api.Db.Repositories;

/// <summary>What a bulk edit sets (FU-027).</summary>
internal enum BulkEditField
{
    Payee,
    Memo,
    Date,
    Tags,
    Category,
}

/// <summary>The value a bulk edit writes; the member the field names is the one read.</summary>
internal sealed record BulkEditValue(
    string? Text = null, DateOnly? Date = null, IReadOnlyList<string>? Tags = null, Guid? CategoryId = null);

/// <summary>A selected row that cannot take the edit, and why (one of
/// <see cref="BulkEditReasons"/>, or an <see cref="AnnotationViolationCodes"/> code).</summary>
internal sealed record BulkEditRefusal(Guid HeaderId, DateOnly Day, string? Payee, string Reason);

/// <summary>The reasons a row cannot take a bulk edit, beside the write primitive's own
/// <see cref="AnnotationViolationCodes"/>.</summary>
internal static class BulkEditReasons
{
    /// <summary>An investment event: its payee and date are the investment editor's, and its
    /// categories belong to the legs its action derives.</summary>
    public const string InvestmentTransaction = "investment-transaction";

    /// <summary>More than one posting: its categories are the editor's to set line by line.</summary>
    public const string Split = "split";

    /// <summary>No category leg: a transfer between accounts has nothing to categorise.</summary>
    public const string Transfer = "transfer";
}

internal enum BulkEditResult
{
    Ok,
    /// <summary>An explicit selection names a row that cannot take the edit; nothing was written.</summary>
    Refused,
    /// <summary>The category is no category of this ledger.</summary>
    TargetNotInLedger,
}

/// <param name="Changed">Rows written.</param>
/// <param name="Unchanged">Rows that already held the value, left as they were.</param>
/// <param name="Excluded">A select-all's rows that cannot take the edit, by reason.</param>
/// <param name="Refused">An explicit selection's rows that cannot take it.</param>
internal sealed record BulkEditOutcome(
    BulkEditResult Result,
    int Changed,
    int Unchanged,
    IReadOnlyList<BulkEditExclusion> Excluded,
    IReadOnlyList<BulkEditRefusal> Refused)
{
    public static BulkEditOutcome Nothing { get; } = new(BulkEditResult.Ok, 0, 0, [], []);
}

internal sealed partial class BulkTransactionsRepository
{
    // The write primitive plans notes in chunks: the stored rows are read and saved in a few
    // queries per chunk, and the change tracker is dropped between them.
    private const int NotesChunk = 500;

    private sealed record EditRow(Guid Id, string? Action, DateTime PostedAt, string? Payee);

    private sealed record EditLeg(Guid HeaderId, Guid AccountId, int PostingIndex, bool IsCategory);

    private TransactionsRepository? _transactions;

    private TransactionsRepository Transactions => _transactions ??= new TransactionsRepository(_db, _clock);

    /// <summary>
    /// Bulk edit one field of the selection (FU-027): a payee, a memo, a date, a tag set or a
    /// category, every selected row written through the writer the register's own editor
    /// uses (<see cref="TransactionsRepository.PatchAsync"/>, the write primitive of the
    /// notes, <see cref="TransactionsRepository.RecategorizeAsync"/>), in one transaction
    /// under the ledger write lock, so the selection is changed whole or not at all.
    /// </summary>
    /// <remarks>
    /// <para>A row that cannot take the edit is a refusal on an explicit selection (the whole
    /// batch, naming the rows and why, nothing written) and an exclusion on a select-all,
    /// counted by reason. Payee and date are for bank-shape rows; a category is for a
    /// single-posting banking row with one category leg; a memo and tags are written on one
    /// side, the register's own account, and a row that register shows read-only, or is not
    /// on, cannot take them.</para>
    /// <para>One balance guard covers the batch (ADR-0119). The single-row writers join it
    /// and do nothing of their own, so the declaration is the batch's: each row's legs become
    /// what the date edit or the recategorize rule says; a payee, memo or tag edit moves no
    /// frame field. The later transfers' step runs as the single edit runs it: a bank-shape
    /// row holds no shares, so the set it finds is empty, and the step still runs, so a
    /// writer that grows to touch a position cannot skip it.</para>
    /// </remarks>
    public async Task<BulkEditOutcome> BulkEditAsync(
        Guid ledgerId,
        BulkEditField field,
        SelectionRequest selection,
        BulkEditValue value,
        CancellationToken cancellationToken = default,
        bool userWrite = false)
    {
        ArgumentNullException.ThrowIfNull(selection);
        ArgumentNullException.ThrowIfNull(value);

        await using var write = await _db.BeginLedgerWriteAsync(ledgerId, cancellationToken)
            .ConfigureAwait(false);

        // ADR-0125: the versions an explicit selection named are verified once, here, under
        // the lock, before anything is written; the single-row writers below are then called
        // without versions, and bump each row they write.
        await RefuseStaleSelectionAsync(ledgerId, selection, userWrite, cancellationToken).ConfigureAwait(false);

        // Under the lock, so a convert cannot lock a row between the endpoint's check and
        // the write: an explicit selection that names a locked row is refused whole.
        if (selection.Kind == "explicit")
            await InKindLinks.RefuseLockedAsync(_db, selection.HeaderIds.ToArray(), correctionAllowed: false, cancellationToken)
                .ConfigureAwait(false);

        var query = await BuildSelectionQueryAsync(ledgerId, selection, cancellationToken).ConfigureAwait(false);
        if (query is null) return BulkEditOutcome.Nothing;

        if (field == BulkEditField.Category)
        {
            var target = await _db.Accounts.AsNoTracking()
                .Where(a => a.Id == value.CategoryId && a.LedgerId == ledgerId)
                .Select(a => a.AccountType)
                .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
            if (target != "category")
                return new(BulkEditResult.TargetNotInLedger, 0, 0, [], []);
        }

        var rows = await query
            .OrderBy(h => h.PostedAt).ThenBy(h => h.Id)
            .Select(h => new EditRow(h.Id, h.Action, h.PostedAt, h.Payee))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        if (rows.Count == 0) return BulkEditOutcome.Nothing;

        // Memo and tags are judged by the write primitive as it plans each row; the other
        // fields by the shape of the row, before anything is written.
        var notes = field is BulkEditField.Memo or BulkEditField.Tags;
        var eligible = rows;
        var excluded = new List<(EditRow Row, string Reason)>();
        var unchanged = 0;
        if (!notes)
            (eligible, excluded, unchanged) = await ClassifyAsync(field, value, rows, cancellationToken).ConfigureAwait(false);
        var explicitSelection = selection.Kind == "explicit";
        if (explicitSelection && excluded.Count > 0) return Refusal(excluded);
        if (eligible.Count == 0)
            return new(BulkEditResult.Ok, 0, unchanged, Breakdown(excluded), []);

        var ids = eligible.Select(r => r.Id).ToList();
        var dateRequest = field == BulkEditField.Date
            ? new PatchTransactionRequest { PostedAt = DateTime.SpecifyKind(value.Date!.Value.ToDateTime(TimeOnly.MinValue), DateTimeKind.Utc) }
            : null;
        var later = await LaterTransfers.FindAsync(_db, _clock, ledgerId, [], ids, null, cancellationToken)
            .ConfigureAwait(false);
        var effect = field switch
        {
            BulkEditField.Date => BalanceEffect.ReplaceEach(ids, new BankPatchRule(dateRequest!)),
            BulkEditField.Category => BalanceEffect.ReplaceEach(ids, new RecategorizeRule(value.CategoryId!.Value)),
            _ => BalanceEffect.Zero,
        };
        effect += later.Effect;
        var guard = await _db.BeginBalanceGuardAsync(write, ledgerId, BalanceWriter.BulkEdit, effect, cancellationToken)
            .ConfigureAwait(false);

        var changed = eligible.Count;
        if (notes)
        {
            var (written, refused) = await EditNotesAsync(ledgerId, field, selection, value, rows, userWrite, cancellationToken).ConfigureAwait(false);
            // An explicit selection with a row that cannot take the edit is refused whole:
            // the transaction is dropped unfinished, so nothing a chunk before it saved stays.
            if (explicitSelection && refused.Count > 0) return Refusal(refused);
            (changed, excluded) = (written, refused);
        }
        else
        {
            // Each save would re-derive the stored running balances of the row's accounts
            // from its date forward, once per row: quadratic over a select-all. The scope
            // collects them and re-derives each account once, from its earliest changed
            // instant, when the loop ends, in this transaction and before the guard
            // verifies. Nothing in the loop reads a stored balance; the writers read legs.
            await DerivedRecomputeDeferral.RunAsync(_db, async () =>
            {
                foreach (var row in eligible)
                {
                    await EditHeaderAsync(ledgerId, field, value, dateRequest, row.Id, userWrite, cancellationToken).ConfigureAwait(false);
                    // Each writer saved; drop what it tracked so a batch of thousands stays as
                    // light as a single edit.
                    _db.ChangeTracker.Clear();
                }
                return 0;
            }, cancellationToken).ConfigureAwait(false);
        }

        if (await later.ReplanAsync(cancellationToken).ConfigureAwait(false) is { } replanRefused)
            throw LaterTransfers.Refused(replanRefused);
        await guard.VerifyAsync(cancellationToken).ConfigureAwait(false);
        await write.CommitAsync(cancellationToken).ConfigureAwait(false);
        return new(BulkEditResult.Ok, changed, unchanged, Breakdown(excluded), []);
    }

    /// <summary>One row's payee, date or category, through the single-row writer.</summary>
    private async Task EditHeaderAsync(
        Guid ledgerId, BulkEditField field, BulkEditValue value, PatchTransactionRequest? dateRequest,
        Guid headerId, bool userWrite, CancellationToken cancellationToken)
    {
        // No version is passed: the selection's were verified once, up front, under the lock.
        // The writer still bumps, once per row, for a user's edit.
        var stamp = userWrite ? EditStamp.User() : EditStamp.System;
        if (field == BulkEditField.Category)
        {
            var recategorized = await Transactions.RecategorizeAsync(
                ledgerId, headerId, value.CategoryId!.Value, dryRun: false, cancellationToken, stamp).ConfigureAwait(false);
            if (recategorized.Result is not (TransactionsRepository.RecategorizeResult.Ok
                or TransactionsRepository.RecategorizeResult.NoChange))
                throw new InvalidOperationException(
                    $"A bulk category edit's row was classified editable and the writer refused it: {recategorized.Result}.");
            return;
        }
        var outcome = await Transactions.PatchAsync(ledgerId, headerId,
            dateRequest ?? new PatchTransactionRequest { Payee = value.Text }, cancellationToken, stamp).ConfigureAwait(false);
        if (outcome.Result != TransactionsRepository.PatchResult.Ok)
            throw new InvalidOperationException(
                $"A bulk edit's row was classified editable and the writer refused it: {outcome.Result}.");
    }

    /// <summary>Which rows can take a payee, date or category edit, which cannot and why,
    /// and how many already hold the value.</summary>
    private async Task<(List<EditRow> Eligible, List<(EditRow Row, string Reason)> Excluded, int Unchanged)> ClassifyAsync(
        BulkEditField field, BulkEditValue value, List<EditRow> rows, CancellationToken cancellationToken)
    {
        var eligible = new List<EditRow>();
        var excluded = new List<(EditRow Row, string Reason)>();
        var unchanged = 0;

        var legsByHeader = field == BulkEditField.Category
            ? (await LegsOfAsync(rows, cancellationToken).ConfigureAwait(false)).ToLookup(l => l.HeaderId)
            : null;
        var requestedDay = field == BulkEditField.Date
            ? DateTime.SpecifyKind(value.Date!.Value.ToDateTime(TimeOnly.MinValue), DateTimeKind.Utc)
            : (DateTime?)null;
        var payee = field == BulkEditField.Payee ? HeaderText.Normalize(value.Text) : null;

        foreach (var row in rows)
        {
            if (row.Action is not null)
            {
                excluded.Add((row, BulkEditReasons.InvestmentTransaction));
                continue;
            }
            switch (field)
            {
                case BulkEditField.Payee:
                    if (string.Equals(HeaderText.Normalize(row.Payee), payee, StringComparison.Ordinal)) unchanged++;
                    else eligible.Add(row);
                    break;
                case BulkEditField.Date:
                    if (!HeaderDates.Changes(row.PostedAt, requestedDay!.Value)) unchanged++;
                    else eligible.Add(row);
                    break;
                default:
                    var legs = legsByHeader![row.Id].ToList();
                    if (legs.Select(l => l.PostingIndex).Distinct().Count() > 1)
                    {
                        excluded.Add((row, BulkEditReasons.Split));
                        break;
                    }
                    var categoryLegs = legs.Where(l => l.IsCategory).ToList();
                    if (categoryLegs.Count != 1 || legs.All(l => l.IsCategory))
                    {
                        excluded.Add((row, BulkEditReasons.Transfer));
                        break;
                    }
                    if (categoryLegs[0].AccountId == value.CategoryId) unchanged++;
                    else eligible.Add(row);
                    break;
            }
        }
        return (eligible, excluded, unchanged);
    }

    private async Task<List<EditLeg>> LegsOfAsync(List<EditRow> rows, CancellationToken cancellationToken)
    {
        var ids = rows.Select(r => r.Id).ToList();
        return await (
                from l in _db.TxnLegs.AsNoTracking()
                join a in _db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                where ids.Contains(l.HeaderId)
                select new EditLeg(l.HeaderId, l.AccountId, l.PostingIndex, a.AccountType == "category"))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
    }

    private static BulkEditOutcome Refusal(IEnumerable<(EditRow Row, string Reason)> excluded) =>
        new(BulkEditResult.Refused, 0, 0, [],
            [.. excluded.Select(e => new BulkEditRefusal(e.Row.Id, HeaderDates.UtcDay(e.Row.PostedAt), e.Row.Payee, e.Reason))]);

    private static IReadOnlyList<BulkEditExclusion> Breakdown(IEnumerable<(EditRow Row, string Reason)> excluded) =>
        [.. excluded.GroupBy(e => e.Reason, StringComparer.Ordinal)
            .Select(g => new BulkEditExclusion(g.Key, g.Count()))
            .OrderBy(e => e.Reason, StringComparer.Ordinal)];

    /// <summary>
    /// The memo or tag edit: each row's side planned and stored by the write primitive, in
    /// chunks. Returns the rows written, and the rows it could not write (the caller refuses
    /// an explicit selection that has any, and excludes them from a select-all).
    /// </summary>
    private async Task<(int Written, List<(EditRow Row, string Reason)> Refused)> EditNotesAsync(
        Guid ledgerId, BulkEditField field, SelectionRequest selection, BulkEditValue value, List<EditRow> rows,
        bool userWrite, CancellationToken cancellationToken)
    {
        var register = selection.AccountId!.Value;
        var scopeIds = await ScopeIdsAsync(ledgerId, selection, cancellationToken).ConfigureAwait(false);
        var headerIds = rows.Select(r => r.Id).ToList();
        var inScope = (await _db.TxnLegs.AsNoTracking()
                .Where(l => headerIds.Contains(l.HeaderId) && scopeIds.Contains(l.AccountId))
                .Select(l => new { l.HeaderId, l.AccountId })
                .ToListAsync(cancellationToken).ConfigureAwait(false))
            .ToLookup(l => l.HeaderId, l => l.AccountId);

        var memo = field == BulkEditField.Memo ? NotesEdits.Memo(true, value.Text) : FieldEdit<string>.Leave;
        var tags = FieldEdit<IReadOnlyList<Guid>>.Leave;
        if (field == BulkEditField.Tags)
        {
            // Resolved once for the batch; names that share a key are one tag. Saved at once,
            // so the change tracker can be dropped between chunks without losing a new tag.
            var requested = (value.Tags ?? []).Select(t => t.Trim()).Where(t => t.Length > 0)
                .Distinct(StringComparer.Ordinal).ToList();
            var resolved = await TagDictionary.ResolveAsync(_db, ledgerId, requested, cancellationToken).ConfigureAwait(false);
            var tagIds = requested.Select(n => resolved[n]).Distinct().ToList();
            tags = tagIds.Count == 0 ? FieldEdit<IReadOnlyList<Guid>>.Inherit : FieldEdit<IReadOnlyList<Guid>>.Set(tagIds);
            await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }

        var refused = new List<(EditRow Row, string Reason)>();
        var written = 0;
        foreach (var chunk in rows.Chunk(NotesChunk))
        {
            var chunkIds = chunk.Select(r => r.Id).ToList();
            var headers = await _db.TxnHeaders.Where(h => chunkIds.Contains(h.Id))
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            var storedAll = await AnnotationWriter.LoadManyAsync(
                _db, [.. headers.OrderBy(h => chunkIds.IndexOf(h.Id))], cancellationToken).ConfigureAwait(false);

            var planned = new List<AnnotationWriter.PlannedWrite>(storedAll.Count);
            foreach (var stored in storedAll)
            {
                var row = chunk.First(r => r.Id == stored.Header.Id);
                var sides = inScope[row.Id].ToList();
                var side = sides.Contains(register) ? register : sides.FirstOrDefault();
                var plan = side == Guid.Empty
                    ? null
                    : AnnotationPlanner.Plan(
                        ShapeChange<Guid>.Unchanged(stored.Shape, stored.Notes),
                        new AnnotationIntent<Guid>(side, memo, tags));
                if (plan is null)
                    refused.Add((row, AnnotationViolationCodes.SideNotOnTransaction));
                else if (!plan.IsValid)
                    refused.Add((row, plan.Violations[0].Code));
                else
                    planned.Add(new AnnotationWriter.PlannedWrite(stored.Header, stored.Legs, plan));
            }
            // A refusal ends an explicit selection's pass: the caller drops the transaction.
            if (selection.Kind == "explicit" && refused.Count > 0) return (written, refused);

            // The feed's memo is captured before a plan overwrites it, as the editor's save
            // does; a tag edit rewrites no memo.
            if (field == BulkEditField.Memo)
                foreach (var w in planned)
                    await AnnotationWriter.CaptureOriginalsAsync(_db, w.Header, cancellationToken).ConfigureAwait(false);
            await AnnotationWriter.ApplyManyAsync(_db, planned, cancellationToken).ConfigureAwait(false);
            // ADR-0125: one bulk edit is one bump per row written, in the row's save.
            if (userWrite)
                foreach (var w in planned) w.Header.BumpVersion();
            await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            written += planned.Count;
            _db.ChangeTracker.Clear();
        }
        return (written, refused);
    }
}
