using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Guard;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.LedgerOperations;

/// <summary>
/// A reconciliation row, of any status, on a category's line or a holdings
/// account's, which no register reconciles (ADR-0082), is listed by the consistency check and
/// removed by its repair, under the balance guard (ADR-0119). An older ledger holds such rows
/// where migration 171's backfill copied a header's status onto its holdings legs, or where a
/// line moved to a category kept its status; the writers now refuse or drop both, so the test
/// stages that state as an earlier version left it.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ConsistencyStrayClearedMarksTests : DatabaseTest
{
    public ConsistencyStrayClearedMarksTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime PostedAt = new(2024, 3, 1, 12, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task A_mark_on_a_category_or_a_holdings_line_is_listed_and_the_repair_removes_only_those()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var security = await ledger.AddSecurityAsync("FAKE", ticker: "FAKE");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var (bankLeg, categoryLeg) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -12m, PostedAt, payee: "Payee A");
        var bankHeader = await ledger.ResolveHeaderIdAsync(bankLeg);
        var cleared = await client.PutAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/transactions/{bankHeader}/recon-status",
            new SetReconStatusRequest { Status = "cleared", AccountId = bank.Id });
        Assert.True(cleared.IsSuccessStatusCode, await cleared.Content.ReadAsStringAsync());
        var bought = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions", new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = brokerage.Id, Action = "buy", SecurityId = security, Shares = 2m, Price = 10m, PostedAt = PostedAt,
        });
        Assert.Equal(HttpStatusCode.Created, bought.StatusCode);
        var buyHeader = (await bought.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("headerId").GetGuid();
        var boughtAgain = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions", new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = brokerage.Id, Action = "buy", SecurityId = security, Shares = 3m, Price = 10m, PostedAt = PostedAt,
        });
        Assert.Equal(HttpStatusCode.Created, boughtAgain.StatusCode);
        var secondBuyHeader = (await boughtAgain.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("headerId").GetGuid();
        var (_, secondCategoryLeg) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -7m, PostedAt, payee: "Payee B");

        // As an earlier version left them: a cleared mark on a category's line, a cleared one
        // on a purchase's holdings line (as migration 171 copied them), a reconciling one on
        // the other purchase's holdings line, and an explicit uncleared one on a category's
        // line. Every status counts.
        await using (var db = Db.NewDbContext())
        {
            await using var write = await db.BeginLedgerWriteAsync(ledger.LedgerId);
            var holdingsLeg = (await db.TxnLegs.SingleAsync(l => l.HeaderId == buyHeader && l.AccountId == brokerage.HoldingsAccountId)).Id;
            var secondHoldingsLeg = (await db.TxnLegs.SingleAsync(l => l.HeaderId == secondBuyHeader && l.AccountId == brokerage.HoldingsAccountId)).Id;
            db.TxnLegRecon.Add(new TxnLegReconRow
            {
                LegId = categoryLeg, LedgerId = ledger.LedgerId, Status = "cleared",
                ClearedAt = PostedAt, ClearedByUserId = ledger.UserId,
            });
            db.TxnLegRecon.Add(new TxnLegReconRow
            {
                LegId = holdingsLeg, LedgerId = ledger.LedgerId, Status = "cleared",
                ClearedAt = PostedAt, ClearedByUserId = ledger.UserId,
            });
            db.TxnLegRecon.Add(new TxnLegReconRow
            {
                LegId = secondHoldingsLeg, LedgerId = ledger.LedgerId, Status = "reconciling",
            });
            db.TxnLegRecon.Add(new TxnLegReconRow
            {
                LegId = secondCategoryLeg, LedgerId = ledger.LedgerId, Status = "uncleared",
            });
            await db.SaveChangesAsync();
            await write.CommitAsync();
        }

        var report = await CheckAsync(client, ledger.LedgerId);
        var stray = Assert.Single(report.Projections, p => p.Projection == ConsistencyProjections.StrayClearedMarks);
        Assert.False(stray.Healthy);
        Assert.False(report.Healthy);
        Assert.Equal(5, stray.Checked);
        Assert.Equal(
            [(category.Id, 7m), (category.Id, 12m), (brokerage.HoldingsAccountId!.Value, 20m), (brokerage.HoldingsAccountId!.Value, 30m)],
            stray.Mismatches.Select(m => (m.AccountId!.Value, m.Stored)).OrderBy(m => m.Item2).ToList());
        Assert.All(stray.Mismatches, m => Assert.Equal("reconciliation mark", m.Field));

        // Held to the whole ledger: the marks go, and only the cleared figures of the
        // category and the holdings account move, each losing its cleared line; the
        // reconciling and uncleared lines were never in a cleared figure.
        var repaired = await BalanceEffects.AssertBalanceEffectAsync(ledger.LedgerId, BalanceWriter.StrayReconRepair, async () =>
        {
            var resp = await client.PostAsync(
                $"/api/ledgers/{ledger.LedgerId}/balances/consistency/{ConsistencyProjections.StrayClearedMarks}/repair", content: null);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            return (await resp.Content.ReadFromJsonAsync<ProjectionRepairResult>())!;
        });
        Assert.True(repaired.After!.Healthy, string.Join(", ", repaired.After.Projections.Where(p => !p.Healthy).Select(p => p.Projection)));

        await using var read = Db.NewDbContext();
        var left = await read.TxnLegRecon.AsNoTracking().Where(r => r.LedgerId == ledger.LedgerId).Select(r => r.LegId).ToListAsync();
        Assert.Equal([bankLeg], left);
    }

    private static async Task<LedgerConsistencyReport> CheckAsync(HttpClient client, Guid ledgerId)
    {
        var resp = await client.PostAsync($"/api/ledgers/{ledgerId}/balances/consistency", content: null);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<LedgerConsistencyReport>())!;
    }
}
