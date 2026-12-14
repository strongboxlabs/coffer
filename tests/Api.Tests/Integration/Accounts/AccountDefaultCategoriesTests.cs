using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Accounts;

/// <summary>
/// FU-055 (ADR-0123): an investment account may name a default dividend category and a
/// default fee category. They are stored on the account, validated as categories of the
/// ledger, kept through a category merge, and cleared when the category is deleted.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class AccountDefaultCategoriesTests : DatabaseTest
{
    public AccountDefaultCategoriesTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookieValue = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookieValue}");
        return client;
    }

    private static async Task<string?> CodeOfAsync(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();

    private async Task<(SyntheticLedger Ledger, Guid Dividend, Guid Fee, Guid Spare)> LedgerWithCategoriesAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var dividend = await ledger.AddCategoryAsync("dividend-income");
        var fee = await ledger.AddCategoryAsync("investment-fees");
        var spare = await ledger.AddCategoryAsync("spare");
        return (ledger, dividend.Id, fee.Id, spare.Id);
    }

    private static string Accounts(SyntheticLedger l) => $"/api/ledgers/{l.LedgerId}/accounts";

    private static async Task<Guid> CreateBrokerageAsync(HttpClient client, SyntheticLedger l, AccountDefaultsDto? defaults)
    {
        var resp = await client.PostAsJsonAsync(
            Accounts(l),
            new CreateAccountRequest { Name = "Brokerage One", AccountType = "investment", Defaults = defaults });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<AccountSummary>())!.Id;
    }

    [Fact]
    public async Task Both_defaults_are_stored_and_read_back_on_the_detail_and_the_list()
    {
        var (ledger, dividend, fee, _) = await LedgerWithCategoriesAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        var id = await CreateBrokerageAsync(client, ledger,
            new AccountDefaultsDto { DividendCategoryId = dividend, FeeCategoryId = fee });

        var detail = await client.GetFromJsonAsync<AccountDetail>($"{Accounts(ledger)}/{id}");
        Assert.Equal(dividend, detail!.Defaults!.DividendCategoryId);
        Assert.Equal(fee, detail.Defaults.FeeCategoryId);
        var list = await client.GetFromJsonAsync<List<AccountSummary>>(Accounts(ledger));
        Assert.Equal(dividend, list!.Single(a => a.Id == id).Defaults!.DividendCategoryId);
    }

    [Fact]
    public async Task An_account_with_no_defaults_reads_none()
    {
        var (ledger, _, _, _) = await LedgerWithCategoriesAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        var id = await CreateBrokerageAsync(client, ledger, defaults: null);

        var detail = await client.GetFromJsonAsync<AccountDetail>($"{Accounts(ledger)}/{id}");
        Assert.Null(detail!.Defaults);
    }

    [Fact]
    public async Task An_edit_replaces_the_pair_and_a_pair_of_nulls_clears_it()
    {
        var (ledger, dividend, fee, spare) = await LedgerWithCategoriesAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        var id = await CreateBrokerageAsync(client, ledger,
            new AccountDefaultsDto { DividendCategoryId = dividend, FeeCategoryId = fee });
        var url = $"{Accounts(ledger)}/{id}";

        var replace = await client.PatchAsJsonAsync(url, new UpdateAccountRequest
        {
            Defaults = new AccountDefaultsDto { DividendCategoryId = spare, FeeCategoryId = null },
        });
        Assert.Equal(HttpStatusCode.OK, replace.StatusCode);
        var replaced = (await client.GetFromJsonAsync<AccountDetail>(url))!.Defaults!;
        Assert.Equal(spare, replaced.DividendCategoryId);
        Assert.Null(replaced.FeeCategoryId);

        // An edit that does not mention defaults leaves them alone.
        await client.PatchAsJsonAsync(url, new UpdateAccountRequest { Name = "Renamed" });
        Assert.Equal(spare, (await client.GetFromJsonAsync<AccountDetail>(url))!.Defaults!.DividendCategoryId);

        var clear = await client.PatchAsJsonAsync(url, new UpdateAccountRequest { Defaults = new AccountDefaultsDto() });
        Assert.Equal(HttpStatusCode.OK, clear.StatusCode);
        Assert.Null((await client.GetFromJsonAsync<AccountDetail>(url))!.Defaults);
    }

    [Fact]
    public async Task A_default_that_is_not_a_category_of_the_ledger_is_refused()
    {
        var (ledger, dividend, _, _) = await LedgerWithCategoriesAsync();
        var other = await SyntheticLedger.CreateAsync(Db);
        var foreign = await other.AddCategoryAsync("foreign");
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        foreach (var bad in new[] { foreign.Id, bank.Id, Guid.NewGuid() })
        {
            var resp = await client.PostAsJsonAsync(
                Accounts(ledger),
                new CreateAccountRequest
                {
                    Name = "Brokerage",
                    AccountType = "investment",
                    Defaults = new AccountDefaultsDto { DividendCategoryId = bad, FeeCategoryId = dividend },
                });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
            Assert.Equal("account-defaults-invalid", await CodeOfAsync(resp));
        }
        var list = await client.GetFromJsonAsync<List<AccountSummary>>(Accounts(ledger));
        Assert.DoesNotContain(list!, a => a.Name == "Brokerage");
    }

    [Fact]
    public async Task Only_an_investment_account_takes_defaults()
    {
        var (ledger, dividend, _, _) = await LedgerWithCategoriesAsync();
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        var create = await client.PostAsJsonAsync(
            Accounts(ledger),
            new CreateAccountRequest
            {
                Name = "Savings",
                AccountType = "bank",
                Defaults = new AccountDefaultsDto { DividendCategoryId = dividend },
            });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, create.StatusCode);
        Assert.Equal("account-defaults-not-allowed", await CodeOfAsync(create));

        var update = await client.PatchAsJsonAsync($"{Accounts(ledger)}/{bank.Id}", new UpdateAccountRequest
        {
            Defaults = new AccountDefaultsDto { FeeCategoryId = dividend },
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, update.StatusCode);
        Assert.Equal("account-defaults-not-allowed", await CodeOfAsync(update));
    }

    [Fact]
    public async Task A_category_merge_carries_the_default_to_the_survivor()
    {
        var (ledger, dividend, fee, spare) = await LedgerWithCategoriesAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        var id = await CreateBrokerageAsync(client, ledger,
            new AccountDefaultsDto { DividendCategoryId = dividend, FeeCategoryId = fee });

        var merge = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/categories/{dividend}/merge",
            new MergeCategoryRequest(spare));
        Assert.Equal(HttpStatusCode.OK, merge.StatusCode);

        var defaults = (await client.GetFromJsonAsync<AccountDetail>($"{Accounts(ledger)}/{id}"))!.Defaults!;
        Assert.Equal(spare, defaults.DividendCategoryId);
        Assert.Equal(fee, defaults.FeeCategoryId);
    }

    [Fact]
    public async Task Deleting_a_default_category_clears_only_that_default()
    {
        var (ledger, dividend, fee, _) = await LedgerWithCategoriesAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        var id = await CreateBrokerageAsync(client, ledger,
            new AccountDefaultsDto { DividendCategoryId = dividend, FeeCategoryId = fee });

        var delete = await client.DeleteAsync($"/api/ledgers/{ledger.LedgerId}/categories/{fee}");
        Assert.True(delete.IsSuccessStatusCode, await delete.Content.ReadAsStringAsync());

        var defaults = (await client.GetFromJsonAsync<AccountDetail>($"{Accounts(ledger)}/{id}"))!.Defaults!;
        Assert.Equal(dividend, defaults.DividendCategoryId);
        Assert.Null(defaults.FeeCategoryId);
        // The account itself survives, with its type intact.
        await using var db = Db.NewDbContext();
        Assert.Equal("investment", await db.Accounts.Where(a => a.Id == id).Select(a => a.AccountType).SingleAsync());
    }
}
