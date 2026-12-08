using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Snapshots;

/// <summary>
/// An account left out of net worth (FU-113, ADR-0118) is still left out after a snapshot
/// is restored: <c>accounts</c> is captured whole-row and restored through
/// <c>jsonb_populate_recordset(NULL::accounts, …)</c>, so the column travels with no
/// snapshot change, and this holds it to that.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SnapshotCountInNetWorthTests : DatabaseTest
{
    public SnapshotCountInNetWorthTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    [Fact]
    public async Task A_left_out_account_is_left_out_after_a_restore()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var club = await ledger.AddBankAccountAsync("Club Treasury", openingBalance: 1_180m);
        var checking = await ledger.AddBankAccountAsync("Everyday Checking", openingBalance: 4_218.40m);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        async Task SetAsync(Guid accountId, bool counts) =>
            Assert.Equal(HttpStatusCode.OK, (await client.PatchAsJsonAsync(
                $"/api/ledgers/{ledger.LedgerId}/accounts/{accountId}",
                new UpdateAccountRequest { CountsInNetWorth = counts })).StatusCode);
        async Task<(bool Club, bool Checking)> ReadAsync()
        {
            await using var db = Db.NewDbContext();
            var flags = await db.Accounts.AsNoTracking()
                .Where(a => a.LedgerId == ledger.LedgerId)
                .ToDictionaryAsync(a => a.Id, a => a.CountsInNetWorth);
            return (flags[club.Id], flags[checking.Id]);
        }

        await SetAsync(club.Id, counts: false);
        Assert.Equal((false, true), await ReadAsync());

        var create = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/snapshots", new CreateSnapshotRequest("before the flip"));
        Assert.Equal(HttpStatusCode.OK, create.StatusCode);
        var snapshot = (await create.Content.ReadFromJsonAsync<CreateSnapshotResponse>())!.Snapshot!;

        // Flip both after the capture, so the restore has each to put back.
        await SetAsync(club.Id, counts: true);
        await SetAsync(checking.Id, counts: false);
        Assert.Equal((true, false), await ReadAsync());

        var restore = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/snapshots/{snapshot.Id}/restore", content: null);
        Assert.Equal(HttpStatusCode.NoContent, restore.StatusCode);

        Assert.Equal((false, true), await ReadAsync());
        var overview = (await client.GetFromJsonAsync<LedgerOverviewDto>($"/api/ledgers/{ledger.LedgerId}/overview"))!;
        Assert.Equal(4_218.40m, overview.NetWorth);
    }
}
