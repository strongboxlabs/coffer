using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

using Coffer.Api.Auth.Webauthn;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// A member's removal hands over their saved reports on the ledger (ADR-0104 D3,
/// migration 306's <c>saved_reports_hand_over</c>): the shared ones pass to the owner who
/// removed them, renamed where that owner already uses the name; the private ones and the
/// member's pins go.
/// </summary>
/// <remarks>
/// Before it, a removed member's shared reports stayed visible to everyone and nobody could
/// rename or delete them: only an owner may write a saved report, and the owner had no
/// grant. Driven through <c>DELETE /members/{id}</c> with a session per person, as the
/// Members panel removes someone.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class MemberRemovalSavedReportsTests : DatabaseTest
{
    public MemberRemovalSavedReportsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Stamp = new(2026, 4, 1, 9, 0, 0, DateTimeKind.Utc);

    private async Task<HttpClient> ClientForAsync(ApiFactory factory, Guid userId)
    {
        var (plaintext, hash) = SessionService.GenerateCookieValue();
        await using (var db = Db.NewServiceDbContext())
        {
            db.AuthSessions.Add(new SessionRow
            {
                Id = Guid.NewGuid(), UserId = userId, SessionHash = hash, ExpiresAt = DateTime.UtcNow.AddDays(1),
            });
            await db.SaveChangesAsync();
        }
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={plaintext}");
        return client;
    }

    private async Task<Guid> ReportAsync(SyntheticLedger ledger, Guid owner, string name, string visibility, string spec = """{"measure":"Spending"}""")
    {
        var id = Guid.NewGuid();
        await using var db = Db.NewServiceDbContext();
        db.SavedReports.Add(new SavedReportRow
        {
            Id = id, LedgerId = ledger.LedgerId, OwnerUserId = owner, Name = name, Spec = spec,
            Visibility = visibility, CreatedAt = Stamp, UpdatedAt = Stamp,
        });
        await db.SaveChangesAsync();
        return id;
    }

    private async Task PinAsync(SyntheticLedger ledger, Guid user, Guid? reportId, string? catalogKey = null)
    {
        await using var db = Db.NewAppDbContextAsUser(user);
        var pins = new ReportPinsRepository(db, TimeProvider.System);
        if (reportId is { } id) Assert.True(await pins.PinSavedAsync(ledger.LedgerId, id, user));
        else await pins.PinCatalogAsync(ledger.LedgerId, catalogKey!, user);
    }

    private async Task<string> DisplayNameAsync(Guid userId)
    {
        await using var db = Db.NewServiceDbContext();
        return await db.Users.Where(u => u.Id == userId).Select(u => u.DisplayName).SingleAsync();
    }

    /// <summary>Every saved report of the ledger as stored, by id.</summary>
    private async Task<Dictionary<Guid, SavedReportRow>> ReportsAsync(Guid ledgerId)
    {
        await using var db = Db.NewServiceDbContext();
        return await db.SavedReports.AsNoTracking().Where(r => r.LedgerId == ledgerId).ToDictionaryAsync(r => r.Id);
    }

    [Fact]
    public async Task The_remover_inherits_the_shared_reports_renamed_on_a_clash_and_the_private_ones_and_pins_go()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var member = await ledger.AddMemberAsync("editor");
        var bystander = await ledger.AddMemberAsync("viewer");
        var name = await DisplayNameAsync(member);

        // The owner already uses "Report A" and the name a clash would take first.
        await ReportAsync(ledger, ledger.UserId, "Report A", "private");
        await ReportAsync(ledger, ledger.UserId, $"Report A (from {name})", "private");
        var clashing = await ReportAsync(ledger, member, "Report A", "ledger", """{"measure":"Spending","groupBy":"Payee"}""");
        var free = await ReportAsync(ledger, member, "Report B", "ledger");
        var mine = await ReportAsync(ledger, member, "Mine alone", "private");
        var bystanders = await ReportAsync(ledger, bystander, "Report A", "ledger");
        await PinAsync(ledger, member, mine);
        await PinAsync(ledger, member, free);
        await PinAsync(ledger, member, null, "income-and-expenses");
        await PinAsync(ledger, bystander, free);
        var before = await ReportsAsync(ledger.LedgerId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        Assert.Equal(HttpStatusCode.NoContent,
            (await owner.DeleteAsync($"/api/ledgers/{ledger.LedgerId}/members/{member}")).StatusCode);

        var after = await ReportsAsync(ledger.LedgerId);
        // The shared ones are the owner's now, the clashing one under the first free name;
        // nothing else about them changed, updated_at included.
        Assert.Equal(ledger.UserId, after[free].OwnerUserId);
        Assert.Equal("Report B", after[free].Name);
        Assert.Equal(ledger.UserId, after[clashing].OwnerUserId);
        Assert.Equal($"Report A (from {name}) 2", after[clashing].Name);
        foreach (var id in new[] { free, clashing })
        {
            Assert.Equal(before[id].Spec, after[id].Spec);
            Assert.Equal("ledger", after[id].Visibility);
            Assert.Equal(Stamp, after[id].UpdatedAt);
        }
        // The private one is gone; another member's report of the same name is theirs still.
        Assert.False(after.ContainsKey(mine));
        Assert.Equal(before[bystanders].OwnerUserId, after[bystanders].OwnerUserId);
        Assert.Equal("Report A", after[bystanders].Name);
        Assert.Equal(before.Count - 1, after.Count);

        await using (var db = Db.NewServiceDbContext())
        {
            Assert.False(await db.ReportPins.AnyAsync(p => p.LedgerId == ledger.LedgerId && p.UserId == member),
                "the removed member's pins on the ledger are still there");
        }

        // The bystander's pin on a report that passed on still opens it.
        using var reader = await ClientForAsync(factory, bystander);
        var rail = await reader.GetFromJsonAsync<JsonElement>($"/api/ledgers/{ledger.LedgerId}/reports/pins");
        Assert.Equal("Report B", Assert.Single(rail.EnumerateArray()).GetProperty("name").GetString());

        // And someone can now rename and delete them: the owner who inherited them.
        Assert.Equal(HttpStatusCode.OK, (await owner.PatchAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/reports/saved/{clashing}", new { name = "Report A by payee" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent,
            (await owner.DeleteAsync($"/api/ledgers/{ledger.LedgerId}/reports/saved/{free}")).StatusCode);
    }

    [Fact]
    public async Task An_owner_who_leaves_hands_their_shared_reports_to_the_longest_standing_other_human_owner()
    {
        // The ledger's creator and the system identity are granted first; then two owners.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var elder = await ledger.AddMemberAsync("owner");
        var younger = await ledger.AddMemberAsync("owner");
        var shared = await ReportAsync(ledger, ledger.UserId, "Household", "ledger");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var leaver = await ClientForAsync(factory, ledger.UserId);
        Assert.Equal(HttpStatusCode.NoContent,
            (await leaver.DeleteAsync($"/api/ledgers/{ledger.LedgerId}/members/{ledger.UserId}")).StatusCode);

        // Not the leaver, who has no grant any more; not the system identity, whose grant is
        // as old as theirs but who is nobody; the owner granted next.
        var after = await ReportsAsync(ledger.LedgerId);
        Assert.Equal(elder, after[shared].OwnerUserId);
        Assert.NotEqual(younger, after[shared].OwnerUserId);
        Assert.Equal("Household", after[shared].Name);
    }

    /// <summary>
    /// A snapshot holds the reports and pins but not the grants, so one taken before a removal
    /// puts the removed member's back when restored after it. The restore hands them over
    /// again, as the removal did, through either format a stored snapshot restores from: the
    /// chunked parts (v3) and the one document (v2).
    /// </summary>
    [Theory]
    [InlineData("v3")]
    [InlineData("v2")]
    public async Task A_snapshot_restored_after_a_removal_hands_the_members_reports_over_again(string format)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var member = await ledger.AddMemberAsync("editor");
        var bystander = await ledger.AddMemberAsync("viewer");
        var name = await DisplayNameAsync(member);

        await ReportAsync(ledger, ledger.UserId, "Report A", "private");
        var shared = await ReportAsync(ledger, member, "Report A", "ledger");
        var other = await ReportAsync(ledger, member, "Report B", "ledger");
        var mine = await ReportAsync(ledger, member, "Report C", "private");
        await PinAsync(ledger, member, shared);
        await PinAsync(ledger, member, null, "income-and-expenses");
        await PinAsync(ledger, bystander, other);
        // A pin the bystander kept from when the private report was shared: it goes with the
        // report, by the foreign key, so the restore's count of pins must allow for it.
        await using (var db = Db.NewServiceDbContext())
        {
            db.ReportPins.Add(new ReportPinRow
            {
                Id = Guid.NewGuid(), UserId = bystander, LedgerId = ledger.LedgerId,
                SavedReportId = mine, SortOrder = 1, CreatedAt = Stamp,
            });
            await db.SaveChangesAsync();
        }

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        var created = await owner.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/snapshots", new CreateSnapshotRequest("before the removal"));
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var snapshot = (await created.Content.ReadFromJsonAsync<CreateSnapshotResponse>())!.Snapshot!.Id;
        if (format == "v2")
        {
            // The one-document format an install upgraded past 193 still holds.
            await using var svc = Db.NewServiceDbContext();
            await svc.Database.ExecuteSqlRawAsync(
                "UPDATE ledger_snapshots SET content_json = fn_ledger_snapshot_parts_payload({0}) WHERE id = {0};", snapshot);
            await svc.Database.ExecuteSqlRawAsync("DELETE FROM ledger_snapshot_parts WHERE snapshot_id = {0};", snapshot);
        }

        Assert.Equal(HttpStatusCode.NoContent,
            (await owner.DeleteAsync($"/api/ledgers/{ledger.LedgerId}/members/{member}")).StatusCode);
        var removed = await ReportsAsync(ledger.LedgerId);
        var pinsRemoved = await PinsAsync(ledger.LedgerId);

        var restored = await owner.PostAsync($"/api/ledgers/{ledger.LedgerId}/snapshots/{snapshot}/restore", content: null);
        Assert.True(restored.StatusCode == HttpStatusCode.NoContent,
            $"{(int)restored.StatusCode}: {await restored.Content.ReadAsStringAsync()}");

        // Every report and pin on the ledger is a grantee's.
        await using (var db = Db.NewServiceDbContext())
        {
            var grantees = await db.UserLedgerGrants.AsNoTracking()
                .Where(g => g.LedgerId == ledger.LedgerId).Select(g => g.UserId).ToListAsync();
            Assert.DoesNotContain(member, grantees);
            var owners = await db.SavedReports.AsNoTracking()
                .Where(r => r.LedgerId == ledger.LedgerId).Select(r => r.OwnerUserId).ToListAsync();
            var pinners = await db.ReportPins.AsNoTracking()
                .Where(p => p.LedgerId == ledger.LedgerId).Select(p => p.UserId).ToListAsync();
            Assert.NotEmpty(owners);
            Assert.All(owners, o => Assert.Contains(o, grantees));
            Assert.NotEmpty(pinners);
            Assert.All(pinners, p => Assert.Contains(p, grantees));
        }

        // The shared ones are the heir's again, under the names the removal gave them; the
        // private one and the member's pins are gone, as they were after the removal.
        var after = await ReportsAsync(ledger.LedgerId);
        Assert.Equal(ledger.UserId, after[shared].OwnerUserId);
        Assert.Equal($"Report A (from {name})", after[shared].Name);
        Assert.Equal(ledger.UserId, after[other].OwnerUserId);
        Assert.Equal("Report B", after[other].Name);
        Assert.False(after.ContainsKey(mine));
        Assert.Equal(
            removed.Values.Select(r => (r.Id, r.OwnerUserId, r.Name, r.Visibility)).Order(),
            after.Values.Select(r => (r.Id, r.OwnerUserId, r.Name, r.Visibility)).Order());
        Assert.Equal(pinsRemoved, await PinsAsync(ledger.LedgerId));
    }

    /// <summary>Every pin of the ledger as (whose, which report or catalog key), in a fixed order.</summary>
    private async Task<List<(Guid UserId, Guid? SavedReportId, string? CatalogKey)>> PinsAsync(Guid ledgerId)
    {
        await using var db = Db.NewServiceDbContext();
        return (await db.ReportPins.AsNoTracking().Where(p => p.LedgerId == ledgerId)
                .Select(p => new { p.UserId, p.SavedReportId, p.CatalogKey }).ToListAsync())
            .Select(p => (p.UserId, p.SavedReportId, p.CatalogKey))
            .Order()
            .ToList();
    }

    [Fact]
    public async Task A_removal_whose_hand_over_fails_keeps_the_member_and_every_report()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var member = await ledger.AddMemberAsync("editor");
        await ReportAsync(ledger, member, "Shared", "ledger");
        await ReportAsync(ledger, member, "Private", "private");
        var before = await ReportsAsync(ledger.LedgerId);

        var repo = new LedgersRepository(
            Db.NewDbContext(), Db.NewServiceFactoryWith(new FailHandOver()), Db.NewLedgerKeyService(), TimeProvider.System);
        await Assert.ThrowsAnyAsync<Exception>(() => repo.RemoveMemberAsync(ledger.LedgerId, member, ledger.UserId));

        // One transaction: the grant's delete is rolled back with the hand-over.
        await using var db = Db.NewServiceDbContext();
        Assert.True(await db.UserLedgerGrants.AnyAsync(g => g.LedgerId == ledger.LedgerId && g.UserId == member),
            "the member lost their grant although their reports were not handed over");
        var after = await ReportsAsync(ledger.LedgerId);
        Assert.Equal(before.Keys.Order(), after.Keys.Order());
        Assert.All(after.Values, r => Assert.Equal(member, r.OwnerUserId));
    }

    /// <summary>Fails the hand-over's call, after the grant's delete ran in the same transaction.</summary>
    private sealed class FailHandOver : DbCommandInterceptor
    {
        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("saved_reports_hand_over", StringComparison.Ordinal))
                throw new InvalidOperationException("the hand-over failed");
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }
}
