using System.Text.Json;

using Coffer.Api.Contracts;
using Coffer.Api.Endpoints;

namespace Coffer.Api.Mcp;

/// <summary>
/// A saved report's stored spec, read as the app reads it to run and describe it: which of
/// the catalog's reports it is, and that report's question with every absent key filled.
/// </summary>
/// <remarks>
/// <para>The aggregation and the Transactions report are read by the one spec reader
/// (<see cref="ReportsEndpoints.ReadSpec(Guid, JsonElement, out ReportSpec?)"/>) with the one
/// default set the SPA, the summary and the Edited comparison share, and the Transactions
/// report's order and kinds by the lines endpoint's own reader
/// (<see cref="ReportLinesEndpoints.ReadListing"/>). Every other report reads its own keys
/// after the one reader, by its kind's reader (<see cref="ReportKindSpecReader"/>), the
/// one each of its endpoints reads a request with, with that kind's defaults (ADR-0118). A
/// Returns or Holdings performance spec's window has defaults of its own, the ones the app
/// opens it with: since inception unless it names a window, by month unless by quarter or
/// year.</para>
/// <para>The kind is matched as the app matches it, exactly: a spec marked with one of the
/// catalog's keys is that report, and any other is Income and Expenses.</para>
/// </remarks>
/// <param name="Kind">The catalog key of the report it is: <see cref="IncomeAndExpenses"/>,
/// <see cref="Transactions"/>, <see cref="Returns"/>, <see cref="HoldingsPerformance"/>
/// (ADR-0127) or one of the seven kinds of ADR-0118 (<see cref="NetWorth"/> …).</param>
/// <param name="Spec">The question as the one spec reader reads it. For Returns, its window
/// and interval (<see cref="ReportSpec.TimeBucket"/>); for another kind, what that kind's
/// own spec carries as its window, if it has one. Fields a kind does not read are
/// inert.</param>
/// <param name="Kinds">Transactions: the kinds of line it lists; null lists every line.</param>
/// <param name="SortBy">Transactions: the order of its lines.</param>
/// <param name="Descending">Transactions: newest, largest or last payee first.</param>
/// <param name="AccountIds">Returns: the brokerages it follows; null for every one.</param>
/// <param name="ShowEachAccount">Returns: each account's own line beside the combined one.</param>
/// <param name="Benchmark">Returns: the benchmark symbol it compares with, or null.</param>
/// <param name="ShowsGain">Returns: the chart shows the cumulative gain rather than the index.</param>
/// <param name="AsTable">Returns: the report opens as its table rather than its chart.</param>
internal sealed record SavedReportQuestion(
    string Kind,
    ReportSpec Spec,
    IReadOnlyList<ReportLineKind>? Kinds = null,
    ReportLinesSort SortBy = ReportLinesSort.Date,
    bool Descending = true,
    IReadOnlyList<Guid>? AccountIds = null,
    bool ShowEachAccount = false,
    string? Benchmark = null,
    bool ShowsGain = false,
    bool AsTable = false)
{
    /// <summary>The catalog key of Income and Expenses, the report a spec with no marker is.</summary>
    public const string IncomeAndExpenses = "income-and-expenses";

    /// <summary>The catalog key of the Transactions report.</summary>
    public const string Transactions = "transactions";

    /// <summary>The catalog key of the Returns report.</summary>
    public const string Returns = "returns";

    /// <summary>The catalog key of the Net worth report.</summary>
    public const string NetWorth = "net-worth";

    /// <summary>The catalog key of the Account balances report.</summary>
    public const string Balances = "balances";

    /// <summary>The catalog key of the Portfolio report.</summary>
    public const string Portfolio = "portfolio";

    /// <summary>The catalog key of the Asset allocation report.</summary>
    public const string Allocation = "allocation";

    /// <summary>The catalog key of the Capital gains report.</summary>
    public const string Gains = "gains";

    /// <summary>The catalog key of the Investment income report.</summary>
    public const string InvestmentIncome = "investment-income";

    /// <summary>The catalog key of the Loan schedule report.</summary>
    public const string LoanSchedule = "loan-schedule";

    /// <summary>The catalog key of the Holdings performance report.</summary>
    public const string HoldingsPerformance = "holdings-performance";

    /// <summary>Every kind a spec can name; anything else is Income and Expenses.</summary>
    private static readonly string[] NamedKinds =
    [
        Transactions, Returns, NetWorth, Balances, Portfolio, Allocation, Gains, InvestmentIncome, LoanSchedule,
        HoldingsPerformance,
    ];

    /// <summary>Holdings performance: its question. Set only on that kind.</summary>
    public HoldingsPerformanceSpec? HoldingsSpec { get; init; }

    /// <summary>Net worth: its question. Set only on that kind.</summary>
    public NetWorthSpec? NetWorthSpec { get; init; }

    /// <summary>Account balances: its question. Set only on that kind.</summary>
    public BalancesSpec? BalancesSpec { get; init; }

    /// <summary>Portfolio: its question. Set only on that kind.</summary>
    public PortfolioSpec? PortfolioSpec { get; init; }

    /// <summary>Asset allocation: its question. Set only on that kind.</summary>
    public AllocationSpec? AllocationSpec { get; init; }

    /// <summary>Capital gains: its question. Set only on that kind.</summary>
    public GainsSpec? GainsSpec { get; init; }

    /// <summary>Investment income: its question. Set only on that kind.</summary>
    public IncomeSpec? IncomeSpec { get; init; }

    /// <summary>Loan schedule: its question. Set only on that kind.</summary>
    public LoanScheduleSpec? LoanSpec { get; init; }

    /// <summary>
    /// <paramref name="stored"/>, a saved report's spec, as a question.
    /// </summary>
    /// <returns>Why the spec cannot be read, with <paramref name="question"/> null; or null,
    /// with the question.</returns>
    public static string? Read(Guid ledgerId, JsonElement stored, out SavedReportQuestion? question)
    {
        question = null;
        if (ReportsEndpoints.ReadSpec(ledgerId, stored, out var read) is { } problem) return problem;
        var spec = read!;
        var values = ReportsEndpoints.StoredValues(stored);

        switch (KindOf(stored))
        {
            case Transactions:
                if (ReportLinesEndpoints.ReadListing(values, out var sortBy, out var descending, out var kinds) is { } listing)
                    return listing;
                question = new SavedReportQuestion(Transactions, spec, kinds, sortBy, descending);
                return null;

            case Returns:
                return ReadReturns(spec, values, out question);

            case NetWorth:
                if (ReportKindSpecReader.ReadNetWorth(spec, values, out var netWorth) is { } badNetWorth) return badNetWorth;
                question = new SavedReportQuestion(NetWorth, spec) { NetWorthSpec = netWorth };
                return null;

            case Balances:
                if (ReportKindSpecReader.ReadBalances(spec, values, out var balances) is { } badBalances) return badBalances;
                question = new SavedReportQuestion(Balances, spec) { BalancesSpec = balances };
                return null;

            case Portfolio:
                if (ReportKindSpecReader.ReadPortfolio(spec, values, out var portfolio) is { } badPortfolio) return badPortfolio;
                question = new SavedReportQuestion(Portfolio, spec) { PortfolioSpec = portfolio };
                return null;

            case Allocation:
                if (ReportKindSpecReader.ReadAllocation(spec, values, out var allocation) is { } badAllocation)
                    return badAllocation;
                question = new SavedReportQuestion(Allocation, spec) { AllocationSpec = allocation };
                return null;

            case Gains:
                if (ReportKindSpecReader.ReadGains(spec, values, out var gains) is { } badGains) return badGains;
                question = new SavedReportQuestion(Gains, spec) { GainsSpec = gains };
                return null;

            case InvestmentIncome:
                if (ReportKindSpecReader.ReadIncome(spec, values, out var income) is { } badIncome) return badIncome;
                question = new SavedReportQuestion(InvestmentIncome, spec) { IncomeSpec = income };
                return null;

            case LoanSchedule:
                if (ReportKindSpecReader.ReadLoanSchedule(spec, values, out var loan) is { } badLoan) return badLoan;
                question = new SavedReportQuestion(LoanSchedule, spec) { LoanSpec = loan };
                return null;

            case HoldingsPerformance:
                if (ReportKindSpecReader.ReadHoldingsPerformance(spec, values, out var holdings) is { } badHoldings)
                    return badHoldings;
                // A symbol the app would not send is no benchmark, as Returns reads it.
                holdings = holdings! with { Benchmark = BenchmarkSymbol.IsValid(holdings.Benchmark) ? holdings.Benchmark : null };
                question = new SavedReportQuestion(HoldingsPerformance, holdings.Window) { HoldingsSpec = holdings };
                return null;

            default:
                question = new SavedReportQuestion(IncomeAndExpenses, spec);
                return null;
        }
    }

    /// <summary>
    /// The catalog key of the report <paramref name="stored"/> is, from its <c>kind</c> alone,
    /// as the app reads it: the key it names when it names one of the catalog's, exactly,
    /// else <see cref="IncomeAndExpenses"/>. Read whether or not the rest of the spec can
    /// be, so a report whose settings cannot be read is still listed as what it is.
    /// </summary>
    public static string KindOf(JsonElement stored) =>
        ReportsEndpoints.StoredValues(stored)("kind") is [var kind] && Array.IndexOf(NamedKinds, kind) >= 0
            ? kind!
            : IncomeAndExpenses;

    /// <summary>A Returns spec, with the defaults the app opens one with.</summary>
    private static string? ReadReturns(
        ReportSpec read, Func<string, IReadOnlyList<string?>> values, out SavedReportQuestion? question)
    {
        question = null;
        string? One(string key) => values(key) is [var only] ? only : null;

        // Its accounts and whether each draws its own line, the legacy keys read as the
        // returns series reads them.
        if (ReportKindSpecReader.ReadReturnsAccounts(read, values, out var accountIds, out var showEachAccount) is { } accounts)
            return accounts;

        // The window as the returns series reads one, since inception unless the spec names
        // a mode. An interval, never a day: anything else is the month the app draws.
        var spec = ReportsEndpoints.ReturnsWindow(
            read, values,
            read.TimeBucket is ReportTimeBucket.Quarter or ReportTimeBucket.Year ? read.TimeBucket : ReportTimeBucket.Month);

        var benchmark = One("benchmark");
        question = new SavedReportQuestion(
            Returns,
            spec,
            AccountIds: accountIds,
            ShowEachAccount: showEachAccount,
            // A symbol the app would not send is no benchmark, as the app reads it.
            Benchmark: BenchmarkSymbol.IsValid(benchmark) ? benchmark : null,
            ShowsGain: One("returnsShow") == "gain",
            AsTable: One("view") == "table");
        return null;
    }
}
