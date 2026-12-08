using System.Data.Common;
using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// Net worth holds an account's opening balance only from the instant it arrives
/// (<see cref="Coffer.Api.Db.Repositories.OpeningBalanceArrival"/>), the rule the returns
/// engine reads: a non-zero balance with a start date arrives at the start of that date, or
/// at the account's first posting when that is earlier, and before it the account holds
/// nothing. An undated balance is held at every point, and a zero one changes nothing.
/// </summary>
/// <remarks>
/// <para>The as-of cash read answers an instant before an account's first posting with its
/// opening balance, so without the rule a balance as of a later start date counted at every
/// earlier point (ADR-0085 Consequences). Both readers of a past day are held to it: the
/// net-worth history, and the overview's net worth on a past month-end, which is the
/// history's point there (migration 259).</para>
/// <para>Every figure is read through the API, as the home screen and the report read it,
/// and pinned to a figure worked out by hand, so the history and the overview cannot agree
/// by being wrong the same way. Account A takes income in January, so the ledger has a
/// history from then and every point has something to value beside the account under
/// test. The accounts under test are created after that posting, so a start date moves no
/// start of the ledger's rates earlier and starts no rate backfill.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class NetWorthOpeningBalanceArrivalTests : DatabaseTest
{
    public NetWorthOpeningBalanceArrivalTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateOnly Today = new(2026, 3, 25);
    private static readonly DateOnly EndOfJanuary = new(2026, 1, 31);
    private static readonly DateOnly EndOfFebruary = new(2026, 2, 28);

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> AuthedClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    // A ledger whose Account A takes income on 2026-01-10.
    private async Task<(SyntheticLedger Ledger, AccountRow Bank)> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var income = await ledger.AddCategoryAsync("Category A", kind: "income");
        await ledger.AddTransactionPairAsync(bank.Id, income.Id, 2_000m, Utc(2026, 1, 10));
        return (ledger, bank);
    }

    // A bank account created as the account form creates one.
    private static async Task<Guid> CreateBankAccountAsync(
        HttpClient client, SyntheticLedger ledger, string name, decimal openingBalance, DateOnly? openedOn)
    {
        var response = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/accounts", new CreateAccountRequest
        {
            Name = name, AccountType = "bank", OpeningBalance = openingBalance, OpenedOn = openedOn,
        });
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<AccountSummary>())!.Id;
    }

    // Monthly from January to the caller's today: the ends of January and February, then
    // the end of today.
    private static async Task<NetWorthHistory> HistoryAsync(HttpClient client, SyntheticLedger ledger)
    {
        var response = await client.GetAsync(
            $"/api/ledgers/{ledger.LedgerId}/reports/net-worth-history"
            + $"?dateMode=Static&from=2026-01-01T00:00:00Z&to=2026-03-31T23:00:00Z&bucket=Month&today={Today:yyyy-MM-dd}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var history = (await response.Content.ReadFromJsonAsync<NetWorthHistory>())!;
        Assert.Equal(
            [EndOfJanuary, EndOfFebruary, Today],
            history.Points.Select(p => DateOnly.FromDateTime(p.AsOf)).ToArray());
        return history;
    }

    private static async Task<OverviewComparisonDto> ComparisonAsync(
        HttpClient client, SyntheticLedger ledger, DateOnly since) =>
        (await OverviewAsync(client, ledger, since)).Comparison!;

    // The overview for the caller's today, as the home screen reads it on load, with the
    // comparison at since.
    private static async Task<LedgerOverviewDto> OverviewAsync(
        HttpClient client, SyntheticLedger ledger, DateOnly since)
    {
        var response = await client.GetAsync(
            $"/api/ledgers/{ledger.LedgerId}/overview?today={Today:yyyy-MM-dd}&since={since:yyyy-MM-dd}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var overview = (await response.Content.ReadFromJsonAsync<LedgerOverviewDto>())!;
        Assert.False(overview.Comparison!.NoHistory);
        return overview;
    }

    private static decimal?[] NetWorths(NetWorthHistory history) =>
        [.. history.Points.Select(p => p.NetWorth)];

    /// <summary>
    /// A balance as of the last day of February is held at that day's end and after, and
    /// not at the end of January. Mutation caught: the history valuing the account by the
    /// cash read alone (January holds the balance too), or from the day after its start
    /// date (February does not).
    /// </summary>
    [Fact]
    public async Task A_dated_opening_balance_is_held_from_its_start_date_and_not_before()
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        await CreateBankAccountAsync(client, ledger, "Account B", 500m, EndOfFebruary);

        var history = await HistoryAsync(client, ledger);

        // By hand: A's income alone before B's start date; A's income and B's balance from it.
        Assert.Equal([2_000m, 2_500m, 2_500m], NetWorths(history));
    }

    /// <summary>
    /// The overview's net worth on a month-end before the start date is the history's point
    /// there, and leaves the balance out as it does; on the start date's own month-end both
    /// hold it. Mutation caught: the overview's past day valued by the current-balance read
    /// alone (the end of January holds the balance).
    /// </summary>
    [Fact]
    public async Task The_comparison_with_a_month_end_before_the_start_date_is_the_history_point_there()
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        await CreateBankAccountAsync(client, ledger, "Account B", 500m, EndOfFebruary);

        var history = await HistoryAsync(client, ledger);
        foreach (var (since, byHand) in new[] { (EndOfJanuary, 2_000m), (EndOfFebruary, 2_500m) })
        {
            var comparison = await ComparisonAsync(client, ledger, since);
            Assert.Equal(byHand, comparison.NetWorth.Then);
            var point = Assert.Single(history.Points, p => DateOnly.FromDateTime(p.AsOf) == since);
            Assert.Equal(point.NetWorth, comparison.NetWorth.Then);
        }
    }

    /// <summary>
    /// The running balance stands on the opening balance whatever the dates, so a posting
    /// before the start date already holds it: the balance is held from that posting, less
    /// what the posting took out, and not only from the start date. Mutation caught: the
    /// arrival taken as the start date alone (February leaves the account out).
    /// </summary>
    [Fact]
    public async Task A_posting_before_the_start_date_brings_the_opening_balance_in_from_that_posting()
    {
        var (ledger, _) = await SeedAsync();
        var expense = await ledger.AddCategoryAsync("Category B");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var b = await CreateBankAccountAsync(client, ledger, "Account B", 500m, new DateOnly(2026, 3, 10));
        await ledger.AddTransactionPairAsync(b, expense.Id, -100m, Utc(2026, 2, 5));

        var history = await HistoryAsync(client, ledger);

        // By hand: nothing of B at the end of January; from the posting on, its balance less
        // the payment.
        Assert.Equal([2_000m, 2_400m, 2_400m], NetWorths(history));
        Assert.Equal(2_400m, (await ComparisonAsync(client, ledger, EndOfFebruary)).NetWorth.Then);
        Assert.Equal(2_000m, (await ComparisonAsync(client, ledger, EndOfJanuary)).NetWorth.Then);
    }

    /// <summary>
    /// A balance whose start date is after the caller's today has arrived by no month-end,
    /// but the point at today is the overview's net worth, the current figure, which counts
    /// every account's current balance as the register shows it, that balance included. So
    /// the series' last point is the overview's net worth, the month-ends leave the balance
    /// out, and the comparison counts it as change since the last one. Mutation caught: the
    /// rule applied at today's point too (the last point leaves the balance out, and is not
    /// the overview's figure).
    /// </summary>
    [Fact]
    public async Task A_balance_dated_after_today_is_held_at_todays_point_as_the_overview_holds_it()
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        await CreateBankAccountAsync(client, ledger, "Account E", 500m, new DateOnly(2026, 4, 10));

        var history = await HistoryAsync(client, ledger);
        var overview = await OverviewAsync(client, ledger, EndOfFebruary);

        // By hand: A's income alone at the month-ends; A's income and E's balance today.
        Assert.Equal([2_000m, 2_000m, 2_500m], NetWorths(history));
        Assert.Equal(2_500m, overview.NetWorth);
        Assert.Equal(overview.NetWorth, history.Points[^1].NetWorth);
        Assert.Equal(2_000m, overview.Comparison!.NetWorth.Then);
        Assert.Equal(500m, overview.Comparison.NetWorth.Change);
    }

    // As DI builds them for an MCP call, on the clock given.
    private static AccountsReportingRepository NewReportingRepository(AppDbContext db, TimeProvider clock)
    {
        var balances = new AccountBalancesRepository(db, clock);
        var investment = new InvestmentReportingRepository(db, clock);
        var overview = new OverviewRepository(db, balances, investment);
        return new AccountsReportingRepository(db, balances, investment, overview);
    }

    /// <summary>
    /// An MCP caller sends no date, so the register's now is the server's, as it is for
    /// MCP's net worth and allocation: the history's point at the end of the server's today
    /// holds every account, a balance whose start date is after that today included, and is
    /// net_worth's figure, while the month-ends before it leave the balance out. Read through
    /// the MCP tools on a fixed clock. Mutation caught: the rule applied at every point when
    /// no date is sent (the last point leaves the balance out, and is not net_worth's figure).
    /// </summary>
    [Fact]
    public async Task Without_a_callers_date_the_point_at_the_servers_today_holds_a_balance_dated_after_it()
    {
        var (ledger, _) = await SeedAsync();
        await using (var factory = new ApiFactory(Db).WithoutDevAuth())
        {
            using var client = await AuthedClientAsync(factory, ledger);
            await CreateBankAccountAsync(client, ledger, "Account E", 500m, new DateOnly(2026, 4, 10));
        }

        // The server's clock in the afternoon of the today the endpoint cases send.
        var clock = new TestClock(new DateTimeOffset(Today.ToDateTime(new TimeOnly(15, 0)), TimeSpan.Zero));
        await using var db = Db.NewAppDbContextAsUser(ledger.UserId);
        var repository = NewReportingRepository(db, clock);

        var history = await AccountsTools.NetWorthHistory(
            repository, ledger.LedgerId, Utc(2026, 1, 1), ScheduledBoundary.LastCountedInstant(Today));
        var netWorth = await AccountsTools.NetWorth(repository, ledger.LedgerId);

        Assert.Equal(
            [EndOfJanuary, EndOfFebruary, Today],
            history.Points.Select(p => DateOnly.FromDateTime(p.AsOf)).ToArray());
        // By hand: A's income alone at the month-ends; A's income and E's balance at today's end.
        Assert.Equal([2_000m, 2_000m, 2_500m], NetWorths(history));
        Assert.Equal(2_500m, netWorth.NetWorth);
        Assert.Equal(netWorth.NetWorth, history.Points[^1].NetWorth);
    }

    /// <summary>Counts the statements a context sends.</summary>
    private sealed class Counter : DbCommandInterceptor
    {
        public int Statements { get; private set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            Statements++;
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    // The arrivals of the accounts, read as the net-worth readers read them, from
    // earliestAsked, and the statements they sent.
    private async Task<(IReadOnlyDictionary<Guid, DateTime> Arrivals, int Statements)> ArrivalsAsync(
        SyntheticLedger ledger, IReadOnlyList<OpeningBalanceAccount> accounts, DateTime? earliestAsked)
    {
        var counter = new Counter();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(Db.ServiceConnectionString)
            .AddInterceptors(counter)
            .Options);
        var arrivals = await OpeningBalanceArrival.ArrivalsAsync(
            db, ledger.LedgerId, accounts, earliestAsked, CancellationToken.None);
        return (arrivals, counter.Statements);
    }

    /// <summary>
    /// The arrivals read the postings only of an account started after the earliest instant
    /// asked: one started at or before it has arrived by every instant asked, whichever came
    /// first, its start date or an earlier posting. So asked from after every start date
    /// they send no statement, asked from between the two start dates they read the later
    /// account's postings alone, and every answer is the exact arrivals' answer. The
    /// statement sent with the same accounts, exact and from between, is what the count
    /// sees. Mutation caught: every funded account's postings read whatever the instant
    /// asked (a statement is sent from after every start date).
    /// </summary>
    [Fact]
    public async Task The_arrivals_read_no_postings_of_an_account_started_before_every_instant_asked()
    {
        var (ledger, _) = await SeedAsync();
        var expense = await ledger.AddCategoryAsync("Category B");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var b = await CreateBankAccountAsync(client, ledger, "Account B", 500m, new DateOnly(2026, 3, 10));
        await ledger.AddTransactionPairAsync(b, expense.Id, -100m, Utc(2026, 2, 5));
        var c = await CreateBankAccountAsync(client, ledger, "Account C", 300m, EndOfJanuary);

        List<OpeningBalanceAccount> accounts;
        await using (var read = Db.NewDbContext())
            accounts = [.. (await read.Accounts.AsNoTracking()
                    .Where(a => a.Id == b || a.Id == c)
                    .Select(a => new { a.Id, a.HoldingsAccountId, a.OpeningBalance, a.OpenedOn })
                    .ToListAsync())
                .Select(a => new OpeningBalanceAccount(a.Id, a.HoldingsAccountId, a.OpeningBalance, a.OpenedOn))];

        var exact = await ArrivalsAsync(ledger, accounts, null);
        Assert.Equal(1, exact.Statements);
        Assert.Equal(Utc(2026, 2, 5), exact.Arrivals[b]);
        Assert.Equal(Utc(2026, 1, 31), exact.Arrivals[c]);

        var endOfMarch = ScheduledBoundary.LastCountedInstant(new DateOnly(2026, 3, 31));
        var afterBoth = await ArrivalsAsync(ledger, accounts, endOfMarch);
        Assert.Equal(0, afterBoth.Statements);

        var endOfFebruary = ScheduledBoundary.LastCountedInstant(EndOfFebruary);
        var between = await ArrivalsAsync(ledger, accounts, endOfFebruary);
        Assert.Equal(1, between.Statements);
        Assert.Equal(Utc(2026, 2, 5), between.Arrivals[b]);

        foreach (var (asked, arrivals) in new[] { (endOfMarch, afterBoth.Arrivals), (endOfFebruary, between.Arrivals) })
            foreach (var id in new[] { b, c })
                Assert.Equal(
                    OpeningBalanceArrival.HasArrived(exact.Arrivals, id, asked),
                    OpeningBalanceArrival.HasArrived(arrivals, id, asked));
    }

    /// <summary>
    /// A balance with no start date has no day it arrived, so it is held at every point, as
    /// it always was. Mutation caught: an undated balance treated as arriving at the
    /// account's first posting, which it never has (no point holds it).
    /// </summary>
    [Fact]
    public async Task An_undated_opening_balance_is_held_at_every_point()
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        await CreateBankAccountAsync(client, ledger, "Account C", 700m, openedOn: null);

        var history = await HistoryAsync(client, ledger);

        Assert.Equal([2_700m, 2_700m, 2_700m], NetWorths(history));
        Assert.Equal(2_700m, (await ComparisonAsync(client, ledger, EndOfJanuary)).NetWorth.Then);
    }

    /// <summary>
    /// A zero opening balance with a start date has nothing to arrive, so the account's
    /// postings count from when they were made, before its start date too. Mutation caught:
    /// every dated account bounded by its start date (January and February leave out the
    /// income it took before it).
    /// </summary>
    [Fact]
    public async Task A_zero_opening_balance_leaves_the_accounts_postings_as_they_were()
    {
        var (ledger, _) = await SeedAsync();
        var income = await ledger.AddCategoryAsync("Category D", kind: "income");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var d = await CreateBankAccountAsync(client, ledger, "Account D", 0m, new DateOnly(2026, 3, 10));
        await ledger.AddTransactionPairAsync(d, income.Id, 300m, Utc(2026, 1, 20));

        var history = await HistoryAsync(client, ledger);

        Assert.Equal([2_300m, 2_300m, 2_300m], NetWorths(history));
        Assert.Equal(2_300m, (await ComparisonAsync(client, ledger, EndOfJanuary)).NetWorth.Then);
    }

    /// <summary>
    /// An account in another currency that holds nothing yet needs no rate: a point before
    /// its balance arrives has a figure even where no rate reaches back that far, and names
    /// no missing rate (ADR-0114 D9 nulls only a figure that needs one). From the start
    /// date on, the balance converts at its day's rate. Mutation caught: the balance held
    /// before its start date (the end of January needs the missing rate, and is null).
    /// </summary>
    [Fact]
    public async Task An_account_that_holds_nothing_yet_needs_no_rate()
    {
        var (ledger, _) = await SeedAsync();
        await ledger.AddInvestmentAccountAsync(
            "Brokerage B", openingBalance: 100m, openedOn: EndOfFebruary, currencyCode: "EUR");
        // EUR into the ledger's USD from the twentieth of February only, seeded as the rate
        // fetcher writes it, with its coverage reaching the server's today.
        var serverToday = DateOnly.FromDateTime(DateTime.UtcNow);
        await using (var writer = Db.NewAppDbContextAsUser(ledger.UserId))
        {
            writer.FxRates.Add(new FxRateRow
            {
                Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, FromCurrency = "EUR", ToCurrency = "USD",
                RateDate = new DateOnly(2026, 2, 20), Rate = 1.5m, Source = FxRateSource.Frankfurter,
            });
            writer.FxPairCoverage.Add(new FxPairCoverageRow
            {
                LedgerId = ledger.LedgerId, FromCurrency = "EUR", ToCurrency = "USD", FetchedThroughDate = serverToday,
            });
            await writer.SaveChangesAsync();
        }

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var history = await HistoryAsync(client, ledger);

        // By hand: A's income alone before B's start date; then B's balance at the rate.
        Assert.Equal([2_000m, 2_150m, 2_150m], NetWorths(history));
        Assert.All(history.Points, p => Assert.Empty(p.RateUnavailable));

        var january = await ComparisonAsync(client, ledger, EndOfJanuary);
        Assert.Equal(2_000m, january.NetWorth.Then);
        Assert.Empty(january.RateUnavailable);
    }
}
