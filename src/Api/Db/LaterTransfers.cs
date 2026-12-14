using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Guard;
using Coffer.Api.Db.Repositories;
using Coffer.Domain.Investment;

namespace Coffer.Api.Db;

/// <summary>
/// A place a write touches in one position's FIFO walk: the holdings account and the
/// security, the posted instant as <c>timestamptz</c> stores it
/// (<see cref="HeaderDates.AtStoredScale"/>), and, for a transfer of shares leaving the
/// position, its header. At one instant the walk takes every other event first, then the
/// transfers leaving, by header (migrations 309, 312), so a place with no
/// <see cref="TransferHeaderId"/> stands before every transfer at its instant; so does a new
/// transfer whose id is not yet known, which is the cautious answer, and so does a
/// transfer's arrival, which the walk takes before every transfer leaving at its instant.
/// </summary>
internal readonly record struct WalkPlace(Guid HoldingsId, Guid SecurityId, DateTime PostedAt, Guid? TransferHeaderId)
{
    /// <summary>The instant of <see cref="Start"/>: before every event of any walk.</summary>
    private static readonly DateTime Earliest = DateTime.SpecifyKind(DateTime.MinValue, DateTimeKind.Utc);

    public static WalkPlace At(Guid holdingsId, Guid securityId, DateTime postedAt, Guid? transferHeaderId) =>
        new(holdingsId, securityId, HeaderDates.AtStoredScale(postedAt), transferHeaderId);

    /// <summary>The place before every event of the position: a write that changes what
    /// the whole walk reads (a security merge, the trade-commission switch, a currency).</summary>
    public static WalkPlace Start(Guid holdingsId, Guid securityId) => new(holdingsId, securityId, Earliest, null);

    /// <summary>True for <see cref="Start"/>.</summary>
    public bool IsStart => PostedAt == Earliest;

    /// <summary>The position: holdings account and security.</summary>
    public (Guid HoldingsId, Guid SecurityId) Position => (HoldingsId, SecurityId);

    /// <summary>The one of two places in one position that the walk reaches first.</summary>
    public static WalkPlace Earlier(WalkPlace a, WalkPlace b) => b.IsStrictlyBefore(a) ? b : a;

    /// <summary>True when the walk reaches this place strictly before <paramref name="other"/>.</summary>
    public bool IsStrictlyBefore(WalkPlace other)
    {
        if (PostedAt != other.PostedAt) return PostedAt < other.PostedAt;
        if (other.TransferHeaderId is not { } theirs) return false;
        if (TransferHeaderId is not { } mine) return true;
        return WalkOrder.Compare(mine, theirs) < 0;
    }

    /// <summary>True when the walk reaches the transfer <paramref name="header"/>, posted
    /// at <paramref name="postedAt"/> and leaving this position, after this place.</summary>
    public bool IsBefore(DateTime postedAt, Guid header) =>
        postedAt > PostedAt
        || (postedAt == PostedAt && (TransferHeaderId is not { } at || WalkOrder.Compare(header, at) > 0));
}

/// <summary>
/// A write that has to re-plan a later transfer of the same shares (ADR-0119 D13) found
/// that a lot the transfer now takes, across currencies, has no exchange rate for the day it
/// was acquired. Not a defect: the user can type the rate and repeat the write. The
/// transaction rolls back and nothing is saved; answered as a 422
/// <c>rate-unavailable</c> naming each missing rate (<c>LaterTransferRateUnavailableExceptionHandler</c>).
/// </summary>
public sealed class LaterTransferRateUnavailableException : Exception
{
    public LaterTransferRateUnavailableException(Guid transferHeaderId, IReadOnlyList<RateUnavailable> missingRates)
        : base("A later transfer of the same shares has to be planned again, and a lot it now takes has no exchange rate "
               + "for the day it was acquired: "
               + string.Join("; ", (missingRates ?? throw new ArgumentNullException(nameof(missingRates))).Select(m =>
                   $"{m.FromCurrency} to {m.ToCurrency} for {m.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)}"))
               + ". Add the rate, then try again. Nothing was changed.")
    {
        TransferHeaderId = transferHeaderId;
        MissingRates = missingRates;
    }

    /// <summary>The later transfer that could not be priced.</summary>
    public Guid TransferHeaderId { get; }

    /// <summary>Each missing stored leg, in the direction it is stored, with its day.</summary>
    public IReadOnlyList<RateUnavailable> MissingRates { get; }
}

/// <summary>The database's order of two ids: a <c>uuid</c> sorts by its bytes, which is the
/// order of its hexadecimal text, so the walk's order of transfers at one instant is decided
/// here exactly as the walk decides it.</summary>
internal static class WalkOrder
{
    public static int Compare(Guid a, Guid b) => string.CompareOrdinal(a.ToString("N"), b.ToString("N"));

    public static IComparer<Guid> Comparer { get; } = Comparer<Guid>.Create(Compare);
}

/// <summary>
/// The places a write touches in the walks it changes, read before the write, under the
/// ledger write lock (ADR-0119 D13). A set-based writer's statements reach no interceptor,
/// so each writer reads them explicitly, as its guard's declaration reads its rows. One
/// query each.
/// </summary>
internal static class WalkPlaces
{
    /// <summary>
    /// The places the stored <paramref name="headerIds"/> hold in the walks of the positions
    /// their legs of shares sit on: one per leg, a transfer's leaving leg at its header's
    /// place among the transfers, every other leg (an arrival included) before them. Only a
    /// header the walk reads, unless <paramref name="comingBack"/>: rows a write brings back
    /// into the walk (an undone conversion's originals, a hidden row restored, the rows
    /// merged into a deleted winner) are read as they are, hidden or merged away.
    /// </summary>
    public static async Task<List<WalkPlace>> OfHeadersAsync(
        AppDbContext db, IReadOnlyCollection<Guid> headerIds, bool comingBack, CancellationToken cancellationToken)
    {
        if (headerIds.Count == 0) return [];
        var legs = await (
                from l in db.TxnLegs.AsNoTracking()
                join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                where headerIds.Contains(h.Id)
                      && !h.IsRecurringTemplate
                      && (comingBack || (!h.IsHidden && h.IsMergedInto == null))
                      && l.SecurityId != null
                      && l.Quantity != null
                select new { h.Id, h.Action, h.PostedAt, l.AccountId, SecurityId = l.SecurityId!.Value, Quantity = l.Quantity!.Value })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        return legs
            .Select(l => WalkPlace.At(l.AccountId, l.SecurityId, l.PostedAt,
                l.Action == LedgerActions.TransferShares && l.Quantity < 0m ? l.Id : null))
            .Distinct()
            .ToList();
    }

    /// <summary>
    /// The rows merged into <paramref name="winners"/> that a delete of a winner outright
    /// brings back (the database's SET NULL on <c>is_merged_into</c>): every such row that is
    /// not hidden. An imported row edited into a trade while it awaited review keeps its legs
    /// of shares when it is merged; their places are <see cref="OfHeadersAsync"/> with
    /// <c>comingBack</c>, and one that is a transfer of shares is judged itself
    /// (<see cref="LaterTransfers.FindAsync"/>'s <c>judgeAlso</c>), since no write re-planned
    /// it while it was merged away.
    /// </summary>
    public static async Task<List<Guid>> LosersAsync(
        AppDbContext db, IReadOnlyCollection<Guid> winners, CancellationToken cancellationToken) =>
        winners.Count == 0
            ? []
            : await db.TxnHeaders.AsNoTracking()
                .Where(h => h.IsMergedInto != null && winners.Contains(h.IsMergedInto.Value) && !h.IsHidden)
                .Select(h => h.Id)
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);

    /// <summary>
    /// The places the live <paramref name="header"/>'s legs of shares take when a write moves
    /// it, unchanged, to <paramref name="postedAt"/>: a merge winner adopting its loser's date.
    /// </summary>
    public static async Task<List<WalkPlace>> OfHeaderMovedToAsync(
        AppDbContext db, Guid header, DateTime postedAt, CancellationToken cancellationToken) =>
        [.. (await OfHeadersAsync(db, [header], comingBack: false, cancellationToken).ConfigureAwait(false))
            .Select(p => WalkPlace.At(p.HoldingsId, p.SecurityId, postedAt, p.TransferHeaderId))];

    /// <summary>
    /// The places a create or an edit to <paramref name="request"/> puts its legs of shares
    /// at: none for an action that holds no shares; the brokerage's holdings for one that
    /// does; for a transfer of shares the source's, at <paramref name="headerId"/>'s place
    /// among the transfers (before all of them when null, the id not yet known), and the
    /// destination's, where its lots arrive.
    /// </summary>
    public static async Task<List<WalkPlace>> OfRequestAsync(
        AppDbContext db, Guid ledgerId, CreateInvestmentTransactionRequest request, Guid? headerId,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var transfer = request.Action == LedgerActions.TransferShares;
        if (request.SecurityId is not { } security || !(transfer || LedgerActions.TouchesHoldings(request.Action))) return [];
        var dest = transfer ? request.TransferAccountId : null;
        var holdings = await db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledgerId && a.HoldingsAccountId != null
                     && (a.Id == request.BrokerageAccountId || a.Id == dest))
            .Select(a => new { a.Id, HoldingsId = a.HoldingsAccountId!.Value })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        var places = new List<WalkPlace>(2);
        foreach (var a in holdings)
        {
            if (a.Id == request.BrokerageAccountId)
                places.Add(WalkPlace.At(a.HoldingsId, security, request.PostedAt, transfer ? headerId : null));
            if (a.Id == dest)
                places.Add(WalkPlace.At(a.HoldingsId, security, request.PostedAt, null));
        }
        return places;
    }

    /// <summary>
    /// The start (<see cref="WalkPlace.Start"/>) of every position a write changes from its
    /// first event: each holdings account of <paramref name="holdings"/> with each of
    /// <paramref name="securities"/>, or, when that is null, with every security a leg of
    /// shares on it holds.
    /// </summary>
    public static async Task<List<WalkPlace>> OfPositionsFromStartAsync(
        AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid> holdings, IReadOnlyCollection<Guid>? securities,
        CancellationToken cancellationToken)
    {
        if (holdings.Count == 0) return [];
        if (securities is not null)
            return [.. holdings.SelectMany(h => securities.Select(s => WalkPlace.Start(h, s)))];
        var positions = await db.TxnLegs.AsNoTracking()
            .Where(l => l.LedgerId == ledgerId && holdings.Contains(l.AccountId)
                     && l.SecurityId != null && l.Quantity != null)
            .Select(l => new { l.AccountId, SecurityId = l.SecurityId!.Value })
            .Distinct()
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        return [.. positions.Select(p => WalkPlace.Start(p.AccountId, p.SecurityId))];
    }
}

/// <summary>
/// The one step every guarded write that changes what a holdings position holds takes
/// (ADR-0119 D13, FU-114): the live transfers of shares after the earliest place the write
/// touches in each position, and, through their destinations, the transfers after their
/// arrivals (a chain), found under the ledger write lock before the writer's guard opens,
/// which declares their basis free (<see cref="Effect"/>); and, after the write, each one
/// whose lots no longer agree re-planned in the walk's order (<see cref="ReplanAsync"/>).
/// </summary>
/// <remarks>
/// <para><b>Fails closed.</b> The guard refuses a write that declared the set and did not
/// run it (<see cref="Ran"/>), and a catalog test holds every writer of a holdings leg to
/// the step or to a reason it needs none.</para>
/// <para><b>Joined.</b> Inside a transaction a guard already covers (a writer its caller
/// joins), <see cref="FindAsync"/> finds nothing and the step does nothing: the caller's set,
/// declared in its own guard, holds every transfer the joined write changes, and the caller
/// runs it after the joined write returns. A joined write that touches a position under a
/// guard that declares no set is refused, since nothing would re-plan for it.</para>
/// <para><b>Refusals.</b> A transfer across currencies already out of step before the write
/// whose re-plan still lacks a rate is left listed; a re-plan the write itself needs and
/// cannot price for a missing rate is a 422 (<see cref="Refused"/>).</para>
/// <para><b>Cost.</b> One index-range read of the transfers out of each position the write
/// touches (again only for the range between, when a chain reaches a position earlier than
/// before), one read of the reached transfers' slices per hop of a chain, one walk of the
/// source per transfer judged, which the judge, the plan and the plan's check all read, and
/// for each one out of step a re-plan: an edit of that transfer. The stored holdings, lots,
/// realized gains, balances and trade prices the re-plans change are recomputed once, after
/// the last of them (<see cref="DerivedRecomputeDeferral"/>), not per re-plan. A transfer is
/// judged only when its source changed at a place before it, so a chain costs nothing past
/// the first transfer that still agrees. Nothing is per row times per transfer: a bulk write
/// of N rows reads its places in one query and reaches each position once, from the
/// earliest place it touches there.</para>
/// </remarks>
internal sealed class LaterTransfers
{
    private readonly AppDbContext? _db;
    private readonly TimeProvider? _clock;
    private readonly Guid _ledgerId;
    private readonly IReadOnlyDictionary<(Guid HoldingsId, Guid SecurityId), WalkPlace> _seeds;
    private readonly IReadOnlySet<Guid> _judgeAlso;
    private readonly IReadOnlySet<Guid> _listedBefore;

    private LaterTransfers(
        AppDbContext? db, TimeProvider? clock, Guid ledgerId,
        IReadOnlyDictionary<(Guid HoldingsId, Guid SecurityId), WalkPlace> seeds,
        IReadOnlySet<Guid> judgeAlso, IReadOnlySet<Guid> listedBefore, IReadOnlyList<Guid> declared, bool joined)
    {
        _db = db;
        _clock = clock;
        _ledgerId = ledgerId;
        _seeds = seeds;
        _judgeAlso = judgeAlso;
        _listedBefore = listedBefore;
        Declared = declared;
        Joined = joined;
        Ran = joined;
    }

    /// <summary>Every transfer the step may re-plan: their basis is free under the guard.</summary>
    public IReadOnlyList<Guid> Declared { get; }

    /// <summary>True when the write runs inside a caller's guard, whose own set covers it.</summary>
    public bool Joined { get; }

    /// <summary>True once <see cref="ReplanAsync"/> has run (and for a joined set).</summary>
    public bool Ran { get; private set; }

    private readonly HashSet<Guid> _replanned = [];

    /// <summary>The transfers <see cref="ReplanAsync"/> re-planned, each already bumped once
    /// (ADR-0125 D6): a writer that also bumps headers leaves these out.</summary>
    public IReadOnlySet<Guid> Replanned => _replanned;

    /// <summary>The guard's part: the declared transfers' basis free, and the run checked.</summary>
    public BalanceEffect Effect => BalanceEffect.LaterTransfers(this);

    /// <summary>
    /// The transfers a write at <paramref name="places"/> can change: every live transfer of
    /// shares leaving one of their positions after the earliest of them there, other than
    /// <paramref name="except"/> (the write's own rows, which it plans or removes), and
    /// <paramref name="judgeAlso"/> (transfers whose own plan the write changes: a merge
    /// winner moved to another date, a transfer whose currencies changed, one the write
    /// brings back from hidden or merged away), followed through
    /// each one's destination, from its arrival, to the transfers after it there. Each
    /// transfer is reached once, so a cycle of transfers ends.
    /// </summary>
    /// <remarks>Under the ledger write lock, before the writer opens its guard and before
    /// it writes.</remarks>
    /// <param name="relabelled">Holdings accounts whose currency the write changes (a
    /// brokerage's currency edit): a transfer out of or into one is judged before the write
    /// whatever its currencies now, since the write may put it across two.</param>
    public static async Task<LaterTransfers> FindAsync(
        AppDbContext db, TimeProvider clock, Guid ledgerId, IEnumerable<WalkPlace> places,
        IEnumerable<Guid>? except, IEnumerable<Guid>? judgeAlso, CancellationToken cancellationToken,
        IReadOnlyCollection<Guid>? relabelled = null)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(clock);
        ArgumentNullException.ThrowIfNull(places);
        var placed = places as IReadOnlyCollection<WalkPlace> ?? [.. places];
        var empty = new Dictionary<(Guid, Guid), WalkPlace>();
        if (db.ActiveBalanceGuard is { } active)
        {
            // Joined: the caller's set must hold what this write changes, so a caller's guard
            // that declares no set, around a write that touches a position, is a writer that
            // would re-plan nothing. Fails closed. A test fixture's unchecked guard checks
            // nothing, so it is let through.
            if ((placed.Count > 0 || (judgeAlso?.Any() ?? false))
                && !active.Unchecked
                && !active.Effect.Parts.OfType<LaterTransfersPart>().Any())
                throw new InvalidOperationException(
                    $"A write that changes a holdings position joined the {active.Writer} writer's guard, which declares no "
                    + "later transfers: the caller must find the set and declare it (ADR-0119 D13).");
            return new LaterTransfers(null, null, ledgerId, empty, new HashSet<Guid>(), new HashSet<Guid>(), [], joined: true);
        }

        var seeds = placed.GroupBy(p => p.Position)
            .ToDictionary(g => g.Key, g => g.Aggregate(WalkPlace.Earlier));
        var visited = new HashSet<Guid>(except ?? []);
        var declared = new List<Guid>();
        var queriedFrom = new Dictionary<(Guid, Guid), WalkPlace>();
        var queue = new Queue<WalkPlace>(seeds.Values);

        // The transfers the write judges itself, read as they are (one the write brings back
        // is hidden or merged away until it does): each is declared, and its arrival is a
        // place in its destination's walk. A row among them that is no transfer is dropped.
        var asked = (judgeAlso ?? []).Where(id => !visited.Contains(id)).Distinct().ToList();
        var also = new HashSet<Guid>();
        if (asked.Count > 0)
        {
            var arrivals = await (
                    from l in db.TxnLegs.AsNoTracking()
                    join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                    where asked.Contains(h.Id)
                          && h.LedgerId == ledgerId
                          && h.Action == LedgerActions.TransferShares
                          && !h.IsRecurringTemplate
                          && l.SecurityId != null
                          && l.Quantity > 0m
                    select new { h.Id, h.PostedAt, l.AccountId, SecurityId = l.SecurityId!.Value })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);
            foreach (var a in arrivals)
            {
                if (visited.Add(a.Id))
                {
                    also.Add(a.Id);
                    declared.Add(a.Id);
                }
                queue.Enqueue(WalkPlace.At(a.AccountId, a.SecurityId, a.PostedAt, null));
            }
        }
        var frontier = new List<Guid>();

        while (queue.Count > 0 || frontier.Count > 0)
        {
            while (queue.TryDequeue(out var place))
            {
                DateTime? upTo = null;
                if (queriedFrom.TryGetValue(place.Position, out var was))
                {
                    // Reached again only from earlier: the range between is new.
                    if (!place.IsStrictlyBefore(was)) continue;
                    upTo = was.PostedAt;
                }
                queriedFrom[place.Position] = place;
                foreach (var t in await TransfersOutAsync(db, ledgerId, place, upTo, cancellationToken).ConfigureAwait(false))
                    if (place.IsBefore(t.PostedAt, t.Id) && visited.Add(t.Id)) frontier.Add(t.Id);
            }
            if (frontier.Count == 0) break;
            declared.AddRange(frontier);
            // A transfer's arrival is a place in its destination's walk.
            foreach (var s in await TransferLots.SubjectsAsync(db, ledgerId, frontier, cancellationToken).ConfigureAwait(false))
                queue.Enqueue(WalkPlace.At(s.DestHoldingsId, s.SecurityId, s.PostedAt, null));
            frontier = [];
        }

        // A transfer across currencies already out of step before the write (the Transfer
        // lots finding lists it) is judged now, before the write: if its re-plan is refused
        // for want of a rate, it is left listed, as the write found it, rather than refusing
        // a write that did not put it out of step. One walk per declared transfer across
        // currencies (a transfer in one currency is never refused for a rate), and per one
        // whose holdings a currency edit relabels, which the edit may put across two.
        var listedBefore = new HashSet<Guid>();
        if (declared.Count > 0)
            foreach (var s in await TransferLots.SubjectsAsync(db, ledgerId, declared, cancellationToken).ConfigureAwait(false))
                if ((!string.Equals(s.SourceCurrency, s.DestCurrency, StringComparison.Ordinal)
                     || (relabelled is not null && (relabelled.Contains(s.SourceHoldingsId) || relabelled.Contains(s.DestHoldingsId))))
                    && await TransferLots.JudgeAsync(db, s, cancellationToken).ConfigureAwait(false) is { Agrees: false })
                    listedBefore.Add(s.HeaderId);

        return new LaterTransfers(db, clock, ledgerId, seeds, also, listedBefore, declared, joined: false);
    }

    /// <summary>The live transfers of shares leaving <paramref name="place"/>'s position at
    /// or after its instant (and at or before <paramref name="upTo"/>): one index range.</summary>
    private static async Task<List<(DateTime PostedAt, Guid Id)>> TransfersOutAsync(
        AppDbContext db, Guid ledgerId, WalkPlace place, DateTime? upTo, CancellationToken cancellationToken)
    {
        // The instants bound the headers themselves, a range on posted_at, before the join.
        var headers = db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledgerId
                     && h.Action == LedgerActions.TransferShares
                     && !h.IsRecurringTemplate
                     && !h.IsHidden
                     && h.IsMergedInto == null);
        if (!place.IsStart)
        {
            var from = place.PostedAt;
            headers = headers.Where(h => h.PostedAt >= from);
        }
        if (upTo is { } until) headers = headers.Where(h => h.PostedAt <= until);
        var query =
            from l in db.TxnLegs.AsNoTracking()
            join h in headers on l.HeaderId equals h.Id
            where l.AccountId == place.HoldingsId
                  && l.SecurityId == place.SecurityId
                  && l.Quantity < 0m
            select new { h.PostedAt, h.Id };
        return [.. (await query.Distinct().ToListAsync(cancellationToken).ConfigureAwait(false))
            .Select(t => (t.PostedAt, t.Id))];
    }

    /// <summary>
    /// The transfers of shares arriving at any of <paramref name="holdings"/>, live: their
    /// own plan reads the destination's currency, so a write that changes it judges them.
    /// </summary>
    public static async Task<List<Guid>> ArrivingAtAsync(
        AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid> holdings, CancellationToken cancellationToken) =>
        holdings.Count == 0
            ? []
            : await (
                    from l in db.TxnLegs.AsNoTracking()
                    join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                    where h.LedgerId == ledgerId
                          && h.Action == LedgerActions.TransferShares
                          && !h.IsRecurringTemplate
                          && !h.IsHidden
                          && h.IsMergedInto == null
                          && holdings.Contains(l.AccountId)
                          && l.Quantity > 0m
                    select h.Id)
                .Distinct()
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);

    /// <summary>
    /// Re-plan each declared transfer whose slices are no longer the lots its source holds
    /// where it stands (<see cref="TransferLots"/>). In the writer's transaction, after its
    /// last write and recompute and before its guard verifies. In the walk's order: by
    /// instant, and at one instant by header; a transfer is judged only when its source
    /// changed at a place before it (the write's places, or a re-planned transfer's arrival)
    /// or it is one the write judges itself. A re-plan is the repair's
    /// (<see cref="InvestmentTransactionsRepository.ReplanTransferSharesAsync"/>), which joins
    /// the writer's guard and checks the transfer it wrote. One whose source holds too few
    /// shares there is an oversold position, which no plan fixes, and is left as it is.
    /// </summary>
    /// <param name="writeMovedNothing">The write left everything the walk reads as it was
    /// (an edit of a memo, a payee or a tag): no transfer is judged.</param>
    /// <returns>The first transfer a re-plan refused, and why; null when none did.</returns>
    public async Task<(Guid HeaderId, InvestmentTransactionsRepository.PatchResult Result)?> ReplanAsync(
        CancellationToken cancellationToken, bool writeMovedNothing = false)
    {
        if (Joined) return null;
        if (Ran) throw new InvalidOperationException("The later transfers' step ran twice.");
        if (writeMovedNothing || Declared.Count == 0)
        {
            Ran = true;
            return null;
        }

        var db = _db!;
        var investments = new InvestmentTransactionsRepository(db, _clock!);
        var subjects = (await TransferLots.SubjectsAsync(db, _ledgerId, Declared, cancellationToken).ConfigureAwait(false))
            .ToDictionary(s => s.HeaderId);
        var replanned = _replanned;
        (Guid, InvestmentTransactionsRepository.PatchResult)? refusal = null;

        async Task<Step> StepAsync(Guid id)
        {
            if (!subjects.TryGetValue(id, out var subject)) return Step.Kept;
            // A re-plan rewrites only its own transfer's legs, so a transfer's slices read
            // above are its own until it is itself re-planned (a cycle at one instant).
            if (replanned.Contains(id))
            {
                if ((await TransferLots.SubjectsAsync(db, _ledgerId, cancellationToken, id).ConfigureAwait(false))
                    .SingleOrDefault() is not { } again) return Step.Kept;
                subject = again;
            }
            // One walk at the transfer's place answers the judge, the plan and the plan's
            // check: the re-plan writes only the transfer's own rows, which the walk leaves out.
            var walked = await TransferLots.WalkAsync(db, subject, cancellationToken).ConfigureAwait(false);
            if (TransferLots.Judge(subject, walked) is not { Agrees: false })
                return Step.Kept;
            // Out of step before the write and still not plannable for want of a rate: left
            // listed, as the write found it (FindAsync). Asked before the re-plan, which
            // writes before it prices (its legs are dropped first, so the plan cannot see
            // them) and, joined to this write's transaction, cannot roll that back itself.
            if (_listedBefore.Contains(id)
                && await investments.ReplanMissingRatesAsync(_ledgerId, subject, cancellationToken, walked).ConfigureAwait(false) is not null)
                return Step.Kept;
            // What the re-plan loads and leaves saved is let go after it, so a long chain does
            // not grow the context's tracked rows, and the change scan of every later save,
            // by each transfer it re-plans. Only rows it loaded itself and left unchanged:
            // the writer's own tracked rows, and any it changed, stay as they are.
            var tracked = db.ChangeTracker.Entries().Select(e => e.Entity).ToHashSet(ReferenceEqualityComparer.Instance);
            var result = await investments.ReplanTransferSharesAsync(_ledgerId, id, cancellationToken, walked).ConfigureAwait(false);
            foreach (var entry in db.ChangeTracker.Entries()
                         .Where(e => e.State == EntityState.Unchanged && !tracked.Contains(e.Entity))
                         .ToList())
                entry.State = EntityState.Detached;
            if (!result.Succeeded)
            {
                refusal = (id, result);
                return Step.Refused;
            }
            replanned.Add(id);
            return Step.Replanned;
        }

        var nodes = subjects.Values
            .Select(s => new Node(s.HeaderId, s.PostedAt, (s.SourceHoldingsId, s.SecurityId), (s.DestHoldingsId, s.SecurityId)))
            .ToList();
        // The stored holdings, lots and realized gains are recomputed once per position the
        // re-plans touched, and the stored balances once per account they touched, after the
        // last of them and before the writer's guard verifies, not after each re-plan's saves:
        // no judge, plan or check reads them, only the walk, which reads the legs and headers,
        // and the guard reads the legs (DerivedRecomputeDeferral).
        await DerivedRecomputeDeferral.RunAsync(db,
                () => ScheduleAsync(nodes, _seeds, _judgeAlso, StepAsync), cancellationToken)
            .ConfigureAwait(false);
        Ran = true;
        return refusal;
    }

    /// <summary>A refused re-plan of a later transfer, for a writer with no failure of its
    /// own to answer with: the write rolls back. A missing rate is a state the user can
    /// mend, answered as a 422 that names each missing rate
    /// (<see cref="LaterTransferRateUnavailableException"/>); any other refusal is a defect,
    /// answered as the balance guard's refusal is (<see cref="TransferLotsViolation"/>).</summary>
    public static Exception Refused((Guid HeaderId, InvestmentTransactionsRepository.PatchResult Result) refused) =>
        refused.Result is { CreateFail: InvestmentTransactionsRepository.CreateFailure.RateUnavailable, Detail.MissingRates: { Count: > 0 } missing }
            ? new LaterTransferRateUnavailableException(refused.HeaderId, missing)
            : new TransferLotsViolation(refused.HeaderId,
                $"a later transfer of the same shares could not be planned again ({refused.Result.CreateFail?.ToString() ?? refused.Result.PatchFail?.ToString() ?? "its notes"})");

    /// <summary>What judging one transfer did.</summary>
    internal enum Step
    {
        /// <summary>It agrees, is oversold, or is gone: nothing written.</summary>
        Kept,
        /// <summary>It was re-planned: its arrivals changed.</summary>
        Replanned,
        /// <summary>Its re-plan was refused: stop.</summary>
        Refused,
    }

    /// <summary>One transfer to schedule: its header, instant, and source and destination
    /// positions.</summary>
    internal readonly record struct Node(
        Guid HeaderId, DateTime PostedAt, (Guid HoldingsId, Guid SecurityId) Source, (Guid HoldingsId, Guid SecurityId) Dest);

    /// <summary>
    /// The order of the step, apart from the database: instants ascending; at one instant,
    /// passes over the transfers there by header (the walk's order), each judging those whose
    /// source changed before them. A re-planned transfer's arrival changes its destination
    /// from its instant on, before every transfer leaving there at that instant (an arrival
    /// sorts first), so each of those is judged after it: later in the same pass when its
    /// header sorts after, in the next pass when before. At most one pass more than the
    /// transfers at the instant: a cycle (one transfer into a position and another out of it
    /// back, at one instant) that has not settled by then is left as it is, for the Transfer
    /// lots finding.
    /// </summary>
    /// <returns>The transfer whose step refused, or null.</returns>
    internal static async Task<Guid?> ScheduleAsync(
        IReadOnlyCollection<Node> nodes,
        IReadOnlyDictionary<(Guid HoldingsId, Guid SecurityId), WalkPlace> seeds,
        IReadOnlySet<Guid> judgeAlso,
        Func<Guid, Task<Step>> step)
    {
        ArgumentNullException.ThrowIfNull(step);
        var dirty = new Dictionary<(Guid, Guid), WalkPlace>(seeds);
        foreach (var group in nodes.GroupBy(n => n.PostedAt).OrderBy(g => g.Key))
        {
            var ordered = group.OrderBy(n => n.HeaderId, WalkOrder.Comparer).ToList();
            var pending = ordered
                .Where(n => judgeAlso.Contains(n.HeaderId)
                            || (dirty.TryGetValue(n.Source, out var p) && p.IsBefore(n.PostedAt, n.HeaderId)))
                .Select(n => n.HeaderId)
                .ToHashSet();
            for (var pass = 0; pass <= ordered.Count && pending.Count > 0; pass++)
            {
                var next = new HashSet<Guid>();
                for (var i = 0; i < ordered.Count; i++)
                {
                    var n = ordered[i];
                    if (!pending.Remove(n.HeaderId)) continue;
                    var outcome = await step(n.HeaderId).ConfigureAwait(false);
                    if (outcome == Step.Refused) return n.HeaderId;
                    if (outcome != Step.Replanned) continue;
                    var arrival = new WalkPlace(n.Dest.HoldingsId, n.Dest.SecurityId, n.PostedAt, null);
                    dirty[n.Dest] = dirty.TryGetValue(n.Dest, out var d) ? WalkPlace.Earlier(d, arrival) : arrival;
                    for (var j = 0; j < ordered.Count; j++)
                        if (j != i && ordered[j].Source == n.Dest)
                            (j > i ? pending : next).Add(ordered[j].HeaderId);
                }
                pending.UnionWith(next);
            }
        }
        return null;
    }
}
