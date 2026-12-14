using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// The edit versions of budget targets and securities (ADR-0126), over HTTP: a stale version is a
/// 409 that names the entity and writes nothing, a success bumps exactly once, a fill that has any
/// stale cell writes none, and a price write is checked against (and bumps) the security's version.
/// The route catalog already holds that a missing version is a 422 on every route.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class EntityVersionBudgetSecurityTests : DatabaseTest
{
    public EntityVersionBudgetSecurityTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static HttpRequestMessage Delete(string url, long version)
    {
        var request = new HttpRequestMessage(HttpMethod.Delete, url);
        request.Headers.TryAddWithoutValidation("If-Match", $"\"{version}\"");
        return request;
    }

    private static async Task<long> CellVersionAsync(HttpClient client, Guid ledgerId, Guid categoryId, string month)
    {
        var progress = (await client.GetFromJsonAsync<BudgetProgressDto>(
            $"/api/ledgers/{ledgerId}/budget/progress?month={month}"))!;
        // A category with no cell and no activity in the month has no row: version 0.
        return progress.Rows.SingleOrDefault(r => r.CategoryId == categoryId)?.TargetVersion ?? 0;
    }

    private static async Task<long> SecurityVersionAsync(HttpClient client, Guid ledgerId, Guid securityId) =>
        (await client.GetFromJsonAsync<SecurityDetailDto>($"/api/ledgers/{ledgerId}/securities/{securityId}"))!.Version;

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_budget_cell_set_checks_its_version_bumps_once_and_a_stale_set_writes_nothing(
        Boundary.Position position)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var food = await ledger.AddCategoryAsync("Food");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = $"/api/ledgers/{ledger.LedgerId}/budget/targets";
        var amount = Math.Round(position.BuyPrice, 2);

        // No row is version 0: the first set sends 0 and creates the cell at 1.
        Assert.Equal(0, await CellVersionAsync(client, ledger.LedgerId, food.Id, "2026-04"));
        var first = await client.PutAsJsonAsync(url, new SetBudgetTargetRequest(food.Id, "2026-04", amount, 0));
        Assert.Equal(HttpStatusCode.NoContent, first.StatusCode);
        Assert.Equal(1, await CellVersionAsync(client, ledger.LedgerId, food.Id, "2026-04"));

        // A second tab that also read 0 is stale now.
        var stale = await client.PutAsJsonAsync(url, new SetBudgetTargetRequest(food.Id, "2026-04", amount + 1m, 0));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var body = await stale.Content.ReadAsStringAsync();
        Assert.Contains("budget-targets-version-conflict", body);
        await using (var db = Db.NewDbContext())
        {
            var row = await db.BudgetTargets.AsNoTracking().SingleAsync(t => t.CategoryId == food.Id);
            Assert.Equal(amount, row.Amount);
            Assert.Equal(1, row.Version);
        }

        var ok = await client.PutAsJsonAsync(url, new SetBudgetTargetRequest(food.Id, "2026-04", amount + 1m, 1));
        Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        Assert.Equal(2, await CellVersionAsync(client, ledger.LedgerId, food.Id, "2026-04"));
    }

    [Fact]
    public async Task A_stale_budget_cell_delete_removes_nothing_and_a_current_one_removes_the_cell()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var food = await ledger.AddCategoryAsync("Food");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = $"/api/ledgers/{ledger.LedgerId}/budget/targets";
        await client.PutAsJsonAsync(url, new SetBudgetTargetRequest(food.Id, "2026-04", 40m, 0));
        await client.PutAsJsonAsync(url, new SetBudgetTargetRequest(food.Id, "2026-04", 50m, 1));

        var cellUrl = $"{url}/{food.Id}?month=2026-04";
        using var stale = await client.SendAsync(Delete(cellUrl, 1));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(1, await Db.NewDbContext().BudgetTargets.AsNoTracking().CountAsync(t => t.CategoryId == food.Id));

        using var ok = await client.SendAsync(Delete(cellUrl, 2));
        Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        Assert.Equal(0, await Db.NewDbContext().BudgetTargets.AsNoTracking().CountAsync(t => t.CategoryId == food.Id));
    }

    /// <summary>A fill into a month of a year that already holds cells: the other eleven months are
    /// not written, so they keep their amount and version (the several-cell fill is the next test).</summary>
    [Fact]
    public async Task A_fill_with_one_stale_cell_among_twelve_months_writes_none_and_names_the_stale_key()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var food = await ledger.AddCategoryAsync("Food");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var root = $"/api/ledgers/{ledger.LedgerId}/budget/targets";
        var months = Enumerable.Range(1, 12).Select(m => $"2026-{m:00}").ToList();
        foreach (var m in months)
            await client.PutAsJsonAsync(root, new SetBudgetTargetRequest(food.Id, m, 10m, 0));

        async Task<HttpResponseMessage> FillAsync(string month, Dictionary<string, long>? versions) =>
            await client.PostAsJsonAsync($"{root}/fill",
                new FillBudgetTargetsRequest(month, [new BudgetTargetEntry(food.Id, 99m)], null, versions));

        // A missing key is a 422 and writes nothing.
        var missing = await FillAsync("2026-06", new Dictionary<string, long>());
        Assert.Equal(HttpStatusCode.UnprocessableEntity, missing.StatusCode);
        Assert.Contains("bulk-version-required", await missing.Content.ReadAsStringAsync());

        // A stale key is a 409 and writes nothing.
        var key = $"{food.Id:D}:2026-06";
        var stale = await FillAsync("2026-06", new Dictionary<string, long> { [key] = 7 });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var text = await stale.Content.ReadAsStringAsync();
        Assert.Contains("bulk-version-conflict", text);
        Assert.Contains(key, text);
        await using (var db = Db.NewDbContext())
        {
            var rows = await db.BudgetTargets.AsNoTracking().Where(t => t.CategoryId == food.Id).ToListAsync();
            Assert.Equal(12, rows.Count);
            Assert.All(rows, r => { Assert.Equal(10m, r.Amount); Assert.Equal(1, r.Version); });
        }

        var ok = await FillAsync("2026-06", new Dictionary<string, long> { [key] = 1 });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        await using var after = Db.NewDbContext();
        var june = await after.BudgetTargets.AsNoTracking().SingleAsync(t => t.CategoryId == food.Id && t.TargetMonth == new DateOnly(2026, 6, 1));
        Assert.Equal(99m, june.Amount);
        Assert.Equal(2, june.Version);
    }

    /// <summary>
    /// A fill of several cells, exactly one of them stale, refuses the whole fill: every cell keeps its
    /// amount and version, and the stale key alone is named. A key left out for a cell that has a row,
    /// and a key for a cell the fill does not write, are each a 422 that writes nothing, and a cell with
    /// no row may be left out (it is created at 1), after which it has a row and its key is required.
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_fill_of_several_cells_with_one_stale_refuses_the_whole_fill_and_writes_none_of_them(
        Boundary.Position position)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var first = await ledger.AddCategoryAsync("Category A");
        var second = await ledger.AddCategoryAsync("Category B");
        var third = await ledger.AddCategoryAsync("Category C");
        var fresh = await ledger.AddCategoryAsync("Category D");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var root = $"/api/ledgers/{ledger.LedgerId}/budget/targets";
        var seeded = Math.Round(position.BuyPrice, 2);
        var filled = seeded + 1m;

        foreach (var category in new[] { first, second, third })
            Assert.Equal(HttpStatusCode.NoContent,
                (await client.PutAsJsonAsync(root, new SetBudgetTargetRequest(category.Id, "2026-06", seeded, 0))).StatusCode);
        // The second cell is then edited elsewhere: version 2, while the fill still holds 1.
        Assert.Equal(HttpStatusCode.NoContent,
            (await client.PutAsJsonAsync(root, new SetBudgetTargetRequest(second.Id, "2026-06", seeded, 1))).StatusCode);

        string Key(Guid category) => $"{category:D}:2026-06";
        async Task<HttpResponseMessage> FillAsync(Dictionary<string, long> versions, params Guid[] categories) =>
            await client.PostAsJsonAsync($"{root}/fill", new FillBudgetTargetsRequest(
                "2026-06", categories.Select(c => new BudgetTargetEntry(c, filled)).ToList(), null, versions));

        async Task<Dictionary<Guid, (decimal Amount, long Version)>> CellsAsync()
        {
            await using var db = Db.NewDbContext();
            return await db.BudgetTargets.AsNoTracking().Where(t => t.LedgerId == ledger.LedgerId)
                .ToDictionaryAsync(t => t.CategoryId, t => (t.Amount, t.Version));
        }

        var before = await CellsAsync();
        Assert.Equal(3, before.Count);
        Assert.Equal((seeded, 2L), before[second.Id]);

        // One stale cell among three current-looking ones: refused whole, the stale key alone named.
        var stale = await FillAsync(
            new Dictionary<string, long> { [Key(first.Id)] = 1, [Key(second.Id)] = 1, [Key(third.Id)] = 1 },
            first.Id, second.Id, third.Id);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        using (var doc = JsonDocument.Parse(await stale.Content.ReadAsStringAsync()))
        {
            Assert.Equal("bulk-version-conflict", doc.RootElement.GetProperty("code").GetString());
            Assert.Equal(1, doc.RootElement.GetProperty("staleCount").GetInt32());
            Assert.Equal([Key(second.Id)], doc.RootElement.GetProperty("staleKeys").EnumerateArray().Select(k => k.GetString()!).ToArray());
        }
        Assert.Equal(before, await CellsAsync());

        // A cell with a row whose key is left out: 422, nothing written.
        var missing = await FillAsync(
            new Dictionary<string, long> { [Key(first.Id)] = 1, [Key(second.Id)] = 2 },
            first.Id, second.Id, third.Id);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, missing.StatusCode);
        using (var doc = JsonDocument.Parse(await missing.Content.ReadAsStringAsync()))
        {
            Assert.Equal("bulk-version-required", doc.RootElement.GetProperty("code").GetString());
            Assert.Equal([Key(third.Id)], doc.RootElement.GetProperty("missingKeys").EnumerateArray().Select(k => k.GetString()!).ToArray());
        }
        Assert.Equal(before, await CellsAsync());

        // A key for a cell the fill does not write: 422, nothing written.
        var extra = await FillAsync(
            new Dictionary<string, long> { [Key(first.Id)] = 1, [Key(second.Id)] = 2, [Key(third.Id)] = 1, [Key(fresh.Id)] = 1 },
            first.Id, second.Id, third.Id);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, extra.StatusCode);
        using (var doc = JsonDocument.Parse(await extra.Content.ReadAsStringAsync()))
            Assert.Equal([Key(fresh.Id)], doc.RootElement.GetProperty("unexpectedKeys").EnumerateArray().Select(k => k.GetString()!).ToArray());
        Assert.Equal(before, await CellsAsync());

        // Every key current, and the cell with no row left out: all four are written, the new one at 1.
        var ok = await FillAsync(
            new Dictionary<string, long> { [Key(first.Id)] = 1, [Key(second.Id)] = 2, [Key(third.Id)] = 1 },
            first.Id, second.Id, third.Id, fresh.Id);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var after = await CellsAsync();
        Assert.Equal((filled, 2L), after[first.Id]);
        Assert.Equal((filled, 3L), after[second.Id]);
        Assert.Equal((filled, 2L), after[third.Id]);
        Assert.Equal((filled, 1L), after[fresh.Id]);

        // That cell has a row now, so a fill that leaves its key out is refused.
        var again = await FillAsync(new Dictionary<string, long>(), fresh.Id);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, again.StatusCode);
        Assert.Equal(after, await CellsAsync());
    }

    /// <summary>Several first sets of one cell that has no row, sent together: every writer takes the
    /// ledger lock, so exactly one creates the cell at version 1 and the rest are refused as stale
    /// (stored 1, sent 0). Never a 500, never a second row.</summary>
    [Fact]
    public async Task Racing_first_sets_of_a_cell_with_no_row_have_one_winner_and_a_conflict_for_the_rest()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var food = await ledger.AddCategoryAsync("Food");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = $"/api/ledgers/{ledger.LedgerId}/budget/targets";

        var responses = await Task.WhenAll(Enumerable.Range(1, 8).Select(i =>
            client.PutAsJsonAsync(url, new SetBudgetTargetRequest(food.Id, "2026-04", 10m * i, 0))));

        Assert.DoesNotContain(responses, r => (int)r.StatusCode >= 500);
        Assert.Equal(1, responses.Count(r => r.StatusCode == HttpStatusCode.NoContent));
        Assert.Equal(7, responses.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        foreach (var lost in responses.Where(r => r.StatusCode == HttpStatusCode.Conflict))
            Assert.Contains("budget-targets-version-conflict", await lost.Content.ReadAsStringAsync());
        await using var db = Db.NewDbContext();
        var row = await db.BudgetTargets.AsNoTracking().SingleAsync(t => t.CategoryId == food.Id);
        Assert.Equal(1, row.Version);
    }

    /// <summary>The order the refusals come in: a stale cell wins over the tree rule (D1a), and the
    /// tree rule still holds for a current one; a fill with no month is checked for its versions
    /// first, and only a fill whose versions are in order is then refused for its month.</summary>
    [Fact]
    public async Task A_stale_version_wins_over_a_tree_conflict_and_a_missing_month_gets_the_version_check_first()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var parent = await ledger.AddCategoryAsync("Taxes");
        var child = await ledger.AddCategoryAsync("Federal", parentId: parent.Id);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var root = $"/api/ledgers/{ledger.LedgerId}/budget/targets";

        // The child has a cell (version 1); the parent then gets one too (written directly: the
        // route would refuse it), so the child's cell now sits under a parent that has a target.
        Assert.Equal(HttpStatusCode.NoContent,
            (await client.PutAsJsonAsync(root, new SetBudgetTargetRequest(child.Id, "2026-04", 5m, 0))).StatusCode);
        await using (var db = Db.NewDbContext())
        {
            db.BudgetTargets.Add(new Coffer.Api.Db.Entities.BudgetTargetRow
            {
                Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, CategoryId = parent.Id,
                TargetMonth = new DateOnly(2026, 4, 1), Amount = 100m, CurrencyCode = "USD",
            });
            await db.SaveChangesAsync();
        }

        var stale = await client.PutAsJsonAsync(root, new SetBudgetTargetRequest(child.Id, "2026-04", 6m, 0));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Contains("budget-targets-version-conflict", await stale.Content.ReadAsStringAsync());

        var current = await client.PutAsJsonAsync(root, new SetBudgetTargetRequest(child.Id, "2026-04", 6m, 1));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, current.StatusCode);
        Assert.Contains("budget-target-ancestor-conflict", await current.Content.ReadAsStringAsync());

        // A fill with no month: a version key it cannot own is 422 bulk-version-required; with none
        // it reaches the range check (budget-range-invalid).
        var junk = await client.PostAsJsonAsync($"{root}/fill",
            new { versions = new Dictionary<string, long> { [$"{Guid.NewGuid()}:2026-04"] = 1 } });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, junk.StatusCode);
        Assert.Contains("bulk-version-required", await junk.Content.ReadAsStringAsync());
        var noMonth = await client.PostAsJsonAsync($"{root}/fill", new { versions = new Dictionary<string, long>() });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, noMonth.StatusCode);
        Assert.Contains("budget-range-invalid", await noMonth.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_stale_security_patch_is_refused_and_changes_nothing_and_a_current_one_bumps_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var securityId = await ledger.AddSecurityAsync("Index Fund A", "IDXA");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = $"/api/ledgers/{ledger.LedgerId}/securities/{securityId}";
        var read = await SecurityVersionAsync(client, ledger.LedgerId, securityId);

        var ok = await client.PatchAsJsonAsync(url, new { name = "Index Fund B", version = read });
        Assert.True(ok.IsSuccessStatusCode, await ok.Content.ReadAsStringAsync());
        Assert.Equal(read + 1, await SecurityVersionAsync(client, ledger.LedgerId, securityId));

        var stale = await client.PatchAsJsonAsync(url, new { name = "Index Fund C", version = read });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var body = await stale.Content.ReadAsStringAsync();
        Assert.Contains("securities-version-conflict", body);
        Assert.True(body.Contains("Index Fund B", StringComparison.Ordinal), body);   // `current` carries the stored row
        var detail = (await client.GetFromJsonAsync<SecurityDetailDto>(url))!;
        Assert.Equal("Index Fund B", detail.Name);
        Assert.Equal(read + 1, detail.Version);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_price_write_checks_and_bumps_the_securitys_version_and_a_stale_one_adds_no_price(
        Boundary.Position position)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var securityId = await ledger.AddSecurityAsync("Index Fund A", "IDXA");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var basePath = $"/api/ledgers/{ledger.LedgerId}/securities/{securityId}/prices";
        var read = await SecurityVersionAsync(client, ledger.LedgerId, securityId);
        var price = Math.Round(position.BuyPrice, 4);

        var ok = await client.PostAsJsonAsync(basePath,
            new { price, priceDate = new DateOnly(2026, 5, 1), currencyCode = "USD", version = read });
        Assert.Equal(HttpStatusCode.Created, ok.StatusCode);
        Assert.Equal(read + 1, await SecurityVersionAsync(client, ledger.LedgerId, securityId));

        var stale = await client.PostAsJsonAsync(basePath,
            new { price = price + 1m, priceDate = new DateOnly(2026, 5, 2), currencyCode = "USD", version = read });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Contains("securities-version-conflict", await stale.Content.ReadAsStringAsync());
        await using (var db = Db.NewDbContext())
        {
            var rows = await db.SecurityPrices.AsNoTracking().Where(p => p.SecurityId == securityId).ToListAsync();
            var row = Assert.Single(rows);
            Assert.Equal(price, row.Price);
        }

        // A delete takes the security's version in If-Match; a stale one deletes nothing.
        Guid priceId;
        await using (var db = Db.NewDbContext())
            priceId = await db.SecurityPrices.AsNoTracking().Where(p => p.SecurityId == securityId).Select(p => p.Id).SingleAsync();
        using var staleDelete = await client.SendAsync(Delete($"{basePath}/{priceId}", read));
        Assert.Equal(HttpStatusCode.Conflict, staleDelete.StatusCode);
        Assert.Equal(1, await Db.NewDbContext().SecurityPrices.AsNoTracking().CountAsync(p => p.SecurityId == securityId));
        using var okDelete = await client.SendAsync(Delete($"{basePath}/{priceId}", read + 1));
        Assert.True(okDelete.IsSuccessStatusCode);
        Assert.Equal(read + 2, await SecurityVersionAsync(client, ledger.LedgerId, securityId));
    }
}
