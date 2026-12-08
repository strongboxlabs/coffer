using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

using Coffer.Api.Auth.Webauthn;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// A saved report's details (ADR-0104 D3, migration 306): its description, its owner's
/// name, the 422 a name its owner already uses gets, on save and on rename, and the spec a
/// save or an edit may store.
/// </summary>
/// <remarks>
/// Over HTTP, each actor with their own session cookie: the owner's name of another
/// member's shared report is a users row RLS keeps from the reader, so only the app's own
/// wiring shows whether the name reaches them.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class SavedReportDetailsTests : DatabaseTest
{
    public SavedReportDetailsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly object Spec = new { measure = "Spending", groupBy = "Category", dateMode = "Sliding", windowCount = 12 };

    private static string Url(Guid ledgerId) => $"/api/ledgers/{ledgerId}/reports/saved";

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

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response)
    {
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return body.RootElement.Clone();
    }

    /// <summary>A PATCH with a hand-written body, so a test can send an explicit null or a number.</summary>
    private static Task<HttpResponseMessage> PatchRawAsync(HttpClient client, string url, string json) =>
        client.PatchAsync(url, new StringContent(json, Encoding.UTF8, "application/json"));

    private static async Task<Guid> CreateAsync(HttpClient client, Guid ledgerId, string name, object? extra = null)
    {
        var response = await client.PostAsJsonAsync(Url(ledgerId), extra ?? new { name, spec = Spec });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await JsonAsync(response)).GetProperty("id").GetGuid();
    }

    private async Task<string?> StoredDescriptionAsync(Guid reportId)
    {
        await using var db = Db.NewServiceDbContext();
        return await db.SavedReports.AsNoTracking().Where(r => r.Id == reportId).Select(r => r.Description).SingleAsync();
    }

    [Fact]
    public async Task A_description_is_saved_returned_and_listed_trimmed_and_a_blank_one_is_none()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);

        var created = await owner.PostAsJsonAsync(Url(ledger.LedgerId),
            new { name = "Groceries", spec = Spec, description = "  What the household eats  " });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var body = await JsonAsync(created);
        Assert.Equal("What the household eats", body.GetProperty("description").GetString());
        var id = body.GetProperty("id").GetGuid();

        var listed = Assert.Single((await owner.GetFromJsonAsync<JsonElement>(Url(ledger.LedgerId))).EnumerateArray());
        Assert.Equal("What the household eats", listed.GetProperty("description").GetString());
        var got = await owner.GetFromJsonAsync<JsonElement>($"{Url(ledger.LedgerId)}/{id}");
        Assert.Equal("What the household eats", got.GetProperty("description").GetString());

        // No description and a blank one both store none, as null: one way to say it.
        var none = await CreateAsync(owner, ledger.LedgerId, "None");
        var blank = await CreateAsync(owner, ledger.LedgerId, "Blank", new { name = "Blank", spec = Spec, description = "   " });
        Assert.Null(await StoredDescriptionAsync(none));
        Assert.Null(await StoredDescriptionAsync(blank));
        var noneBody = await owner.GetFromJsonAsync<JsonElement>($"{Url(ledger.LedgerId)}/{none}");
        Assert.Equal(JsonValueKind.Null, noneBody.GetProperty("description").ValueKind);
    }

    [Fact]
    public async Task A_description_of_500_characters_is_kept_and_one_of_501_is_refused_on_both_paths()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);

        var longest = new string('d', SavedReportRow.MaxDescriptionLength);
        var id = await CreateAsync(owner, ledger.LedgerId, "Longest", new { name = "Longest", spec = Spec, description = longest });
        Assert.Equal(longest, await StoredDescriptionAsync(id));

        var tooLong = longest + "d";
        var refusedCreate = await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "Too long", spec = Spec, description = tooLong });
        Assert.Equal(HttpStatusCode.BadRequest, refusedCreate.StatusCode);
        Assert.Equal("description must be at most 500 characters.", (await JsonAsync(refusedCreate)).GetProperty("error").GetString());

        var refusedPatch = await owner.PatchAsJsonAsync($"{Url(ledger.LedgerId)}/{id}", new { description = tooLong });
        Assert.Equal(HttpStatusCode.BadRequest, refusedPatch.StatusCode);
        Assert.Equal(longest, await StoredDescriptionAsync(id));

        // Trimmed first: what is stored is what is counted.
        var padded = await owner.PatchAsJsonAsync($"{Url(ledger.LedgerId)}/{id}", new { description = $"  {longest}  " });
        Assert.Equal(HttpStatusCode.OK, padded.StatusCode);
    }

    [Fact]
    public async Task A_patch_leaves_an_omitted_description_alone_clears_it_on_null_or_blank_and_refuses_a_number()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        var id = await CreateAsync(owner, ledger.LedgerId, "Dining",
            new { name = "Dining", spec = Spec, description = "Eating out" });
        var url = $"{Url(ledger.LedgerId)}/{id}";

        // A rename that says nothing of the description keeps it.
        var renamed = await owner.PatchAsJsonAsync(url, new { name = "Dining out" });
        Assert.Equal("Eating out", (await JsonAsync(renamed)).GetProperty("description").GetString());
        Assert.Equal("Eating out", await StoredDescriptionAsync(id));

        var changed = await owner.PatchAsJsonAsync(url, new { description = "Cafes and takeaway" });
        Assert.Equal("Cafes and takeaway", (await JsonAsync(changed)).GetProperty("description").GetString());

        Assert.Equal(HttpStatusCode.OK, (await PatchRawAsync(owner, url, """{"description": null}""")).StatusCode);
        Assert.Null(await StoredDescriptionAsync(id));

        await owner.PatchAsJsonAsync(url, new { description = "Back again" });
        var cleared = await owner.PatchAsJsonAsync(url, new { description = "" });
        Assert.Equal(JsonValueKind.Null, (await JsonAsync(cleared)).GetProperty("description").ValueKind);
        Assert.Null(await StoredDescriptionAsync(id));

        await owner.PatchAsJsonAsync(url, new { description = "Kept" });
        var number = await PatchRawAsync(owner, url, """{"description": 5}""");
        Assert.Equal(HttpStatusCode.BadRequest, number.StatusCode);
        Assert.Equal("description must be text or null.", (await JsonAsync(number)).GetProperty("error").GetString());
        Assert.Equal("Kept", await StoredDescriptionAsync(id));
    }

    [Fact]
    public async Task Every_answer_names_the_owner_and_another_members_shared_report_names_its_owner_to_them()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var member = await ledger.AddMemberAsync("viewer");
        string ownerName, memberName;
        await using (var db = Db.NewServiceDbContext())
        {
            ownerName = await db.Users.Where(u => u.Id == ledger.UserId).Select(u => u.DisplayName).SingleAsync();
            memberName = await db.Users.Where(u => u.Id == member).Select(u => u.DisplayName).SingleAsync();
        }
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        using var reader = await ClientForAsync(factory, member);

        var created = await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "Household", spec = Spec, visibility = "ledger" });
        Assert.Equal(ownerName, (await JsonAsync(created)).GetProperty("ownerName").GetString());
        var id = (await JsonAsync(created)).GetProperty("id").GetGuid();
        var patched = await owner.PatchAsJsonAsync($"{Url(ledger.LedgerId)}/{id}", new { description = "Shared costs" });
        Assert.Equal(ownerName, (await JsonAsync(patched)).GetProperty("ownerName").GetString());

        // The member reads the owner's shared report, and their own, each named.
        await CreateAsync(reader, ledger.LedgerId, "Mine");
        var listed = (await reader.GetFromJsonAsync<JsonElement>(Url(ledger.LedgerId))).EnumerateArray()
            .ToDictionary(r => r.GetProperty("name").GetString()!, r => r.GetProperty("ownerName").GetString());
        Assert.Equal(new Dictionary<string, string?> { ["Household"] = ownerName, ["Mine"] = memberName }, listed);
        var got = await reader.GetFromJsonAsync<JsonElement>($"{Url(ledger.LedgerId)}/{id}");
        Assert.Equal(ownerName, got.GetProperty("ownerName").GetString());
        Assert.Equal("Shared costs", got.GetProperty("description").GetString());
    }

    [Fact]
    public async Task Saving_a_name_the_owner_already_uses_is_a_422_that_says_so_and_another_owner_may_use_it()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var member = await ledger.AddMemberAsync("editor");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        using var other = await ClientForAsync(factory, member);
        await CreateAsync(owner, ledger.LedgerId, "Monthly spending");

        var again = await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "  Monthly spending ", spec = Spec });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, again.StatusCode);
        var body = await JsonAsync(again);
        Assert.Equal("saved-report-name-taken", body.GetProperty("code").GetString());
        Assert.Equal("You already have a report named Monthly spending.", body.GetProperty("detail").GetString());
        Assert.Single((await owner.GetFromJsonAsync<JsonElement>(Url(ledger.LedgerId))).EnumerateArray());

        // Names are per owner: refusing this one would tell the member the owner has it.
        Assert.Equal(HttpStatusCode.Created,
            (await other.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "Monthly spending", spec = Spec })).StatusCode);
    }

    [Fact]
    public async Task Renaming_to_a_name_the_owner_already_uses_is_a_422_and_changes_nothing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        await CreateAsync(owner, ledger.LedgerId, "Monthly spending");
        var id = await CreateAsync(owner, ledger.LedgerId, "Groceries");
        var url = $"{Url(ledger.LedgerId)}/{id}";

        var renamed = await owner.PatchAsJsonAsync(url, new { name = "Monthly spending", description = "Would be lost" });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, renamed.StatusCode);
        var body = await JsonAsync(renamed);
        Assert.Equal("saved-report-name-taken", body.GetProperty("code").GetString());
        Assert.Equal("You already have a report named Monthly spending.", body.GetProperty("detail").GetString());
        // The whole patch was refused, the description with the name.
        var stored = await owner.GetFromJsonAsync<JsonElement>(url);
        Assert.Equal("Groceries", stored.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, stored.GetProperty("description").ValueKind);

        // Its own name is no clash, and a free one saves.
        Assert.Equal(HttpStatusCode.OK, (await owner.PatchAsJsonAsync(url, new { name = "Groceries" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.PatchAsJsonAsync(url, new { name = "Groceries, monthly" })).StatusCode);
    }

    /// <summary>
    /// A name in use is the caller's mistake, answered with a 422, not a fault: like a tag's
    /// name, it is looked for before the save, so the refused save never reaches the
    /// database and the server log carries no error for it.
    /// </summary>
    [Fact]
    public async Task A_name_in_use_is_refused_without_an_error_in_the_log()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var logs = new CapturedLogs();
        await using var factory = new ApiFactory(Db).WithoutDevAuth()
            .WithServices(s => s.AddSingleton<ILoggerProvider>(logs));
        using var owner = await ClientForAsync(factory, ledger.UserId);
        await CreateAsync(owner, ledger.LedgerId, "Report A");
        var id = await CreateAsync(owner, ledger.LedgerId, "Report B");

        var saved = await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "Report A", spec = Spec });
        var renamed = await owner.PatchAsJsonAsync($"{Url(ledger.LedgerId)}/{id}", new { name = "Report A" });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, saved.StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, renamed.StatusCode);
        Assert.Equal("saved-report-name-taken", (await JsonAsync(renamed)).GetProperty("code").GetString());
        Assert.DoesNotContain(logs.Lines, l => l.Level >= LogLevel.Error);
    }

    /// <summary>
    /// The unique key stays the backstop: a name another save takes between the check and
    /// this save is the same refusal, and nothing of the edit is kept.
    /// </summary>
    [Fact]
    public async Task A_name_taken_between_the_check_and_the_save_is_the_same_refusal()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        Guid id;
        await using (var setup = Db.NewAppDbContextAsUser(ledger.UserId))
        {
            id = (await new SavedReportsRepository(setup, TimeProvider.System).CreateAsync(
                ledger.LedgerId, ledger.UserId, "Report A", """{"measure":"Spending"}""", "private")).Id;
        }

        await using (var db = Db.NewRequestDbContextAsUser(ledger.UserId, new BeforeSave(async () =>
                     {
                         await using var other = Db.NewServiceDbContext();
                         other.SavedReports.Add(new SavedReportRow
                         {
                             Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, OwnerUserId = ledger.UserId,
                             Name = "Report B", Spec = """{"measure":"Spending"}""", Visibility = "private",
                             CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow,
                         });
                         await other.SaveChangesAsync();
                     })))
        {
            var refused = await Assert.ThrowsAsync<SavedReportNameTakenException>(() =>
                new SavedReportsRepository(db, TimeProvider.System).UpdateAsync(
                    ledger.LedgerId, id, ledger.UserId, "Report B", null, null, "Would be lost"));
            Assert.Equal("Report B", refused.Name);
        }

        await using var read = Db.NewServiceDbContext();
        var stored = await read.SavedReports.AsNoTracking().SingleAsync(r => r.Id == id);
        Assert.Equal(("Report A", (string?)null), (stored.Name, stored.Description));
    }

    /// <summary>Runs <paramref name="act"/> once, as the first save of its context begins.</summary>
    private sealed class BeforeSave(Func<Task> act) : SaveChangesInterceptor
    {
        private bool _done;

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (!_done)
            {
                _done = true;
                await act();
            }
            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    private async Task<string> StoredSpecAsync(Guid reportId)
    {
        await using var db = Db.NewServiceDbContext();
        return await db.SavedReports.AsNoTracking().Where(r => r.Id == reportId).Select(r => r.Spec).SingleAsync();
    }

    private static async Task AssertRefusedAsync(HttpResponseMessage response, string error)
    {
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(error, (await JsonAsync(response)).GetProperty("error").GetString());
    }

    [Fact]
    public async Task A_spec_the_reader_cannot_read_is_refused_on_save_and_on_edit_and_nothing_is_stored()
    {
        // Every runner of a saved report reads its spec with the one reader; a spec it
        // refuses, or one longer than it reads, is never stored for them to meet.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        var tooMany = Enumerable.Range(0, 1001).Select(_ => Guid.NewGuid()).ToArray();

        await AssertRefusedAsync(
            await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "Too many", spec = new { accountIds = tooMany } }),
            "spec.accountIds must be at most 1000 GUIDs.");
        await AssertRefusedAsync(
            await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "Sideways", spec = new { measure = "Sideways" } }),
            "spec.measure must be Spending, Income or Net.");
        // Each kind by its own reader: the Transactions report's kinds, a Returns report's account.
        await AssertRefusedAsync(
            await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "Lines", spec = new { kind = "transactions", kinds = new[] { "Refund" } } }),
            "spec.kinds must be Expense, Income or Transfer.");
        await AssertRefusedAsync(
            await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name = "Growth", spec = new { kind = "returns", accountId = "first" } }),
            "spec.accountId must be a GUID.");
        Assert.Empty((await owner.GetFromJsonAsync<JsonElement>(Url(ledger.LedgerId))).EnumerateArray());

        var id = await CreateAsync(owner, ledger.LedgerId, "Monthly spending");
        var before = await StoredSpecAsync(id);
        await AssertRefusedAsync(
            await owner.PatchAsJsonAsync($"{Url(ledger.LedgerId)}/{id}", new { spec = new { text = new string('t', 501) } }),
            "spec.text must be at most 500 characters.");
        Assert.Equal(before, await StoredSpecAsync(id));
    }

    [Fact]
    public async Task What_the_app_saves_is_stored_a_fixed_range_with_complete_periods_left_over_among_it()
    {
        // The SPA writes each kind's whole spec, drawing choices included. A fixed range
        // picked after "Last month" carries the complete-periods flag it no longer means;
        // the reader reads past it, so the save is not refused for it.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);

        var aggregation = JsonSerializer.Deserialize<JsonElement>("""
            {"measure":"Spending","groupBy":"Category","bucket":"Month","dateMode":"Static",
             "from":"2026-01-01T00:00:00Z","windowCount":1,"windowUnit":"Month","windowAlign":true,
             "windowComplete":true,"rollup":false,"view":"table","chartStack":"stacked",
             "dateBasis":"Posted","sortBy":"Total","sortDir":"desc","compare":"PreviousPeriod"}
            """);
        var transactions = JsonSerializer.Deserialize<JsonElement>("""
            {"kind":"transactions","dateMode":"Sliding","windowCount":3,"windowUnit":"Month","windowAlign":true,
             "kinds":["Expense","Transfer"],"sortBy":"Amount","sortDir":"asc","text":"Payee A"}
            """);
        var returns = JsonSerializer.Deserialize<JsonElement>("""
            {"kind":"returns","bucket":"Quarter","includeAccounts":false,"returnsShow":"gain","view":"chart","benchmark":"VT"}
            """);

        foreach (var (name, spec) in new[] { ("Fixed", aggregation), ("Lines", transactions), ("Growth", returns) })
            Assert.Equal(HttpStatusCode.Created,
                (await owner.PostAsJsonAsync(Url(ledger.LedgerId), new { name, spec })).StatusCode);
    }

    [Fact]
    public async Task The_save_and_the_edit_bound_their_request_body()
    {
        // A spec is stored as sent and read on every listing of the reports a ledger shares,
        // so both writes declare the most a body may carry. Kestrel refuses a longer body
        // before it is read, as the routes' metadata asks; the test server has no body-size
        // feature to enforce it with, so the declaration is what is held here.
        await using var factory = new ApiFactory(Db);
        using var _ = factory.CreateClient();
        var writes = factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .OfType<RouteEndpoint>()
            .Where(e => (e.RoutePattern.RawText ?? "").StartsWith("/api/ledgers/{ledgerId:guid}/reports/saved", StringComparison.Ordinal))
            .Where(e => e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods is ["POST"] or ["PATCH"])
            .ToList();

        // Fail closed: a pattern that stopped matching would leave nothing to check.
        Assert.Equal(2, writes.Count);
        Assert.All(writes, e => Assert.Equal(
            (long?)(256 * 1024), e.Metadata.GetMetadata<IRequestSizeLimitMetadata>()?.MaxRequestBodySize));
    }
}
