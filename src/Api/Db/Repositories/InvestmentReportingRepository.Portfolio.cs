using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Domain.Money;

namespace Coffer.Api.Db.Repositories;

// The Portfolio report and its lots drill (ADR-0118): one part of
// InvestmentReportingRepository (the class and its shared helpers are in
// InvestmentReportingRepository.cs; the brokerage scope, the cash read and the allocation
// are in .Holdings.cs).
public sealed partial class InvestmentReportingRepository
{
    /// <summary>
    /// The Portfolio report: what the chosen brokerages held at the end of the report's As
    /// of day — per security (in every chosen brokerage) or per brokerage — with shares,
    /// price, value, cost basis and unrealized gain, and each brokerage's cash.
    /// </summary>
    /// <remarks>
    /// <para>Valued through the as-of feeders <see cref="HoldingsSnapshotAsync"/> reads
    /// (<c>holdings_market_value_as_of_set</c>, <c>holdings_cost_basis_as_of</c>, a foreign
    /// position's cost lot by lot at each acquisition date), over a list of brokerages; cash
    /// is each brokerage's balance at the instant by the allocation's arrival rule. The
    /// instant is the end of the day as the register counts it; today's is now.</para>
    /// <para>Currency (ADR-0114 D7): the figures are in the reporting currency, or in the one
    /// brokerage's when the report names one; under the account grouping each brokerage's
    /// rows and subtotal are its own figures in its own currency, and every percent is read
    /// from the converted figures. The total's value includes cash; its cost basis and gain
    /// are the securities'. A securities filter names securities, so no cash row is
    /// listed.</para>
    /// </remarks>
    /// <exception cref="ReportRequestException">As of after today; an account that is not
    /// one of the ledger's brokerages.</exception>
    public async Task<PortfolioResult> PortfolioAsync(
        PortfolioSpec spec, DateOnly? today, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(spec);
        var read = await ReadPortfolioAsync(spec, today, lotsOf: null, cancellationToken).ConfigureAwait(false);

        var totalValue = AllocationSum.Of([
            .. read.Positions.Select(p => p.Value), .. read.Cash.Select(c => c.Value)]);
        decimal? Share(Converted figure) =>
            figure.Amount is { } v && totalValue.Amount is { } t && t != 0m ? PercentOneDecimal(v, t) : null;

        var securityRows = new List<(PortfolioRow Row, PortfolioFigures Own)>();
        List<PortfolioGroup> groups;
        if (spec.Grouping == ReportGrouping.Account)
        {
            groups = [];
            foreach (var b in read.Brokerages.OrderBy(b => b.Name, StringComparer.Ordinal).ThenBy(b => b.Id))
            {
                var positions = read.Positions.Where(p => p.BrokerageId == b.Id).ToList();
                var cash = read.Cash.Where(c => c.BrokerageId == b.Id && c.Own != 0m).ToList();
                if (positions.Count == 0 && cash.Count == 0) continue;
                var currency = read.Currencies.Of(b.Id);

                var rows = positions
                    .Select(p => SecurityRow(read, [p], own: true, Share(p.Value)))
                    .OrderByDescending(r => r.Figures.Value)
                    .ThenBy(r => r.SecurityId)
                    .Concat(cash.Select(c => CashRow(c, own: true, Share(c.Value))))
                    .ToList();

                var value = AllocationSum.Of([.. positions.Select(p => p.OwnValue), .. cash.Select(c => Converted.Of(c.Own))]);
                var cost = AllocationSum.Of(positions.Select(p => Converted.Of(p.OwnCost)));
                var reporting = AllocationSum.Of([.. positions.Select(p => p.Value), .. cash.Select(c => c.Value)]);
                var subtotal = Figures(value.Result, cost.Result, AllocationSum.Of(positions.Select(p => p.OwnValue)).Result,
                    Share(reporting.Result));
                groups.Add(new PortfolioGroup(
                    b.Id, b.Name, rows, subtotal, currency,
                    NullWhenNone(RateReasons.Of(value.Unavailable, reporting.Unavailable))));
            }
        }
        else
        {
            var rows = read.Positions
                .GroupBy(p => p.SecurityId)
                .Select(g => SecurityRow(read, [.. g], own: false, Share(AllocationSum.Of(g.Select(p => p.Value)).Result)))
                .OrderByDescending(r => r.Figures.Value)
                .ThenBy(r => r.SecurityId)
                .Concat(read.Cash
                    .Where(c => c.Own != 0m)
                    .OrderBy(c => c.BrokerageName, StringComparer.Ordinal)
                    .ThenBy(c => c.BrokerageId)
                    .Select(c => CashRow(c, own: false, Share(c.Value))))
                .ToList();
            groups = [new PortfolioGroup(null, null, rows, null, read.Target)];
        }

        // The total, from the same per-position figures, in the report's currency.
        var securitiesValue = AllocationSum.Of(read.Positions.Select(p => p.Value));
        var securitiesCost = AllocationSum.Of(read.Positions.Select(p => p.Cost));
        var total = Figures(totalValue.Result, securitiesCost.Result, securitiesValue.Result, Share(totalValue.Result));

        return new PortfolioResult(
            read.Day,
            read.Instant,
            spec.Grouping == ReportGrouping.Account ? "Account" : "Security",
            read.Target,
            groups,
            total,
            NullWhenNone(RateReasons.Of(totalValue.Unavailable, securitiesCost.Unavailable)));
    }

    /// <summary>
    /// The open lots of one portfolio row on the report's day: the security in every chosen
    /// brokerage, or in <paramref name="accountId"/> alone (a row of the account grouping,
    /// in that brokerage's currency).
    /// </summary>
    /// <remarks>
    /// The report's own read with the security's lots (<c>holdings_open_lots_as_of</c>,
    /// splits applied up to the instant): the total is computed by the code that computed the
    /// row, so it EQUALS the row's shares, cost basis and value (ADR-0117 D2). Each lot's cost
    /// (a foreign lot's converted at its acquisition date) and its share of the position's
    /// value by quantity are rounded at the currency's places, and the position's last lot
    /// takes the rest, so a position's lots add to its figures exactly. A lot is long-term
    /// when the instant is more than a year after its acquisition, the FIFO walk's test.
    /// </remarks>
    /// <exception cref="ReportRequestException">The report's refusals; a security or
    /// brokerage the report has no row for.</exception>
    public async Task<PortfolioLotsResult> PortfolioLotsAsync(
        PortfolioSpec spec, Guid securityId, Guid? accountId, DateOnly? today,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(spec);
        var read = await ReadPortfolioAsync(spec, today, lotsOf: securityId, cancellationToken).ConfigureAwait(false);

        if (accountId is { } named && read.Brokerages.All(b => b.Id != named))
            throw new ReportRequestException("accountId names no figure of this report.");
        var positions = read.Positions
            .Where(p => p.SecurityId == securityId && (accountId is null || p.BrokerageId == accountId))
            .ToList();
        if (positions.Count == 0) throw new ReportRequestException("securityId names no figure of this report.");

        var own = accountId is not null;
        var row = SecurityRow(read, positions, own, percentOfPortfolio: null);
        var currency = row.CurrencyCode;
        var names = read.Brokerages.ToDictionary(b => b.Id, b => b.Name);

        var lots = new List<PortfolioLot>();
        var unavailable = new List<RateUnavailable>();
        foreach (var p in positions)
        {
            var positionLots = read.Lots![(p.HoldingsAccountId, p.SecurityId)]
                .OrderBy(l => l.AcquiredAt)
                .ToList();
            if (positionLots.Count == 0) continue;

            var value = own ? p.OwnValue : p.Value;
            var cost = own ? Converted.Of(p.OwnCost) : p.Cost;
            // Each lot's cost in the figures' currency, before the position's rest is taken.
            var lotCosts = positionLots
                .Select(l => own || !p.Foreign
                    ? Converted.Of(l.Cost)
                    : read.Rates.NewTotal(read.Target)
                        .Add(l.Cost, p.OwnCurrency, DateOnly.FromDateTime(l.AcquiredAt)).Result)
                .ToList();
            foreach (var c in lotCosts) unavailable.AddRange(c.Unavailable);
            unavailable.AddRange(value.Unavailable);

            decimal? valueTaken = 0m;
            decimal? costTaken = 0m;
            for (var i = 0; i < positionLots.Count; i++)
            {
                var lot = positionLots[i];
                var last = i == positionLots.Count - 1;
                decimal? lotValue = value.Amount is { } v && p.Quantity != 0m
                    ? last ? v - valueTaken : CurrencyMinorUnits.RoundAwayFromZero(v * lot.Quantity / p.Quantity, currency)
                    : null;
                decimal? lotCost = last
                    ? cost.Amount - costTaken
                    : lotCosts[i].Amount is { } lc ? CurrencyMinorUnits.RoundAwayFromZero(lc, currency) : null;
                valueTaken += lotValue;
                costTaken += lotCost;

                lots.Add(new PortfolioLot(
                    p.BrokerageId,
                    names[p.BrokerageId],
                    DateOnly.FromDateTime(lot.AcquiredAt),
                    lot.Quantity,
                    lotCost,
                    lotValue,
                    lotValue - lotCost,
                    read.Instant > lot.AcquiredAt.AddYears(1) ? "Long" : "Short"));
            }
        }

        read.Securities.TryGetValue(securityId, out var security);
        return new PortfolioLotsResult(
            read.Day,
            securityId,
            security.Ticker,
            security.Name ?? "(unknown security)",
            accountId,
            row.Quantity ?? 0m,
            [.. lots
                .Select((l, i) => (Lot: l, Index: i))
                .OrderBy(x => x.Lot.AcquiredOn)
                .ThenBy(x => x.Lot.AccountName, StringComparer.Ordinal)
                .ThenBy(x => x.Index)
                .Select(x => x.Lot)],
            new PortfolioLotTotal(
                row.Quantity ?? 0m, row.Figures.CostBasis, row.Figures.Value, row.Figures.UnrealizedGain),
            currency,
            NullWhenNone([.. unavailable.Distinct()]));
    }

    /// <summary>
    /// Where one security is held today: each brokerage's position (shares, cost basis, value
    /// and gain in its own currency) with its open lots, and the total in the reporting
    /// currency. Null when the ledger has no such security.
    /// </summary>
    /// <remarks>
    /// The portfolio report's own read with the security's lots, so the total is the figures
    /// the security detail and the report's row show. A lot's value is the position's value
    /// apportioned by quantity and its cost the lot's own, each rounded at the brokerage's
    /// currency's places with the last lot taking the rest, so a position's lots add to its
    /// figures exactly, as the report's lots drill does.
    /// </remarks>
    public async Task<SecurityHoldingsDto?> SecurityHoldingsAsync(
        Guid ledgerId, Guid securityId, DateOnly? today, CancellationToken cancellationToken = default)
    {
        var exists = await _db.Securities.AsNoTracking()
            .AnyAsync(s => s.LedgerId == ledgerId && s.Id == securityId, cancellationToken)
            .ConfigureAwait(false);
        if (!exists) return null;

        var spec = new PortfolioSpec(ledgerId, ReportAsOf.Today, ReportGrouping.Account, null, [securityId]);
        var read = await ReadPortfolioAsync(spec, today, lotsOf: securityId, cancellationToken).ConfigureAwait(false);
        var positions = read.Positions
            .Where(p => p.SecurityId == securityId)
            .OrderBy(p => p.BrokerageName, StringComparer.Ordinal)
            .ThenBy(p => p.BrokerageId)
            .ToList();
        if (positions.Count == 0)
            return new SecurityHoldingsDto([], 0m, 0m, 0m, 0m, read.Target);

        var accounts = new List<SecurityHolding>();
        foreach (var p in positions)
        {
            var currency = p.OwnCurrency;
            var lots = read.Lots![(p.HoldingsAccountId, p.SecurityId)].OrderBy(l => l.AcquiredAt).ToList();
            decimal? value = p.OwnValue.Amount;
            decimal valueTaken = 0m;
            decimal costTaken = 0m;
            var held = new List<SecurityHoldingLot>();
            for (var i = 0; i < lots.Count; i++)
            {
                var lot = lots[i];
                var last = i == lots.Count - 1;
                decimal? lotValue = value is { } v && p.Quantity != 0m
                    ? last ? v - valueTaken : CurrencyMinorUnits.RoundAwayFromZero(v * lot.Quantity / p.Quantity, currency)
                    : null;
                var lotCost = last ? p.OwnCost - costTaken : CurrencyMinorUnits.RoundAwayFromZero(lot.Cost, currency);
                valueTaken += lotValue ?? 0m;
                costTaken += lotCost;
                held.Add(new SecurityHoldingLot(
                    DateOnly.FromDateTime(lot.AcquiredAt),
                    lot.Quantity,
                    lot.Quantity != 0m ? decimal.Round(lot.Cost / lot.Quantity, ReportingScale.PerSharePlaces) : 0m,
                    lotCost,
                    lotValue,
                    lotValue - lotCost,
                    read.Instant > lot.AcquiredAt.AddYears(1) ? "Long" : "Short"));
            }
            accounts.Add(new SecurityHolding(
                p.BrokerageId, p.BrokerageName, currency, p.Quantity, p.OwnCost, value,
                value - p.OwnCost, held, NullWhenNone(p.OwnValue.Unavailable)));
        }

        var total = SecurityRow(read, positions, own: false, percentOfPortfolio: null);
        return new SecurityHoldingsDto(
            accounts,
            total.Quantity ?? 0m,
            total.Figures.CostBasis,
            total.Figures.Value,
            total.Figures.UnrealizedGain,
            total.CurrencyCode,
            total.RateUnavailable);
    }

    /// <summary>
    /// A security row: the positions' shares, and their figures in the report's currency or,
    /// for one brokerage's row (<paramref name="own"/>), in its own; the price the value
    /// implies, and the weakest of the prices' sources. The report and the lots drill both
    /// build their rows here.
    /// </summary>
    private static PortfolioRow SecurityRow(
        PortfolioRead read, IReadOnlyList<PortfolioPosition> positions, bool own, decimal? percentOfPortfolio)
    {
        var first = positions[0];
        var quantity = positions.Sum(p => p.Quantity);
        var value = AllocationSum.Of(positions.Select(p => own ? p.OwnValue : p.Value)).Result;
        var cost = AllocationSum.Of(positions.Select(p => own ? Converted.Of(p.OwnCost) : p.Cost)).Result;
        read.Securities.TryGetValue(first.SecurityId, out var security);
        return new PortfolioRow(
            "security",
            first.SecurityId,
            security.Ticker,
            security.Name ?? "(unknown security)",
            own ? first.BrokerageId : null,
            own ? first.BrokerageName : null,
            quantity,
            quantity != 0m && value.Amount is { } v ? decimal.Round(v / quantity, ReportingScale.PerSharePlaces) : null,
            WeakestPriceSource(positions.Select(p => p.PricedFrom)),
            Figures(value, cost, value, percentOfPortfolio),
            own ? first.OwnCurrency : read.Target,
            NullWhenNone(Converted.Reasons(value, cost)));
    }

    /// <summary>A brokerage's cash row: its balance, in its own currency or the report's.</summary>
    private static PortfolioRow CashRow(PortfolioCash cash, bool own, decimal? percentOfPortfolio)
    {
        var value = own ? Converted.Of(cash.Own) : cash.Value;
        return new PortfolioRow(
            "cash", null, null, "Cash", cash.BrokerageId, cash.BrokerageName, null, null, null,
            new PortfolioFigures(value.Amount, null, null, null, percentOfPortfolio),
            own ? cash.OwnCurrency : cash.ReportCurrency,
            NullWhenNone(value.Unavailable));
    }

    /// <summary>A row's, subtotal's or total's figures: the value, the cost basis of
    /// <paramref name="securitiesValue"/>'s positions, the gain between those two, and the
    /// gain over the cost at one decimal.</summary>
    private static PortfolioFigures Figures(
        Converted value, Converted cost, Converted securitiesValue, decimal? percentOfPortfolio)
    {
        decimal? gain = securitiesValue.Amount is { } v && cost.Amount is { } c ? v - c : null;
        return new PortfolioFigures(value.Amount, cost.Amount, gain, PercentOneDecimal(gain, cost.Amount), percentOfPortfolio);
    }

    /// <summary>
    /// The one read the report and its lots drill share: the day and instant, the chosen
    /// brokerages, every position valued (in its brokerage's currency and the report's) with
    /// its cost basis (a foreign position's lot by lot at each acquisition date), and each
    /// brokerage's cash. <paramref name="lotsOf"/> also reads that security's open lots on
    /// every brokerage that holds it.
    /// </summary>
    private async Task<PortfolioRead> ReadPortfolioAsync(
        PortfolioSpec spec, DateOnly? today, Guid? lotsOf, CancellationToken cancellationToken)
    {
        var (day, instant) = AsOfInstant(spec.AsOf, today);
        var now = ScheduledBoundary.LastCountedInstant(today, _clock);

        var brokerages = await BrokeragesAsync(spec.LedgerId, spec.AccountIds, cancellationToken).ConfigureAwait(false);
        var bySibling = brokerages
            .Where(b => b.HoldingsAccountId != null)
            .ToDictionary(b => b.HoldingsAccountId!.Value);
        var siblingIds = bySibling.Keys.ToArray();

        var currencies = await LedgerCurrencies.LoadAsync(_db, spec.LedgerId, cancellationToken).ConfigureAwait(false);
        var target = spec.AccountIds is [var only] ? currencies.Of(only) : currencies.Reporting;
        bool Foreign(Guid holdingsAccountId) => currencies.OfPositionsOn(holdingsAccountId) != target;

        var chosenSecurities = spec.SecurityIds?.ToHashSet();
        var valued = siblingIds.Length == 0
            ? []
            : (await _db.HoldingsMarketValueAsOfSet(spec.LedgerId, [instant], siblingIds)
                .Select(r => new { r.AccountId, r.SecurityId, r.Quantity, r.MarketValue, r.PricedFrom, r.PriceCurrency })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false))
                .Where(r => r.Quantity != 0m && (chosenSecurities is null || chosenSecurities.Contains(r.SecurityId)))
                .ToList();
        var basis = valued.Count == 0
            ? new Dictionary<(Guid AccountId, Guid SecurityId), decimal>()
            : (await _db.HoldingsCostBasisAsOf(spec.LedgerId, instant, siblingIds)
                .Select(r => new { r.AccountId, r.SecurityId, r.CostBasis })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false))
                .ToDictionary(r => (r.AccountId, r.SecurityId), r => r.CostBasis);

        // The lots: a foreign position's, to convert its cost at each acquisition date; and,
        // for the drill, every position of the security it opens.
        var lotSiblings = valued
            .Where(v => Foreign(v.AccountId) || v.SecurityId == lotsOf)
            .Select(v => v.AccountId)
            .Distinct()
            .ToArray();
        var lotRows = lotSiblings.Length == 0
            ? []
            : await _db.HoldingsOpenLotsAsOf(spec.LedgerId, instant, lotSiblings)
                .AsNoTracking()
                .Select(l => new { l.AccountId, l.SecurityId, l.AcquiredAt, l.Quantity, l.Cost })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);
        var lots = lotRows.ToLookup(l => (l.AccountId, l.SecurityId), l => new PortfolioOpenLot(l.AcquiredAt, l.Quantity, l.Cost));

        // A securities filter names securities, so it lists no cash.
        var cashRows = chosenSecurities is null
            ? await BrokerageCashAsync(spec.LedgerId, brokerages, instant, now, cancellationToken).ConfigureAwait(false)
            : [];

        // Every rate the figures read, in one load.
        var lookup = Rates;
        var needs = lookup.NewNeeds();
        var at = RateDay.Of(instant, needs.ServerToday);
        foreach (var v in valued)
        {
            DeclarePositionValue(needs, currencies, v.AccountId, v.PriceCurrency, target, at);
            if (Foreign(v.AccountId))
                foreach (var lot in lots[(v.AccountId, v.SecurityId)])
                    needs.Add(currencies.OfPositionsOn(v.AccountId), target, DateOnly.FromDateTime(lot.AcquiredAt));
        }
        foreach (var c in cashRows) at.Declare(needs, currencies.Of(c.AccountId), target);
        var rates = await lookup.LoadAsync(spec.LedgerId, needs, cancellationToken).ConfigureAwait(false);

        var positions = valued
            .Select(v =>
            {
                var brokerage = bySibling[v.AccountId];
                var ownCurrency = currencies.OfPositionsOn(v.AccountId);
                var ownValue = rates.NewTotal(ownCurrency).Add(v.MarketValue, v.PriceCurrency ?? ownCurrency, at).Result;
                var ownCost = basis.GetValueOrDefault((v.AccountId, v.SecurityId));
                var foreign = Foreign(v.AccountId);
                Converted cost;
                if (foreign)
                {
                    var converted = rates.NewTotal(target);
                    foreach (var lot in lots[(v.AccountId, v.SecurityId)])
                        converted.Add(lot.Cost, ownCurrency, DateOnly.FromDateTime(lot.AcquiredAt));
                    cost = converted.Result;
                }
                else
                {
                    cost = Converted.Of(ownCost);
                }
                return new PortfolioPosition(
                    brokerage.Id, brokerage.Name, v.AccountId, v.SecurityId, v.Quantity, v.PricedFrom,
                    ownCurrency, ownValue, ownCost,
                    rates.NewTotal(target).Add(ownValue, ownCurrency, at).Result, cost, foreign);
            })
            .ToList();

        var names = brokerages.ToDictionary(b => b.Id, b => b.Name);
        var cash = cashRows
            .Select(c => new PortfolioCash(
                c.AccountId, names[c.AccountId], currencies.Of(c.AccountId), c.Balance, target,
                rates.NewTotal(target).Add(c.Balance, currencies.Of(c.AccountId), at).Result))
            .ToList();

        var securityIds = positions.Select(p => p.SecurityId).Distinct().ToList();
        if (lotsOf is { } drilled && !securityIds.Contains(drilled)) securityIds.Add(drilled);
        var securities = (await _db.Securities.AsNoTracking()
            .Where(s => s.LedgerId == spec.LedgerId && securityIds.Contains(s.Id))
            .Select(s => new { s.Id, s.Ticker, s.Name })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false))
            .ToDictionary(s => s.Id, s => (s.Ticker, (string?)s.Name));

        return new PortfolioRead(
            day, instant, target, brokerages, positions, cash, securities,
            lotsOf is null ? null : lots, rates, currencies);
    }

    /// <summary>The report's one read (<see cref="ReadPortfolioAsync"/>).</summary>
    private sealed record PortfolioRead(
        DateOnly Day,
        DateTime Instant,
        string Target,
        IReadOnlyList<BrokerageScope> Brokerages,
        IReadOnlyList<PortfolioPosition> Positions,
        IReadOnlyList<PortfolioCash> Cash,
        IReadOnlyDictionary<Guid, (string? Ticker, string? Name)> Securities,
        ILookup<(Guid AccountId, Guid SecurityId), PortfolioOpenLot>? Lots,
        ExchangeRateTable Rates,
        LedgerCurrencies Currencies);

    /// <summary>One position (a security on a brokerage's holdings account): its shares and
    /// price source; its value and cost basis in its brokerage's currency; its value and cost
    /// in the report's (<paramref name="Foreign"/>: converted, the cost lot by lot).</summary>
    private sealed record PortfolioPosition(
        Guid BrokerageId, string BrokerageName, Guid HoldingsAccountId, Guid SecurityId,
        decimal Quantity, string PricedFrom,
        string OwnCurrency, Converted OwnValue, decimal OwnCost,
        Converted Value, Converted Cost, bool Foreign);

    /// <summary>A brokerage's cash: in its own currency, and in the report's.</summary>
    private sealed record PortfolioCash(
        Guid BrokerageId, string BrokerageName, string OwnCurrency, decimal Own,
        string ReportCurrency, Converted Value);

    /// <summary>One open FIFO lot: acquired when, how many shares, at what cost in its
    /// account's currency.</summary>
    private sealed record PortfolioOpenLot(DateTime AcquiredAt, decimal Quantity, decimal Cost);
}
