using System.Data.Common;
using System.Text.Json;

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;

using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// A security merge rewrites the saved reports that filter on the merged-away security,
/// every member's, to the keeper (ADR-0118, migration 308's
/// <c>saved_reports_repoint_security</c>), as a category merge does for categories.
/// </summary>
/// <remarks>
/// A merge deactivates its source and keeps the row, so a saved Portfolio, Capital gains or
/// Investment income report filtering on it would match nothing from then on. The merge
/// moves the source's lines, lots and sales to the keeper, so the keeper's filter covers
/// everything the source's did. Only <c>securityIds</c> is rewritten: the same id anywhere
/// else in a spec is no security filter.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class SecurityMergeSavedReportsTests : DatabaseTest
{
    public SecurityMergeSavedReportsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Stamp = new(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc);

    /// <summary>A ledger with its members, securities and reports, and B: another ledger.</summary>
    private sealed record World(
        SyntheticLedger A, SyntheticLedger B, Guid Editor, Guid Viewer,
        Guid Source, Guid Target, Guid Other, Guid SecurityOfB,
        IReadOnlyDictionary<Guid, IReadOnlyList<Guid>> AfterMerge, IReadOnlyList<Guid> Untouched);

    private async Task<World> WorldAsync()
    {
        var a = await SyntheticLedger.CreateAsync(Db);
        var b = await SyntheticLedger.CreateAsync(Db);
        var editor = await a.AddMemberAsync("editor");
        var viewer = await a.AddMemberAsync("viewer");
        var member = await a.AddMemberAsync("viewer");
        var source = await a.AddSecurityAsync("Security S", "SECS");
        var target = await a.AddSecurityAsync("Security T", "SECT");
        var other = await a.AddSecurityAsync("Security O", "SECO");
        var securityOfB = await b.AddSecurityAsync("Security S", "SECS");

        var after = new Dictionary<Guid, IReadOnlyList<Guid>>
        {
            // Another member's private report: out of the editor's reach under RLS.
            [await ReportAsync(a, member, "private", "portfolio", Ids(source, other))] = [target, other],
            // Beside the keeper: listed once, where it first appeared.
            [await ReportAsync(a, member, "ledger", "gains", Ids(target, source))] = [target],
            // The same uuid in upper case.
            [await ReportAsync(a, a.UserId, "private", "investment-income", $"[\"{source.ToString().ToUpperInvariant()}\"]")] = [target],
            [await ReportAsync(a, editor, "private", "portfolio", Ids(source))] = [target],
            // Holdings performance filters on securities too: the repoint is no kind's alone.
            [await ReportAsync(a, member, "ledger", "holdings-performance", Ids(source, other))] = [target, other],
        };
        var untouched = new List<Guid>
        {
            await ReportAsync(a, member, "ledger", "gains", Ids(other)),
            await ReportAsync(a, a.UserId, "private", "portfolio", Ids(target)),
            await ReportAsync(a, member, "private", "portfolio", null),
            // The source's id under another key is no security filter.
            await ReportAsync(a, a.UserId, "private", null, null, $"\"categoryIds\": {Ids(source)}"),
            // The source's id in another ledger: never reached by a merge in A.
            await ReportAsync(b, b.UserId, "private", "portfolio", Ids(source)),
            await ReportAsync(b, b.UserId, "ledger", "portfolio", Ids(securityOfB)),
        };
        return new World(a, b, editor, viewer, source, target, other, securityOfB, after, untouched);
    }

    private static string Ids(params Guid[] ids) => $"[{string.Join(", ", ids.Select(id => $"\"{id}\""))}]";

    private async Task<Guid> ReportAsync(
        SyntheticLedger ledger, Guid owner, string visibility, string? kind, string? securityIds, string? extra = null)
    {
        var id = Guid.NewGuid();
        var keys = new List<string> { "\"measure\": \"Spending\"", "\"groupBy\": \"Category\"" };
        if (kind is not null) keys.Insert(0, $"\"kind\": \"{kind}\"");
        if (securityIds is not null) keys.Add($"\"securityIds\": {securityIds}");
        if (extra is not null) keys.Add(extra);
        await using var connection = Db.OpenServiceConnection();
        await using var command = new NpgsqlCommand("""
            INSERT INTO saved_reports (id, ledger_id, owner_user_id, name, spec, visibility, created_at, updated_at)
            VALUES (@id, @ledger, @owner, @name, @spec::jsonb, @visibility, @stamp, @stamp)
            """, connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("ledger", ledger.LedgerId);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("name", $"Report {id:N}");
        command.Parameters.AddWithValue("spec", "{" + string.Join(", ", keys) + "}");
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

    private static IReadOnlyList<string> SecurityIdsOf(SavedReportRow row)
    {
        using var spec = JsonDocument.Parse(row.Spec);
        return [.. spec.RootElement.GetProperty("securityIds").EnumerateArray().Select(e => e.GetString()!)];
    }

    /// <summary>The spec without its security filter, for "nothing else changed".</summary>
    private static string Rest(SavedReportRow row)
    {
        using var spec = JsonDocument.Parse(row.Spec);
        return string.Join(",", spec.RootElement.EnumerateObject()
            .Where(p => p.Name != "securityIds").Select(p => $"{p.Name}={p.Value.GetRawText()}"));
    }

    private static Dictionary<Guid, string> Specs(Dictionary<Guid, SavedReportRow> reports) =>
        reports.ToDictionary(p => p.Key, p => p.Value.Spec);

    private static void AssertRepointedOnly(World w, Dictionary<Guid, SavedReportRow> before, Dictionary<Guid, SavedReportRow> after)
    {
        foreach (var (id, expected) in w.AfterMerge)
        {
            Assert.Equal(expected.Select(g => g.ToString()), SecurityIdsOf(after[id]));
            Assert.Equal(Rest(before[id]), Rest(after[id]));
            Assert.Equal((before[id].Name, before[id].OwnerUserId, before[id].Visibility, before[id].UpdatedAt),
                (after[id].Name, after[id].OwnerUserId, after[id].Visibility, after[id].UpdatedAt));
        }
        foreach (var id in w.Untouched)
            Assert.Equal((before[id].Spec, before[id].UpdatedAt), (after[id].Spec, after[id].UpdatedAt));
        Assert.Equal(before.Keys.Order(), after.Keys.Order());
    }

    [Fact]
    public async Task An_editors_merge_repoints_every_members_security_filters_and_nothing_else_and_a_dry_run_none()
    {
        var w = await WorldAsync();
        var before = await ReportsAsync(w);

        await using (var db = Db.NewRequestDbContextAsUser(w.Editor))
        {
            var preview = await new SecuritiesRepository(db, TimeProvider.System)
                .MergeSecuritiesAsync(w.A.LedgerId, w.Source, w.Target, dryRun: true);
            Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.Ok, preview.Result);
        }
        Assert.Equal(Specs(before), Specs(await ReportsAsync(w)));

        await using (var db = Db.NewRequestDbContextAsUser(w.Editor))
        {
            var merged = await new SecuritiesRepository(db, TimeProvider.System)
                .MergeSecuritiesAsync(w.A.LedgerId, w.Source, w.Target, dryRun: false);
            Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.Ok, merged.Result);
        }
        AssertRepointedOnly(w, before, await ReportsAsync(w));

        // The source is deactivated, as before: the repoint rode the merge's transaction.
        await using var read = Db.NewServiceDbContext();
        Assert.False((await read.Securities.AsNoTracking().SingleAsync(s => s.Id == w.Source)).IsActive);
    }

    [Fact]
    public async Task A_merge_that_fails_after_the_repoint_leaves_every_report_as_it_was()
    {
        var w = await WorldAsync();
        var before = await ReportsAsync(w);

        var fail = new FailDeactivate();
        await using (var db = Db.NewRequestDbContextAsUser(w.Editor, fail))
        {
            await Assert.ThrowsAnyAsync<Exception>(() =>
                new SecuritiesRepository(db, TimeProvider.System)
                    .MergeSecuritiesAsync(w.A.LedgerId, w.Source, w.Target, dryRun: false));
        }

        // The repoint ran, then the deactivation failed and took it back with the rest.
        Assert.True(fail.RepointRan);
        Assert.Equal(Specs(before), Specs(await ReportsAsync(w)));
    }

    [Fact]
    public async Task The_repoint_refuses_a_viewer_and_ids_that_are_not_two_securities_of_the_ledger()
    {
        var w = await WorldAsync();
        var bank = await w.A.AddBankAccountAsync("Account A");
        var before = await ReportsAsync(w);

        await AssertRefusedAsync(w.Viewer, w.A.LedgerId, w.Source, w.Target, PostgresErrorCodes.InsufficientPrivilege);
        await AssertRefusedAsync(w.B.UserId, w.A.LedgerId, w.Source, w.Target, PostgresErrorCodes.InsufficientPrivilege);
        await AssertRefusedAsync(w.Editor, w.A.LedgerId, w.Source, w.Source, PostgresErrorCodes.InvalidParameterValue);
        await AssertRefusedAsync(w.Editor, w.A.LedgerId, w.Source, w.SecurityOfB, PostgresErrorCodes.InvalidParameterValue);
        await AssertRefusedAsync(w.Editor, w.A.LedgerId, w.Source, bank.Id, PostgresErrorCodes.InvalidParameterValue);

        Assert.Equal(Specs(before), Specs(await ReportsAsync(w)));
    }

    private async Task AssertRefusedAsync(Guid userId, Guid ledgerId, Guid from, Guid to, string sqlState)
    {
        await using var db = Db.NewAppDbContextAsUser(userId);
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.SavedReportsRepointSecurity(ledgerId, from, to).SingleAsync());
        var pg = ex as PostgresException ?? ex.InnerException as PostgresException;
        Assert.True(pg is not null, $"expected a PostgresException, got {ex}");
        Assert.Equal(sqlState, pg!.SqlState);
    }

    /// <summary>Fails the merge's last write, the source's deactivation, and records whether
    /// the repoint ran before it.</summary>
    private sealed class FailDeactivate : DbCommandInterceptor
    {
        public bool RepointRan { get; private set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("saved_reports_repoint_security", StringComparison.Ordinal)) RepointRan = true;
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }

        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("UPDATE securities", StringComparison.Ordinal)
                && command.CommandText.Contains("is_active", StringComparison.Ordinal))
                throw new InvalidOperationException("the source's deactivation failed");
            return base.NonQueryExecutingAsync(command, eventData, result, cancellationToken);
        }
    }
}
