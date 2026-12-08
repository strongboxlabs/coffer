using System.Globalization;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Domain.Investment;

namespace Coffer.Api.Db.Repositories;

// Investment income and the Investment income report: one part of
// InvestmentReportingRepository (the class and its shared helpers are in
// InvestmentReportingRepository.cs).
public sealed partial class InvestmentReportingRepository
{
    /// <summary>The group of payments with no security.</summary>
    internal const string NoSecurityName = "(no security)";

    /// <summary>The group of payments facing no brokerage.</summary>
    internal const string NoAccountName = "(no account)";

    /// <summary>
    /// Investment income (ADR-0063 v2) for the MCP <c>investment_income</c> tool: what
    /// payments booked to income categories from the brokerages <paramref name="accountIds"/>
    /// names (all when null) came to, per security, brokerage or category, optionally per
    /// period. Amounts are positive magnitudes. The Investment income report's own figures
    /// (<see cref="IncomeReportAsync"/>), in this tool's shape.
    /// </summary>
    /// <param name="toUtc">The exclusive end; never after the register's Scheduled boundary on
    /// <paramref name="today"/> (null: the server's UTC date), so a payment dated later is
    /// never counted (defect 2, ADR-0118).</param>
    /// <exception cref="ReportRequestException">An id in <paramref name="accountIds"/> that is
    /// not one of the ledger's brokerages.</exception>
    public async Task<InvestmentIncomeResult> IncomeAsync(
        Guid ledgerId,
        DateTime? fromUtc,
        DateTime? toUtc,
        IReadOnlyList<Guid>? accountIds,
        Guid? securityId,
        InvestmentIncomeGroupBy groupBy,
        ReportTimeBucket timeBucket,
        DateOnly? today = null,
        CancellationToken cancellationToken = default)
    {
        var end = ScheduledBoundary.ScheduledFrom(ScheduledBoundary.Today(today, _clock));
        var to = toUtc is { } given && given < end ? given : end;
        var grouping = groupBy switch
        {
            InvestmentIncomeGroupBy.Account => ReportGrouping.Account,
            InvestmentIncomeGroupBy.Category => ReportGrouping.Category,
            _ => ReportGrouping.Security,
        };

        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        var income = await ComposeIncomeAsync(
                ledgerId, fromUtc, to, accountIds, securityId is { } s ? [s] : null, grouping, timeBucket,
                cancellationToken)
            .ConfigureAwait(false);

        // Each cell, ordered by period, then by what it is worth in the result's currency (one
        // that needs a missing rate after every valued one), then id and name.
        var rows = income.Cells
            .OrderBy(c => c.Period, StringComparer.Ordinal)
            .ThenByDescending(c => c.Converted.Amount)
            .ThenBy(c => c.GroupId)
            .ThenBy(c => c.Name, StringComparer.Ordinal)
            .Select(c => new InvestmentIncomeRow(
                c.Period, c.GroupId, c.Ticker, c.Name, c.Shown.Amount, c.ShownCurrency, c.Shown.Unavailable))
            .ToList();
        return new InvestmentIncomeResult(
            rows, income.Total.Amount, income.Target, income.Total.Unavailable, ComputedAt, EngineVersion);
    }

    /// <summary>
    /// The Investment income report (ADR-0118), in the summary's own shape so the app draws
    /// it with the aggregation's table and chart: a row per period and group, each group's
    /// total with its average and share, every period's total, and the whole.
    /// </summary>
    /// <param name="today">The caller's local date (null: the server's UTC date). The window
    /// resolves against it, and ends at the register's Scheduled boundary whatever its end
    /// (defect 2): a payment dated after today has not been received.</param>
    /// <exception cref="ReportRequestException">The window does not resolve; an id in the
    /// accounts that is not one of the ledger's brokerages.</exception>
    public async Task<ReportSummaryDto> IncomeReportAsync(IncomeSpec spec, DateOnly? today, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(spec);
        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        var (from, to) = InvestmentWindow(spec.Window, today);
        var income = await ComposeIncomeAsync(
                spec.Window.LedgerId, from, to, spec.AccountIds, spec.SecurityIds, spec.Grouping, spec.Bucket,
                cancellationToken)
            .ConfigureAwait(false);
        return income.Summary(from, to);
    }

    /// <summary>
    /// One page of the payments behind one figure of the Investment income report, newest
    /// first (ADR-0118). The total IS the figure: the report is composed in the same read,
    /// from the same legs, and the figure taken from it.
    /// </summary>
    /// <param name="drill">The figure; null is every payment of the report (its Total).</param>
    /// <exception cref="ReportRequestException">As <see cref="IncomeReportAsync"/>, and a
    /// drill that names no figure of the report.</exception>
    public async Task<InvestmentIncomeLinesResult> IncomeLinesAsync(
        IncomeSpec spec, IncomeDrill? drill, int offset, int limit, DateOnly? today, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(spec);
        if (offset < 0) throw new ReportRequestException("offset must be 0 or more.");
        if (limit < 1) throw new ReportRequestException("limit must be 1 or more.");

        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        var drilled = await DrillIncomeAsync(spec, drill, today, cancellationToken).ConfigureAwait(false);
        var count = await drilled.Legs.CountAsync(cancellationToken).ConfigureAwait(false);
        var page = await drilled.Ordered
            .Skip(offset)
            .Take(limit)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        var lines = page.Select(drilled.LineOf).ToList();

        // The figure's last line is on this page: it takes what every other line leaves, so
        // the lines add up to the figure exactly. Only then is every line read.
        if (lines.Count > 0 && offset + lines.Count == count)
        {
            var every = offset == 0
                ? page
                : await drilled.Ordered.ToListAsync(cancellationToken).ConfigureAwait(false);
            lines[^1] = drilled.TakingTheRest(lines[^1], every.Take(every.Count - 1).Select(drilled.LineOf));
        }

        return new InvestmentIncomeLinesResult(
            lines, count, drilled.Total.Amount, drilled.Currency, drilled.From, drilled.To, offset, limit,
            offset + lines.Count < count, drilled.Total.Unavailable is { Count: > 0 } why ? why : null);
    }

    /// <summary>
    /// Every payment behind one figure of the Investment income report, newest first, for its
    /// file; with no drill every payment of the report. Read and checked as
    /// <see cref="IncomeLinesAsync"/> reads a page, the last line taking the rest of the figure.
    /// </summary>
    public async Task<InvestmentIncomeLinesExport> IncomeLinesExportAsync(
        IncomeSpec spec, IncomeDrill? drill, DateOnly? today, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(spec);
        await using var snapshot = await ReadSnapshot.BeginAsync(_db, cancellationToken).ConfigureAwait(false);
        var drilled = await DrillIncomeAsync(spec, drill, today, cancellationToken).ConfigureAwait(false);
        var legs = await drilled.Ordered.ToListAsync(cancellationToken).ConfigureAwait(false);
        var lines = legs.Select(drilled.LineOf).ToList();
        if (lines.Count > 0) lines[^1] = drilled.TakingTheRest(lines[^1], lines.Take(lines.Count - 1));
        return new InvestmentIncomeLinesExport(drilled.Currency, lines);
    }

    /// <summary>
    /// The figure an income drill names, taken from the report composed in this read, and
    /// the legs it is made of (one <see cref="IncomeLegs"/> query, narrowed to the figure's
    /// group and period).
    /// </summary>
    private async Task<DrilledIncome> DrillIncomeAsync(
        IncomeSpec spec, IncomeDrill? drill, DateOnly? today, CancellationToken cancellationToken)
    {
        var (from, to) = InvestmentWindow(spec.Window, today);
        var income = await ComposeIncomeAsync(
                spec.Window.LedgerId, from, to, spec.AccountIds, spec.SecurityIds, spec.Grouping, spec.Bucket,
                cancellationToken)
            .ConfigureAwait(false);
        var summary = income.Summary(from, to);

        var grouped = drill is { GroupId: not null } or { NoGroup: true };
        ReportGroupTotal? group = null;
        if (drill is { GroupId: { } id })
        {
            group = summary.GroupTotals.FirstOrDefault(g => g.GroupId == id)
                ?? throw new ReportRequestException("drillGroupId names no figure of this report.");
        }
        else if (drill is { NoGroup: true })
        {
            group = summary.GroupTotals.FirstOrDefault(g => g.GroupId is null)
                ?? throw new ReportRequestException("drillNoGroup names no figure of this report.");
        }
        var period = drill?.Period;
        if (period is not null && !summary.PeriodTotals.Any(p => p.Period == period))
            throw new ReportRequestException("drillPeriod names no figure of this report.");

        // The figure: the cell, the group's total, the period's total or the report's.
        Converted total;
        var currency = group?.CurrencyCode ?? summary.CurrencyCode;
        if (group is not null && period is not null)
        {
            // A group with nothing in that period is an empty cell: nothing, in its currency.
            var row = summary.Rows.FirstOrDefault(r => r.Period == period && r.GroupId == group.GroupId);
            total = row is null
                ? Converted.Of(0m)
                : new Converted(row.Amount, row.RateUnavailable ?? RateReasons.None);
        }
        else if (group is not null)
        {
            total = new Converted(group.Amount, group.RateUnavailable ?? RateReasons.None);
        }
        else if (period is not null)
        {
            var p = summary.PeriodTotals.First(x => x.Period == period);
            total = new Converted(p.Amount, p.RateUnavailable ?? RateReasons.None);
        }
        else
        {
            total = new Converted(summary.Total, summary.RateUnavailable ?? RateReasons.None);
        }

        // The figure's legs: the report's, narrowed to its group and period.
        var legs = IncomeLegs(
            spec.Window.LedgerId, from, to, income.BrokerageIds, spec.SecurityIds);
        if (grouped)
        {
            var groupId = group!.GroupId;
            legs = spec.Grouping switch
            {
                ReportGrouping.Category => legs.Where(x => (Guid?)x.CategoryId == groupId),
                ReportGrouping.Account => legs.Where(x => x.BrokerageId == groupId),
                _ => legs.Where(x => x.SecurityId == groupId),
            };
        }
        if (period is not null)
        {
            var (start, end) = PeriodBounds(spec.Bucket, period);
            legs = legs.Where(x => x.PostedAt >= start && x.PostedAt < end);
        }

        return new DrilledIncome(legs, total, currency, from, to, income);
    }

    /// <summary>
    /// The income legs of a window (THE definition of an income payment, which the report,
    /// its lines and the MCP tool all read): the category-side leg of a posting stamped
    /// <c>posting_role='income'</c>, magnitude −amount, facing the brokerage on its other
    /// side. Income postings stamp the role on BOTH legs (the cash side and the category
    /// side), so only the category's is counted, or the pair would cancel. Only a category of
    /// kind income counts (ADR-0118 D9): the entry form stamps the role on every category pair,
    /// so a health savings account's medical bill booked to an expense category carries it too,
    /// and is spending, not negative income. The leg carries the
    /// brokerage's money, in the brokerage's currency (the category's own when it faces none),
    /// and the security through the view's projection.
    /// </summary>
    /// <param name="brokerageIds">The brokerages counted; null counts every leg, one facing
    /// no brokerage included.</param>
    private IQueryable<IncomeLeg> IncomeLegs(
        Guid ledgerId, DateTime? fromUtc, DateTime toUtc, IReadOnlyCollection<Guid>? brokerageIds,
        IReadOnlyCollection<Guid>? securityIds)
    {
        var q =
            from r in _db.ResolvedTransactions.AsNoTracking()
            join a in _db.Accounts.AsNoTracking() on r.AccountId equals a.Id
            join paying in _db.Accounts.AsNoTracking() on r.CounterpartyAccountId equals (Guid?)paying.Id into payingJoin
            from paying in payingJoin.DefaultIfEmpty()
            where a.LedgerId == ledgerId
                  && a.AccountType == "category"
                  && a.CategoryKind == "income"
                  && r.PostingRole == PostingRoles.Income
                  && !r.IsHidden
                  && r.IsMergedInto == null
                  && r.PostedAt < toUtc
            select new { r, Currency = paying != null ? paying.CurrencyCode : a.CurrencyCode };

        if (fromUtc is { } from) q = q.Where(x => x.r.PostedAt >= from);
        if (securityIds is { Count: > 0 }) q = q.Where(x => x.r.SecurityId != null && securityIds.Contains(x.r.SecurityId.Value));
        if (brokerageIds is not null)
            q = q.Where(x => x.r.CounterpartyAccountId != null && brokerageIds.Contains(x.r.CounterpartyAccountId.Value));

        return q.Select(x => new IncomeLeg
        {
            LegId = x.r.Id,
            HeaderId = x.r.HeaderId,
            PostedAt = x.r.PostedAt,
            Amount = x.r.Amount,
            CategoryId = x.r.AccountId,
            SecurityId = x.r.SecurityId,
            BrokerageId = x.r.CounterpartyAccountId,
            Currency = x.Currency,
            Action = x.r.InvestmentAction,
        });
    }

    /// <summary>
    /// What the income legs of a window come to per period and group, in the figures'
    /// currency: the one body the report, its drills and the MCP tool are computed by.
    /// </summary>
    private async Task<ComposedIncome> ComposeIncomeAsync(
        Guid ledgerId, DateTime? fromUtc, DateTime toUtc, IReadOnlyList<Guid>? accountIds,
        IReadOnlyList<Guid>? securityIds, ReportGrouping grouping, ReportTimeBucket bucket,
        CancellationToken cancellationToken)
    {
        IReadOnlyList<Guid>? brokerageIds = accountIds is null
            ? null
            : [.. (await BrokeragesAsync(ledgerId, accountIds, cancellationToken).ConfigureAwait(false)).Select(b => b.Id)];

        // The figures' currency (ADR-0114 D7): one brokerage's income is a per-account figure,
        // in its currency; several combine, in the reporting currency.
        var currencies = await LedgerCurrencies.LoadAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);
        var target = accountIds is [var only] ? currencies.Of(only) : currencies.Reporting;

        // Per (month, group, currency) in SQL, coarser periods rolled up in memory. A leg in
        // another currency than the figures' is grouped by its day too, the day it converts
        // at; one in the figures' currency needs no day.
        var legs = IncomeLegs(ledgerId, fromUtc, toUtc, brokerageIds, securityIds);
        var keyed = grouping switch
        {
            ReportGrouping.Category => legs.Select(x => new { x.PostedAt, x.Amount, x.Currency, GroupId = (Guid?)x.CategoryId }),
            ReportGrouping.Account => legs.Select(x => new { x.PostedAt, x.Amount, x.Currency, GroupId = x.BrokerageId }),
            _ => legs.Select(x => new { x.PostedAt, x.Amount, x.Currency, GroupId = x.SecurityId }),
        };
        var parts = await keyed
            .GroupBy(x => new
            {
                x.PostedAt.Year, x.PostedAt.Month, x.GroupId, x.Currency,
                Day = x.Currency == target ? (DateTime?)null : x.PostedAt.Date,
            })
            .Select(g => new IncomePart(g.Key.Year, g.Key.Month, g.Key.GroupId, g.Key.Currency, g.Key.Day, g.Sum(x => x.Amount)))
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var names = await IncomeNames.LoadAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);

        var lookup = Rates;
        var needs = lookup.NewNeeds();
        var serverToday = needs.ServerToday;
        foreach (var part in parts.Where(p => p.Day is not null))
            RateDay.Of(part.Day!.Value, serverToday).Declare(needs, part.Currency, target);
        var rates = await lookup.LoadAsync(ledgerId, needs, cancellationToken).ConfigureAwait(false);

        return new ComposedIncome(parts, grouping, bucket, target, rates, names, brokerageIds);
    }

    /// <summary>The first instant of a period labelled as <see cref="PeriodLabel"/> labels it,
    /// and the first of the next.</summary>
    private static (DateTime Start, DateTime End) PeriodBounds(ReportTimeBucket bucket, string label)
    {
        var year = int.Parse(label[..4], CultureInfo.InvariantCulture);
        var (start, months) = bucket switch
        {
            ReportTimeBucket.Year => (new DateTime(year, 1, 1, 0, 0, 0, DateTimeKind.Utc), 12),
            ReportTimeBucket.Quarter => (
                new DateTime(year, ((int.Parse(label[6..], CultureInfo.InvariantCulture) - 1) * 3) + 1, 1, 0, 0, 0, DateTimeKind.Utc), 3),
            _ => (new DateTime(year, int.Parse(label[5..], CultureInfo.InvariantCulture), 1, 0, 0, 0, DateTimeKind.Utc), 1),
        };
        return (start, start.AddMonths(months));
    }

    /// <summary>One income leg as the report, its lines and the tool read it.</summary>
    private sealed class IncomeLeg
    {
        public Guid LegId { get; init; }
        public Guid HeaderId { get; init; }
        public DateTime PostedAt { get; init; }
        /// <summary>As posted on the category: the negative of what was received.</summary>
        public decimal Amount { get; init; }
        public Guid CategoryId { get; init; }
        public Guid? SecurityId { get; init; }
        public Guid? BrokerageId { get; init; }
        public string Currency { get; init; } = string.Empty;
        public string? Action { get; init; }
    }

    /// <summary>One (month, group, currency[, day]) aggregate of income legs, as posted
    /// (negative).</summary>
    private sealed record IncomePart(int Year, int Month, Guid? GroupId, string Currency, DateTime? Day, decimal Sum);

    /// <summary>The names an income figure or line is shown with: each category's path, each
    /// security's name and ticker, each account's name.</summary>
    private sealed class IncomeNames
    {
        private readonly Dictionary<Guid, (Guid? Parent, string Name)> _categories;
        private readonly Dictionary<Guid, (string? Ticker, string Name)> _securities;
        private readonly Dictionary<Guid, string> _accounts;
        private readonly Dictionary<Guid, IReadOnlyList<string>> _paths = [];

        private IncomeNames(
            Dictionary<Guid, (Guid? Parent, string Name)> categories,
            Dictionary<Guid, (string? Ticker, string Name)> securities,
            Dictionary<Guid, string> accounts)
        {
            _categories = categories;
            _securities = securities;
            _accounts = accounts;
        }

        public static async Task<IncomeNames> LoadAsync(AppDbContext db, Guid ledgerId, CancellationToken cancellationToken)
        {
            var accounts = await db.Accounts.AsNoTracking()
                .Where(a => a.LedgerId == ledgerId)
                .Select(a => new { a.Id, a.ParentId, a.Name, a.AccountType })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);
            var securities = await db.Securities.AsNoTracking()
                .Where(s => s.LedgerId == ledgerId)
                .Select(s => new { s.Id, s.Ticker, s.Name })
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false);
            return new IncomeNames(
                accounts.Where(a => a.AccountType == "category").ToDictionary(a => a.Id, a => (a.ParentId, a.Name)),
                securities.ToDictionary(s => s.Id, s => (s.Ticker, s.Name)),
                accounts.ToDictionary(a => a.Id, a => a.Name));
        }

        /// <summary>A category's names from its top-level category down. The walk stops at a
        /// category already on it, so a cycle, which the schema does not allow, ends.</summary>
        public IReadOnlyList<string> PathOf(Guid categoryId)
        {
            if (_paths.TryGetValue(categoryId, out var cached)) return cached;
            var names = new List<string>();
            var seen = new HashSet<Guid>();
            for (Guid? cur = categoryId; cur is { } node && seen.Add(node) && _categories.TryGetValue(node, out var c); cur = c.Parent)
                names.Add(c.Name);
            names.Reverse();
            IReadOnlyList<string> path = names.Count > 0 ? names : ["(category)"];
            _paths[categoryId] = path;
            return path;
        }

        public (string? Ticker, string? Name) Security(Guid? id) =>
            id is { } s && _securities.TryGetValue(s, out var sec) ? (sec.Ticker, sec.Name) : (null, null);

        public string? Account(Guid? id) => id is { } a && _accounts.TryGetValue(a, out var name) ? name : null;
    }

    /// <summary>One cell or group of the income figures: its amount converted into the
    /// figures' currency, and the amount it is shown as (an account's own, or the
    /// converted).</summary>
    private sealed record IncomeFigure(
        string? Period, Guid? GroupId, string Name, string? Ticker, IReadOnlyList<string> Path,
        Converted Converted, Converted Shown, string ShownCurrency);

    /// <summary>
    /// The income figures composed from a window's legs: the cells, groups, periods and total,
    /// each converted once from unrounded parts (ADR-0114 D7), and the rates and names the
    /// lines read beside them.
    /// </summary>
    private sealed class ComposedIncome
    {
        private readonly List<IncomePart> _parts;
        private readonly ReportGrouping _grouping;
        private readonly ReportTimeBucket _bucket;

        public ComposedIncome(
            List<IncomePart> parts, ReportGrouping grouping, ReportTimeBucket bucket, string target,
            ExchangeRateTable rates, IncomeNames names, IReadOnlyList<Guid>? brokerageIds)
        {
            _parts = parts;
            _grouping = grouping;
            _bucket = bucket;
            Target = target;
            Rates = rates;
            Names = names;
            BrokerageIds = brokerageIds;
            Cells = [.. parts
                .GroupBy(p => (Period: PeriodLabel(bucket, p.Year, p.Month), p.GroupId))
                .Select(g => Figure(g.Key.Period, g.Key.GroupId, g))];
            Groups = [.. parts.GroupBy(p => p.GroupId).Select(g => Figure(null, g.Key, g))];
            Total = Convert(parts, target);
        }

        public string Target { get; }
        public ExchangeRateTable Rates { get; }
        public IncomeNames Names { get; }
        public IReadOnlyList<Guid>? BrokerageIds { get; }
        public List<IncomeFigure> Cells { get; }
        public List<IncomeFigure> Groups { get; }
        public Converted Total { get; }

        /// <summary>Parts as received (positive), converted into <paramref name="currency"/>
        /// at each one's day (one dated today or later at the latest rate), summed at full
        /// precision and rounded once.</summary>
        private Converted Convert(IEnumerable<IncomePart> parts, string currency)
        {
            var total = Rates.NewTotal(currency);
            foreach (var part in parts)
            {
                if (part.Currency == currency) total.Add(-part.Sum, currency, RateDay.Latest());   // the identity
                else total.Add(-part.Sum, part.Currency, RateDay.Of(part.Day ?? DateTime.MinValue, Rates.ServerToday));
            }
            return total.Result;
        }

        private IncomeFigure Figure(string? period, Guid? groupId, IEnumerable<IncomePart> partsOf)
        {
            var parts = partsOf.ToList();
            var converted = Convert(parts, Target);

            // A brokerage's figure is its own, in its own currency, unconverted; every other
            // group combines brokerages, in the figures' currency (ADR-0114 D7).
            var own = _grouping == ReportGrouping.Account && groupId is not null
                ? parts.Select(p => p.Currency).Distinct().ToList()
                : null;
            var (shown, shownCurrency) = own is [var currency]
                ? (Converted.Of(ConvertedTotal.Round(-parts.Sum(p => p.Sum))), currency)
                : (converted, Target);

            string? ticker = null;
            IReadOnlyList<string> path;
            if (_grouping == ReportGrouping.Category && groupId is { } category)
            {
                path = Names.PathOf(category);
            }
            else if (_grouping == ReportGrouping.Account)
            {
                path = [groupId is null ? NoAccountName : Names.Account(groupId) ?? "(account)"];
            }
            else if (groupId is null)
            {
                path = [NoSecurityName];
            }
            else
            {
                var (securityTicker, name) = Names.Security(groupId);
                ticker = securityTicker;
                path = [name ?? "(security)"];
            }
            return new IncomeFigure(period, groupId, path[^1], ticker, path, converted, shown, shownCurrency);
        }

        /// <summary>
        /// The figures in the summary's own shape (<see cref="ReportSummaryDto"/>): rows per
        /// period and group; each group's total with its average per period and its share of
        /// the total, as a summary computes them; every period's total; no comparison and no
        /// cut.
        /// </summary>
        public ReportSummaryDto Summary(DateTime? from, DateTime to)
        {
            // Every period of the window when it has a start; else the periods with income.
            var byPeriod = _parts.ToLookup(p => PeriodLabel(_bucket, p.Year, p.Month));
            List<ReportPeriodTotal> periodTotals = [];
            if (_bucket != ReportTimeBucket.None)
            {
                IEnumerable<string> labels = from is { } start
                    ? PeriodsOf(_bucket, start, to)
                    : byPeriod.Select(g => g.Key!).Order(StringComparer.Ordinal);
                periodTotals = [.. labels.Select(label =>
                {
                    var m = Convert(byPeriod[label], Target);
                    return new ReportPeriodTotal(label, m.Amount, Why(m));
                })];
            }
            int? periodCount = _bucket != ReportTimeBucket.None && from is not null ? periodTotals.Count : null;

            decimal? AverageOf(Converted figure, string currency) =>
                periodCount is { } count && count > 0 && figure.Amount is { } amount
                    ? Coffer.Domain.Money.CurrencyMinorUnits.RoundAwayFromZero(amount / count, currency)
                    : null;
            decimal? ShareOf(Converted converted) =>
                Total.Amount is { } whole
                && Coffer.Domain.Money.CurrencyMinorUnits.RoundAwayFromZero(whole, Target) != 0m
                && converted.Amount is { } part
                    ? Math.Round(part * 100m / whole, 1, MidpointRounding.AwayFromZero)
                    : null;

            // Groups by what each is worth in the figures' currency, largest first, then name
            // and id, as a summary orders its group totals.
            var groupTotals = Groups
                .OrderByDescending(g => Math.Abs(g.Converted.Amount ?? 0m))
                .ThenBy(g => g.Name, StringComparer.Ordinal)
                .ThenBy(g => g.GroupId)
                .Select(g => new ReportGroupTotal(
                    g.GroupId, g.Name, g.Shown.Amount, Why(g.Shown), g.ShownCurrency, g.Path,
                    Average: AverageOf(g.Shown, g.ShownCurrency), Percent: ShareOf(g.Converted)))
                .ToList();

            var rows = Cells
                .OrderBy(c => c.Period, StringComparer.Ordinal)
                .ThenByDescending(c => Math.Abs(c.Converted.Amount ?? 0m))
                .ThenBy(c => c.Name, StringComparer.Ordinal)
                .ThenBy(c => c.GroupId)
                .Select(c => new ReportRow(
                    c.Period, c.GroupId, c.Name, null, c.Shown.Amount, RateUnavailable: Why(c.Shown),
                    CurrencyCode: c.ShownCurrency, GroupPath: c.Path))
                .ToList();

            return new ReportSummaryDto(
                rows, Total.Amount, from, to, periodTotals, groupTotals, null, Target, Why(Total), periodCount,
                AverageOf(Total, Target), null);
        }

        private static IReadOnlyList<RateUnavailable>? Why(Converted figure) =>
            figure.Unavailable is { Count: > 0 } why ? why : null;
    }

    /// <summary>An income drill: the figure, its currency, the window and the legs it is
    /// made of, and how a leg reads as a line.</summary>
    private sealed record DrilledIncome(
        IQueryable<IncomeLeg> Legs, Converted Total, string Currency, DateTime? From, DateTime To, ComposedIncome Income)
    {
        /// <summary>The legs in the lines' order: newest first, then header and leg.</summary>
        public IQueryable<IncomeLeg> Ordered => Legs
            .OrderByDescending(x => x.PostedAt)
            .ThenBy(x => x.HeaderId)
            .ThenBy(x => x.LegId);

        /// <summary>
        /// The figure's last line, converted as what the figure leaves after
        /// <paramref name="others"/> (every other line of the figure): each line is converted
        /// and rounded on its own and the figure once over their sum, so without it the lines
        /// can miss the figure by a rounding step. A position's last lot takes the rest the same
        /// way (ADR-0118 D4). Unchanged when the figure or a line needs a missing rate.
        /// </summary>
        public InvestmentIncomeLine TakingTheRest(InvestmentIncomeLine last, IEnumerable<InvestmentIncomeLine> others)
        {
            if (Total.Amount is not { } figure || last.ConvertedAmount is null) return last;
            var taken = 0m;
            foreach (var other in others)
            {
                if (other.ConvertedAmount is not { } converted) return last;
                taken += converted;
            }
            return last with { ConvertedAmount = figure - taken };
        }

        /// <summary>A leg as the panel and the file list it: positive, in its own currency,
        /// and converted into the figure's currency at its date, rounded at four places.</summary>
        public InvestmentIncomeLine LineOf(IncomeLeg leg)
        {
            var amount = -leg.Amount;
            var converted = Income.Rates.NewTotal(Currency)
                .Add(amount, leg.Currency, RateDay.Of(leg.PostedAt, Income.Rates.ServerToday))
                .Amount;
            var (ticker, securityName) = Income.Names.Security(leg.SecurityId);
            return new InvestmentIncomeLine(
                leg.HeaderId, leg.LegId, DateOnly.FromDateTime(leg.PostedAt), leg.BrokerageId,
                Income.Names.Account(leg.BrokerageId), leg.CategoryId, Income.Names.PathOf(leg.CategoryId),
                leg.SecurityId, ticker, securityName, leg.Action, amount, leg.Currency, converted);
        }
    }
}
