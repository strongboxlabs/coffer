using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Accounts;

/// <summary>
/// FU-113 (ADR-0118): an account its owner leaves out of net worth. The editor's write and
/// read, the MCP setter, and the behavioural gate: with the flag off the account is absent
/// from the overview's net worth, assets and liabilities, the comparison, MCP
/// <c>net_worth</c>; its balance, the sidebar's type and folder totals and Cash ahead are
/// unchanged (ADR-0118 D6). The history's and the reports' side is in NetWorthReportTests and
/// BalancesReportTests.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class CountInNetWorthTests : DatabaseTest
{
    public CountInNetWorthTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateOnly Today = new(2026, 6, 15);

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static async Task<HttpResponseMessage> PatchAsync(HttpClient client, Guid ledgerId, Guid accountId, bool counts) =>
        await client.PatchAsJsonAsync(
            $"/api/ledgers/{ledgerId}/accounts/{accountId}", new UpdateAccountRequest { CountsInNetWorth = counts });

    private static AccountsReportingRepository ReportingRepository(AppDbContext db)
    {
        var balances = new AccountBalancesRepository(db, TimeProvider.System);
        var investment = new InvestmentReportingRepository(db, TimeProvider.System);
        return new AccountsReportingRepository(db, balances, investment, new OverviewRepository(db, balances, investment));
    }

    [Fact]
    public async Task The_editor_writes_the_flag_and_reads_it_back()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var club = await ledger.AddBankAccountAsync("Club Treasury", openingBalance: 1_180m);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        async Task<(bool Detail, bool Summary)> ReadAsync()
        {
            var detail = (await client.GetFromJsonAsync<AccountDetail>($"/api/ledgers/{ledger.LedgerId}/accounts/{club.Id}"))!;
            var list = (await client.GetFromJsonAsync<List<AccountSummary>>($"/api/ledgers/{ledger.LedgerId}/accounts"))!;
            return (detail.CountsInNetWorth, list.Single(a => a.Id == club.Id).CountsInNetWorth);
        }

        // Every account starts counted.
        Assert.Equal((true, true), await ReadAsync());

        // The flag alone is an edit (not an empty patch), and nothing else moves.
        var patch = await PatchAsync(client, ledger.LedgerId, club.Id, counts: false);
        Assert.True(patch.StatusCode == HttpStatusCode.OK, await patch.Content.ReadAsStringAsync());
        Assert.Equal((false, false), await ReadAsync());
        var detail = (await client.GetFromJsonAsync<AccountDetail>($"/api/ledgers/{ledger.LedgerId}/accounts/{club.Id}"))!;
        Assert.Equal("Club Treasury", detail.Name);
        Assert.Equal(1_180m, detail.OpeningBalance);

        // An edit that does not name it leaves it as it is.
        var rename = await client.PatchAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/accounts/{club.Id}", new UpdateAccountRequest { Name = "Club Treasury" });
        Assert.Equal(HttpStatusCode.OK, rename.StatusCode);
        Assert.Equal((false, false), await ReadAsync());

        Assert.Equal(HttpStatusCode.OK, (await PatchAsync(client, ledger.LedgerId, club.Id, counts: true)).StatusCode);
        Assert.Equal((true, true), await ReadAsync());
    }

    [Fact]
    public async Task The_flag_is_accepted_on_a_category_where_it_is_inert()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var category = await ledger.AddCategoryAsync("Dues");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        Assert.Equal(HttpStatusCode.OK, (await PatchAsync(client, ledger.LedgerId, category.Id, counts: false)).StatusCode);
    }

    [Fact]
    public async Task Left_out_it_leaves_net_worth_and_keeps_its_balance_the_sidebars_totals_and_cash_ahead()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Everyday Checking", openingBalance: 4_218.40m);
        var club = await ledger.AddBankAccountAsync("Club Treasury", openingBalance: 1_180m);
        var card = await ledger.AddAccountAsync("Travel Card", "credit_card", openingBalance: -612.08m);
        var dues = await ledger.AddCategoryAsync("Dues");
        // Dated before the comparison's month end, so the ledger has a history there.
        await ledger.AddTransactionPairAsync(club.Id, dues.Id, 60m, Utc(2026, 5, 1));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        // In a folder, and paid from by a reminder, so the folder's total and Cash ahead
        // read it.
        var folder = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/account-folders",
            new CreateAccountFolderRequest { AccountType = "bank", Name = "Kept for others" });
        var folderId = (await folder.Content.ReadFromJsonAsync<AccountFolderDto>())!.Id;
        Assert.True((await client.PutAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/accounts/{club.Id}/folder",
            new SetAccountFolderRequest { FolderId = folderId })).IsSuccessStatusCode);
        var reminder = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/reminders", new CreateReminderRequest
        {
            Rrule = "FREQ=MONTHLY;BYMONTHDAY=20",
            StartDate = Today.AddDays(5),
            Payee = "Payee A",
            SourceAccountId = club.Id,
            Postings = [new TransactionPosting { CounterpartyAccountId = dues.Id, Amount = -25m }],
        });
        Assert.True(reminder.StatusCode == HttpStatusCode.Created, await reminder.Content.ReadAsStringAsync());

        async Task<(LedgerOverviewDto Overview, AccountSubtotalsDto Subtotals, List<AccountBalanceDto> Balances, BalanceForecastDto Forecast)> ReadAsync() => (
            (await client.GetFromJsonAsync<LedgerOverviewDto>($"/api/ledgers/{ledger.LedgerId}/overview?today={Today:yyyy-MM-dd}&since=2026-05-31"))!,
            (await client.GetFromJsonAsync<AccountSubtotalsDto>($"/api/ledgers/{ledger.LedgerId}/accounts/subtotals?today={Today:yyyy-MM-dd}"))!,
            (await client.GetFromJsonAsync<List<AccountBalanceDto>>($"/api/ledgers/{ledger.LedgerId}/accounts/balances?today={Today:yyyy-MM-dd}"))!,
            (await client.GetFromJsonAsync<BalanceForecastDto>($"/api/ledgers/{ledger.LedgerId}/accounts/balance-forecast?today={Today:yyyy-MM-dd}&days=30"))!);

        var counted = await ReadAsync();
        Assert.Equal(4_218.40m + 1_240m - 612.08m, counted.Overview.NetWorth);

        Assert.Equal(HttpStatusCode.OK, (await PatchAsync(client, ledger.LedgerId, club.Id, counts: false)).StatusCode);
        var left = await ReadAsync();

        // Net worth, assets, liabilities and the comparison leave it out.
        Assert.Equal(4_218.40m - 612.08m, left.Overview.NetWorth);
        Assert.Equal(4_218.40m, left.Overview.TotalAssets);
        Assert.Equal(-612.08m, left.Overview.TotalLiabilities);
        Assert.Equal(4_218.40m - 612.08m, left.Overview.Comparison!.NetWorth.Then);
        Assert.Equal(1_240m, counted.Overview.Comparison!.NetWorth.Then - left.Overview.Comparison.NetWorth.Then);
        // It stays in its group, with its balance and the flag, and in the bank subtotal.
        var row = left.Overview.AccountGroups.SelectMany(g => g.Accounts).Single(a => a.Id == club.Id);
        Assert.Equal(1_240m, row.Balance);
        Assert.False(row.CountsInNetWorth);
        Assert.Equal(
            counted.Overview.AccountGroups.Select(g => (g.AccountType, g.Subtotal)).ToArray(),
            left.Overview.AccountGroups.Select(g => (g.AccountType, g.Subtotal)).ToArray());
        // The sidebar's type and folder totals and its balance, unchanged.
        Assert.Equal(
            counted.Subtotals.Types.Select(t => (t.AccountType, t.Amount)).ToArray(),
            left.Subtotals.Types.Select(t => (t.AccountType, t.Amount)).ToArray());
        Assert.Equal(1_240m, left.Subtotals.Folders.Single(f => f.FolderId == folderId).Amount);
        Assert.Equal(1_240m, left.Balances.Single(b => b.AccountId == club.Id).Balance);
        // Cash ahead, unchanged: the account is still in it.
        var forecastRow = Assert.Single(left.Forecast.Accounts);
        Assert.Equal(club.Id, forecastRow.AccountId);
        Assert.Equal(
            Assert.Single(counted.Forecast.Accounts).Points.Select(p => p.Balance).ToArray(),
            forecastRow.Points.Select(p => p.Balance).ToArray());

        // MCP net_worth: the totals leave it out; the breakdown lists it, flagged.
        await using var db = Db.NewDbContext();
        var mcp = await ReportingRepository(db).NetWorthAsync(ledger.LedgerId, Today);
        Assert.Equal(left.Overview.NetWorth, mcp.NetWorth);
        Assert.Equal(left.Overview.TotalAssets, mcp.TotalAssets);
        var line = mcp.Breakdown.Single(l => l.AccountId == club.Id);
        Assert.False(line.CountsInNetWorth);
        Assert.Equal(1_240m, line.Balance);
        Assert.True(mcp.Breakdown.Single(l => l.AccountId == checking.Id).CountsInNetWorth);
        // list_accounts names the flag.
        var listed = await ReportingRepository(db).ListAccountsAsync(
            ledger.LedgerId, includeCategories: false, includeInactive: true, type: null, today: Today);
        Assert.False(listed.Single(a => a.Id == club.Id).CountsInNetWorth);
        Assert.True(listed.Single(a => a.Id == card.Id).CountsInNetWorth);
    }

    [Fact]
    public async Task The_mcp_setter_previews_writes_and_refuses_another_ledgers_account()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var club = await ledger.AddBankAccountAsync("Club Treasury", openingBalance: 1_180m);
        var other = await SyntheticLedger.CreateAsync(Db);
        var stranger = await other.AddBankAccountAsync("Someone Else's");
        var guard = McpTestGuard.Writable();

        await using var db = Db.NewServiceFactory().Create();
        var accounts = new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System);
        var read = ReportingRepository(db);

        var preview = await McpWriteTools.SetAccountCountsInNetWorth(
            guard, accounts, read, ledger.LedgerId, club.Id, countsInNetWorth: false, dryRun: true);
        Assert.True(preview.Ok);
        Assert.Equal("true", preview.Before);
        Assert.Equal("false", preview.After);
        await using (var check = Db.NewDbContext())
            Assert.True((await check.Accounts.SingleAsync(a => a.Id == club.Id)).CountsInNetWorth);

        var written = await McpWriteTools.SetAccountCountsInNetWorth(
            guard, accounts, read, ledger.LedgerId, club.Id, countsInNetWorth: false);
        Assert.True(written.Ok);
        Assert.Equal(("true", "false"), (written.Before, written.After));
        await using (var check = Db.NewDbContext())
            Assert.False((await check.Accounts.SingleAsync(a => a.Id == club.Id)).CountsInNetWorth);

        var refused = await McpWriteTools.SetAccountCountsInNetWorth(
            guard, accounts, read, ledger.LedgerId, stranger.Id, countsInNetWorth: false);
        Assert.False(refused.Ok);
        Assert.Equal("account-not-in-ledger", refused.Error);
        await using (var check = Db.NewDbContext())
            Assert.True((await check.Accounts.SingleAsync(a => a.Id == stranger.Id)).CountsInNetWorth);

        Assert.Contains("set_account_counts_in_net_worth", McpWriteTools.ToolNames);
    }
}
