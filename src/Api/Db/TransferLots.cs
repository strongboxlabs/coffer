using Microsoft.EntityFrameworkCore;

using Coffer.Domain.Investment;
using Coffer.Domain.Money;

namespace Coffer.Api.Db;

/// <summary>
/// The one rule for whether a transfer of shares holds the lots its source held where it
/// stands (ADR-0065 D3, migration 309). The Transfer lots finding reads it for every
/// transfer of a ledger; every writer of a transfer of shares reads it for the transfer it
/// wrote, after the write and before its commit, and refuses one that does not agree
/// (<see cref="TransferLotsViolation"/>).
/// </summary>
/// <remarks>
/// <para>A transfer agrees when its slices are the lots <c>holdings_fifo_walk</c> leaves
/// open at the transfer's place in its order, without the transfer, taken in the order a
/// disposal consumes them: on the source, each slice's shares and cost; on the
/// destination, each slice's shares, its carried purchase instant and, between brokerages
/// in one currency, its cost. A cost is compared at the source currency's places, as the
/// legs store it. Slices are compared as a set: the walk takes a transfer's disposals
/// FIFO whatever their posting order.</para>
/// <para>A writer plans a transfer from the same walk, so for a transfer it has just
/// written this is a re-derivation: it fails only when a writer stores something other
/// than its plan.</para>
/// </remarks>
internal static class TransferLots
{
    /// <summary>
    /// One live transfer of shares: its header, its source and destination holdings, and
    /// each holdings leg's slice.
    /// </summary>
    internal sealed record Subject(
        Guid HeaderId,
        DateTime PostedAt,
        Guid SourceHoldingsId,
        Guid DestHoldingsId,
        Guid SecurityId,
        string SourceCurrency,
        string DestCurrency,
        IReadOnlyList<(decimal Quantity, decimal Amount)> Sources,
        IReadOnlyList<(decimal Quantity, decimal Amount, DateTime? AcquiredAt)> Arrivals);

    /// <summary>The verdict on one transfer: whether its slices are the lots it should
    /// hold, the basis its arriving legs carry, and the basis those lots cost (the carried
    /// basis across currencies, where only shares and dates are compared).</summary>
    internal readonly record struct Verdict(bool Agrees, decimal Carried, decimal Planned);

    /// <summary>
    /// Every live transfer of shares of the ledger (or the one named), oldest first in the
    /// walk's order (posted instant, then header), with its holdings legs. A row of any
    /// other shape than one security moving from one holdings account to another is no
    /// transfer this rule can judge, and is left out; no writer stores one.
    /// </summary>
    internal static Task<List<Subject>> SubjectsAsync(
        AppDbContext db, Guid ledgerId, CancellationToken cancellationToken, Guid? headerId = null) =>
        SubjectsAsync(db, ledgerId, headerId is { } id ? [id] : null, cancellationToken);

    /// <summary>The live transfers of shares among <paramref name="headerIds"/> (every one of
    /// the ledger when null), as <see cref="SubjectsAsync(AppDbContext, Guid, CancellationToken, Guid?)"/>
    /// reads them, in one query.</summary>
    internal static async Task<List<Subject>> SubjectsAsync(
        AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid>? headerIds, CancellationToken cancellationToken)
    {
        var rows = await (
                from l in db.TxnLegs.AsNoTracking()
                join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                join a in db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                where h.LedgerId == ledgerId
                      && (headerIds == null || headerIds.Contains(h.Id))
                      && h.Action == LedgerActions.TransferShares
                      && !h.IsRecurringTemplate
                      && !h.IsHidden
                      && h.IsMergedInto == null
                      && l.SecurityId != null
                      && l.Quantity != null
                orderby h.PostedAt, h.Id, l.PostingIndex
                select new
                {
                    HeaderId = h.Id,
                    h.PostedAt,
                    l.AccountId,
                    SecurityId = l.SecurityId!.Value,
                    Quantity = l.Quantity!.Value,
                    l.Amount,
                    l.CarriedAcquiredAt,
                    a.CurrencyCode,
                })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var subjects = new List<Subject>();
        foreach (var g in rows.GroupBy(r => r.HeaderId))
        {
            var sources = g.Where(r => r.Quantity < 0m).ToList();
            var arrivals = g.Where(r => r.Quantity > 0m).ToList();
            if (sources.Count == 0 || arrivals.Count == 0
                || sources.Select(r => r.AccountId).Distinct().Count() != 1
                || arrivals.Select(r => r.AccountId).Distinct().Count() != 1
                || g.Select(r => r.SecurityId).Distinct().Count() != 1)
                continue;
            subjects.Add(new Subject(
                g.Key,
                g.First().PostedAt,
                sources[0].AccountId,
                arrivals[0].AccountId,
                g.First().SecurityId,
                sources[0].CurrencyCode,
                arrivals[0].CurrencyCode,
                [.. sources.Select(r => (-r.Quantity, -r.Amount))],
                [.. arrivals.Select(r => (r.Quantity, r.Amount, r.CarriedAcquiredAt))]));
        }
        return subjects;
    }

    /// <summary>
    /// Judge one transfer against the lots its source held where it stands. Null when its
    /// source held fewer shares than it moves there: an oversold position, which no re-plan
    /// can fix and the oversold finding lists.
    /// </summary>
    internal static async Task<Verdict?> JudgeAsync(
        AppDbContext db, Subject subject, CancellationToken cancellationToken) =>
        Judge(subject, await WalkAsync(db, subject, cancellationToken).ConfigureAwait(false));

    /// <summary>One open lot where a transfer stands, as the walk gives it: its shares, its
    /// cost per share at the places the planner takes it, and its purchase instant.</summary>
    internal readonly record struct OpenLot(decimal Quantity, decimal UnitCost, DateTime AcquiredAt);

    /// <summary>
    /// The lots a transfer's source holds where the transfer stands in the walk's order,
    /// without the transfer itself, in the order a disposal takes them: what the planner
    /// takes the transfer's slices from, and what <see cref="Judge"/> compares them with.
    /// The walk leaves the transfer's own header out entirely, so a write of that transfer's
    /// own legs alone leaves this answer as it was: the later transfers' step walks once per
    /// transfer and hands the answer to the re-plan and its check (ADR-0119 D13, its cost).
    /// </summary>
    internal sealed record WalkedPlace(
        Guid SourceHoldingsId, Guid SecurityId, DateTime PostedAt, Guid HeaderId, IReadOnlyList<OpenLot> Lots)
    {
        /// <summary>True when this is the walk's answer for exactly this place: the same
        /// source position, instant (as the caller asks the walk it, in UTC) and header.
        /// Anything else is walked afresh.</summary>
        public bool Answers(Guid sourceHoldingsId, Guid securityId, DateTime asOfUtc, Guid headerId) =>
            SourceHoldingsId == sourceHoldingsId && SecurityId == securityId && HeaderId == headerId
            && PostedAt == asOfUtc && asOfUtc.Kind == DateTimeKind.Utc;
    }

    /// <summary>A stored transfer's instant as the rule asks the walk it.</summary>
    private static DateTime AsOf(Subject subject) => DateTime.SpecifyKind(subject.PostedAt, DateTimeKind.Utc);

    /// <summary>The walk at <paramref name="subject"/>'s place (<see cref="WalkedPlace"/>).</summary>
    internal static Task<WalkedPlace> WalkAsync(AppDbContext db, Subject subject, CancellationToken cancellationToken) =>
        WalkAsync(db, subject.SourceHoldingsId, subject.SecurityId, AsOf(subject), subject.HeaderId, cancellationToken);

    /// <summary>The walk at a transfer's place, <paramref name="asOfUtc"/> in UTC: one call of
    /// <c>holdings_fifo_open_lots</c>.</summary>
    internal static async Task<WalkedPlace> WalkAsync(
        AppDbContext db, Guid sourceHoldingsId, Guid securityId, DateTime asOfUtc, Guid headerId,
        CancellationToken cancellationToken)
    {
        var at = DateTime.SpecifyKind(asOfUtc, DateTimeKind.Utc);
        var open = await db.HoldingsFifoOpenLots(sourceHoldingsId, securityId, at, null, headerId, null)
            .OrderBy(l => l.Ord)
            .Select(l => new { l.Quantity, l.LotUnitCost, l.AcquiredAt })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        return new WalkedPlace(sourceHoldingsId, securityId, at, headerId,
            [.. open.Select(l => new OpenLot(l.Quantity, l.LotUnitCost, l.AcquiredAt))]);
    }

    /// <summary>
    /// <see cref="JudgeAsync"/> on a walk already taken at the transfer's place. Throws when
    /// <paramref name="walked"/> is the answer for another place.
    /// </summary>
    internal static Verdict? Judge(Subject subject, WalkedPlace walked)
    {
        ArgumentNullException.ThrowIfNull(subject);
        ArgumentNullException.ThrowIfNull(walked);
        if (!walked.Answers(subject.SourceHoldingsId, subject.SecurityId, AsOf(subject), subject.HeaderId))
            throw new InvalidOperationException("A transfer was judged against the walk at another place.");
        var moved = subject.Arrivals.Sum(a => a.Quantity);
        var open = walked.Lots;
        if (open.Sum(l => l.Quantity) < moved) return null;

        var oneCurrency = string.Equals(subject.SourceCurrency, subject.DestCurrency, StringComparison.Ordinal);
        var planned = new List<(decimal Quantity, decimal Cost, DateTime AcquiredAt)>();
        var remaining = moved;
        foreach (var lot in open)
        {
            if (remaining <= 0m) break;
            var take = Math.Min(remaining, lot.Quantity);
            // The cost at the places a moved lot's is stored at, as the planner takes it
            // (migration 313).
            planned.Add((take,
                CurrencyMinorUnits.RoundAwayFromZero(take * lot.UnitCost, subject.SourceCurrency),
                DateTime.SpecifyKind(lot.AcquiredAt, DateTimeKind.Utc)));
            remaining -= take;
        }

        var sourceAgrees = SameSet(
            subject.Sources.Select(s => (s.Quantity, s.Amount)),
            planned.Select(p => (p.Quantity, p.Cost)));
        var arrivalsAgree = subject.Arrivals.All(a => a.AcquiredAt is not null)
            && (oneCurrency
                ? SameSet(
                    subject.Arrivals.Select(a => (a.Quantity, a.Amount, DateTime.SpecifyKind(a.AcquiredAt!.Value, DateTimeKind.Utc))),
                    planned.Select(p => (p.Quantity, p.Cost, p.AcquiredAt)))
                : SameSet(
                    subject.Arrivals.Select(a => (a.Quantity, DateTime.SpecifyKind(a.AcquiredAt!.Value, DateTimeKind.Utc))),
                    planned.Select(p => (p.Quantity, p.AcquiredAt))));
        var carried = subject.Arrivals.Sum(a => a.Amount);
        return new Verdict(sourceAgrees && arrivalsAgree, carried, oneCurrency ? planned.Sum(p => p.Cost) : carried);
    }

    /// <summary>
    /// The writers' check on the transfer they wrote, after the write and before the
    /// commit: refuse one whose slices are not the lots its source held where it stands.
    /// A transfer its source cannot cover there is refused by the writer's own shortfall
    /// check before this runs.
    /// </summary>
    /// <param name="walked">The walk at the transfer's place taken before the write, when the
    /// write changed only the transfer's own rows, which the walk leaves out (a re-plan):
    /// used when it answers the stored transfer's place exactly, walked afresh otherwise.</param>
    /// <exception cref="TransferLotsViolation">The transfer does not agree.</exception>
    internal static async Task AssertWrittenAsync(
        AppDbContext db, Guid ledgerId, Guid headerId, CancellationToken cancellationToken, WalkedPlace? walked = null)
    {
        // A hidden or merged-away transfer is in no walk, so it holds no lots to judge.
        var live = await db.TxnHeaders.AsNoTracking()
            .AnyAsync(h => h.Id == headerId && h.LedgerId == ledgerId && !h.IsHidden
                        && h.IsMergedInto == null && !h.IsRecurringTemplate, cancellationToken)
            .ConfigureAwait(false);
        if (!live) return;
        var subject = (await SubjectsAsync(db, ledgerId, cancellationToken, headerId).ConfigureAwait(false))
            .SingleOrDefault()
            ?? throw new TransferLotsViolation(headerId, "it is not one security moving from one holdings account to another");
        var verdict = walked is not null && walked.Answers(subject.SourceHoldingsId, subject.SecurityId, AsOf(subject), subject.HeaderId)
            ? Judge(subject, walked)
            : await JudgeAsync(db, subject, cancellationToken).ConfigureAwait(false);
        if (verdict is { Agrees: true }) return;
        throw new TransferLotsViolation(headerId, verdict is null
            ? "its source did not hold the shares it moves where it stands"
            : "its slices are not the lots its source held where it stands");
    }

    private static bool SameSet<T>(IEnumerable<T> a, IEnumerable<T> b) where T : notnull
    {
        var counts = new Dictionary<T, int>();
        foreach (var x in a) counts[x] = counts.GetValueOrDefault(x) + 1;
        foreach (var y in b)
        {
            if (!counts.TryGetValue(y, out var n) || n == 0) return false;
            counts[y] = n - 1;
        }
        return counts.Values.All(n => n == 0);
    }
}

/// <summary>
/// A writer stored a transfer of shares whose slices are not the lots its source held
/// where it stands (<see cref="TransferLots.AssertWrittenAsync"/>). A defect in the
/// writer, never the request's fault: the transaction rolls back and nothing is saved.
/// Answered as the balance guard's refusal is.
/// </summary>
public sealed class TransferLotsViolation : Exception
{
    public TransferLotsViolation(Guid headerId, string why)
        : base($"A transfer of shares was not saved: {why}.")
    {
        HeaderId = headerId;
    }

    /// <summary>The transfer the writer wrote.</summary>
    public Guid HeaderId { get; }
}
