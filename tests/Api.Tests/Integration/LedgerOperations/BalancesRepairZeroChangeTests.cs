using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Guard;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.LedgerOperations;

/// <summary>
/// The balances repair writes running balances only (ADR-0119 D5): it runs account by
/// account, outside one transaction, so no runtime guard holds it, and this and a static
/// check do. Repairing a drifted running balance leaves every cell the balance guard
/// compares exactly as it was.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BalancesRepairZeroChangeTests : DatabaseTest
{
    public BalancesRepairZeroChangeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    [Fact]
    public async Task Repairing_running_balances_changes_no_cell_of_the_ledger()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Account A", openingBalance: 100m);
        var savings = await ledger.AddBankAccountAsync("Account B");
        var category = await ledger.AddCategoryAsync("Category A");
        var at = new DateTime(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc);
        await ledger.AddTransactionPairAsync(checking.Id, category.Id, -12m, at, payee: "Payee A");
        await ledger.AddTransactionPairAsync(checking.Id, savings.Id, -30m, at.AddDays(1), payee: "Payee B");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={await ledger.IssueSessionCookieAsync()}");

        // A running balance out of step, as the repair exists to fix.
        await using (var seed = Db.NewServiceDbContext())
            Assert.Equal(2, await seed.TxnHeaderAccountBalances.Where(b => b.AccountId == checking.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(b => b.BalanceAfter, b => b.BalanceAfter + 1m)));
        var before = await DigestAsync(ledger.LedgerId);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/balances/consistency/{ConsistencyProjections.Balances}/repair", content: null);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var repaired = (await resp.Content.ReadFromJsonAsync<ProjectionRepairResult>())!;
        Assert.True(repaired.Repaired.MismatchedCount > 0, "the repair found nothing to repair, so it proves nothing");
        Assert.True(repaired.After!.Healthy);

        Assert.Equal(before, await DigestAsync(ledger.LedgerId));
    }

    private async Task<string> DigestAsync(Guid ledgerId)
    {
        await using var db = Db.NewServiceDbContext();
        return await LedgerDigest.ComputeAsync(db, ledgerId, CancellationToken.None);
    }
}
