using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Snapshots;

/// <summary>
/// A snapshot records its ledger's digest at capture, and the restore refuses to commit
/// unless what it wrote has the same one (ADR-0119, migration 311). A snapshot captured
/// before the digest has none and restores as before.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SnapshotLedgerDigestTests : DatabaseTest
{
    public SnapshotLedgerDigestTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime PostedAt = new(2026, 2, 3, 12, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task A_restore_that_does_not_reproduce_the_recorded_ledger_is_refused_and_one_with_no_digest_restores()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        await ledger.AddTransactionPairAsync(checking.Id, category.Id, -25m, PostedAt, payee: "Payee A");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        var url = $"/api/ledgers/{ledger.LedgerId}/snapshots";

        var create = await client.PostAsJsonAsync(url, new CreateSnapshotRequest("before"));
        Assert.Equal(HttpStatusCode.OK, create.StatusCode);
        var snapshot = (await create.Content.ReadFromJsonAsync<CreateSnapshotResponse>())!.Snapshot!;
        string? recorded;
        await using (var db = Db.NewServiceDbContext())
            recorded = await db.LedgerSnapshots.AsNoTracking().Where(s => s.Id == snapshot.Id).Select(s => s.LedgerDigest).SingleAsync();
        Assert.NotNull(recorded);
        Assert.Matches("^v1:[0-9a-f]{64}$", recorded);

        // A change after the capture, which a restore puts back.
        await ledger.AddTransactionPairAsync(checking.Id, category.Id, -7m, PostedAt.AddDays(1), payee: "Payee B");
        var changed = await LegCountAsync(ledger.LedgerId);

        // A digest of this rule the restore cannot reproduce: refused, and nothing changed.
        await SetDigestAsync(snapshot.Id, "v1:" + new string('0', 64));
        var refused = await client.PostAsync($"{url}/{snapshot.Id}/restore", content: null);
        Assert.Equal(HttpStatusCode.InternalServerError, refused.StatusCode);
        using (var doc = JsonDocument.Parse(await refused.Content.ReadAsStringAsync()))
            Assert.Equal("snapshot-restore-refused", doc.RootElement.GetProperty("code").GetString());
        Assert.Equal(changed, await LegCountAsync(ledger.LedgerId));

        // The digest it recorded: restored.
        await SetDigestAsync(snapshot.Id, recorded);
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync($"{url}/{snapshot.Id}/restore", content: null)).StatusCode);
        Assert.Equal(changed - 2, await LegCountAsync(ledger.LedgerId));

        // A snapshot captured before the digest has none to compare, and one recorded under
        // another rule cannot be compared: each restored as before.
        foreach (var digest in new[] { null, "v0:" + new string('0', 64) })
        {
            await ledger.AddTransactionPairAsync(checking.Id, category.Id, -3m, PostedAt.AddDays(2), payee: "Payee C");
            await SetDigestAsync(snapshot.Id, digest);
            Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync($"{url}/{snapshot.Id}/restore", content: null)).StatusCode);
            Assert.Equal(changed - 2, await LegCountAsync(ledger.LedgerId));
        }
    }

    private async Task SetDigestAsync(Guid snapshotId, string? digest)
    {
        await using var db = Db.NewServiceDbContext();
        Assert.Equal(1, await db.LedgerSnapshots.Where(s => s.Id == snapshotId)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.LedgerDigest, digest)));
    }

    private async Task<int> LegCountAsync(Guid ledgerId)
    {
        await using var db = Db.NewServiceDbContext();
        return await db.TxnLegs.AsNoTracking().CountAsync(l => l.LedgerId == ledgerId);
    }
}
