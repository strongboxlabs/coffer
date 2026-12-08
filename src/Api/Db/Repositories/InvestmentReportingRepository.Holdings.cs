using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Domain.Investment;

namespace Coffer.Api.Db.Repositories;

// Holdings as of an instant and the allocation over them: one part of
// InvestmentReportingRepository (the class and its shared helpers are in
// InvestmentReportingRepository.cs).
public sealed partial class InvestmentReportingRepository
{
    /// <summary>
    /// Holdings rolled up per security as of an instant — quantity, market value AND
    /// FIFO cost basis, all exact at that instant.
    /// </summary>
    /// <remarks>
    /// Valued through the same as-of feeder <c>returns</c> and <c>allocation</c> use,
    /// with basis from <c>holdings_cost_basis_as_of</c>, not the current
    /// <c>holdings</c> projection. That projection is kept in step with <c>txn_legs</c>
    /// by an EF <c>SaveChangesInterceptor</c> — so the two agree, but the projection
    /// only ever describes NOW, and no as-of report can be built on it.
    /// <para>
    /// Cost basis at a past instant needs a walk a read can borrow, which a walk keeping
    /// its state in the <c>lots</c> table is not. Since migration 202 the walk is
    /// pure and as-of-bounded, and <c>recompute_holdings_cost_basis</c> is a thin
    /// persist over the same function — one algorithm, so the stored basis and an
    /// as-of basis cannot drift.
    /// </para>
    /// </remarks>
    /// <param name="accountIds">The brokerages it covers, null (or empty) for every one. Each
    /// must be one of the ledger's brokerages (an investment account that is not a holdings
    /// sibling), or the request is refused: a silent empty scope reads as nothing invested.
    /// A list of one brokerage puts every figure in its currency (ADR-0114 D7).</param>
    /// <exception cref="ReportRequestException">An id that is not one of the ledger's
    /// brokerages.</exception>
    public async Task<HoldingsSnapshot> HoldingsSnapshotAsync(
        Guid ledgerId,
        IReadOnlyList<Guid>? accountIds = null,
        DateTime? asOfUtc = null,
        CancellationToken cancellationToken = default)
    {
        // No instant asked for means "now", which is the register's now: the last
        // instant it does not call Scheduled (ADR-0056, 2026-10-21 amendment). Not the
        // clock's instant, which would leave out a row dated later today that the
        // register and every current balance count.
        var asOf = asOfUtc ?? ScheduledBoundary.LastCountedInstant(null, _clock);
        if (asOf.Kind != DateTimeKind.Utc) asOf = DateTime.SpecifyKind(asOf, DateTimeKind.Utc);
        if (accountIds is { Count: 0 }) accountIds = null;

        // Optional brokerage filter → the chosen brokerages' holdings siblings (the
        // allocation's scope, BrokeragesAsync, which refuses any other id).
        Guid[]? siblingFilter = null;
        if (accountIds is not null)
        {
            var brokerages = await BrokeragesAsync(ledgerId, accountIds, cancellationToken).ConfigureAwait(false);
            siblingFilter = [.. brokerages.Where(b => b.HoldingsAccountId != null).Select(b => b.HoldingsAccountId!.Value)];
        }

        // The currency the figures are in (ADR-0114 D7): one brokerage's own snapshot is a
        // per-account figure, in its currency; any other combines brokerages, in the
        // reporting currency. A past instant converts at its day's rate; now (today, or
        // later) is a current value, at the latest rate.
        var currencies = await LedgerCurrencies.LoadAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);
        var target = accountIds is [var only] ? currencies.Of(only) : currencies.Reporting;
        var lookup = Rates;
        var needs = lookup.NewNeeds();
        var at = RateDay.Of(asOf, needs.ServerToday);

        // Split-adjusted quantity + market value per (holdings-sibling, security) as
        // of the instant, and FIFO basis for the same positions. Both are as-of
        // functions; neither reads the current projection. Brokerages that hold no
        // positions of their own hold nothing here.
        var valued = siblingFilter is { Length: 0 }
            ? []
            : await _db.HoldingsMarketValueAsOfSet(ledgerId, [asOf], siblingFilter)
                .Select(r => new { r.AccountId, r.SecurityId, r.Quantity, r.MarketValue, r.PricedFrom, r.PriceCurrency })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);

        if (valued.Count == 0)
            return new HoldingsSnapshot([], 0m, 0m, 0m, target, RateReasons.None, asOf, ComputedAt, EngineVersion);

        var basisRows = await _db.HoldingsCostBasisAsOf(ledgerId, asOf, siblingFilter)
            .Select(r => new { r.AccountId, r.SecurityId, r.CostBasis })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        // A position kept in another currency than the figures' has its cost basis
        // converted lot by lot, at each lot's acquisition date (ADR-0114 D7); every other
        // position keeps the basis it reports, and no lot is read for it.
        bool Foreign(Guid holdingsAccountId) => currencies.OfPositionsOn(holdingsAccountId) != target;
        var lots = await LotCosts.OpenAsync(
                _db, ledgerId, asOf, [.. basisRows.Select(b => b.AccountId).Where(Foreign).Distinct()],
                cancellationToken)
            .ConfigureAwait(false);

        // Every rate the figures read, in one load.
        foreach (var v in valued) DeclarePositionValue(needs, currencies, v.AccountId, v.PriceCurrency, target, at);
        foreach (var b in basisRows.Where(b => Foreign(b.AccountId)))
            LotCosts.Declare(needs, lots[(b.AccountId, b.SecurityId)], currencies.OfPositionsOn(b.AccountId), target);
        var rates = await lookup.LoadAsync(ledgerId, needs, cancellationToken).ConfigureAwait(false);

        var costBasis = basisRows
            .GroupBy(r => r.SecurityId)
            .ToDictionary(g => g.Key, g =>
            {
                var total = rates.NewTotal(target);
                foreach (var b in g)
                {
                    if (Foreign(b.AccountId))
                        LotCosts.AddTo(total, lots[(b.AccountId, b.SecurityId)], currencies.OfPositionsOn(b.AccountId));
                    else
                        total.Add(b.CostBasis, target, at);   // the identity
                }
                return total.Result;
            });

        var securityIds = valued.Select(v => v.SecurityId).Distinct().ToList();
        var securities = (await _db.Securities.AsNoTracking()
            .Where(s => s.LedgerId == ledgerId && securityIds.Contains(s.Id))
            .Select(s => new { s.Id, s.Ticker, s.Name, s.AssetClass })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false))
            .ToDictionary(s => s.Id);

        // Held-in breakdown, mapped from the holdings sibling up to the brokerage a
        // reader recognises (ADR-0019).
        var brokerageBySibling = (await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledgerId && a.HoldingsAccountId != null)
            .Select(a => new { Sibling = a.HoldingsAccountId!.Value, BrokerageId = a.Id, a.Name })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false))
            .ToDictionary(a => a.Sibling, a => (a.BrokerageId, a.Name));

        var heldInBySecurity = valued
            .GroupBy(v => v.SecurityId)
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlyList<HeldInSlice>)g
                    .GroupBy(v => v.AccountId)
                    .Select(byAccount => brokerageBySibling.TryGetValue(byAccount.Key, out var bk)
                        ? new HeldInSlice(bk.BrokerageId, bk.Name, byAccount.Sum(v => v.Quantity))
                        : new HeldInSlice(byAccount.Key, "(account)", byAccount.Sum(v => v.Quantity)))
                    .OrderByDescending(s => s.Quantity)
                    .ThenBy(s => s.AccountId)
                    .ToList());

        var rows = valued
            .GroupBy(v => v.SecurityId)
            .Select(g =>
            {
                var quantity = g.Sum(v => v.Quantity);
                // Each position in the figures' currency: from its price's into its
                // brokerage's, then into the target, both at the instant's rate.
                var valueTotal = rates.NewTotal(target);
                foreach (var v in g)
                    valueTotal.Add(PositionValueIn(rates, currencies, v.AccountId, v.MarketValue, v.PriceCurrency, target, at),
                        target, at);
                var marketValue = valueTotal.Result;
                securities.TryGetValue(g.Key, out var s);

                // The per-share price valuation ACTUALLY used, back-adjusted onto this
                // instant's split basis — not the newest security_prices row, which for
                // a past instant would be a price from the future. In the figures'
                // currency, as the market value it divides is.
                decimal? unitPrice = quantity != 0m && marketValue.Amount is { } mv ? decimal.Round(mv / quantity, 6) : null;

                var basis = costBasis.TryGetValue(g.Key, out var b) ? b : Converted.Of(0m);
                decimal? gain = marketValue.Amount is { } value && basis.Amount is { } cost ? value - cost : null;

                return new HoldingSnapshotRow(
                    g.Key,
                    s?.Ticker,
                    s?.Name ?? "(unknown security)",
                    s?.AssetClass,
                    quantity,
                    basis.Amount,
                    unitPrice,
                    marketValue.Amount,
                    gain,
                    gain is { } gn && basis.Amount is { } bs ? ReportingScale.PercentOrNull(gn, bs) : null,
                    heldInBySecurity.TryGetValue(g.Key, out var hi) ? hi : Array.Empty<HeldInSlice>(),
                    Converted.Reasons(marketValue, basis),
                    WeakestPriceSource(g.Select(v => v.PricedFrom)));
            })
            // A row whose value needs a missing rate sorts after every valued one.
            .OrderByDescending(r => r.MarketValue)
            .ThenBy(r => r.SecurityId)
            .ToList();

        // The totals are the rows' sums, so the rows always add up to them; one row that
        // needs a missing rate makes each total it feeds null (ADR-0114 D9).
        return new HoldingsSnapshot(
            rows,
            SumOrNull(rows.Select(r => r.MarketValue)),
            SumOrNull(rows.Select(r => r.CostBasis)),
            SumOrNull(rows.Select(r => r.UnrealizedGain)),
            target,
            RateReasons.Of([.. rows.Select(r => r.RateUnavailable)]),
            asOf,
            ComputedAt,
            EngineVersion);
    }


    /// <summary>
    /// Portfolio allocation (ADR-0063/0067) bucketed by a chosen dimension —
    /// asset class, region, vehicle, security or account — as of an instant.
    /// For asset_class/region, a <c>multi_asset</c> security with
    /// <c>security_components</c> sleeves is decomposed across them by weight
    /// rather than counting 100% in one bucket; one WITHOUT sleeves cannot be
    /// decomposed and is reported in
    /// <see cref="AllocationResult.UndecomposedMultiAssets"/> as well as bucketed
    /// wholesale, because that case makes the whole chart quietly wrong.
    /// Unclassified values bucket as "Unclassified".
    /// </summary>
    /// <remarks>
    /// Valued through the SAME as-of feeder <c>returns</c> uses, not the current
    /// Holdings table. Two consequences, both deliberate: an allocation can be
    /// asked for a past instant, and its total reconciles with a returns total
    /// valued at the same instant to the cent — securities here plus
    /// <see cref="AllocationResult.ExcludedBrokerageCash"/> equals that report's
    /// end value. A returns window with an explicit end is valued at the instant
    /// before that end, so that is the instant an allocation matches it at. Two
    /// valuation paths that agree about "now" but drift on history are how a
    /// discrepancy far too large to be rounding sat unexplained across two
    /// published reports. So at a past instant a brokerage holds no cash before its
    /// opening balance arrives (<see cref="OpeningBalanceArrival"/>), as the returns
    /// engine values it; from the caller's now on every balance is held, as the
    /// net-worth history's point at today holds it.
    /// <para>That makes one exception to the reconciliation, from now until the balance
    /// arrives: a brokerage
    /// with a funded opening balance whose start date is after today, and no posting
    /// that brought it in earlier, holds that balance here but not in the returns end
    /// value. The returns engine applies the arrival rule at every instant, now
    /// included, because the balance is a contribution dated at its arrival, and a
    /// balance held without that contribution would read as gain.</para>
    /// </remarks>
    public Task<AllocationResult> AllocationAsync(
        Guid ledgerId,
        AllocationDimension dimension = AllocationDimension.AssetClass,
        DateTime? asOfUtc = null,
        CancellationToken cancellationToken = default) =>
        AllocationAsync(ledgerId, dimension, asOfUtc, today: null, cancellationToken);

    /// <inheritdoc cref="AllocationAsync(Guid, AllocationDimension, DateTime?, CancellationToken)"/>
    /// <param name="today">The caller's local date, which places "now" when no instant
    /// is asked for, as it does for returns, so the two value the same instant. An
    /// instant asked for at or after that now is valued as now is: every brokerage's
    /// cash is held, whatever its opening balance's start date.</param>
    public Task<AllocationResult> AllocationAsync(
        Guid ledgerId,
        AllocationDimension dimension,
        DateTime? asOfUtc,
        DateOnly? today,
        CancellationToken cancellationToken = default) =>
        AllocationAsync(ledgerId, dimension, asOfUtc, today, accountIds: null, cancellationToken);

    /// <inheritdoc cref="AllocationAsync(Guid, AllocationDimension, DateTime?, DateOnly?, CancellationToken)"/>
    /// <param name="accountIds">The brokerages it covers, null for every one. Each must be
    /// one of the ledger's brokerages (an investment account that is not a holdings
    /// sibling), or the request is refused: a silent empty scope reads as nothing
    /// invested. A list of one brokerage puts every figure in its currency (ADR-0114 D7).</param>
    /// <exception cref="ReportRequestException">An id that is not one of the ledger's
    /// brokerages.</exception>
    public async Task<AllocationResult> AllocationAsync(
        Guid ledgerId,
        AllocationDimension dimension,
        DateTime? asOfUtc,
        DateOnly? today,
        IReadOnlyList<Guid>? accountIds,
        CancellationToken cancellationToken = default) =>
        (await AllocateAsync(ledgerId, dimension, asOfUtc, today, accountIds, cancellationToken)
            .ConfigureAwait(false)).Result;

    /// <summary>
    /// The Asset allocation report (ADR-0118): the allocation of the chosen brokerages at
    /// the end of the report's As of day, by its grouping.
    /// </summary>
    /// <remarks>The day's end as the register counts it
    /// (<see cref="ScheduledBoundary.LastCountedInstant(DateOnly)"/>); today's is now.</remarks>
    /// <exception cref="ReportRequestException">As of after today; an account that is not
    /// one of the ledger's brokerages.</exception>
    public async Task<AllocationResult> AllocationReportAsync(
        AllocationSpec spec, DateOnly? today, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(spec);
        var (_, instant) = AsOfInstant(spec.AsOf, today);
        return (await AllocateAsync(spec.LedgerId, DimensionOf(spec.Grouping), instant, today, spec.AccountIds,
                cancellationToken)
            .ConfigureAwait(false)).Result;
    }

    /// <summary>
    /// The holdings one allocation row is made of (ADR-0118): each security's part of the
    /// row — the whole position, or a look-through sleeve's share of it — and, under the
    /// account grouping, each position of that brokerage.
    /// </summary>
    /// <remarks>
    /// The report's own read, filtered: the row sums the same per-position contributions in
    /// the same order, so <see cref="AllocationHoldingsResult.Total"/> EQUALS the row's
    /// market value (ADR-0117 D2).
    /// </remarks>
    /// <param name="bucket">The row's label, under the asset class, region and vehicle
    /// groupings ("Unclassified" included).</param>
    /// <param name="bucketId">The row's security (security grouping) or brokerage (account
    /// grouping).</param>
    /// <exception cref="ReportRequestException">The report's refusals, or a row it does not
    /// have.</exception>
    public async Task<AllocationHoldingsResult> AllocationHoldingsAsync(
        AllocationSpec spec, string? bucket, Guid? bucketId, DateOnly? today,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(spec);
        var (day, instant) = AsOfInstant(spec.AsOf, today);
        var allocation = await AllocateAsync(
                spec.LedgerId, DimensionOf(spec.Grouping), instant, today, spec.AccountIds, cancellationToken)
            .ConfigureAwait(false);

        var parts = allocation.Parts
            .Where(p => bucketId is { } id ? p.BucketId == id : p.BucketId is null && p.Bucket == bucket)
            .ToList();
        if (parts.Count == 0)
            throw new ReportRequestException(
                bucketId is null ? "bucket names no figure of this report." : "bucketId names no figure of this report.");

        // The row's figure: its contributions, in the order the report summed them.
        var total = new AllocationSum();
        foreach (var p in parts) total.Add(p.Own, p.Share);

        var holdings = parts
            .GroupBy(p => (p.SecurityId, p.AccountId))
            .Select(g =>
            {
                var value = new AllocationSum();
                foreach (var p in g) value.Add(p.Own, p.Share);
                allocation.Securities.TryGetValue(g.Key.SecurityId, out var s);
                string? accountName = g.Key.AccountId is { } a && allocation.BrokerageNames.TryGetValue(a, out var n) ? n : null;
                return new AllocationHolding(
                    g.Key.SecurityId,
                    s.Ticker,
                    s.Name ?? "(unknown security)",
                    g.Key.AccountId,
                    accountName,
                    value.Amount,
                    g.Sum(p => p.Share),
                    PercentOneDecimal(value.Amount, total.Amount),
                    parts[0].Currency,
                    NullWhenNone(value.Unavailable));
            })
            .OrderByDescending(h => h.Value)
            .ThenBy(h => h.SecurityId)
            .ThenBy(h => h.AccountId)
            .ToList();

        return new AllocationHoldingsResult(
            bucketId is null ? bucket : null,
            bucketId,
            day,
            holdings,
            total.Amount,
            parts[0].Currency,
            NullWhenNone(total.Unavailable));
    }

    /// <summary>The report's grouping as the allocation engine's dimension.</summary>
    private static AllocationDimension DimensionOf(ReportGrouping grouping) => grouping switch
    {
        ReportGrouping.Region => AllocationDimension.Region,
        ReportGrouping.Vehicle => AllocationDimension.VehicleType,
        ReportGrouping.Security => AllocationDimension.Security,
        ReportGrouping.Account => AllocationDimension.Account,
        _ => AllocationDimension.AssetClass,
    };

    /// <summary>
    /// The day an as-of report values, and the instant: the end of that day as the
    /// register counts it, the instant net-worth history values a period end at. Today's is
    /// now (ADR-0118).
    /// </summary>
    /// <exception cref="ReportRequestException">A fixed day after today.</exception>
    private (DateOnly Day, DateTime Instant) AsOfInstant(ReportAsOf asOf, DateOnly? today)
    {
        var day = asOf.Resolve(ScheduledBoundary.Today(today, _clock));
        return (day, ScheduledBoundary.LastCountedInstant(day));
    }

    /// <summary>
    /// The allocation and the contributions it is the sum of: one per (position, row), the
    /// position's value in the row's currency and in the reporting one, and the share of it
    /// the row holds. A row's figures are its contributions summed in this list's order; the
    /// holdings drill sums the same ones in the same order.
    /// </summary>
    private async Task<Allocation> AllocateAsync(
        Guid ledgerId,
        AllocationDimension dimension,
        DateTime? asOfUtc,
        DateOnly? today,
        IReadOnlyList<Guid>? accountIds,
        CancellationToken cancellationToken)
    {
        // "Now" is the register's now, as for HoldingsSnapshotAsync.
        var now = ScheduledBoundary.LastCountedInstant(today, _clock);
        var asOf = asOfUtc ?? now;
        if (asOf.Kind != DateTimeKind.Utc) asOf = DateTime.SpecifyKind(asOf, DateTimeKind.Utc);

        // Scope: the chosen brokerages (every one when none is named) and their holdings
        // siblings.
        var brokerages = await BrokeragesAsync(ledgerId, accountIds, cancellationToken).ConfigureAwait(false);
        var siblingToBrokerage = brokerages
            .Where(b => b.HoldingsAccountId != null)
            .ToDictionary(b => b.HoldingsAccountId!.Value, b => b.Id);
        var brokerageNames = brokerages.ToDictionary(b => b.Id, b => b.Name);

        // Cash that cannot be bucketed. A money-market FUND is a holding and lands
        // in the buckets below; a cash BALANCE has no asset class at all. Stating
        // it is the whole point — silently dropping it is what made an allocation
        // total disagree with a returns total for no visible reason.
        // Each brokerage's cash is in its own currency, summed per brokerage here and
        // converted below.
        var cashRows = await BrokerageCashAsync(ledgerId, brokerages, asOf, now, cancellationToken)
            .ConfigureAwait(false);

        var siblingIds = siblingToBrokerage.Keys.ToList();
        var positionRows = siblingIds.Count == 0
            ? []
            : await _db.HoldingsMarketValueAsOfSet(ledgerId, [asOf], siblingIds.ToArray())
                .Select(r => new { r.AccountId, r.SecurityId, r.MarketValue, r.PriceCurrency })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);

        // Every figure combines brokerages, so it is in the reporting currency (ADR-0114
        // D7): each position from its price's currency into its brokerage's, then into the
        // reporting currency; each brokerage's cash into it; at the instant's day's rate, the
        // latest for now. Only an account-dimension bucket is one brokerage's figure, and it
        // stays in that brokerage's currency. A list of one brokerage is one account's figure
        // throughout, in its currency. Every rate is read in one load.
        var currencies = await LedgerCurrencies.LoadAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);
        var target = accountIds is [var only] ? currencies.Of(only) : currencies.Reporting;
        var lookup = Rates;
        var needs = lookup.NewNeeds();
        var at = RateDay.Of(asOf, needs.ServerToday);
        foreach (var c in cashRows) at.Declare(needs, currencies.Of(c.AccountId), target);
        foreach (var p in positionRows) DeclarePositionValue(needs, currencies, p.AccountId, p.PriceCurrency, target, at);
        var rates = await lookup.LoadAsync(ledgerId, needs, cancellationToken).ConfigureAwait(false);

        var cashTotal = rates.NewTotal(target);
        foreach (var c in cashRows) cashTotal.Add(c.Balance, currencies.Of(c.AccountId), at);
        var excludedCash = cashTotal.Result;

        var positions = positionRows
            .Select(p =>
            {
                var brokerageCurrency = currencies.OfPositionsOn(p.AccountId);
                return new AllocationPosition(
                    p.AccountId,
                    p.SecurityId,
                    PositionValueIn(rates, currencies, p.AccountId, p.MarketValue, p.PriceCurrency, target, at),
                    brokerageCurrency,
                    rates.NewTotal(brokerageCurrency).Add(p.MarketValue, p.PriceCurrency ?? brokerageCurrency, at).Result);
            })
            .ToList();

        if (positions.Count == 0)
            return new Allocation(
                new AllocationResult(
                    [], 0m, asOf, excludedCash.Amount, [], target, excludedCash.Unavailable, ComputedAt, EngineVersion),
                [], new Dictionary<Guid, (string?, string?)>(), brokerageNames);

        var total = AllocationSum.Of(positions.Select(p => p.Value));
        var secIds = positions.Select(p => p.SecurityId).Distinct().ToList();
        var secs = (await _db.Securities.AsNoTracking()
            .Where(s => s.LedgerId == ledgerId && secIds.Contains(s.Id))
            .Select(s => new { s.Id, s.Ticker, s.Name, s.AssetClass, s.Region, s.VehicleType })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false))
            .ToDictionary(s => s.Id);

        // Look-through applies only to the asset_class / region dimensions, and
        // only to multi_asset securities (the single look-through signal).
        var lookThrough = dimension is AllocationDimension.AssetClass or AllocationDimension.Region;
        var componentsBySecurity = new Dictionary<Guid, List<(string Cls, string? Region, decimal Weight)>>();
        var multiAssetIds = secs.Values
            .Where(s => s.AssetClass == "multi_asset")
            .Select(s => s.Id)
            .ToHashSet();
        if (multiAssetIds.Count > 0)
        {
            componentsBySecurity = (await _db.SecurityComponents.AsNoTracking()
                .Where(c => multiAssetIds.Contains(c.SecurityId))
                .Select(c => new { c.SecurityId, c.ComponentAssetClass, c.ComponentRegion, c.Weight })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false))
                .GroupBy(c => c.SecurityId)
                .ToDictionary(
                    g => g.Key,
                    g => g.Select(c => (c.ComponentAssetClass, c.ComponentRegion, c.Weight)).ToList());
        }

        // Decomposable only with sleeves carrying positive total weight. Anything
        // else is opaque, and reported as such REGARDLESS of dimension: the
        // security dimension does not look through, but the security is just as
        // undecomposed, and a caller switching dimensions should not see the
        // warning appear and vanish.
        bool Decomposable(Guid securityId) =>
            componentsBySecurity.TryGetValue(securityId, out var c)
            && c.Count > 0
            && c.Sum(x => x.Weight) > 0m;

        // Each contribution keeps its figure in the row's own currency (the reporting one,
        // or an account row's brokerage's) and in the reporting currency, which its percent
        // and its order read. A row is keyed by its label and, where it is one security or
        // one brokerage, by that id: two securities that share a label (a ticker-less
        // security whose name is another's ticker) are two rows, not one.
        var parts = new List<AllocationPart>();
        foreach (var g in positions.GroupBy(p => p.SecurityId))
        {
            var securityId = g.Key;
            var marketValue = AllocationSum.Of(g.Select(p => p.Value)).Result;
            secs.TryGetValue(securityId, out var s);

            if (lookThrough && s is { AssetClass: "multi_asset" } && Decomposable(securityId))
            {
                var comps = componentsBySecurity[securityId];
                var weightSum = comps.Sum(c => c.Weight);
                foreach (var c in comps)
                {
                    parts.Add(new AllocationPart(
                        dimension == AllocationDimension.AssetClass ? c.Cls : (c.Region ?? "Unclassified"), null,
                        target, securityId, null, marketValue, marketValue, c.Weight / weightSum));
                }
                continue;
            }

            // Account dimension credits each position to the BROKERAGE holding it,
            // not to the shadow sibling it posts to (ADR-0019), in that brokerage's
            // own currency: a per-account figure stays native (ADR-0114 D7).
            if (dimension == AllocationDimension.Account)
            {
                foreach (var p in g)
                {
                    var owner = siblingToBrokerage[p.AccountId];
                    parts.Add(new AllocationPart(
                        brokerageNames[owner], owner, p.BrokerageCurrency, securityId, owner,
                        p.BrokerageValue, p.Value, 1m));
                }
                continue;
            }

            var bucketKey = dimension switch
            {
                AllocationDimension.Region => s?.Region ?? "Unclassified",
                AllocationDimension.VehicleType => s?.VehicleType ?? "Unclassified",
                AllocationDimension.Security => s?.Ticker ?? s?.Name ?? "Unclassified",
                _ => s?.AssetClass ?? "Unclassified",
            };
            parts.Add(new AllocationPart(
                bucketKey, dimension == AllocationDimension.Security ? securityId : null,
                target, securityId, null, marketValue, marketValue, 1m));
        }

        var buckets = new Dictionary<(string Key, Guid? Id, string Currency), (AllocationSum Own, AllocationSum Reporting)>();
        foreach (var p in parts)
        {
            if (!buckets.TryGetValue((p.Bucket, p.BucketId, p.Currency), out var b))
                buckets[(p.Bucket, p.BucketId, p.Currency)] = b = (new AllocationSum(), new AllocationSum());
            b.Own.Add(p.Own, p.Share);
            b.Reporting.Add(p.Reporting, p.Share);
        }

        decimal? PercentOfTotal(decimal? value) =>
            value is { } v && total.Amount is { } t ? ReportingScale.Percent(v, t) : null;

        var undecomposed = positions
            .GroupBy(p => p.SecurityId)
            .Where(g => multiAssetIds.Contains(g.Key) && !Decomposable(g.Key))
            .Select(g =>
            {
                var mv = AllocationSum.Of(g.Select(p => p.Value)).Amount;
                secs.TryGetValue(g.Key, out var s);
                return new UndecomposedMultiAsset(
                    g.Key,
                    s?.Ticker,
                    s?.Name ?? "Unknown",
                    mv,
                    PercentOfTotal(mv));
            })
            .OrderByDescending(u => u.MarketValue)
            .ThenBy(u => u.SecurityId)
            .ToList();

        // Ordered by the reporting-currency figure, so account buckets in different
        // currencies sort by what they are worth together; one that needs a missing rate
        // sorts last.
        var rows = buckets
            .Select(kv => (Reporting: kv.Value.Reporting.Amount, Row: new AllocationRow(
                kv.Key.Key, kv.Value.Own.Amount, PercentOfTotal(kv.Value.Reporting.Amount), kv.Key.Currency,
                RateReasons.Of(kv.Value.Own.Unavailable, kv.Value.Reporting.Unavailable), kv.Key.Id)))
            .OrderByDescending(b => b.Reporting)
            .ThenBy(b => b.Row.Bucket, StringComparer.Ordinal)
            .ThenBy(b => b.Row.CurrencyCode, StringComparer.Ordinal)
            .ThenBy(b => b.Row.BucketId)
            .Select(b => b.Row)
            .ToList();

        return new Allocation(
            new AllocationResult(
                rows, total.Amount, asOf, excludedCash.Amount, undecomposed, target,
                RateReasons.Of(total.Unavailable, excludedCash.Unavailable),
                ComputedAt, EngineVersion),
            parts,
            secs.ToDictionary(kv => kv.Key, kv => (kv.Value.Ticker, (string?)kv.Value.Name)),
            brokerageNames);
    }

    /// <summary>
    /// The ledger's brokerages — investment accounts that are no account's holdings sibling
    /// — or those of them <paramref name="accountIds"/> names. The identification rule
    /// ReturnsAsync uses: a sibling is any account that is some other account's
    /// holdings_account_id, NOT "has no sibling of its own", which would drop a brokerage
    /// that never held a position.
    /// </summary>
    /// <exception cref="ReportRequestException">An id that is not one of the ledger's
    /// brokerages: a silent empty scope would read as nothing invested.</exception>
    private async Task<List<BrokerageScope>> BrokeragesAsync(
        Guid ledgerId, IReadOnlyList<Guid>? accountIds, CancellationToken cancellationToken)
    {
        var investmentAccounts = await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledgerId && a.AccountType == "investment")
            .Select(a => new BrokerageScope(a.Id, a.Name, a.HoldingsAccountId, a.OpeningBalance, a.OpenedOn))
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var siblingsInLedger = investmentAccounts
            .Where(a => a.HoldingsAccountId != null)
            .Select(a => a.HoldingsAccountId!.Value)
            .ToHashSet();
        var brokerages = investmentAccounts.Where(a => !siblingsInLedger.Contains(a.Id)).ToList();
        if (accountIds is null) return brokerages;

        var known = brokerages.Select(b => b.Id).ToHashSet();
        if (accountIds.Any(id => !known.Contains(id)))
            throw new ReportRequestException("accountIds must name the ledger's investment accounts.");
        var chosen = accountIds.ToHashSet();
        return [.. brokerages.Where(b => chosen.Contains(b.Id))];
    }

    /// <summary>
    /// Each brokerage's cash balance at <paramref name="asOf"/>, in its own currency, by the
    /// arrival rule.
    /// </summary>
    /// <remarks>
    /// The cash read carries a brokerage's opening balance at every instant before its
    /// first posting, before its start date too. At a past instant before the balance
    /// arrives (OpeningBalanceArrival) the brokerage holds nothing, and the returns
    /// engine values it at nothing there, so its cash is left out altogether: it adds
    /// nothing and needs no rate, and the total stays that engine's portfolio value at
    /// the same instant. From the caller's now on every balance is held, a start date
    /// after today included, as the net-worth history's point at today and the
    /// overview's current figure hold it: nothing has arrived later than today yet. The
    /// one instant asked bounds the read: only a brokerage started after it can hold
    /// nothing then, so only its postings are read. Compared at timestamptz's scale, the
    /// scale the cash read takes the instant at.
    /// </remarks>
    private async Task<List<(Guid AccountId, decimal Balance)>> BrokerageCashAsync(
        Guid ledgerId, IReadOnlyList<BrokerageScope> brokerages, DateTime asOf, DateTime now,
        CancellationToken cancellationToken)
    {
        var cashIds = brokerages.Select(b => b.Id).ToList();
        var valuedAt = ToTimestampScale(asOf);
        if (valuedAt < now && cashIds.Count > 0)
        {
            var arrivals = await OpeningBalanceArrival.ArrivalsAsync(
                    _db, ledgerId,
                    brokerages.Select(b => new OpeningBalanceAccount(b.Id, b.HoldingsAccountId, b.OpeningBalance, b.OpenedOn)),
                    earliestAsked: valuedAt, cancellationToken)
                .ConfigureAwait(false);
            cashIds = [.. cashIds.Where(id => OpeningBalanceArrival.HasArrived(arrivals, id, valuedAt))];
        }
        if (cashIds.Count == 0) return [];

        return [.. (await _db.AccountBalanceAsOfInstants(ledgerId, [asOf], cashIds.ToArray())
                .Select(b => new { b.AccountId, b.Balance })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false))
            .Select(b => (b.AccountId, b.Balance))];
    }

    /// <summary>The weakest source among a row's positions' prices, in the report's words:
    /// a feed close is <c>close</c>, a trade's price <c>trade</c>, no price (valued at cost
    /// basis) <c>cost</c>; cost is weaker than trade, trade than close. Null for none.</summary>
    internal static string? WeakestPriceSource(IEnumerable<string> pricedFrom)
    {
        string? weakest = null;
        foreach (var source in pricedFrom)
        {
            var word = source switch { "feed" => "close", "trade" => "trade", _ => "cost" };
            if (weakest is null || Rank(word) < Rank(weakest)) weakest = word;
        }
        return weakest;

        static int Rank(string word) => word switch { "cost" => 0, "trade" => 1, _ => 2 };
    }

    /// <summary><paramref name="part"/> of <paramref name="whole"/> × 100 at one decimal,
    /// half away from zero; null when either is null or the whole is zero.</summary>
    private static decimal? PercentOneDecimal(decimal? part, decimal? whole) =>
        part is { } p && whole is { } w && w != 0m
            ? Math.Round(p / w * 100m, 1, MidpointRounding.AwayFromZero)
            : null;

    /// <summary>A figure's missing rates for a DTO that leaves the field out when there is
    /// none.</summary>
    private static IReadOnlyList<RateUnavailable>? NullWhenNone(IReadOnlyList<RateUnavailable> reasons) =>
        reasons.Count == 0 ? null : [.. reasons];

    /// <summary>A brokerage in a holdings report's scope.</summary>
    private sealed record BrokerageScope(
        Guid Id, string Name, Guid? HoldingsAccountId, decimal OpeningBalance, DateOnly? OpenedOn);

    /// <summary>An allocation, the contributions its rows sum, and the names its drill
    /// shows.</summary>
    private sealed record Allocation(
        AllocationResult Result,
        IReadOnlyList<AllocationPart> Parts,
        IReadOnlyDictionary<Guid, (string? Ticker, string? Name)> Securities,
        IReadOnlyDictionary<Guid, string> BrokerageNames);

    /// <summary>One position's contribution to one allocation row: the row (label, and its
    /// security or brokerage id when it is one), the row's currency, the position (its
    /// security, and its brokerage under the account grouping), its value in the row's
    /// currency and in the reporting one, and the share of it in the row.</summary>
    private sealed record AllocationPart(
        string Bucket, Guid? BucketId, string Currency, Guid SecurityId, Guid? AccountId,
        Converted Own, Converted Reporting, decimal Share);

    /// <summary>One valued position of an allocation: its value in the reporting currency,
    /// and in its brokerage's, which an account bucket shows.</summary>
    private sealed record AllocationPosition(
        Guid AccountId, Guid SecurityId, Converted Value, string BrokerageCurrency, Converted BrokerageValue);

    /// <summary>
    /// A sum of figures already in one currency, each possibly null with its missing rates,
    /// at full precision and not rounded again: an allocation's slices are shares of a
    /// figure, and a sum of identity conversions reads exactly as it did. One null figure
    /// makes the sum null (ADR-0114 D9).
    /// </summary>
    private sealed class AllocationSum
    {
        private readonly List<RateUnavailable> _unavailable = [];
        private decimal _sum;

        public static AllocationSum Of(IEnumerable<Converted> figures)
        {
            var sum = new AllocationSum();
            foreach (var f in figures) sum.Add(f);
            return sum;
        }

        public void Add(Converted figure, decimal share = 1m)
        {
            if (figure.Amount is { } a) _sum += a * share;
            foreach (var why in figure.Unavailable)
                if (!_unavailable.Contains(why)) _unavailable.Add(why);
        }

        public decimal? Amount => _unavailable.Count > 0 ? null : _sum;

        public IReadOnlyList<RateUnavailable> Unavailable => _unavailable;

        public Converted Result => new(Amount, [.. _unavailable]);
    }
}
