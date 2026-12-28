using Coffer.Api.Contracts;

namespace Coffer.Api.Endpoints;

/// <summary>
/// Each report kind's own keys (ADR-0118): the part of a spec the one spec reader
/// (<see cref="ReportsEndpoints.ReadSpec(Guid, Microsoft.AspNetCore.Http.IQueryCollection, out ReportSpec?)"/>)
/// does not read, read from the same values after it.
/// </summary>
/// <remarks>
/// <para>Every endpoint of a kind reads its request here with <c>name =&gt; q[name]</c>,
/// and a saved report's spec is read here with <see cref="ReportsEndpoints.StoredValues"/>,
/// so a request, a saved report run anywhere, its save validation and its description
/// read one question.</para>
/// <para>An absent key takes the kind's one default, the one the SPA fills in. A value
/// is read by its name in any case and never by a number (<see cref="ReportsEndpoints.TryName{T}"/>);
/// a value the kind does not offer is refused, never defaulted; a key that holds one value
/// given more than once is refused, as the one reader refuses its own. A key the kind does
/// not read is inert. Each method returns a message for the caller when a key cannot be
/// read, with the spec null; or null, with the spec.</para>
/// </remarks>
internal static class ReportKindSpecReader
{
    private static readonly ReportGrouping[] BalancesGroupings = [ReportGrouping.Type, ReportGrouping.Folder];
    private static readonly ReportGrouping[] PortfolioGroupings = [ReportGrouping.Security, ReportGrouping.Account];
    private static readonly ReportGrouping[] AllocationGroupings =
    [
        ReportGrouping.AssetClass, ReportGrouping.Region, ReportGrouping.Vehicle, ReportGrouping.Security,
        ReportGrouping.Account,
    ];
    private static readonly ReportGrouping[] GainsGroupings =
        [ReportGrouping.Security, ReportGrouping.Account, ReportGrouping.TaxTreatment];
    private static readonly ReportGrouping[] IncomeGroupings =
        [ReportGrouping.Category, ReportGrouping.Security, ReportGrouping.Account];

    /// <summary>The periods Capital gains and Investment income offer: none, or a calendar
    /// period no shorter than a month.</summary>
    private static readonly ReportTimeBucket[] InvestmentBuckets =
        [ReportTimeBucket.None, ReportTimeBucket.Month, ReportTimeBucket.Quarter, ReportTimeBucket.Year];

    /// <summary>
    /// The Net worth report: the one reader's range and period, which must be a period
    /// (Day, Month, Quarter or Year; the core's Month when absent), and the accounts.
    /// </summary>
    /// <remarks>A fixed range with no start is refused (<c>from must be given: …</c>): a
    /// net-worth series has a point at the end of each period from its start, and would have
    /// to invent one.</remarks>
    internal static string? ReadNetWorth(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out NetWorthSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        spec = null;
        if (core.TimeBucket == ReportTimeBucket.None) return ReportsEndpoints.Problem("bucket", "Day, Month, Quarter or Year");
        // Led by its key, as every spec refusal is: saving a report puts "spec." before it.
        if (core.DateMode != ReportDateMode.Sliding && core.FromUtc is null)
            return "from must be given: Net worth needs a range with a start.";

        spec = new NetWorthSpec(core, core.AccountIds);
        return null;
    }

    /// <summary>The Account balances report: as of (today), grouping (Type or Folder; Type)
    /// and the accounts.</summary>
    internal static string? ReadBalances(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out BalancesSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        spec = null;
        if (Once(values, "asOf", "grouping") is { } twice) return twice;
        if (ReadAsOf(values, out var asOf) is { } badAsOf) return badAsOf;
        if (ReadGrouping(values, BalancesGroupings, ReportGrouping.Type, out var grouping) is { } badGrouping)
            return badGrouping;

        spec = new BalancesSpec(core.LedgerId, asOf, grouping, core.AccountIds);
        return null;
    }

    /// <summary>The Portfolio report: as of (today), grouping (Security or Account;
    /// Security), the accounts and the securities.</summary>
    internal static string? ReadPortfolio(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out PortfolioSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        spec = null;
        if (Once(values, "asOf", "grouping") is { } twice) return twice;
        if (ReadAsOf(values, out var asOf) is { } badAsOf) return badAsOf;
        if (ReadGrouping(values, PortfolioGroupings, ReportGrouping.Security, out var grouping) is { } badGrouping)
            return badGrouping;
        if (ReadSecurityIds(values, out var securityIds) is { } badSecurities) return badSecurities;

        spec = new PortfolioSpec(core.LedgerId, asOf, grouping, core.AccountIds, securityIds);
        return null;
    }

    /// <summary>The Asset allocation report: as of (today), grouping (AssetClass, Region,
    /// Vehicle, Security or Account; AssetClass) and the accounts.</summary>
    internal static string? ReadAllocation(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out AllocationSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        spec = null;
        if (Once(values, "asOf", "grouping") is { } twice) return twice;
        if (ReadAsOf(values, out var asOf) is { } badAsOf) return badAsOf;
        if (ReadGrouping(values, AllocationGroupings, ReportGrouping.AssetClass, out var grouping) is { } badGrouping)
            return badGrouping;

        spec = new AllocationSpec(core.LedgerId, asOf, grouping, core.AccountIds);
        return null;
    }

    /// <summary>The Capital gains report: the one reader's range, grouping (Security,
    /// Account or TaxTreatment; Security), period (None, Month, Quarter or Year; None), the
    /// accounts, the securities and the tax treatments.</summary>
    internal static string? ReadGains(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out GainsSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        spec = null;
        if (Once(values, "grouping") is { } twice) return twice;
        if (ReadGrouping(values, GainsGroupings, ReportGrouping.Security, out var grouping) is { } badGrouping)
            return badGrouping;
        if (ReadInvestmentBucket(core, values, out var bucket) is { } badBucket) return badBucket;
        if (ReadSecurityIds(values, out var securityIds) is { } badSecurities) return badSecurities;
        if (ReadTaxTreatments(values, out var taxTreatments) is { } badTreatments) return badTreatments;

        spec = new GainsSpec(core, grouping, bucket, core.AccountIds, securityIds, taxTreatments);
        return null;
    }

    /// <summary>The Investment income report: the one reader's range, grouping (Category,
    /// Security or Account; Category), period (None, Month, Quarter or Year; None), the
    /// accounts and the securities.</summary>
    internal static string? ReadIncome(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out IncomeSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        spec = null;
        if (Once(values, "grouping") is { } twice) return twice;
        if (ReadGrouping(values, IncomeGroupings, ReportGrouping.Category, out var grouping) is { } badGrouping)
            return badGrouping;
        if (ReadInvestmentBucket(core, values, out var bucket) is { } badBucket) return badBucket;
        if (ReadSecurityIds(values, out var securityIds) is { } badSecurities) return badSecurities;

        spec = new IncomeSpec(core, grouping, bucket, core.AccountIds, securityIds);
        return null;
    }

    /// <summary>
    /// The Holdings performance report: the Returns report's window (since inception unless
    /// the keys name one), its interval (Month, Quarter or Year: <c>interval</c> when given,
    /// else the spec's <c>bucket</c> when that is Quarter or Year, else Month), the accounts
    /// as the Returns report reads them, the securities, the benchmark symbol as named, and
    /// <c>showInactive</c> (true when absent; only <c>false</c> hides inactive securities, ADR-0127).
    /// </summary>
    /// <remarks>Which holdings a chart draws is a reader's choice in the browser and is no key
    /// here. A key the report does not read is inert.</remarks>
    internal static string? ReadHoldingsPerformance(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out HoldingsPerformanceSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        spec = null;
        if (Once(values, "interval", "benchmark", "showInactive") is { } twice) return twice;
        if (ReadReturnsAccounts(core, values, out var accountIds, out _) is { } badAccounts) return badAccounts;
        if (ReadSecurityIds(values, out var securityIds) is { } badSecurities) return badSecurities;

        // showInactive: absent or empty shows them (as the benchmark key reads empty); the
        // words true and false are the only others, exactly as written (a JSON boolean reads as
        // those words), so the browser and every other reader see the same spec.
        var showInactive = true;
        var shownWord = One(values, "showInactive");
        if (!string.IsNullOrEmpty(shownWord))
        {
            if (shownWord == "true") showInactive = true;
            else if (shownWord == "false") showInactive = false;
            else return ReportsEndpoints.Problem("showInactive", "true or false");
        }

        var interval = core.TimeBucket is ReportTimeBucket.Quarter or ReportTimeBucket.Year
            ? core.TimeBucket
            : ReportTimeBucket.Month;
        if (!string.IsNullOrEmpty(One(values, "interval")))
        {
            if (!ReportsEndpoints.TryName(One(values, "interval"), out ReportTimeBucket? asked)
                || asked is not (ReportTimeBucket.Month or ReportTimeBucket.Quarter or ReportTimeBucket.Year))
                return ReportsEndpoints.Problem("interval", "Month, Quarter or Year");
            interval = asked.Value;
        }

        var benchmark = One(values, "benchmark");
        spec = new HoldingsPerformanceSpec(
            ReportsEndpoints.ReturnsWindow(core, values, interval), interval, accountIds, securityIds,
            string.IsNullOrEmpty(benchmark) ? null : benchmark, showInactive);
        return null;
    }

    /// <summary>The Loan schedule report: the loan account, or none for the ledger's first
    /// loan by name.</summary>
    internal static string? ReadLoanSchedule(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out LoanScheduleSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        spec = null;
        if (Once(values, "loanAccountId") is { } twice) return twice;
        if (!ReportsEndpoints.TryGuid(One(values, "loanAccountId"), out var loanAccountId))
            return ReportsEndpoints.Problem("loanAccountId", "a GUID");

        spec = new LoanScheduleSpec(core.LedgerId, loanAccountId);
        return null;
    }

    /// <summary>
    /// The Returns report's accounts: <c>accountIds</c> (none is every brokerage) and
    /// <c>showEachAccount</c>, a line per account beside the combined one (off when absent).
    /// </summary>
    /// <remarks>
    /// <para>The keys they replace are still read, never written (the <c>tagId</c>
    /// precedent): with no <c>accountIds</c>, a legacy <c>accountId</c> reads as a list of
    /// one; with no <c>showEachAccount</c>, a legacy <c>includeAccounts</c> reads as it, but
    /// only with no <c>accountId</c>, whose line always stood alone. A request or a tab from
    /// before the change reads as it did; migration 308 rewrote the stored specs.</para>
    /// </remarks>
    internal static string? ReadReturnsAccounts(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values,
        out IReadOnlyList<Guid>? accountIds, out bool showEachAccount)
    {
        ArgumentNullException.ThrowIfNull(core);
        ArgumentNullException.ThrowIfNull(values);
        accountIds = null;
        showEachAccount = false;
        if (Once(values, "showEachAccount", "accountId", "includeAccounts") is { } twice) return twice;
        if (!ReportsEndpoints.TryGuid(One(values, "accountId"), out var legacyAccountId))
            return ReportsEndpoints.Problem("accountId", "a GUID");

        accountIds = core.AccountIds ?? (legacyAccountId is { } one ? [one] : null);
        showEachAccount = One(values, "showEachAccount") is { } each
            ? ReportsEndpoints.IsTrue(each)
            : legacyAccountId is null && One(values, "includeAccounts") is { } legacy && ReportsEndpoints.IsTrue(legacy);
        return null;
    }

    /// <summary>The one value a key holds; null when it holds none (or several, which
    /// <see cref="Once"/> refuses first).</summary>
    private static string? One(Func<string, IReadOnlyList<string?>> values, string key) =>
        values(key) is [var only] ? only : null;

    /// <summary>The refusal for the first of <paramref name="keys"/> given more than once,
    /// as the one reader words its own; null when each is given at most once.</summary>
    private static string? Once(Func<string, IReadOnlyList<string?>> values, params string[] keys)
    {
        foreach (var key in keys)
            if (values(key).Count > 1) return $"{key} must be given once.";
        return null;
    }

    /// <summary><c>asOf</c>: a preset by its name, or a <c>yyyy-MM-dd</c> day; today when
    /// absent. Whether a day is later than today is the report's to say, when it resolves
    /// it (<see cref="ReportAsOf.Resolve"/>): a saved report's fixed day is valid whenever
    /// it is read.</summary>
    private static string? ReadAsOf(Func<string, IReadOnlyList<string?>> values, out ReportAsOf asOf)
    {
        asOf = ReportAsOf.Today;
        var raw = One(values, "asOf");
        if (string.IsNullOrEmpty(raw)) return null;
        if (ReportsEndpoints.TryName(raw, out ReportAsOfPreset? preset) && preset is { } named)
        {
            asOf = new ReportAsOf(named, null);
            return null;
        }
        if (ReportsEndpoints.TryDay(raw.Trim(), out var day) && day is { } fixedDay)
        {
            asOf = new ReportAsOf(null, fixedDay);
            return null;
        }
        return ReportsEndpoints.Problem("asOf", "Today, EndOfLastMonth, EndOfLastQuarter, EndOfLastYear or a yyyy-MM-dd date");
    }

    /// <summary><c>grouping</c>: one of <paramref name="offered"/>, by name;
    /// <paramref name="fallback"/> when absent. Any other value, a grouping another kind
    /// offers included, is refused with the kind's own list.</summary>
    private static string? ReadGrouping(
        Func<string, IReadOnlyList<string?>> values, ReportGrouping[] offered, ReportGrouping fallback,
        out ReportGrouping grouping)
    {
        grouping = fallback;
        if (!ReportsEndpoints.TryName(One(values, "grouping"), out ReportGrouping? named)
            || (named is { } value && Array.IndexOf(offered, value) < 0))
            return ReportsEndpoints.Problem("grouping", Choices(offered));
        grouping = named ?? fallback;
        return null;
    }

    /// <summary>
    /// The period of Capital gains and Investment income: None, Month, Quarter or Year, and
    /// None when the spec names none. The one reader reads an absent <c>bucket</c> as its
    /// Month, so the key is looked at again to tell absent from named, as
    /// <see cref="ReportsEndpoints.ReturnsWindow"/> tells a named mode.
    /// </summary>
    private static string? ReadInvestmentBucket(
        ReportSpec core, Func<string, IReadOnlyList<string?>> values, out ReportTimeBucket bucket)
    {
        bucket = ReportTimeBucket.None;
        if (string.IsNullOrEmpty(One(values, "bucket"))) return null;
        if (Array.IndexOf(InvestmentBuckets, core.TimeBucket) < 0)
            return ReportsEndpoints.Problem("bucket", Choices(InvestmentBuckets));
        bucket = core.TimeBucket;
        return null;
    }

    /// <summary><c>securityIds</c>: GUIDs, each once, in order, capped as the one reader caps
    /// its lists; null when none.</summary>
    private static string? ReadSecurityIds(Func<string, IReadOnlyList<string?>> values, out IReadOnlyList<Guid>? securityIds)
    {
        securityIds = null;
        var raw = values("securityIds");
        if (raw.Count > ReportsEndpoints.MaxSpecListLength)
            return ReportsEndpoints.Problem("securityIds", $"at most {ReportsEndpoints.MaxSpecListLength} GUIDs");
        if (!ReportsEndpoints.TryGuids(raw, out var ids)) return ReportsEndpoints.Problem("securityIds", "GUIDs");
        securityIds = ids.Count > 0 ? ids : null;
        return null;
    }

    /// <summary><c>taxTreatments</c>: treatments by name, each once, in order, capped as the
    /// one reader caps its lists; null when none.</summary>
    private static string? ReadTaxTreatments(
        Func<string, IReadOnlyList<string?>> values, out IReadOnlyList<ReportTaxTreatment>? taxTreatments)
    {
        taxTreatments = null;
        var raw = values("taxTreatments");
        if (raw.Count > ReportsEndpoints.MaxSpecListLength)
            return ReportsEndpoints.Problem("taxTreatments", $"at most {ReportsEndpoints.MaxSpecListLength} names");
        var read = new List<ReportTaxTreatment>();
        foreach (var r in raw)
        {
            if (!ReportsEndpoints.TryName(r, out ReportTaxTreatment? treatment))
                return ReportsEndpoints.Problem("taxTreatments", Choices(Enum.GetValues<ReportTaxTreatment>()));
            if (treatment is { } t && !read.Contains(t)) read.Add(t);
        }
        taxTreatments = read.Count > 0 ? read : null;
        return null;
    }

    /// <summary>Names as a message lists them: "A or B", "A, B or C".</summary>
    private static string Choices<T>(IReadOnlyList<T> names) where T : struct, Enum =>
        names.Count == 1
            ? names[0].ToString()
            : $"{string.Join(", ", names.Take(names.Count - 1))} or {names[^1]}";
}
