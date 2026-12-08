using System.Reflection;

using Coffer.Api.Db;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// Every place that picks the accounts a figure about the ledger's worth reads is listed,
/// and every place that totals net worth reads the flag that leaves an account out of it
/// (FU-113, ADR-0118).
/// </summary>
/// <remarks>
/// <para>The scan reads the API assembly's compiled code (the reader of
/// <see cref="AnnotationReaderCatalogTests"/>), so it sees the symbol itself, in a LINQ
/// expression, a lambda, a local function or an async method, attributed to the method a
/// person wrote. A place is any method that picks or classifies the ledger's accounts:
/// it calls <see cref="NetWorthScope.RealAccounts"/> or
/// <see cref="NetWorthScope.NetWorthAccounts"/>, reads
/// <see cref="AccountRow.CountsInNetWorth"/>, reads <see cref="AccountClassifier.AssetTypes"/>
/// or <see cref="AccountClassifier.LiabilityTypes"/> or calls
/// <see cref="AccountClassifier.Classify"/>, calls
/// <see cref="AccountsRepository.NotAHoldingsSibling"/>, or consumes the shared valuation
/// (<c>AccountsReportingRepository.ValuePointsAsync</c>), which values every real account
/// and leaves the choice to its reader.</para>
/// <para>Each place is in exactly one list: <see cref="NetWorthTotals"/>, which must pick
/// the accounts it sums through the predicate (call <see cref="NetWorthScope.NetWorthAccounts"/>
/// or <see cref="NetWorthScope.Counted{T}"/>; a total that projects the flag, or names the
/// accounts left out, and sums every account still fails); <see cref="CarriesTheFlag"/>,
/// which must read <c>CountsInNetWorth</c> off the account, the valuation's row or the
/// overview's row; or <see cref="NotNetWorth"/>, with the reason the flag does not apply. It
/// fails on an unlisted place, on a stale entry, on a net-worth total that does not pick
/// through the predicate, on a carrier that reads no flag, and on a scan that found too few
/// places to be reading the assembly. Removing the predicate's call from the overview's
/// totals or from the history's points fails it (mutation-checked, 2026-11-28).</para>
/// </remarks>
public sealed class NetWorthReaderCatalogTests
{
    /// <summary>
    /// The places that total net worth, assets or liabilities: each must pick the accounts it
    /// sums through the predicate, <see cref="NetWorthScope.NetWorthAccounts"/> or
    /// <c>NetWorthScope.Counted</c>. Reading the flag is not enough: a method that projects
    /// it (to carry it on, or to name the accounts left out) and sums every account reads it
    /// too.
    /// </summary>
    private static readonly Dictionary<string, string> NetWorthTotals = new(StringComparer.Ordinal)
    {
        ["OverviewRepository.ComputeAsync"] =
            "the overview's net worth, assets and liabilities (and the past-day comparison, and MCP net_worth's totals, which reuse it)",
        ["AccountsReportingRepository.SeriesAsync"] =
            "the net-worth history's points, the Net worth report's and MCP net_worth_history's: assets, liabilities and net worth of the counted accounts",
        ["AccountsReportingRepository.BalancesAsync"] =
            "the Account balances report's net worth and its list of accounts left out",
    };

    /// <summary>The places that carry the flag to a total without summing: each must read it.</summary>
    private static readonly Dictionary<string, string> CarriesTheFlag = new(StringComparer.Ordinal)
    {
        ["AccountsReportingRepository.ValuePointsAsync"] =
            "the shared valuation: values every real account at each instant and carries its flag",
        ["AccountsReportingRepository.NetWorthAsync"] =
            "MCP net_worth's breakdown, which names each account's flag beside the overview's totals",
    };

    /// <summary>The places that pick or classify accounts for something other than net worth.</summary>
    private static readonly Dictionary<string, string> NotNetWorth = new(StringComparer.Ordinal)
    {
        ["AppDbContext.OnModelCreating"] = "maps the column",
        ["AccountsRepository.ListByLedgerAsync"] =
            "the account catalog the sidebar and every picker list: a left-out account is still listed (and carries its flag for display)",
        ["AccountsRepository.UpdateAsync"] = "the editor's write of the flag itself",
        ["AccountsRepository.GetDetailAsync"] = "the editor's prefill of the flag",
        ["AccountsReportingRepository.ListAccountsAsync"] =
            "MCP list_accounts: the catalog, each account's class and flag for display",
        ["BalanceForecastRepository.GetAsync"] = "Cash ahead: money a reminder pays from, left-out accounts included (ADR-0118 D6)",
        ["RegisterRepository.GetLedgerPageAsync"] = "the register's ledger-wide entries: every account a person reads",
        ["ReportingRepository.ListTransactionsAsync"] = "the transaction listing's accounts a person reads: flows, not worth",
        ["ReportingRepository.ListedAsync"] = "the Transactions report's lines: flows, not worth",
        ["TagsRepository.ListWithUsageAsync"] = "the tag dictionary's usage counts",
    };

    [Fact]
    public void Every_reader_of_the_account_set_is_listed_and_every_net_worth_total_reads_the_flag()
    {
        var places = Places(typeof(AppDbContext).Assembly);
        var lists = new[] { NetWorthTotals.Keys, CarriesTheFlag.Keys, NotNetWorth.Keys };
        var overlap = lists.SelectMany(k => k).GroupBy(k => k, StringComparer.Ordinal).Where(g => g.Count() > 1).Select(g => g.Key);
        var problems = new List<string>(overlap.Select(k => $"{k}: listed in more than one list"));
        if (places.Count < 12) problems.Add($"found only {places.Count} places; the scan is not reading the assembly");
        foreach (var (place, symbols) in places.OrderBy(p => p.Key, StringComparer.Ordinal))
        {
            if (NetWorthTotals.ContainsKey(place))
            {
                if (!symbols.Any(IsCountedPick))
                    problems.Add($"{place} totals net worth but picks no counted accounts (call NetWorthScope.NetWorthAccounts or NetWorthScope.Counted): " +
                                 string.Join(", ", symbols.Order(StringComparer.Ordinal)));
            }
            else if (CarriesTheFlag.ContainsKey(place))
            {
                if (!symbols.Any(IsFlagRead))
                    problems.Add($"{place} carries the flag but reads none (read CountsInNetWorth): " +
                                 string.Join(", ", symbols.Order(StringComparer.Ordinal)));
            }
            else if (!NotNetWorth.ContainsKey(place))
            {
                problems.Add($"{place} picks or classifies accounts ({string.Join(", ", symbols.Where(IsTrigger).Order(StringComparer.Ordinal))}): " +
                             "list it in NetWorthTotals (and pick through the predicate), in CarriesTheFlag, or in NotNetWorth with its reason");
            }
        }
        problems.AddRange(lists.SelectMany(k => k)
            .Where(k => !places.ContainsKey(k))
            .Select(k => $"{k}: listed, but picks no accounts; remove the entry"));
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    [Fact]
    public void The_scan_finds_each_form_and_names_the_method_written()
    {
        var places = Places(typeof(Samples).Assembly)
            .Where(p => p.Key.StartsWith($"{nameof(NetWorthReaderCatalogTests)}.{nameof(Samples)}.", StringComparison.Ordinal))
            .ToDictionary(p => p.Key, p => p.Value);
        string Place(string method) => $"{nameof(NetWorthReaderCatalogTests)}.{nameof(Samples)}.{method}";

        Assert.Contains("AccountRow.CountsInNetWorth", places[Place(nameof(Samples.FlagInAnExpression))]);
        Assert.Contains("NetWorthScope.RealAccounts", places[Place(nameof(Samples.ScopeInAnAsyncMethodAsync))]);
        Assert.Contains("AccountClassifier.AssetTypes", places[Place(nameof(Samples.TypesInALambda))]);
        Assert.Contains("AccountsRepository.NotAHoldingsSibling", places[Place(nameof(Samples.SiblingTest))]);
        Assert.Contains("NetWorthScope.Counted", places[Place(nameof(Samples.CountedOfValues))]);
        Assert.Contains(places[Place(nameof(Samples.FlagInAnExpression))], IsFlagRead);
        Assert.DoesNotContain(places[Place(nameof(Samples.ScopeInAnAsyncMethodAsync))], IsFlagRead);
        // Reading the flag is not picking the counted accounts; the predicate is.
        Assert.DoesNotContain(places[Place(nameof(Samples.FlagInAnExpression))], IsCountedPick);
        Assert.Contains(places[Place(nameof(Samples.CountedOfValues))], IsCountedPick);
        Assert.Equal(5, places.Count);
    }

    /// <summary>Each form the compiler can give a read, for the self-test.</summary>
    internal static class Samples
    {
        internal static System.Linq.Expressions.Expression<Func<AccountRow, bool>> FlagInAnExpression() => a => a.CountsInNetWorth;

        internal static async Task<int> ScopeInAnAsyncMethodAsync(AppDbContext db)
        {
            await Task.Yield();
            return NetWorthScope.RealAccounts(db, Guid.Empty).Count();
        }

        internal static IEnumerable<bool> TypesInALambda(IEnumerable<string> types) =>
            types.Select(t => AccountClassifier.AssetTypes.Contains(t));

        internal static System.Linq.Expressions.Expression<Func<AccountRow, bool>> SiblingTest(AppDbContext db) =>
            AccountsRepository.NotAHoldingsSibling(db, Guid.Empty);

        internal static int CountedOfValues(IEnumerable<Flagged> values) => NetWorthScope.Counted(values).Count();

        internal sealed record Flagged(bool CountsInNetWorth) : ICountsInNetWorth;
    }

    // =====================================================================
    // The scan
    // =====================================================================

    /// <summary>The types that define the set and the flag; reading them there is what they are.</summary>
    private static readonly Type[] Definitions = [typeof(NetWorthScope), typeof(AccountClassifier), typeof(AccountRow)];

    /// <summary>Every place in <paramref name="assembly"/> that picks or classifies accounts,
    /// with the symbols it names (triggers and flag reads).</summary>
    private static Dictionary<string, HashSet<string>> Places(Assembly assembly)
    {
        const BindingFlags all = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public
                                 | BindingFlags.NonPublic | BindingFlags.DeclaredOnly;
        var symbolsOf = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        foreach (var type in assembly.GetTypes())
        {
            if (Definitions.Contains(type)) continue;
            foreach (var method in type.GetMethods(all).Cast<MethodBase>().Concat(type.GetConstructors(all)))
            {
                foreach (var member in AnnotationReaderCatalogTests.ReferencedMembers(method))
                {
                    if (Symbol(member) is not { } symbol) continue;
                    var place = AnnotationReaderCatalogTests.PlaceOf(method);
                    if (!symbolsOf.TryGetValue(place, out var set)) symbolsOf[place] = set = new HashSet<string>(StringComparer.Ordinal);
                    set.Add(symbol);
                }
            }
        }
        return symbolsOf
            .Where(p => p.Value.Any(IsTrigger))
            .ToDictionary(p => p.Key, p => p.Value, StringComparer.Ordinal);
    }

    /// <summary>The symbol a member names when it is one the scan follows; null otherwise.</summary>
    private static string? Symbol(MemberInfo member)
    {
        var declaring = member.DeclaringType;
        if (declaring is null) return null;
        var name = member.Name;
        if (declaring == typeof(NetWorthScope) && name is nameof(NetWorthScope.RealAccounts) or nameof(NetWorthScope.NetWorthAccounts) or "Counted")
            return $"NetWorthScope.{name}";
        if (declaring == typeof(AccountClassifier)
            && name is nameof(AccountClassifier.AssetTypes) or nameof(AccountClassifier.LiabilityTypes) or nameof(AccountClassifier.Classify))
            return $"AccountClassifier.{name}";
        if (declaring == typeof(AccountsRepository) && name == nameof(AccountsRepository.NotAHoldingsSibling))
            return "AccountsRepository.NotAHoldingsSibling";
        if (declaring == typeof(AccountsReportingRepository) && name == "ValuePointsAsync")
            return "AccountsReportingRepository.ValuePointsAsync";
        if (name == "get_CountsInNetWorth" && declaring.Name is nameof(AccountRow) or "AccountPointValue" or "OverviewAccountDto")
            return $"{declaring.Name}.CountsInNetWorth";
        return null;
    }

    /// <summary>A symbol that makes a method a place: it picks or classifies accounts.</summary>
    private static bool IsTrigger(string symbol) =>
        symbol.StartsWith("NetWorthScope.", StringComparison.Ordinal)
        || symbol.StartsWith("AccountClassifier.", StringComparison.Ordinal)
        || symbol is "AccountsRepository.NotAHoldingsSibling" or "AccountsReportingRepository.ValuePointsAsync"
            or "AccountRow.CountsInNetWorth";

    /// <summary>A symbol that picks the counted accounts: the predicate, over the accounts
    /// or over values that carry the flag.</summary>
    private static bool IsCountedPick(string symbol) =>
        symbol is "NetWorthScope.NetWorthAccounts" or "NetWorthScope.Counted";

    /// <summary>A symbol that reads the flag.</summary>
    private static bool IsFlagRead(string symbol) =>
        symbol is "NetWorthScope.NetWorthAccounts" or "AccountRow.CountsInNetWorth" or "AccountPointValue.CountsInNetWorth"
            or "OverviewAccountDto.CountsInNetWorth";
}
