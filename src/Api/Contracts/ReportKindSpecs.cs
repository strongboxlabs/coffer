namespace Coffer.Api.Contracts;

// The questions of the reports that are not the aggregation (ADR-0118, ADR-0104 D6): each
// kind's own keys, read by ReportKindSpecReader from the same values the one spec reader
// (ReportsEndpoints.ReadSpec) reads, so a request and a saved report read alike.

/// <summary>An As of preset: a day that moves with the calendar when the report runs.</summary>
public enum ReportAsOfPreset { Today, EndOfLastMonth, EndOfLastQuarter, EndOfLastYear }

/// <summary>What a report groups its rows by (the spec's <c>grouping</c> key). Each kind
/// offers some of them; any other is refused.</summary>
public enum ReportGrouping { Type, Folder, Security, Account, AssetClass, Region, Vehicle, TaxTreatment, Category }

/// <summary>A brokerage's tax treatment as the Capital gains report filters and groups by it
/// (ADR-0066): <see cref="NotSet"/> is an account with no <c>tax_status</c>, never taxable.</summary>
public enum ReportTaxTreatment { Taxable, TaxDeferred, TaxFree, Other, NotSet }

/// <summary>
/// The day an as-of report values: a preset, stored by its name and resolved when the
/// report runs (it slides), or a fixed day. Exactly one of <see cref="Preset"/> and
/// <see cref="Date"/> is set (ADR-0104 D5's sliding/fixed rule applied to one date).
/// </summary>
public sealed record ReportAsOf(ReportAsOfPreset? Preset, DateOnly? Date)
{
    /// <summary>The default: today.</summary>
    public static readonly ReportAsOf Today = new(ReportAsOfPreset.Today, null);

    /// <summary>
    /// The day this means on <paramref name="today"/>, by the calendar: today; the day
    /// before the first of today's month; the day before the first day of today's calendar
    /// quarter; 31 December of the year before; or the fixed day itself.
    /// </summary>
    /// <exception cref="ReportRequestException">A fixed day after
    /// <paramref name="today"/>: there are no projected balances or holdings.</exception>
    public DateOnly Resolve(DateOnly today)
    {
        if (Date is { } day)
        {
            if (day > today) throw new ReportRequestException("asOf must be today or earlier.");
            return day;
        }
        return Preset switch
        {
            ReportAsOfPreset.EndOfLastMonth => new DateOnly(today.Year, today.Month, 1).AddDays(-1),
            ReportAsOfPreset.EndOfLastQuarter =>
                new DateOnly(today.Year, (today.Month - 1) / 3 * 3 + 1, 1).AddDays(-1),
            ReportAsOfPreset.EndOfLastYear => new DateOnly(today.Year - 1, 12, 31),
            _ => today,
        };
    }
}

/// <summary>The Net worth report's question.</summary>
/// <param name="Window">The range and its period (<see cref="ReportSpec.TimeBucket"/>: Day,
/// Month, Quarter or Year), as the one spec reader read them.</param>
/// <param name="AccountIds">The accounts it covers; null for every one.</param>
public sealed record NetWorthSpec(ReportSpec Window, IReadOnlyList<Guid>? AccountIds);

/// <summary>The Account balances report's question.</summary>
public sealed record BalancesSpec(Guid LedgerId, ReportAsOf AsOf, ReportGrouping Grouping, IReadOnlyList<Guid>? AccountIds);

/// <summary>The Portfolio report's question.</summary>
public sealed record PortfolioSpec(Guid LedgerId, ReportAsOf AsOf, ReportGrouping Grouping,
    IReadOnlyList<Guid>? AccountIds, IReadOnlyList<Guid>? SecurityIds);

/// <summary>The Asset allocation report's question.</summary>
public sealed record AllocationSpec(Guid LedgerId, ReportAsOf AsOf, ReportGrouping Grouping, IReadOnlyList<Guid>? AccountIds);

/// <summary>The Capital gains report's question.</summary>
/// <param name="Window">The range, as the one spec reader read it. Its
/// <see cref="ReportSpec.TimeBucket"/> is the core's reading; <paramref name="Bucket"/> is
/// the report's.</param>
/// <param name="Bucket">None, Month, Quarter or Year: None when the spec names none.</param>
public sealed record GainsSpec(ReportSpec Window, ReportGrouping Grouping, ReportTimeBucket Bucket,
    IReadOnlyList<Guid>? AccountIds, IReadOnlyList<Guid>? SecurityIds, IReadOnlyList<ReportTaxTreatment>? TaxTreatments);

/// <summary>The Investment income report's question.</summary>
/// <param name="Window">The range, as the one spec reader read it. Its
/// <see cref="ReportSpec.TimeBucket"/> is the core's reading; <paramref name="Bucket"/> is
/// the report's.</param>
/// <param name="Bucket">None, Month, Quarter or Year: None when the spec names none.</param>
public sealed record IncomeSpec(ReportSpec Window, ReportGrouping Grouping, ReportTimeBucket Bucket,
    IReadOnlyList<Guid>? AccountIds, IReadOnlyList<Guid>? SecurityIds);

/// <summary>The Holdings performance report's question: the Returns report's window and
/// interval, the accounts and securities it is filtered to, and the benchmark it is compared
/// with. Which holdings a chart draws is not part of it: the report always returns every
/// holding's line.</summary>
/// <param name="Window">The range, as the Returns report reads one (since inception unless the
/// keys name a window), its <see cref="ReportSpec.TimeBucket"/> the interval.</param>
/// <param name="Interval">Month, Quarter or Year: the period ends the series is read at.</param>
/// <param name="Benchmark">A benchmark symbol as named, not yet checked against the ledger's
/// symbols or the symbol shape; null when none.</param>
/// <param name="ShowInactive">False when the spec hides securities whose <c>IsActive</c> flag is
/// false (the <c>showInactive</c> key, ADR-0127); true, the default, when the key is absent or
/// true. The default is computed, never stored.</param>
public sealed record HoldingsPerformanceSpec(ReportSpec Window, ReportTimeBucket Interval,
    IReadOnlyList<Guid>? AccountIds, IReadOnlyList<Guid>? SecurityIds, string? Benchmark,
    bool ShowInactive = true);

/// <summary>The Loan schedule report's question.</summary>
/// <param name="LoanAccountId">The loan; null for the ledger's first loan account by name.</param>
public sealed record LoanScheduleSpec(Guid LedgerId, Guid? LoanAccountId);
