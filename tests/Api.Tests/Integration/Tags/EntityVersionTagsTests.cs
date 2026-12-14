using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Tags;

/// <summary>
/// The edit version of a tag (ADR-0126, migration 317): a rename, recolor, merge or delete that
/// names a stale version is refused <c>409 tags-version-conflict</c> with nothing written, a
/// current one bumps the tag once (a merge bumps the survivor too), and a tool that names none
/// is unconditional and still bumps. A tag edit neither checks nor bumps a transaction header
/// (ADR-0125 D6), and an assignment that names an existing tag does not edit it.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class EntityVersionTagsTests : DatabaseTest
{
    public EntityVersionTagsTests(PostgresFixture fixture, ITestOutputHelper output)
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

    private static HttpRequestMessage Delete(string url, long? ifMatch)
    {
        var request = new HttpRequestMessage(HttpMethod.Delete, url);
        if (ifMatch is { } v) request.Headers.TryAddWithoutValidation("If-Match", $"\"{v}\"");
        return request;
    }

    private async Task<long> VersionAsync(Guid tagId)
    {
        await using var db = Db.NewDbContext();
        return await db.Tags.AsNoTracking().Where(t => t.Id == tagId).Select(t => t.Version).SingleAsync();
    }

    private async Task<string> StateAsync(SyntheticLedger ledger)
    {
        await using var db = Db.NewDbContext();
        var tags = await db.Tags.AsNoTracking().Where(t => t.LedgerId == ledger.LedgerId).OrderBy(t => t.Id).ToListAsync();
        var links = await db.TxnHeaderTags.AsNoTracking().Where(l => l.LedgerId == ledger.LedgerId)
            .OrderBy(l => l.HeaderId).ThenBy(l => l.TagId).ToListAsync();
        return string.Join(";", tags.Select(t => $"{t.Id}|{t.Name}|{t.Color}|{t.Version}"))
               + "#" + string.Join(";", links.Select(l => $"{l.HeaderId}|{l.TagId}"));
    }

    private static async Task AssertConflictAsync(HttpResponseMessage response, Guid id, long currentVersion)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)response.StatusCode}: {text}");
        using var doc = JsonDocument.Parse(text);
        var root = doc.RootElement;
        Assert.Equal("tags-version-conflict", root.GetProperty("code").GetString());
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

    /// <summary>A transaction carrying <paramref name="tagName"/>, as the register writes it.</summary>
    private async Task<Guid> TaggedAsync(SyntheticLedger ledger, string tagName, decimal amount, int day)
    {
        var bank = await ledger.AddBankAccountAsync($"checking-{day}");
        var category = await ledger.AddCategoryAsync($"category-{day}");
        var (leg, _) = await ledger.AddTransactionPairAsync(
            bank.Id, category.Id, amount, new DateTime(2026, 3, day, 12, 0, 0, DateTimeKind.Utc), "merchant");
        await ledger.AddTagAsync(leg, tagName);
        return await ledger.ResolveHeaderIdAsync(leg);
    }

    [Fact]
    public async Task The_list_carries_the_version_and_a_created_tag_starts_at_one()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var created = await client.PostAsJsonAsync(Url(ledger, "tags"), new { name = "trip" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var tag = await created.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1L, tag.GetProperty("version").GetInt64());

        var rename = await client.PatchAsJsonAsync(Url(ledger, $"tags/{tag.GetProperty("id").GetGuid()}"),
            new { version = 1, color = "#112233" });
        Assert.True(rename.IsSuccessStatusCode, await rename.Content.ReadAsStringAsync());
        var list = await client.GetFromJsonAsync<JsonElement>(Url(ledger, "tags"));
        Assert.Equal(2L, list.EnumerateArray().Single().GetProperty("version").GetInt64());
    }

    [Fact]
    public async Task A_rename_with_a_stale_version_is_refused_and_a_current_one_bumps_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var tag = await ledger.AddBareTagAsync("trip", "#445566");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = Url(ledger, $"tags/{tag}");

        // Another editor recolored first: version 2.
        var first = await client.PatchAsJsonAsync(url, new { version = 1, color = "#778899" });
        Assert.True(first.IsSuccessStatusCode, await first.Content.ReadAsStringAsync());
        var before = await StateAsync(ledger);

        var stale = await client.PatchAsJsonAsync(url, new { version = 1, name = "holiday" });
        await AssertConflictAsync(stale, tag, 2);
        Assert.Equal(before, await StateAsync(ledger));

        var current = await client.PatchAsJsonAsync(url, new { version = 2, name = "holiday" });
        Assert.Equal(HttpStatusCode.NoContent, current.StatusCode);
        Assert.Equal(3L, await VersionAsync(tag));
    }

    [Fact]
    public async Task A_rename_that_collides_keeps_its_name_exists_answer_and_does_not_bump()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var tag = await ledger.AddBareTagAsync("trip");
        await ledger.AddBareTagAsync("holiday");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var response = await client.PatchAsJsonAsync(Url(ledger, $"tags/{tag}"), new { version = 1, name = "holiday" });

        Assert.Equal("tag-name-exists", await CodeAsync(response));
        Assert.Equal(1L, await VersionAsync(tag));
    }

    [Fact]
    public async Task A_merge_with_a_stale_version_is_refused_and_a_current_one_deletes_the_source_and_bumps_the_survivor()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddBareTagAsync("source");
        var survivor = await ledger.AddBareTagAsync("survivor");
        // Production shape: many transactions on the source, some already on the survivor too.
        var headers = new List<Guid>();
        for (var day = 1; day <= 20; day++) headers.Add(await TaggedAsync(ledger, "source", -10m - day, day));
        await ledger.AddTagAsync(headers[0], "survivor");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var url = Url(ledger, $"tags/{source}/merge");
        var rename = await client.PatchAsJsonAsync(Url(ledger, $"tags/{source}"), new { version = 1, color = "#010203" });
        Assert.True(rename.IsSuccessStatusCode, await rename.Content.ReadAsStringAsync());
        var before = await StateAsync(ledger);

        var stale = await client.PostAsJsonAsync(url, new { intoTagId = survivor, version = 1 });
        await AssertConflictAsync(stale, source, 2);
        Assert.Equal(before, await StateAsync(ledger));

        var current = await client.PostAsJsonAsync(url, new { intoTagId = survivor, version = 2 });
        Assert.True(current.IsSuccessStatusCode, await current.Content.ReadAsStringAsync());
        await using var db = Db.NewDbContext();
        Assert.False(await db.Tags.AnyAsync(t => t.Id == source));
        Assert.Equal(2L, await VersionAsync(survivor));
        var onSurvivor = await db.TxnHeaderTags.AsNoTracking().CountAsync(l => l.TagId == survivor);
        Assert.Equal(headers.Count, onSurvivor);
    }

    [Fact]
    public async Task A_delete_checks_the_version_in_if_match_and_an_already_gone_tag_keeps_its_not_found_answer()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var tag = await ledger.AddBareTagAsync("trip");
        var header = await TaggedAsync(ledger, "labelled", -5m, 3);
        var labelled = await VersionedTagIdAsync(ledger, "labelled");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var before = await StateAsync(ledger);

        var stale = await client.SendAsync(Delete(Url(ledger, $"tags/{labelled}"), 9));
        await AssertConflictAsync(stale, labelled, 1);
        Assert.Equal(before, await StateAsync(ledger));

        var current = await client.SendAsync(Delete(Url(ledger, $"tags/{labelled}"), 1));
        Assert.Equal(HttpStatusCode.NoContent, current.StatusCode);
        await using (var db = Db.NewDbContext())
        {
            Assert.False(await db.Tags.AnyAsync(t => t.Id == labelled));
            Assert.False(await db.TxnHeaderTags.AnyAsync(l => l.HeaderId == header));
        }

        var gone = await client.SendAsync(Delete(Url(ledger, $"tags/{labelled}"), 1));
        Assert.Equal("tag-not-found", await CodeAsync(gone));
        Assert.Equal(1L, await VersionAsync(tag));
    }

    private async Task<Guid> VersionedTagIdAsync(SyntheticLedger ledger, string name)
    {
        await using var db = Db.NewDbContext();
        return await db.Tags.AsNoTracking().Where(t => t.LedgerId == ledger.LedgerId && t.Name == name)
            .Select(t => t.Id).SingleAsync();
    }

    [Fact]
    public async Task A_tag_edit_does_not_touch_a_transaction_header_and_an_assignment_does_not_edit_the_tag()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var header = await TaggedAsync(ledger, "trip", -12m, 4);
        var tag = await VersionedTagIdAsync(ledger, "trip");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        long HeaderVersion()
        {
            using var db = Db.NewDbContext();
            return db.TxnHeaders.AsNoTracking().Where(h => h.Id == header).Select(h => h.Version).Single();
        }
        var headerBefore = HeaderVersion();

        var rename = await client.PatchAsJsonAsync(Url(ledger, $"tags/{tag}"), new { version = 1, name = "voyage" });
        Assert.Equal(HttpStatusCode.NoContent, rename.StatusCode);
        Assert.Equal(headerBefore, HeaderVersion());

        // A second transaction that names the tag by its (new) name reuses the row: no edit.
        await TaggedAsync(ledger, "voyage", -3m, 5);
        Assert.Equal(2L, await VersionAsync(tag));
    }

    [Fact]
    public async Task The_cleanup_of_unused_tags_deletes_only_unused_ones_and_needs_no_version()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var unused = await ledger.AddBareTagAsync("unused");
        await TaggedAsync(ledger, "used", -4m, 6);
        var used = await VersionedTagIdAsync(ledger, "used");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var response = await client.DeleteAsync(Url(ledger, "tags/unused"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await using var db = Db.NewDbContext();
        Assert.False(await db.Tags.AnyAsync(t => t.Id == unused));
        Assert.Equal(1L, await VersionAsync(used));
    }

    [Fact]
    public async Task The_tag_tools_are_unconditional_without_versions_still_bump_and_are_checked_with_them()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var guard = McpTestGuard.Writable();
        var a = await ledger.AddBareTagAsync("a");
        var b = await ledger.AddBareTagAsync("b");
        var c = await ledger.AddBareTagAsync("c");
        // A merge repoints saved reports through a function that checks the caller's grant.
        await using var db = Db.NewRequestDbContextAsUser(ledger.UserId);
        var repo = new TagsRepository(db);

        Assert.True((await McpWriteTools.RenameTag(guard, repo, ledger.LedgerId, a, newName: "a2")).Ok);
        Assert.Equal(2L, await VersionAsync(a));
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.RenameTag(guard, repo, ledger.LedgerId, a, newName: "a3", versions: [1]));
        Assert.Equal(2L, await VersionAsync(a));
        Assert.True((await McpWriteTools.RenameTag(guard, repo, ledger.LedgerId, a, newName: "a3", versions: [2])).Ok);
        Assert.Equal(3L, await VersionAsync(a));

        // A merge with a stale source version is refused and leaves both tags as they were.
        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.MergeTags(guard, repo, ledger.LedgerId, b, c, versions: [7]));
        Assert.Equal(1L, await VersionAsync(c));
        Assert.True((await McpWriteTools.MergeTags(guard, repo, ledger.LedgerId, b, c)).Ok);
        Assert.Equal(2L, await VersionAsync(c));

        await Assert.ThrowsAsync<EntityVersionConflictException>(() =>
            McpWriteTools.DeleteTag(guard, repo, ledger.LedgerId, c, versions: [1]));
        await using (var check = Db.NewDbContext())
            Assert.True(await check.Tags.AnyAsync(t => t.Id == c));
        Assert.True((await McpWriteTools.DeleteTag(guard, repo, ledger.LedgerId, c, versions: [2])).Ok);
    }
}
