using System.ComponentModel;
using System.Text.Json.Serialization;

using ModelContextProtocol.Server;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Mcp;

/// <summary>
/// MCP tools over saved reports (ADR-0104 D3): list the ones the caller can see, and run
/// one the way the app runs it. Read-only.
/// </summary>
/// <remarks>
/// <para>RLS is the boundary, as it is for the app (<see cref="SavedReportsRepository"/>):
/// a caller sees their own reports and the ones shared with a ledger they hold a grant on,
/// never another member's private report, and a ledger they have no grant on lists
/// nothing. Whose a report is comes from the bearer (<see cref="ICurrentUserAccessor"/>),
/// as <c>list_ledgers</c> reads it, and is told as "mine" rather than an owner's user
/// id.</para>
/// <para>A report runs on the one default set the app fills a stored spec with
/// (<see cref="SavedReportQuestion"/>), through the same code the app's endpoints call, so
/// a saved report answers one question wherever it runs. No local date reaches MCP, so a
/// sliding window ends where the register's Scheduled begins on the server's UTC date
/// (ADR-0104 D5).</para>
/// </remarks>
[McpServerToolType]
public static class SavedReportTools
{
    [McpServerTool(Name = "list_saved_reports"), Description(
        "List the saved reports the authenticated user can see in a ledger: their own, and the " +
        "ones another member shared with the ledger (another member's private reports are never " +
        "listed). Each carries id (for run_saved_report), name, description (what it is for, in " +
        "its owner's words, or null), kind (the report it is: 'income-and-expenses', income and " +
        "expense totals grouped and by period; 'transactions', a list of transactions; " +
        "'returns', investment returns over time for all or some brokerages; 'net-worth', " +
        "assets, liabilities and net worth at the end of each period; 'balances', every " +
        "account's balance on a date, by type or folder; 'portfolio', what was held on a date, " +
        "with value, cost basis and unrealized gain; 'allocation', how investments split by asset " +
        "class, region, vehicle, security or account on a date; 'gains', realized gains and " +
        "losses on sales, short- and long-term, by security, account or tax treatment; " +
        "'investment-income', dividends, interest and distributions by category, security or " +
        "account; 'loan-schedule', each payment still to come on a loan; 'holdings-performance', " +
        "each holding's time-weighted return over a window), shared (true when the " +
        "ledger's members can see it), mine (true when the caller owns it) and subtitle: what it " +
        "asks, in the words its card in the app uses (for example 'Expenses · in Category A · by " +
        "category · monthly · last 12 months'; an As of preset is named with the day it resolves " +
        "to on the server's UTC date, 'as of end of last month (2026-10-31)'); null " +
        "when its stored settings cannot be read, which run_saved_report then explains (its kind " +
        "is still the one it is stored as). Ordered by name. Use list_ledgers first to resolve " +
        "ledgerId.")]
    public static async Task<IReadOnlyList<McpSavedReport>> ListSavedReports(
        SavedReportsRepository savedReports,
        AccountsRepository accounts,
        TagsRepository tags,
        LedgersRepository ledgers,
        InvestmentReportingRepository investments,
        ICurrentUserAccessor currentUser,
        TimeProvider clock,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        CancellationToken cancellationToken = default)
    {
        var reports = await savedReports.ListAsync(ledgerId, cancellationToken).ConfigureAwait(false);
        var read = reports
            .Select(r => SavedReportQuestion.Read(ledgerId, r.Spec, out var question) is null ? question : null)
            .ToList();
        var names = await NamesAsync(
                ledgerId, read.OfType<SavedReportQuestion>().ToList(), accounts, tags, ledgers, investments,
                currentUser, cancellationToken)
            .ConfigureAwait(false);
        // An As of preset is named with the day it resolves to on the server's UTC date, the
        // day a run values it on.
        var today = ScheduledBoundary.Today(null, clock);

        var me = currentUser.UserId;
        return reports
            .Select((r, i) => new McpSavedReport(
                r.Id,
                r.Name,
                r.Description,
                // The kind it is stored as, read on its own: settings that cannot be read do
                // not make a Transactions or Returns report another one.
                read[i]?.Kind ?? SavedReportQuestion.KindOf(r.Spec),
                r.Visibility == SavedReportVisibility.Ledger,
                r.OwnerUserId == me,
                read[i] is { } question ? SavedReportDescriber.Describe(question, names, today) : null))
            .ToList();
    }

    [McpServerTool(Name = "run_saved_report"), Description(
        "Run one saved report by id (from list_saved_reports) and return what the app shows for " +
        "it, with the same settings the app runs it with: a setting the report does not store " +
        "takes the app's default. The result carries id, name, kind and subtitle (as " +
        "list_saved_reports gives them) and, by kind: summary for 'income-and-expenses', exactly " +
        "what transaction_summary returns for the same settings (read its figures as that tool " +
        "describes them: never re-sum rows); returns for 'returns', exactly what returns_series " +
        "returns for the report's accounts (none: the ledger; one: that account; several: one " +
        "series for them together, scope 'accounts') and its showEachAccount, with summary, the " +
        "range's figures for the combined series (a benchmark the ledger no longer holds is " +
        "answered with the reason " +
        "benchmark_not_in_ledger, as the app shows it, rather than refused); netWorth for " +
        "'net-worth', a point at the end of each period with netWorth, assets, liabilities and " +
        "change, the point before the first (previous) and the accounts left out of net worth " +
        "(excludedAccounts); balances for 'balances', each account's balance in its own " +
        "currency in groups with subtotals, netWorth (counted accounts only) and groupsTotal; " +
        "portfolio for 'portfolio', rows per security or per account with quantity, price, value, " +
        "cost basis, unrealized gain and percent of the portfolio, cash rows, and the total; " +
        "allocation for 'allocation', what the allocation tool returns for the same scope at the " +
        "report's date; gains for 'gains', proceeds, cost, short- and long-term gain per group " +
        "(groupKey names the tax treatment when grouped by it), per period when bucketed, and the " +
        "total; investmentIncome for 'investment-income', in the summary's shape (rows per period " +
        "and group, groupTotals, periodTotals, total); loanSchedule for 'loan-schedule', exactly " +
        "what loan_schedule returns for its loan (the ledger's first loan by name when it names " +
        "none); holdingsPerformance for 'holdings-performance', one row per security with its " +
        "time-weighted return, a combined line and the lines to chart, exactly what " +
        "GET /reports/holdings-performance answers for the same settings. Each is exactly what " +
        "the app's report shows for the same settings, every total " +
        "the server's: never re-sum rows. An As of preset (today, end of last month, quarter or " +
        "year) resolves on the server's UTC date. lines for " +
        "'transactions', up to 100 of the report's lines from offset, in the report's own order, " +
        "with offset, limit and hasMore, count (every matching line), moneyIn, moneyOut and net " +
        "over all of them, converted into the reporting currency (null when a line needs a " +
        "missing exchange rate, named in rateUnavailable), and each line's amount in its own " +
        "currency (positive = money in) beside convertedAmount. To read the rest, call " +
        "run_saved_report again with offset increased by the lines returned, while hasMore is " +
        "true. A sliding range ends at " +
        "the end of today (UTC), as the register counts it; summary.fromUtc/toUtc and " +
        "lines.fromUtc/toUtc give the resolved window (toUtc exclusive). A report the caller " +
        "cannot see is refused as not found, and one whose settings no longer read (an account " +
        "it covers that is gone or no longer a brokerage) is refused saying why. Use " +
        "list_ledgers first to resolve ledgerId.")]
    public static async Task<McpSavedReportRun> RunSavedReport(
        SavedReportsRepository savedReports,
        ReportingRepository reporting,
        InvestmentReportingRepository investments,
        AccountsReportingRepository accountsReporting,
        LoanScheduleRepository loans,
        AccountsRepository accounts,
        TagsRepository tags,
        LedgersRepository ledgers,
        ICurrentUserAccessor currentUser,
        TimeProvider clock,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        [Description("Saved report id (GUID) from list_saved_reports.")] Guid reportId,
        [Description("A 'transactions' report only: how many of its lines to skip, in its own order " +
                     "(a count, not a cursor). Default 0.")]
        int offset = 0,
        CancellationToken cancellationToken = default)
    {
        if (offset < 0)
            throw new McpRefusalException("offset must be 0 or more: it is how many of the report's lines to skip.");
        var report = await savedReports.GetAsync(ledgerId, reportId, cancellationToken).ConfigureAwait(false)
                     ?? throw new McpRefusalException(
                         "No saved report with that id in this ledger that you can see. Use list_saved_reports to find one.");
        if (SavedReportQuestion.Read(ledgerId, report.Spec, out var question) is { } problem)
            throw new McpRefusalException($"The saved report '{report.Name}' cannot be run: {problem}");
        // Refused rather than ignored, as a setting that does not apply to the rest of a call
        // is: only a list of lines has lines to skip.
        if (offset > 0 && question!.Kind != SavedReportQuestion.Transactions)
            throw new McpRefusalException(
                $"offset pages a 'transactions' report's lines; '{report.Name}' is a '{question.Kind}' report, run whole.");

        var names = await NamesAsync(
                ledgerId, [question!], accounts, tags, ledgers, investments, currentUser, cancellationToken)
            .ConfigureAwait(false);
        var subtitle = SavedReportDescriber.Describe(question!, names, ScheduledBoundary.Today(null, clock));
        var run = new McpSavedReportRun(report.Id, report.Name, question!.Kind, subtitle);

        try
        {
            return await RunKindAsync(
                    run, question, reporting, investments, accountsReporting, loans, clock, ledgerId, offset,
                    cancellationToken)
                .ConfigureAwait(false);
        }
        catch (ReportRequestException ex)
        {
            // Settings the report's own code refuses (an account that is no longer one it
            // covers), said with the report they belong to, as unreadable settings are.
            throw new McpRefusalException($"The saved report '{report.Name}' cannot be run: {ex.Message}");
        }
    }

    /// <summary>
    /// <paramref name="question"/> run by its kind, through the code the kind's endpoint calls,
    /// with no date: the register's fallback, the server's UTC date (ADR-0104 D5), which is
    /// what the endpoint reads when the app sends none.
    /// </summary>
    private static async Task<McpSavedReportRun> RunKindAsync(
        McpSavedReportRun run,
        SavedReportQuestion question,
        ReportingRepository reporting,
        InvestmentReportingRepository investments,
        AccountsReportingRepository accountsReporting,
        LoanScheduleRepository loans,
        TimeProvider clock,
        Guid ledgerId,
        int offset,
        CancellationToken cancellationToken)
    {
        switch (question.Kind)
        {
            case SavedReportQuestion.Transactions:
                var lines = await reporting.LinesAsync(
                        new ReportLinesQuery
                        {
                            Spec = question.Spec,
                            Kinds = question.Kinds,
                            SortBy = question.SortBy,
                            Descending = question.Descending,
                            Offset = offset,
                            Limit = ReportLinesQuery.MaxLimit,
                        },
                        today: null,
                        cancellationToken)
                    .ConfigureAwait(false);
                return run with { Lines = lines };

            case SavedReportQuestion.Returns:
                // Resolved as the app's returns series resolves it, through the register's
                // boundary on the server's UTC date, which is the fallback for no date.
                var (from, to) = question.Spec.ResolveWindow(
                    ScheduledBoundary.LastCountedInstant(null, clock),
                    ScheduledBoundary.ScheduledFrom(null, clock));
                var series = await investments.ReturnsSeriesAsync(
                        ledgerId, question.AccountIds, question.ShowEachAccount, from, to, question.Spec.TimeBucket,
                        today: null, cancellationToken, question.Benchmark)
                    .ConfigureAwait(false);
                return run with { Returns = series };

            case SavedReportQuestion.NetWorth:
                return run with
                {
                    NetWorth = await accountsReporting.NetWorthReportAsync(question.NetWorthSpec!, today: null, cancellationToken)
                        .ConfigureAwait(false),
                };

            case SavedReportQuestion.Balances:
                return run with
                {
                    Balances = await accountsReporting.BalancesAsync(question.BalancesSpec!, today: null, cancellationToken)
                        .ConfigureAwait(false),
                };

            case SavedReportQuestion.Portfolio:
                return run with
                {
                    Portfolio = await investments.PortfolioAsync(question.PortfolioSpec!, today: null, cancellationToken)
                        .ConfigureAwait(false),
                };

            case SavedReportQuestion.Allocation:
                return run with
                {
                    Allocation = await investments.AllocationReportAsync(question.AllocationSpec!, today: null, cancellationToken)
                        .ConfigureAwait(false),
                };

            case SavedReportQuestion.Gains:
                return run with
                {
                    Gains = await investments.GainsReportAsync(question.GainsSpec!, today: null, cancellationToken)
                        .ConfigureAwait(false),
                };

            case SavedReportQuestion.InvestmentIncome:
                return run with
                {
                    InvestmentIncome = await investments.IncomeReportAsync(question.IncomeSpec!, today: null, cancellationToken)
                        .ConfigureAwait(false),
                };

            case SavedReportQuestion.HoldingsPerformance:
                var holdings = question.HoldingsSpec!;
                var (holdingsFrom, holdingsTo) = holdings.Window.ResolveWindow(
                    ScheduledBoundary.LastCountedInstant(null, clock),
                    ScheduledBoundary.ScheduledFrom(null, clock));
                return run with
                {
                    HoldingsPerformance = await investments.HoldingsPerformanceAsync(
                            ledgerId, holdings.AccountIds, holdings.SecurityIds, holdingsFrom, holdingsTo,
                            holdings.Interval, today: null, cancellationToken, holdings.Benchmark,
                            holdings.ShowInactive)
                        .ConfigureAwait(false),
                };

            case SavedReportQuestion.LoanSchedule:
                return run with
                {
                    LoanSchedule = await loans.ScheduleAsync(question.LoanSpec!, today: null, cancellationToken)
                        .ConfigureAwait(false),
                };

            default:
                var summary = await reporting.SummaryAsync(question.Spec, today: null, cancellationToken)
                    .ConfigureAwait(false);
                return run with { Summary = summary };
        }
    }

    /// <summary>
    /// The names <paramref name="questions"/>' settings name, read only when one names
    /// something: the accounts and categories (closed ones too) for an account, category or
    /// amount filter of the aggregation or the Transactions report, for the accounts any other
    /// kind covers and the loan a Loan schedule names; the tags for a tag filter; the
    /// securities (inactive ones too) a report filters on; and the ledger's currency an amount
    /// prints in. As the Reports page reads them for its cards.
    /// </summary>
    private static async Task<SavedReportNames> NamesAsync(
        Guid ledgerId,
        IReadOnlyList<SavedReportQuestion> questions,
        AccountsRepository accounts,
        TagsRepository tags,
        LedgersRepository ledgers,
        InvestmentReportingRepository investments,
        ICurrentUserAccessor currentUser,
        CancellationToken cancellationToken)
    {
        // The aggregation's filters: Income and Expenses and Transactions. Every other kind
        // reads its own settings, and none of the aggregation's.
        var filtered = questions
            .Where(q => q.Kind is SavedReportQuestion.IncomeAndExpenses or SavedReportQuestion.Transactions)
            .Select(q => q.Spec)
            .ToList();
        var needsAmountCurrency = filtered.Any(s => s.MinAmount is not null || s.MaxAmount is not null);
        var needsAccounts = needsAmountCurrency
                            || filtered.Any(s => s.AccountIds is { Count: > 0 } || s.CategoryIds is { Count: > 0 })
                            || questions.Any(q => KindAccounts(q) is { Count: > 0 } || q.LoanSpec?.LoanAccountId is not null);
        var needsTags = filtered.Any(s => s.TagIds is { Count: > 0 });
        var needsSecurities = questions.Any(q => KindSecurities(q) is { Count: > 0 });

        IReadOnlyList<AccountSummary> accountList = needsAccounts
            ? await accounts.ListByLedgerAsync(ledgerId, includeInactive: true, cancellationToken).ConfigureAwait(false)
            : [];
        IReadOnlyList<TagDto> tagList = needsTags
            ? await tags.ListWithUsageAsync(ledgerId, cancellationToken).ConfigureAwait(false)
            : [];
        var ledger = needsAccounts
            ? await ledgers.GetVisibleByIdAsync(currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false)
            : null;
        IReadOnlyList<(Guid Id, string Name)>? securityList = needsSecurities
            ? [.. (await investments.SecuritiesAsync(ledgerId, cancellationToken).ConfigureAwait(false)).Select(s => (s.Id, s.Name))]
            : null;
        return new SavedReportNames(accountList, tagList, ledger?.CurrencyCode, securityList);
    }

    /// <summary>The accounts a report of a kind other than the aggregation covers.</summary>
    private static IReadOnlyList<Guid>? KindAccounts(SavedReportQuestion q) =>
        q.NetWorthSpec?.AccountIds ?? q.BalancesSpec?.AccountIds ?? q.PortfolioSpec?.AccountIds
        ?? q.AllocationSpec?.AccountIds ?? q.GainsSpec?.AccountIds ?? q.IncomeSpec?.AccountIds
        ?? q.HoldingsSpec?.AccountIds
        ?? (q.Kind == SavedReportQuestion.Returns ? q.AccountIds : null);

    /// <summary>The securities a report filters on.</summary>
    private static IReadOnlyList<Guid>? KindSecurities(SavedReportQuestion q) =>
        q.PortfolioSpec?.SecurityIds ?? q.GainsSpec?.SecurityIds ?? q.IncomeSpec?.SecurityIds
        ?? q.HoldingsSpec?.SecurityIds;
}

/// <summary>A saved report as <c>list_saved_reports</c> gives it: nothing a reader of the app's
/// own list could not see, and the owner as "mine" rather than a user id.</summary>
/// <param name="Description">What the report is for, in its owner's words, or null.</param>
/// <param name="Kind">The catalog report it is: <c>income-and-expenses</c>,
/// <c>transactions</c>, <c>returns</c> or one of ADR-0118's (<c>net-worth</c>, <c>balances</c>,
/// <c>portfolio</c>, <c>allocation</c>, <c>gains</c>, <c>investment-income</c>,
/// <c>loan-schedule</c>, <c>holdings-performance</c>).</param>
/// <param name="Shared">The ledger's members can see it.</param>
/// <param name="Mine">The caller owns it.</param>
/// <param name="Subtitle">What it asks, as its card says it (<see cref="SavedReportDescriber"/>);
/// null when its stored settings cannot be read.</param>
public sealed record McpSavedReport(
    Guid Id, string Name, string? Description, string Kind, bool Shared, bool Mine, string? Subtitle);

/// <summary>
/// A saved report run as the app runs it: what it is, and the one result its kind has
/// (<see cref="Summary"/>, <see cref="Returns"/>, <see cref="Lines"/>, or one of the
/// ADR-0118 kinds' results, each what that kind's endpoint answers); the others are absent.
/// </summary>
public sealed record McpSavedReportRun(Guid Id, string Name, string Kind, string Subtitle)
{
    /// <summary>Income and Expenses: the summary, as <c>transaction_summary</c> gives it.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ReportSummaryDto? Summary { get; init; }

    /// <summary>Returns: the series, as <c>returns_series</c> gives it.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ReturnsSeriesResult? Returns { get; init; }

    /// <summary>Transactions: a page of its lines from the offset asked for, with their count and
    /// totals.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ReportLinesResult? Lines { get; init; }

    /// <summary>Net worth: what <c>GET /reports/net-worth-history</c> answers for the spec.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public NetWorthHistory? NetWorth { get; init; }

    /// <summary>Account balances: what <c>GET /reports/balances</c> answers for the spec.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public BalancesResult? Balances { get; init; }

    /// <summary>Portfolio: what <c>GET /reports/portfolio</c> answers for the spec.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public PortfolioResult? Portfolio { get; init; }

    /// <summary>Asset allocation: what <c>GET /reports/allocation</c> answers for the spec.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public AllocationResult? Allocation { get; init; }

    /// <summary>Capital gains: what <c>GET /reports/gains</c> answers for the spec.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public GainsResult? Gains { get; init; }

    /// <summary>Investment income: what <c>GET /reports/investment-income</c> answers for the
    /// spec, in the summary's shape.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public ReportSummaryDto? InvestmentIncome { get; init; }

    /// <summary>Holdings performance: what <c>GET /reports/holdings-performance</c> answers for
    /// the spec.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public HoldingsPerformanceResult? HoldingsPerformance { get; init; }

    /// <summary>Loan schedule: what <c>GET /reports/loan-schedule</c> answers for the spec.</summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public LoanScheduleResult? LoanSchedule { get; init; }
}
