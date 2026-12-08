using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Integration.Mcp;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The Net worth report (<c>GET /reports/net-worth-history</c>, ADR-0118): assets,
/// liabilities and net worth at each period end, the change from the point before, the
/// range's end exclusive, its accounts, and an account left out of net worth (FU-113).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class NetWorthReportTests : DatabaseTest
{
    public NetWorthReportTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static async Task<NetWorthHistory> ReportAsync(HttpClient client, Guid ledgerId, string query)
    {
        var response = await client.GetAsync($"/api/ledgers/{ledgerId}/reports/net-worth-history?{query}");
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<NetWorthHistory>())!;
    }

    /// <summary>Leaves the account out of net worth through the editor's own write.</summary>
    private static async Task LeaveOutAsync(HttpClient client, Guid ledgerId, Guid accountId)
    {
        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{ledgerId}/accounts/{accountId}",
            new UpdateAccountRequest { CountsInNetWorth = false });
        Assert.True(patch.StatusCode == HttpStatusCode.OK, await patch.Content.ReadAsStringAsync());
    }

    private sealed record Household(
        SyntheticLedger Ledger, Guid Checking, Guid Card, Guid Club, Guid Income, Guid Expense);

    // Everyday Checking, Travel Card and Club Treasury (synthetic names), all funded on
    // 2025-12-01 so the history starts there. February: a deposit into checking and one into
    // the club. March: a charge on the card. 2026-04-01 at midnight: another deposit into
    // checking, which a range ending at 2026-04-01 does not count.
    private async Task<Household> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Everyday Checking");
        var card = await ledger.AddAccountAsync("Travel Card", "credit_card");
        var club = await ledger.AddBankAccountAsync("Club Treasury");
        var income = await ledger.AddCategoryAsync("Salary", kind: "income");
        var expense = await ledger.AddCategoryAsync("Travel");

        await ledger.AddTransactionPairAsync(checking.Id, income.Id, 1_000m, Utc(2025, 12, 1));
        await ledger.AddTransactionPairAsync(card.Id, expense.Id, -200m, Utc(2025, 12, 1));
        await ledger.AddTransactionPairAsync(club.Id, income.Id, 500m, Utc(2025, 12, 1));
        await ledger.AddTransactionPairAsync(checking.Id, income.Id, 300m, Utc(2026, 2, 10));
        await ledger.AddTransactionPairAsync(club.Id, income.Id, 40m, Utc(2026, 2, 15));
        await ledger.AddTransactionPairAsync(card.Id, expense.Id, -50m, Utc(2026, 3, 5));
        await ledger.AddTransactionPairAsync(checking.Id, income.Id, 1_000m, Utc(2026, 4, 1));
        return new Household(ledger, checking.Id, card.Id, club.Id, income.Id, expense.Id);
    }

    private const string FirstQuarter = "dateMode=Static&from=2026-01-01T00:00:00Z&to=2026-04-01T00:00:00Z&bucket=Month";

    [Fact]
    public async Task Each_point_splits_assets_and_liabilities_and_changes_from_the_point_before()
    {
        var h = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, h.Ledger);

        var report = await ReportAsync(client, h.Ledger.LedgerId, FirstQuarter);

        Assert.Equal("month", report.Interval);
        Assert.Equal("USD", report.CurrencyCode);
        // The end is exclusive: three month ends, and April's first posting is in none.
        Assert.Equal(
            [new DateOnly(2026, 1, 31), new DateOnly(2026, 2, 28), new DateOnly(2026, 3, 31)],
            report.Points.Select(p => DateOnly.FromDateTime(p.AsOf)).ToArray());
        Assert.Equal(new decimal?[] { 1_500m, 1_840m, 1_840m }, report.Points.Select(p => p.Assets).ToArray());
        Assert.Equal(new decimal?[] { -200m, -200m, -250m }, report.Points.Select(p => p.Liabilities).ToArray());
        Assert.Equal(new decimal?[] { 1_300m, 1_640m, 1_590m }, report.Points.Select(p => p.NetWorth).ToArray());

        // The first change is against the end of the period before the first point's.
        var previous = Assert.IsType<NetWorthHistoryPoint>(report.Previous);
        Assert.Equal(new DateOnly(2025, 12, 31), DateOnly.FromDateTime(previous.AsOf));
        Assert.Equal(1_300m, previous.NetWorth);
        Assert.Null(previous.Change);
        Assert.Equal(new decimal?[] { 0m, 340m, -50m }, report.Points.Select(p => p.Change).ToArray());
        Assert.Empty(report.ExcludedAccounts!);
    }

    [Fact]
    public async Task An_account_left_out_is_in_no_figure_and_is_named()
    {
        var h = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, h.Ledger);
        var counted = await ReportAsync(client, h.Ledger.LedgerId, FirstQuarter);

        await LeaveOutAsync(client, h.Ledger.LedgerId, h.Club);
        var report = await ReportAsync(client, h.Ledger.LedgerId, FirstQuarter);

        // Club Treasury held 500, then 540: out of assets and net worth at every point,
        // the previous point included, so the changes move by its own +40 only.
        Assert.Equal(
            counted.Points.Select(p => p.NetWorth - (p.AsOf.Month == 1 ? 500m : 540m)).ToArray(),
            report.Points.Select(p => p.NetWorth).ToArray());
        Assert.Equal(new decimal?[] { 1_000m, 1_300m, 1_300m }, report.Points.Select(p => p.Assets).ToArray());
        Assert.Equal(800m, report.Previous!.NetWorth);
        Assert.Equal(new decimal?[] { 0m, 300m, -50m }, report.Points.Select(p => p.Change).ToArray());
        var excluded = Assert.Single(report.ExcludedAccounts!);
        Assert.Equal(new NetWorthExcludedAccount(h.Club, "Club Treasury", null), excluded);
    }

    [Fact]
    public async Task The_home_tiles_request_returns_the_points_it_returned_before()
    {
        // Defect 1 (ADR-0118): the tile sends the first of next month as `to`, which the
        // endpoint now reads as exclusive, and today, which ends the window at the end of
        // today either way. Its points are the ones the inclusive reading gave.
        var h = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, h.Ledger);

        var report = await ReportAsync(client, h.Ledger.LedgerId,
            "dateMode=Static&from=2025-12-01T00:00:00Z&to=2026-04-01T00:00:00Z&bucket=Month&today=2026-03-20");

        await using var db = Db.NewDbContext();
        var before = await Repository(db).NetWorthHistoryAsync(
            h.Ledger.LedgerId, Utc(2025, 12, 1), Utc(2026, 4, 1), ReportTimeBucket.Month, new DateOnly(2026, 3, 20));

        Assert.Equal(
            before.Points.Select(p => (p.AsOf, p.NetWorth)).ToArray(),
            report.Points.Select(p => (p.AsOf, p.NetWorth)).ToArray());
        Assert.Equal(new DateOnly(2026, 3, 20), DateOnly.FromDateTime(report.Points[^1].AsOf));
    }

    [Fact]
    public async Task The_accounts_filter_values_only_those_accounts()
    {
        var h = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, h.Ledger);

        var report = await ReportAsync(client, h.Ledger.LedgerId, $"{FirstQuarter}&accountIds={h.Card}&accountIds={h.Club}");

        Assert.Equal(new decimal?[] { 500m, 540m, 540m }, report.Points.Select(p => p.Assets).ToArray());
        Assert.Equal(new decimal?[] { -200m, -200m, -250m }, report.Points.Select(p => p.Liabilities).ToArray());
        Assert.Equal(new decimal?[] { 300m, 340m, 290m }, report.Points.Select(p => p.NetWorth).ToArray());
    }

    [Theory]
    [InlineData("category")]
    [InlineData("stranger")]
    public async Task An_account_that_is_not_one_of_the_ledgers_real_accounts_is_refused(string which)
    {
        var h = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, h.Ledger);
        var id = which == "category" ? h.Expense : Guid.NewGuid();

        var response = await client.GetAsync(
            $"/api/ledgers/{h.Ledger.LedgerId}/reports/net-worth-history?{FirstQuarter}&accountIds={id}");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("accountIds must name the ledger's accounts.", await response.Content.ReadAsStringAsync(),
            StringComparison.Ordinal);
    }

    [Fact]
    public async Task One_account_is_in_its_own_currency()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var euro = await ledger.AddBankAccountAsync("Euro Account", currencyCode: "EUR");
        var income = await ledger.AddCategoryAsync("Salary", kind: "income");
        await ledger.AddTransactionPairAsync(euro.Id, income.Id, 700m, Utc(2025, 12, 1));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        var report = await ReportAsync(client, ledger.LedgerId, $"{FirstQuarter}&accountIds={euro.Id}");

        // No rate is needed: the report is the account's, in euros, throughout.
        Assert.Equal("EUR", report.CurrencyCode);
        Assert.All(report.Points, p =>
        {
            Assert.Equal(700m, p.NetWorth);
            Assert.Empty(p.RateUnavailable);
        });
    }

    [Fact]
    public async Task A_sliding_range_resolves_against_the_callers_day()
    {
        var h = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, h.Ledger);

        // Year to date on 2026-03-20: January's and February's ends, then today.
        var report = await ReportAsync(client, h.Ledger.LedgerId,
            "dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true&bucket=Month&today=2026-03-20");

        Assert.Equal(
            [new DateOnly(2026, 1, 31), new DateOnly(2026, 2, 28), new DateOnly(2026, 3, 20)],
            report.Points.Select(p => DateOnly.FromDateTime(p.AsOf)).ToArray());
        Assert.Equal(1_590m, report.Points[^1].NetWorth);
    }

    /// <summary>
    /// With no caller's date the report ends at the server's today, as every other kind
    /// does (<c>ScheduledBoundary.Today</c>'s fallback, ADR-0118 D2): no point after it, so a
    /// row dated later (Scheduled) is in none.
    /// </summary>
    [Fact]
    public async Task With_no_callers_date_it_ends_at_the_servers_today()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Everyday Checking");
        var income = await ledger.AddCategoryAsync("Salary", kind: "income");
        var today = DateTime.UtcNow.Date;
        await ledger.AddTransactionPairAsync(checking.Id, income.Id, 1_000m, today.AddDays(-60));
        await ledger.AddTransactionPairAsync(checking.Id, income.Id, 1_000m, today.AddDays(20));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        var from = new DateTime(today.Year, today.Month, 1, 0, 0, 0, DateTimeKind.Utc).AddMonths(-1);

        var report = await ReportAsync(client, ledger.LedgerId,
            $"dateMode=Static&from={from:yyyy-MM-dd}&to={from.AddMonths(4):yyyy-MM-dd}&bucket=Month");

        Assert.NotEmpty(report.Points);
        Assert.All(report.Points, p => Assert.True(p.AsOf < today.AddDays(1), $"a point at {p.AsOf:O}"));
        Assert.Equal(DateOnly.FromDateTime(today), DateOnly.FromDateTime(report.Points[^1].AsOf));
        Assert.All(report.Points, p => Assert.Equal(1_000m, p.NetWorth));
    }

    /// <summary>
    /// A fixed range wholly after today has no points: nothing after today is valued (call 2),
    /// as a Capital gains or Investment income range after today holds no sale or payment
    /// (their window ends at the Scheduled boundary). Valuing its start would count the
    /// Scheduled rows dated before it.
    /// </summary>
    [Fact]
    public async Task A_range_wholly_after_today_has_no_points()
    {
        var h = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, h.Ledger);

        var report = await ReportAsync(client, h.Ledger.LedgerId,
            "dateMode=Static&from=2026-05-01T00:00:00Z&to=2026-07-01T00:00:00Z&bucket=Month&today=2026-03-15");

        Assert.Empty(report.Points);
        Assert.Null(report.Previous);
    }

    /// <summary>
    /// <c>run_saved_report</c> runs a saved Net worth report with no caller's date, so on the
    /// server's: a fixed range ending after it stops at its end, and one wholly after it has
    /// no points, as the report's endpoint answers.
    /// </summary>
    [Fact]
    public async Task Mcp_run_saved_report_stops_at_the_servers_today()
    {
        var h = await SeedAsync();
        async Task<Guid> SaveAsync(string name, string spec)
        {
            await using var db = Db.NewAppDbContextAsUser(h.Ledger.UserId);
            return (await new SavedReportsRepository(db, TimeProvider.System)
                .CreateAsync(h.Ledger.LedgerId, h.Ledger.UserId, name, spec, "private")).Id;
        }
        var spring = await SaveAsync("Spring", """{"kind":"net-worth","bucket":"Month","dateMode":"Static","from":"2026-01-01T00:00:00Z","to":"2026-07-01T00:00:00Z"}""");
        var summer = await SaveAsync("Summer", """{"kind":"net-worth","bucket":"Month","dateMode":"Static","from":"2026-05-01T00:00:00Z","to":"2026-07-01T00:00:00Z"}""");
        var clock = new TestClock(new DateTimeOffset(2026, 3, 15, 12, 0, 0, TimeSpan.Zero));
        await using var caller = new SavedReportToolsCaller(Db, h.Ledger.UserId, clock);

        var run = (await caller.RunAsync(h.Ledger.LedgerId, spring)).NetWorth!;
        Assert.Equal(
            [new DateOnly(2026, 1, 31), new DateOnly(2026, 2, 28), new DateOnly(2026, 3, 15)],
            run.Points.Select(p => DateOnly.FromDateTime(p.AsOf)).ToArray());
        // April's deposit is Scheduled on the 15th of March: in no point.
        Assert.Equal(1_590m, run.Points[^1].NetWorth);

        Assert.Empty((await caller.RunAsync(h.Ledger.LedgerId, summer)).NetWorth!.Points);
    }

    [Fact]
    public async Task Mcp_net_worth_history_leaves_the_account_out_and_names_it()
    {
        var h = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, h.Ledger);
        await LeaveOutAsync(client, h.Ledger.LedgerId, h.Club);

        await using var db = Db.NewDbContext();
        // The MCP tool's call: no caller's date, an inclusive end.
        var history = await Repository(db).NetWorthHistoryAsync(
            h.Ledger.LedgerId, Utc(2026, 1, 1), Utc(2026, 3, 31), ReportTimeBucket.Month);

        Assert.Equal(new decimal?[] { 800m, 1_100m, 1_050m }, history.Points.Select(p => p.NetWorth).ToArray());
        Assert.Equal(new decimal?[] { 0m, 300m, -50m }, history.Points.Select(p => p.Change).ToArray());
        Assert.Equal(h.Club, Assert.Single(history.ExcludedAccounts!).AccountId);
    }

    private static AccountsReportingRepository Repository(AppDbContext db)
    {
        var balances = new AccountBalancesRepository(db, TimeProvider.System);
        var investment = new InvestmentReportingRepository(db, TimeProvider.System);
        return new AccountsReportingRepository(db, balances, investment, new OverviewRepository(db, balances, investment));
    }
}
