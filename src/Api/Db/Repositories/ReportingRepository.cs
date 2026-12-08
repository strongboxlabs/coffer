using System.Linq.Expressions;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Presentation;
using Coffer.Domain.Annotations;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// The reusable reporting aggregation layer (ADR-0063). Aggregates over the
/// override-aware <c>resolved_transactions</c> view (effective amount / posted_at
/// / is_hidden, merged rows excluded) joined to <c>accounts</c> for the category
/// kind — LINQ/EF throughout, no raw SQL (the OverviewRepository precedent).
///
/// The measure (spending/income/net) always selects category-leg postings by
/// kind; <see cref="ReportSpec.GroupBy"/> chooses the grouping key:
/// <list type="bullet">
///   <item><b>Category</b> — the category account itself (nests via parent_id, so
///   <see cref="ReportSpec.Rollup"/> applies).</item>
///   <item><b>Account</b> — the real account paired with the categorized posting
///   (the view's counterparty for that posting_index — the cash/credit account
///   that "paid"). Split-safe: each posting_index pairs one category leg with one
///   cash leg.</item>
///   <item><b>Payee</b> — the transaction payee text.</item>
/// </list>
///
/// Sign: per the symmetric-posting model (per-posting sum-to-zero, ADR-0019/0025)
/// the cash leg and the category leg are opposite-signed, so expense-category
/// legs are positive and income-category legs negative. We normalize to positive
/// magnitudes for Spending/Income; Net = income − spending (income +, expense −).
/// <para>The transactions behind a figure, and the Transactions report's lines, are read
/// from the same postings in <c>ReportingRepository.Lines.cs</c>.</para>
/// </summary>
public sealed partial class ReportingRepository
{
    private readonly AppDbContext _db;
    private readonly TimeProvider _clock;

    public ReportingRepository(AppDbContext db, TimeProvider clock)
    {
        _db = db;
        _clock = clock;
    }

    // Pre-rollup intermediate: one row per (month, group, kind, currency), and per day
    // as well for a daily series and for a currency other than the reporting one, which
    // converts at each posting's own date (ADR-0114 D7). NoPayee marks the payee group
    // of transactions with no payee.
    private sealed record Cell(
        int Year, int Month, int Day, Guid? GroupId, string GroupName, Guid? ParentId, string Kind, decimal Sum,
        string Currency, bool NoPayee = false);

    /// <summary>The name a report gives the group of transactions with no payee.</summary>
    private const string NoPayeeName = "(no payee)";

    /// <summary>The name a report by tag gives the group of postings with no tag in play.
    /// It has no id, so a tag someone named the same is a group of its own.</summary>
    private const string UntaggedName = "(untagged)";

    /// <summary>A money figure of the report in the reporting currency, unrounded until
    /// it is returned, with the missing rates it needed (ADR-0114 D9).</summary>
    private readonly record struct Money(decimal Value, IReadOnlyList<RateUnavailable>? Why)
    {
        public static Money Zero => new(0m, null);
        public static Money Of(ReportRow row) => new(row.Amount ?? 0m, row.RateUnavailable);
        public decimal? Amount => Why is null ? Value : null;
        public static Money operator +(Money x, Money y) =>
            new(x.Value + y.Value, x.Why is null ? y.Why : y.Why is null ? x.Why : [.. x.Why.Union(y.Why)]);
        public static Money operator -(Money x) => new(-x.Value, x.Why);
        public static Money Sum(IEnumerable<Money> all) => all.Aggregate(Zero, (a, b) => a + b);
    }

    private static Money SumOf(IEnumerable<ReportRow> rows) => Money.Sum(rows.Select(Money.Of));

    private static ReportRow WithMoney(ReportRow row, Money m) =>
        row with { Amount = m.Amount, RateUnavailable = m.Why };

    /// <summary>A figure as it is returned: rounded once, at the stored money scale.</summary>
    private static decimal? Rounded(decimal? amount) => amount is { } a ? ConvertedTotal.Round(a) : null;

    /// <summary>
    /// One leg a report or listing reads: the view's row, its account, and what the
    /// memo-and-tags rule presents for it from the reader's perspective.
    /// </summary>
    private sealed class Posting
    {
        public ResolvedTransactionView Row { get; init; } = null!;
        public AccountRow Account { get; init; } = null!;

        /// <summary>The leg whose stored presentation <see cref="Shown"/> is.</summary>
        public Guid NotesLegId { get; init; }

        public LegPresentation Shown { get; init; } = null!;

        /// <summary>The currency the posting's money is in: the real account's on its
        /// other side; a posting between two categories takes the category's own.</summary>
        public string Currency { get; init; } = string.Empty;

        /// <summary>The date a report counts the posting on (<see cref="ReportSpec.DateBasis"/>):
        /// its posted date, or its implied tax date (<see cref="ImpliedTaxDate"/>). The range,
        /// the period and the day of the exchange rate all read it. Set by
        /// <see cref="CountedAsync"/>, <see cref="ListedAsync"/> and the transaction listing
        /// (<see cref="ListTransactionsAsync"/>), whose window and date sort read it.</summary>
        public DateTime Date { get; init; }

        /// <summary>The kind of the category on the posting's other side, null when that side
        /// is not a category. Set by <see cref="ListedAsync"/>, whose lines are real
        /// accounts' and are kinded by what they paid; nothing else reads it.</summary>
        public string? CounterpartyKind { get; init; }

        /// <summary>The tag a line of a Tag report's Total or Other is counted under, one line
        /// per tag (<see cref="PerCountedTag"/>); null on every other read.
        /// <see cref="CountedAsync"/> and <see cref="ListedAsync"/>, whose postings the lines
        /// read, set it to null, so reading it translates whether or not it applies.</summary>
        public Guid? CountedTagId { get; init; }

        /// <summary>That tag's name, which orders the lines of one posting.</summary>
        public string? CountedTagName { get; init; }
    }

    /// <summary>The posting, dated on its implied tax date.</summary>
    private static Expression<Func<Posting, Posting>> OnImpliedTaxDate()
    {
        Expression<Func<Posting, Posting>> dated = x => new Posting
        {
            Row = x.Row, Account = x.Account, NotesLegId = x.NotesLegId, Shown = x.Shown, Currency = x.Currency,
            Date = ImpliedTaxDate.Of.Inline(x.Row), CounterpartyKind = x.CounterpartyKind,
            CountedTagId = x.CountedTagId, CountedTagName = x.CountedTagName,
        };
        return dated.Expand();
    }

    /// <summary>
    /// The posting's in-play tags (<see cref="StoredNotesQuery.InPlay"/>), from the leg
    /// <paramref name="fromCounterparty"/> presents it from, include any of
    /// <paramref name="tagIds"/>; or, with <paramref name="untagged"/>, none is in play.
    /// </summary>
    /// <remarks>
    /// Reads the tags' headers first (<see cref="StoredNotesQuery.InPlayTagHeaders"/>),
    /// so the caller runs this and the query it filters in one snapshot.
    /// </remarks>
    private async Task<IQueryable<Posting>> WithInPlayTagAsync(
        IQueryable<Posting> q, Expression<Func<ResolvedTransactionView, bool>> fromCounterparty,
        IReadOnlyCollection<Guid> tagIds, bool untagged, CancellationToken cancellationToken)
    {
        if (tagIds.Count == 0) return untagged ? q.Where(Untagged()) : q;

        var headers = await StoredNotesQuery.InPlayTagHeaders(_db, tagIds)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var has = StoredNotesQuery.HasInPlayTagFrom(_db, fromCounterparty, tagIds, headers);
        if (!untagged)
        {
            Expression<Func<Posting, bool>> posting = x => has.Inline(x.Row);
            return q.Where(posting.Expand());
        }

        // A posting with no tag can be on any header, so the tags' headers bound only the
        // tagged half. The untagged half reads the same leg's tags as the tagged half and
        // as a tag grouping does, so a posting is in one half or the other, never both.
        var none = Untagged();
        Expression<Func<Posting, bool>> either = x => has.Inline(x.Row) || none.Inline(x);
        return q.Where(either.Expand());
    }

    /// <summary>The posting's in-play tags, each once.</summary>
    private Expression<Func<Posting, IEnumerable<TagRow>>> TagsInPlay()
    {
        var tagsOf = StoredNotesQuery.TagsOf(_db, StoredNotesQuery.InPlay);
        Expression<Func<Posting, IEnumerable<TagRow>>> tags = x => tagsOf.Inline(x.NotesLegId);
        return tags.Expand();
    }

    /// <summary>No tag is in play for the posting (<see cref="StoredNotesQuery.Untagged"/>).</summary>
    private Expression<Func<Posting, bool>> Untagged()
    {
        var untagged = StoredNotesQuery.Untagged(_db);
        Expression<Func<Posting, bool>> none = x => untagged.Inline(x.NotesLegId);
        return none.Expand();
    }

    public Task<ReportResult> SummarizeAsync(
        ReportSpec spec, CancellationToken cancellationToken = default) =>
        SummarizeAsync(spec, today: null, cancellationToken);

    /// <summary>
    /// A summary as the app and MCP receive it: <see cref="SummarizeAsync(ReportSpec, DateOnly?, CancellationToken)"/>,
    /// then the ledger's display currency, read once (<see cref="DisplayCurrency"/>),
    /// through <see cref="ReportSummaryDto.From"/>.
    /// </summary>
    /// <remarks>
    /// The one way both callers read a summary, so a figure withheld on a ledger
    /// whose accounts span currencies is withheld from both. Budget progress calls
    /// the aggregation directly, several times per request, and never reads the
    /// currency here.
    /// </remarks>
    public async Task<ReportSummaryDto> SummaryAsync(
        ReportSpec spec, DateOnly? today, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(spec);
        var result = await SummarizeAsync(spec, today, cancellationToken).ConfigureAwait(false);
        var currency = await DisplayCurrency.ForLedgerAsync(_db, spec.LedgerId, cancellationToken).ConfigureAwait(false);
        return ReportSummaryDto.From(result, currency);
    }

    /// <summary>
    /// <see cref="SummarizeAsync(ReportSpec, CancellationToken)"/>, with a sliding
    /// window resolved against the caller's local date.
    /// </summary>
    /// <param name="today">The caller's local date, never part of the spec, which a
    /// saved report persists. A sliding window ends where the register's Scheduled
    /// begins (<see cref="ScheduledBoundary.ScheduledFrom"/>), and an aligned window
    /// snaps from the last instant before it, so the current period is the caller's.
    /// Null (MCP, which has no local date) is the register's own fallback, the server
    /// clock's UTC date (ADR-0104 D5).</param>
    public async Task<ReportResult> SummarizeAsync(
        ReportSpec spec, DateOnly? today, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(spec);

        var reporting = await DisplayCurrency.ForLedgerAsync(_db, spec.LedgerId, cancellationToken)
            .ConfigureAwait(false);

        // A sliding window resolves HERE, against the instant the report runs —
        // see ReportSpec.ResolveWindow for why not at save time. So does the window a
        // comparison reads, which a range with no start refuses.
        var windows = Windows(spec, today);

        // A filter that reads ahead does so in the snapshot the report then reads. A
        // comparison reads its two windows in one too, so a transaction redated across
        // the boundary between the two reads is counted in exactly one of them.
        await using var snapshot = ReadsAhead(spec) || windows.Previous is not null
            ? await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false)
            : null;
        var composed = await ComposeAsync(spec, windows, reporting, spec.TopN, cancellationToken)
            .ConfigureAwait(false);
        return composed.Result;
    }

    /// <summary>
    /// A summary's figures over <paramref name="windows"/>, and beside them what a drill into
    /// one of them reads (<see cref="Composed"/>): the one body every figure of a summary and
    /// of a drill's total comes from. The caller holds whatever snapshot the read needs.
    /// </summary>
    /// <param name="topN">The cut: the spec's, or for a drill into one group, none, so
    /// every group's rows are there whether or not the cut kept them. A cut only chooses
    /// rows; it never changes a cell.</param>
    private async Task<Composed> ComposeAsync(
        ReportSpec spec, ReportWindows windows, string reporting, int? topN, CancellationToken cancellationToken)
    {
        var (rangeFrom, rangeTo) = (windows.From, windows.To);
        var counted = await CountAsync(spec, rangeFrom, rangeTo, reporting, spec.TimeBucket, cancellationToken)
            .ConfigureAwait(false);
        // The previous window through the same code and filters, so its figures stand on
        // the same footing as this window's. Its periods are not compared, so it is
        // counted as one.
        var earlier = windows.Previous is { } previousWindow
            ? await CountAsync(spec, previousWindow.From, previousWindow.To, reporting, ReportTimeBucket.None, cancellationToken)
                .ConfigureAwait(false)
            : null;

        var cells = counted.Cells;
        var byAccount = spec.GroupBy == ReportGroupBy.Account;

        // Grand total = the sum of the cells before rollup, so it stays correct
        // whether or not parent rows are materialized as subtotals. For every
        // dimension but Tag that is the sum of the underlying postings; a tag cell
        // counts a posting once per tag it carries, so a Tag total is the sum of the
        // tag rows, which can exceed the same window's spending.
        var total = SumOf(cells);

        // Per-period totals, on the same footing as Total (before rollup and before
        // top-N), so a chart's column height never comes from re-summing rows that
        // overlap or were cut. Zero-filled across the window when it has both
        // bounds: a period with no postings is a zero, not a missing column.
        var periodTotals = PeriodTotals(spec.TimeBucket, cells, rangeFrom, rangeTo);

        // What a per-period average divides by: every period the window spans, a partial
        // first or last one counted, which is one per period total when the window has
        // both bounds. Open at either end, the window's periods are not known.
        int? periodCount = spec.TimeBucket != ReportTimeBucket.None && rangeFrom is not null && rangeTo is not null
            ? periodTotals.Count
            : null;

        // Each group's own postings, kept for a top-N cut: under rollup the cells
        // below become subtrees, and the rest is summed from these.
        var leaves = cells;

        // Category-tree rollup: parent amounts include descendants. Build the full
        // ancestor set per (period, category) so the model gets the whole tree.
        // The parent map stays null for a flat result.
        // The category tree, read once: roll-up walks it, and every category row is
        // named by its path through it.
        var tree = spec.GroupBy == ReportGroupBy.Category
            ? await CategoryTree.LoadAsync(_db, spec.LedgerId, cancellationToken).ConfigureAwait(false)
            : null;
        IReadOnlyDictionary<Guid, Guid?>? parentOf = null;
        var earlierCells = earlier?.Cells;
        if (spec.Rollup && tree is not null)
        {
            cells = RollUpCategoryTree(tree, cells);
            // Under rollup a parent's previous figure is its subtree's, as its figure is.
            if (earlierCells is not null) earlierCells = RollUpCategoryTree(tree, earlierCells);
            parentOf = tree.ParentOf;
        }

        // Every group's full name (ADR-0104 amendment 2026-11-20): a category's path
        // from its top-level category, else the one name. The client picks what to show.
        IReadOnlyList<string> PathOf(Guid? id, string name) =>
            tree is not null && id is { } category ? tree.PathOf(category, name) : [name];

        // The kind a category-kind group is, by name; null on every other grouping.
        string? KindOf(string groupName) =>
            spec.GroupBy == ReportGroupBy.CategoryKind ? KindName(groupName) : null;

        // The figures beside each amount (ADR-0109 D8): each from unrounded figures,
        // rounded once at its destination, money at its currency's places and a share or
        // a change to one decimal (ADR-0114 D7).
        decimal? AverageOf(Money figure, string currency) =>
            periodCount is { } count && count > 0 && figure.Amount is { } amount
                ? Coffer.Domain.Money.CurrencyMinorUnits.RoundAwayFromZero(amount / count, currency)
                : null;

        // "Nothing" as a figure is shown, at its currency's places. A converted figure can
        // hold a residue under one minor unit (a purchase and its refund converted at two
        // days' rates), shown as zero; a share or a change taken of it would be a percentage
        // in the millions beside a figure that reads as nothing.
        static bool IsNothing(decimal amount, string currency) =>
            Coffer.Domain.Money.CurrencyMinorUnits.RoundAwayFromZero(amount, currency) == 0m;

        // A share of the total, from converted figures, so an account in another currency
        // is measured on the total's footing. Not under Net, whose total can sit near zero
        // or below it, which makes a share meaningless.
        decimal? ShareOf(Money converted) =>
            spec.Measure != ReportMeasure.Net && total.Amount is { } whole && !IsNothing(whole, reporting)
            && converted.Amount is { } part
                ? Percent(part, whole)
                : null;

        (decimal? Previous, decimal? Change, decimal? ChangePercent, bool IsNew) Compared(
            Money figure, Money? before, string currency)
        {
            if (before is not { } then) return (null, null, null, false);
            var previous = Rounded(then.Amount);
            // A change from nothing is no percentage: the group is new, whether or not this
            // window's figure could be converted. A previous figure that needs a missing rate
            // is not nothing; it is unknown.
            var isNew = then.Amount is { } earlierAmount && IsNothing(earlierAmount, currency);
            if (figure.Amount is not { } now || then.Amount is not { } was) return (previous, null, null, isNew);
            var change = Coffer.Domain.Money.CurrencyMinorUnits.RoundAwayFromZero(now - was, currency);
            return (previous, change, isNew ? null : Percent(now - was, Math.Abs(was)), isNew);
        }

        // Each group's figure across the window, keyed as top-N and the rest key it, so the
        // two windows are matched by group, never by a label.
        Dictionary<string, GroupSum> GroupsOf(IEnumerable<ReportRow> rows, Counted window) =>
            rows.GroupBy(GroupKey, StringComparer.Ordinal).ToDictionary(g => g.Key, g =>
            {
                var first = g.First();
                return byAccount
                    ? new GroupSum(first.GroupId, first.GroupName, first.NoPayee, SumOf(g),
                        window.NativeTotal![first.GroupId!.Value], window.CurrencyOf![first.GroupId!.Value])
                    : new GroupSum(first.GroupId, first.GroupName, first.NoPayee, SumOf(g), null, reporting);
            }, StringComparer.Ordinal);
        var groups = GroupsOf(cells, counted);
        var earlierGroups = earlier is null ? null : GroupsOf(earlierCells!, earlier);
        // The groups with money only in the previous window: no cell in this one.
        List<string> previousOnly = earlierGroups is null ? [] : [.. earlierGroups.Keys.Where(k => !groups.ContainsKey(k))];

        // Per-group totals across the window, before top-N: each group's figure
        // whether or not it made the cut. After rollup, so a parent's total is its
        // subtree's, as its rows are. With a comparison, each group the previous window
        // had and this one has not too, at zero.
        // Ordered by the converted figure, so accounts in different currencies rank on
        // one footing; an account's own total is what it shows.
        var totalled = groups.Keys
            .Concat(previousOnly)
            .Select(key =>
            {
                var now = groups.GetValueOrDefault(key);
                var then = earlierGroups?.GetValueOrDefault(key);
                var group = (now ?? then)!;
                var shown = now?.Shown ?? Money.Zero;
                var converted = now?.Converted ?? Money.Zero;
                // Nothing in the previous window is a zero there, not a missing figure.
                var compared = Compared(
                    shown, earlierGroups is null ? (Money?)null : then?.Shown ?? Money.Zero, group.CurrencyCode);
                var figures = new ReportGroupTotal(
                    group.GroupId, group.GroupName, Rounded(shown.Amount), shown.Why, group.CurrencyCode,
                    PathOf(group.GroupId, group.GroupName), group.NoPayee, KindOf(group.GroupName),
                    AverageOf(shown, group.CurrencyCode), ShareOf(converted),
                    compared.Previous, compared.Change, compared.ChangePercent, compared.IsNew,
                    // The missing rates its previous figure needed, as this window's are named
                    // beside its amount: the previous window's own.
                    then?.Shown.Why, PreviousOnly: now is null);
                return (Key: key, Rank: Math.Abs(Rounded(converted.Amount) ?? 0m), Shown: figures);
            })
            .OrderByDescending(g => g.Rank)
            .ThenBy(g => g.Shown.GroupName, StringComparer.Ordinal)
            .ThenBy(g => g.Shown.GroupId)
            // The group of no payee before a payee typed with the same name.
            .ThenByDescending(g => g.Shown.NoPayee)
            .ToList();

        // Top-N by absolute total over the whole range, then keep only those
        // groups' cells (so a time series is limited to the top movers). Keyed by
        // a stable group key (id, or name for the payee dimension). The kept rows
        // are marked drawn or not, and what no drawn row holds is the rest.
        ReportRest? rest = null;
        TopNCut? cut = null;
        if (topN is { } n && n > 0)
        {
            // A group whose total needs a missing rate ranks as nothing: it cannot be
            // measured, so it is never preferred to one that can (ADR-0114 D9). A group
            // with money only in the previous window ranks after every group with money in
            // this one: a cut with room keeps it, so the table lists it beside its previous
            // figure, and a cut without folds its previous money into the rest's.
            var keep = cells
                .GroupBy(GroupKey)
                .Select(g => (g.Key, Now: true, Total: SumOf(g).Amount ?? 0m))
                .Concat(previousOnly.Select(key => (Key: key, Now: false, Total: 0m)))
                .OrderByDescending(x => x.Now)
                .ThenByDescending(x => Math.Abs(x.Total))
                .ThenBy(x => x.Key, StringComparer.Ordinal)
                .Take(n)
                .Select(x => x.Key)
                .ToHashSet();
            cut = new TopNCut(cells, keep, parentOf);
            (cells, rest, var restMoney, var earlierRest) =
                DrawnAndRest(cells, leaves, cut, periodTotals, earlier?.Cells);
            if (rest.Only is { } only)
                rest = rest with { Only = only with { GroupPath = PathOf(only.GroupId, only.GroupName) } };
            var restCompared = Compared(restMoney, earlierRest, reporting);
            rest = rest with
            {
                Average = AverageOf(restMoney, reporting),
                Percent = ShareOf(restMoney),
                Previous = restCompared.Previous,
                Change = restCompared.Change,
                ChangePercent = restCompared.ChangePercent,
                PreviousRateUnavailable = earlierRest?.Why,
                IsNew = restCompared.IsNew,
            };
        }

        // A group with money only before that the cut folded is the rest's, and only the
        // rest's: listed too, its previous money would be counted twice. Every other group
        // is listed whether or not the cut kept it, its figure being the same either way.
        var groupTotals = totalled
            .Where(g => !g.Shown.PreviousOnly || cut is null || cut.KeepsKey(g.Key))
            .Select(g => g.Shown)
            .ToList();

        var rows = cells
            .OrderBy(c => c.Period, StringComparer.Ordinal)
            .ThenByDescending(c => Math.Abs(c.Amount ?? 0m))
            .ThenBy(GroupKey, StringComparer.Ordinal)
            // A parent's subtree row before its own postings' row. Without a cut
            // no row is direct and the order is as it was.
            .ThenBy(c => c.IsDirect)
            .Select(c => byAccount
                ? c with
                {
                    Amount = Rounded(counted.Native![(c.Period, c.GroupId)]),
                    RateUnavailable = null,
                    CurrencyCode = counted.CurrencyOf![c.GroupId!.Value],
                    GroupPath = PathOf(c.GroupId, c.GroupName),
                }
                : c with
                {
                    Amount = Rounded(c.Amount), CurrencyCode = reporting, GroupPath = PathOf(c.GroupId, c.GroupName),
                    Kind = KindOf(c.GroupName),
                })
            .ToList();

        ReportPrevious? previous = null;
        if (windows.Previous is { } window)
        {
            // On the same footing as the total: the previous window's cells before rollup.
            var earlierTotal = SumOf(earlier!.Cells);
            var compared = Compared(total, earlierTotal, reporting);
            previous = new ReportPrevious(
                window.From, window.To, compared.Previous, compared.Change, compared.ChangePercent, earlierTotal.Why,
                compared.IsNew);
        }

        return new Composed(
            new ReportResult(
                rows, Rounded(total.Amount), rangeFrom, rangeTo, periodTotals, groupTotals, rest, total.Why,
                periodCount, AverageOf(total, reporting), previous),
            cut, leaves, earlier?.Cells, tree);
    }

    /// <summary>
    /// A summary as <see cref="ComposeAsync"/> built it: the result, and what a drill into
    /// one of its figures reads beside it.
    /// </summary>
    /// <param name="Result">The summary.</param>
    /// <param name="Cut">The top-N cut that drew its rows and its rest; null without one.</param>
    /// <param name="Leaves">Each group's own cells in the window, before rollup: every group the
    /// window's postings fall in.</param>
    /// <param name="EarlierLeaves">The same for the compared window; null without a comparison.</param>
    /// <param name="Tree">The category tree when the summary groups by category; null otherwise.</param>
    private sealed record Composed(
        ReportResult Result, TopNCut? Cut, IReadOnlyList<ReportRow> Leaves, IReadOnlyList<ReportRow>? EarlierLeaves,
        CategoryTree? Tree);

    /// <summary>
    /// The window <paramref name="spec"/> covers on the caller's <paramref name="today"/>,
    /// and the window its comparison reads (null without one): the one resolution a
    /// summary and a drill into one of its figures share.
    /// </summary>
    /// <param name="today">As <see cref="SummarizeAsync(ReportSpec, DateOnly?, CancellationToken)"/>
    /// takes it: null is the register's fallback, the server clock's UTC date, read once
    /// for both windows.</param>
    /// <param name="compared">False for a read that compares nothing whatever the spec says
    /// (the Transactions report, on which a comparison is inert): no previous window is
    /// resolved, so a range with no start is not refused for one.</param>
    private ReportWindows Windows(ReportSpec spec, DateOnly? today, bool compared = true)
    {
        // Through the register's boundary with or without a date (ADR-0104 D5): a caller
        // that sends none (MCP) ends its window where the register's Scheduled begins on
        // the server's UTC date, as every current value does, rather than at the clock's
        // instant, which would leave out a row dated later today and end a window mid-day.
        var day = ScheduledBoundary.Today(today, _clock);
        var snapAt = ScheduledBoundary.LastCountedInstant(day);
        var end = ScheduledBoundary.ScheduledFrom(day);
        var (from, to) = spec.ResolveWindow(snapAt, end);
        if (!compared) return new ReportWindows(from, to, null);
        // Compared, a range open at its end runs to date, as the window before it does, so
        // the two are counted alike; the result's bounds then say where it stopped.
        (from, to) = spec.ComparedWindow(from, to, end);
        return new ReportWindows(from, to, spec.PreviousWindow(from, to, end));
    }

    /// <summary>A report's resolved window, and the one it is compared with.</summary>
    private sealed record ReportWindows(DateTime? From, DateTime? To, (DateTime From, DateTime To)? Previous);

    /// <summary>
    /// One window's figures before rollup and top-N: a cell per period and group, in the
    /// reporting currency and unrounded; grouped by account, each account's own figures
    /// too, per period and across the window, with its currency.
    /// </summary>
    private sealed record Counted(
        List<ReportRow> Cells,
        IReadOnlyDictionary<(string? Period, Guid? GroupId), decimal>? Native,
        IReadOnlyDictionary<Guid, decimal>? NativeTotal,
        IReadOnlyDictionary<Guid, string>? CurrencyOf);

    /// <summary>One group's figures across a window: converted, and grouped by account its
    /// own, unrounded.</summary>
    private sealed record GroupSum(
        Guid? GroupId, string GroupName, bool NoPayee, Money Converted, decimal? Native, string CurrencyCode)
    {
        /// <summary>The figure the group shows: an account's own, else the converted one.</summary>
        public Money Shown => Native is { } own ? new Money(own, null) : Converted;
    }

    /// <summary><paramref name="part"/> as a percentage of <paramref name="whole"/>, rounded
    /// once to one decimal, away from zero at a midpoint as money is.</summary>
    private static decimal Percent(decimal part, decimal whole) =>
        Math.Round(part * 100m / whole, 1, MidpointRounding.AwayFromZero);

    /// <summary>A category kind as a report names it (<see cref="ReportRow.Kind"/>).</summary>
    private static string? KindName(string kind) => kind switch
    {
        "expense" => "Expense",
        "income" => "Income",
        "adjustment" => "Adjustment",
        _ => null,
    };

    /// <summary>
    /// What <paramref name="spec"/> counts from <paramref name="from"/> to
    /// <paramref name="to"/>, collapsed into periods of <paramref name="bucket"/> per group
    /// (<see cref="Counted"/>). The caller holds the snapshot <see cref="CountedAsync"/> needs.
    /// </summary>
    private async Task<Counted> CountAsync(
        ReportSpec spec, DateTime? from, DateTime? to, string reporting, ReportTimeBucket bucket,
        CancellationToken cancellationToken)
    {
        var q = await CountedAsync(spec, from, to, cancellationToken).ConfigureAwait(false);

        // The day is in the SQL key only for a daily series, and for a posting in
        // another currency, which converts at its own day's rate (ADR-0114 D7). Putting
        // it there for every series would multiply each caller's row count by up to 31
        // (a 13-month trend over 20 categories goes from ~260 rows to ~8000) for data
        // that is collapsed away again.
        var daily = bucket == ReportTimeBucket.Day;

        // Aggregate at month granularity in SQL (Year/Month translate cleanly),
        // keyed by the chosen dimension; coarser buckets + rollup are rolled up in
        // memory. The grouped result is small (#groups × #months).
        var grouped = spec.GroupBy switch
        {
            ReportGroupBy.Account => await q
                .Where(x => x.Row.CounterpartyAccountId != null)
                .GroupBy(x => new
                {
                    x.Date.Year,
                    x.Date.Month,
                    Day = daily || x.Currency != reporting ? x.Date.Day : 1,
                    GroupId = x.Row.CounterpartyAccountId,
                    GroupName = x.Row.CounterpartyAccountName,
                    Kind = x.Account.CategoryKind!,
                    x.Currency,
                })
                .Select(g => new Cell(
                    g.Key.Year, g.Key.Month, g.Key.Day, g.Key.GroupId,
                    g.Key.GroupName ?? "(account)", null, g.Key.Kind, g.Sum(x => x.Row.Amount), g.Key.Currency))
                .ToListAsync(cancellationToken).ConfigureAwait(false),

            // One row per tag, over BOTH levels. See the local function below:
            // the union has to be over POSTING IDENTITY, not over the values
            // being summed.
            ReportGroupBy.Tag => await TagCellsAsync().ConfigureAwait(false),

            // Cash flow: income against expense, per period. The kind was
            // always here — every other arm already selects it into the Cell,
            // because the MEASURE is an allow-list over it — and the only
            // thing missing was the ability to group BY it. GroupId stays null
            // because a kind is not a row in `accounts`; the name is the kind
            // itself, which is also what the client renders.
            ReportGroupBy.CategoryKind => await q
                .GroupBy(x => new
                {
                    x.Date.Year,
                    x.Date.Month,
                    Day = daily || x.Currency != reporting ? x.Date.Day : 1,
                    Kind = x.Account.CategoryKind!,
                    x.Currency,
                })
                .Select(g => new Cell(
                    g.Key.Year, g.Key.Month, g.Key.Day, null,
                    g.Key.Kind, null, g.Key.Kind, g.Sum(x => x.Row.Amount), g.Key.Currency))
                .ToListAsync(cancellationToken).ConfigureAwait(false),

            // A transaction with no payee is its own group, named "(no payee)" and
            // marked as such, so a payee someone typed as "(no payee)" stays a group of
            // its own rather than merging into it.
            ReportGroupBy.Payee => await q
                .GroupBy(x => new
                {
                    x.Date.Year,
                    x.Date.Month,
                    Day = daily || x.Currency != reporting ? x.Date.Day : 1,
                    x.Row.Payee,
                    Kind = x.Account.CategoryKind!,
                    x.Currency,
                })
                .Select(g => new Cell(
                    g.Key.Year, g.Key.Month, g.Key.Day, null,
                    g.Key.Payee ?? NoPayeeName, null, g.Key.Kind, g.Sum(x => x.Row.Amount), g.Key.Currency,
                    g.Key.Payee == null))
                .ToListAsync(cancellationToken).ConfigureAwait(false),

            _ => await q
                .GroupBy(x => new
                {
                    x.Date.Year,
                    x.Date.Month,
                    Day = daily || x.Currency != reporting ? x.Date.Day : 1,
                    CategoryId = x.Account.Id,
                    x.Account.Name,
                    x.Account.ParentId,
                    Kind = x.Account.CategoryKind!,
                    x.Currency,
                })
                .Select(g => new Cell(
                    g.Key.Year, g.Key.Month, g.Key.Day, g.Key.CategoryId,
                    g.Key.Name, g.Key.ParentId, g.Key.Kind, g.Sum(x => x.Row.Amount), g.Key.Currency))
                .ToListAsync(cancellationToken).ConfigureAwait(false),
        };

        // Tag cells, kept out of the switch because the dimension needs two
        // passes and the switch arms are single expressions.
        //
        // ATTRIBUTION IS PER POSTING: each posting counts under the tags in play
        // for it as its real account shows it, and under nothing a sibling line
        // carries, so the rent line's money is never charged to the utilities
        // line's tag. A posting's tags are taken distinct by tag, so a tag on both
        // the transaction and the line counts the posting once.
        async Task<List<Cell>> TagCellsAsync()
        {
            var tagged = await q
                .SelectMany(TagsInPlay(), (x, t) => new
                {
                    x.Date.Year,
                    x.Date.Month,
                    Day = daily || x.Currency != reporting ? x.Date.Day : 1,
                    t.Id,
                    t.Name,
                    Kind = x.Account.CategoryKind!,
                    x.Row.Amount,
                    x.Currency,
                })
                .GroupBy(y => new { y.Year, y.Month, y.Day, y.Id, y.Name, y.Kind, y.Currency })
                .Select(g => new Cell(
                    g.Key.Year, g.Key.Month, g.Key.Day, g.Key.Id,
                    g.Key.Name, null, g.Key.Kind, g.Sum(y => y.Amount), g.Key.Currency))
                .ToListAsync(cancellationToken).ConfigureAwait(false);

            // Untagged postings get their own row rather than being dropped.
            // Without it the report's total silently disagrees with the same
            // period's spending report, and the reader has no way to see that
            // the difference is "money you never tagged" rather than an error.
            // Untagged is the complement of what the cells above count, so every
            // posting is in a tag's cell or in "(untagged)", never both, never neither.
            var untagged = await q
                .Where(Untagged())
                .GroupBy(x => new
                {
                    x.Date.Year,
                    x.Date.Month,
                    Day = daily || x.Currency != reporting ? x.Date.Day : 1,
                    Kind = x.Account.CategoryKind!,
                    x.Currency,
                })
                .Select(g => new Cell(
                    g.Key.Year, g.Key.Month, g.Key.Day, null,
                    UntaggedName, null, g.Key.Kind, g.Sum(x => x.Row.Amount), g.Key.Currency))
                .ToListAsync(cancellationToken).ConfigureAwait(false);

            tagged.AddRange(untagged);
            return tagged;
        }

        // Into the reporting currency: a cell in another currency is one day's postings,
        // converted at that day's rate (ADR-0114 D7); one in the reporting currency is
        // already there. The day is the one the report dates the posting on, so on the
        // tax-date basis it is the implied tax date's. Every rate in one load. Unrounded
        // until each figure is returned.
        var lookup = new ExchangeRateLookup(_db, _clock);
        var needs = lookup.NewNeeds();
        foreach (var g in grouped.Where(g => g.Currency != reporting))
            needs.Add(g.Currency, reporting, new DateOnly(g.Year, g.Month, g.Day));
        var rates = await lookup.LoadAsync(spec.LedgerId, needs, cancellationToken).ConfigureAwait(false);
        Money InReporting(Cell g)
        {
            var value = InMeasure(spec.Measure, g.Sum);
            if (g.Currency == reporting) return new Money(value, null);
            var rate = rates.RateFor(g.Currency, reporting, new DateOnly(g.Year, g.Month, g.Day));
            return rate.Unavailable is { } why ? new Money(0m, [why]) : new Money(value * rate.Rate!.Value, null);
        }

        // Collapse months into the requested bucket + (period, group) key.
        var cells = grouped
            .GroupBy(g => new
            {
                Period = PeriodLabel(bucket, g.Year, g.Month, g.Day),
                g.GroupId,
                g.GroupName,
                g.ParentId,
                g.NoPayee,
            })
            .Select(g =>
            {
                var m = Money.Sum(g.Select(InReporting));
                return new ReportRow(
                    g.Key.Period, g.Key.GroupId, g.Key.GroupName, g.Key.ParentId, m.Amount,
                    RateUnavailable: m.Why, NoPayee: g.Key.NoPayee);
            })
            .ToList();

        // Grouped by account, a row is that account's own figure, so it stays in the
        // account's currency and needs no rate (ADR-0114 D7): its sum per period and
        // across the window, unconverted. The cells above stay converted, because the
        // totals, the rest and the top-N ranking combine accounts. Each account's
        // postings are in its own currency (the projection above), so one per group.
        if (spec.GroupBy != ReportGroupBy.Account) return new Counted(cells, null, null, null);
        var native = grouped
            .GroupBy(g => (Period: PeriodLabel(bucket, g.Year, g.Month, g.Day), g.GroupId))
            .ToDictionary(g => g.Key, g => g.Sum(c => InMeasure(spec.Measure, c.Sum)));
        var nativeTotal = grouped
            .GroupBy(g => g.GroupId)
            .ToDictionary(g => g.Key!.Value, g => g.Sum(c => InMeasure(spec.Measure, c.Sum)));
        var currencyOf = grouped
            .GroupBy(g => g.GroupId)
            .ToDictionary(g => g.Key!.Value, g => g.First().Currency);
        return new Counted(cells, native, nativeTotal, currencyOf);
    }

    /// <summary>
    /// A category posting's stored amount, <paramref name="sum"/>, in the measure's sign:
    /// what a cell adds up and what a drill-down's line shows.
    /// </summary>
    /// <remarks>
    /// <para>A category's kind is not a property of the posting: there is no such thing as
    /// an income leg or an expense leg, only a leg posted to a category marked one way or
    /// the other. The sign is the data's, and either kind can carry either sign: a refund
    /// posted to an expense category is negative, a reversal of income is positive.</para>
    /// <para>So nothing here branches on the sign, and Net does not branch on kind at all.
    /// Spending reports the stored amount; Income and Net negate it. The familiar "income
    /// up, costs down" reading of a Net report is a consequence of how those postings
    /// usually sum, not a rule this applies, which is why a refund correctly RAISES net
    /// instead of deepening a cost.</para>
    /// </remarks>
    private static decimal InMeasure(ReportMeasure measure, decimal sum) =>
        measure == ReportMeasure.Spending ? sum : -sum;

    /// <summary>The category kinds a measure counts: the only categories it reads, so the
    /// lines behind a figure of the measure (<see cref="CountedAsync"/>'s, which every drill
    /// and the budget's reads) are of these kinds and no other.</summary>
    private static string[] KindsOf(ReportMeasure measure) => measure switch
    {
        ReportMeasure.Spending => ["expense"],
        ReportMeasure.Income => ["income"],
        _ => ["income", "expense"],   // Net
    };

    /// <summary>
    /// Whether <see cref="CountedAsync"/> reads ahead for <paramref name="spec"/>'s filters
    /// (the tags' headers, the text's matches, a category's subtree), so the caller holds a
    /// <see cref="ReadSnapshot"/> across it and the query it returns.
    /// </summary>
    private static bool ReadsAhead(ReportSpec spec) =>
        spec.TagIds is { Count: > 0 } || spec.CategoryIds is { Count: > 0 } || !string.IsNullOrWhiteSpace(spec.Text);

    /// <summary>
    /// The postings <paramref name="spec"/> counts from <paramref name="from"/> to
    /// <paramref name="to"/>, each dated on its basis, before they are grouped: the one
    /// definition of what a report's figure holds, so a drill into a figure and the
    /// figure cannot disagree.
    /// </summary>
    /// <remarks>
    /// <para>Category postings of the measure's kinds only, which inherently excludes a
    /// transfer between two real accounts (it has no category leg): spending is
    /// expense-category postings, transfers excluded. Hidden and merged transactions are
    /// left out. Each posting carries the memo-and-tags rule's presentation from the real
    /// account it pairs with, which is what a tag filter, a text filter or a tag grouping
    /// reads. A posting between two categories is read from the category it is grouped
    /// on: its own, or the other one when the report groups by the account a posting
    /// pairs with.</para>
    /// <para>A posting's money is in the currency of the real account on its other side,
    /// the one that paid; a posting between two categories has none and takes the
    /// category's own, as the transaction listing names it. Grouped by account, the
    /// posting is read from the account it is grouped under, so it is in that account's
    /// currency, and each row is in one currency (ADR-0114 D7).</para>
    /// <para>The range is half-open, on <see cref="Posting.Date"/>. The filters follow it
    /// (<see cref="FilteredAsync"/>); when <see cref="ReadsAhead"/>, the caller holds a
    /// <see cref="ReadSnapshot"/> open across this and the query it runs, and without
    /// one this throws rather than read two states of the ledger.</para>
    /// </remarks>
    private async Task<IQueryable<Posting>> CountedAsync(
        ReportSpec spec, DateTime? from, DateTime? to, CancellationToken cancellationToken)
    {
        if (ReadsAhead(spec) && _db.Database.CurrentTransaction is null)
            throw new InvalidOperationException(
                "A report filter that reads ahead needs the report's snapshot open around it.");

        var kinds = KindsOf(spec.Measure);
        var groupedOnCounterparty = spec.GroupBy == ReportGroupBy.Account;
        var q =
            from l in StoredNotesQuery.ReportLegs(_db, groupedOnCounterparty)
            join a in _db.Accounts.AsNoTracking() on l.Row.AccountId equals a.Id
            join cp in _db.Accounts.AsNoTracking() on l.Row.CounterpartyAccountId equals (Guid?)cp.Id into cps
            from c in cps.DefaultIfEmpty()
            where a.LedgerId == spec.LedgerId
                  && a.AccountType == "category"
                  && a.CategoryKind != null
                  && kinds.Contains(a.CategoryKind)
                  && !l.Row.IsHidden
                  && l.Row.IsMergedInto == null
            select new Posting
            {
                Row = l.Row, Account = a, NotesLegId = l.NotesLegId, Shown = l.Shown,
                Currency = c != null && (groupedOnCounterparty || c.AccountType != "category")
                    ? c.CurrencyCode
                    : a.CurrencyCode,
                Date = l.Row.PostedAt,
                CountedTagId = null,
                CountedTagName = null,
            };
        if (spec.DateBasis == ReportDateBasis.Tax) q = q.Select(OnImpliedTaxDate());

        if (from is { } start) q = q.Where(x => x.Date >= start);
        if (to is { } end) q = q.Where(x => x.Date < end);

        var side = groupedOnCounterparty ? PostingSide.CategoryOnCounterparty : PostingSide.Category;
        return await FilteredAsync(q, spec, side, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Which leg of a posting the filters read (<see cref="FilteredAsync"/>).</summary>
    private enum PostingSide
    {
        /// <summary>A category's posting, as a report counts it, read from the real account
        /// that paid it.</summary>
        Category,

        /// <summary>A category's posting read from the account it pairs with, whatever that
        /// is: a report grouped by the account each posting pairs with.</summary>
        CategoryOnCounterparty,

        /// <summary>A real account's own leg, as the Transactions report lists it, read from
        /// that account: the money moved in it, and the category is on its other side.</summary>
        Account,
    }

    /// <summary>
    /// <paramref name="q"/> narrowed by <paramref name="spec"/>'s filters: each one unset
    /// is no filter; within one the values match any of them; across them all must hold.
    /// Each reads the posting from <paramref name="side"/>, so a report's posting and the
    /// real account's line that paid it match the same filters.
    /// </summary>
    private async Task<IQueryable<Posting>> FilteredAsync(
        IQueryable<Posting> q, ReportSpec spec, PostingSide side, CancellationToken cancellationToken)
    {
        var onAccount = side == PostingSide.Account;

        // Each id list is materialized so EF sends it as one array parameter rather than
        // unrolling one OR per id.
        if (spec.AccountIds is { Count: > 0 } accounts)
        {
            // The real account the money moved in: the key a report by account groups on,
            // and a listed line's own account.
            var ids = accounts.ToList();
            q = onAccount
                ? q.Where(x => ids.Contains(x.Row.AccountId))
                : q.Where(x => x.Row.CounterpartyAccountId != null && ids.Contains(x.Row.CounterpartyAccountId.Value));
        }

        if (spec.CategoryIds is { Count: > 0 } categories)
        {
            // The category the money went to or came from: a report's posting is on it, and
            // a listed line has it on its other side.
            var tree = await CategoryTree.LoadAsync(_db, spec.LedgerId, cancellationToken).ConfigureAwait(false);
            var ids = tree.Subtrees(categories).ToList();
            q = onAccount
                ? q.Where(x => x.Row.CounterpartyAccountId != null && ids.Contains(x.Row.CounterpartyAccountId.Value))
                : q.Where(x => ids.Contains(x.Account.Id));
        }

        if (spec.Payees is { Count: > 0 } || spec.NoPayee)
        {
            // Exact and case-sensitive, as a report by payee keys its rows.
            List<string?> names = [.. spec.Payees ?? []];
            q = spec.NoPayee
                ? q.Where(x => x.Row.Payee == null || names.Contains(x.Row.Payee))
                : q.Where(x => names.Contains(x.Row.Payee));
        }

        if (spec.TagIds is { Count: > 0 } || spec.Untagged)
            // The tags in play for the posting, as the real account shows it: on a
            // split entered from that real account the transaction's tags count for
            // every line's money, a line's own count for that line, and a
            // category-side override never counts. A listed line is that account's own.
            q = await WithInPlayTagAsync(
                    q,
                    onAccount
                        ? StoredNotesQuery.ListingFromCounterparty(ListingScope.Account)
                        : StoredNotesQuery.ReportFromCounterparty(side == PostingSide.CategoryOnCounterparty),
                    spec.TagIds ?? [], spec.Untagged, cancellationToken)
                .ConfigureAwait(false);

        // The size of the amount the report counts, in the posting's own currency: the
        // category leg's amount, or a listed line's own, whatever its sign. The two legs of
        // a posting are the same size when they are in one currency.
        if (spec.MinAmount is { } min) q = q.Where(x => x.Row.Amount >= min || x.Row.Amount <= -min);
        if (spec.MaxAmount is { } max) q = q.Where(x => x.Row.Amount <= max && x.Row.Amount >= -max);

        if (spec.Cleared is { } cleared)
        {
            // The status of the real account's leg, the one that paid: a category leg is
            // never reconciled, so the posting's own status says nothing. A leg with no
            // reconciliation row is uncleared; pending counts as not cleared whatever its
            // status, as the register leaves it out of its cleared view. A posting between
            // two categories has no such leg and matches neither value. A listed line is
            // the real account's leg itself, and the view carries its status.
            if (onAccount)
            {
                q = cleared == ReportCleared.Cleared
                    ? q.Where(x => !x.Row.IsPending && x.Row.Status == "cleared")
                    : q.Where(x => x.Row.IsPending || x.Row.Status != "cleared");
            }
            else
            {
                var clearedLegs = _db.TxnLegRecon
                    .Where(r => r.LedgerId == spec.LedgerId && r.Status == "cleared")
                    .Select(r => r.LegId);
                q = q.Where(x => x.Row.CounterpartyAccountId != null && x.Row.CounterpartyAccountType != "category");
                q = cleared == ReportCleared.Cleared
                    ? q.Where(x => !x.Row.IsPending && clearedLegs.Contains(x.Row.CounterpartyId))
                    : q.Where(x => x.Row.IsPending || !clearedLegs.Contains(x.Row.CounterpartyId));
            }
        }

        if (!string.IsNullOrWhiteSpace(spec.Text))
            q = await MatchingTextAsync(q, spec.LedgerId, spec.Text.Trim(), onAccount, cancellationToken)
                .ConfigureAwait(false);

        return q;
    }

    /// <summary>
    /// The postings whose payee, memo shown, check number, category name or in-play tag
    /// name contains <paramref name="text"/>, case-insensitive: what the register's search
    /// matches (ADR-0108 D2), read from the leg each posting is presented from.
    /// </summary>
    /// <remarks>
    /// <para>The text is matched as written: a <c>%</c> or <c>_</c> in it is that
    /// character, not a wildcard.</para>
    /// <para>The ledger's tags and categories whose names match are few, so they are read
    /// first as values. The headers that can match by anything else are read first too, as
    /// the listing reads them: those whose payee or check number matches, those with a leg
    /// whose stored memo matches, and those with a matching tag in play. Those headers, as a
    /// list of values, bound the rows before any leg is joined to its other leg; only then
    /// is each posting matched exactly on what it shows.</para>
    /// <para>A real account's own line (<paramref name="onAccount"/>) is matched by the
    /// account on its other side, as its register matches its counterparty: a category,
    /// or for a transfer the other account. A report's posting is matched by its own
    /// category.</para>
    /// </remarks>
    private async Task<IQueryable<Posting>> MatchingTextAsync(
        IQueryable<Posting> q, Guid ledgerId, string text, bool onAccount, CancellationToken cancellationToken)
    {
        var pattern = "%" + LikeLiteral(text) + "%";
        var tagIds = await _db.Tags.AsNoTracking()
            .Where(t => t.LedgerId == ledgerId && EF.Functions.ILike(t.Name, pattern, LikeEscape))
            .Select(t => t.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var namedIds = await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledgerId && (onAccount || a.AccountType == "category")
                        && EF.Functions.ILike(a.Name, pattern, LikeEscape))
            .Select(a => a.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        Expression<Func<Posting, bool>> named = onAccount
            ? x => x.Row.CounterpartyAccountId != null && namedIds.Contains(x.Row.CounterpartyAccountId.Value)
            : x => namedIds.Contains(x.Account.Id);

        var headerHeaders = _db.TxnHeaders
            .Where(h => h.LedgerId == ledgerId)
            .Where(h => (h.Payee != null && EF.Functions.ILike(h.Payee, pattern, LikeEscape))
                        || (h.CheckNumber != null && EF.Functions.ILike(h.CheckNumber, pattern, LikeEscape)))
            .Select(h => h.Id);
        var memoHeaders = _db.StoredLegPresentations
            .Where(m => m.LedgerId == ledgerId)
            .Where(m => (m.Memo != null && EF.Functions.ILike(m.Memo, pattern, LikeEscape))
                        || (m.HeaderMemo != null && EF.Functions.ILike(m.HeaderMemo, pattern, LikeEscape)))
            .Select(m => m.HeaderId);
        var candidates = await (tagIds.Count == 0
                ? headerHeaders.Union(memoHeaders)
                : headerHeaders.Union(memoHeaders).Union(StoredNotesQuery.InPlayTagHeaders(_db, tagIds)))
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var tagged = StoredNotesQuery.InPlayLegs(_db, tagIds);
        Expression<Func<Posting, bool>> bounded = x => candidates.Contains(x.Row.HeaderId) || named.Inline(x);
        Expression<Func<Posting, bool>> matches = x =>
            (x.Row.Payee != null && EF.Functions.ILike(x.Row.Payee, pattern, LikeEscape))
            || (x.Shown.Memo != null && EF.Functions.ILike(x.Shown.Memo, pattern, LikeEscape))
            || (x.Shown.InPlayHeaderMemo != null && EF.Functions.ILike(x.Shown.InPlayHeaderMemo, pattern, LikeEscape))
            || (x.Row.CheckNumber != null && EF.Functions.ILike(x.Row.CheckNumber, pattern, LikeEscape))
            || named.Inline(x)
            || tagged.Contains(x.NotesLegId);
        return q.Where(bounded.Expand()).Where(matches.Expand());
    }

    /// <summary>The escape character <see cref="LikeLiteral"/> escapes with, named because EF
    /// otherwise writes <c>ESCAPE ''</c>.</summary>
    private const string LikeEscape = "\\";

    /// <summary><paramref name="text"/> as a LIKE pattern that matches exactly it.</summary>
    private static string LikeLiteral(string text) => text
        .Replace(LikeEscape, LikeEscape + LikeEscape, StringComparison.Ordinal)
        .Replace("%", LikeEscape + "%", StringComparison.Ordinal)
        .Replace("_", LikeEscape + "_", StringComparison.Ordinal);

    /// <summary>
    /// The rows a top-N cut keeps, each marked drawn or not, with the extra rows
    /// for a kept parent's own postings, and the rest: the postings no drawn row
    /// holds, which a chart shows as one series.
    /// </summary>
    /// <remarks>
    /// <para>Drawn rows never overlap, so stacked with the rest they come to each
    /// period's total. Flat, every kept row is drawn, because each holds only its
    /// group's own postings. Rolled up, a kept row holds its whole subtree, so it is
    /// drawn only when no kept row lies below it. A kept row that has one is drawn
    /// by its kept descendants and by its own postings, which come back as
    /// <see cref="ReportRow.IsDirect"/> rows; without them a parent's own postings
    /// would be drawn nowhere.</para>
    /// <para>The rest is summed from the postings no drawn row holds, rather than
    /// taken as the period total less the drawn rows. The two agree exactly when
    /// the drawn rows and the rest partition the money, which is what the tests
    /// check; subtracting would make that hold whatever was drawn.</para>
    /// </remarks>
    /// <param name="cells">Every group's rows before the cut, rolled up when the report is.</param>
    /// <param name="leaves">Every group's own postings, before rollup.</param>
    /// <param name="cut">The cut: what it keeps, and the series of the rest each group's
    /// own postings fall in.</param>
    /// <param name="periodTotals">The periods the rest is reported for, in order.</param>
    /// <param name="earlierLeaves">With a comparison, the previous window's own postings per
    /// group, before rollup; null without one.</param>
    /// <returns>The rows, the rest, the rest's unrounded total, and with a comparison the
    /// previous window's money in the same series: THIS cut applied to that window's
    /// postings, so a series is in the rest in both windows or in neither.</returns>
    private static (List<ReportRow> Rows, ReportRest Undrawn, Money UndrawnMoney, Money? EarlierUndrawn) DrawnAndRest(
        IReadOnlyList<ReportRow> cells,
        IReadOnlyList<ReportRow> leaves,
        TopNCut cut,
        IReadOnlyList<ReportPeriodTotal> periodTotals,
        IReadOnlyList<ReportRow>? earlierLeaves)
    {
        var rows = cells
            .Where(cut.Keeps)
            .Select(c => c with { Drawn = c.GroupId is not { } id || !cut.HasKeptBelow(id) })
            .ToList();

        // A kept parent drawn by its kept descendants: its own postings, one row per
        // period, under its own id.
        rows.AddRange(leaves
            .Where(l => cut.IsRolledUp && l.GroupId is { } id && cut.IsKept(id) && cut.HasKeptBelow(id))
            .Select(l => l with { Drawn = true, IsDirect = true }));

        var undrawn = leaves
            .Select(l => (Series: cut.SeriesOf(l), Cell: l))
            .Where(x => x.Series is not null)
            .ToList();
        var byPeriod = undrawn
            .Where(x => x.Cell.Period is not null)
            .GroupBy(x => x.Cell.Period!, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => SumOf(g.Select(x => x.Cell)), StringComparer.Ordinal);
        var series = undrawn
            .Select(x => x.Series!.Value)
            .DistinctBy(s => s.Key, StringComparer.Ordinal)
            .ToList();

        var restTotal = SumOf(undrawn.Select(x => x.Cell));
        var rest = new ReportRest(
            series.Count,
            Rounded(restTotal.Amount),
            periodTotals.Select(p =>
            {
                var m = byPeriod.GetValueOrDefault(p.Period, Money.Zero);
                return new ReportPeriodTotal(p.Period, Rounded(m.Amount), m.Why);
            }).ToList(),
            // One series is named by its group, so a chart labels it rather than "Other (1)".
            series.Count == 1 ? series[0].Group : null,
            restTotal.Why);

        // Whether a posting is drawn depends on the cut and the tree, not on its window:
        // the kept groups and those above them come from this window alone.
        Money? earlierRest = earlierLeaves is null
            ? null
            : SumOf(earlierLeaves.Where(cut.InRest));

        return (rows, rest, restTotal, earlierRest);
    }

    /// <summary>
    /// A top-N cut: the groups it keeps, and for each group's own postings the series of
    /// the rest they fall in, or none when a drawn row holds them. The summary's rows and
    /// rest are drawn by it (<see cref="DrawnAndRest"/>), and a drill into Other lists what
    /// it leaves undrawn, so the two cannot disagree.
    /// </summary>
    private sealed class TopNCut
    {
        private readonly HashSet<string> _keep;
        private readonly IReadOnlyDictionary<Guid, Guid?>? _parentOf;
        private readonly HashSet<Guid> _aboveKept = [];
        private readonly Dictionary<Guid, string> _nameOf;

        /// <param name="cells">Every group's rows before the cut, rolled up when the report is.</param>
        /// <param name="keep">The group keys the cut keeps.</param>
        /// <param name="parentOf">The category tree when the report is rolled up; null when it is flat.</param>
        public TopNCut(IReadOnlyList<ReportRow> cells, HashSet<string> keep, IReadOnlyDictionary<Guid, Guid?>? parentOf)
        {
            _keep = keep;
            _parentOf = parentOf;

            // Every category with a kept row somewhere below it. Empty for a flat
            // result, where no row lies below another.
            if (parentOf is not null)
            {
                foreach (var kept in cells.Where(Keeps))
                {
                    if (kept.GroupId is not { } id) continue;
                    var cur = parentOf.GetValueOrDefault(id);
                    var guard = 0;
                    while (cur is { } node && guard++ < 100 && _aboveKept.Add(node))
                        cur = parentOf.GetValueOrDefault(node);
                }
            }

            // The rolled-up rows' names, for a dropped subtree named at its highest category.
            _nameOf = cells
                .Where(c => c.GroupId is not null)
                .GroupBy(c => c.GroupId!.Value)
                .ToDictionary(g => g.Key, g => g.First().GroupName);
        }

        /// <summary>Whether the cut is over a rolled-up category tree, where a row can lie below another.</summary>
        public bool IsRolledUp => _parentOf is not null;

        /// <summary>Whether the cut keeps <paramref name="row"/>'s group.</summary>
        public bool Keeps(ReportRow row) => _keep.Contains(GroupKey(row));

        /// <summary>Whether the cut keeps the group of key <paramref name="key"/> (<see cref="GroupKey"/>).</summary>
        public bool KeepsKey(string key) => _keep.Contains(key);

        /// <summary>Whether the cut keeps the category <paramref name="id"/>.</summary>
        public bool IsKept(Guid id) => _keep.Contains(id.ToString());

        /// <summary>Whether a kept row lies below the category <paramref name="id"/>.</summary>
        public bool HasKeptBelow(Guid id) => _aboveKept.Contains(id);

        /// <summary>Whether <paramref name="leaf"/>, a group's own postings, is in the rest.</summary>
        public bool InRest(ReportRow leaf) => SeriesOf(leaf) is not null;

        /// <summary>The series of the rest a group's own postings, <paramref name="leaf"/>, fall
        /// in, with the group that names it; null when a drawn row holds them.</summary>
        public (string Key, ReportRestGroup Group)? SeriesOf(ReportRow leaf)
        {
            if (_parentOf is null || leaf.GroupId is not { } id)
                return Keeps(leaf)
                    ? null
                    : (GroupKey(leaf), new ReportRestGroup(leaf.GroupId, leaf.GroupName, IsDirect: false, NoPayee: leaf.NoPayee));

            // Kept: drawn whole, or by its own row when a kept row lies below it.
            if (IsKept(id)) return null;
            // Not kept, but a kept row lies below it: its own postings are a series of the rest.
            if (_aboveKept.Contains(id))
                return ("direct:" + GroupKey(leaf), new ReportRestGroup(id, leaf.GroupName, IsDirect: true));

            // In the rest with its whole subtree, unless a kept ancestor draws it whole.
            // The series is the highest category above it in the same position, so a
            // dropped parent and its children are one series. A category with a kept
            // row below it ends the walk: nothing above it can draw this one whole,
            // since a row drawn whole has no kept row below it.
            var top = id;
            var cur = _parentOf.GetValueOrDefault(id);
            var guard = 0;
            while (cur is { } node && guard++ < 100)
            {
                if (_aboveKept.Contains(node)) break;
                if (IsKept(node)) return null;
                top = node;
                cur = _parentOf.GetValueOrDefault(node);
            }
            return (top.ToString(), new ReportRestGroup(
                top, _nameOf.TryGetValue(top, out var name) ? name : leaf.GroupName, IsDirect: false));
        }
    }

    /// <summary>
    /// One total per period of <paramref name="bucket"/>: every period the window
    /// spans when it has both bounds, else the periods that have postings. Empty
    /// for <see cref="ReportTimeBucket.None"/>, whose one total is
    /// <see cref="ReportResult.Total"/>.
    /// </summary>
    private static List<ReportPeriodTotal> PeriodTotals(
        ReportTimeBucket bucket, IEnumerable<ReportRow> cells, DateTime? from, DateTime? to)
    {
        if (bucket == ReportTimeBucket.None) return [];

        var sums = cells
            .Where(c => c.Period is not null)
            .GroupBy(c => c.Period!)
            .ToDictionary(g => g.Key, g => SumOf(g), StringComparer.Ordinal);

        static ReportPeriodTotal Total(string label, Money m) => new(label, Rounded(m.Amount), m.Why);

        if (from is { } start && to is { } end)
        {
            // The walk stops before the exclusive end: a window ending at midnight
            // on the 1st has no column for that month.
            var periods = new List<ReportPeriodTotal>();
            for (var cursor = StartOfBucket(bucket, start); cursor < end; cursor = NextBucket(bucket, cursor))
            {
                var label = PeriodLabel(bucket, cursor.Year, cursor.Month, cursor.Day)!;
                periods.Add(Total(label, sums.GetValueOrDefault(label, Money.Zero)));
            }
            return periods;
        }

        return sums
            .OrderBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => Total(kv.Key, kv.Value))
            .ToList();
    }

    private static DateTime StartOfBucket(ReportTimeBucket bucket, DateTime at) => bucket switch
    {
        ReportTimeBucket.Day => new DateTime(at.Year, at.Month, at.Day, 0, 0, 0, DateTimeKind.Utc),
        ReportTimeBucket.Quarter => new DateTime(at.Year, ((at.Month - 1) / 3 * 3) + 1, 1, 0, 0, 0, DateTimeKind.Utc),
        ReportTimeBucket.Year => new DateTime(at.Year, 1, 1, 0, 0, 0, DateTimeKind.Utc),
        _ => new DateTime(at.Year, at.Month, 1, 0, 0, 0, DateTimeKind.Utc),
    };

    private static DateTime NextBucket(ReportTimeBucket bucket, DateTime at) => bucket switch
    {
        ReportTimeBucket.Day => at.AddDays(1),
        ReportTimeBucket.Quarter => at.AddMonths(3),
        ReportTimeBucket.Year => at.AddYears(1),
        _ => at.AddMonths(1),
    };

    // Stable per-group key for top-N / dedup: the id when present, else the name
    // (the payee dimension has no id). The group of no payee has a key no name can
    // spell, so a payee typed as "(no payee)" is never folded into it.
    private static string GroupKey(ReportRow r) =>
        r.GroupId?.ToString() ?? (r.NoPayee ? "no-payee" : "name:" + r.GroupName);

    /// <summary>A ledger's category tree: each category's parent and name.</summary>
    private sealed class CategoryTree
    {
        private readonly Dictionary<Guid, IReadOnlyList<string>> _paths = [];

        private CategoryTree(IReadOnlyDictionary<Guid, Guid?> parentOf, IReadOnlyDictionary<Guid, string> nameOf)
        {
            ParentOf = parentOf;
            NameOf = nameOf;
        }

        public IReadOnlyDictionary<Guid, Guid?> ParentOf { get; }
        public IReadOnlyDictionary<Guid, string> NameOf { get; }

        public static async Task<CategoryTree> LoadAsync(
            AppDbContext db, Guid ledgerId, CancellationToken cancellationToken)
        {
            var cats = await db.Accounts.AsNoTracking()
                .Where(a => a.LedgerId == ledgerId && a.AccountType == "category")
                .Select(a => new { a.Id, a.ParentId, a.Name })
                .ToListAsync(cancellationToken).ConfigureAwait(false);
            return new CategoryTree(
                cats.ToDictionary(c => c.Id, c => c.ParentId),
                cats.ToDictionary(c => c.Id, c => c.Name));
        }

        /// <summary>
        /// The names from the category's top-level ancestor down to its own. A
        /// category the tree does not hold is named by <paramref name="name"/> alone.
        /// The walk stops at a category already on it, so a cycle in the parent
        /// links, which the schema does not allow, ends rather than loops.
        /// </summary>
        public IReadOnlyList<string> PathOf(Guid id, string name)
        {
            if (_paths.TryGetValue(id, out var cached)) return cached;
            if (!NameOf.ContainsKey(id)) return [name];

            var names = new List<string>();
            var seen = new HashSet<Guid>();
            var cur = (Guid?)id;
            while (cur is { } node && seen.Add(node) && NameOf.TryGetValue(node, out var n))
            {
                names.Add(n);
                cur = ParentOf.GetValueOrDefault(node);
            }
            names.Reverse();
            _paths[id] = names;
            return names;
        }

        /// <summary>
        /// Each of <paramref name="roots"/> and every category beneath one of them. A root
        /// the tree does not hold is kept as it is, and matches nothing. A walk stops at a
        /// category already on it, as <see cref="PathOf"/>'s does.
        /// </summary>
        public HashSet<Guid> Subtrees(IEnumerable<Guid> roots)
        {
            var inside = roots.ToHashSet();
            foreach (var id in ParentOf.Keys)
            {
                // Up from the category: once the walk reaches a category inside, every
                // category it passed is beneath that one.
                var walked = new HashSet<Guid>();
                for (var cur = (Guid?)id; cur is { } node && walked.Add(node); cur = ParentOf.GetValueOrDefault(node))
                {
                    if (!inside.Contains(node)) continue;
                    inside.UnionWith(walked);
                    break;
                }
            }
            return inside;
        }
    }

    // Propagate each leaf category's amount onto all its ancestors, per period,
    // so the result carries the whole tree with parent subtotals. Cycles are
    // guarded; the grand total is computed pre-rollup by the caller.
    private static List<ReportRow> RollUpCategoryTree(CategoryTree tree, List<ReportRow> leaves)
    {
        var parentOf = tree.ParentOf;
        var nameOf = tree.NameOf;

        var rolled = new Dictionary<(string? Period, Guid Id), Money>();
        foreach (var leaf in leaves)
        {
            if (leaf.GroupId is not { } id) continue;
            var cur = (Guid?)id;
            var guard = 0;
            var money = Money.Of(leaf);
            while (cur is { } node && guard++ < 100)
            {
                var key = (leaf.Period, node);
                rolled[key] = rolled.TryGetValue(key, out var acc) ? acc + money : money;
                cur = parentOf.TryGetValue(node, out var p) ? p : null;
            }
        }

        var rows = rolled
            .Select(kv => new ReportRow(
                kv.Key.Period,
                kv.Key.Id,
                nameOf.TryGetValue(kv.Key.Id, out var n) ? n : "(category)",
                parentOf.TryGetValue(kv.Key.Id, out var par) ? par : null,
                kv.Value.Amount,
                RateUnavailable: kv.Value.Why))
            .ToList();
        return rows;
    }

    private static string? PeriodLabel(ReportTimeBucket bucket, int year, int month, int day) => bucket switch
    {
        ReportTimeBucket.None => null,
        ReportTimeBucket.Year => year.ToString("D4", System.Globalization.CultureInfo.InvariantCulture),
        ReportTimeBucket.Quarter => $"{year:D4}-Q{(month - 1) / 3 + 1}",
        ReportTimeBucket.Day => $"{year:D4}-{month:D2}-{day:D2}",
        _ => $"{year:D4}-{month:D2}",   // Month
    };

    /// <summary>
    /// The transaction line-drill (ADR-0063 §D5 v2): filtered/sorted/paged rows
    /// from the override-aware view. Offset paging with a deterministic sort
    /// (the chosen key, then leg id) so a page is reproducible while the data is
    /// unchanged; <see cref="TransactionLinesResult.HasMore"/> peeks one row past
    /// the limit to avoid a count query. Min/Max bound the absolute amount.
    /// </summary>
    /// <remarks>
    /// The report filters (<see cref="TransactionQuery.AccountIds"/> and the rest) read each
    /// line as the Transactions report reads its lines (<see cref="ListedAsync"/>): its own
    /// account, the category on its other side, its own amount, and the memo, tags and
    /// payee it is shown with. When the query gives no account it lists the accounts the report
    /// lists: no category's leg and no leg on a brokerage's Holdings account. This listing keeps
    /// its own scope and presentation, which its callers already read: a category's register as
    /// a scope, an account the query gives listed whatever it is, a transfer read from its
    /// outflow leg with no account in scope, and up to 500 lines a page.
    /// </remarks>
    public async Task<TransactionLinesResult> ListTransactionsAsync(
        TransactionQuery query, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(query);

        var limit = Math.Clamp(query.Limit, 1, 500);
        var offset = Math.Max(0, query.Offset);

        // Every read below, the filters' header reads, the page and its lines, sees one state.
        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);

        // Each line is presented as the register of the leg in scope shows it: the
        // scoped account's; with no account but a category, the category the line
        // pairs with; with neither, the line's own,
        // or for a line between two real accounts the posting's outflow leg (for a
        // zero amount, the originating side's leg); a query that asks for it
        // (PresentFromOwnLeg) reads every line from its own leg, as each account's register does.
        var scope = query.AccountId is not null ? ListingScope.Account
            : query.CategoryId is not null || query.CategorySubtrees is { Count: > 0 } ? ListingScope.Counterparty
            : query.PresentFromOwnLeg ? ListingScope.Account
            : ListingScope.Ledger;
        IQueryable<Posting> Lines() =>
            from l in StoredNotesQuery.ListingLegs(_db, scope)
            join a in _db.Accounts.AsNoTracking() on l.Row.AccountId equals a.Id
            where a.LedgerId == query.LedgerId && !l.Row.IsHidden && l.Row.IsMergedInto == null
            select new Posting { Row = l.Row, Account = a, NotesLegId = l.NotesLegId, Shown = l.Shown, Date = l.Row.PostedAt };
        var q = Lines();
        // The tax-date basis dates each line on its implied tax date, which the window and
        // the date sort then read, as a report's lines are dated.
        if (query.DateBasis == ReportDateBasis.Tax) q = q.Select(OnImpliedTaxDate());

        if (query.AccountId is { } acct)
            q = q.Where(x => x.Row.AccountId == acct);
        else
        {
            // Money side only when not scoped to a specific account: a transaction's
            // category legs are never lines of their own, and a transfer between two
            // real accounts lists both of its legs.
            q = q.Where(x => x.Account.AccountType != "category");
            if (query.AccountIds is not { Count: > 0 })
            {
                // And only the accounts a person reads, as the Transactions report lists
                // them (ListedAsync): not a brokerage's Holdings account, which the sidebar
                // and list_accounts leave out. Every investment event has a leg on its
                // brokerage beside each one on that account, so no event goes unlisted.
                // An account the query names (AccountId, or AccountIds below) is listed
                // whatever it is.
                var readable = await _db.Accounts.AsNoTracking()
                    .Where(a => a.LedgerId == query.LedgerId && a.AccountType != "category")
                    .Where(AccountsRepository.NotAHoldingsSibling(_db, query.LedgerId))
                    .Select(a => a.Id)
                    .ToListAsync(cancellationToken)
                    .ConfigureAwait(false);
                q = q.Where(x => readable.Contains(x.Row.AccountId));
            }
        }

        if (query.AccountIds is { Count: > 0 } accounts)
        {
            var ids = accounts.ToList();
            q = q.Where(x => ids.Contains(x.Row.AccountId));
        }

        if (query.CategoryId is { } cat)
            q = q.Where(x => x.Row.CounterpartyAccountId == cat);

        if (query.CategorySubtrees is { Count: > 0 } roots)
        {
            // Read in the snapshot, as a report's category filter reads its subtrees.
            var tree = await CategoryTree.LoadAsync(_db, query.LedgerId, cancellationToken).ConfigureAwait(false);
            var ids = tree.Subtrees(roots).ToList();
            q = q.Where(x => x.Row.CounterpartyAccountId != null
                             && ids.Contains(x.Row.CounterpartyAccountId.Value));
        }

        List<Guid> tags = [.. query.TagIds ?? []];
        if (query.TagId is { } tag && !tags.Contains(tag)) tags.Add(tag);
        if (tags.Count > 0 || query.Untagged)
            // The tags in play for the line: what its register shows, and on a
            // split-side line the transaction's tags with the line's own.
            q = await WithInPlayTagAsync(
                q, StoredNotesQuery.ListingFromCounterparty(scope), tags, query.Untagged, cancellationToken).ConfigureAwait(false);

        List<string?> payees = [.. (query.Payees ?? []).Where(p => !string.IsNullOrEmpty(p))];
        if (!string.IsNullOrWhiteSpace(query.Payee) && !payees.Contains(query.Payee)) payees.Add(query.Payee);
        if (payees.Count > 0 || query.NoPayee)
        {
            // Exact and case-sensitive, as a report by payee keys its rows.
            q = query.NoPayee
                ? q.Where(x => x.Row.Payee == null || payees.Contains(x.Row.Payee))
                : q.Where(x => payees.Contains(x.Row.Payee));
        }

        if (!string.IsNullOrWhiteSpace(query.Text))
            // What the register's search matches, from the side each line is shown from,
            // as the Transactions report matches its lines: payee, the memos the line
            // shows, check number, the account or category on its other side, and the
            // tags in play. The text is matched as written, wildcards included.
            q = await MatchingTextAsync(q, query.LedgerId, query.Text.Trim(), onAccount: true, cancellationToken)
                .ConfigureAwait(false);

        if (query.Cleared is { } cleared)
        {
            // The real account's leg: a real account's line is that leg itself; a category's
            // line (a category's register) is paid by the account on its other side, and a
            // category leg is never reconciled. A posting between two categories has no such
            // leg and matches neither value. Pending counts as not cleared, as the register
            // leaves it out of its cleared view.
            var clearedLegs = _db.TxnLegRecon
                .Where(r => r.LedgerId == query.LedgerId && r.Status == "cleared")
                .Select(r => r.LegId);
            q = q.Where(x => x.Account.AccountType != "category"
                             || (x.Row.CounterpartyAccountId != null && x.Row.CounterpartyAccountType != "category"));
            q = cleared == ReportCleared.Cleared
                ? q.Where(x => !x.Row.IsPending
                               && (x.Account.AccountType != "category"
                                   ? x.Row.Status == "cleared"
                                   : clearedLegs.Contains(x.Row.CounterpartyId)))
                : q.Where(x => x.Row.IsPending
                               || (x.Account.AccountType != "category"
                                   ? x.Row.Status != "cleared"
                                   : !clearedLegs.Contains(x.Row.CounterpartyId)));
        }

        if (query.Kinds is { Count: > 0 } lineKinds)
        {
            // The category the posting is on: the line's own account on a category's
            // register, else the account on its other side. A real account's line paid to
            // another real account (or to nothing) is a transfer.
            List<string?> ofKinds =
            [
                .. lineKinds.Where(k => k != ReportLineKind.Transfer)
                    .Select(k => k == ReportLineKind.Expense ? "expense" : "income"),
            ];
            var transfers = lineKinds.Contains(ReportLineKind.Transfer);
            q = q.Where(x => x.Account.AccountType == "category"
                ? ofKinds.Contains(x.Account.CategoryKind)
                : x.Row.CounterpartyAccountType == "category"
                    ? _db.Accounts.Any(c => c.Id == x.Row.CounterpartyAccountId && ofKinds.Contains(c.CategoryKind))
                    : transfers);
        }

        q = query.Direction switch
        {
            TransactionDirection.Inflow => q.Where(x => x.Row.Amount > 0m),
            TransactionDirection.Outflow => q.Where(x => x.Row.Amount < 0m),
            _ => q,
        };

        if (query.MinAmount is { } min)
            q = q.Where(x => x.Row.Amount >= min || x.Row.Amount <= -min);
        if (query.MaxAmount is { } max)
            q = q.Where(x => x.Row.Amount <= max && x.Row.Amount >= -max);

        if (query.FromUtc is { } from) q = q.Where(x => x.Date >= from);
        if (query.ToUtc is { } to) q = q.Where(x => x.Date < to);

        var desc = query.Descending;
        var ordered = query.Sort switch
        {
            TransactionSort.Amount => desc
                ? q.OrderByDescending(x => x.Row.Amount)
                : q.OrderBy(x => x.Row.Amount),
            TransactionSort.AbsAmount => desc
                ? q.OrderByDescending(x => x.Row.Amount < 0m ? -x.Row.Amount : x.Row.Amount)
                : q.OrderBy(x => x.Row.Amount < 0m ? -x.Row.Amount : x.Row.Amount),
            _ => desc
                ? q.OrderByDescending(x => x.Date).ThenByDescending(x => x.Row.HeaderSeq)
                : q.OrderBy(x => x.Date).ThenBy(x => x.Row.HeaderSeq),
        };
        // Within one header, legs read in the order the user arranged them. leg_index
        // IS posting_index (resolved_transactions aliases it), and every UI read path
        // already sorts by it — tiebreaking straight to the leg's gen_random_uuid()
        // primary key would make this listing disagree with the register and the
        // editor for every split, showing an agent a split's lines shuffled.
        ordered = desc ? ordered.ThenByDescending(x => x.Row.LegIndex) : ordered.ThenBy(x => x.Row.LegIndex);
        // Deterministic tiebreak so offset paging is reproducible.
        ordered = desc ? ordered.ThenByDescending(x => x.Row.Id) : ordered.ThenBy(x => x.Row.Id);

        // The page is chosen first by the leg's key alone, then its lines are read by that
        // key: sorting every matching line with its memo and account names carried along
        // costs more than reading the page's lines again. The two reads share one
        // snapshot with the filters' header reads above, so a line hidden or merged
        // between them cannot shorten the page; whether more follow is decided by the
        // first read alone.
        var peeked = await ordered
            .Skip(offset)
            .Take(limit + 1)   // peek one past for HasMore
            .Select(x => x.Row.Id)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        var hasMore = peeked.Count > limit;
        var pageIds = peeked.Take(limit).ToList();
        var position = pageIds.Select((id, i) => (id, i)).ToDictionary(p => p.id, p => p.i);
        var rows = (await Lines()
                .Where(x => pageIds.Contains(x.Row.Id))
                .Select(LineOf())
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false))
            .OrderBy(x => position[x.Id])
            .ToList();

        var page = rows.Select(x => new TransactionLine(
                x.HeaderId,
                x.PostedAt,
                x.Payee,
                x.AccountId,
                x.AccountName,
                x.CounterpartyAccountId,
                x.CounterpartyAccountName,
                x.Amount,
                x.Memo,
                x.Status,
                x.Kind == LegKind.SplitSide ? x.HeaderMemo : null,
                // In the database's order for names, as the register lists them.
                x.Tags ?? Array.Empty<string>(),
                x.Id,
                x.CurrencyCode,
                x.TransactedAt is { } entered ? HeaderDates.UtcDay(entered) : null,
                ImpliedTaxDate.Day(x.TransactedAt, x.PostedAt)))
            .ToList();

        return new TransactionLinesResult(page, limit, offset, hasMore);
    }

    /// <summary>A line as <see cref="ListTransactionsAsync"/> reads it, its in-play tag names aggregated in the statement.</summary>
    private sealed class LineRow
    {
        public Guid Id { get; init; }
        public Guid HeaderId { get; init; }
        public DateTime PostedAt { get; init; }
        public DateTime? TransactedAt { get; init; }
        public string? Payee { get; init; }
        public Guid AccountId { get; init; }
        public string AccountName { get; init; } = string.Empty;
        public string CurrencyCode { get; init; } = string.Empty;
        public Guid? CounterpartyAccountId { get; init; }
        public string? CounterpartyAccountName { get; init; }
        public decimal Amount { get; init; }
        public string? Memo { get; init; }
        public string? Status { get; init; }
        public LegKind Kind { get; init; }
        public string? HeaderMemo { get; init; }
        public string[]? Tags { get; init; }
    }

    /// <summary>
    /// A listing's line as the register of its leg shows it: the account on its other side,
    /// unless that is the brokerage's own Holdings account (<see cref="AgainstOwnHoldings"/>),
    /// and the clearing status of the real account's leg: its own, or on a category's line
    /// the paying account's (<see cref="PayingLegStatus"/>), none between two categories.
    /// </summary>
    private Expression<Func<Posting, LineRow>> LineOf()
    {
        var names = StoredNotesQuery.TagNamesOf(_db, StoredNotesQuery.InPlay);
        var paid = PayingLegStatus();
        Expression<Func<Posting, LineRow>> line = x => new LineRow
        {
            Id = x.Row.Id,
            HeaderId = x.Row.HeaderId,
            PostedAt = x.Row.PostedAt,
            TransactedAt = x.Row.TransactedAt,
            Payee = x.Row.Payee,
            AccountId = x.Row.AccountId,
            AccountName = x.Account.Name,
            // The currency the amount is in. A category holds no money of its own: the
            // amount on its line is its posting's, in the currency of the account on the
            // posting's other side. Only a line between two categories has no such
            // account, and it takes the category's own code.
            CurrencyCode = x.Account.AccountType == "category" && x.Row.CounterpartyAccountType != "category"
                ? _db.Accounts.Where(c => c.Id == x.Row.CounterpartyAccountId)
                      .Select(c => c.CurrencyCode)
                      .FirstOrDefault() ?? x.Account.CurrencyCode
                : x.Account.CurrencyCode,
            CounterpartyAccountId = AgainstOwnHoldings.Inline(x) ? null : x.Row.CounterpartyAccountId,
            CounterpartyAccountName = AgainstOwnHoldings.Inline(x) ? null : x.Row.CounterpartyAccountName,
            Amount = x.Row.Amount,
            Memo = x.Shown.Memo,
            Status = x.Account.AccountType == "category" ? paid.Inline(x.Row) : x.Row.Status,
            Kind = x.Shown.Kind,
            HeaderMemo = x.Shown.InPlayHeaderMemo,
            Tags = names.Inline(x.NotesLegId),
        };
        return line.Expand();
    }
}
