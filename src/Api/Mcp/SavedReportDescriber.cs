using System.Globalization;

using Coffer.Api.Contracts;
using Coffer.Domain.Money;

namespace Coffer.Api.Mcp;

/// <summary>
/// What a saved report asks, in the words its card on the Reports page uses: the SPA's
/// describers (<c>describeSpec.ts</c>, <c>RangePicker</c>'s <c>describeRange</c>, the As of
/// picker's <c>asOfPhrase</c>) said again on the server, so a model names a report the way
/// its reader sees it. "Expenses · in Category A · by category · monthly · last 12 months";
/// "Portfolio · Brokerage and Retirement Account · by security · as of end of last month
/// (2026-10-31)".
/// </summary>
/// <remarks>
/// <para>The same phrases in the same order, with one difference: an amount bound is the
/// number at the currency's places followed by the ledger's currency code, where the browser
/// prints it with its locale's currency symbol, which the server has no locale to
/// choose. A ledger that holds several currencies prints the bare number, as the browser
/// does.</para>
/// <para>Names are the ledger's own, read whole (closed accounts and categories among
/// them), so an id the ledger no longer has reads "a category that no longer exists".</para>
/// </remarks>
internal static class SavedReportDescriber
{
    /// <summary>What <paramref name="question"/> asks, as its card says it.</summary>
    /// <param name="today">The day an As of preset resolves on, named beside it ("as of end
    /// of last month (2026-10-31)"): the caller's today, or the server's UTC date where no
    /// caller sends one (<c>ScheduledBoundary.Today</c>). Without it a preset is said by
    /// its name alone.</param>
    public static string Describe(SavedReportQuestion question, SavedReportNames names, DateOnly? today = null)
    {
        ArgumentNullException.ThrowIfNull(question);
        ArgumentNullException.ThrowIfNull(names);
        return question.Kind switch
        {
            SavedReportQuestion.Returns => DescribeReturns(question, names),
            SavedReportQuestion.Transactions => DescribeTransactions(question, names),
            SavedReportQuestion.NetWorth when question.NetWorthSpec is { } s =>
                Join("Net worth", Listed(s.AccountIds, names.Account, Account), BucketWord(s.Window.TimeBucket),
                    RangeInSentence(s.Window, returns: false)),
            SavedReportQuestion.Balances when question.BalancesSpec is { } s =>
                Join("Account balances", Listed(s.AccountIds, names.Account, Account), By(s.Grouping),
                    AsOfPhrase(s.AsOf, today)),
            SavedReportQuestion.Portfolio when question.PortfolioSpec is { } s =>
                Join("Portfolio", Listed(s.AccountIds, names.Account, Account),
                    Listed(s.SecurityIds, names.Security, Security), By(s.Grouping), AsOfPhrase(s.AsOf, today)),
            SavedReportQuestion.Allocation when question.AllocationSpec is { } s =>
                Join("Asset allocation", Listed(s.AccountIds, names.Account, Account), By(s.Grouping),
                    AsOfPhrase(s.AsOf, today)),
            SavedReportQuestion.Gains when question.GainsSpec is { } s =>
                Join("Capital gains", TaxTreatments(s.TaxTreatments), Listed(s.AccountIds, names.Account, Account),
                    Listed(s.SecurityIds, names.Security, Security), By(s.Grouping), PeriodWord(s.Bucket),
                    RangeInSentence(s.Window, returns: false)),
            SavedReportQuestion.InvestmentIncome when question.IncomeSpec is { } s =>
                Join("Investment income", Listed(s.AccountIds, names.Account, Account),
                    Listed(s.SecurityIds, names.Security, Security), By(s.Grouping), PeriodWord(s.Bucket),
                    RangeInSentence(s.Window, returns: false)),
            SavedReportQuestion.LoanSchedule when question.LoanSpec is { } s =>
                Join("Loan schedule",
                    s.LoanAccountId is { } loan ? names.Account(loan) ?? GoneWords(1, Account) : null),
            SavedReportQuestion.HoldingsPerformance when question.HoldingsSpec is { } s =>
                Join("Holdings performance", Listed(s.AccountIds, names.Account, Account),
                    Listed(s.SecurityIds, names.Security, Security), BucketWord(s.Interval),
                    RangeInSentence(s.Window, returns: true), s.Benchmark is { } benchmark ? $"vs {benchmark}" : null,
                    s.ShowInactive ? null : "inactive securities hidden"),
            _ => DescribeAggregation(question.Spec, names),
        };
    }

    // ---- The seven kinds of ADR-0118: the SPA's describeSpec said again. ----

    /// <summary>The parts that are there, joined as a card joins them.</summary>
    private static string Join(params string?[] parts) => string.Join(" · ", parts.OfType<string>());

    /// <summary>A grouping as the Group by control names it, lower case: "by asset class".</summary>
    private static string By(ReportGrouping grouping) => "by " + grouping switch
    {
        ReportGrouping.AssetClass => "asset class",
        ReportGrouping.TaxTreatment => "tax treatment",
        _ => grouping.ToString().ToLowerInvariant(),
    };

    /// <summary>The period of Capital gains or Investment income as an adverb; none for None.</summary>
    private static string? PeriodWord(ReportTimeBucket bucket) =>
        bucket == ReportTimeBucket.None ? null : BucketWord(bucket);

    /// <summary>
    /// An As of as the card says it: "as of today", a preset with the day it resolves to
    /// on <paramref name="today"/> ("as of end of last month (2026-10-31)"), or the fixed day
    /// ("as of 2026-10-31"). With no today, a preset by its name alone.
    /// </summary>
    private static string AsOfPhrase(ReportAsOf asOf, DateOnly? today)
    {
        if (asOf.Date is { } day) return $"as of {Day(day)}";
        var preset = asOf.Preset ?? ReportAsOfPreset.Today;
        var name = preset switch
        {
            ReportAsOfPreset.EndOfLastMonth => "end of last month",
            ReportAsOfPreset.EndOfLastQuarter => "end of last quarter",
            ReportAsOfPreset.EndOfLastYear => "end of last year",
            _ => null,
        };
        if (name is null) return "as of today";
        return today is { } on ? $"as of {name} ({Day(asOf.Resolve(on))})" : $"as of {name}";
    }

    /// <summary>The tax treatments a Capital gains report keeps, in the filter's fixed order:
    /// "taxable accounts", "taxable or tax-deferred accounts"; none when it keeps every one.</summary>
    private static string? TaxTreatments(IReadOnlyList<ReportTaxTreatment>? treatments)
    {
        if (treatments is not { Count: > 0 }) return null;
        var words = Enum.GetValues<ReportTaxTreatment>()
            .Where(treatments.Contains)
            .Select(t => t switch
            {
                ReportTaxTreatment.Taxable => "taxable",
                ReportTaxTreatment.TaxDeferred => "tax-deferred",
                ReportTaxTreatment.TaxFree => "tax-free",
                ReportTaxTreatment.Other => "other",
                _ => "unset",
            })
            .ToList();
        return AnyOf(words) + " accounts";
    }

    /// <summary>
    /// The things a report covers, named and joined with "and": "A", "A and B", "A, B and
    /// C". An id the ledger no longer has is said as one, after the names ("A and an account
    /// that no longer exists", "2 securities that no longer exist"); none when the list is
    /// empty.
    /// </summary>
    private static string? Listed(IReadOnlyList<Guid>? ids, Func<Guid, string?> nameOf, Noun noun)
    {
        if (ids is not { Count: > 0 }) return null;
        var named = ids.Select(nameOf).ToList();
        var found = named.OfType<string>().ToList();
        var gone = named.Count - found.Count;
        return AllOf(gone == 0 ? found : [.. found, GoneWords(gone, noun)]);
    }

    /// <summary>"an account that no longer exists", "2 accounts that no longer exist".</summary>
    private static string GoneWords(int count, Noun noun) =>
        count == 1 ? $"{noun.A} {noun.One} that no longer exists" : $"{count} {noun.Many} that no longer exist";

    /// <summary>"A and B", and "A, B and C": every one of the things a report covers.</summary>
    private static string AllOf(IReadOnlyList<string> values) =>
        values.Count <= 1
            ? string.Concat(values)
            : $"{string.Join(", ", values.Take(values.Count - 1))} and {values[^1]}";

    /// <summary>The measure as the report's controls name it: Expenses, not Spending; Both,
    /// not Net.</summary>
    private static string MeasureLabel(ReportMeasure measure) => measure switch
    {
        ReportMeasure.Spending => "Expenses",
        ReportMeasure.Income => "Income",
        _ => "Both",
    };

    /// <summary>The grouping as a reader names it: only a category kind needs words.</summary>
    private static string GroupLabel(ReportGroupBy groupBy) =>
        groupBy == ReportGroupBy.CategoryKind ? "Income vs expense" : groupBy.ToString();

    /// <summary>The period as an adverb.</summary>
    private static string BucketWord(ReportTimeBucket bucket) => bucket switch
    {
        ReportTimeBucket.Day => "daily",
        ReportTimeBucket.Month => "monthly",
        ReportTimeBucket.Quarter => "quarterly",
        _ => "yearly",
    };

    private static string DescribeAggregation(ReportSpec spec, SavedReportNames names)
    {
        List<string> parts = [MeasureLabel(spec.Measure), .. Filters(spec, names)];
        parts.Add($"by {GroupLabel(spec.GroupBy).ToLowerInvariant()}");
        if (spec.TimeBucket != ReportTimeBucket.None) parts.Add(BucketWord(spec.TimeBucket));
        parts.AddRange(RangeParts(spec));
        if (spec.Compare is { } compare)
            parts.Add(compare == ReportCompare.PreviousPeriod ? "vs previous period" : "vs previous year");
        return string.Join(" · ", parts);
    }

    /// <summary>A Transactions report: its kinds ("Every transaction" with none picked, which
    /// takes in adjustments too), its filters, its range and date basis.</summary>
    private static string DescribeTransactions(SavedReportQuestion question, SavedReportNames names)
    {
        var kinds = question.Kinds ?? [];
        var words = new[] { ReportLineKind.Expense, ReportLineKind.Income, ReportLineKind.Transfer }
            .Where(kinds.Contains)
            .Select(k => k switch
            {
                ReportLineKind.Expense => "expenses",
                ReportLineKind.Income => "income",
                _ => "transfers",
            })
            .ToList();
        var lead = words.Count switch
        {
            0 => "Every transaction",
            1 => words[0],
            _ => $"{string.Join(", ", words.Take(words.Count - 1))} and {words[^1]}",
        };
        var first = char.ToUpperInvariant(lead[0]) + lead[1..];
        return string.Join(" · ", [first, .. Filters(question.Spec, names), .. RangeParts(question.Spec)]);
    }

    /// <summary>A Returns report: the accounts it follows, its interval, its range, and its
    /// benchmark wherever one is compared (not on the Gain chart, which draws none).</summary>
    private static string DescribeReturns(SavedReportQuestion question, SavedReportNames names)
    {
        var gain = !question.AsTable && question.ShowsGain;
        return Join(
            "Returns",
            Listed(question.AccountIds, names.Account, Account),
            BucketWord(question.Spec.TimeBucket),
            RangeInSentence(question.Spec, returns: true),
            question.Benchmark is { } benchmark && !gain ? $"vs {benchmark}" : null);
    }

    /// <summary>
    /// What a spec's filters narrow it to, one phrase each: the categories, the accounts,
    /// the payees, the tags, the amount, the text and the cleared status. A category reads
    /// by its whole path joined with "/" ("in Category A/Category A1"), as the card does.
    /// </summary>
    private static IEnumerable<string> Filters(ReportSpec spec, SavedReportNames names)
    {
        List<string?> parts =
        [
            IdPhrase(spec.CategoryIds, names.CategoryPath, "in", Category),
            IdPhrase(spec.AccountIds, names.Account, "from", Account),
        ];

        var payees = spec.Payees ?? [];
        if (payees.Count > 0) parts.Add($"payee {AnyOf(spec.NoPayee ? [.. payees, "no payee"] : payees)}");
        else if (spec.NoPayee) parts.Add("no payee");

        var tags = IdPhrase(spec.TagIds, names.Tag, "tagged", Tag);
        if (tags is not null) parts.Add(spec.Untagged ? $"{tags} or untagged" : tags);
        else if (spec.Untagged) parts.Add("untagged");

        var currency = names.AmountCurrency;
        if (spec.MinAmount is { } min && spec.MaxAmount is { } max)
            parts.Add($"amount {AmountText(min, currency)} to {AmountText(max, currency)}");
        else if (spec.MinAmount is { } atLeast)
            parts.Add($"amount {AmountText(atLeast, currency)} or more");
        else if (spec.MaxAmount is { } atMost)
            parts.Add($"amount up to {AmountText(atMost, currency)}");

        if (spec.Text is { Length: > 0 } text) parts.Add($"matching \"{text}\"");
        if (spec.Cleared is { } cleared) parts.Add(cleared == ReportCleared.Cleared ? "cleared" : "not cleared");
        return parts.OfType<string>();
    }

    /// <summary>A thing a list filter can name, in the words its phrase needs.</summary>
    private sealed record Noun(string A, string One, string Many);

    private static readonly Noun Account = new("an", "account", "accounts");
    private static readonly Noun Category = new("a", "category", "categories");
    private static readonly Noun Tag = new("a", "tag", "tags");
    private static readonly Noun Security = new("a", "security", "securities");

    /// <summary>
    /// A list filter on ids, as a phrase: "from Account A or Account B". An id the ledger no
    /// longer has is said as one ("in Category A or a category that no longer exists"), and a
    /// filter of nothing but those says it is filtered on what is gone.
    /// </summary>
    private static string? IdPhrase(IReadOnlyList<Guid>? ids, Func<Guid, string?> nameOf, string lead, Noun noun)
    {
        if (ids is not { Count: > 0 }) return null;
        var named = ids.Select(nameOf).ToList();
        var found = named.OfType<string>().ToList();
        var gone = named.Count - found.Count;
        var goneWords = gone switch
        {
            0 => null,
            1 => $"{noun.A} {noun.One} that no longer exists",
            _ => $"{gone} {noun.Many} that no longer exist",
        };
        if (found.Count == 0) return $"filtered on {goneWords}";
        return $"{lead} {AnyOf(goneWords is null ? found : [.. found, goneWords])}";
    }

    /// <summary>"A or B", and "A, B or C": the values of one filter, any of which matches.</summary>
    private static string AnyOf(IReadOnlyList<string> values) =>
        values.Count <= 1
            ? string.Concat(values)
            : $"{string.Join(", ", values.Take(values.Count - 1))} or {values[^1]}";

    /// <summary>A bound in the ledger's currency, at its places, or the bare number when the
    /// ledger holds several currencies.</summary>
    private static string AmountText(decimal amount, string? currency)
    {
        if (currency is null) return amount.ToString("G29", CultureInfo.InvariantCulture);
        var places = CurrencyMinorUnits.PlacesOf(currency);
        var rounded = CurrencyMinorUnits.RoundAwayFromZero(amount, currency);
        return rounded.ToString("N" + places.ToString(CultureInfo.InvariantCulture), CultureInfo.InvariantCulture)
               + " " + currency;
    }

    /// <summary>The range, then what it is read by when that is not the posted date
    /// (ADR-0116).</summary>
    private static IEnumerable<string> RangeParts(ReportSpec spec)
    {
        yield return RangeInSentence(spec, returns: false);
        if (spec.DateBasis == ReportDateBasis.Tax) yield return "by tax date";
    }

    /// <summary>A report's range inside a sentence: its name with the first letter lowered,
    /// the only capital a preset's name has, so a period keeps its case ("2026-Q3").</summary>
    private static string RangeInSentence(ReportSpec spec, bool returns)
    {
        var words = DescribeRange(spec, returns);
        return char.ToLowerInvariant(words[0]) + words[1..];
    }

    /// <summary>The range picker's presets: a sliding window that is one reads by its name.</summary>
    private static readonly (string Label, int Count, ReportWindowUnit Unit, bool Aligned, bool Complete)[] Presets =
    [
        ("Last 30 days", 30, ReportWindowUnit.Day, false, false),
        ("Month to date", 1, ReportWindowUnit.Month, true, false),
        ("Last 3 months", 3, ReportWindowUnit.Month, true, false),
        ("Quarter to date", 1, ReportWindowUnit.Quarter, true, false),
        ("Last 12 months", 12, ReportWindowUnit.Month, true, false),
        ("Year to date", 1, ReportWindowUnit.Year, true, false),
        ("Last 3 years", 3, ReportWindowUnit.Year, true, false),
        ("Last 5 years", 5, ReportWindowUnit.Year, true, false),
        ("Last 10 years", 10, ReportWindowUnit.Year, true, false),
        ("Last month", 1, ReportWindowUnit.Month, true, true),
        ("Last quarter", 1, ReportWindowUnit.Quarter, true, true),
        ("Last year", 1, ReportWindowUnit.Year, true, true),
    ];

    /// <summary>
    /// The range as the range control names it: a preset by its name; any other sliding
    /// window by what it is; a fixed range as the whole year, quarter or month it is, else
    /// by its first and last day (the stored end is exclusive, so the last day is the one
    /// before it).
    /// </summary>
    private static string DescribeRange(ReportSpec spec, bool returns)
    {
        if (spec.DateMode == ReportDateMode.Sliding)
        {
            var complete = spec.WindowAlignToPeriod && spec.WindowComplete;
            foreach (var preset in Presets)
                if (preset.Count == spec.WindowCount && preset.Unit == spec.WindowUnit
                    && preset.Aligned == spec.WindowAlignToPeriod && preset.Complete == complete)
                    return preset.Label;
            return DescribeSliding(spec.WindowCount ?? 1, spec.WindowUnit, spec.WindowAlignToPeriod, complete);
        }

        // Returns has no "all time": its open window starts at the first invested point.
        if (spec.FromUtc is null && spec.ToUtc is null) return returns ? "Since inception" : "All time";
        if (spec.FromUtc is { } start && spec.ToUtc is { } end && WholePeriod(start, end) is { } period) return period;
        var from = spec.FromUtc is { } f ? Day(f) : "…";
        var to = spec.ToUtc is { } t ? LastDayIncluded(t) : "…";
        return $"{from} → {to}";
    }

    /// <summary>
    /// A sliding window that is no preset, in the presets' own words. Aligned, N whole
    /// periods to date ("Last 6 months", one is "Month to date"); rolling, N periods back
    /// to the day ("Last 6 months (to the day)"); complete, N whole periods before the
    /// current one ("Last 3 complete months"). In days aligned and rolling are one window.
    /// </summary>
    private static string DescribeSliding(int count, ReportWindowUnit unit, bool aligned, bool complete)
    {
        var word = unit.ToString().ToLowerInvariant();
        if (complete)
        {
            if (unit == ReportWindowUnit.Day) return count == 1 ? "Yesterday" : $"Last {count} days before today";
            return count == 1 ? $"Last {word}" : $"Last {count} complete {word}s";
        }
        if (unit == ReportWindowUnit.Day) return count == 1 ? "Today" : $"Last {count} days";
        if (aligned) return count == 1 ? $"{unit} to date" : $"Last {count} {word}s";
        return $"Last {count} {word}{(count == 1 ? "" : "s")} (to the day)";
    }

    /// <summary>A fixed range that is one whole calendar year, quarter or month, named as
    /// that period (<c>2025</c>, <c>2025-Q3</c>, <c>2025-03</c>), or null.</summary>
    private static string? WholePeriod(DateTime from, DateTime to)
    {
        if (from is not { Day: 1, TimeOfDay.Ticks: 0 }) return null;
        var y = from.Year.ToString("D4", CultureInfo.InvariantCulture);
        if (from.Month == 1 && to == from.AddYears(1)) return y;
        if ((from.Month - 1) % 3 == 0 && to == from.AddMonths(3)) return $"{y}-Q{((from.Month - 1) / 3) + 1}";
        return to == from.AddMonths(1) ? $"{y}-{from.Month:D2}" : null;
    }

    private static string Day(DateTime at) => at.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static string Day(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>The last day an exclusive end includes: the day before it. An end on the
    /// first day there is has no day before it, and is shown as itself.</summary>
    private static string LastDayIncluded(DateTime end) =>
        end.Date == DateTime.MinValue.Date ? Day(end) : Day(end.Date.AddDays(-1));
}

/// <summary>
/// The ledger's names a describer reads a spec's ids by, and the currency an amount bound
/// prints in (<see cref="SavedReportDescriber"/>).
/// </summary>
internal sealed class SavedReportNames
{
    private readonly IReadOnlyDictionary<Guid, AccountSummary> _accounts;
    private readonly IReadOnlyDictionary<Guid, string> _tags;
    private readonly IReadOnlyDictionary<Guid, string> _securities;

    /// <param name="securities">The ledger's securities by id and name, inactive ones
    /// too, for a report that filters on securities; none when no report does.</param>
    public SavedReportNames(
        IReadOnlyList<AccountSummary> accounts, IReadOnlyList<TagDto> tags, string? reportingCurrency,
        IReadOnlyList<(Guid Id, string Name)>? securities = null)
    {
        ArgumentNullException.ThrowIfNull(accounts);
        ArgumentNullException.ThrowIfNull(tags);
        _accounts = accounts.ToDictionary(a => a.Id);
        _tags = tags.ToDictionary(t => t.Id, t => t.Name);
        _securities = (securities ?? []).ToDictionary(s => s.Id, s => s.Name);
        // A category holds no money of its own, so its currency does not count.
        AmountCurrency = reportingCurrency is not null
                         && accounts.All(a => a.AccountType == "category" || a.CurrencyCode == reportingCurrency)
            ? reportingCurrency
            : null;
    }

    /// <summary>The currency every account that holds money is in, the ledger's; null when
    /// they hold several, since a bound is compared with each posting in its own.</summary>
    public string? AmountCurrency { get; }

    /// <summary>A real account by its name; null for an id that names none.</summary>
    public string? Account(Guid id) =>
        _accounts.TryGetValue(id, out var a) && a.AccountType != "category" ? a.Name : null;

    /// <summary>A category by its whole path, top level first, joined by
    /// <see cref="PathSeparator"/>; null for an id that names none.</summary>
    public string? CategoryPath(Guid id)
    {
        if (!_accounts.TryGetValue(id, out var at) || at.AccountType != "category") return null;
        var parts = new List<string>();
        var seen = new HashSet<Guid>();
        while (at is not null && seen.Add(at.Id))
        {
            parts.Insert(0, at.Name);
            at = at.ParentId is { } parent && _accounts.TryGetValue(parent, out var up) ? up : null;
        }
        return string.Join(PathSeparator, parts);
    }

    /// <summary>What joins a category's names into its path: the SPA's
    /// <c>PATH_SEPARATOR</c>, which its describer, chips, tables and drill panel use.</summary>
    internal const string PathSeparator = "/";

    /// <summary>A tag by its name; null for an id that names none.</summary>
    public string? Tag(Guid id) => _tags.TryGetValue(id, out var name) ? name : null;

    /// <summary>A security by its name; null for an id that names none.</summary>
    public string? Security(Guid id) => _securities.TryGetValue(id, out var name) ? name : null;
}
