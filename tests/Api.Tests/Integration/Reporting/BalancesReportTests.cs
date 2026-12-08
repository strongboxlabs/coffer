using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The Account balances report (<c>GET /reports/balances</c>, ADR-0118): every account's
/// balance at the end of a day, grouped by type or folder, net worth without an account left
/// out of it (FU-113) while its group's subtotal keeps it, and the drill a net-worth point
/// opens, whose net worth IS the point.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BalancesReportTests : DatabaseTest
{
    public BalancesReportTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Today = "2026-06-15";

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static async Task<T> GetAsync<T>(HttpClient client, string url)
    {
        var response = await client.GetAsync(url);
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static Task<BalancesResult> BalancesAsync(HttpClient client, Guid ledgerId, string query) =>
        GetAsync<BalancesResult>(client, $"/api/ledgers/{ledgerId}/reports/balances?{query}&today={Today}");

    private sealed record World(
        SyntheticLedger Ledger, Guid Checking, Guid Club, Guid Card, Guid ClosedCard, Guid OldSavings,
        Guid Brokerage, Guid Retirement, Guid Home, Guid Mortgage, Guid LastCheckingHeader, Guid BuyHeader);

    // Synthetic names, small figures. Everyday Checking funds a brokerage that buys in
    // January and is revalued in March and June; Retirement Account's opening balance is
    // dated 2026-04-10, so it is held from then on; Club Treasury is left out of net worth;
    // one inactive account is empty and one still owes.
    private async Task<(World World, HttpClient Client, ApiFactory Factory)> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Everyday Checking");
        var club = await ledger.AddBankAccountAsync("Club Treasury");
        var oldSavings = await ledger.AddBankAccountAsync("Old Savings");
        var card = await ledger.AddAccountAsync("Travel Card", "credit_card");
        var closedCard = await ledger.AddAccountAsync("Closed Card", "credit_card", openingBalance: -10m);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var retirement = await ledger.AddInvestmentAccountAsync(
            "Retirement Account", withHoldingsSibling: false, openingBalance: 1_000m, openedOn: new DateOnly(2026, 4, 10));
        var home = await ledger.AddAccountAsync("Home", "asset", openingBalance: 3_000m);
        var mortgage = await ledger.AddAccountAsync("Home Mortgage", "loan", openingBalance: -4_000m);
        var income = await ledger.AddCategoryAsync("Salary", kind: "income");
        var expense = await ledger.AddCategoryAsync("Groceries");
        var fund = await ledger.AddSecurityAsync("US Total Market Index", "USTM");

        await ledger.AddTransactionPairAsync(checking.Id, income.Id, 1_000m, Utc(2025, 12, 1));
        await ledger.AddTransactionPairAsync(card.Id, expense.Id, -200m, Utc(2025, 12, 1));
        await ledger.AddTransactionPairAsync(club.Id, income.Id, 500m, Utc(2025, 12, 1));
        await ledger.AddTransactionPairAsync(brokerage.Id, checking.Id, 400m, Utc(2026, 1, 15));
        var buy = await ledger.AddInvestmentBuyAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, fund, quantity: 10m, unitPrice: 30m, postedAt: Utc(2026, 1, 20));
        // The overview reads the holdings projection, whose row a raw seed writes itself.
        await ledger.AddHoldingAsync(brokerage.HoldingsAccountId!.Value, fund, quantity: 10m, costBasis: 300m);
        await ledger.RecomputeHoldingsAsync();
        await ledger.AddSecurityPriceAsync(fund, 35m, Utc(2026, 3, 1));
        await ledger.AddSecurityPriceAsync(fund, 40m, Utc(2026, 6, 1));
        await ledger.AddTransactionPairAsync(checking.Id, income.Id, 300m, Utc(2026, 2, 10));
        var (lastLeg, _) = await ledger.AddTransactionPairAsync(checking.Id, expense.Id, -120m, Utc(2026, 5, 20));
        await ledger.AddTransactionPairAsync(checking.Id, income.Id, 50m, Utc(2026, 6, 10));
        await ledger.SetIsActiveAsync(oldSavings.Id, false);
        await ledger.SetIsActiveAsync(closedCard.Id, false);

        var factory = new ApiFactory(Db).WithoutDevAuth();
        var client = await ClientAsync(factory, ledger);
        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/accounts/{club.Id}", new UpdateAccountRequest { CountsInNetWorth = false });
        Assert.True(patch.StatusCode == HttpStatusCode.OK, await patch.Content.ReadAsStringAsync());

        var world = new World(
            ledger, checking.Id, club.Id, card.Id, closedCard.Id, oldSavings.Id, brokerage.Id, retirement.Id, home.Id,
            mortgage.Id, await ledger.ResolveHeaderIdAsync(lastLeg), await ledger.ResolveHeaderIdAsync(buy));
        return (world, client, factory);
    }

    [Fact]
    public async Task By_type_each_group_keeps_every_account_and_net_worth_leaves_one_out()
    {
        var (w, client, factory) = await SeedAsync();
        await using var host = factory;
        using var http = client;

        var result = await BalancesAsync(client, w.Ledger.LedgerId, "asOf=EndOfLastMonth&grouping=Type");

        Assert.Equal(new DateOnly(2026, 5, 31), result.AsOf);
        Assert.Equal(new DateTime(2026, 6, 1, 0, 0, 0, DateTimeKind.Utc).AddTicks(-10), result.AsOfUtc);
        Assert.Equal("Type", result.Grouping);
        Assert.Equal("USD", result.CurrencyCode);

        Assert.Equal(["bank", "credit_card", "investment", "asset", "loan"], result.Groups.Select(g => g.Key!).ToArray());
        Assert.All(result.Groups, g => Assert.Null(g.FolderPath));
        // Club Treasury stays in the bank subtotal; the empty inactive Old Savings is not
        // listed, the inactive Closed Card that still owes is.
        var bank = result.Groups[0];
        Assert.Equal(["Club Treasury", "Everyday Checking"], bank.Accounts.Select(a => a.Name).ToArray());
        Assert.Equal(1_280m, bank.Subtotal);
        Assert.False(bank.Accounts[0].CountsInNetWorth);
        Assert.Equal(["Closed Card", "Travel Card"], result.Groups[1].Accounts.Select(a => a.Name).ToArray());
        Assert.False(result.Groups[1].Accounts[0].IsActive);
        Assert.Equal(-210m, result.Groups[1].Subtotal);
        // The brokerage: cash 400 − 300, plus 10 shares at March's 35. The retirement
        // account's balance arrived on 2026-04-10.
        Assert.Equal(new decimal?[] { 450m, 1_000m }, result.Groups[2].Accounts.Select(a => a.Balance).ToArray());
        Assert.Equal(3_000m, result.Groups[3].Subtotal);
        Assert.Equal(-4_000m, result.Groups[4].Subtotal);

        Assert.Equal(1_520m, result.GroupsTotal);
        Assert.Equal(1_020m, result.NetWorth);
        Assert.Equal(new NetWorthExcludedAccount(w.Club, "Club Treasury", 500m), Assert.Single(result.ExcludedAccounts));
        Assert.Empty(result.RateUnavailable);
    }

    [Fact]
    public async Task Each_balance_names_the_last_transaction_it_counts()
    {
        var (w, client, factory) = await SeedAsync();
        await using var host = factory;
        using var http = client;

        var result = await BalancesAsync(client, w.Ledger.LedgerId, "asOf=2026-05-31");
        var rows = result.Groups.SelectMany(g => g.Accounts).ToDictionary(a => a.AccountId);

        // The register opens at the row whose running balance this is.
        Assert.Equal(w.LastCheckingHeader, rows[w.Checking].LastHeaderId);
        Assert.Equal(w.BuyHeader, rows[w.Brokerage].LastHeaderId);
        // An opening balance alone opens the register at its start.
        Assert.Null(rows[w.Home].LastHeaderId);
        Assert.Null(rows[w.Retirement].LastHeaderId);
    }

    [Fact]
    public async Task By_folder_each_account_is_in_its_own_folder_and_the_rest_come_last()
    {
        var (w, client, factory) = await SeedAsync();
        await using var host = factory;
        using var http = client;
        var folders = $"/api/ledgers/{w.Ledger.LedgerId}/account-folders";
        async Task<Guid> FolderAsync(string name, Guid? parent)
        {
            var response = await client.PostAsJsonAsync(
                folders, new CreateAccountFolderRequest { AccountType = "bank", Name = name, ParentId = parent });
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<AccountFolderDto>())!.Id;
        }
        async Task FileAsync(Guid account, Guid folder) =>
            Assert.True((await client.PutAsJsonAsync(
                $"/api/ledgers/{w.Ledger.LedgerId}/accounts/{account}/folder",
                new SetAccountFolderRequest { FolderId = folder })).IsSuccessStatusCode);
        var household = await FolderAsync("Household", null);
        var joint = await FolderAsync("Joint", household);
        await FileAsync(w.Club, household);
        await FileAsync(w.Checking, joint);

        var result = await BalancesAsync(client, w.Ledger.LedgerId, "asOf=2026-05-31&grouping=Folder");

        Assert.Equal("Folder", result.Grouping);
        Assert.Equal(new string?[] { household.ToString(), joint.ToString(), null }, result.Groups.Select(g => g.Key).ToArray());
        Assert.Equal(["Household"], result.Groups[0].FolderPath!);
        Assert.Equal(["Household", "Joint"], result.Groups[1].FolderPath!);
        Assert.Null(result.Groups[2].FolderPath);
        // Folders do not nest here: Household holds Club Treasury alone.
        Assert.Equal(500m, result.Groups[0].Subtotal);
        Assert.Equal(780m, result.Groups[1].Subtotal);
        Assert.Equal(1_520m, result.GroupsTotal);
        Assert.Equal(1_020m, result.NetWorth);
    }

    /// <summary>
    /// THE GATE (ADR-0118 D4): a net-worth point opens the balances on its day, and the panel's net
    /// worth is the point's, for every period and for today's point, with and without an
    /// account filter, across a dated opening balance's arrival and a revaluation.
    /// </summary>
    [Theory]
    [InlineData("dateMode=Static&from=2026-04-08T00:00:00Z&to=2026-04-12T00:00:00Z&bucket=Day", "")]
    [InlineData("dateMode=Static&from=2026-01-01T00:00:00Z&to=2026-07-01T00:00:00Z&bucket=Month", "")]
    [InlineData("dateMode=Static&from=2026-01-01T00:00:00Z&to=2026-07-01T00:00:00Z&bucket=Quarter", "")]
    [InlineData("dateMode=Static&from=2025-01-01T00:00:00Z&to=2027-01-01T00:00:00Z&bucket=Year", "")]
    [InlineData("dateMode=Static&from=2026-01-01T00:00:00Z&to=2026-07-01T00:00:00Z&bucket=Month", "brokerage+retirement+club")]
    public async Task A_points_balances_add_up_to_the_point(string range, string filter)
    {
        var (w, client, factory) = await SeedAsync();
        await using var host = factory;
        using var http = client;
        var accounts = filter.Length == 0
            ? string.Empty
            : $"&accountIds={w.Brokerage}&accountIds={w.Retirement}&accountIds={w.Club}";

        var history = await GetAsync<NetWorthHistory>(client,
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/net-worth-history?{range}{accounts}&today={Today}");
        Assert.True(history.Points.Count >= 2);

        foreach (var point in history.Points)
        {
            var day = DateOnly.FromDateTime(point.AsOf);
            var panel = await BalancesAsync(client, w.Ledger.LedgerId, $"asOf={day:yyyy-MM-dd}&grouping=Type{accounts}");
            Assert.True(point.NetWorth == panel.NetWorth, $"{day}: point {point.NetWorth}, panel {panel.NetWorth}");
        }
    }

    [Theory]
    [InlineData("asOf=2026-06-16", "asOf must be today or earlier.")]
    [InlineData("asOf=yesterday", "asOf must be Today, EndOfLastMonth, EndOfLastQuarter, EndOfLastYear or a yyyy-MM-dd date.")]
    [InlineData("grouping=Security", "grouping must be Type or Folder.")]
    public async Task A_question_the_report_cannot_answer_is_refused(string query, string message)
    {
        var (w, client, factory) = await SeedAsync();
        await using var host = factory;
        using var http = client;

        var response = await client.GetAsync($"/api/ledgers/{w.Ledger.LedgerId}/reports/balances?{query}&today={Today}");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(message, await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_account_filter_naming_a_category_is_refused()
    {
        var (w, client, factory) = await SeedAsync();
        await using var host = factory;
        using var http = client;
        var category = await w.Ledger.AddCategoryAsync("Not An Account");

        var response = await client.GetAsync(
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/balances?accountIds={category.Id}&today={Today}");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("accountIds must name the ledger's accounts.", await response.Content.ReadAsStringAsync(),
            StringComparison.Ordinal);
    }

    [Fact]
    public async Task Today_values_every_account_as_now()
    {
        var (w, client, factory) = await SeedAsync();
        await using var host = factory;
        using var http = client;

        var result = await BalancesAsync(client, w.Ledger.LedgerId, "asOf=Today");
        var overview = await GetAsync<LedgerOverviewDto>(client, $"/api/ledgers/{w.Ledger.LedgerId}/overview?today={Today}");

        Assert.Equal(new DateOnly(2026, 6, 15), result.AsOf);
        // The type subtotals are the sidebar's (the overview's), the left-out account included.
        Assert.Equal(
            overview.AccountGroups.SelectMany(g => g.Accounts).Select(a => (a.Name, a.Balance)).OrderBy(a => a.Name, StringComparer.Ordinal).ToArray(),
            result.Groups.SelectMany(g => g.Accounts).Select(a => (a.Name, a.Balance)).Append(("Old Savings", 0m)).OrderBy(a => a.Name, StringComparer.Ordinal).ToArray());
        Assert.Equal(
            overview.AccountGroups.Select(g => (g.AccountType, g.Subtotal)).ToArray(),
            result.Groups.Select(g => (g.Key!, g.Subtotal)).ToArray());
        Assert.Equal(overview.NetWorth, result.NetWorth);
    }
}
