using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// FU-030: <c>POST /transactions/bulk-approve</c> clears the review flag on the
/// selected rows that are waiting for it and says how many it cleared.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BulkApproveTests : DatabaseTest
{
    public BulkApproveTests(PostgresFixture fixture, ITestOutputHelper output)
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

    /// <summary>Raise the review flag on headers, through EF: the seeders create reviewed rows.</summary>
    private async Task FlagForReviewAsync(params Guid[] headerIds)
    {
        await using var db = Db.NewDbContext();
        await db.TxnHeaders
            .Where(h => headerIds.Contains(h.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(h => h.NeedsReview, _ => true));
    }

    private async Task<bool> NeedsReviewAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => h.Id == headerId).Select(h => h.NeedsReview).SingleAsync();
    }

    private sealed record Seeded(SyntheticLedger Ledger, Guid BankId, IReadOnlyList<Guid> Headers);

    private async Task<Seeded> SeedAsync(int count)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("groceries");
        var first = new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc);
        for (var i = 0; i < count; i++)
        {
            await ledger.AddTransactionPairAsync(
                fromAccountId: bank.Id, toAccountId: groceries.Id, amount: -(10m + i),
                postedAt: first.AddDays(i), payee: $"merchant-{i:D3}");
        }
        await using var db = Db.NewDbContext();
        var ids = await db.TxnHeaders
            .Where(h => h.LedgerId == ledger.LedgerId)
            .OrderBy(h => h.PostedAt)
            .Select(h => h.Id)
            .ToListAsync();
        await FlagForReviewAsync(ids.ToArray());
        return new Seeded(ledger, bank.Id, ids);
    }

    [Fact]
    public async Task An_explicit_selection_is_cleared_and_counted()
    {
        var seed = await SeedAsync(3);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions/bulk-approve",
            new { selection = new { kind = "explicit", accountId = seed.BankId, headerIds = seed.Headers.Take(2).ToArray() } });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(2, (await response.Content.ReadFromJsonAsync<BulkApproveResponse>())!.Approved);
        Assert.False(await NeedsReviewAsync(seed.Headers[0]));
        Assert.False(await NeedsReviewAsync(seed.Headers[1]));
        Assert.True(await NeedsReviewAsync(seed.Headers[2]));
    }

    [Fact]
    public async Task A_row_already_approved_is_not_counted_again()
    {
        var seed = await SeedAsync(2);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);
        var body = new { selection = new { kind = "explicit", accountId = seed.BankId, headerIds = seed.Headers.ToArray() } };
        var url = $"/api/ledgers/{seed.Ledger.LedgerId}/transactions/bulk-approve";

        var first = await client.PostAsJsonAsync(url, body);
        var second = await client.PostAsJsonAsync(url, body);

        Assert.Equal(2, (await first.Content.ReadFromJsonAsync<BulkApproveResponse>())!.Approved);
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Equal(0, (await second.Content.ReadFromJsonAsync<BulkApproveResponse>())!.Approved);
    }

    [Fact]
    public async Task A_select_all_over_the_review_queue_clears_only_what_the_view_shows()
    {
        var seed = await SeedAsync(3);
        await seed.Ledger.HideTransactionAsync(seed.Headers[2]);
        await FlagForReviewAsync(seed.Headers[2]); // hidden but still flagged: not in the view
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions/bulk-approve",
            new
            {
                selection = new
                {
                    kind = "all",
                    accountId = seed.BankId,
                    statusFilter = "needs_review",
                    selectedAt = DateTime.UtcNow.AddSeconds(1),
                },
            });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(2, (await response.Content.ReadFromJsonAsync<BulkApproveResponse>())!.Approved);
        Assert.False(await NeedsReviewAsync(seed.Headers[0]));
        Assert.False(await NeedsReviewAsync(seed.Headers[1]));
        Assert.True(await NeedsReviewAsync(seed.Headers[2]));
    }

    [Fact]
    public async Task A_selection_with_a_read_only_row_is_refused_whole()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var category = await ledger.AddCategoryAsync("groceries");
        var postedAt = new DateTime(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc);
        var (plainLeg, _) = await ledger.AddTransactionPairAsync(
            bank.Id, category.Id, -7m, postedAt, payee: "plain");
        var plain = await ledger.ResolveHeaderIdAsync(plainLeg);
        var (_, split) = await ledger.AddMultiSplitAsync(
            primaryAccountId: bank.Id, legs: new[] { (category.Id, -10m), (category.Id, -5m) },
            postedAt: postedAt, payee: "split");
        await FlagForReviewAsync(plain, split);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        // Seen from the category's register the split is read-only.
        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/transactions/bulk-approve",
            new { selection = new { kind = "explicit", accountId = category.Id, headerIds = new[] { plain, split } } });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("selection-includes-read-only", await CodeOfAsync(response));
        Assert.True(await NeedsReviewAsync(plain));
        Assert.True(await NeedsReviewAsync(split));
    }

    [Fact]
    public async Task A_selection_naming_no_rows_is_refused()
    {
        var seed = await SeedAsync(1);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions/bulk-approve",
            new { selection = new { kind = "explicit", accountId = seed.BankId, headerIds = Array.Empty<Guid>() } });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.True(await NeedsReviewAsync(seed.Headers[0]));
    }
}
