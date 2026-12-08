using System.Globalization;
using System.Linq.Expressions;
using System.Runtime.CompilerServices;

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Presentation;
using Coffer.Domain.Annotations;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// The transactions behind a report's figures (the drill-down), and the Transactions report.
/// </summary>
/// <remarks>
/// <para>A drill's lines are the postings the figure counted: <see cref="CountedAsync"/>
/// with the same spec, filters and window, narrowed to the group and period drilled, so a
/// posting between two categories is listed as the figure counted it. Its total is the
/// figure itself, taken from the summary <see cref="ComposeAsync"/> builds over the same
/// snapshot, never summed again from the lines. Other is what the summary's own cut left
/// undrawn (<see cref="TopNCut"/>). A Tag report's Total and Other count a posting once
/// for each tag it is counted under, so they list it once for each
/// (<see cref="PerCountedTag"/>).</para>
/// <para>The Transactions report's lines are real accounts' legs, one for each account a
/// transaction touches, so a transfer between two of the ledger's accounts is a line on
/// each; the same filters read them from that account's side.</para>
/// <para>Every line is presented from the real account the money moved in, its memo and
/// tags as that account's register shows them, from the stored presentation.</para>
/// </remarks>
public sealed partial class ReportingRepository
{
    /// <summary>
    /// One page of <paramref name="query"/>'s lines, with how many there are and what they
    /// come to: a drill's figure, or the Transactions report's money in and out.
    /// </summary>
    /// <param name="query">The lines and the page. A page's size is bounded by the caller,
    /// each surface by its own ceiling (<see cref="ReportLinesQuery.MaxLimit"/> for the
    /// report's route and tools, 200 for the budget's list).</param>
    /// <param name="today">The caller's local date, as a summary takes it
    /// (<see cref="SummarizeAsync(ReportSpec, DateOnly?, CancellationToken)"/>), so a drill
    /// reads exactly the window its figure was drawn over.</param>
    /// <exception cref="ReportRequestException">The query asks for something the report
    /// cannot answer: a group its grouping has not, Other without a cut, a period it does
    /// not have, a page out of range, or a window that does not resolve.</exception>
    public async Task<ReportLinesResult> LinesAsync(
        ReportLinesQuery query, DateOnly? today, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        if (query.Offset < 0) throw new ReportRequestException("offset must be 0 or more.");
        if (query.Limit < 1) throw new ReportRequestException("limit must be 1 or more.");

        var reporting = await DisplayCurrency.ForLedgerAsync(_db, query.Spec.LedgerId, cancellationToken)
            .ConfigureAwait(false);

        // The figure, the count, the page and its lines read one state, so the lines a
        // drill lists are the ones its figure counted.
        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        var scope = await ScopeAsync(query, today, reporting, withFigure: true, cancellationToken).ConfigureAwait(false);
        var totals = await TotalsAsync(scope, reporting, cancellationToken).ConfigureAwait(false);

        // The page is chosen by the line's key alone, then its lines are read by that key,
        // as the transaction listing does: sorting every matching line with its memo, tags
        // and names carried along costs more than reading the page's lines again. A line is
        // its posting's row, and on a Tag report's Total or Other the tag it is counted
        // under, as a posting is a line for each.
        var page = await Ordered(scope, query)
            .Skip(query.Offset)
            .Take(query.Limit)
            .Select(x => new { x.Row.Id, x.CountedTagId })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        var position = page.Select((key, i) => (key, i)).ToDictionary(p => (p.key.Id, p.key.CountedTagId), p => p.i);
        var pageIds = page.Select(key => key.Id).Distinct().ToList();
        var rows = await scope.Postings
            .Where(x => pageIds.Contains(x.Row.Id))
            .Select(scope.Drilled ? DrilledLineOf() : ListedLineOf())
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        // A posting on the page is read with every tag it is counted under, some of which
        // may be on another page.
        var lines = rows
            .Where(r => position.ContainsKey((r.Id, r.CountedTagId)))
            .OrderBy(r => position[(r.Id, r.CountedTagId)])
            .Select(r => LineOf(r, scope, totals.Rates, reporting))
            .ToList();

        var (total, currency) = scope.Drilled ? (scope.Total, scope.TotalCurrency) : (null, reporting);
        var listed = !scope.Drilled;
        return new ReportLinesResult(
            lines,
            totals.Count,
            total,
            currency,
            listed ? Rounded(totals.MoneyIn.Amount) : null,
            listed ? Rounded(totals.MoneyOut.Amount) : null,
            listed ? Rounded((totals.MoneyIn + totals.MoneyOut).Amount) : null,
            totals.Missing,
            scope.From,
            scope.To,
            query.Offset,
            query.Limit,
            query.Offset + lines.Count < totals.Count);
    }

    /// <summary>
    /// Every line of <paramref name="query"/>, not one page, read as it is written out: the
    /// export of a drill-down or of the Transactions report.
    /// </summary>
    /// <remarks>
    /// The query is checked and its window resolved here, so a refusal is thrown before
    /// anything is written. The lines are then read in one statement as they are
    /// enumerated, in the snapshot this opens, which the export holds until it is
    /// disposed: the caller reads them out into memory and disposes it at once, never at
    /// the pace of whoever downloads them, so the snapshot and its connection are held only
    /// while the lines are read. A caller that holds at most so many bytes
    /// (<c>ReportLinesEndpoints</c>, ADR-0117 D7) stops enumerating at its cap and disposes
    /// it then: nothing past the cap is kept and no line is built past it, but the driver
    /// still reads and discards the query's remaining rows before the snapshot and its
    /// connection are released, so a refused export holds them about as long as a full read
    /// would, at the database's pace, never the client's.
    /// </remarks>
    /// <exception cref="ReportRequestException">As <see cref="LinesAsync"/>.</exception>
    public async Task<ReportLinesExport> ExportLinesAsync(
        ReportLinesQuery query, DateOnly? today, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        var reporting = await DisplayCurrency.ForLedgerAsync(_db, query.Spec.LedgerId, cancellationToken)
            .ConfigureAwait(false);

        var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        try
        {
            var scope = await ScopeAsync(query, today, reporting, withFigure: false, cancellationToken)
                .ConfigureAwait(false);
            var totals = await TotalsAsync(scope, reporting, cancellationToken).ConfigureAwait(false);
            return new ReportLinesExport(
                reporting, scope.ByTag, StreamAsync(scope, query, totals.Rates, reporting, CancellationToken.None),
                snapshot);
        }
        catch
        {
            if (snapshot is not null) await snapshot.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    /// <summary>The lines in order, one statement read as they are enumerated.</summary>
    private async IAsyncEnumerable<ReportLine> StreamAsync(
        LinesScope scope, ReportLinesQuery query, ExchangeRateTable rates, string reporting,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var rows = Ordered(scope, query)
            .Select(scope.Drilled ? DrilledLineOf() : ListedLineOf())
            .AsAsyncEnumerable()
            .WithCancellation(cancellationToken)
            .ConfigureAwait(false);
        await foreach (var row in rows) yield return LineOf(row, scope, rates, reporting);
    }

    /// <summary>
    /// What a lines query reads: its postings, the window they are in, and for a drill the
    /// figure they make up.
    /// </summary>
    /// <param name="LedgerId">The ledger read.</param>
    /// <param name="Postings">The lines, before their order.</param>
    /// <param name="From">The window's start, cut to the drilled period; null when open.</param>
    /// <param name="To">Its exclusive end.</param>
    /// <param name="Drilled">A drill's lines: category postings, shown in the report's sign.
    /// Otherwise the Transactions report's: real accounts' own legs.</param>
    /// <param name="Measure">The measure whose sign a drill's lines are shown in.</param>
    /// <param name="Total">A drill's figure, as the summary drew it; null when it needs a
    /// missing rate, and for a read that does not ask for it.</param>
    /// <param name="TotalCurrency">The figure's currency.</param>
    /// <param name="Tree">The ledger's categories, which name a drilled line's category by its path.</param>
    /// <param name="ByTag">A Tag report's Total or Other: a line for each tag a posting is
    /// counted under (<see cref="PerCountedTag"/>).</param>
    private sealed record LinesScope(
        Guid LedgerId, IQueryable<Posting> Postings, DateTime? From, DateTime? To, bool Drilled, ReportMeasure Measure,
        decimal? Total, string TotalCurrency, CategoryTree? Tree, bool ByTag = false);

    /// <summary>The lines <paramref name="query"/> asks for, and for a drill
    /// (<paramref name="withFigure"/>) the figure they make up.</summary>
    private async Task<LinesScope> ScopeAsync(
        ReportLinesQuery query, DateOnly? today, string reporting, bool withFigure, CancellationToken cancellationToken)
    {
        var spec = query.Spec;
        if (query.Drill is not { } drill)
        {
            // A comparison is inert on a transaction list: none is resolved, so a range with
            // no start lists its lines rather than being refused for one.
            var window = Windows(spec, today, compared: false);
            var listed = await ListedAsync(spec, query.Kinds, window.From, window.To, cancellationToken)
                .ConfigureAwait(false);
            return new LinesScope(spec.LedgerId, listed, window.From, window.To, false, spec.Measure, null, reporting, null);
        }

        Refuse(drill, spec);
        var windows = Windows(spec, today);
        (DateTime? From, DateTime? To) range = drill.Previous
            ? (windows.Previous!.Value.From, windows.Previous.Value.To)
            : (windows.From, windows.To);
        if (drill.Period is { } label)
        {
            // The period as the summary labels it, cut to the window: a rolling window's
            // first period is partial, and the cell holds only what is inside the window.
            var (start, end) = PeriodBounds(spec.TimeBucket, label);
            range = (range.From is { } f && f > start ? f : start, range.To is { } t && t < end ? t : end);
        }

        // The summary the figure is in, over the same snapshot. Its cut is needed only to
        // tell what Other holds; a group's cells are the same with or without one, so a
        // group is read uncut, where every group has its rows.
        Composed? composed = null;
        if (withFigure || drill.By == ReportDrillBy.Rest)
        {
            var topN = drill.By == ReportDrillBy.Rest ? spec.TopN : null;
            composed = await ComposeAsync(spec, windows, reporting, topN, cancellationToken)
                .ConfigureAwait(false);
        }

        var tree = composed?.Tree
                   ?? await CategoryTree.LoadAsync(_db, spec.LedgerId, cancellationToken).ConfigureAwait(false);
        var postings = await CountedAsync(spec, range.From, range.To, cancellationToken).ConfigureAwait(false);
        // Grouped by account, a posting with no account on its other side is in no group,
        // and so in no figure (the Account arm of the aggregation).
        if (spec.GroupBy == ReportGroupBy.Account) postings = postings.Where(x => x.Row.CounterpartyAccountId != null);
        if (GroupFilter(drill, spec, tree, composed) is { } inGroup) postings = postings.Where(inGroup);

        // A Tag report's Total and Other sum tag cells, each of which counts a posting once:
        // a posting with two of the tags they hold is in the figure twice, so it is two lines.
        // One tag's figure, or the untagged group's, counts a posting once and lists it once.
        var byTag = spec.GroupBy == ReportGroupBy.Tag && drill.By is ReportDrillBy.Total or ReportDrillBy.Rest;
        if (byTag)
            postings = PerCountedTag(postings, drill.By == ReportDrillBy.Rest ? UndrawnTags(composed!, drill.Previous) : null);

        var (total, currency) = composed is null
            ? ((decimal?)null, reporting)
            : await FigureAsync(composed.Result, drill, spec, reporting, cancellationToken).ConfigureAwait(false);
        return new LinesScope(spec.LedgerId, postings, range.From, range.To, true, spec.Measure, total, currency, tree, byTag);
    }

    /// <summary>
    /// <paramref name="q"/> as lines a Tag report's Total or Other counts: a posting once for
    /// each tag in play for it (<see cref="TagsInPlay"/>, as the tag cells read them) that
    /// the figure holds, carrying that tag, and a posting with no tag in play once, carrying
    /// none (the untagged group's).
    /// </summary>
    /// <param name="only">Other's tags, the ones the cut leaves out; null for the Total,
    /// which holds every tag. The caller has already narrowed <paramref name="q"/> to the
    /// postings Other holds, so a posting with none of these tags is an untagged one.</param>
    private IQueryable<Posting> PerCountedTag(IQueryable<Posting> q, IReadOnlyCollection<Guid>? only)
    {
        var tagsOf = StoredNotesQuery.TagsOf(_db, StoredNotesQuery.InPlay);
        List<Guid> ids = [.. only ?? []];
        Expression<Func<Posting, IEnumerable<TagRow?>>> counted = only is null
            ? x => tagsOf.Inline(x.NotesLegId).DefaultIfEmpty()
            : x => tagsOf.Inline(x.NotesLegId).Where(t => ids.Contains(t.Id)).DefaultIfEmpty();
        return q.SelectMany(counted.Expand(), (x, t) => new Posting
        {
            Row = x.Row, Account = x.Account, NotesLegId = x.NotesLegId, Shown = x.Shown, Currency = x.Currency,
            Date = x.Date, CounterpartyKind = x.CounterpartyKind,
            CountedTagId = t == null ? null : (Guid?)t.Id,
            CountedTagName = t == null ? null : t.Name,
        });
    }

    /// <summary>The tags whose money the summary's cut left in Other, in the window drilled
    /// (<see cref="TopNCut.InRest"/>).</summary>
    private static List<Guid> UndrawnTags(Composed composed, bool previous) =>
    [
        .. (previous ? composed.EarlierLeaves! : composed.Leaves)
            .Where(composed.Cut!.InRest)
            .Where(l => l.GroupId is not null)
            .Select(l => l.GroupId!.Value)
            .Distinct(),
    ];

    /// <summary>
    /// Refuses a drill that names no figure of <paramref name="spec"/>'s summary: a group of
    /// another grouping, Other without a cut, a period on a report without periods, or the
    /// previous window without a comparison.
    /// </summary>
    private static void Refuse(ReportDrill drill, ReportSpec spec)
    {
        var groupBy = spec.GroupBy;
        var fits = drill.By switch
        {
            ReportDrillBy.Total or ReportDrillBy.Rest => true,
            ReportDrillBy.Group => drill.GroupId is not null
                                   && groupBy is ReportGroupBy.Category or ReportGroupBy.Account or ReportGroupBy.Tag,
            ReportDrillBy.Payee => !string.IsNullOrEmpty(drill.Payee) && groupBy == ReportGroupBy.Payee,
            ReportDrillBy.NoPayee => groupBy == ReportGroupBy.Payee,
            ReportDrillBy.Untagged => groupBy == ReportGroupBy.Tag,
            ReportDrillBy.Kind => drill.Kind is not null && groupBy == ReportGroupBy.CategoryKind,
            _ => false,
        };
        if (!fits) throw new ReportRequestException($"That group is not one a report grouped by {groupBy} has.");
        if (drill.By == ReportDrillBy.Rest && spec.TopN is not > 0)
            throw new ReportRequestException("Other is what a top-N cut leaves out; this report has no cut.");
        if (drill.Period is not null && spec.TimeBucket == ReportTimeBucket.None)
            throw new ReportRequestException("A period needs a report with periods.");
        if (drill.Previous && spec.Compare is null)
            throw new ReportRequestException("The previous window needs a report with a comparison.");
        if (drill.Previous && drill.Period is not null)
            throw new ReportRequestException("The previous window is compared as a whole, not by period.");
    }

    /// <summary>
    /// The bounds of the period <paramref name="label"/> names, as
    /// <see cref="ReportRow.Period"/> labels it for <paramref name="bucket"/>.
    /// </summary>
    private static (DateTime Start, DateTime End) PeriodBounds(ReportTimeBucket bucket, string label)
    {
        var invariant = CultureInfo.InvariantCulture;
        DateTime? start = null;
        switch (bucket)
        {
            case ReportTimeBucket.Day
                when DateOnly.TryParseExact(label, "yyyy-MM-dd", invariant, DateTimeStyles.None, out var day):
                start = new DateTime(day.Year, day.Month, day.Day, 0, 0, 0, DateTimeKind.Utc);
                break;
            case ReportTimeBucket.Month
                when DateOnly.TryParseExact(label, "yyyy-MM", invariant, DateTimeStyles.None, out var month):
                start = new DateTime(month.Year, month.Month, 1, 0, 0, 0, DateTimeKind.Utc);
                break;
            case ReportTimeBucket.Quarter
                when label.Length == 7 && label[4..6] == "-Q"
                     && int.TryParse(label[..4], NumberStyles.None, invariant, out var qYear)
                     && label[6] is >= '1' and <= '4':
                start = new DateTime(qYear, ((label[6] - '1') * 3) + 1, 1, 0, 0, 0, DateTimeKind.Utc);
                break;
            case ReportTimeBucket.Year
                when int.TryParse(label, NumberStyles.None, invariant, out var year) && year is >= 1 and <= 9999:
                start = new DateTime(year, 1, 1, 0, 0, 0, DateTimeKind.Utc);
                break;
        }

        // Only the summary's own spelling of a period names it.
        if (start is not { } s || PeriodLabel(bucket, s.Year, s.Month, s.Day) != label)
            throw new ReportRequestException($"{label} is not a period of a report by {bucket}.");
        return (s, NextBucket(bucket, s));
    }

    /// <summary>
    /// The postings of the group <paramref name="drill"/> names, as the summary groups them;
    /// null for the Total row, which is every posting the report counts.
    /// </summary>
    private Expression<Func<Posting, bool>>? GroupFilter(
        ReportDrill drill, ReportSpec spec, CategoryTree tree, Composed? composed)
    {
        switch (drill.By)
        {
            case ReportDrillBy.Group:
                var id = drill.GroupId!.Value;
                switch (spec.GroupBy)
                {
                    case ReportGroupBy.Category when spec.Rollup:
                        // Under rollup a category's row is its subtree's; the postings are
                        // already the measure's kinds, so a subcategory of another kind is
                        // not in it.
                        var subtree = tree.Subtrees([id]).ToList();
                        return x => subtree.Contains(x.Account.Id);
                    case ReportGroupBy.Category:
                        return x => x.Account.Id == id;
                    case ReportGroupBy.Account:
                        return x => x.Row.CounterpartyAccountId == id;
                    default:
                        var tagged = StoredNotesQuery.InPlayLegs(_db, [id]);
                        return x => tagged.Contains(x.NotesLegId);
                }
            case ReportDrillBy.Payee:
                var payee = drill.Payee;
                return x => x.Row.Payee == payee;
            case ReportDrillBy.NoPayee:
                return x => x.Row.Payee == null;
            case ReportDrillBy.Untagged:
                return Untagged();
            case ReportDrillBy.Kind:
                var kind = StoredKind(drill.Kind!.Value);
                return x => x.Account.CategoryKind == kind;
            case ReportDrillBy.Rest:
                return InRest(spec, composed!, drill.Previous);
            default:
                return null;
        }
    }

    /// <summary>
    /// The postings of the groups a summary's cut left undrawn in the window drilled: its
    /// own leaves, judged by its own cut (<see cref="TopNCut.InRest"/>), so Other lists
    /// exactly what the rest holds, in this window or the compared one.
    /// </summary>
    private Expression<Func<Posting, bool>> InRest(ReportSpec spec, Composed composed, bool previous)
    {
        var undrawn = (previous ? composed.EarlierLeaves! : composed.Leaves)
            .Where(composed.Cut!.InRest)
            .ToList();
        switch (spec.GroupBy)
        {
            case ReportGroupBy.Category:
                var categories = undrawn.Select(l => l.GroupId!.Value).Distinct().ToList();
                return x => categories.Contains(x.Account.Id);
            case ReportGroupBy.Account:
                var accounts = undrawn.Select(l => l.GroupId!.Value).Distinct().ToList();
                return x => x.Row.CounterpartyAccountId != null && accounts.Contains(x.Row.CounterpartyAccountId.Value);
            case ReportGroupBy.Payee:
                List<string?> payees = [.. undrawn.Where(l => !l.NoPayee).Select(l => l.GroupName).Distinct()];
                Expression<Func<Posting, bool>> named = x => x.Row.Payee != null && payees.Contains(x.Row.Payee);
                if (!undrawn.Any(l => l.NoPayee)) return named;
                Expression<Func<Posting, bool>> namedOrNone = x => named.Inline(x) || x.Row.Payee == null;
                return namedOrNone.Expand();
            case ReportGroupBy.CategoryKind:
                var kinds = undrawn.Select(l => l.GroupName).Distinct().ToList();
                return x => kinds.Contains(x.Account.CategoryKind!);
            default:
                // A posting is in a tag's series for each tag it carries, so it is in Other
                // when any of its tags, or its having none, is in the rest.
                var tagged = StoredNotesQuery.InPlayLegs(_db, UndrawnTags(composed, previous));
                Expression<Func<Posting, bool>> anyTag = x => tagged.Contains(x.NotesLegId);
                if (!undrawn.Any(l => l.GroupId is null)) return anyTag;
                var none = Untagged();
                Expression<Func<Posting, bool>> anyTagOrNone = x => anyTag.Inline(x) || none.Inline(x);
                return anyTagOrNone.Expand();
        }
    }

    /// <summary>
    /// The figure <paramref name="drill"/> names in <paramref name="result"/>, and its
    /// currency: the summary's own number, so the drill's total is the cell clicked.
    /// </summary>
    /// <remarks>A group the summary has no figure for counted nothing there: zero, in the
    /// group's currency (an account's own), else the reporting one.</remarks>
    private async Task<(decimal? Amount, string Currency)> FigureAsync(
        ReportResult result, ReportDrill drill, ReportSpec spec, string reporting, CancellationToken cancellationToken)
    {
        switch (drill.By)
        {
            case ReportDrillBy.Total:
                if (drill.Previous) return (result.Previous!.Total, reporting);
                if (drill.Period is not { } period) return (result.Total, reporting);
                return (result.PeriodTotals?.FirstOrDefault(p => p.Period == period) is { } inPeriod
                    ? inPeriod.Amount : 0m, reporting);
            case ReportDrillBy.Rest:
                var rest = result.Rest!;
                if (drill.Previous) return (rest.Previous, reporting);
                if (drill.Period is not { } restPeriod) return (rest.Total, reporting);
                return (rest.ByPeriod?.FirstOrDefault(p => p.Period == restPeriod) is { } restInPeriod
                    ? restInPeriod.Amount : 0m, reporting);
        }

        if (drill.Period is { } cell)
        {
            var row = result.Rows.FirstOrDefault(r => r.Period == cell && !r.IsDirect && Names(drill, r.GroupId, r.GroupName, r.NoPayee));
            if (row is not null) return (row.Amount, row.CurrencyCode ?? reporting);
        }
        else if (result.GroupTotals?.FirstOrDefault(g => Names(drill, g.GroupId, g.GroupName, g.NoPayee)) is { } group)
        {
            return (drill.Previous ? group.Previous : group.Amount, group.CurrencyCode ?? reporting);
        }

        var currency = spec.GroupBy == ReportGroupBy.Account
            ? await _db.Accounts.AsNoTracking()
                  .Where(a => a.Id == drill.GroupId && a.LedgerId == spec.LedgerId)
                  .Select(a => a.CurrencyCode)
                  .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false)
            : null;
        return (0m, currency ?? reporting);
    }

    /// <summary>Whether a summary group, by its id, name and no-payee mark, is the one
    /// <paramref name="drill"/> names, as the summary keys its groups (<see cref="GroupKey"/>).</summary>
    private static bool Names(ReportDrill drill, Guid? groupId, string groupName, bool noPayee) => drill.By switch
    {
        ReportDrillBy.Group => groupId == drill.GroupId,
        ReportDrillBy.Payee => groupId is null && !noPayee && groupName == drill.Payee,
        ReportDrillBy.NoPayee => noPayee,
        ReportDrillBy.Untagged => groupId is null && groupName == UntaggedName,
        ReportDrillBy.Kind => groupId is null && groupName == StoredKind(drill.Kind!.Value),
        _ => false,
    };

    /// <summary>A category kind as <c>accounts.category_kind</c> stores it.</summary>
    private static string StoredKind(ReportCategoryKind kind) => kind switch
    {
        ReportCategoryKind.Expense => "expense",
        ReportCategoryKind.Income => "income",
        _ => "adjustment",
    };

    /// <summary>
    /// The Transactions report's lines from <paramref name="from"/> to <paramref name="to"/>:
    /// every leg of a real account a person reads (not a category, not a holdings sibling,
    /// closed ones included), dated on the spec's basis and filtered from that account's
    /// side, each presented as its own register shows it.
    /// </summary>
    /// <remarks>
    /// <para>One line per account a transaction touches: a transfer between two of the
    /// ledger's accounts is a line on each, and a split is a line per posting.</para>
    /// <para><paramref name="kinds"/> keeps the lines whose other side is a category of an
    /// expense or income kind, or another of the ledger's accounts (Transfer). With none,
    /// every line is kept, those against an adjustment category among them.</para>
    /// <para>As <see cref="CountedAsync"/>, a filter that reads ahead needs the caller's
    /// snapshot open, and this throws without one.</para>
    /// </remarks>
    private async Task<IQueryable<Posting>> ListedAsync(
        ReportSpec spec, IReadOnlyCollection<ReportLineKind>? kinds, DateTime? from, DateTime? to,
        CancellationToken cancellationToken)
    {
        if (ReadsAhead(spec) && _db.Database.CurrentTransaction is null)
            throw new InvalidOperationException(
                "A report filter that reads ahead needs the report's snapshot open around it.");

        // The accounts GET /accounts lists, less its categories: the registers a person
        // reads, so a line is never on an account the sidebar does not show.
        var accounts = await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == spec.LedgerId && a.AccountType != "category")
            .Where(AccountsRepository.NotAHoldingsSibling(_db, spec.LedgerId))
            .Select(a => a.Id)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var q =
            from l in StoredNotesQuery.ListingLegs(_db, ListingScope.Account)
            join a in _db.Accounts.AsNoTracking() on l.Row.AccountId equals a.Id
            join cp in _db.Accounts.AsNoTracking() on l.Row.CounterpartyAccountId equals (Guid?)cp.Id into cps
            from c in cps.DefaultIfEmpty()
            where a.LedgerId == spec.LedgerId
                  && accounts.Contains(a.Id)
                  && !l.Row.IsHidden
                  && l.Row.IsMergedInto == null
            select new Posting
            {
                Row = l.Row, Account = a, NotesLegId = l.NotesLegId, Shown = l.Shown,
                Currency = a.CurrencyCode,
                Date = l.Row.PostedAt,
                CounterpartyKind = c != null && c.AccountType == "category" ? c.CategoryKind : null,
                CountedTagId = null,
                CountedTagName = null,
            };
        if (spec.DateBasis == ReportDateBasis.Tax) q = q.Select(OnImpliedTaxDate());

        if (from is { } start) q = q.Where(x => x.Date >= start);
        if (to is { } end) q = q.Where(x => x.Date < end);

        if (kinds is { Count: > 0 })
        {
            List<string?> categoryKinds =
            [
                .. kinds.Where(k => k != ReportLineKind.Transfer)
                    .Select(k => k == ReportLineKind.Expense ? "expense" : "income"),
            ];
            q = kinds.Contains(ReportLineKind.Transfer)
                ? q.Where(x => x.Row.CounterpartyAccountType != "category" || categoryKinds.Contains(x.CounterpartyKind))
                : q.Where(x => x.Row.CounterpartyAccountType == "category" && categoryKinds.Contains(x.CounterpartyKind));
        }

        return await FilteredAsync(q, spec, PostingSide.Account, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// <paramref name="scope"/>'s lines in <paramref name="query"/>'s order, ending in a
    /// tiebreak that makes every order total, so a page is the same page on every read.
    /// </summary>
    /// <remarks>
    /// A drill's amount is shown in the report's sign, so under Income and Net (the stored
    /// amount negated) largest first is the stored amount smallest first. Lines of one
    /// transaction keep the order their postings were entered in, and a posting's lines
    /// under each tag it is counted under follow one another, by the tag's name.
    /// </remarks>
    private static IOrderedQueryable<Posting> Ordered(LinesScope scope, ReportLinesQuery query)
    {
        var q = scope.Postings;
        var desc = query.Descending;
        var negated = scope.Drilled && scope.Measure != ReportMeasure.Spending;
        var ordered = query.SortBy switch
        {
            ReportLinesSort.Amount => desc != negated
                ? q.OrderByDescending(x => x.Row.Amount)
                : q.OrderBy(x => x.Row.Amount),
            ReportLinesSort.Payee => desc
                ? q.OrderByDescending(x => x.Row.Payee)
                : q.OrderBy(x => x.Row.Payee),
            _ => desc
                ? q.OrderByDescending(x => x.Date).ThenByDescending(x => x.Row.HeaderSeq)
                : q.OrderBy(x => x.Date).ThenBy(x => x.Row.HeaderSeq),
        };
        if (query.SortBy != ReportLinesSort.Date)
            ordered = ordered.ThenByDescending(x => x.Date).ThenByDescending(x => x.Row.HeaderSeq);
        ordered = ordered.ThenBy(x => x.Row.LegIndex).ThenBy(x => x.Row.Id);
        return scope.ByTag ? ordered.ThenBy(x => x.CountedTagName).ThenBy(x => x.CountedTagId) : ordered;
    }

    /// <summary>
    /// How many lines there are and what they come to in the reporting currency, with the
    /// rates their conversion reads: each currency's lines summed per day they are dated
    /// on, converted at that day's rate, as the aggregation converts its cells.
    /// </summary>
    private async Task<LinesTotals> TotalsAsync(LinesScope scope, string reporting, CancellationToken cancellationToken)
    {
        var groups = await scope.Postings
            .GroupBy(x => new
            {
                x.Currency,
                x.Date.Year,
                x.Date.Month,
                // The day matters only for a currency that converts.
                Day = x.Currency != reporting ? x.Date.Day : 1,
                In = x.Row.Amount > 0m,
            })
            .Select(g => new
            {
                g.Key.Currency, g.Key.Year, g.Key.Month, g.Key.Day, g.Key.In,
                Sum = g.Sum(x => x.Row.Amount),
                Count = g.Count(),
            })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var lookup = new ExchangeRateLookup(_db, _clock);
        var needs = lookup.NewNeeds();
        foreach (var g in groups.Where(g => g.Currency != reporting))
            needs.Add(g.Currency, reporting, new DateOnly(g.Year, g.Month, g.Day));
        var rates = await lookup.LoadAsync(scope.LedgerId, needs, cancellationToken).ConfigureAwait(false);

        // Money in and out by the line's own sign, as its register shows it. A missing rate
        // withholds the side it is on, and names itself.
        var moneyIn = Money.Zero;
        var moneyOut = Money.Zero;
        foreach (var g in groups)
        {
            Money converted;
            if (g.Currency == reporting) converted = new Money(g.Sum, null);
            else
            {
                var rate = rates.RateFor(g.Currency, reporting, new DateOnly(g.Year, g.Month, g.Day));
                converted = rate.Unavailable is { } why ? new Money(0m, [why]) : new Money(g.Sum * rate.Rate!.Value, null);
            }
            if (g.In) moneyIn += converted;
            else moneyOut += converted;
        }

        IReadOnlyList<RateUnavailable>? missing = (moneyIn + moneyOut).Why is { } lacking
            ? [.. lacking.Distinct().OrderBy(r => r.Date).ThenBy(r => r.FromCurrency, StringComparer.Ordinal)]
            : null;
        return new LinesTotals(groups.Sum(g => g.Count), rates, moneyIn, moneyOut, missing);
    }

    /// <summary>What every line of a query comes to (<see cref="TotalsAsync"/>).</summary>
    /// <param name="Count">How many lines there are.</param>
    /// <param name="Rates">Every rate a line's conversion reads.</param>
    /// <param name="MoneyIn">The lines above zero, converted, unrounded.</param>
    /// <param name="MoneyOut">The others, converted, unrounded.</param>
    /// <param name="Missing">Every missing rate a line needs, in date order; null when none is.</param>
    private sealed record LinesTotals(
        int Count, ExchangeRateTable Rates, Money MoneyIn, Money MoneyOut, IReadOnlyList<RateUnavailable>? Missing);

    /// <summary>A line as the lines query reads it, before its sign, conversion and
    /// category path are settled in <see cref="LineOf"/>.</summary>
    private sealed class ReportLineRow
    {
        /// <summary>The posting's view row: the key a page is chosen by.</summary>
        public Guid Id { get; init; }
        public Guid HeaderId { get; init; }
        public Guid LegId { get; init; }
        public DateTime PostedAt { get; init; }
        public DateTime? TransactedAt { get; init; }
        public DateTime Date { get; init; }
        public Guid AccountId { get; init; }
        public string AccountName { get; init; } = string.Empty;
        public Guid? CounterpartyAccountId { get; init; }
        public string? CounterpartyAccountName { get; init; }
        public string? Payee { get; init; }
        public string? Memo { get; init; }
        public LegKind NotesKind { get; init; }
        public string? HeaderMemo { get; init; }
        public string[]? Tags { get; init; }
        public string? Status { get; init; }
        public bool IsPending { get; init; }
        public int Postings { get; init; }
        /// <summary>Whether the category the line counts on, or is paid to, is a category
        /// (always, for a drill's line); false for a transfer.</summary>
        public bool ToCategory { get; init; }
        public string? CategoryKind { get; init; }
        public decimal Amount { get; init; }
        public string Currency { get; init; } = string.Empty;
        /// <summary>The tag the line is counted under (<see cref="Posting.CountedTagId"/>).</summary>
        public Guid? CountedTagId { get; init; }
        public string? CountedTagName { get; init; }
    }

    /// <summary>
    /// The clearing status a category's leg is listed with. A category's leg is never
    /// reconciled, so it carries the status of the real account's leg on its other side, the
    /// account that paid it, as that account's register shows it. A posting between two
    /// categories, or a category leg paired with nothing, has no such leg and carries none.
    /// </summary>
    /// <remarks>Every listing of a category's leg reads it: a drill's line
    /// (<see cref="DrilledLineOf"/>) and a category's line in the transaction listing
    /// (<see cref="ListTransactionsAsync"/>), so the two say the same of one posting, and
    /// each says what the listing's <c>cleared</c> filter reads.</remarks>
    private Expression<Func<ResolvedTransactionView, string?>> PayingLegStatus()
    {
        Expression<Func<ResolvedTransactionView, string?>> status = rt =>
            rt.CounterpartyAccountId != null && rt.CounterpartyAccountType != "category"
                ? _db.TxnLegRecon.Where(r => r.LegId == rt.CounterpartyId).Select(r => r.Status).FirstOrDefault()
                  ?? "uncleared"
                : null;
        return status;
    }

    /// <summary>
    /// Whether the posting's other side is its own account's Holdings account
    /// (<c>accounts.holdings_account_id</c>). That account is a brokerage's structure, not
    /// another side a person reads: the brokerage's register leaves it out of the
    /// counterparty slot (<c>InvestmentEventProjector</c>), so a line read from the
    /// brokerage's side names no other side either. The line is still a transfer, listed and
    /// counted.
    /// </summary>
    /// <remarks>Every line read from a real account's side reads it: the Transactions
    /// report's (<see cref="ListedLineOf"/>) and the transaction listing's
    /// (<see cref="ListTransactionsAsync"/>).</remarks>
    private static readonly Expression<Func<Posting, bool>> AgainstOwnHoldings =
        x => x.Account.HoldingsAccountId != null && x.Row.CounterpartyAccountId == x.Account.HoldingsAccountId;

    /// <summary>
    /// A drill's line: a category posting, presented from the real account that paid it, as
    /// that account's register shows it. Its status is that account's leg's
    /// (<see cref="PayingLegStatus"/>).
    /// </summary>
    private Expression<Func<Posting, ReportLineRow>> DrilledLineOf()
    {
        var names = StoredNotesQuery.TagNamesOf(_db, StoredNotesQuery.InPlay);
        var paid = PayingLegStatus();
        Expression<Func<Posting, ReportLineRow>> line = x => new ReportLineRow
        {
            Id = x.Row.Id,
            HeaderId = x.Row.HeaderId,
            LegId = x.Row.CounterpartyId,
            PostedAt = x.Row.PostedAt,
            TransactedAt = x.Row.TransactedAt,
            Date = x.Date,
            AccountId = x.Row.CounterpartyAccountId ?? x.Row.AccountId,
            AccountName = x.Row.CounterpartyAccountName ?? x.Account.Name,
            CounterpartyAccountId = x.Row.AccountId,
            CounterpartyAccountName = x.Account.Name,
            Payee = x.Row.Payee,
            Memo = x.Shown.Memo,
            NotesKind = x.Shown.Kind,
            HeaderMemo = x.Shown.InPlayHeaderMemo,
            Tags = names.Inline(x.NotesLegId),
            Status = paid.Inline(x.Row),
            IsPending = x.Row.IsPending,
            Postings = x.Row.HeaderTotalPostings,
            ToCategory = true,
            CategoryKind = x.Account.CategoryKind,
            Amount = x.Row.Amount,
            Currency = x.Currency,
            CountedTagId = x.CountedTagId,
            CountedTagName = x.CountedTagName,
        };
        return line.Expand();
    }

    /// <summary>A Transactions report line: a real account's own leg, as its register shows
    /// it, with the account on its other side, unless that is the brokerage's own Holdings
    /// account (<see cref="AgainstOwnHoldings"/>).</summary>
    private Expression<Func<Posting, ReportLineRow>> ListedLineOf()
    {
        var names = StoredNotesQuery.TagNamesOf(_db, StoredNotesQuery.InPlay);
        Expression<Func<Posting, ReportLineRow>> line = x => new ReportLineRow
        {
            Id = x.Row.Id,
            HeaderId = x.Row.HeaderId,
            LegId = x.Row.Id,
            PostedAt = x.Row.PostedAt,
            TransactedAt = x.Row.TransactedAt,
            Date = x.Date,
            AccountId = x.Row.AccountId,
            AccountName = x.Account.Name,
            CounterpartyAccountId = AgainstOwnHoldings.Inline(x) ? null : x.Row.CounterpartyAccountId,
            CounterpartyAccountName = AgainstOwnHoldings.Inline(x) ? null : x.Row.CounterpartyAccountName,
            Payee = x.Row.Payee,
            Memo = x.Shown.Memo,
            NotesKind = x.Shown.Kind,
            HeaderMemo = x.Shown.InPlayHeaderMemo,
            Tags = names.Inline(x.NotesLegId),
            Status = x.Row.Status,
            IsPending = x.Row.IsPending,
            Postings = x.Row.HeaderTotalPostings,
            ToCategory = x.Row.CounterpartyAccountType == "category",
            CategoryKind = x.CounterpartyKind,
            Amount = x.Row.Amount,
            Currency = x.Currency,
            CountedTagId = null,
            CountedTagName = null,
        };
        return line.Expand();
    }

    /// <summary>
    /// <paramref name="row"/> as the line the caller receives: a drill's amount in the
    /// report's sign, converted at the rate of the day the report dates it on, and its
    /// category named by its path, as the register names a category.
    /// </summary>
    /// <remarks>
    /// A line's converted amount is rounded on its own to the four places every converted
    /// figure keeps (ADR-0114 D15). A figure converts each day's sum and rounds once, so
    /// where a rate has more places its lines' converted amounts can differ from it by up to
    /// half a unit in the fourth place for each line that converts; the figure is the cell's
    /// either way.
    /// </remarks>
    private static ReportLine LineOf(ReportLineRow row, LinesScope scope, ExchangeRateTable rates, string reporting)
    {
        var amount = scope.Drilled ? InMeasure(scope.Measure, row.Amount) : row.Amount;
        decimal? converted = amount;
        if (row.Currency != reporting)
        {
            var rate = rates.RateFor(row.Currency, reporting, HeaderDates.UtcDay(row.Date));
            converted = rate.Rate is { } r ? ConvertedTotal.Round(amount * r) : null;
        }

        var counterpartyName = scope.Drilled && scope.Tree is { } tree && row.CounterpartyAccountId is { } category
            ? string.Join(AccountPathSeparator, tree.PathOf(category, row.CounterpartyAccountName ?? string.Empty))
            : row.CounterpartyAccountName;
        var kind = row.ToCategory && KindName(row.CategoryKind ?? string.Empty) is { } named ? named : TransferKind;

        return new ReportLine(
            row.HeaderId,
            row.LegId,
            row.PostedAt,
            row.TransactedAt is { } entered ? HeaderDates.UtcDay(entered) : null,
            ImpliedTaxDate.Day(row.TransactedAt, row.PostedAt),
            row.AccountId,
            row.AccountName,
            row.CounterpartyAccountId,
            counterpartyName,
            row.Payee,
            row.Memo,
            row.NotesKind == LegKind.SplitSide ? row.HeaderMemo : null,
            row.Tags ?? [],
            row.Status,
            row.IsPending,
            row.Postings > 1,
            kind,
            amount,
            row.Currency,
            converted,
            row.CountedTagId is { } tagId ? new ReportCountedTag(tagId, row.CountedTagName ?? string.Empty) : null);
    }

    /// <summary>The kind of a line between two of the ledger's accounts.</summary>
    private const string TransferKind = "Transfer";

    /// <summary>What joins a category's names into its path, as <c>account_path</c> joins
    /// them for the register (migration 021).</summary>
    private const string AccountPathSeparator = "/";
}

/// <summary>
/// Every line of a report query, read as it is enumerated, with the snapshot the read holds
/// until this is disposed (<see cref="ReportingRepository.ExportLinesAsync"/>).
/// </summary>
public sealed class ReportLinesExport : IAsyncDisposable
{
    private readonly IDbContextTransaction? _snapshot;

    internal ReportLinesExport(
        string currencyCode, bool byCountedTag, IAsyncEnumerable<ReportLine> lines, IDbContextTransaction? snapshot)
    {
        CurrencyCode = currencyCode;
        ByCountedTag = byCountedTag;
        Lines = lines;
        _snapshot = snapshot;
    }

    /// <summary>The reporting currency each line's converted amount is in.</summary>
    public string CurrencyCode { get; }

    /// <summary>The lines of a Tag report's Total or Other: a posting is a line for each tag
    /// it is counted under, which each line names (<see cref="ReportLine.CountedTag"/>).</summary>
    public bool ByCountedTag { get; }

    /// <summary>The lines, in the query's order; enumerate once.</summary>
    public IAsyncEnumerable<ReportLine> Lines { get; }

    public async ValueTask DisposeAsync()
    {
        if (_snapshot is not null) await _snapshot.DisposeAsync().ConfigureAwait(false);
    }
}
