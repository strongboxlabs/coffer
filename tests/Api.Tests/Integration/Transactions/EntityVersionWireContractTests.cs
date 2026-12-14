using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// The wire contract the web client (<c>src/Web/src/lib/api/entityVersion.ts</c>) is written against
/// (ADR-0126), held on the API side: each read the editors load carries a numeric <c>version</c>
/// (a budget row its <c>targetVersion</c>); a security PATCH and component replace answer the NEW
/// version in <c>ETag</c> and it is always the one sent plus one, which the web assumes; and the 409 of a
/// category, security and budget cell carries <c>entity</c>, <c>entityId</c>, <c>currentVersion</c> and a
/// populated <c>current</c> (the handler reads the route values the exception-handler middleware cleared).
/// Accounts, tags and reminders hold the same in their own suites.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class EntityVersionWireContractTests : DatabaseTest
{
    public EntityVersionWireContractTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(SyntheticLedger ledger, string tail) => $"/api/ledgers/{ledger.LedgerId}/{tail}";

    /// <summary>The first object anywhere in <paramref name="node"/> whose member <paramref name="idMember"/> is <paramref name="id"/>.</summary>
    private static JsonElement? Find(JsonElement node, string idMember, Guid id)
    {
        if (node.ValueKind == JsonValueKind.Object)
        {
            if (node.TryGetProperty(idMember, out var own) && own.ValueKind == JsonValueKind.String
                && own.TryGetGuid(out var found) && found == id) return node;
            foreach (var property in node.EnumerateObject())
                if (Find(property.Value, idMember, id) is { } hit) return hit;
        }
        else if (node.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in node.EnumerateArray())
                if (Find(item, idMember, id) is { } hit) return hit;
        }
        return null;
    }

    private static async Task<long> ReadVersionAsync(HttpClient client, string url, Guid id, string idMember = "id", string versionMember = "version")
    {
        var body = await client.GetFromJsonAsync<JsonElement>(url);
        var row = Find(body, idMember, id);
        Assert.True(row is not null, $"{url} lists no row {id}");
        var version = row!.Value.GetProperty(versionMember);
        Assert.Equal(JsonValueKind.Number, version.ValueKind);
        return version.GetInt64();
    }

    private static async Task<JsonElement> ConflictAsync(HttpResponseMessage response, string code, Guid id)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)response.StatusCode}: {text}");
        var root = JsonDocument.Parse(text).RootElement.Clone();
        Assert.Equal(code, root.GetProperty("code").GetString());
        Assert.Equal(code.Replace("-version-conflict", "", StringComparison.Ordinal), root.GetProperty("entity").GetString());
        Assert.Equal(id, root.GetProperty("entityId").GetGuid());
        return root;
    }

    [Fact]
    public async Task Every_read_an_editor_loads_carries_the_numeric_version_the_web_sends_back()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var tag = await ledger.AddBareTagAsync("label");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        Assert.Equal(1L, await ReadVersionAsync(client, Url(ledger, "accounts"), bank.Id));
        var detail = await client.GetFromJsonAsync<JsonElement>(Url(ledger, $"accounts/{bank.Id}"));
        Assert.Equal(1L, detail.GetProperty("version").GetInt64());
        Assert.Equal(1L, await ReadVersionAsync(client, Url(ledger, "categories"), category.Id));
        Assert.Equal(1L, await ReadVersionAsync(client, Url(ledger, "tags"), tag));
        var securityDetail = await client.GetFromJsonAsync<JsonElement>(Url(ledger, $"securities/{security}"));
        Assert.Equal(1L, securityDetail.GetProperty("version").GetInt64());

        // A budget row names the version of its cell: the row appears once a target exists, at version 1.
        var set = await client.PutAsJsonAsync(Url(ledger, "budget/targets"), new SetBudgetTargetRequest(category.Id, "2026-04", 20m, 0));
        Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
        Assert.Equal(1L, await ReadVersionAsync(client, Url(ledger, "budget/progress?month=2026-04"), category.Id, "categoryId", "targetVersion"));
    }

    /// <summary>
    /// The web puts the answer of a security PATCH into the next request of its pair (the PATCH, then the
    /// component replace) without reading the header: it is the version sent plus one, whatever the PATCH
    /// changed (a rename, a flag, nothing but the classification), and it is the version the read then shows.
    /// </summary>
    [Fact]
    public async Task A_security_patch_and_component_replace_answer_the_version_sent_plus_one_in_etag()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var sent = 1L;
        var bodies = new object[]
        {
            new { name = "Index Fund A" },
            new { isActive = false },
            new { assetClass = "equity" },
            new { name = "Index Fund A" },
        };
        foreach (var body in bodies)
        {
            var payload = JsonSerializer.SerializeToElement(body);
            var fields = payload.EnumerateObject().ToDictionary(p => p.Name, p => (object?)p.Value);
            fields["version"] = sent;
            var response = await client.PatchAsJsonAsync(Url(ledger, $"securities/{security}"), fields);
            Assert.True(response.StatusCode == HttpStatusCode.NoContent, await response.Content.ReadAsStringAsync());
            Assert.Equal($"\"{sent + 1}\"", response.Headers.ETag?.Tag);
            sent++;
            var read = await client.GetFromJsonAsync<JsonElement>(Url(ledger, $"securities/{security}"));
            Assert.Equal(sent, read.GetProperty("version").GetInt64());
        }

        var replaced = await client.PutAsJsonAsync(Url(ledger, $"securities/{security}/components"),
            new { components = Array.Empty<object>(), version = sent });
        Assert.True(replaced.StatusCode == HttpStatusCode.NoContent, await replaced.Content.ReadAsStringAsync());
        Assert.Equal($"\"{sent + 1}\"", replaced.Headers.ETag?.Tag);
        var after = await client.GetFromJsonAsync<JsonElement>(Url(ledger, $"securities/{security}"));
        Assert.Equal(sent + 1, after.GetProperty("version").GetInt64());
    }

    /// <summary>A category, a security and a budget cell refuse a stale write with a populated
    /// <c>current</c> (the handler found the ledger in the route values the middleware cleared).</summary>
    [Fact]
    public async Task A_refusal_of_a_category_a_security_and_a_budget_cell_carries_its_current_state()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var category = await ledger.AddCategoryAsync("Category A");
        var parent = await ledger.AddCategoryAsync("Category B");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        // A category (an account row, answered with the categories code), its tree node as current.
        var staleCategory = await client.PatchAsJsonAsync(Url(ledger, $"categories/{category.Id}/parent"),
            new { parentId = parent.Id, version = 9 });
        var root = await ConflictAsync(staleCategory, "categories-version-conflict", category.Id);
        Assert.Equal(1L, root.GetProperty("currentVersion").GetInt64());
        var current = root.GetProperty("current");
        Assert.Equal(JsonValueKind.Object, current.ValueKind);
        Assert.Equal(category.Id, current.GetProperty("id").GetGuid());
        Assert.Equal("Category A", current.GetProperty("name").GetString());
        Assert.Equal(1L, current.GetProperty("version").GetInt64());

        // A security, its detail as current.
        var staleSecurity = await client.PatchAsJsonAsync(Url(ledger, $"securities/{security}"), new { name = "Other", version = 9 });
        root = await ConflictAsync(staleSecurity, "securities-version-conflict", security);
        current = root.GetProperty("current");
        Assert.Equal(JsonValueKind.Object, current.ValueKind);
        Assert.Equal(security, current.GetProperty("id").GetGuid());
        Assert.Equal("Index Fund", current.GetProperty("name").GetString());
        Assert.Equal(1L, current.GetProperty("version").GetInt64());

        // A budget cell: its amount as current, its month named; a cell that is gone has current null.
        var made = await client.PutAsJsonAsync(Url(ledger, "budget/targets"), new SetBudgetTargetRequest(category.Id, "2026-04", 20m, 0));
        Assert.Equal(HttpStatusCode.NoContent, made.StatusCode);
        var staleCell = await client.PutAsJsonAsync(Url(ledger, "budget/targets"), new SetBudgetTargetRequest(category.Id, "2026-04", 30m, 0));
        root = await ConflictAsync(staleCell, "budget-targets-version-conflict", category.Id);
        Assert.Equal(1L, root.GetProperty("currentVersion").GetInt64());
        Assert.Equal("2026-04-01", root.GetProperty("month").GetString());
        current = root.GetProperty("current");
        Assert.Equal(JsonValueKind.Object, current.ValueKind);
        Assert.Equal(20m, current.GetProperty("amount").GetDecimal());

        var gone = new HttpRequestMessage(HttpMethod.Delete, Url(ledger, $"budget/targets/{category.Id}?month=2026-05"));
        gone.Headers.TryAddWithoutValidation("If-Match", "\"3\"");
        var staleGone = await client.SendAsync(gone);
        root = await ConflictAsync(staleGone, "budget-targets-version-conflict", category.Id);
        Assert.Equal(0L, root.GetProperty("currentVersion").GetInt64());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("current").ValueKind);
    }

    /// <summary>A budget fill's refusals carry the keys the web reads (<c>staleKeys</c>, <c>staleCount</c>,
    /// and for a map that misses a cell <c>missingKeys</c>), keyed <c>categoryId:yyyy-MM</c>.</summary>
    [Fact]
    public async Task A_budget_fill_names_its_cells_by_category_and_month_in_both_refusals()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var category = await ledger.AddCategoryAsync("Category A");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var made = await client.PutAsJsonAsync(Url(ledger, "budget/targets"), new SetBudgetTargetRequest(category.Id, "2026-04", 20m, 0));
        Assert.Equal(HttpStatusCode.NoContent, made.StatusCode);
        var key = $"{category.Id}:2026-04";
        var entries = new[] { new { categoryId = category.Id, amount = 25m } };

        var stale = await client.PostAsJsonAsync(Url(ledger, "budget/targets/fill"),
            new { month = "2026-04", entries, versions = new Dictionary<string, long> { [key] = 0 } });
        var text = await stale.Content.ReadAsStringAsync();
        Assert.True(stale.StatusCode == HttpStatusCode.Conflict, text);
        var root = JsonDocument.Parse(text).RootElement;
        Assert.Equal("bulk-version-conflict", root.GetProperty("code").GetString());
        Assert.Equal(1, root.GetProperty("staleCount").GetInt32());
        Assert.Equal(key, Assert.Single(root.GetProperty("staleKeys").EnumerateArray()).GetString());

        var missing = await client.PostAsJsonAsync(Url(ledger, "budget/targets/fill"),
            new { month = "2026-04", entries, versions = new Dictionary<string, long>() });
        text = await missing.Content.ReadAsStringAsync();
        Assert.True(missing.StatusCode == HttpStatusCode.UnprocessableEntity, text);
        root = JsonDocument.Parse(text).RootElement;
        Assert.Equal("bulk-version-required", root.GetProperty("code").GetString());
        Assert.Equal(key, Assert.Single(root.GetProperty("missingKeys").EnumerateArray()).GetString());
    }
}
