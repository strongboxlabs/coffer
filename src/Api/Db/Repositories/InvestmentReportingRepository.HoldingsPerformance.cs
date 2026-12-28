using System.Collections;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Domain.Investment;

namespace Coffer.Api.Db.Repositories;

// Holdings performance: each holding's time-weighted return, abstracted from buying and
// selling, and one combined line for the holdings together; one part of
// InvestmentReportingRepository (the class and its shared helpers are in
// InvestmentReportingRepository.cs). The pure arithmetic (boundaries, gain, evaluation) is
// HoldingBoundaries; this file reads what it needs, converts it, and shapes the answer.
public sealed partial class InvestmentReportingRepository
{
    /// <summary>
    /// Holdings performance: one row per security of the selected accounts, one combined line
    /// for the holdings together, and every holding's cumulative line at the end of each
    /// period, over the Returns report's window.
    /// </summary>
    /// <remarks>
    /// <para>Each security is one holding however many of the selected accounts hold it: its
    /// quantity, value and flows pool AFTER each slice is converted into the report currency at
    /// that instant's day rate (ADR-0114 D7, D9; unhedged), and it is measured with the
    /// time-weighted chain the Returns report runs, on boundaries at the window's ends and at
    /// each instant its shares or income moved (<see cref="HoldingBoundaries"/>). A purchase,
    /// a sale and shares arriving or leaving in kind are money in or out at the same day's
    /// valuation unit price; a move between two selected accounts is neither (the Returns
    /// report's in-kind span rule). Income is a distribution out of the holding on its pay date
    /// and a fee posted against the security is negative income. Income and fees that belong to
    /// no security are returned as <see cref="HoldingsPerformanceUnattributed"/>.</para>
    /// <para>A sale in full, or shares leaving in kind in full, leaves no position at its instant
    /// to value, so it is valued at the position just before it: the quantity held then at the
    /// same day's close, else the price the position was held at when that was a close (or the
    /// event is a move), else, for a sale, the sale's own price (ADR-0127 D2); a move takes the
    /// legs' amount (the basis it carries) only when no position was held.</para>
    /// <para>Income or a fee that falls after the position was sold in full, with nothing held
    /// when it lands, is counted at the instant of the sale, so the row's money and its
    /// percentage describe the same thing. "Sold in full" is judged on the slice that was
    /// paid (a security in one account), not the pooled holding (ADR-0130). For a money market,
    /// bond or unclassified security a payment is spread over its slice's interval by share-days,
    /// each piece counted where its capital stood (ADR-0131).</para>
    /// <para>A figure needing a missing exchange rate is null with <c>rate_unavailable</c> and
    /// the missing pairs and days, on that holding's row alone; the combined line, which pools
    /// every holding, then reports the same. The benchmark is drawn by the Returns series' path
    /// (<see cref="BenchmarkLine"/>) against the combined chain, and a symbol that is not one of
    /// the ledger's is answered, not refused.</para>
    /// </remarks>
    /// <param name="accountIds">The brokerages: none is every one, one is that account on its own
    /// (in its currency), several a group.</param>
    /// <param name="securityIds">The securities to show; none shows every security with activity.
    /// The combined line is the holdings shown.</param>
    /// <param name="showInactive">False removes every security whose <c>IsActive</c> flag is
    /// false from the roster before anything is computed; true (the default) leaves it as it was
    /// (ADR-0127).</param>
    /// <exception cref="ReportRequestException">A day interval, a range past the period cap, an
    /// account that is not one of the ledger's brokerages.</exception>
    public Task<HoldingsPerformanceResult> HoldingsPerformanceAsync(
        Guid ledgerId,
        IReadOnlyList<Guid>? accountIds,
        IReadOnlyList<Guid>? securityIds,
        DateTime? fromUtc,
        DateTime? toUtc,
        ReportTimeBucket interval,
        DateOnly? today,
        CancellationToken cancellationToken = default,
        string? benchmark = null,
        bool showInactive = true) =>
        HoldingsPerformanceAsync(
            ledgerId, accountIds, securityIds, fromUtc, toUtc, interval,
            ScheduledBoundary.LastCountedInstant(today, _clock), cancellationToken, benchmark, showInactive);

    /// <inheritdoc cref="HoldingsPerformanceAsync(Guid, IReadOnlyList{Guid}, IReadOnlyList{Guid}, DateTime?, DateTime?, ReportTimeBucket, DateOnly?, CancellationToken, string?, bool)"/>
    /// <param name="nowUtc">The latest instant the last period end may be.</param>
    public async Task<HoldingsPerformanceResult> HoldingsPerformanceAsync(
        Guid ledgerId,
        IReadOnlyList<Guid>? accountIds,
        IReadOnlyList<Guid>? securityIds,
        DateTime? fromUtc,
        DateTime? toUtc,
        ReportTimeBucket interval,
        DateTime nowUtc,
        CancellationToken cancellationToken = default,
        string? benchmark = null,
        bool showInactive = true)
    {
        var bucket = interval == ReportTimeBucket.None ? ReportTimeBucket.Month : interval;
        if (bucket == ReportTimeBucket.Day)
            throw new ReportRequestException(
                "interval must be month, quarter or year; a daily holdings series is not supported.");

        // The window as the Returns series resolves it: an explicit end is exclusive and its
        // last counted instant is the one before it; the default end is already counted; the
        // last period end is clamped to now; a window that opens after now has no period end.
        var now = ToTimestampScale(AsUtc(nowUtc));
        var requestedEnd = toUtc is { } rawTo ? ToTimestampScale(AsUtc(rawTo)) : now;
        DateTime LastCounted(DateTime end) => toUtc is null ? end : LastInstantBefore(end);

        List<DateTime> PeriodEndsWithinCap(DateTime windowFrom, DateTime windowTo)
        {
            var found = AccountsReportingRepository.PeriodEnds(windowFrom, windowTo, bucket)
                .Take(MaxSeriesPeriodEnds + 1)
                .ToList();
            if (found.Count > MaxSeriesPeriodEnds)
                throw new ReportRequestException(
                    $"That range and interval would produce more than {MaxSeriesPeriodEnds} period ends; "
                    + "widen the interval (quarter or year) or narrow the range.");
            return found;
        }

        DateTime from;
        DateTime to;
        List<DateTime>? periodEnds = null;
        var afterNow = false;
        if (fromUtc is { } rawFrom)
        {
            from = ToTimestampScale(AsUtc(rawFrom));
            var end = requestedEnd;
            if (toUtc is not null && end < from) (from, end) = (end, from);
            if (now < from)
            {
                afterNow = true;
                to = from;
            }
            else
            {
                to = LastCounted(end);
                if (now < to) to = now;
                if (to < from) to = from;
                periodEnds = PeriodEndsWithinCap(from, to);
            }
        }
        else
        {
            to = LastCounted(requestedEnd);
            if (now < to) to = now;
            from = default;
        }

        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken, requireRepeatableRead: true)
            .ConfigureAwait(false);

        var scope = await ResolveHoldingsScopeAsync(ledgerId, accountIds, cancellationToken).ConfigureAwait(false);
        var currencies = await LedgerCurrencies.LoadAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);
        var target = scope.Single is { } only ? only.CurrencyCode : currencies.Reporting;
        var securityFilter = securityIds is { Count: > 0 } ? securityIds.Distinct().ToList() : null;

        // The securities the reader asked to hide. They leave the roster before anything is
        // computed (the filters below), so the rows, every series, the combined line, the summary
        // and the CSV agree (ADR-0127 D13). Their income and fees go with them: they belong to
        // the security. Items that name no security are not theirs and stay as they were. With no
        // inactive security in the ledger the roster is left exactly as it was.
        var inactive = new List<Guid>();
        if (!showInactive)
            inactive = await _db.Securities.AsNoTracking()
                .Where(s => s.LedgerId == ledgerId && !s.IsActive)
                .Select(s => s.Id)
                .ToListAsync(cancellationToken).ConfigureAwait(false);
        // The roster as the reader's own picks make it, and the roster once the hidden ones are
        // taken out. With no pick the hidden ones are excluded by id, so the unfiltered path's
        // queries keep their shape.
        var pickedFilter = securityFilter;
        var shownFilter = securityFilter is not null && inactive.Count > 0
            ? securityFilter.Where(id => !inactive.Contains(id)).ToList()
            : securityFilter;
        var excluded = securityFilter is null ? inactive : [];

        BenchmarkInLedger? bench = null;
        ReturnsBenchmark? benchmarkResult = null;
        if (benchmark is { } symbol)
        {
            bench = await BenchmarkInLedger.FindAsync(_db, ledgerId, symbol, cancellationToken).ConfigureAwait(false);
            benchmarkResult = bench is null
                ? new ReturnsBenchmark(symbol, null, null, ReturnsSeriesReasons.BenchmarkNotInLedger)
                : new ReturnsBenchmark(bench.Symbol, bench.Name, bench.CurrencyCode, null);
        }

        if (afterNow)
            return EmptyHoldingsResult(from, bucket, scope, target, benchmarkResult);

        // Since inception starts at the first share movement of the holdings the reader's own
        // picks name, hidden or not: hiding a security does not move the window, so what names no
        // security (the unattributed income and fees) is read over the same window either way.
        if (periodEnds is null)
        {
            DateTime? anchor = null;
            if (scope.SiblingIds.Count > 0)
            {
                var anchorQ = _db.ResolvedTransactions.AsNoTracking()
                    .Where(r => scope.SiblingIds.Contains(r.AccountId)
                                && r.SecurityId != null && r.Quantity != null && r.Quantity != 0m
                                && !r.IsHidden && r.IsMergedInto == null && r.PostedAt <= to);
                if (pickedFilter is not null)
                    anchorQ = anchorQ.Where(r => pickedFilter.Contains(r.SecurityId!.Value));
                anchor = await anchorQ.Select(r => (DateTime?)r.PostedAt).MinAsync(cancellationToken).ConfigureAwait(false);
            }
            from = anchor is { } a ? ToTimestampScale(AsUtc(a)) : to;
            periodEnds = PeriodEndsWithinCap(from, to);
        }
        var marks = periodEnds.Select(e => ToTimestampScale(AsUtc(e))).Distinct().ToArray();
        var windowEnd = marks[^1];
        var chainStart = LastInstantBefore(from);
        var endExclusive = windowEnd.AddTicks(TimeSpan.TicksPerMicrosecond);

        // ---- What happened: share movements, income and fees. ----
        var movements = await ReadHoldingLegEventsAsync(scope, shownFilter, excluded, from, windowEnd, cancellationToken)
            .ConfigureAwait(false);
        var legEvents = movements.Events;
        var internalMoves = movements.InternalMoves;

        var incomeLegs = scope.BrokerageIds.Count == 0
            ? []
            : await IncomeLegs(ledgerId, from, endExclusive, scope.BrokerageIds, null)
                .ToListAsync(cancellationToken).ConfigureAwait(false);
        var feeLegs = scope.BrokerageIds.Count == 0
            ? []
            : await _db.ResolvedTransactions.AsNoTracking()
                .Where(r => scope.BrokerageIds.Contains(r.AccountId)
                            && r.PostingRole == PostingRoles.Fee
                            && !r.IsHidden && r.IsMergedInto == null
                            && r.PostedAt >= from && r.PostedAt < endExclusive)
                .Select(r => new { r.Id, r.AccountId, r.PostedAt, r.Amount, r.SecurityId })
                .ToListAsync(cancellationToken).ConfigureAwait(false);

        // An income or fee leg as the money it is to the holding: income and fee, never negative
        // (a clawback is a fee, a rebate is income). The currency is its brokerage's.
        var cashEvents = new List<CashEvent>();
        foreach (var leg in incomeLegs.DistinctBy(l => l.LegId))
        {
            var received = -leg.Amount;
            cashEvents.Add(new CashEvent(
                leg.SecurityId, ToTimestampScale(AsUtc(leg.PostedAt)),
                Math.Max(received, 0m), Math.Max(-received, 0m), leg.Currency, leg.BrokerageId));
        }
        foreach (var leg in feeLegs.DistinctBy(l => l.Id))
        {
            var cost = -leg.Amount;
            cashEvents.Add(new CashEvent(
                leg.SecurityId, ToTimestampScale(AsUtc(leg.PostedAt)),
                Math.Max(-cost, 0m), Math.Max(cost, 0m), currencies.Of(leg.AccountId), leg.AccountId));
        }
        if (shownFilter is not null)
            cashEvents.RemoveAll(c => c.SecurityId is { } s && !shownFilter.Contains(s));
        if (excluded.Count > 0)
            cashEvents.RemoveAll(c => c.SecurityId is { } s && excluded.Contains(s));

        // ---- What was held: every instant valued at once. ----
        var instants = new SortedSet<DateTime>(marks) { chainStart, windowEnd };
        foreach (var e in legEvents) instants.Add(e.Instant);
        foreach (var e in internalMoves) instants.Add(e.Instant);
        foreach (var c in cashEvents) instants.Add(c.Instant);

        var rows = await ReadPositionsAsync(ledgerId, instants, scope, shownFilter, excluded, cancellationToken)
            .ConfigureAwait(false);
        var rowAt = rows.ToDictionary(r => (r.Instant, r.AccountId, r.SecurityId));

        // An event that leaves its slice with nothing (a sale in full, shares leaving in kind in
        // full) has no position at its instant to value: it is valued at the position just before
        // it, the same day's price, as every other event is.
        var exits = legEvents
            .Where(e => !rowAt.TryGetValue((e.Instant, e.Sibling, e.Security), out var p) || p.Quantity == 0m)
            .ToList();
        var sameDayCloses = new Dictionary<(Guid Security, DateOnly Day), (decimal Price, string Currency)>();
        if (exits.Count > 0)
        {
            // The day's own close (a stored close, or the one a trade of the day wrote) is what a
            // valuation at the instant would price the position at, were it still held.
            var exitSecurities = exits.Select(e => e.Security).Distinct().ToList();
            var exitDays = exits.Select(e => DateOnly.FromDateTime(e.Instant)).Distinct().ToList();
            var closes = await _db.SecurityPrices.AsNoTracking()
                .Where(p => p.LedgerId == ledgerId && exitSecurities.Contains(p.SecurityId) && exitDays.Contains(p.PriceDate))
                .Select(p => new { p.SecurityId, p.PriceDate, p.Price, p.CurrencyCode })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);
            foreach (var c in closes) sameDayCloses[(c.SecurityId, c.PriceDate)] = (c.Price, c.CurrencyCode);
        }
        var beforeExits = exits
            .Select(e => LastInstantBefore(e.Instant))
            .Where(t => !instants.Contains(t))
            .Distinct()
            .ToList();
        if (beforeExits.Count > 0)
        {
            var before = await ReadPositionsAsync(ledgerId, beforeExits, scope, shownFilter, excluded, cancellationToken)
                .ConfigureAwait(false);
            rows = [.. rows, .. before];
            rowAt = rows.ToDictionary(r => (r.Instant, r.AccountId, r.SecurityId));
        }

        // ---- Every rate, in one load. ----
        var lookup = Rates;
        var needs = lookup.NewNeeds();
        var serverToday = needs.ServerToday;
        foreach (var r in rows)
            DeclarePositionValue(needs, currencies, r.AccountId, r.PriceCurrency, target, RateDay.Of(r.Instant, serverToday));
        var priced = new List<(LegEvent Event, decimal Unit, string? PriceCurrency)>(legEvents.Count);
        foreach (var e in legEvents)
        {
            var (unit, priceCurrency) = UnitPriceOf(e, rowAt, sameDayCloses);
            priced.Add((e, unit, priceCurrency));
            DeclarePositionValue(needs, currencies, e.Sibling, priceCurrency, target, RateDay.Of(e.Instant, serverToday));
        }
        foreach (var c in cashEvents) RateDay.Of(c.Instant, serverToday).Declare(needs, c.Currency, target);
        if (bench is not null)
            foreach (var t in instants) RateDay.Of(t, serverToday).Declare(needs, bench.CurrencyCode, target);
        var rates = await lookup.LoadAsync(ledgerId, needs, cancellationToken).ConfigureAwait(false);
        // ---- Convert, and group by security and slice (a security in one account). ----
        var work = new Dictionary<Guid, SecurityWork>();
        SecurityWork WorkOf(Guid security)
        {
            if (!work.TryGetValue(security, out var w)) work[security] = w = new SecurityWork(security);
            return w;
        }

        foreach (var r in rows)
        {
            var w = WorkOf(r.SecurityId);
            var converted = PositionValueIn(
                rates, currencies, r.AccountId, r.MarketValue, r.PriceCurrency, target, RateDay.Of(r.Instant, serverToday));
            w.Quantity[r.Instant] = w.Quantity.GetValueOrDefault(r.Instant) + r.Quantity;
            w.SliceOf(r.AccountId).Quantity[r.Instant] = r.Quantity;
            if (r.PricedFrom == "none") w.PricedAtCostAt.Add(r.Instant);
            if (converted.Amount is { } value) w.SliceOf(r.AccountId).Values[r.Instant] = value;
            else w.Miss(r.Instant, converted.Unavailable);
        }
        foreach (var (e, unit, priceCurrency) in priced)
        {
            var w = WorkOf(e.Security);
            var bought = PositionValueIn(
                rates, currencies, e.Sibling, HoldingBoundaries.NetBought(e.Quantity, unit), priceCurrency, target,
                RateDay.Of(e.Instant, serverToday));
            if (bought.Amount is { } money)
                w.SliceOf(e.Sibling).Events.Add(new HoldingBoundaries.Event(e.Instant, money, 0m, 0m));
            else
                w.Miss(e.Instant, bought.Unavailable);
            w.EventInstants.Add(e.Instant);
            w.ShareInstants.Add(e.Instant);
            w.SliceOf(e.Sibling).ShareInstants.Add(e.Instant);
        }
        // Shares moving between two selected accounts are no flow, but they are what each slice
        // held, which is what a payment to it is spread by.
        foreach (var e in internalMoves) WorkOf(e.Security).SliceOf(e.Sibling).ShareInstants.Add(e.Instant);

        // Which securities pay on a record date (ADR-0131): their payment is earned by the shares
        // held then, close to the pay date, so it stays where it is paid. Every other security,
        // an unclassified one included, accrues, and its payments are spread by share-days.
        var paidSecurities = cashEvents
            .Where(c => c.SecurityId is not null)
            .Select(c => c.SecurityId!.Value)
            .Distinct()
            .ToList();
        var recordDate = paidSecurities.Count == 0
            ? []
            : (await _db.Securities.AsNoTracking()
                    .Where(s => s.LedgerId == ledgerId && paidSecurities.Contains(s.Id))
                    .Select(s => new { s.Id, s.AssetClass, s.VehicleType })
                    .ToListAsync(cancellationToken).ConfigureAwait(false))
                .Where(s => IncomeAccrual.PaidOnRecordDate(s.AssetClass, s.VehicleType))
                .Select(s => s.Id)
                .ToHashSet();

        var unattributedIncome = rates.NewTotal(target);
        var unattributedFees = rates.NewTotal(target);
        var payments = new List<Payment>();
        foreach (var c in cashEvents)
        {
            var at = RateDay.Of(c.Instant, serverToday);
            if (c.SecurityId is not { } security)
            {
                unattributedIncome.Add(c.Income, c.Currency, at);
                unattributedFees.Add(c.Fee, c.Currency, at);
                continue;
            }
            var w = WorkOf(security);
            var income = rates.NewTotal(target).Add(c.Income, c.Currency, at).Result;
            var fee = rates.NewTotal(target).Add(c.Fee, c.Currency, at).Result;
            if (income.Amount is not { } i || fee.Amount is not { } f)
            {
                w.Miss(c.Instant, [.. income.Unavailable, .. fee.Unavailable]);
                w.EventInstants.Add(c.Instant);
                continue;
            }
            Guid? paidSlice = c.Brokerage is { } paidTo && scope.SliceOfBrokerage.TryGetValue(paidTo, out var sibling)
                ? sibling
                : null;
            payments.Add(new Payment(w, paidSlice, c.Instant, i, f));
        }

        // Where each payment counts. Money paid has to be measured against the capital that
        // earned it, so a payment to an accruing security is spread over its slice's interval
        // (since the slice's last positive payment of that kind, or the window's start) by the
        // shares held and the days held, and each piece is counted where its capital stood.
        // When no share-day weighs (the slice held nothing in the interval) it falls back to
        // ADR-0130's placement. A record-date security's payment, and a payment with no
        // holdings slice, counts leg by leg on its pay date, or at the sale when its slice is
        // sold out by then (ADR-0130). A zero leg moves nothing and does not start an interval.
        var places = Coffer.Domain.Money.CurrencyMinorUnits.PlacesOf(target);
        void Count(SecurityWork w, DateTime at, bool isFee, decimal part)
        {
            w.IncomeEvents.Add(new HoldingBoundaries.Event(at, 0m, isFee ? 0m : part, isFee ? part : 0m));
            w.EventInstants.Add(at);
        }
        foreach (var p in payments.Where(p => p.Income == 0m && p.Fee == 0m))
            Count(p.Work, p.Instant, false, 0m);
        foreach (var p in payments.Where(p => (p.Income != 0m || p.Fee != 0m)
                     && (p.Slice is null || recordDate.Contains(p.Work.Id))))
            Count(p.Work, p.Work.CountedAt(p.Instant, chainStart, p.Slice), p.Fee > 0m, p.Fee > 0m ? p.Fee : p.Income);
        foreach (var line in payments
                     .Where(p => (p.Income != 0m || p.Fee != 0m)
                         && p.Slice is not null && !recordDate.Contains(p.Work.Id))
                     .GroupBy(p => (p.Work, Slice: p.Slice!.Value, IsFee: p.Fee > 0m)))
        {
            var (w, slice, isFee) = line.Key;
            DateTime? previous = null;
            foreach (var day in line.GroupBy(p => DateOnly.FromDateTime(p.Instant)).OrderBy(g => g.Key))
            {
                var paid = day.Max(p => p.Instant);
                var amount = day.Sum(p => isFee ? p.Fee : p.Income);
                var (opening, changes) = w.HistoryOf(slice, chainStart);
                var pieces = IncomeAccrual.ByShareDays(amount, paid, previous ?? from, opening, changes, places);
                if (pieces.Count == 0)
                    Count(w, w.CountedAt(paid, chainStart, slice), isFee, amount);
                else
                    foreach (var piece in pieces) Count(w, piece.Instant, isFee, piece.Amount);
                if (amount > 0m) previous = paid;
            }
        }

        // ---- The roster: held as the window opens, or any share or income movement in it. ----
        var roster = work.Values
            .Where(w => w.QuantityAt(chainStart) != 0m || w.EventInstants.Count > 0)
            .ToList();
        var rosterIds = roster.Select(w => w.Id).ToList();
        var meta = rosterIds.Count == 0
            ? new Dictionary<Guid, (string? Ticker, string Name)>()
            : await _db.Securities.AsNoTracking()
                .Where(s => s.LedgerId == ledgerId && rosterIds.Contains(s.Id))
                .Select(s => new { s.Id, s.Ticker, s.Name })
                .ToDictionaryAsync(s => s.Id, s => (s.Ticker, s.Name), cancellationToken)
                .ConfigureAwait(false);

        // ---- Each holding's chain, and the combined one over every holding's slices pooled. ----
        var holdings = roster.Select(w => MeasureHolding(w, chainStart, windowEnd)).ToList();
        var ordered = OrderHoldings(holdings, meta);
        var combined = MeasureCombined(ordered, chainStart, windowEnd);

        // ---- The series at the period ends. ----
        var combinedPoints = new List<ReturnsSeriesPoint>(marks.Length);
        var combinedValues = new List<double?>(marks.Length);
        var combinedReasons = new List<string?>(marks.Length);
        foreach (var mark in marks)
        {
            double? value = null;
            double? index = null;
            string? reason;
            var coveredDays = 0;
            IReadOnlyList<RateUnavailable> why = RateReasons.None;
            var missingHere = ordered.Select(h => h.Work.MissingAt(mark)).Where(m => m is not null).ToList();
            if (combined.Failed || missingHere.Count > 0)
            {
                reason = ReturnsSeriesReasons.RateUnavailable;
                why = RateReasons.Of(combined.Why, [.. missingHere.SelectMany(m => m!)]);
            }
            else
            {
                var read = combined.Chain.ReadAt(mark, ordered.Sum(h => h.Work.ValueAt(mark)));
                reason = SeriesIndexReason(read.State);
                coveredDays = (int)Math.Round(read.CoveredDays);
                if (reason is null)
                {
                    value = read.Factor - 1.0;
                    index = read.Factor * 100.0;
                }
            }
            combinedValues.Add(value);
            combinedReasons.Add(reason);
            combinedPoints.Add(SeriesPoint(mark, index, reason, coveredDays, why));
        }

        var holdingLines = new List<HoldingsPerformanceHoldingLine>(ordered.Count);
        foreach (var h in ordered)
        {
            var values = new List<double?>(marks.Length);
            foreach (var mark in marks)
            {
                double? value = null;
                if (!h.Failed && h.Work.MissingAt(mark) is null)
                {
                    var read = h.Chain.ReadAt(mark, h.Work.ValueAt(mark));
                    if (read.State == ReturnsCalculator.TwrReadState.Value) value = read.Factor - 1.0;
                }
                values.Add(value);
            }
            holdingLines.Add(new HoldingsPerformanceHoldingLine(h.Work.Id, values));
        }

        // ---- The benchmark: the combined line's points, the combined chain's covered end, and
        // each holding's covered end, drawn by the Returns series' path in one growth read. ----
        var drawables = new List<(string CurrencyCode, IReadOnlyList<ReturnsSeriesPoint> Points, ReturnsCalculator.TwrChain Chain)>
        {
            (target, combinedPoints, combined.Chain),
            (target, CoveredEndPoint(combined), combined.Chain),
        };
        foreach (var h in ordered) drawables.Add((target, CoveredEndPoint(h), h.Chain));
        var drawn = await DrawBenchmarkAsync(ledgerId, bench, benchmarkResult, drawables, windowEnd, rates, cancellationToken)
            .ConfigureAwait(false);

        HoldingsPerformanceBenchmarkLine? benchmarkLine = null;
        if (benchmarkResult is not null)
            benchmarkLine = new HoldingsPerformanceBenchmarkLine(
                [.. drawn[0].Select(p => AsFraction(p.Benchmark))],
                [.. drawn[0].Select(p => p.Benchmark is null ? p.BenchmarkUnavailableReason : null)]);

        // ---- The rows. ----
        var asked = benchmarkResult is not null;
        var rowsOut = new List<HoldingPerformanceRow>(ordered.Count);
        for (var i = 0; i < ordered.Count; i++)
        {
            var (ticker, name) = meta.TryGetValue(ordered[i].Work.Id, out var m) ? m : (null, string.Empty);
            rowsOut.Add(ordered[i].ToRow(ticker, name, asked, drawn[2 + i], from));
        }

        // When hiding left no holding, say how many hidden securities had share movements in the
        // selected accounts up to the window's end, so the reader is told only what was removed.
        int? hiddenInactive = null;
        if (rowsOut.Count == 0 && inactive.Count > 0 && scope.SiblingIds.Count > 0)
        {
            var candidates = pickedFilter is null ? inactive : inactive.Where(pickedFilter.Contains).ToList();
            if (candidates.Count > 0)
            {
                var moved = await _db.ResolvedTransactions.AsNoTracking()
                    .Where(r => scope.SiblingIds.Contains(r.AccountId)
                                && r.SecurityId != null && candidates.Contains(r.SecurityId.Value)
                                && r.Quantity != null && r.Quantity != 0m
                                && !r.IsHidden && r.IsMergedInto == null && r.PostedAt <= windowEnd)
                    .Select(r => r.SecurityId!.Value)
                    .Distinct()
                    .CountAsync(cancellationToken).ConfigureAwait(false);
                if (moved > 0) hiddenInactive = moved;
            }
        }

        return new HoldingsPerformanceResult(
            from, windowEnd, bucket.ToString().ToLowerInvariant(), scope.Scope, target, rowsOut,
            combined.ToCombined(asked, drawn[1], from),
            new HoldingsPerformanceUnattributed(
                unattributedIncome.Amount, unattributedFees.Amount,
                RateReasons.Of(unattributedIncome.Unavailable, unattributedFees.Unavailable)),
            new HoldingsPerformanceSeries(
                marks,
                new HoldingsPerformanceCombinedLine(combinedValues, combinedReasons),
                holdingLines,
                benchmarkLine),
            benchmarkResult, ComputedAt, EngineVersion, hiddenInactive);
    }

    private static readonly ReturnsCalculator.TwrChain EmptyChain = ReturnsCalculator.TwrChain.Build([]);

    /// <summary>The result of a window that opens after now: no rows and no dates.</summary>
    private HoldingsPerformanceResult EmptyHoldingsResult(
        DateTime from, ReportTimeBucket bucket, HoldingsScope scope, string target, ReturnsBenchmark? benchmark)
    {
        const string reason = ReturnsSeriesReasons.BeforeFirstFunding;
        return new HoldingsPerformanceResult(
            from, from, bucket.ToString().ToLowerInvariant(), scope.Scope, target, [],
            new HoldingsPerformanceCombined(
                null, null, null, null, null, null, null, reason, null, benchmark is null ? null : reason,
                null, null, null, RateReasons.None),
            new HoldingsPerformanceUnattributed(0m, 0m, RateReasons.None),
            new HoldingsPerformanceSeries(
                [],
                new HoldingsPerformanceCombinedLine([], []),
                [],
                benchmark is null ? null : new HoldingsPerformanceBenchmarkLine([], [])),
            benchmark, ComputedAt, EngineVersion);
    }

    private static double? AsFraction(double? index) => index is { } i ? (i / 100.0) - 1.0 : null;

    private static ReturnsSeriesPoint SeriesPoint(
        DateTime end, double? index, string? reason, int coveredDays, IReadOnlyList<RateUnavailable> why) =>
        new(end, index, reason, null, reason, coveredDays, null, null, null, null, why, null, null, null, RateReasons.None);

    /// <summary>A one-point series at a line's covered end, which the benchmark draws against to
    /// give its cumulative return over the same invested days; no point when there is none.</summary>
    private static IReadOnlyList<ReturnsSeriesPoint> CoveredEndPoint(Measured line) =>
        line is { Failed: false, Evaluation: { Cumulative: not null, CoveredTo: { } end } evaluation }
            ? [SeriesPoint(end, 100.0, null, (int)Math.Round(evaluation.CoveredDays), RateReasons.None)]
            : [];

    /// <summary>
    /// The ledger's brokerages, or those <paramref name="accountIds"/> names, with the holdings
    /// siblings their positions sit on. A repeated id counts once.
    /// </summary>
    private async Task<HoldingsScope> ResolveHoldingsScopeAsync(
        Guid ledgerId, IReadOnlyList<Guid>? accountIds, CancellationToken cancellationToken)
    {
        var chosen = accountIds is { Count: > 0 } ? accountIds.ToHashSet() : null;
        var investmentAccounts = await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledgerId && a.AccountType == "investment")
            .Select(a => new BrokerageRow(a.Id, a.Name, a.HoldingsAccountId, a.OpeningBalance, a.OpenedOn, a.CurrencyCode))
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        var allSiblings = investmentAccounts
            .Where(a => a.HoldingsAccountId != null)
            .Select(a => a.HoldingsAccountId!.Value)
            .ToHashSet();
        var brokerages = investmentAccounts
            .Where(a => !allSiblings.Contains(a.Id) && (chosen == null || chosen.Contains(a.Id)))
            .ToList();
        // An id that is not one of the ledger's brokerages is a bad request, not an empty
        // portfolio, in a group too: a smaller group read as the one asked for reads as less held.
        if (chosen is not null && brokerages.Count != chosen.Count)
            throw new ReportRequestException(AccountIdsNotBrokerages);

        return new HoldingsScope(
            chosen is null ? LedgerScope : chosen.Count == 1 ? AccountScope : AccountsScope,
            chosen is { Count: 1 } ? brokerages[0] : null,
            [.. brokerages.Select(b => b.Id)],
            [.. brokerages.Where(b => b.HoldingsAccountId != null).Select(b => b.HoldingsAccountId!.Value)],
            [.. allSiblings],
            brokerages.Where(b => b.HoldingsAccountId != null).ToDictionary(b => b.Id, b => b.HoldingsAccountId!.Value));
    }

    /// <summary>
    /// Every share movement of the holdings shown inside the window, one event per slice (a
    /// security in one account) and instant, the shares netted. A transfer of shares between
    /// two of the selected accounts is dropped (it moves no value across the perimeter); one
    /// whose other side is outside the selection stays, as the Returns report's in-kind span
    /// rule has it.
    /// </summary>
    private async Task<HoldingLegs> ReadHoldingLegEventsAsync(
        HoldingsScope scope, List<Guid>? securityFilter, List<Guid> excluded, DateTime from, DateTime to,
        CancellationToken cancellationToken)
    {
        if (scope.SiblingIds.Count == 0) return new HoldingLegs([], []);

        var q = _db.ResolvedTransactions.AsNoTracking()
            .Where(r => scope.SiblingIds.Contains(r.AccountId)
                        && r.SecurityId != null && r.Quantity != null && r.Quantity != 0m
                        && !r.IsHidden && r.IsMergedInto == null
                        && r.PostedAt >= from && r.PostedAt <= to);
        if (securityFilter is not null) q = q.Where(r => securityFilter.Contains(r.SecurityId!.Value));
        if (excluded.Count > 0) q = q.Where(r => !excluded.Contains(r.SecurityId!.Value));
        var legs = (await q
                .Select(r => new
                {
                    r.Id, r.HeaderId, r.AccountId, r.PostedAt, SecurityId = r.SecurityId!.Value,
                    Quantity = r.Quantity!.Value, r.Amount, r.InvestmentAction,
                })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false))
            .DistinctBy(l => l.Id)
            .ToList();

        // A transfer of shares is internal when every share leg of its header sits on a selected
        // sibling. The brokerage's own zero leg borrows a security and quantity from its pair,
        // so only legs on a holdings sibling count as share legs.
        var transferHeaders = legs
            .Where(l => l.InvestmentAction == LedgerActions.TransferShares)
            .Select(l => l.HeaderId)
            .Distinct()
            .ToList();
        var internalHeaders = new HashSet<Guid>();
        if (transferHeaders.Count > 0)
        {
            var allShareLegs = await _db.ResolvedTransactions.AsNoTracking()
                .Where(r => transferHeaders.Contains(r.HeaderId)
                            && scope.AllSiblingIds.Contains(r.AccountId)
                            && r.SecurityId != null && r.Quantity != null && r.Quantity != 0m
                            && !r.IsHidden && r.IsMergedInto == null)
                .Select(r => new { r.Id, r.HeaderId, r.AccountId })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);
            var selected = scope.SiblingIds.ToHashSet();
            foreach (var header in allShareLegs.DistinctBy(l => l.Id).GroupBy(l => l.HeaderId))
                if (header.All(l => selected.Contains(l.AccountId))) internalHeaders.Add(header.Key);
        }

        // One event per slice and instant, the shares netted. The moves between two selected
        // accounts are returned apart: they move no value across the perimeter, so they are no
        // flow, but they are the slice's own share history (ADR-0131).
        static List<LegEvent> Grouped(IEnumerable<RawLeg> raw) =>
        [
            .. raw
                .GroupBy(l => (l.AccountId, l.SecurityId, Instant: ToTimestampScale(AsUtc(l.PostedAt))))
                .Select(g => new LegEvent(
                    g.Key.AccountId, g.Key.SecurityId, g.Key.Instant, g.Sum(l => l.Quantity), g.Sum(l => l.Amount),
                    g.All(l => l.Action == LedgerActions.TransferShares)))
                .Where(e => e.Quantity != 0m),
        ];

        var rawLegs = legs
            .Select(l => new RawLeg(l.HeaderId, l.AccountId, l.SecurityId, l.PostedAt, l.Quantity, l.Amount, l.InvestmentAction))
            .ToList();
        return new HoldingLegs(
            Grouped(rawLegs.Where(l => !internalHeaders.Contains(l.HeaderId))),
            Grouped(rawLegs.Where(l => internalHeaders.Contains(l.HeaderId))));
    }

    /// <summary>Every position of the selected accounts at each instant, in one read.</summary>
    private async Task<List<PositionRow>> ReadPositionsAsync(
        Guid ledgerId, IEnumerable<DateTime> instants, HoldingsScope scope, List<Guid>? securityFilter,
        List<Guid> excluded, CancellationToken cancellationToken)
    {
        var asOfs = instants.Select(AsUtc).Distinct().ToArray();
        if (asOfs.Length == 0 || scope.SiblingIds.Count == 0) return [];
        var read = await _db.HoldingsMarketValueAsOfSet(ledgerId, asOfs, scope.SiblingIds.ToArray())
            .Select(r => new { r.AsOf, r.AccountId, r.SecurityId, r.Quantity, r.MarketValue, r.PricedFrom, r.PriceCurrency })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        return
        [
            .. read
                .Where(r => securityFilter is null || securityFilter.Contains(r.SecurityId))
                .Where(r => excluded.Count == 0 || !excluded.Contains(r.SecurityId))
                .Select(r => new PositionRow(
                    ToTimestampScale(AsUtc(r.AsOf)), r.AccountId, r.SecurityId, r.Quantity, r.MarketValue,
                    r.PricedFrom, r.PriceCurrency)),
        ];
    }

    /// <summary>
    /// The unit price an event is valued at: the day's valuation price of the slice's position at
    /// the instant (value over quantity, so the holding is measured and not the execution). A sale
    /// in full, or shares leaving in kind in full, leaves no position at the instant, so it is
    /// valued as a valuation there would price the shares (ADR-0127 D2): at the day's own close,
    /// else the price the position just before it was held at, when that was a close (or the
    /// event is a move), else, for a sale, at the last trade (the sale itself, the valuation
    /// rule's own last tier). Shares moving in kind are valued at the position's own price, and
    /// at the legs' amount (the basis they carry) only when no position was held.
    /// </summary>
    private static (decimal Unit, string? PriceCurrency) UnitPriceOf(
        LegEvent e,
        IReadOnlyDictionary<(DateTime, Guid, Guid), PositionRow> at,
        IReadOnlyDictionary<(Guid Security, DateOnly Day), (decimal Price, string Currency)> sameDayCloses)
    {
        if (at.TryGetValue((e.Instant, e.Sibling, e.Security), out var now) && now.Quantity != 0m)
            return (now.MarketValue / now.Quantity, now.PriceCurrency);
        if (sameDayCloses.TryGetValue((e.Security, DateOnly.FromDateTime(e.Instant)), out var close))
            return (close.Price, close.Currency);
        at.TryGetValue((LastInstantBefore(e.Instant), e.Sibling, e.Security), out var before);
        // No close dated by the day: the valuation rule prices a position at the last trade at or
        // before the instant, which for a sale is the sale itself. A move prices no day, so it
        // takes the position's own price, and the carried basis only when there is none.
        if (before is { Quantity: not 0m } && (before.PricedFrom == "feed" || e.IsMove))
            return (before.MarketValue / before.Quantity, before.PriceCurrency);
        return (e.Amount / e.Quantity, null);
    }

    // ------------------------------------------------------------------------------------
    // The measure of one holding, and of all of them.
    // ------------------------------------------------------------------------------------

    private static Measured MeasureHolding(SecurityWork w, DateTime chainStart, DateTime end)
    {
        var instants = new HashSet<DateTime>(w.EventInstants) { chainStart, end };
        return Measure(w, [w], instants, chainStart, end);
    }

    /// <summary>The holdings pooled: every holding's slices on one chain. A missing rate at any
    /// instant any holding moved at stops the whole line, never a partial sum.</summary>
    private static Measured MeasureCombined(IReadOnlyList<Measured> holdings, DateTime chainStart, DateTime end)
    {
        var instants = new HashSet<DateTime> { chainStart, end };
        foreach (var h in holdings) instants.UnionWith(h.Work.EventInstants);
        return Measure(new SecurityWork(Guid.Empty), [.. holdings.Select(h => h.Work)], instants, chainStart, end);
    }

    private static Measured Measure(
        SecurityWork identity, IReadOnlyList<SecurityWork> parts, HashSet<DateTime> instants,
        DateTime chainStart, DateTime end)
    {
        var slices = parts.SelectMany(p => p.Slices()).ToList();
        var totals = HoldingBoundaries.TotalsOver(slices.SelectMany(s => s.Events), chainStart, end);
        var why = RateReasons.Of(parts.Select(p => p.MissingWithin(instants)).ToArray());
        if (why.Count > 0) return new Measured(identity, chainStart, end, null, why, totals, null, null);

        var built = HoldingBoundaries.Build(slices, chainStart, end);
        var evaluation = HoldingBoundaries.Evaluate(built.Boundaries);
        return new Measured(
            identity, chainStart, end, evaluation, RateReasons.None, totals,
            parts.Sum(p => p.ValueAt(chainStart)), parts.Sum(p => p.ValueAt(end)));
    }

    /// <summary>
    /// The rows in the server's fixed order: holdings still held by end value, largest first
    /// (one with no value last), then the rest by the day they were sold, latest first, by
    /// ticker within a day.
    /// </summary>
    private static List<Measured> OrderHoldings(
        IReadOnlyList<Measured> holdings, IReadOnlyDictionary<Guid, (string? Ticker, string Name)> meta)
    {
        string TickerOf(Measured h) => meta.TryGetValue(h.Work.Id, out var m) ? m.Ticker ?? m.Name : string.Empty;
        var held = holdings
            .Where(h => h.Work.QuantityAt(h.End) != 0m)
            .OrderByDescending(h => h.EndValue is null ? 0 : 1)
            .ThenByDescending(h => h.EndValue)
            .ThenBy(TickerOf, StringComparer.OrdinalIgnoreCase)
            .ThenBy(h => h.Work.Id);
        var rest = holdings
            .Where(h => h.Work.QuantityAt(h.End) == 0m)
            .OrderByDescending(h => h.Work.SoldOn(h.Start) is null ? 0 : 1)
            .ThenByDescending(h => h.Work.SoldOn(h.Start))
            .ThenBy(TickerOf, StringComparer.OrdinalIgnoreCase)
            .ThenBy(h => h.Work.Id);
        return [.. held, .. rest];
    }

    /// <summary>The reason a figure is missing, in the Returns series' words.</summary>
    private static string? ReasonOf(HoldingBoundaries.ReturnReason? reason) => reason switch
    {
        null => null,
        HoldingBoundaries.ReturnReason.UnderAYearCovered => ReturnsSeriesReasons.UnderAYearCovered,
        HoldingBoundaries.ReturnReason.NoInvestedBase => ReturnsSeriesReasons.NoInvestedBase,
        HoldingBoundaries.ReturnReason.NegativeCumulativeGrowth => ReturnsSeriesReasons.NegativeCumulativeGrowth,
        _ => ReturnsSeriesReasons.ZeroLengthWindow,
    };

    // ------------------------------------------------------------------------------------
    // Shapes private to this report.
    // ------------------------------------------------------------------------------------

    private sealed record HoldingsScope(
        string Scope,
        BrokerageRow? Single,
        List<Guid> BrokerageIds,
        List<Guid> SiblingIds,
        List<Guid> AllSiblingIds,
        IReadOnlyDictionary<Guid, Guid> SliceOfBrokerage);

    /// <summary>A share movement of one slice (a security in one account) at one instant.</summary>
    /// <remarks><c>IsMove</c>: every leg is shares moving in kind, whose amount is the lots' carried
    /// basis and never a price.</remarks>
    private sealed record LegEvent(
        Guid Sibling, Guid Security, DateTime Instant, decimal Quantity, decimal Amount, bool IsMove);

    /// <summary>A payment to a holding, in the report currency, before it is placed in time.</summary>
    private sealed record Payment(SecurityWork Work, Guid? Slice, DateTime Instant, decimal Income, decimal Fee);

    /// <summary>A share leg as read, before its instant's legs are netted.</summary>
    private sealed record RawLeg(
        Guid HeaderId, Guid AccountId, Guid SecurityId, DateTime PostedAt, decimal Quantity, decimal Amount, string? Action);

    /// <summary>The share movements of the window: the flows, and the moves between two selected
    /// accounts, which are no flow but change what each slice holds.</summary>
    private sealed record HoldingLegs(List<LegEvent> Events, List<LegEvent> InternalMoves);

    /// <summary>Income and fee of one leg, magnitudes, in the currency of its brokerage.</summary>
    private sealed record CashEvent(
        Guid? SecurityId, DateTime Instant, decimal Income, decimal Fee, string Currency, Guid? Brokerage);

    private sealed record PositionRow(
        DateTime Instant, Guid AccountId, Guid SecurityId, decimal Quantity, decimal MarketValue, string PricedFrom,
        string? PriceCurrency);

    /// <summary>One security's work: its slices, positions and missing rates.</summary>
    private sealed class SecurityWork(Guid id)
    {
        private readonly Dictionary<Guid, SliceWork> _slices = [];
        private readonly Dictionary<DateTime, List<RateUnavailable>> _missing = [];

        public Guid Id { get; } = id;

        /// <summary>Shares held at each valued instant, the slices together.</summary>
        public Dictionary<DateTime, decimal> Quantity { get; } = [];

        /// <summary>The valued instants a position was carried at cost (no close, no trade).</summary>
        public HashSet<DateTime> PricedAtCostAt { get; } = [];

        /// <summary>The instants a share or income movement counted at: the chain's boundaries.</summary>
        public HashSet<DateTime> EventInstants { get; } = [];

        /// <summary>The instants shares moved at, which income is never counted at.</summary>
        public HashSet<DateTime> ShareInstants { get; } = [];

        public List<HoldingBoundaries.Event> IncomeEvents { get; } = [];

        public SliceWork SliceOf(Guid account)
        {
            if (!_slices.TryGetValue(account, out var s)) _slices[account] = s = new SliceWork();
            return s;
        }

        public void Miss(DateTime at, IEnumerable<RateUnavailable> why)
        {
            if (!_missing.TryGetValue(at, out var list)) _missing[at] = list = [];
            foreach (var w in why)
                if (!list.Contains(w)) list.Add(w);
        }

        public IReadOnlyList<RateUnavailable>? MissingAt(DateTime at) =>
            _missing.TryGetValue(at, out var list) ? list : null;

        public IReadOnlyList<RateUnavailable> MissingWithin(IReadOnlySet<DateTime> instants) =>
            RateReasons.Of(_missing.Where(kv => instants.Contains(kv.Key)).Select(kv => kv.Value).ToArray());

        /// <summary>The holding's value at an instant, its slices pooled; nothing held is zero.</summary>
        public decimal ValueAt(DateTime at) => _slices.Values.Sum(s => s.Values.GetValueOrDefault(at));

        public decimal QuantityAt(DateTime at) => Quantity.GetValueOrDefault(at);

        /// <summary>The slices as <see cref="HoldingBoundaries"/> takes them: each position's
        /// events and values, and the income and fees as a slice of their own that holds nothing.</summary>
        public List<HoldingBoundaries.Slice> Slices()
        {
            var list = _slices.Values
                .Select(s => new HoldingBoundaries.Slice([.. s.Events], new ZeroWhereAbsent(s.Values)))
                .ToList();
            if (IncomeEvents.Count > 0)
                list.Add(new HoldingBoundaries.Slice([.. IncomeEvents], new ZeroWhereAbsent([])));
            return list;
        }

        /// <summary>
        /// The instant income or a fee paid at <paramref name="paid"/> counts at: the instant the
        /// position was last sold in full, when nothing is held at <paramref name="paid"/> and
        /// the position was held before; otherwise the instant it was paid.
        /// </summary>
        public DateTime CountedAt(DateTime paid, DateTime chainStart, Guid? slice)
        {
            // The slice paid is the one judged (ADR-0130): another account still holding the
            // security does not make an emptied slice's payment a distribution out of the pool.
            // A payment that names no slice (its brokerage has no holdings sibling) is judged on
            // the pool, as it was.
            Func<DateTime, decimal> held = slice is { } s ? t => SliceQuantityAt(s, t) : QuantityAt;
            if (held(paid) != 0m) return paid;
            DateTime? exit = null;
            var previous = held(chainStart);
            foreach (var t in ShareInstants.Order())
            {
                if (t > paid) break;
                var q = held(t);
                if (previous != 0m && q == 0m) exit = t;
                previous = q;
            }
            return exit ?? paid;
        }

        /// <summary>What a slice held as the window opened, and what it held after each instant it
        /// changed at (a trade, or shares moving in kind), for spreading a payment over it.</summary>
        public (decimal Opening, IReadOnlyList<IncomeAccrual.Change> Changes) HistoryOf(Guid account, DateTime chainStart)
        {
            if (!_slices.TryGetValue(account, out var s)) return (0m, []);
            return (
                s.Quantity.GetValueOrDefault(chainStart),
                [.. s.ShareInstants.Select(t => new IncomeAccrual.Change(t, s.Quantity.GetValueOrDefault(t)))]);
        }

        /// <summary>Shares one slice held at an instant; nothing held is zero.</summary>
        public decimal SliceQuantityAt(Guid account, DateTime at) =>
            _slices.TryGetValue(account, out var s) ? s.Quantity.GetValueOrDefault(at) : 0m;

        /// <summary>The day the position was last sold in full, walking the instants a share
        /// moved at; null while held, or when it was never held in the window.</summary>
        public DateOnly? SoldOn(DateTime chainStart)
        {
            DateOnly? sold = null;
            var previous = QuantityAt(chainStart);
            foreach (var t in EventInstants.Order())
            {
                var q = QuantityAt(t);
                if (previous != 0m && q == 0m) sold = DateOnly.FromDateTime(t);
                else if (q != 0m) sold = null;
                previous = q;
            }
            return sold;
        }

        /// <summary>The day the position began, when it began inside the window.</summary>
        public DateOnly? AddedOn(DateTime chainStart)
        {
            if (QuantityAt(chainStart) != 0m) return null;
            foreach (var t in EventInstants.Order())
                if (QuantityAt(t) != 0m) return DateOnly.FromDateTime(t);
            return null;
        }
    }

    private sealed class SliceWork
    {
        public List<HoldingBoundaries.Event> Events { get; } = [];
        public Dictionary<DateTime, decimal> Values { get; } = [];

        /// <summary>Shares the slice held at each valued instant.</summary>
        public Dictionary<DateTime, decimal> Quantity { get; } = [];

        /// <summary>The instants the slice's shares changed at, a move between two selected
        /// accounts included.</summary>
        public HashSet<DateTime> ShareInstants { get; } = [];
    }

    /// <summary>
    /// A slice's values where an absent instant is zero: a slice holds nothing wherever the
    /// valuation found no position. A rate that was missing is never read as zero: the line is
    /// not built at all then (<see cref="SecurityWork.MissingWithin"/>).
    /// </summary>
    private sealed class ZeroWhereAbsent(Dictionary<DateTime, decimal> values) : IReadOnlyDictionary<DateTime, decimal>
    {
        public decimal this[DateTime key] => values.GetValueOrDefault(key);
        public IEnumerable<DateTime> Keys => values.Keys;
        public IEnumerable<decimal> Values => values.Values;
        public int Count => values.Count;
        public bool ContainsKey(DateTime key) => true;

        public bool TryGetValue(DateTime key, out decimal value)
        {
            value = values.GetValueOrDefault(key);
            return true;
        }

        public IEnumerator<KeyValuePair<DateTime, decimal>> GetEnumerator() => values.GetEnumerator();
        IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
    }

    /// <summary>One measured line (a holding, or the combined one): the chain's evaluation, its
    /// totals and its two ends; or, when a missing rate stopped it, the pairs.</summary>
    private sealed class Measured(
        SecurityWork work, DateTime start, DateTime end, HoldingBoundaries.Evaluation? evaluation,
        IReadOnlyList<RateUnavailable> why, HoldingBoundaries.Totals totals, decimal? startValue, decimal? endValue)
    {
        public SecurityWork Work { get; } = work;
        public DateTime Start { get; } = start;
        public DateTime End { get; } = end;
        public HoldingBoundaries.Evaluation? Evaluation { get; } = evaluation;
        public IReadOnlyList<RateUnavailable> Why { get; } = why;
        public bool Failed => Evaluation is null;
        public ReturnsCalculator.TwrChain Chain => Evaluation?.Chain ?? EmptyChain;

        /// <summary>The value at the window's end; null when a rate was missing.</summary>
        public decimal? EndValue => endValue;

        private decimal? Gain =>
            startValue is { } s && endValue is { } e ? HoldingBoundaries.GainInMoney(s, e, totals) : null;

        /// <summary>How this line's figure compares with the benchmark's over the same covered
        /// days: the difference, or the reason there is none.</summary>
        private (double? Versus, string? Reason) Against(bool asked, IReadOnlyList<ReturnsSeriesPoint> drawn)
        {
            if (!asked || Evaluation is not { Cumulative: { } cumulative }) return (null, null);
            if (drawn.Count == 0) return (null, ReturnsSeriesReasons.NoInvestedBase);
            return AsFraction(drawn[0].Benchmark) is { } benchmark
                ? (HoldingBoundaries.DifferenceToBenchmark(cumulative, benchmark), null)
                : (null, drawn[0].BenchmarkUnavailableReason);
        }

        /// <summary>The first day the line is measured from: a stretch measured from the instant
        /// before the window opens is reported from the window's own start.</summary>
        private static DateTime? Clamp(DateTime? covered, DateTime from) =>
            covered is { } c && c < from ? from : covered;

        public HoldingPerformanceRow ToRow(
            string? ticker, string name, bool benchmarkAsked, IReadOnlyList<ReturnsSeriesPoint> drawn, DateTime from)
        {
            var shares = Work.QuantityAt(End);
            var held = shares != 0m;
            var (versus, versusReason) = Against(benchmarkAsked, drawn);
            return new HoldingPerformanceRow(
                Work.Id, ticker, name,
                held ? shares : null,
                held ? EndValue : null,
                startValue, Failed ? null : totals.NetBought, Failed ? null : totals.NetIncome, Gain,
                Evaluation?.Cumulative, Evaluation?.Annualized,
                Failed ? ReturnsSeriesReasons.RateUnavailable : ReasonOf(Evaluation!.Reason),
                versus, versusReason,
                Clamp(Evaluation?.CoveredFrom, from), Evaluation?.CoveredTo,
                Evaluation is { CoveredFrom: not null } ? (int)Math.Round(Evaluation.CoveredDays) : null,
                held ? null : Work.SoldOn(Start), Work.AddedOn(Start),
                Work.PricedAtCostAt.Contains(Start) || Work.PricedAtCostAt.Contains(End),
                Why);
        }

        public HoldingsPerformanceCombined ToCombined(
            bool benchmarkAsked, IReadOnlyList<ReturnsSeriesPoint> drawn, DateTime from)
        {
            var (versus, versusReason) = Against(benchmarkAsked, drawn);
            return new HoldingsPerformanceCombined(
                startValue, EndValue, Failed ? null : totals.NetBought, Failed ? null : totals.NetIncome, Gain,
                Evaluation?.Cumulative, Evaluation?.Annualized,
                Failed ? ReturnsSeriesReasons.RateUnavailable : ReasonOf(Evaluation!.Reason),
                versus, versusReason,
                Clamp(Evaluation?.CoveredFrom, from), Evaluation?.CoveredTo,
                Evaluation is { CoveredFrom: not null } ? (int)Math.Round(Evaluation.CoveredDays) : null,
                Why);
        }
    }
}
