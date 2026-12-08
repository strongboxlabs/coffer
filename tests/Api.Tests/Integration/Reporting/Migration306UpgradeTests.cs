using Npgsql;

using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// Migration 306 rehearsed against an install whose saved reports were written by the
/// release before it: tag filters stored as the scalar <c>tagId</c>, and the reports and
/// pins of members removed before a removal handed anything over.
/// </summary>
/// <remarks>
/// <para><b>Pinned:</b> a uuid <c>tagId</c> becomes a <c>tagIds</c> list (lower case,
/// appended to a list beside it, dropped where the list holds it already); a null one goes;
/// a malformed one, or one beside a <c>tagIds</c> that is no list, stays as it was; a spec
/// with no <c>tagId</c> is untouched. A member removed earlier has their shared reports
/// handed to the ledger's longest-standing human owner (never the system identity),
/// renamed where that owner uses the name, and their private reports and pins deleted; a
/// ledger with no human owner keeps them. Nobody's <c>updated_at</c> moves, the new
/// <c>description</c> column is empty, and a second run changes nothing.</para>
/// <para><b>The seeds</b> are SQL, the columns <c>saved_reports</c> and
/// <c>report_pins</c> had at 305: the repositories write today's columns.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class Migration306UpgradeTests : DatabaseTest
{
    public Migration306UpgradeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Mig306 = "306_saved_report_details_lists_and_hand_over.sql";

    private static readonly Guid System = new("00000000-0000-0000-0000-000000000001");
    private static readonly Guid Home = new("30600000-0000-4000-8000-000000000001");
    private static readonly Guid Orphaned = new("30600000-0000-4000-8000-000000000002");
    private static readonly Guid OwnerA = new("30600000-0000-4000-8000-0000000000a1");
    private static readonly Guid OwnerB = new("30600000-0000-4000-8000-0000000000b1");
    private static readonly Guid MemberC = new("30600000-0000-4000-8000-0000000000c1");
    private static readonly Guid MemberD = new("30600000-0000-4000-8000-0000000000d1");
    private static readonly Guid TagOne = new("6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b");
    private static readonly Guid TagTwo = new("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
    private static readonly DateTime Stamp = new(2026, 11, 2, 9, 30, 0, DateTimeKind.Utc);

    /// <summary>Owner A's reports: each spec as 305 stored it, and as 306 leaves it.</summary>
    private static readonly (string Name, string Before, string After)[] Specs =
    [
        ("Legacy tag",
         $$"""{"tagId": "{{TagOne.ToString().ToUpperInvariant()}}", "measure": "Spending"}""",
         $$"""{"tagIds": ["{{TagOne}}"], "measure": "Spending"}"""),
        ("Legacy beside a list",
         $$"""{"tagId": "{{TagOne}}", "tagIds": ["{{TagTwo}}"]}""",
         $$"""{"tagIds": ["{{TagTwo}}", "{{TagOne}}"]}"""),
        ("Legacy already listed",
         $$"""{"tagId": "{{TagOne}}", "tagIds": ["{{TagOne}}"], "groupBy": "Tag"}""",
         $$"""{"tagIds": ["{{TagOne}}"], "groupBy": "Tag"}"""),
        ("Null tag",
         """{"tagId": null, "groupBy": "Payee"}""",
         """{"groupBy": "Payee"}"""),
        ("Malformed tag",
         """{"tagId": "not-a-uuid"}""",
         """{"tagId": "not-a-uuid"}"""),
        ("Number tag",
         """{"tagId": 7}""",
         """{"tagId": 7}"""),
        ("Legacy beside a list that is none",
         $$"""{"tagId": "{{TagOne}}", "tagIds": "x"}""",
         $$"""{"tagId": "{{TagOne}}", "tagIds": "x"}"""),
        ("No legacy tag",
         $$"""{"measure": "Net", "tagIds": ["{{TagTwo}}"]}""",
         $$"""{"measure": "Net", "tagIds": ["{{TagTwo}}"]}"""),
        ("Monthly",
         """{"measure": "Spending"}""",
         """{"measure": "Spending"}"""),
    ];

    private (string ConnectionString, string WorkDir) InstallBefore306(string dbName)
    {
        var work = Directory.CreateTempSubdirectory("coffer-mig306-").FullName;
        var cs = Db.EmptyDatabaseConnectionString(dbName);
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig306, work));
        return (cs, work);
    }

    private static async Task SeedAsync(string cs)
    {
        await ExecAsync(cs, $"""
            INSERT INTO users (id, display_name, username, created_by) VALUES
                ('{OwnerA}', 'Owner A', 'owner-a', 'test'),
                ('{OwnerB}', 'Owner B', 'owner-b', 'test'),
                ('{MemberC}', 'Member C', 'member-c', 'test'),
                ('{MemberD}', 'Member D', 'member-d', 'test');
            INSERT INTO ledgers (id, name) VALUES ('{Home}', 'Home'), ('{Orphaned}', 'Left alone');
            -- The system identity's grant is the oldest; Member C and Member D were removed.
            INSERT INTO user_ledger_grants (user_id, ledger_id, role, granted_at) VALUES
                ('{System}', '{Home}', 'owner', '2024-12-01T00:00:00Z'),
                ('{OwnerA}', '{Home}', 'owner', '2025-01-01T00:00:00Z'),
                ('{OwnerB}', '{Home}', 'owner', '2025-02-01T00:00:00Z'),
                ('{System}', '{Orphaned}', 'owner', '2025-01-01T00:00:00Z');
            """);

        foreach (var (name, before, _) in Specs)
            await ReportAsync(cs, Home, OwnerA, name, before, "private");
        var cMonthly = await ReportAsync(cs, Home, MemberC, "Monthly", """{"measure": "Income"}""", "ledger");
        var cTrips = await ReportAsync(cs, Home, MemberC, "Trips", """{"measure": "Spending"}""", "ledger");
        await ReportAsync(cs, Home, MemberC, "Private notes", """{"measure": "Net"}""", "private");
        await ReportAsync(cs, Orphaned, MemberD, "Left as it was", """{"measure": "Net"}""", "ledger");

        await ExecAsync(cs, $"""
            INSERT INTO report_pins (id, user_id, ledger_id, saved_report_id, catalog_key, sort_order, created_at) VALUES
                (gen_random_uuid(), '{MemberC}', '{Home}', '{cTrips}', NULL, 0, '2026-11-02T09:30:00Z'),
                (gen_random_uuid(), '{MemberC}', '{Home}', NULL, 'income-and-expenses', 1, '2026-11-02T09:30:00Z'),
                (gen_random_uuid(), '{OwnerB}', '{Home}', '{cMonthly}', NULL, 0, '2026-11-02T09:30:00Z');
            """);
    }

    private static async Task<Guid> ReportAsync(string cs, Guid ledger, Guid owner, string name, string spec, string visibility)
    {
        var id = Guid.NewGuid();
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var insert = new NpgsqlCommand("""
            INSERT INTO saved_reports (id, ledger_id, owner_user_id, name, spec, visibility, created_at, updated_at)
            VALUES (@id, @ledger, @owner, @name, @spec::jsonb, @visibility, @at, @at)
            """, connection);
        insert.Parameters.AddWithValue("id", id);
        insert.Parameters.AddWithValue("ledger", ledger);
        insert.Parameters.AddWithValue("owner", owner);
        insert.Parameters.AddWithValue("name", name);
        insert.Parameters.AddWithValue("spec", spec);
        insert.Parameters.AddWithValue("visibility", visibility);
        insert.Parameters.AddWithValue("at", Stamp);
        await insert.ExecuteNonQueryAsync();
        return id;
    }

    [Fact]
    public async Task Tag_filters_become_lists_removed_members_are_handed_over_and_a_second_run_changes_nothing()
    {
        var (cs, work) = InstallBefore306("mig306_upgrade");
        await SeedAsync(cs);

        // Applied, then run a second time against the database it changed.
        await UpgradeRehearsal.ApplyAndProveRerunnableAsync(cs, work, Mig306);

        // ---- Owner A's specs ------------------------------------------------
        foreach (var (name, _, after) in Specs)
        {
            Assert.True(await ScalarAsync<bool>(cs,
                    "SELECT spec = @after::jsonb FROM saved_reports WHERE ledger_id = @ledger AND owner_user_id = @owner AND name = @name",
                    ("after", after), ("ledger", Home), ("owner", OwnerA), ("name", name)),
                $"{name}: {await ScalarAsync<string>(cs, "SELECT spec::text FROM saved_reports WHERE owner_user_id = @owner AND name = @name", ("owner", OwnerA), ("name", name))}");
        }

        // ---- Member C, removed before 306 ---------------------------------------
        // Owner A, the longest-standing human owner, holds both shared reports; the one
        // whose name A uses is renamed; the private one is gone.
        var cReports = await NamesAsync(cs, MemberC);
        Assert.Empty(cReports);
        var aReports = await NamesAsync(cs, OwnerA);
        Assert.Contains("Monthly (from Member C)", aReports);
        Assert.Contains("Trips", aReports);
        Assert.DoesNotContain("Private notes", aReports);
        Assert.Equal(Specs.Length + 2, aReports.Count);
        Assert.Equal("""{"measure": "Income"}""",
            await ScalarAsync<string>(cs, "SELECT spec::text FROM saved_reports WHERE name = 'Monthly (from Member C)'"));
        Assert.Equal(0L, await ScalarAsync<long>(cs, "SELECT count(*) FROM saved_reports WHERE name = 'Private notes'"));

        // Their pins are gone; Owner B's pin on the report that passed on stays.
        Assert.Equal(0L, await ScalarAsync<long>(cs, "SELECT count(*) FROM report_pins WHERE user_id = @u", ("u", MemberC)));
        Assert.Equal(1L, await ScalarAsync<long>(cs,
            "SELECT count(*) FROM report_pins p JOIN saved_reports r ON r.id = p.saved_report_id WHERE p.user_id = @u AND r.name = 'Monthly (from Member C)'",
            ("u", OwnerB)));

        // ---- Member D, on a ledger with no human owner: kept --------------------
        Assert.Equal(["Left as it was"], await NamesAsync(cs, MemberD));

        // ---- Nothing stamped as edited, nothing described ----------------------
        Assert.Equal(0L, await ScalarAsync<long>(cs,
            "SELECT count(*) FROM saved_reports WHERE created_at <> @at OR updated_at <> @at", ("at", Stamp)));
        Assert.Equal(0L, await ScalarAsync<long>(cs, "SELECT count(*) FROM saved_reports WHERE description IS NOT NULL"));
    }

    private static async Task<List<string>> NamesAsync(string cs, Guid owner)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(
            "SELECT name FROM saved_reports WHERE owner_user_id = @owner ORDER BY name COLLATE \"C\"", connection);
        command.Parameters.AddWithValue("owner", owner);
        await using var reader = await command.ExecuteReaderAsync();
        var names = new List<string>();
        while (await reader.ReadAsync()) names.Add(reader.GetString(0));
        return names;
    }

    private static async Task<T> ScalarAsync<T>(string cs, string sql, params (string Name, object Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value);
        return (T)(await command.ExecuteScalarAsync())!;
    }

    private static async Task ExecAsync(string cs, string sql)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }
}
