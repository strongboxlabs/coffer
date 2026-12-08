using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;

using Coffer.Api.Auth.Webauthn;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// A category merge rewrites the saved reports that filter on the merged-away category,
/// every member's, to the target (ADR-0104 D3, migration 306's
/// <c>saved_reports_repoint_category</c>), as a tag merge does for tags.
/// </summary>
/// <remarks>
/// A merge deactivates its source and keeps the row, so a saved filter on it would match
/// nothing from then on and the report would quietly show an empty table. A category
/// filter takes the subtree, and the source's children move under the target, so the
/// target's filter covers everything the source's did.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class CategoryMergeSavedReportsTests : DatabaseTest
{
    public CategoryMergeSavedReportsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Stamp = new(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc);

    /// <summary>A ledger with its members, categories and reports, and B: another ledger.</summary>
    private sealed record World(
        SyntheticLedger A, SyntheticLedger B, Guid Editor, Guid Viewer, Guid Member,
        Guid Source, Guid Target, Guid Other, Guid CategoryOfB,
        IReadOnlyDictionary<Guid, IReadOnlyList<Guid>> AfterMerge, IReadOnlyList<Guid> Untouched,
        int VisibleToEditor);

    private async Task<World> WorldAsync()
    {
        var a = await SyntheticLedger.CreateAsync(Db);
        var b = await SyntheticLedger.CreateAsync(Db);
        var editor = await a.AddMemberAsync("editor");
        var viewer = await a.AddMemberAsync("viewer");
        var member = await a.AddMemberAsync("viewer");
        var source = (await a.AddCategoryAsync("Category S", "expense")).Id;
        var target = (await a.AddCategoryAsync("Category T", "expense")).Id;
        var other = (await a.AddCategoryAsync("Category O", "expense")).Id;
        var categoryOfB = (await b.AddCategoryAsync("Category S", "expense")).Id;

        var after = new Dictionary<Guid, IReadOnlyList<Guid>>
        {
            // Another member's private report: out of the editor's reach under RLS.
            [await ReportAsync(a, member, "private", Categories(source, other))] = [target, other],
            // Beside the target: listed once, where it first appeared.
            [await ReportAsync(a, member, "ledger", Categories(target, source))] = [target],
            // The same uuid in upper case.
            [await ReportAsync(a, a.UserId, "private", $"[\"{source.ToString().ToUpperInvariant()}\"]")] = [target],
            [await ReportAsync(a, editor, "private", Categories(source))] = [target],
        };
        var untouched = new List<Guid>
        {
            await ReportAsync(a, member, "ledger", Categories(other)),
            await ReportAsync(a, a.UserId, "private", Categories(target)),
            await ReportAsync(a, member, "private", null),
            // The source's id in another ledger: never reached by a merge in A.
            await ReportAsync(b, b.UserId, "private", Categories(source)),
            await ReportAsync(b, b.UserId, "ledger", Categories(categoryOfB)),
        };
        // The editor's own, and the member's shared one.
        return new World(a, b, editor, viewer, member, source, target, other, categoryOfB, after, untouched, VisibleToEditor: 2);
    }

    private static string Categories(params Guid[] ids) => $"[{string.Join(", ", ids.Select(id => $"\"{id}\""))}]";

    private async Task<Guid> ReportAsync(SyntheticLedger ledger, Guid owner, string visibility, string? categoryIds)
    {
        var id = Guid.NewGuid();
        var spec = categoryIds is null
            ? """{"measure": "Spending", "groupBy": "Payee"}"""
            : $$"""{"measure": "Spending", "groupBy": "Payee", "categoryIds": {{categoryIds}}}""";
        await using var connection = Db.OpenServiceConnection();
        await using var command = new NpgsqlCommand("""
            INSERT INTO saved_reports (id, ledger_id, owner_user_id, name, spec, visibility, created_at, updated_at)
            VALUES (@id, @ledger, @owner, @name, @spec::jsonb, @visibility, @stamp, @stamp)
            """, connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("ledger", ledger.LedgerId);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("name", $"Report {id:N}");
        command.Parameters.AddWithValue("spec", spec);
        command.Parameters.AddWithValue("visibility", visibility);
        command.Parameters.AddWithValue("stamp", Stamp);
        await command.ExecuteNonQueryAsync();
        return id;
    }

    /// <summary>Every saved report of both ledgers as stored, by id.</summary>
    private async Task<Dictionary<Guid, SavedReportRow>> ReportsAsync(World w)
    {
        await using var db = Db.NewServiceDbContext();
        return await db.SavedReports.AsNoTracking()
            .Where(r => r.LedgerId == w.A.LedgerId || r.LedgerId == w.B.LedgerId)
            .ToDictionaryAsync(r => r.Id);
    }

    private static IReadOnlyList<string> CategoryIdsOf(SavedReportRow row)
    {
        using var spec = JsonDocument.Parse(row.Spec);
        return [.. spec.RootElement.GetProperty("categoryIds").EnumerateArray().Select(e => e.GetString()!)];
    }

    /// <summary>The spec without its category filter, for "nothing else changed".</summary>
    private static string Rest(SavedReportRow row)
    {
        using var spec = JsonDocument.Parse(row.Spec);
        return string.Join(",", spec.RootElement.EnumerateObject()
            .Where(p => p.Name != "categoryIds").Select(p => $"{p.Name}={p.Value.GetRawText()}"));
    }

    private void AssertRepointedOnly(World w, Dictionary<Guid, SavedReportRow> before, Dictionary<Guid, SavedReportRow> after)
    {
        foreach (var (id, expected) in w.AfterMerge)
        {
            Assert.Equal(expected.Select(g => g.ToString()), CategoryIdsOf(after[id]));
            Assert.Equal(Rest(before[id]), Rest(after[id]));
            Assert.Equal((before[id].Name, before[id].OwnerUserId, before[id].Visibility, before[id].UpdatedAt),
                (after[id].Name, after[id].OwnerUserId, after[id].Visibility, after[id].UpdatedAt));
        }
        foreach (var id in w.Untouched)
            Assert.Equal((before[id].Spec, before[id].UpdatedAt), (after[id].Spec, after[id].UpdatedAt));
        Assert.Equal(before.Keys.Order(), after.Keys.Order());
    }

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

    [Fact]
    public async Task An_editors_merge_repoints_every_members_category_filters_and_nothing_else()
    {
        var w = await WorldAsync();
        var before = await ReportsAsync(w);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var editor = await ClientForAsync(factory, w.Editor);
        // A dry run's echo counts none: it repoints nothing.
        var preview = await editor.PostAsJsonAsync(
            $"/api/ledgers/{w.A.LedgerId}/categories/{w.Source}/merge", new MergeCategoryRequest(w.Target, DryRun: true));
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        Assert.Equal(0, (await preview.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("savedReportsRepointed").GetInt32());

        var response = await editor.PostAsJsonAsync(
            $"/api/ledgers/{w.A.LedgerId}/categories/{w.Source}/merge", new MergeCategoryRequest(w.Target));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        AssertRepointedOnly(w, before, await ReportsAsync(w));
        // The echo counts the reports the editor can see, as the tag merge's does.
        Assert.Equal(w.VisibleToEditor,
            (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("savedReportsRepointed").GetInt32());

        // The member reads their repointed private report as a filter on the target.
        using var member = await ClientForAsync(factory, w.Member);
        var membersPrivate = w.AfterMerge.Single(p => p.Value.Count == 2).Key;
        var report = await member.GetFromJsonAsync<JsonElement>(
            $"/api/ledgers/{w.A.LedgerId}/reports/saved/{membersPrivate}");
        Assert.Equal([w.Target.ToString(), w.Other.ToString()],
            report.GetProperty("spec").GetProperty("categoryIds").EnumerateArray().Select(e => e.GetString()!));
    }

    [Fact]
    public async Task The_merge_counts_only_the_reports_the_merger_can_see_and_a_dry_run_changes_none()
    {
        var w = await WorldAsync();
        var before = await ReportsAsync(w);

        await using (var db = Db.NewRequestDbContextAsUser(w.Editor))
        {
            var preview = await new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System)
                .MergeCategoryAsync(w.A.LedgerId, w.Source, w.Target, dryRun: true);
            Assert.Equal(AccountsRepository.MergeCategoryResult.Ok, preview.Result);
            Assert.Equal(0, preview.SavedReportsRepointed);
        }
        Assert.Equal(before.ToDictionary(p => p.Key, p => p.Value.Spec), (await ReportsAsync(w)).ToDictionary(p => p.Key, p => p.Value.Spec));

        await using (var db = Db.NewRequestDbContextAsUser(w.Editor))
        {
            var merged = await new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System)
                .MergeCategoryAsync(w.A.LedgerId, w.Source, w.Target, dryRun: false);
            Assert.Equal(AccountsRepository.MergeCategoryResult.Ok, merged.Result);
            // Its own and the shared one; the other members' private ones are repointed but
            // not counted, so the echo never says they exist.
            Assert.Equal(w.VisibleToEditor, merged.SavedReportsRepointed);
        }
        AssertRepointedOnly(w, before, await ReportsAsync(w));
    }

    [Fact]
    public async Task A_merge_that_fails_after_the_repoint_leaves_every_report_as_it_was()
    {
        var w = await WorldAsync();
        var before = await ReportsAsync(w);

        await using (var db = Db.NewRequestDbContextAsUser(w.Editor, new FailDeactivate()))
        {
            await Assert.ThrowsAnyAsync<Exception>(() =>
                new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System)
                    .MergeCategoryAsync(w.A.LedgerId, w.Source, w.Target, dryRun: false));
        }

        var after = await ReportsAsync(w);
        Assert.Equal(before.ToDictionary(p => p.Key, p => p.Value.Spec), after.ToDictionary(p => p.Key, p => p.Value.Spec));
    }

    [Fact]
    public async Task The_repoint_refuses_a_viewer_and_ids_that_are_not_two_categories_of_the_ledger()
    {
        var w = await WorldAsync();
        var bank = await w.A.AddBankAccountAsync("Account A");
        var before = await ReportsAsync(w);

        await AssertRefusedAsync(w.Viewer, w.A.LedgerId, w.Source, w.Target, PostgresErrorCodes.InsufficientPrivilege);
        await AssertRefusedAsync(w.B.UserId, w.A.LedgerId, w.Source, w.Target, PostgresErrorCodes.InsufficientPrivilege);
        await AssertRefusedAsync(w.Editor, w.A.LedgerId, w.Source, w.Source, PostgresErrorCodes.InvalidParameterValue);
        await AssertRefusedAsync(w.Editor, w.A.LedgerId, w.Source, w.CategoryOfB, PostgresErrorCodes.InvalidParameterValue);
        await AssertRefusedAsync(w.Editor, w.A.LedgerId, w.Source, bank.Id, PostgresErrorCodes.InvalidParameterValue);

        var after = await ReportsAsync(w);
        Assert.Equal(before.ToDictionary(p => p.Key, p => p.Value.Spec), after.ToDictionary(p => p.Key, p => p.Value.Spec));
    }

    private async Task AssertRefusedAsync(Guid userId, Guid ledgerId, Guid from, Guid to, string sqlState)
    {
        await using var db = Db.NewAppDbContextAsUser(userId);
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.SavedReportsRepointCategory(ledgerId, from, to).SingleAsync());
        var pg = ex as PostgresException ?? ex.InnerException as PostgresException;
        Assert.True(pg is not null, $"expected a PostgresException, got {ex}");
        Assert.Equal(sqlState, pg!.SqlState);
    }

    /// <summary>Fails the merge's last write, the source's deactivation, after the repoint ran.</summary>
    private sealed class FailDeactivate : DbCommandInterceptor
    {
        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("is_active", StringComparison.Ordinal)
                && command.CommandText.Contains("UPDATE", StringComparison.Ordinal))
                throw new InvalidOperationException("the source's deactivation failed");
            return base.NonQueryExecutingAsync(command, eventData, result, cancellationToken);
        }
    }
}
