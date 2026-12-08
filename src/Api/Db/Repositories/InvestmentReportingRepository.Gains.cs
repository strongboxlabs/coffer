using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Domain.Investment;

namespace Coffer.Api.Db.Repositories;

// Realized gains and the Capital gains report: one part of InvestmentReportingRepository
// (the class and its shared helpers are in InvestmentReportingRepository.cs).
public sealed partial class InvestmentReportingRepository
{
    /// <summary>
    /// Realized gains (ADR-0064 FIFO) over the window, per security, from the
    /// recompute-owned <c>realized_gains</c> table, for the MCP <c>realized_gains</c> tool:
    /// the brokerages <paramref name="accountIds"/> names (all when null), one security or
    /// all, the sales under the tax treatments named (all when null).
    /// </summary>
    /// <param name="toUtc">The exclusive end; never after the register's Scheduled boundary on
    /// <paramref name="today"/> (null: the server's UTC date), so a sale dated later, which
    /// has not happened, is never counted (defect 2, ADR-0118).</param>
    /// <param name="includeSales">Also list each sale, with the lots it consumed and its
    /// tax treatment (<see cref="RealizedGainsResult.Sales"/>), newest first.</param>
    /// <exception cref="ReportRequestException">An id in <paramref name="accountIds"/> that is
    /// not one of the ledger's brokerages.</exception>
    public async Task<RealizedGainsResult> RealizedGainsAsync(
        Guid ledgerId,
        DateTime? fromUtc,
        DateTime? toUtc,
        IReadOnlyList<Guid>? accountIds,
        Guid? securityId,
        IReadOnlyList<ReportTaxTreatment>? taxTreatments = null,
        bool includeSales = false,
        DateOnly? today = null,
        CancellationToken cancellationToken = default)
    {
        var end = ScheduledBoundary.ScheduledFrom(ScheduledBoundary.Today(today, _clock));
        var to = toUtc is { } given && given < end ? given : end;

        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        var read = await ReadSalesAsync(
                ledgerId, fromUtc, to, accountIds, securityId is { } s ? [s] : null, taxTreatments,
                lotsOfEverySale: includeSales, cancellationToken)
            .ConfigureAwait(false);

        // Per security, each in the figures' currency; the totals are the rows' sums (ADR-0114
        // D9: one null row nulls each it feeds).
        var rows = read.Sales
            .GroupBy(sale => sale.SecurityId)
            .Select(g =>
            {
                var f = read.Figures(g, read.Target);
                var first = g.First();
                return new RealizedGainSummaryRow(
                    g.Key, first.Ticker, first.SecurityName,
                    f.Proceeds, f.Cost, f.Gain, f.ShortTerm, f.LongTerm, f.RateUnavailable,
                    [.. g.Select(sale => sale.Treatment).Distinct().Order().Select(t => t.ToString())]);
            })
            // A row that needs a missing rate sorts after every valued one.
            .OrderByDescending(r => r.RealizedGain)
            .ThenBy(r => r.SecurityId)
            .ToList();

        return new RealizedGainsResult(
            rows,
            SumOrNull(rows.Select(r => r.Proceeds)),
            SumOrNull(rows.Select(r => r.CostBasisSold)),
            SumOrNull(rows.Select(r => r.RealizedGain)),
            SumOrNull(rows.Select(r => r.RealizedGainShortTerm)),
            SumOrNull(rows.Select(r => r.RealizedGainLongTerm)),
            read.Target,
            RateReasons.Of([.. rows.Select(r => r.RateUnavailable)]),
            ComputedAt,
            EngineVersion,
            // Each security's sales add up to its row, so every sale adds up to the totals.
            includeSales
                ? [.. read.Sales
                    .GroupBy(sale => sale.SecurityId)
                    .SelectMany(g => read.SaleRows(g, read.Target, read.Figures(g, read.Target).Figures))
                    .OrderByDescending(r => r.Facts.SoldAt)
                    .ThenBy(r => r.Facts.SellLegId)
                    .Select(r => r.Row)]
                : null);
    }

    /// <summary>
    /// The Capital gains report (ADR-0118): every sale in the window, under its brokerage's
    /// tax treatment, grouped by security, brokerage or tax treatment, and per period when
    /// bucketed.
    /// </summary>
    /// <param name="today">The caller's local date (null: the server's UTC date). The window
    /// resolves against it, and ends at the register's Scheduled boundary whatever its end
    /// (defect 2): a sale dated after today has not happened.</param>
    /// <exception cref="ReportRequestException">The window does not resolve; an id in the
    /// accounts that is not one of the ledger's brokerages.</exception>
    public async Task<GainsResult> GainsReportAsync(GainsSpec spec, DateOnly? today, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(spec);
        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        var (_, report) = await ComposeGainsAsync(spec, today, lotsOfEverySale: false, cancellationToken)
            .ConfigureAwait(false);
        return report.Result;
    }

    /// <summary>
    /// One page of the sales behind one figure of the Capital gains report, newest first,
    /// each with the lots it consumed and their term (ADR-0118). The total IS the figure: the
    /// report is composed from the same sales in the same read, and the figure taken from it;
    /// it and the count are every sale's, whatever the page.
    /// </summary>
    /// <exception cref="ReportRequestException">As <see cref="GainsReportAsync"/>, and a
    /// drill that names no figure of the report.</exception>
    public async Task<GainSalesResult> GainSalesAsync(
        GainsSpec spec, GainsDrill drill, int offset, int limit, DateOnly? today, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(spec);
        ArgumentNullException.ThrowIfNull(drill);
        if (offset < 0) throw new ReportRequestException("offset must be 0 or more.");
        if (limit < 1) throw new ReportRequestException("limit must be 1 or more.");
        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        var (read, report) = await ComposeGainsAsync(spec, today, lotsOfEverySale: true, cancellationToken)
            .ConfigureAwait(false);
        var r = report.Result;

        // The figure the drill names, and the sales it is made of.
        var grouped = drill.GroupId is not null || drill.GroupKey is not null;
        if (drill.GroupKey is not null && spec.Grouping != ReportGrouping.TaxTreatment)
            throw new ReportRequestException("drillGroupKey names no figure of this report.");
        if (drill.GroupId is not null && spec.Grouping == ReportGrouping.TaxTreatment)
            throw new ReportRequestException("drillGroupId names no figure of this report.");
        if (drill.Period is not null && !r.PeriodTotals.Any(p => p.Period == drill.Period))
            throw new ReportRequestException("drillPeriod names no figure of this report.");
        var key = drill.GroupKey?.ToString() ?? drill.GroupId?.ToString();
        var paramName = drill.GroupKey is not null ? "drillGroupKey" : "drillGroupId";

        (GainsFigures Figures, string Currency, IReadOnlyList<RateUnavailable>? Why) figure;
        if (grouped && drill.Period is { } period)
        {
            var row = r.Rows.FirstOrDefault(x => x.Period == period && report.KeyOf(x.GroupId, x.GroupKey) == key)
                ?? throw new ReportRequestException($"{paramName} names no figure of this report.");
            figure = (row.Figures, row.CurrencyCode, row.RateUnavailable);
        }
        else if (grouped)
        {
            var group = r.GroupTotals.FirstOrDefault(x => report.KeyOf(x.GroupId, x.GroupKey) == key)
                ?? throw new ReportRequestException($"{paramName} names no figure of this report.");
            figure = (group.Figures, group.CurrencyCode, group.RateUnavailable);
        }
        else if (drill.Period is { } onlyPeriod)
        {
            var total = r.PeriodTotals.First(p => p.Period == onlyPeriod);
            figure = (total.Figures, r.CurrencyCode, total.RateUnavailable);
        }
        else
        {
            figure = (r.Total, r.CurrencyCode, r.RateUnavailable);
        }

        var sales = read.Sales
            .Where(sale => !grouped || report.KeyOfSale(sale) == key)
            .Where(sale => drill.Period is null || report.PeriodOf(sale) == drill.Period)
            .ToList();
        var listed = read.SaleRows(sales, figure.Currency, figure.Figures);
        var page = listed.Skip(offset).Take(limit).Select(x => x.Row).ToList();
        return new GainSalesResult(
            page, figure.Figures, figure.Currency, listed.Count, offset, limit, offset + page.Count < listed.Count,
            NullWhenEmpty(figure.Why));
    }

    /// <summary>
    /// The Capital gains report's figures over its window: the one body the report and every
    /// drill into it read, so a drill's total is the figure, never a second sum.
    /// </summary>
    private async Task<(GainsRead Read, ComposedGains Report)> ComposeGainsAsync(
        GainsSpec spec, DateOnly? today, bool lotsOfEverySale, CancellationToken cancellationToken)
    {
        var (from, to) = InvestmentWindow(spec.Window, today);
        var read = await ReadSalesAsync(
                spec.Window.LedgerId, from, to, spec.AccountIds, spec.SecurityIds, spec.TaxTreatments,
                lotsOfEverySale, cancellationToken)
            .ConfigureAwait(false);
        return (read, ComposedGains.Compose(read, spec, from, to));
    }

    /// <summary>
    /// The window an investment report covers (ADR-0118): the spec's range resolved as a
    /// summary resolves it on the caller's <paramref name="today"/>, its end never after the
    /// register's Scheduled boundary (defect 2), even under a fixed range ending later.
    /// </summary>
    private (DateTime? From, DateTime To) InvestmentWindow(ReportSpec window, DateOnly? today)
    {
        var day = ScheduledBoundary.Today(today, _clock);
        var end = ScheduledBoundary.ScheduledFrom(day);
        var (from, to) = window.ResolveWindow(ScheduledBoundary.LastCountedInstant(day), end);
        return (from, to is { } given && given < end ? given : end);
    }

    /// <summary>
    /// Every sale in the window of the chosen brokerages and securities, under the tax
    /// treatments asked for, each with its brokerage and treatment, its stored figures, and
    /// its lots where they are needed: always for a sale in another currency than the report's
    /// (its cost converts lot by lot), and for every sale when
    /// <paramref name="lotsOfEverySale"/>. With the rates their conversion reads.
    /// </summary>
    private async Task<GainsRead> ReadSalesAsync(
        Guid ledgerId,
        DateTime? fromUtc,
        DateTime toUtc,
        IReadOnlyList<Guid>? accountIds,
        IReadOnlyList<Guid>? securityIds,
        IReadOnlyList<ReportTaxTreatment>? taxTreatments,
        bool lotsOfEverySale,
        CancellationToken cancellationToken)
    {
        // A sale is on a holdings sibling; it counts under the brokerage that names the
        // sibling, whose tax treatment decides (ADR-0066). A brokerage that holds its
        // positions itself is its own.
        var brokerages = await BrokeragesAsync(ledgerId, accountIds, cancellationToken).ConfigureAwait(false);
        var treatments = await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledgerId && a.AccountType == "investment")
            .Select(a => new { a.Id, a.TaxStatus })
            .ToDictionaryAsync(a => a.Id, a => a.TaxStatus, cancellationToken)
            .ConfigureAwait(false);
        var brokerageOf = new Dictionary<Guid, BrokerageScope>();
        foreach (var b in brokerages.OrderBy(b => b.Name, StringComparer.Ordinal).ThenBy(b => b.Id))
            brokerageOf.TryAdd(b.HoldingsAccountId ?? b.Id, b);
        var positionAccounts = brokerageOf.Keys.ToArray();

        var q = _db.RealizedGains.AsNoTracking()
            .Where(g => g.LedgerId == ledgerId && positionAccounts.Contains(g.AccountId) && g.SoldAt < toUtc);
        if (fromUtc is { } from) q = q.Where(g => g.SoldAt >= from);
        if (securityIds is { Count: > 0 }) q = q.Where(g => securityIds.Contains(g.SecurityId));

        var stored = await (
                from g in q
                join leg in _db.TxnLegs.AsNoTracking() on g.SellLegId equals leg.Id into legs
                from leg in legs.DefaultIfEmpty()
                select new
                {
                    g.SellLegId, HeaderId = (Guid?)leg.HeaderId, g.AccountId, g.SecurityId, g.SoldAt, g.Quantity,
                    g.Proceeds, g.CostBasisSold, g.RealizedGain, g.ProceedsLt, g.CostBasisSoldLt, g.RealizedGainLt,
                })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var currencies = await LedgerCurrencies.LoadAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);
        // The figures' currency (ADR-0114 D7): one brokerage's gains are a per-account figure,
        // in its currency; several combine, in the reporting currency.
        var target = accountIds is [var only] ? currencies.Of(only) : currencies.Reporting;

        var secIds = stored.Select(s => s.SecurityId).Distinct().ToList();
        var securities = (await _db.Securities.AsNoTracking()
                .Where(s => s.LedgerId == ledgerId && secIds.Contains(s.Id))
                .Select(s => new { s.Id, s.Ticker, s.Name })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false))
            .ToDictionary(s => s.Id);

        var sales = new List<GainSaleFacts>();
        foreach (var s in stored)
        {
            var brokerage = brokerageOf[s.AccountId];
            var treatment = TreatmentOf(treatments.GetValueOrDefault(brokerage.Id));
            if (taxTreatments is { Count: > 0 } && !taxTreatments.Contains(treatment)) continue;
            securities.TryGetValue(s.SecurityId, out var security);
            sales.Add(new GainSaleFacts(
                s.SellLegId, s.HeaderId ?? Guid.Empty, s.SoldAt, s.AccountId, brokerage.Id, brokerage.Name,
                s.SecurityId, security?.Ticker, security?.Name ?? "(security)", treatment,
                Math.Abs(s.Quantity), currencies.OfPositionsOn(s.AccountId),
                s.Proceeds, s.CostBasisSold, s.RealizedGain, s.ProceedsLt, s.CostBasisSoldLt, s.RealizedGainLt));
        }

        // The lots: one read of the walk per holdings account that needs them.
        var lotAccounts = sales
            .Where(s => lotsOfEverySale || s.Currency != target)
            .Select(s => s.PositionAccountId)
            .Distinct()
            .ToArray();
        // Only the lots of the window's sales that need them come back: filtered in the
        // query, not after reading every lot the accounts ever sold from.
        var saleLegs = sales
            .Where(s => lotsOfEverySale || s.Currency != target)
            .Select(s => s.SellLegId)
            .ToArray();
        var lots = lotAccounts.Length == 0
            ? Array.Empty<Entities.RealizedGainLotRow>().ToLookup(l => l.SellLegId)
            : (await _db.RealizedGainLots(ledgerId, lotAccounts)
                    .AsNoTracking()
                    .Where(l => saleLegs.Contains(l.SellLegId))
                    .ToListAsync(cancellationToken)
                    .ConfigureAwait(false))
                .OrderBy(l => l.AcquiredAt)
                .ThenBy(l => l.Quantity)
                .ToLookup(l => l.SellLegId);

        // A sale in another currency converts as a trade does: its proceeds at the sale's
        // date, each lot's cost at its acquisition date, so the gain includes the currency
        // move between the two (ADR-0114 D7).
        var lookup = Rates;
        var needs = lookup.NewNeeds();
        var serverToday = needs.ServerToday;
        foreach (var sale in sales.Where(s => s.Currency != target))
        {
            RateDay.Of(sale.SoldAt, serverToday).Declare(needs, sale.Currency, target);
            foreach (var lot in lots[sale.SellLegId])
                needs.Add(sale.Currency, target, DateOnly.FromDateTime(lot.AcquiredAt));
        }
        var rates = await lookup.LoadAsync(ledgerId, needs, cancellationToken).ConfigureAwait(false);

        return new GainsRead(sales, lots, target, rates);
    }

    /// <summary>The tax treatment a stored <c>accounts.tax_status</c> names (ADR-0066);
    /// none is Not set, never Taxable.</summary>
    private static ReportTaxTreatment TreatmentOf(string? taxStatus) => taxStatus switch
    {
        "taxable" => ReportTaxTreatment.Taxable,
        "tax_deferred" => ReportTaxTreatment.TaxDeferred,
        "tax_free" => ReportTaxTreatment.TaxFree,
        "other" => ReportTaxTreatment.Other,
        _ => ReportTaxTreatment.NotSet,
    };

    /// <summary>A treatment as the report names its group.</summary>
    private static string TreatmentName(ReportTaxTreatment treatment) => treatment switch
    {
        ReportTaxTreatment.Taxable => "Taxable",
        ReportTaxTreatment.TaxDeferred => "Tax-deferred",
        ReportTaxTreatment.TaxFree => "Tax-free",
        ReportTaxTreatment.Other => "Other",
        _ => "Not set",
    };

    private static IReadOnlyList<RateUnavailable>? NullWhenEmpty(IReadOnlyList<RateUnavailable>? why) =>
        why is { Count: > 0 } ? why : null;

    /// <summary>One sale as stored (<c>realized_gains</c>), with its brokerage, treatment and
    /// currency. Figures are in <see cref="Currency"/>, the brokerage's.</summary>
    private sealed record GainSaleFacts(
        Guid SellLegId, Guid HeaderId, DateTime SoldAt, Guid PositionAccountId, Guid BrokerageId, string BrokerageName,
        Guid SecurityId, string? Ticker, string SecurityName, ReportTaxTreatment Treatment, decimal Quantity,
        string Currency, decimal Proceeds, decimal Cost, decimal Gain, decimal ProceedsLt, decimal CostLt, decimal GainLt);

    /// <summary>A set of sales' figures in one currency, each figure rounded once.</summary>
    private sealed record GainsSum(
        decimal? Proceeds, decimal? Cost, decimal? ShortTerm, decimal? LongTerm, decimal? Gain,
        IReadOnlyList<RateUnavailable> RateUnavailable)
    {
        public GainsFigures Figures => new(Proceeds, Cost, ShortTerm, LongTerm, Gain);
    }

    /// <summary>The sales of a read, their lots and the rates their conversion reads.</summary>
    private sealed class GainsRead(
        List<GainSaleFacts> sales, ILookup<Guid, Entities.RealizedGainLotRow> lots, string target, ExchangeRateTable rates)
    {
        public List<GainSaleFacts> Sales { get; } = sales;
        public string Target { get; } = target;

        /// <summary>
        /// What <paramref name="sales"/> come to in <paramref name="currency"/>: THE sum every
        /// figure of the report, its rows, totals and drills, is taken by. A sale in that
        /// currency adds its stored figures, exact; one in another converts as a trade does
        /// (the proceeds at the sale's date, each lot's cost at its acquisition date), summed
        /// at full precision and rounded once. Long-term is the stored long-term part; short-
        /// term the rest, so a sale straddling the year counts in both.
        /// </summary>
        public GainsSum Figures(IEnumerable<GainSaleFacts> sales, string currency)
        {
            decimal storedProceeds = 0m, storedCost = 0m, storedGain = 0m, storedGainLt = 0m;
            var proceeds = rates.NewTotal(currency);
            var cost = rates.NewTotal(currency);
            var proceedsLt = rates.NewTotal(currency);
            var costLt = rates.NewTotal(currency);
            var serverToday = rates.ServerToday;
            foreach (var sale in sales)
            {
                if (sale.Currency == currency)
                {
                    storedProceeds += sale.Proceeds;
                    storedCost += sale.Cost;
                    storedGain += sale.Gain;
                    storedGainLt += sale.GainLt;
                    continue;
                }
                var soldOn = RateDay.Of(sale.SoldAt, serverToday);
                proceeds.Add(sale.Proceeds, sale.Currency, soldOn);
                proceedsLt.Add(sale.ProceedsLt, sale.Currency, soldOn);
                foreach (var lot in lots[sale.SellLegId])
                {
                    var acquired = DateOnly.FromDateTime(lot.AcquiredAt);
                    cost.Add(lot.Cost, sale.Currency, acquired);
                    // Long-term iff the sale is more than a year after acquisition, the
                    // walk's own test (migration 282).
                    if (IsLong(sale.SoldAt, lot.AcquiredAt)) costLt.Add(lot.Cost, sale.Currency, acquired);
                }
            }

            decimal? totalProceeds = proceeds.Amount is { } p ? storedProceeds + p : null;
            decimal? totalCost = cost.Amount is { } c ? storedCost + c : null;
            decimal? gain = proceeds.Amount is { } pg && cost.Amount is { } cg ? storedGain + (pg - cg) : null;
            decimal? gainLt = proceedsLt.Amount is { } pl && costLt.Amount is { } cl ? storedGainLt + (pl - cl) : null;
            return new GainsSum(
                totalProceeds, totalCost, gain is { } g && gainLt is { } lt ? g - lt : null, gainLt, gain,
                RateReasons.Of(proceeds.Unavailable, cost.Unavailable, proceedsLt.Unavailable, costLt.Unavailable));
        }

        /// <summary>
        /// Each sale of a figure as a drill lists it, in <paramref name="currency"/>, newest
        /// first, with its lots oldest first. Each sale is converted and rounded on its own,
        /// the figure once over all of them, so the oldest sale takes what the others leave of
        /// each of <paramref name="figure"/>'s figures (and its last lot what its other lots
        /// leave of its cost): the sales add up to the figure exactly, as a position's lots do
        /// (ADR-0118 D4).
        /// </summary>
        public IReadOnlyList<(GainSaleFacts Facts, GainSale Row)> SaleRows(
            IEnumerable<GainSaleFacts> sales, string currency, GainsFigures figure)
        {
            var rows = sales
                .OrderByDescending(s => s.SoldAt)
                .ThenBy(s => s.SellLegId)
                .Select(s => (Facts: s, Row: SaleRow(s, currency)))
                .ToList();
            if (rows.Count > 0)
                rows[^1] = (rows[^1].Facts, TakingTheRest(rows[^1].Row, rows.Take(rows.Count - 1).Select(r => r.Row), figure));
            return rows;
        }

        /// <summary>The figure's last sale with each figure what the others leave of it; a
        /// figure that needs a missing rate, here or in another sale, is left as it is.</summary>
        private static GainSale TakingTheRest(GainSale last, IEnumerable<GainSale> others, GainsFigures figure)
        {
            var before = others.Select(o => o.Figures).ToList();
            decimal? Rest(Func<GainsFigures, decimal?> of) =>
                of(figure) is { } whole && of(last.Figures) is not null && before.All(b => of(b) is not null)
                    ? whole - before.Sum(b => of(b)!.Value)
                    : of(last.Figures);
            var figures = new GainsFigures(
                Rest(f => f.Proceeds), Rest(f => f.Cost), Rest(f => f.ShortTerm), Rest(f => f.LongTerm), Rest(f => f.Gain));

            var lots = last.Lots;
            if (figures.Cost is { } cost && lots.Count > 0 && lots.All(l => l.Cost is not null))
                lots = [.. lots.Take(lots.Count - 1), lots[^1] with { Cost = cost - lots.Take(lots.Count - 1).Sum(l => l.Cost!.Value) }];
            return last with { Figures = figures, Lots = lots };
        }

        private GainSale SaleRow(GainSaleFacts sale, string currency)
        {
            var sum = Figures([sale], currency);
            var saleLots = lots[sale.SellLegId].ToList();
            var serverToday = rates.ServerToday;

            // Each lot's cost in the figure's currency at its acquisition date, at four
            // places; the last lot takes what the others leave of the sale's cost, so a sale's
            // lots add up to its cost exactly.
            var costs = saleLots
                .Select(lot =>
                {
                    var one = rates.NewTotal(currency).Add(lot.Cost, sale.Currency, RateDay.Of(lot.AcquiredAt, serverToday));
                    return one.Amount;
                })
                .ToList();
            if (sum.Cost is { } saleCost && costs.Count > 0 && costs.All(c => c is not null))
                costs[^1] = saleCost - costs.Take(costs.Count - 1).Sum(c => c!.Value);

            var lotRows = saleLots
                .Select((lot, i) => new GainSaleLot(
                    DateOnly.FromDateTime(lot.AcquiredAt), lot.Quantity, costs[i],
                    IsLong(sale.SoldAt, lot.AcquiredAt) ? "Long" : "Short"))
                .ToList();
            var term = lotRows.Count > 0
                ? lotRows.All(l => l.Term == "Long") ? "Long" : lotRows.All(l => l.Term == "Short") ? "Short" : "Mixed"
                : sale.ProceedsLt == 0m ? "Short" : sale.ProceedsLt == sale.Proceeds ? "Long" : "Mixed";

            return new GainSale(
                sale.SellLegId, sale.HeaderId, DateOnly.FromDateTime(sale.SoldAt), sale.BrokerageId, sale.BrokerageName,
                sale.SecurityId, sale.Ticker, sale.SecurityName, sale.Treatment.ToString(), sale.Quantity,
                sum.Figures, term, currency, lotRows, NullWhenEmpty(sum.RateUnavailable));
        }

        private static bool IsLong(DateTime soldAt, DateTime acquiredAt) => soldAt > acquiredAt.AddYears(1);
    }

    /// <summary>
    /// The Capital gains report composed from a read: its result, and how it keys a sale to
    /// its group and period, which a drill filters by.
    /// </summary>
    private sealed class ComposedGains
    {
        private readonly ReportGrouping _grouping;
        private readonly ReportTimeBucket _bucket;

        private ComposedGains(ReportGrouping grouping, ReportTimeBucket bucket, GainsResult result)
        {
            _grouping = grouping;
            _bucket = bucket;
            Result = result;
        }

        public GainsResult Result { get; private set; }

        /// <summary>The group a sale is in, as a key: the security's or brokerage's id, or the
        /// treatment's name.</summary>
        public string KeyOfSale(GainSaleFacts sale) => _grouping switch
        {
            ReportGrouping.Account => sale.BrokerageId.ToString(),
            ReportGrouping.TaxTreatment => sale.Treatment.ToString(),
            _ => sale.SecurityId.ToString(),
        };

        /// <summary>A group's key as a row or group total names it.</summary>
        public string? KeyOf(Guid? groupId, string? groupKey) => groupKey ?? groupId?.ToString();

        /// <summary>The period a sale is in; null when the report is not bucketed.</summary>
        public string? PeriodOf(GainSaleFacts sale) => PeriodLabel(_bucket, sale.SoldAt.Year, sale.SoldAt.Month);

        public static ComposedGains Compose(GainsRead read, GainsSpec spec, DateTime? from, DateTime to)
        {
            var composed = new ComposedGains(spec.Grouping, spec.Bucket, null!);
            var target = read.Target;

            // A group by account is that brokerage's own figure, in its currency; every
            // other group combines brokerages, in the report's (ADR-0114 D7).
            string CurrencyOf(IEnumerable<GainSaleFacts> sales) =>
                spec.Grouping == ReportGrouping.Account ? sales.First().Currency : target;

            GainsGroupTotal GroupOf(IGrouping<string, GainSaleFacts> g)
            {
                var first = g.First();
                var currency = CurrencyOf(g);
                var sum = read.Figures(g, currency);
                return spec.Grouping switch
                {
                    ReportGrouping.Account => new GainsGroupTotal(
                        first.BrokerageId, null, first.BrokerageName, null, sum.Figures, currency, NullWhenEmpty(sum.RateUnavailable)),
                    ReportGrouping.TaxTreatment => new GainsGroupTotal(
                        null, first.Treatment.ToString(), TreatmentName(first.Treatment), null, sum.Figures, currency,
                        NullWhenEmpty(sum.RateUnavailable)),
                    _ => new GainsGroupTotal(
                        first.SecurityId, null, first.SecurityName, first.Ticker, sum.Figures, currency,
                        NullWhenEmpty(sum.RateUnavailable)),
                };
            }

            // Security and Account by gain, largest first (ranked on the report's currency, so
            // brokerages in different currencies rank on one footing; one that needs a
            // missing rate after every valued one), then id; Tax treatment in its fixed order.
            var ranked = read.Sales
                .GroupBy(composed.KeyOfSale)
                .Select(g => (Group: GroupOf(g), Rank: read.Figures(g, target).Gain, Treatment: g.First().Treatment))
                .ToList();
            var groupOrder = (spec.Grouping == ReportGrouping.TaxTreatment
                    ? ranked.OrderBy(x => x.Treatment)
                    : ranked.OrderByDescending(x => x.Rank).ThenBy(x => x.Group.GroupId))
                .Select(x => x.Group)
                .ToList();
            var position = groupOrder
                .Select((g, i) => (Key: composed.KeyOf(g.GroupId, g.GroupKey)!, i))
                .ToDictionary(x => x.Key, x => x.i);

            List<GainsRow> rows = [];
            List<GainsPeriodTotal> periodTotals = [];
            if (spec.Bucket != ReportTimeBucket.None)
            {
                rows = [.. read.Sales
                    .GroupBy(s => (Period: composed.PeriodOf(s)!, Key: composed.KeyOfSale(s)))
                    .OrderBy(g => g.Key.Period, StringComparer.Ordinal)
                    .ThenBy(g => position[g.Key.Key])
                    .Select(g =>
                    {
                        var group = GroupOf(g.GroupBy(_ => g.Key.Key).Single());
                        return new GainsRow(
                            g.Key.Period, group.GroupId, group.GroupKey, group.GroupName, group.Ticker, group.Figures,
                            group.CurrencyCode, group.RateUnavailable);
                    })];

                // Every period of the window when it has a start; else the periods with a sale.
                var byPeriod = read.Sales.ToLookup(s => composed.PeriodOf(s)!);
                IEnumerable<string> labels = from is { } start
                    ? PeriodsOf(spec.Bucket, start, to)
                    : byPeriod.Select(g => g.Key).Order(StringComparer.Ordinal);
                periodTotals = [.. labels.Select(label =>
                {
                    var sum = read.Figures(byPeriod[label], target);
                    return new GainsPeriodTotal(label, sum.Figures, NullWhenEmpty(sum.RateUnavailable));
                })];
            }

            var total = read.Figures(read.Sales, target);
            composed.Result = new GainsResult(
                rows, groupOrder, periodTotals, total.Figures, target, from, to, NullWhenEmpty(total.RateUnavailable));
            return composed;
        }
    }

    /// <summary>The label of every period of <paramref name="bucket"/> from
    /// <paramref name="from"/>'s up to the exclusive <paramref name="to"/>, as a summary
    /// walks its window.</summary>
    private static IEnumerable<string> PeriodsOf(ReportTimeBucket bucket, DateTime from, DateTime to)
    {
        var cursor = bucket switch
        {
            ReportTimeBucket.Quarter => new DateTime(from.Year, ((from.Month - 1) / 3 * 3) + 1, 1, 0, 0, 0, DateTimeKind.Utc),
            ReportTimeBucket.Year => new DateTime(from.Year, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            _ => new DateTime(from.Year, from.Month, 1, 0, 0, 0, DateTimeKind.Utc),
        };
        for (; cursor < to; cursor = cursor.AddMonths(bucket switch { ReportTimeBucket.Quarter => 3, ReportTimeBucket.Year => 12, _ => 1 }))
            yield return PeriodLabel(bucket, cursor.Year, cursor.Month)!;
    }
}
