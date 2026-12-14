using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Mcp;

/// <summary>
/// The eight security and price tools and their optional <c>versions</c> (ADR-0126): a stale
/// version is refused as an <see cref="EntityVersionConflictException"/> (the audit filter turns it
/// into <c>securities-version-conflict: ...</c> text) and nothing changes; absent versions write
/// unconditionally and still bump; a wrong-length array is refused before any write; a merge takes
/// <c>[source, target]</c> in that order.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SecurityToolVersionTests : DatabaseTest
{
    public SecurityToolVersionTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly McpWriteGuard Guard = McpTestGuard.Writable();

    private SecuritiesRepository Repo() => new(Db.NewServiceFactory().Create(), TimeProvider.System);

    /// <summary>As a member: a merge repoints saved reports, which checks the caller's grant.</summary>
    private SecuritiesRepository RepoAs(Guid userId) => new(Db.NewRequestDbContextAsUser(userId), TimeProvider.System);

    private async Task<long> VersionAsync(Guid securityId)
    {
        await using var db = Db.NewDbContext();
        return await db.Securities.AsNoTracking().Where(s => s.Id == securityId).Select(s => s.Version).SingleAsync();
    }

    private async Task<string> NameAsync(Guid securityId)
    {
        await using var db = Db.NewDbContext();
        return await db.Securities.AsNoTracking().Where(s => s.Id == securityId).Select(s => s.Name).SingleAsync();
    }

    private async Task<int> PriceCountAsync(Guid securityId)
    {
        await using var db = Db.NewDbContext();
        return await db.SecurityPrices.AsNoTracking().CountAsync(p => p.SecurityId == securityId);
    }

    private static void AssertSecuritiesConflict(EntityVersionConflictException ex, Guid securityId, long current)
    {
        Assert.Equal(VersionedEntity.Securities, ex.Entity);
        Assert.Equal("securities-version-conflict", ex.Entity.ConflictCode());
        Assert.Equal(securityId, ex.EntityId);
        Assert.Equal(current, ex.CurrentVersion);
    }

    [Fact]
    public async Task update_security_stale_is_refused_and_absent_is_unconditional_and_bumps()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var id = await ledger.AddSecurityAsync("Index Fund A", "IDXA");
        var v = await VersionAsync(id);

        var stale = await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.UpdateSecurity(Guard, Repo(), ledger.LedgerId, id, name: "Index Fund Z", versions: [v + 5]));
        AssertSecuritiesConflict(stale, id, v);
        Assert.Equal("Index Fund A", await NameAsync(id));
        Assert.Equal(v, await VersionAsync(id));

        var ok = await McpWriteTools.UpdateSecurity(Guard, Repo(), ledger.LedgerId, id, name: "Index Fund B", versions: [v]);
        Assert.True(ok.Ok);
        Assert.Equal(v + 1, await VersionAsync(id));

        // No versions: unconditional, and it still bumps.
        var open = await McpWriteTools.UpdateSecurity(Guard, Repo(), ledger.LedgerId, id, name: "Index Fund C");
        Assert.True(open.Ok);
        Assert.Equal("Index Fund C", await NameAsync(id));
        Assert.Equal(v + 2, await VersionAsync(id));
    }

    [Fact]
    public async Task set_security_classification_stale_is_refused_and_absent_bumps()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var id = await ledger.AddSecurityAsync("Index Fund A", "IDXA", assetClass: null);
        var v = await VersionAsync(id);

        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.SetSecurityClassification(Guard, Repo(), ledger.LedgerId, id, assetClass: "equity", versions: [v + 1]));
        Assert.Equal(v, await VersionAsync(id));
        await using (var db = Db.NewDbContext())
            Assert.Null(await db.Securities.AsNoTracking().Where(s => s.Id == id).Select(s => s.AssetClass).SingleAsync());

        var open = await McpWriteTools.SetSecurityClassification(Guard, Repo(), ledger.LedgerId, id, assetClass: "equity");
        Assert.True(open.Ok);
        Assert.Equal(v + 1, await VersionAsync(id));
    }

    [Fact]
    public async Task set_security_components_stale_is_refused_and_nothing_replaced()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var id = await ledger.AddSecurityAsync("Index Fund A", "IDXA");
        var v = await VersionAsync(id);
        var sleeves = new[] { new SecurityComponentDto("equity", "us", 0.6m), new SecurityComponentDto("fixed_income", null, 0.4m) };

        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.SetSecurityComponents(Guard, Repo(), ledger.LedgerId, id, sleeves, versions: [v + 3]));
        await using (var db = Db.NewDbContext())
            Assert.Equal(0, await db.SecurityComponents.AsNoTracking().CountAsync(c => c.SecurityId == id));
        Assert.Equal(v, await VersionAsync(id));

        var ok = await McpWriteTools.SetSecurityComponents(Guard, Repo(), ledger.LedgerId, id, sleeves);
        Assert.True(ok.Ok);
        await using (var db = Db.NewDbContext())
            Assert.Equal(2, await db.SecurityComponents.AsNoTracking().CountAsync(c => c.SecurityId == id));
        Assert.Equal(v + 1, await VersionAsync(id));
    }

    [Fact]
    public async Task a_wrong_length_versions_is_refused_before_any_write_on_every_single_security_tool()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var id = await ledger.AddSecurityAsync("Index Fund A", "IDXA");
        var other = await ledger.AddSecurityAsync("Index Fund B", "IDXB");
        var v = await VersionAsync(id);
        var otherBefore = await VersionAsync(other);
        var two = new long[] { v, v };

        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.UpdateSecurity(Guard, Repo(), ledger.LedgerId, id, name: "Z", versions: two));
        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.SetSecurityClassification(Guard, Repo(), ledger.LedgerId, id, assetClass: "equity", versions: two));
        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.SetSecurityComponents(Guard, Repo(), ledger.LedgerId, id, [], versions: two));
        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.AddPrice(Guard, Repo(), ledger.LedgerId, id, new DateTime(2026, 5, 1), 10m, versions: two));
        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.DeletePrices(Guard, Repo(), ledger.LedgerId, id, dryRun: false, versions: two));
        // merge_securities takes exactly [source, target]: one entry is refused too.
        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.MergeSecurities(Guard, RepoAs(ledger.UserId), ledger.LedgerId, id, other, versions: [v]));
        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.MergeSecurities(Guard, RepoAs(ledger.UserId), ledger.LedgerId, id, other, versions: [v, v, v]));

        Assert.Equal(v, await VersionAsync(id));
        Assert.Equal("Index Fund A", await NameAsync(id));
        Assert.Equal(otherBefore, await VersionAsync(other));
    }

    [Fact]
    public async Task price_tools_check_and_bump_the_securitys_version()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var id = await ledger.AddSecurityAsync("Index Fund A", "IDXA");
        var v = await VersionAsync(id);

        // add_price: stale refused, nothing added; current bumps once; absent bumps too.
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.AddPrice(Guard, Repo(), ledger.LedgerId, id, new DateTime(2026, 5, 1), 10m, currency: "USD", versions: [v + 2]));
        Assert.Equal(0, await PriceCountAsync(id));
        Assert.Equal(v, await VersionAsync(id));

        var added = await McpWriteTools.AddPrice(Guard, Repo(), ledger.LedgerId, id, new DateTime(2026, 5, 1), 10m, currency: "USD", versions: [v]);
        Assert.True(added.Ok);
        Assert.Equal(v + 1, await VersionAsync(id));
        var open = await McpWriteTools.AddPrice(Guard, Repo(), ledger.LedgerId, id, new DateTime(2026, 5, 2), 11m, currency: "USD");
        Assert.True(open.Ok);
        Assert.Equal(v + 2, await VersionAsync(id));
        Assert.Equal(2, await PriceCountAsync(id));

        Guid priceId;
        await using (var db = Db.NewDbContext())
            priceId = await db.SecurityPrices.AsNoTracking().Where(p => p.SecurityId == id && p.Price == 10m).Select(p => p.Id).SingleAsync();

        // update_price: stale refused and the close unchanged; absent updates and bumps.
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.UpdatePrice(Guard, Repo(), ledger.LedgerId, id, priceId, close: 99m, versions: [v]));
        await using (var db = Db.NewDbContext())
            Assert.Equal(10m, await db.SecurityPrices.AsNoTracking().Where(p => p.Id == priceId).Select(p => p.Price).SingleAsync());
        var upd = await McpWriteTools.UpdatePrice(Guard, Repo(), ledger.LedgerId, id, priceId, close: 12m);
        Assert.True(upd.Ok);
        Assert.Equal(v + 3, await VersionAsync(id));

        // delete_price: stale refused and the row stays; absent deletes and bumps.
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.DeletePrice(Guard, Repo(), ledger.LedgerId, id, priceId, versions: [v]));
        Assert.Equal(2, await PriceCountAsync(id));
        var del = await McpWriteTools.DeletePrice(Guard, Repo(), ledger.LedgerId, id, priceId);
        Assert.True(del.Ok);
        Assert.Equal(1, await PriceCountAsync(id));
        Assert.Equal(v + 4, await VersionAsync(id));

        // delete_prices: a dry run neither checks nor bumps; stale refused; absent deletes and bumps.
        var preview = await McpWriteTools.DeletePrices(Guard, Repo(), ledger.LedgerId, id, source: "manual", dryRun: true, versions: [v]);
        Assert.True(preview.Ok);
        Assert.Equal(v + 4, await VersionAsync(id));
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.DeletePrices(Guard, Repo(), ledger.LedgerId, id, source: "manual", dryRun: false, versions: [v]));
        Assert.Equal(1, await PriceCountAsync(id));
        var gone = await McpWriteTools.DeletePrices(Guard, Repo(), ledger.LedgerId, id, source: "manual", dryRun: false);
        Assert.True(gone.Ok);
        Assert.Equal(0, await PriceCountAsync(id));
        Assert.Equal(v + 5, await VersionAsync(id));
    }

    [Fact]
    public async Task merge_securities_takes_source_then_target_and_bumps_both()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddSecurityAsync("Alias", null);
        var target = await ledger.AddSecurityAsync("Keeper", "KEEP");
        // Move the target ahead of the source so a swapped pair cannot pass by accident.
        await McpWriteTools.UpdateSecurity(Guard, Repo(), ledger.LedgerId, target, name: "Keeper 2");
        await McpWriteTools.UpdateSecurity(Guard, Repo(), ledger.LedgerId, target, name: "Keeper");
        var sv = await VersionAsync(source);
        var tv = await VersionAsync(target);
        Assert.NotEqual(sv, tv);

        // Swapped: refused (a stale source), nothing merged, nothing bumped.
        var swapped = await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.MergeSecurities(Guard, RepoAs(ledger.UserId), ledger.LedgerId, source, target, versions: [tv, sv]));
        Assert.Equal(source, swapped.EntityId);
        // A stale target alone is refused as well.
        var staleTarget = await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.MergeSecurities(Guard, RepoAs(ledger.UserId), ledger.LedgerId, source, target, versions: [sv, tv + 9]));
        Assert.Equal(target, staleTarget.EntityId);
        Assert.Equal(sv, await VersionAsync(source));
        Assert.Equal(tv, await VersionAsync(target));
        await using (var db = Db.NewDbContext())
            Assert.True(await db.Securities.AsNoTracking().Where(s => s.Id == source).Select(s => s.IsActive).SingleAsync());

        var ok = await McpWriteTools.MergeSecurities(Guard, RepoAs(ledger.UserId), ledger.LedgerId, source, target, versions: [sv, tv]);
        Assert.True(ok.Ok);
        Assert.Equal(sv + 1, await VersionAsync(source));
        Assert.Equal(tv + 1, await VersionAsync(target));
        await using (var db = Db.NewDbContext())
            Assert.False(await db.Securities.AsNoTracking().Where(s => s.Id == source).Select(s => s.IsActive).SingleAsync());
    }

    [Fact]
    public async Task merge_securities_without_versions_is_unconditional_and_still_bumps_both()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddSecurityAsync("Alias", null);
        var target = await ledger.AddSecurityAsync("Keeper", "KEEP");
        var sv = await VersionAsync(source);
        var tv = await VersionAsync(target);

        var ok = await McpWriteTools.MergeSecurities(Guard, RepoAs(ledger.UserId), ledger.LedgerId, source, target);
        Assert.True(ok.Ok);
        Assert.Equal(sv + 1, await VersionAsync(source));
        Assert.Equal(tv + 1, await VersionAsync(target));
    }
}
