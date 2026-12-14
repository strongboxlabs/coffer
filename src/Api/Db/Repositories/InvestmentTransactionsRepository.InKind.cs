using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Guard;
using Coffer.Domain.Annotations;
using Coffer.Domain.Investment;

namespace Coffer.Api.Db.Repositories;

public sealed partial class InvestmentTransactionsRepository
{
    /// <summary>One member of a unit: its header, its legs with their account facts and
    /// reconciliation status, and its one line of shares.</summary>
    private sealed record UnitMember(
        TxnHeaderRow Header, string Side, IReadOnlyList<MemberLeg> Legs, MemberLeg Shares);

    private sealed record MemberLeg(TxnLegRow Leg, bool IsCategory, string Currency, Guid? HoldingsOf, TxnLegReconRow? Recon)
    {
        public bool Holdings => Leg.SecurityId is not null && Leg.Quantity is not null;
    }

    /// <summary>One leg of a correction, before it is written.</summary>
    private sealed record CorrectionLeg(int Posting, Guid AccountId, decimal Amount, string? Role, Guid? SecurityId, TxnLegReconRow? Recon);

    /// <summary>One correction, before it is written: which it is
    /// (<see cref="InKindCorrections"/>), the brokerage that owns it, and its legs, their
    /// posting indexes from 0.</summary>
    private sealed record CorrectionPlan(string Which, Guid Owner, IReadOnlyList<CorrectionLeg> Legs);

    /// <summary>
    /// Convert a fake sale and its buy, or buys, into one transfer of shares (ADR-0065 D4,
    /// amended): the originals are hidden, never deleted; the transfer takes the lots the
    /// source held where it stands, with the originals left out; and on a unit within one
    /// day corrections carry the originals' cash, so no cash account's balance history
    /// changes: one per brokerage with lines to carry, each owned by its brokerage, which
    /// carries a line in every one of its postings (ADR-0119 D11, ADR-0108). A unit spanning
    /// days converts only when its cash nets to zero on every account over those days: its
    /// one-day cash goes, with no correction. All in one transaction under the ledger write
    /// lock and the balance guard (<see cref="BalanceEffect.InKindUnit"/>).
    /// </summary>
    /// <param name="dryRun">The real write, rolled back: what it would write and change.</param>
    /// <param name="stamp">ADR-0125: the versions the caller read of the sale and each buy.
    /// Checked under the lock, the first stale one (the sale first) refusing the conversion
    /// with nothing written; each of the hidden originals is bumped once, in the save that
    /// hides it. A dry run neither checks nor bumps.</param>
    public async Task<InKindConversionResult> ConvertInKindTransferAsync(
        Guid ledgerId, Guid sellHeaderId, IReadOnlyList<Guid> buyHeaderIds, bool dryRun,
        CancellationToken cancellationToken = default, BatchStamp stamp = default)
    {
        ArgumentNullException.ThrowIfNull(buyHeaderIds);
        InKindConversionResult Refuse(string reason, string detail) => InKindConversionResult.Refused(dryRun, reason, detail);

        await using var write = await _db.BeginLedgerWriteAsync(ledgerId, cancellationToken).ConfigureAwait(false);

        // ---- The members ---------------------------------------------------------
        var buyIds = buyHeaderIds.Distinct().ToList();
        if (buyIds.Count == 0 || buyIds.Contains(sellHeaderId))
            return Refuse(InKindConversionRefusals.BuyNotFound, "Name the sale and at least one buy, each once.");
        var memberIds = buyIds.Append(sellHeaderId).ToList();
        var headers = await _db.TxnHeaders.NotMergedAway()
            .Where(h => h.LedgerId == ledgerId && memberIds.Contains(h.Id))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        if (headers.All(h => h.Id != sellHeaderId))
            return Refuse(InKindConversionRefusals.SellNotFound, $"Transaction {sellHeaderId} is not in the ledger.");
        if (buyIds.FirstOrDefault(id => headers.All(h => h.Id != id)) is var missingBuy && missingBuy != Guid.Empty)
            return Refuse(InKindConversionRefusals.BuyNotFound, $"Transaction {missingBuy} is not in the ledger.");

        // ADR-0125: every member's version, checked under the lock, the sale first.
        if (!dryRun && stamp.Checks)
            foreach (var member in headers.OrderBy(h => h.Id == sellHeaderId ? 0 : 1))
                TransactionVersions.RefuseStale(member, stamp.Expected!.TryGetValue(member.Id, out var named) ? named : null);

        var linked = await _db.InKindConversionOriginals.AsNoTracking().Where(o => memberIds.Contains(o.HeaderId)).Select(o => o.HeaderId)
            .Concat(_db.InKindConversions.AsNoTracking().Where(c => memberIds.Contains(c.TransferHeaderId)).Select(c => c.TransferHeaderId))
            .Concat(_db.InKindConversions.AsNoTracking().Where(c => c.SourceCorrectionHeaderId != null && memberIds.Contains(c.SourceCorrectionHeaderId.Value)).Select(c => c.SourceCorrectionHeaderId!.Value))
            .Concat(_db.InKindConversions.AsNoTracking().Where(c => c.DestinationCorrectionHeaderId != null && memberIds.Contains(c.DestinationCorrectionHeaderId.Value)).Select(c => c.DestinationCorrectionHeaderId!.Value))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        if (linked.Count > 0)
            return Refuse(InKindConversionRefusals.AlreadyConverted, $"Transaction {linked[0]} already belongs to a conversion.");

        var legRows = await (
                from l in _db.TxnLegs
                join a in _db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                where memberIds.Contains(l.HeaderId)
                select new { Leg = l, a.AccountType, a.CurrencyCode, HoldingsOf = _db.Accounts.Where(b => b.HoldingsAccountId == a.Id).Select(b => (Guid?)b.Id).FirstOrDefault() })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var legIds = legRows.Select(r => r.Leg.Id).ToList();
        var recons = await _db.TxnLegRecon.AsNoTracking().Where(r => legIds.Contains(r.LegId))
            .ToDictionaryAsync(r => r.LegId, cancellationToken).ConfigureAwait(false);

        var members = new List<UnitMember>();
        foreach (var header in headers.OrderBy(h => h.Id == sellHeaderId ? 0 : 1))
        {
            var side = header.Id == sellHeaderId ? "sell" : "buy";
            var actions = side == "sell" ? new[] { LedgerActions.Sell, LedgerActions.SellXfr } : new[] { LedgerActions.Buy, LedgerActions.BuyXfr };
            if (header.Action is null || !actions.Contains(header.Action))
                return Refuse(InKindConversionRefusals.NotASellOrBuy, $"Transaction {header.Id} is a {header.Action ?? "bank transaction"}, not a {(side == "sell" ? "sell or sellx" : "buy or buyx")}.");
            if (header.IsHidden || header.IsPending || header.NeedsReview)
                return Refuse(InKindConversionRefusals.NotSettled, $"Transaction {header.Id} is {(header.IsHidden ? "hidden" : header.IsPending ? "pending" : "awaiting review")}.");
            var legs = legRows.Where(r => r.Leg.HeaderId == header.Id)
                .Select(r => new MemberLeg(r.Leg, r.AccountType == "category", r.CurrencyCode, r.HoldingsOf, recons.GetValueOrDefault(r.Leg.Id)))
                .ToList();
            var shareLines = legs.Where(l => l.Holdings).ToList();
            if (shareLines.Count != 1)
                return Refuse(InKindConversionRefusals.NotOneShareLine, $"Transaction {header.Id} holds {shareLines.Count} lines of shares; a member holds exactly one.");
            var qty = shareLines[0].Leg.Quantity!.Value;
            if (side == "sell" ? qty >= 0m : qty <= 0m)
                return Refuse(InKindConversionRefusals.NotASellOrBuy, $"Transaction {header.Id}'s shares go the wrong way for a {side}.");
            if (legs.FirstOrDefault(l => l.Recon?.Status == "reconciling") is { } reconciling)
                return Refuse(InKindConversionRefusals.Reconciling, $"A line of transaction {header.Id} is being reconciled; finish or undo that first.");
            if (legs.GroupBy(l => l.Leg.PostingIndex).FirstOrDefault(p => p.Sum(l => l.Leg.Amount) != 0m) is { } unbalanced)
                return Refuse(InKindConversionRefusals.PostingUnbalanced, $"Transaction {header.Id} has a line between two currencies; a conversion moves shares within one.");
            members.Add(new UnitMember(header, side, legs, shareLines[0]));
        }

        var sell = members[0];
        var buys = members.Skip(1).ToList();
        var security = sell.Shares.Leg.SecurityId!.Value;
        if (buys.Any(b => b.Shares.Leg.SecurityId != security))
            return Refuse(InKindConversionRefusals.SecurityDiffers, "The sale and every buy must move the same security.");
        var sourceHoldings = sell.Shares.Leg.AccountId;
        var destHoldings = buys[0].Shares.Leg.AccountId;
        if (buys.Any(b => b.Shares.Leg.AccountId != destHoldings) || destHoldings == sourceHoldings
            || sell.Shares.HoldingsOf is not { } sourceBrokerage || buys[0].Shares.HoldingsOf is not { } destBrokerage)
            return Refuse(InKindConversionRefusals.AccountsInvalid, "The buys must all be on one other brokerage than the sale.");
        if (!string.Equals(sell.Shares.Currency, buys[0].Shares.Currency, StringComparison.Ordinal))
            return Refuse(InKindConversionRefusals.CurrencyDiffers, $"The sale is in {sell.Shares.Currency} and the buys in {buys[0].Shares.Currency}; a conversion moves shares within one currency.");
        var shares = -sell.Shares.Leg.Quantity!.Value;
        var bought = buys.Sum(b => b.Shares.Leg.Quantity!.Value);
        if (bought != shares)
            return Refuse(InKindConversionRefusals.SharesDiffer, $"The sale moves {shares} shares and the buys {bought} (difference {bought - shares}); correct one to the statement first.");

        // ---- The cash -------------------------------------------------------------
        var transferPostedAt = sell.Header.PostedAt;
        var oneDay = members.Select(m => HeaderDates.UtcDay(m.Header.PostedAt)).Distinct().Count() == 1;
        var nonHoldings = members.SelectMany(m => m.Legs.Where(l => !l.Holdings).Select(l => (Member: m, Leg: l))).ToList();
        // Each account's cash across the unit, live and cleared: hiding the originals takes
        // both out, and the corrections must put both back. A unit whose cash nets to zero
        // live can still hold a cleared line on one side and an uncleared one on the other.
        var net = nonHoldings.GroupBy(x => x.Leg.Leg.AccountId)
            .Select(g => (Account: g.Key,
                          Net: g.Sum(x => x.Leg.Leg.Amount),
                          Cleared: g.Where(x => x.Leg.Recon?.Status == "cleared").Sum(x => x.Leg.Leg.Amount)))
            .ToList();
        IReadOnlyList<CorrectionPlan> corrections = [];
        if (!oneDay)
        {
            if (net.FirstOrDefault(n => n.Net != 0m) is { Account: var account, Net: var residual } && residual != 0m)
                return Refuse(InKindConversionRefusals.CrossDayCashNotNetted,
                    $"The sale and the buys fall on different days and their cash does not net to zero on account {account} (residual {residual}).");
            if (net.FirstOrDefault(n => n.Cleared != 0m) is { Account: var clearedAccount, Cleared: var clearedResidual } && clearedResidual != 0m)
                return Refuse(InKindConversionRefusals.CrossDayCashNotNetted,
                    $"The sale and the buys fall on different days and their cleared cash does not net to zero on account {clearedAccount} " +
                    $"(cleared residual {clearedResidual}): mark the lines cleared or not as the statement shows, then convert.");
        }
        else if (net.Any(n => n.Net != 0m || n.Cleared != 0m))
        {
            var (planned, refusal, problem) = PlanCorrections(sell, buys, sourceBrokerage, destBrokerage);
            if (planned is null) return Refuse(refusal!, problem!);
            corrections = planned;
        }

        // ---- Before the first write ------------------------------------------------
        var shortfallBefore = await ShortfallsAsync([(sourceHoldings, security), (destHoldings, security)], cancellationToken)
            .ConfigureAwait(false);
        var gainsBefore = await GainsAsync([sourceHoldings, destHoldings], security, cancellationToken).ConfigureAwait(false);
        var sellNotes = await AnnotationWriter.LoadAsync(_db, sell.Header, cancellationToken).ConfigureAwait(false);
        var buyNotes = await AnnotationWriter.LoadAsync(_db, buys[0].Header, cancellationToken).ConfigureAwait(false);
        var alreadyPresent = members.SelectMany(m => m.Legs.Select(l => l.Leg.AccountId)).ToHashSet();

        var transferId = Guid.NewGuid();
        var correctionIds = corrections.ToDictionary(c => c.Which, _ => Guid.NewGuid(), StringComparer.Ordinal);
        Guid? CorrectionId(string which) => correctionIds.TryGetValue(which, out var id) ? id : null;
        // The sale leaves its place on the source and the buys theirs on the destination;
        // the transfer takes the sale's instant on both. Every later transfer of the same
        // shares out of either account, from the earliest of those places on, is re-planned
        // after the write where its lots changed, and so is each later transfer out of a
        // destination whose arrivals those re-plans change (ADR-0119 D13): their basis is
        // free. The transfer's create joins this guard, so this set holds its own.
        var later = await LaterTransfers.FindAsync(_db, _clock, ledgerId,
                [
                    .. await WalkPlaces.OfHeadersAsync(_db, memberIds, comingBack: false, cancellationToken).ConfigureAwait(false),
                    WalkPlace.At(sourceHoldings, security, transferPostedAt, transferId),
                    WalkPlace.At(destHoldings, security, transferPostedAt, null),
                ],
                [transferId], null, cancellationToken)
            .ConfigureAwait(false);
        var guard = await _db.BeginBalanceGuardAsync(write, ledgerId, BalanceWriter.InKindConvert,
                BalanceEffect.InKindUnit(memberIds, transferPostedAt, transferId, sourceHoldings, destHoldings, security, shares)
                    + later.Effect,
                cancellationToken)
            .ConfigureAwait(false);

        // ---- The write --------------------------------------------------------------
        // Hidden, never deleted: undo is exact, a merge winner keeps its losers merged, and a
        // re-import matches the hidden row and skips it. Saved first, so the transfer's plan
        // reads the position without them.
        foreach (var m in members)
        {
            m.Header.IsHidden = true;
            // ADR-0125: the conversion is one user-visible write to each original.
            if (stamp.Bumps && !dryRun) m.Header.BumpVersion();
        }
        await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        var created = await CreateAsync(
            ledgerId,
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = sourceBrokerage,
                Action = LedgerActions.TransferShares,
                SecurityId = security,
                Shares = shares,
                // The count the originals carried, not a typed one (ADR-0120).
                SharesDerived = true,
                TransferAccountId = destBrokerage,
                PostedAt = transferPostedAt,
                // The sell's entered tax date (ADR-0116); NULL stays NULL.
                TransactedAt = sell.Header.TransactedAt,
            },
            alreadyPresent: alreadyPresent,
            cancellationToken: cancellationToken,
            // The transfer's notes: what the sale's and the first buy's registers showed,
            // the sale's first, joined, their tags unioned. A system merge: never capped.
            notesFor: transfer => AnnotationPlanner.ConvertInKind(
                sellNotes.Shape, sellNotes.Notes, buyNotes.Shape, buyNotes.Notes, transfer),
            headerIdOverride: transferId).ConfigureAwait(false);
        if (created.Failure is { } failure)
            return created.Failure == CreateFailure.TransferSharesInsufficientShares
                ? Refuse(InKindConversionRefusals.InsufficientShares, $"The source did not hold {shares} shares on the sale's date, with the sale and the buys left out.")
                : Refuse(InKindConversionRefusals.TransferRefused, failure.ToString());
        if (created.Refusal is not null)
            throw new InvalidOperationException("An in-kind transfer's joined notes were refused.");

        // Each correction is owned by its brokerage, which has a line in every one of its
        // postings (ADR-0108): the source's carries the sale's lines and the re-paired cash it
        // has a line in, the destination's the buys' lines and any re-paired cash the source
        // has no line in.
        foreach (var correction in corrections)
        {
            var header = TxnHeaderRow.NewTransaction(correctionIds[correction.Which], ledgerId, correction.Owner);
            header.Action = LedgerActions.Transfer;
            header.PostedAt = transferPostedAt;
            header.TransactedAt = sell.Header.TransactedAt;
            _db.TxnHeaders.Add(header);
            var correctionLegs = new List<TxnLegRow>(correction.Legs.Count);
            foreach (var c in correction.Legs)
            {
                var leg = new TxnLegRow
                {
                    Id = Guid.NewGuid(),
                    HeaderId = header.Id,
                    LedgerId = ledgerId,
                    AccountId = c.AccountId,
                    PostingIndex = c.Posting,
                    Amount = c.Amount,
                    PostingRole = c.Role,
                    SecurityId = c.SecurityId,
                };
                _db.TxnLegs.Add(leg);
                correctionLegs.Add(leg);
                if (c.Recon is { Status: "cleared" } cleared)
                    _db.TxnLegRecon.Add(new TxnLegReconRow
                    {
                        LegId = leg.Id,
                        LedgerId = ledgerId,
                        Status = cleared.Status,
                        ClearedAt = cleared.ClearedAt,
                        ClearedByUserId = cleared.ClearedByUserId,
                    });
            }

            // A correction carries no notes; its legs are inserted with what the rule computes
            // for that, as every create's are (LegNotes.Stamp), not filled by a second write.
            var facts = await AnnotationWriter.AccountFactsAsync(
                    _db, correctionLegs.Select(l => l.AccountId).Append(correction.Owner), cancellationToken)
                .ConfigureAwait(false);
            LegNotes.Stamp(
                new NotesHeaderInput(header.Id, header.Action, header.OriginatingAccountId, null, [],
                    [.. correctionLegs.Select(l => new NotesLegInput(l.Id, l.AccountId, l.PostingIndex, null, []))]),
                facts.Holdings, correctionLegs);
        }

        var conversionId = Guid.NewGuid();
        _db.InKindConversions.Add(new InKindConversionRow
        {
            Id = conversionId, LedgerId = ledgerId, TransferHeaderId = transferId,
            SourceCorrectionHeaderId = CorrectionId(InKindCorrections.Source),
            DestinationCorrectionHeaderId = CorrectionId(InKindCorrections.Destination),
        });
        foreach (var m in members)
            _db.InKindConversionOriginals.Add(new InKindConversionOriginalRow
            {
                HeaderId = m.Header.Id, LedgerId = ledgerId, ConversionId = conversionId, Side = m.Side,
            });
        await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        // Against the position before anything was written (the sale and buys still live),
        // not after the hide: a destination sale the transfer would arrive after is caught.
        if (await ShortfallWorsenedAsync(shortfallBefore, cancellationToken).ConfigureAwait(false))
            return Refuse(InKindConversionRefusals.ShortfallWorse, "The conversion would leave a position short of shares a sale took.");

        // The later transfers whose lots the unit changed, in the walk's order, each checked
        // as it is written: those after the transfer's own places, and those after the
        // places the sale and the buys left.
        if (await later.ReplanAsync(cancellationToken).ConfigureAwait(false) is { } refused)
        {
            if (refused.Result.CreateFail is { } cf) return Refuse(InKindConversionRefusals.TransferRefused, cf.ToString());
            throw LaterTransfers.Refused(refused);
        }

        await guard.VerifyAsync(cancellationToken).ConfigureAwait(false);

        // ---- What it did ------------------------------------------------------------
        var lots = (await _db.TxnLegs.AsNoTracking()
                .Where(l => l.HeaderId == transferId && l.Quantity > 0m)
                .Select(l => new { Quantity = l.Quantity!.Value, l.CarriedUnitCost, l.CarriedAcquiredAt })
                .ToListAsync(cancellationToken).ConfigureAwait(false))
            .Select(l => new InKindLotDto(l.Quantity, l.CarriedUnitCost ?? 0m, l.CarriedAcquiredAt ?? DateTime.MinValue))
            .OrderBy(l => l.AcquiredAt)
            .ToList();
        var gainsAfter = await GainsAsync([sourceHoldings, destHoldings], security, cancellationToken).ConfigureAwait(false);
        var gains = gainsBefore.Keys.Union(gainsAfter.Keys)
            .Select(k => (Before: gainsBefore.GetValueOrDefault(k), After: gainsAfter.GetValueOrDefault(k), Key: k))
            .Where(g => g.Before?.RealizedGain != g.After?.RealizedGain || g.Before?.RealizedGainLt != g.After?.RealizedGainLt)
            .Select(g => new InKindGainDto(g.Key, (g.After ?? g.Before)!.SoldAt,
                g.Before?.RealizedGain, g.After?.RealizedGain, g.Before?.RealizedGainLt, g.After?.RealizedGainLt))
            .OrderBy(g => g.SoldAt)
            .ToList();
        var result = new InKindConversionResult(
            dryRun, null, null, dryRun ? null : transferId,
            dryRun ? null : CorrectionId(InKindCorrections.Source),
            dryRun ? null : CorrectionId(InKindCorrections.Destination),
            lots,
            [.. corrections.SelectMany(k => k.Legs.Select(c =>
                new InKindCorrectionLegDto(k.Which, c.AccountId, c.Amount, c.Role, c.Recon?.Status == "cleared")))],
            // What a register or a report reads: the live, cleared and share sums. The stored
            // sum (hidden rows included) moves on every cash cell the corrections write, as
            // the originals stay stored, and is the guard's own check.
            [.. guard.Changes
                .Where(c => c.Before.Live != c.After.Live || c.Before.Cleared != c.After.Cleared || c.Before.LiveQty != c.After.LiveQty)
                .Select(c => new InKindCellDto(
                c.Key.AccountId, c.Key.SecurityId, c.Key.Day, c.Key.Currency,
                c.Before.Live, c.After.Live, c.Before.Cleared, c.After.Cleared, c.Before.LiveQty, c.After.LiveQty))],
            gains);

        if (dryRun)
        {
            // Every deferred check now, so the dry run refuses what the commit would.
            _ = await _db.ConstraintsImmediateFn().Select(r => r.Done).SingleAsync(cancellationToken).ConfigureAwait(false);
            return result;   // `await using` rolls the write back
        }
        await write.CommitAsync(cancellationToken).ConfigureAwait(false);
        return result;
    }

    /// <summary>
    /// The corrections of a unit within one day (ADR-0065 D4 amended, ADR-0119 D11), one per
    /// brokerage that has lines to carry, each owned by its brokerage, which has a line in
    /// every one of its postings (ADR-0108's invariant (b)):
    /// <list type="bullet">
    ///   <item><description>the source's: every posting of the sale with no line of shares,
    ///   copied as it is with each leg's status, then the re-paired cash;</description></item>
    ///   <item><description>the destination's: every posting of the buys with no line of
    ///   shares, copied likewise;</description></item>
    ///   <item><description>the re-paired cash: the cash each line of shares was paired with,
    ///   paired again into transfers, one per buy, a zero one dropped, each on the source's
    ///   correction when the source brokerage has a line in it, else on the destination's
    ///   when the destination brokerage has.</description></item>
    /// </list>
    /// A correction with nothing to carry is left out; posting indexes start at 0 in each.
    /// Null with the refusal and its detail when the cash does not pair off, or a posting
    /// could not be carried by a correction whose owner has a line in it.
    /// </summary>
    private static (IReadOnlyList<CorrectionPlan>? Corrections, string? Refusal, string? Problem) PlanCorrections(
        UnitMember sell, IReadOnlyList<UnitMember> buys, Guid sourceBrokerage, Guid destBrokerage)
    {
        var source = new List<CorrectionLeg>();
        var destination = new List<CorrectionLeg>();
        // One posting appended to a correction, its index the next one there.
        static void Post(List<CorrectionLeg> into, params (Guid Account, decimal Amount, string? Role, Guid? Security, TxnLegReconRow? Recon)[] lines)
        {
            var posting = into.Count == 0 ? 0 : into[^1].Posting + 1;
            foreach (var l in lines) into.Add(new CorrectionLeg(posting, l.Account, l.Amount, l.Role, l.Security, l.Recon));
        }

        var orphans = new List<(UnitMember Member, MemberLeg Leg)>();
        foreach (var member in buys.Prepend(sell))
        {
            var (into, brokerage) = member == sell ? (source, sourceBrokerage) : (destination, destBrokerage);
            foreach (var p in member.Legs.GroupBy(l => l.Leg.PostingIndex).OrderBy(g => g.Key))
            {
                var pair = p.ToList();
                if (pair.Any(l => l.Holdings))
                {
                    orphans.AddRange(pair.Where(l => !l.Holdings).Select(l => (member, l)));
                    continue;
                }
                // An original whose own owner would break ADR-0108 here: no correction its
                // brokerage owns could carry the posting with its owner on it.
                if (pair.All(l => l.Leg.AccountId != brokerage))
                    return (null, InKindConversionRefusals.LineOffItsBrokerage,
                        $"Transaction {member.Header.Id} has a posting with no line on its brokerage {brokerage}, so the correction " +
                        "carrying it would not be owned by a brokerage on every posting; correct that transaction first, then convert.");
                Post(into, [.. pair.Select(l => (l.Leg.AccountId, l.Leg.Amount, l.Leg.PostingRole, l.Leg.SecurityId, l.Recon))]);
            }
        }

        var sellCash = orphans.Where(o => o.Member == sell).ToList();
        var buyCash = orphans.Where(o => o.Member != sell).ToList();
        var paid = sellCash.Sum(o => o.Leg.Leg.Amount);
        var spent = -buyCash.Sum(o => o.Leg.Leg.Amount);
        if (paid != spent)
            return (null, InKindConversionRefusals.CashNotNetted,
                $"The sale brought {paid} into its brokerage and the buys took {spent} out of theirs (difference {paid - spent}); a correction would need a line nobody entered.");
        if (sellCash.Count > 1)
            return (null, InKindConversionRefusals.CashNotNetted, "The sale's shares are paired with more than one cash line.");

        var cash = sellCash.Count == 1 ? sellCash[0].Leg : null;
        foreach (var (_, buyLeg) in buyCash)
        {
            var amount = -buyLeg.Leg.Amount;
            if (amount == 0m) continue;
            if (cash is null)
                return (null, InKindConversionRefusals.CashNotNetted,
                    "The buys' shares are paired with cash and the sale's with none; a correction would need a line nobody entered.");
            (Guid, decimal, string?, Guid?, TxnLegReconRow?)[] lines =
            [
                (cash.Leg.AccountId, amount, PostingRoles.Transfer, null, cash.Recon),
                (buyLeg.Leg.AccountId, -amount, PostingRoles.Transfer, null, buyLeg.Recon),
            ];
            if (cash.Leg.AccountId == sourceBrokerage || buyLeg.Leg.AccountId == sourceBrokerage)
                Post(source, lines);
            else if (cash.Leg.AccountId == destBrokerage || buyLeg.Leg.AccountId == destBrokerage)
                Post(destination, lines);
            else
                // Settled by Claude (ADR-0119): refused, not carried by a correction of a third
                // owner. Neither brokerage could own the line that pairs these two. A sellx or
                // buyx through a bank account never reaches here: its shares are paired with
                // its own brokerage's cash.
                return (null, InKindConversionRefusals.CashOffBothBrokerages,
                    $"The sale's shares are paired with cash on account {cash.Leg.AccountId} and a buy's with cash on account {buyLeg.Leg.AccountId}, " +
                    "neither of them the source or the destination brokerage, so no correction could own the line that pairs that cash again. " +
                    "Edit each trade so its shares are paired with cash on its own brokerage, with any move to or from another account " +
                    "on a line of its own (as a sellx or buyx enters it), then convert.");
        }

        var corrections = new List<CorrectionPlan>(2);
        if (source.Count > 0) corrections.Add(new CorrectionPlan(InKindCorrections.Source, sourceBrokerage, source));
        if (destination.Count > 0) corrections.Add(new CorrectionPlan(InKindCorrections.Destination, destBrokerage, destination));
        return (corrections, null, null);
    }

    /// <summary>
    /// Whether an edit of the transfer of shares <paramref name="existing"/> leaves its
    /// shape as it is: the same action, source and destination brokerage, security and
    /// share count, and a date on the same UTC day.
    /// </summary>
    private async Task<bool> TransferShapeUnchangedAsync(
        TxnHeaderRow existing, PatchInvestmentTransactionRequest request, CancellationToken cancellationToken)
    {
        if ((request.Action ?? existing.Action) != LedgerActions.TransferShares) return false;
        if (request.PostedAt is { } posted && HeaderDates.Changes(existing.PostedAt, posted)) return false;
        var lines = await (
                from l in _db.TxnLegs.AsNoTracking()
                where l.HeaderId == existing.Id && l.SecurityId != null && l.Quantity != null
                select new
                {
                    l.AccountId,
                    SecurityId = l.SecurityId!.Value,
                    Quantity = l.Quantity!.Value,
                    Brokerage = _db.Accounts.Where(b => b.HoldingsAccountId == l.AccountId).Select(b => (Guid?)b.Id).FirstOrDefault(),
                })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var source = lines.Where(l => l.Quantity < 0m).Select(l => l.Brokerage).Distinct().ToList();
        var dest = lines.Where(l => l.Quantity > 0m).Select(l => l.Brokerage).Distinct().ToList();
        var securities = lines.Select(l => l.SecurityId).Distinct().ToList();
        return source.Count == 1 && dest.Count == 1 && securities.Count == 1
               && request.BrokerageAccountId == source[0]
               && request.TransferAccountId == dest[0]
               && request.SecurityId == securities[0]
               && request.Shares == lines.Where(l => l.Quantity > 0m).Sum(l => l.Quantity);
    }

    /// <summary>
    /// An edit of a transfer of shares that leaves its shape as it is: its payee, check
    /// number and tax date as the edit sends them (wholesale, as every investment edit),
    /// its approval when asked, and its memo and tags through the write primitive. Its
    /// slices are not planned again, so a transfer whose lots were right stays right, and
    /// a conversion's transfer stays beside its corrections.
    /// </summary>
    private async Task<PatchResult> PatchTransferHeaderAndNotesAsync(
        LedgerWriteScope write, Guid ledgerId, TxnHeaderRow existing, PatchInvestmentTransactionRequest request,
        EditStamp stamp, CancellationToken cancellationToken)
    {
        var payee = HeaderText.Normalize(request.Payee);
        var checkNumber = HeaderText.Normalize(request.CheckNumber);
        DateTime? transactedAt = request.TransactedAt is { } transacted
            ? HeaderDates.Resolve(existing.TransactedAt, transacted)
            : null;
        // A conversion's transfer takes memo and tag edits only (ADR-0119 D12): its payee,
        // check number and tax date stay as the conversion wrote them, beside its corrections,
        // whose tax date is the sale's. An edit that sends them as they are is not a change.
        if ((payee != existing.Payee || checkNumber != existing.CheckNumber || transactedAt != existing.TransactedAt)
            && await InKindLinks.OfTransfer(_db, existing.Id).AnyAsync(cancellationToken).ConfigureAwait(false))
            return PatchResult.Fail(PatchFailure.InKindTransferShape);

        // Nothing the guard compares moves (ADR-0119).
        var guard = await _db.BeginBalanceGuardAsync(write, ledgerId, BalanceWriter.InvestmentPatch,
                BalanceEffect.Zero, cancellationToken)
            .ConfigureAwait(false);

        var stored = await AnnotationWriter.LoadAsync(_db, existing, cancellationToken).ConfigureAwait(false);
        var intent = await AnnotationWriter.ResolveAsync(
                _db, ledgerId, NotesIntent(request.BrokerageAccountId!.Value, request), cancellationToken)
            .ConfigureAwait(false);
        var plan = AnnotationPlanner.Plan(ShapeChange<Guid>.Unchanged(stored.Shape, stored.Notes), intent);
        if (!plan.IsValid) return PatchResult.Refused(plan.Violations[0]);

        await AnnotationWriter.CaptureOriginalsAsync(_db, existing, cancellationToken).ConfigureAwait(false);
        existing.Payee = payee;
        existing.CheckNumber = checkNumber;
        existing.TransactedAt = transactedAt;
        if (request.Approve == true) existing.NeedsReview = false;
        // ADR-0125: a memo, tag or header edit of a transfer is a user-visible write.
        if (stamp.Bumps) existing.BumpVersion();

        var legs = await _db.TxnLegs.Where(l => l.HeaderId == existing.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        await AnnotationWriter.ApplyAsync(_db, existing, legs, plan, cancellationToken).ConfigureAwait(false);
        await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);

        await guard.VerifyAsync(cancellationToken).ConfigureAwait(false);
        await write.CommitAsync(cancellationToken).ConfigureAwait(false);
        return PatchResult.Ok();
    }

    /// <summary>Every stored realized gain of the security on the holdings accounts, by its
    /// sale's leg.</summary>
    private async Task<Dictionary<Guid, RealizedGainRow>> GainsAsync(
        IReadOnlyCollection<Guid> holdingsAccounts, Guid securityId, CancellationToken cancellationToken) =>
        await _db.RealizedGains.AsNoTracking()
            .Where(g => holdingsAccounts.Contains(g.AccountId) && g.SecurityId == securityId)
            .ToDictionaryAsync(g => g.SellLegId, cancellationToken)
            .ConfigureAwait(false);

    /// <summary>
    /// Undo an in-kind conversion (ADR-0065 D4 amended): the delete of its transfer. The
    /// conversion, its corrections and its transfer go, and its originals come back, as
    /// they were before it, all under the ledger write lock and the balance guard.
    /// </summary>
    /// <returns>False when <paramref name="transferHeaderId"/> is no conversion's transfer.</returns>
    private async Task<bool> UndoConversionAsync(
        LedgerWriteScope write, Guid ledgerId, Guid transferHeaderId, bool bumpsVersion, CancellationToken cancellationToken)
    {
        var conversion = await InKindLinks.OfTransfer(_db, transferHeaderId)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (conversion is null) return false;
        var originals = await _db.InKindConversionOriginals
            .Where(o => o.ConversionId == conversion.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var originalIds = originals.Select(o => o.HeaderId).ToArray();
        Guid[] created =
        [
            transferHeaderId,
            .. new[] { conversion.SourceCorrectionHeaderId, conversion.DestinationCorrectionHeaderId }
                .Where(id => id is not null).Select(id => id!.Value),
        ];

        // The transfer leaves its place on both accounts, and the sale and the buys come back
        // to theirs: every later transfer of the same shares out of either account, from the
        // earliest of those places on, is re-planned after the undo where its lots changed,
        // its basis free, a chain followed through their destinations (ADR-0119 D13).
        var later = await LaterTransfers.FindAsync(_db, _clock, ledgerId,
                [
                    .. await WalkPlaces.OfHeadersAsync(_db, [transferHeaderId], comingBack: false, cancellationToken).ConfigureAwait(false),
                    .. await WalkPlaces.OfHeadersAsync(_db, originalIds, comingBack: true, cancellationToken).ConfigureAwait(false),
                ],
                [transferHeaderId], null, cancellationToken)
            .ConfigureAwait(false);

        // The transfer and the corrections leave every sum, and the originals come back on
        // their own days (ADR-0119).
        var guard = await _db.BeginBalanceGuardAsync(write, ledgerId, BalanceWriter.InKindUndo,
                BalanceEffect.NotLive(created) + BalanceEffect.Live(originalIds) + later.Effect,
                cancellationToken)
            .ConfigureAwait(false);

        _db.InKindConversionOriginals.RemoveRange(originals);
        _db.InKindConversions.Remove(conversion);
        // No merge folds a row into a conversion's transfer or corrections (InKindLinks), so this
        // tracks none; every tracked removal tracks its merged rows first all the same (MergeLosers).
        await MergeLosers.TrackAsync(_db, created, cancellationToken).ConfigureAwait(false);
        _db.TxnHeaders.RemoveRange(await _db.TxnHeaders.Where(h => created.Contains(h.Id))
            .ToListAsync(cancellationToken).ConfigureAwait(false));
        foreach (var header in await _db.TxnHeaders.Where(h => originalIds.Contains(h.Id))
                     .ToListAsync(cancellationToken).ConfigureAwait(false))
        {
            header.IsHidden = false;
            // ADR-0125: a user's undo changes what the original is (hidden, then back), so the
            // version it carried while hidden is not the one it comes back with.
            if (bumpsVersion) header.BumpVersion();
        }
        await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        if (await later.ReplanAsync(cancellationToken).ConfigureAwait(false) is { } refused)
            throw LaterTransfers.Refused(refused);

        await guard.VerifyAsync(cancellationToken).ConfigureAwait(false);
        return true;
    }
}
