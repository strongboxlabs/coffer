using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Accounts;

/// <summary>
/// The edit version of an account and of a category (ADR-0126, migration 317): a write that names
/// a stale version is refused <c>409</c> with nothing written, a write that names the current
/// one bumps the row exactly once, and a tool that names none is unconditional and still bumps.
/// One account table holds both, so a category row answers with the <c>categories</c> code and a
/// real account with the <c>accounts</c> code.
/// </summary>
/// <remarks>
/// Money comes from <see cref="Boundary.Positions"/>, so a refusal that left an opening balance,
/// a leg amount or a budget target behind at the magnitudes the columns hold fails on the exact
/// stored value. Trees are the shapes the product holds: a deep chain, a wide parent.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class EntityVersionAccountsTests : DatabaseTest
{
    public EntityVersionAccountsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Day = new(2026, 3, 2, 12, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(SyntheticLedger ledger, string tail) => $"/api/ledgers/{ledger.LedgerId}/{tail}";

    private static HttpRequestMessage Delete(string url, long? ifMatch)
    {
        var request = new HttpRequestMessage(HttpMethod.Delete, url);
        if (ifMatch is { } v) request.Headers.TryAddWithoutValidation("If-Match", $"\"{v}\"");
        return request;
    }

    private async Task<long> VersionAsync(Guid accountId)
    {
        await using var db = Db.NewDbContext();
        return await db.Accounts.AsNoTracking().Where(a => a.Id == accountId).Select(a => a.Version).SingleAsync();
    }

    private async Task<AccountRow> RowAsync(Guid accountId)
    {
        await using var db = Db.NewDbContext();
        return await db.Accounts.AsNoTracking().SingleAsync(a => a.Id == accountId);
    }

    /// <summary>Everything a refused category write must leave as it was: each row's parent,
    /// activity, name and version, every leg's account and amount, every budget target.</summary>
    private async Task<string> TreeStateAsync(SyntheticLedger ledger)
    {
        await using var db = Db.NewDbContext();
        var rows = await db.Accounts.AsNoTracking().Where(a => a.LedgerId == ledger.LedgerId)
            .OrderBy(a => a.Id).ToListAsync();
        var legs = await db.TxnLegs.AsNoTracking().Where(l => l.LedgerId == ledger.LedgerId)
            .OrderBy(l => l.Id).ToListAsync();
        var targets = await db.BudgetTargets.AsNoTracking().Where(t => t.LedgerId == ledger.LedgerId)
            .OrderBy(t => t.Id).ToListAsync();
        return string.Join(";", rows.Select(r =>
                   $"{r.Id}|{r.Name}|{r.ParentId}|{r.IsActive}|{r.OpeningBalance}|{r.Version}"))
               + "#" + string.Join(";", legs.Select(l => $"{l.Id}|{l.AccountId}|{l.Amount}"))
               + "#" + string.Join(";", targets.Select(t => $"{t.Id}|{t.CategoryId}|{t.Amount}|{t.Version}"));
    }

    private static async Task AssertConflictAsync(
        HttpResponseMessage response, string code, Guid id, long currentVersion)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)response.StatusCode}: {text}");
        using var doc = JsonDocument.Parse(text);
        var root = doc.RootElement;
        Assert.Equal(code, root.GetProperty("code").GetString());
        Assert.Equal(id, root.GetProperty("entityId").GetGuid());
        Assert.Equal(currentVersion, root.GetProperty("currentVersion").GetInt64());
        var current = root.GetProperty("current");
        Assert.Equal(JsonValueKind.Object, current.ValueKind);
        Assert.Equal(currentVersion, current.GetProperty("version").GetInt64());
        Assert.Equal(id, current.GetProperty("id").GetGuid());
    }

    private static async Task<string?> CodeAsync(HttpResponseMessage response)
    {
        var doc = await response.Content.ReadFromJsonAsync<JsonElement>();
        return doc.TryGetProperty("code", out var code) ? code.GetString() : null;
    }

    private static AccountsRepository Repo(AppDbContext db) =>
        new(db, new LegDerivedRecomputeService(db), TimeProvider.System);

    // ---- Reads ---------------------------------------------------------------------------------

    [Fact]
    public async Task The_account_list_the_detail_and_the_category_tree_carry_the_version()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var category = await ledger.AddCategoryAsync("groceries");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var patch = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{bank.Id}"), new { version = 1, name = "main" });
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        var list = await client.GetFromJsonAsync<JsonElement>(Url(ledger, "accounts"));
        Assert.Equal(2L, list.EnumerateArray().Single(a => a.GetProperty("id").GetGuid() == bank.Id)
            .GetProperty("version").GetInt64());
        var detail = await client.GetFromJsonAsync<JsonElement>(Url(ledger, $"accounts/{bank.Id}"));
        Assert.Equal(2L, detail.GetProperty("version").GetInt64());
        var tree = await client.GetFromJsonAsync<JsonElement>(Url(ledger, "categories"));
        Assert.Equal(1L, tree.GetProperty("categories").EnumerateArray()
            .Single(c => c.GetProperty("id").GetGuid() == category.Id).GetProperty("version").GetInt64());
    }

    [Fact]
    public async Task A_created_account_and_a_created_category_start_at_version_one()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var account = await client.PostAsJsonAsync(Url(ledger, "accounts"),
            new { name = "savings", accountType = "bank" });
        Assert.True(account.IsSuccessStatusCode, await account.Content.ReadAsStringAsync());
        var category = await client.PostAsJsonAsync(Url(ledger, "accounts"),
            new { name = "dining", accountType = "category", categoryKind = "expense" });
        Assert.True(category.IsSuccessStatusCode, await category.Content.ReadAsStringAsync());

        await using var db = Db.NewDbContext();
        var versions = await db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledger.LedgerId && (a.Name == "savings" || a.Name == "dining"))
            .Select(a => a.Version).ToListAsync();
        Assert.Equal([1L, 1L], versions);
    }

    // ---- Account PATCH -------------------------------------------------------------------------

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_account_patch_with_a_stale_version_is_refused_and_writes_nothing_and_a_current_one_bumps_once(
        Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking", openingBalance: p.Basis);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        // Another editor saved first: the row moves to version 2.
        var first = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{bank.Id}"),
            new { version = 1, notes = "first" });
        Assert.True(first.IsSuccessStatusCode, await first.Content.ReadAsStringAsync());
        Assert.Equal(2L, await VersionAsync(bank.Id));
        var before = await TreeStateAsync(ledger);

        var stale = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{bank.Id}"),
            new { version = 1, name = "renamed", openingBalance = p.Proceeds });
        await AssertConflictAsync(stale, "accounts-version-conflict", bank.Id, 2);
        Assert.Equal(before, await TreeStateAsync(ledger));

        var current = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{bank.Id}"),
            new { version = 2, name = "renamed", openingBalance = p.Proceeds });
        Assert.True(current.IsSuccessStatusCode, await current.Content.ReadAsStringAsync());
        var row = await RowAsync(bank.Id);
        Assert.Equal(3L, row.Version);
        Assert.Equal("renamed", row.Name);
        Assert.Equal(p.Proceeds, row.OpeningBalance);
    }

    [Fact]
    public async Task A_category_row_sent_to_the_account_route_answers_with_the_categories_code()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var category = await ledger.AddCategoryAsync("groceries");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var stale = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{category.Id}"),
            new { version = 7, name = "renamed" });
        await AssertConflictAsync(stale, "categories-version-conflict", category.Id, 1);
        Assert.Equal("groceries", (await RowAsync(category.Id)).Name);

        var current = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{category.Id}"),
            new { version = 1, name = "renamed" });
        Assert.True(current.IsSuccessStatusCode, await current.Content.ReadAsStringAsync());
        Assert.Equal(2L, await VersionAsync(category.Id));
    }

    [Fact]
    public async Task A_patch_that_changes_nothing_the_editor_loads_still_checks_the_version()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var stale = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{bank.Id}"),
            new { version = 5, name = "checking" });
        await AssertConflictAsync(stale, "accounts-version-conflict", bank.Id, 1);
        Assert.Equal(1L, await VersionAsync(bank.Id));
    }

    // ---- Active --------------------------------------------------------------------------------

    [Fact]
    public async Task The_active_toggle_checks_the_version_and_bumps_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var stale = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{bank.Id}/active"),
            new { version = 9, active = false });
        await AssertConflictAsync(stale, "accounts-version-conflict", bank.Id, 1);
        var unchanged = await RowAsync(bank.Id);
        Assert.True(unchanged.IsActive);
        Assert.Equal(1L, unchanged.Version);

        var current = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{bank.Id}/active"),
            new { version = 1, active = false });
        Assert.True(current.IsSuccessStatusCode, await current.Content.ReadAsStringAsync());
        var after = await RowAsync(bank.Id);
        Assert.False(after.IsActive);
        Assert.Equal(2L, after.Version);
    }

    // ---- Feed mapping and sync-from-date -------------------------------------------------------

    private async Task<Guid> AddConnectionAsync(SyntheticLedger ledger)
    {
        var id = Guid.NewGuid();
        await using var db = Db.NewDbContext();
        db.FeedConnections.Add(new FeedConnectionRow
        {
            Id = id,
            LedgerId = ledger.LedgerId,
            Provider = "simplefin",
            Status = "active",
            CreatedAt = DateTime.UtcNow,
            AccessUrlCiphertext = [1, 2, 3],
        });
        await db.SaveChangesAsync();
        return id;
    }

    [Fact]
    public async Task Binding_and_unbinding_a_feed_mapping_check_the_version_and_bump_once_each()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var connection = await AddConnectionAsync(ledger);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = Url(ledger, $"accounts/{bank.Id}/feed-mapping");

        var staleBind = await client.PatchAsJsonAsync(url,
            new { feedConnectionId = connection, simpleFinAccountId = "ext-1", version = 4 });
        await AssertConflictAsync(staleBind, "accounts-version-conflict", bank.Id, 1);
        Assert.Null((await RowAsync(bank.Id)).FeedConnectionId);

        var bind = await client.PatchAsJsonAsync(url,
            new { feedConnectionId = connection, simpleFinAccountId = "ext-1", version = 1 });
        Assert.True(bind.IsSuccessStatusCode, await bind.Content.ReadAsStringAsync());
        var bound = await RowAsync(bank.Id);
        Assert.Equal(connection, bound.FeedConnectionId);
        Assert.Equal(2L, bound.Version);

        var staleUnbind = await client.SendAsync(Delete(url, 1));
        await AssertConflictAsync(staleUnbind, "accounts-version-conflict", bank.Id, 2);
        Assert.Equal(connection, (await RowAsync(bank.Id)).FeedConnectionId);

        var unbind = await client.SendAsync(Delete(url, 2));
        Assert.True(unbind.IsSuccessStatusCode, await unbind.Content.ReadAsStringAsync());
        var unbound = await RowAsync(bank.Id);
        Assert.Null(unbound.FeedConnectionId);
        Assert.Equal(3L, unbound.Version);
    }

    [Fact]
    public async Task The_sync_from_date_checks_the_version_and_bumps_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var connection = await AddConnectionAsync(ledger);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var bind = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{bank.Id}/feed-mapping"),
            new { feedConnectionId = connection, simpleFinAccountId = "ext-1", version = 1 });
        Assert.True(bind.IsSuccessStatusCode, await bind.Content.ReadAsStringAsync());
        var url = Url(ledger, $"accounts/{bank.Id}/sync-from-date");
        var date = new DateTime(2026, 1, 15, 0, 0, 0, DateTimeKind.Utc);

        var stale = await client.PatchAsJsonAsync(url, new { syncFromDate = date, version = 1 });
        await AssertConflictAsync(stale, "accounts-version-conflict", bank.Id, 2);
        Assert.Null((await RowAsync(bank.Id)).LastSimpleFinSyncAt);

        var current = await client.PatchAsJsonAsync(url, new { syncFromDate = date, version = 2 });
        Assert.True(current.IsSuccessStatusCode, await current.Content.ReadAsStringAsync());
        var after = await RowAsync(bank.Id);
        Assert.NotNull(after.LastSimpleFinSyncAt);
        Assert.Equal(3L, after.Version);
    }

    // ---- Category reparent ---------------------------------------------------------------------

    /// <summary>A chain <paramref name="depth"/> deep: the id of each level, root first.</summary>
    private static async Task<List<Guid>> ChainAsync(SyntheticLedger ledger, int depth)
    {
        var ids = new List<Guid>();
        Guid? parent = null;
        for (var i = 0; i < depth; i++)
        {
            var row = await ledger.AddCategoryAsync($"level-{i}", parentId: parent);
            ids.Add(row.Id);
            parent = row.Id;
        }
        return ids;
    }

    [Fact]
    public async Task A_reparent_with_a_stale_version_is_refused_and_a_current_one_bumps_only_the_moved_row()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var chain = await ChainAsync(ledger, 12);
        var target = await ledger.AddCategoryAsync("elsewhere");
        var moved = chain[3];
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = Url(ledger, $"categories/{moved}/parent");

        // Another editor renamed it first: version 2.
        var rename = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{moved}"), new { version = 1, name = "moved" });
        Assert.True(rename.IsSuccessStatusCode, await rename.Content.ReadAsStringAsync());
        var before = await TreeStateAsync(ledger);

        var stale = await client.PatchAsJsonAsync(url, new { parentId = target.Id, version = 1 });
        await AssertConflictAsync(stale, "categories-version-conflict", moved, 2);
        Assert.Equal(before, await TreeStateAsync(ledger));

        var current = await client.PatchAsJsonAsync(url, new { parentId = target.Id, version = 2 });
        Assert.Equal(HttpStatusCode.NoContent, current.StatusCode);
        Assert.Equal(target.Id, (await RowAsync(moved)).ParentId);
        Assert.Equal(3L, await VersionAsync(moved));
        // Its descendants, its old parent and its new parent are not edited by the move.
        foreach (var id in chain.Where(c => c != moved).Append(target.Id))
            Assert.Equal(1L, await VersionAsync(id));
    }

    [Fact]
    public async Task A_reparent_that_would_close_a_loop_is_refused_by_the_tree_check_and_bumps_nothing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var chain = await ChainAsync(ledger, 12);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var before = await TreeStateAsync(ledger);

        var response = await client.PatchAsJsonAsync(Url(ledger, $"categories/{chain[0]}/parent"),
            new { parentId = chain[11], version = 1 });

        Assert.Equal("category-cycle", await CodeAsync(response));
        Assert.Equal(before, await TreeStateAsync(ledger));
    }

    // ---- Category merge ------------------------------------------------------------------------

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_merge_with_a_stale_version_is_refused_and_writes_nothing_and_a_current_one_bumps_each_row_it_changes(
        Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var source = await ledger.AddCategoryAsync("source");
        var survivor = await ledger.AddCategoryAsync("survivor");
        var children = new List<Guid>();
        for (var i = 0; i < 25; i++) children.Add((await ledger.AddCategoryAsync($"child-{i}", parentId: source.Id)).Id);
        var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, source.Id, -p.Basis, Day, "merchant");
        var headerId = await ledger.ResolveHeaderIdAsync(leg);
        await using (var db = Db.NewDbContext())
        {
            db.BudgetTargets.Add(new BudgetTargetRow
            {
                Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, CategoryId = source.Id,
                TargetMonth = new DateOnly(2026, 3, 1), Amount = p.Proceeds, CurrencyCode = "USD",
                CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow,
            });
            await db.SaveChangesAsync();
        }
        long HeaderVersion()
        {
            using var db = Db.NewDbContext();
            return db.TxnHeaders.AsNoTracking().Where(h => h.Id == headerId).Select(h => h.Version).Single();
        }
        var headerBefore = HeaderVersion();

        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = Url(ledger, $"categories/{source.Id}/merge");

        // Another editor renamed the source first: version 2.
        var rename = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{source.Id}"), new { version = 1, name = "source-b" });
        Assert.True(rename.IsSuccessStatusCode, await rename.Content.ReadAsStringAsync());
        var before = await TreeStateAsync(ledger);

        var stale = await client.PostAsJsonAsync(url, new { targetId = survivor.Id, version = 1 });
        await AssertConflictAsync(stale, "categories-version-conflict", source.Id, 2);
        Assert.Equal(before, await TreeStateAsync(ledger));

        var current = await client.PostAsJsonAsync(url, new { targetId = survivor.Id, version = 2 });
        Assert.True(current.IsSuccessStatusCode, await current.Content.ReadAsStringAsync());
        var folded = await RowAsync(source.Id);
        Assert.False(folded.IsActive);
        Assert.Equal(3L, folded.Version);
        Assert.Equal(2L, await VersionAsync(survivor.Id));
        foreach (var child in children)
        {
            var row = await RowAsync(child);
            Assert.Equal(survivor.Id, row.ParentId);
            Assert.Equal(2L, row.Version);
        }
        await using var check = Db.NewDbContext();
        var moved = await check.TxnLegs.AsNoTracking().Where(l => l.Id == leg).SingleAsync();
        Assert.Equal(p.Basis, Math.Abs(moved.Amount));
        // The merge moved the transaction's leg onto the survivor: its header is bumped once
        // (ADR-0125 D6, background bump). `MergeBumpsTransactionVersionsTests` holds the refusal.
        Assert.Equal(headerBefore + 1, HeaderVersion());
        var targets = await check.BudgetTargets.AsNoTracking().Where(t => t.LedgerId == ledger.LedgerId).ToListAsync();
        var single = Assert.Single(targets);
        Assert.Equal(survivor.Id, single.CategoryId);
        Assert.Equal(p.Proceeds, single.Amount);
        Assert.Equal(2L, single.Version);
    }

    /// <summary>
    /// A merge that moves, sums and drops budget cells bumps each cell it changes (rule b): a cell that
    /// arrives on the survivor (moved) and the survivor's cell it is summed into are each one version
    /// up, with the summed amount; a child's cell that falls under a month the survivor now covers is
    /// dropped; a cell the merge did not touch (the survivor's other month, the child's month the
    /// survivor does not cover) keeps its version and amount.
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_merge_that_moves_sums_and_drops_budget_cells_bumps_each_cell_it_changes_and_no_other(
        Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddCategoryAsync("source");
        var child = await ledger.AddCategoryAsync("child", parentId: source.Id);
        var survivor = await ledger.AddCategoryAsync("survivor");
        var moved = new DateOnly(2026, 3, 1);
        var summed = new DateOnly(2026, 4, 1);
        var survivorOnly = new DateOnly(2026, 5, 1);
        var childOnly = new DateOnly(2026, 6, 1);
        await using (var db = Db.NewDbContext())
        {
            void Seed(Guid category, DateOnly month, decimal amount) => db.BudgetTargets.Add(new BudgetTargetRow
            {
                Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, CategoryId = category, TargetMonth = month,
                Amount = amount, CurrencyCode = "USD", CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow,
            });
            Seed(source.Id, moved, p.Proceeds);
            Seed(source.Id, summed, p.Basis);
            Seed(survivor.Id, summed, p.Proceeds);
            Seed(survivor.Id, survivorOnly, p.Basis);
            Seed(child.Id, summed, p.Basis);
            Seed(child.Id, childOnly, p.Proceeds);
            await db.SaveChangesAsync();
        }
        async Task<Dictionary<(Guid Category, DateOnly Month), (decimal Amount, long Version)>> CellsAsync()
        {
            await using var db = Db.NewDbContext();
            return await db.BudgetTargets.AsNoTracking().Where(t => t.LedgerId == ledger.LedgerId)
                .ToDictionaryAsync(t => (t.CategoryId, t.TargetMonth), t => (t.Amount, t.Version));
        }
        var before = await CellsAsync();
        Assert.Equal(6, before.Count);
        Assert.All(before.Values, c => Assert.Equal(1L, c.Version));

        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var merged = await client.PostAsJsonAsync(Url(ledger, $"categories/{source.Id}/merge"), new { targetId = survivor.Id, version = 1 });
        Assert.True(merged.IsSuccessStatusCode, await merged.Content.ReadAsStringAsync());

        var after = await CellsAsync();
        // Moved: the source's cell arrives on the survivor, at the version above the one it had.
        Assert.Equal((p.Proceeds, 2L), after[(survivor.Id, moved)]);
        // Summed: the survivor's cell takes the source's amount in, one version up; the source's goes.
        Assert.Equal((p.Proceeds + p.Basis, 2L), after[(survivor.Id, summed)]);
        // Dropped: the child's cell in the month the survivor covers is gone.
        Assert.False(after.ContainsKey((child.Id, summed)));
        // Untouched: nothing else changed, and nothing is left on the folded category.
        Assert.Equal(before[(survivor.Id, survivorOnly)], after[(survivor.Id, survivorOnly)]);
        Assert.Equal(before[(child.Id, childOnly)], after[(child.Id, childOnly)]);
        Assert.DoesNotContain(after.Keys, k => k.Category == source.Id);
        Assert.Equal(4, after.Count);
    }

    [Fact]
    public async Task A_merge_of_a_gone_source_keeps_its_not_found_answer()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var survivor = await ledger.AddCategoryAsync("survivor");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var response = await client.PostAsJsonAsync(Url(ledger, $"categories/{Guid.NewGuid()}/merge"),
            new { targetId = survivor.Id, version = 1 });

        Assert.Equal("account-not-in-ledger", await CodeAsync(response));
        Assert.Equal(1L, await VersionAsync(survivor.Id));
    }

    // ---- Category delete -----------------------------------------------------------------------

    [Fact]
    public async Task A_delete_checks_the_version_in_if_match_and_clears_and_bumps_the_defaults_that_named_it()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var category = await ledger.AddCategoryAsync("dividends", "income");
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var setDefaults = await client.PatchAsJsonAsync(Url(ledger, $"accounts/{brokerage.Id}"),
            new { version = 1, defaults = new { dividendCategoryId = category.Id } });
        Assert.True(setDefaults.IsSuccessStatusCode, await setDefaults.Content.ReadAsStringAsync());
        Assert.Equal(2L, await VersionAsync(brokerage.Id));
        var url = Url(ledger, $"categories/{category.Id}");
        var before = await TreeStateAsync(ledger);

        var stale = await client.SendAsync(Delete(url, 3));
        await AssertConflictAsync(stale, "categories-version-conflict", category.Id, 1);
        Assert.Equal(before, await TreeStateAsync(ledger));
        Assert.Equal(category.Id, (await RowAsync(brokerage.Id)).DefaultDividendCategoryId);

        var current = await client.SendAsync(Delete(url, 1));
        Assert.Equal(HttpStatusCode.NoContent, current.StatusCode);
        await using var db = Db.NewDbContext();
        Assert.False(await db.Accounts.AnyAsync(a => a.Id == category.Id));
        var account = await RowAsync(brokerage.Id);
        Assert.Null(account.DefaultDividendCategoryId);
        // The editor loaded the default, and it changed: one bump.
        Assert.Equal(3L, account.Version);
    }

    [Fact]
    public async Task A_delete_of_a_row_that_is_gone_keeps_its_not_found_answer()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var response = await client.SendAsync(Delete(Url(ledger, $"categories/{Guid.NewGuid()}"), 1));

        Assert.NotEqual(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("account-not-in-ledger", await CodeAsync(response));
    }

    [Fact]
    public async Task A_category_in_use_is_still_refused_in_use_and_nothing_is_bumped()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var parent = await ledger.AddCategoryAsync("parent");
        await ledger.AddCategoryAsync("child", parentId: parent.Id);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var before = await TreeStateAsync(ledger);

        var response = await client.SendAsync(Delete(Url(ledger, $"categories/{parent.Id}"), 1));

        Assert.Equal("category-in-use", await CodeAsync(response));
        Assert.Equal(before, await TreeStateAsync(ledger));
    }

    // ---- Tools: versions are optional ----------------------------------------------------------

    [Fact]
    public async Task The_category_tools_are_unconditional_without_versions_still_bump_and_are_checked_with_them()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var guard = McpTestGuard.Writable();
        var a = await ledger.AddCategoryAsync("a");
        var b = await ledger.AddCategoryAsync("b");
        var c = await ledger.AddCategoryAsync("c");
        var d = await ledger.AddCategoryAsync("d");

        // A merge repoints saved reports through a function that checks the caller's grant.
        await using var db = Db.NewRequestDbContextAsUser(ledger.UserId);
        var repo = Repo(db);

        // Rename, no versions: unconditional, one bump.
        Assert.True((await McpWriteTools.RenameCategory(guard, repo, ledger.LedgerId, a.Id, "a2")).Ok);
        Assert.Equal(2L, await VersionAsync(a.Id));
        // Rename, a stale version: refused, nothing written.
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.RenameCategory(guard, repo, ledger.LedgerId, a.Id, "a3", versions: [1]));
        Assert.Equal("a2", (await RowAsync(a.Id)).Name);
        Assert.Equal(2L, await VersionAsync(a.Id));
        // Rename, the current version: one bump.
        Assert.True((await McpWriteTools.RenameCategory(guard, repo, ledger.LedgerId, a.Id, "a3", versions: [2])).Ok);
        Assert.Equal(3L, await VersionAsync(a.Id));

        // Reparent, no versions.
        Assert.True((await McpWriteTools.ReparentCategory(guard, repo, ledger.LedgerId, b.Id, a.Id)).Ok);
        Assert.Equal(2L, await VersionAsync(b.Id));
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.ReparentCategory(guard, repo, ledger.LedgerId, b.Id, null, versions: [1]));
        Assert.Equal(a.Id, (await RowAsync(b.Id)).ParentId);

        // Merge, no versions: the source and the survivor both bump.
        Assert.True((await McpWriteTools.MergeCategory(guard, repo, ledger.LedgerId, c.Id, d.Id)).Ok);
        Assert.Equal(2L, await VersionAsync(c.Id));
        Assert.Equal(2L, await VersionAsync(d.Id));
        // Merge with a stale source version: refused, the survivor is not touched.
        var e = await ledger.AddCategoryAsync("e");
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.MergeCategory(guard, repo, ledger.LedgerId, e.Id, d.Id, versions: [4]));
        Assert.Equal(2L, await VersionAsync(d.Id));
        Assert.True((await RowAsync(e.Id)).IsActive);

        // Delete: a stale version is refused, the current one deletes.
        var f = await ledger.AddCategoryAsync("f");
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.DeleteCategory(guard, repo, ledger.LedgerId, f.Id, versions: [3]));
        await using (var check = Db.NewDbContext())
            Assert.True(await check.Accounts.AnyAsync(x => x.Id == f.Id));
        Assert.True((await McpWriteTools.DeleteCategory(guard, repo, ledger.LedgerId, f.Id, versions: [1])).Ok);
    }

    [Fact]
    public async Task A_tool_given_more_than_one_version_for_one_id_refuses_it()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var category = await ledger.AddCategoryAsync("a");
        await using var db = Db.NewServiceFactory().Create();

        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.RenameCategory(McpTestGuard.Writable(), Repo(db), ledger.LedgerId, category.Id, "b", versions: [1, 2]));
        Assert.Equal("a", (await RowAsync(category.Id)).Name);
    }

    [Fact]
    public async Task The_account_tool_is_unconditional_without_versions_and_checked_with_them()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var club = await ledger.AddBankAccountAsync("Club Treasury");
        var guard = McpTestGuard.Writable();
        await using var db = Db.NewServiceFactory().Create();
        var accounts = Repo(db);
        var balances = new AccountBalancesRepository(db, TimeProvider.System);
        var investment = new InvestmentReportingRepository(db, TimeProvider.System);
        var read = new AccountsReportingRepository(db, balances, investment, new OverviewRepository(db, balances, investment));

        Assert.True((await McpWriteTools.SetAccountCountsInNetWorth(
            guard, accounts, read, ledger.LedgerId, club.Id, countsInNetWorth: false)).Ok);
        Assert.Equal(2L, await VersionAsync(club.Id));

        await Assert.ThrowsAsync<EntityVersionConflictException>(() => McpWriteTools.SetAccountCountsInNetWorth(
            guard, accounts, read, ledger.LedgerId, club.Id, countsInNetWorth: true, versions: [1]));
        Assert.False((await RowAsync(club.Id)).CountsInNetWorth);

        Assert.True((await McpWriteTools.SetAccountCountsInNetWorth(
            guard, accounts, read, ledger.LedgerId, club.Id, countsInNetWorth: true, versions: [2])).Ok);
        Assert.Equal(3L, await VersionAsync(club.Id));
    }
}
