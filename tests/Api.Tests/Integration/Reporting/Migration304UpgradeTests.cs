using Npgsql;

using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// Migration 304 rehearsed against an install whose saved reports were written by the
/// release before it: custom ranges that store the picked day itself as their end, beside
/// every other range the SPA saved.
/// </summary>
/// <remarks>
/// <para>The custom range's To field stored the picked day at midnight UTC. The summary
/// reads <c>to</c> as an exclusive bound, so an aggregation range left the picked day out.
/// The returns series read it as the last instant it counted until this release, which
/// reads it as exclusive, so without the move a Returns range would lose that day. 304
/// moves such a <c>to</c> one day later, so both keep the day their author picked. A fresh
/// database has no saved reports, so only a rehearsal on seeded rows exercises it.</para>
/// <para><b>The seeds</b> are the specs the SPA sent, stored whole as the save endpoint
/// stored them at 303, written in SQL with the columns <c>saved_reports</c> had then. Not
/// through <see cref="SavedReportsRepository"/>: it writes today's columns, and a column
/// added since (migration 306's <c>description</c>) does not exist at 303. The users and
/// the ledger are SQL, as in the other upgrade rehearsals.</para>
/// <para><b>Pinned:</b> each custom range moves by one day, across a month end, a year
/// end and a leap day, the Returns report's as well as the aggregation's; a calendar-year
/// preset and a month opened from the cash-flow chart keep their already exclusive bound;
/// a range with no <c>to</c>, a sliding one, a <c>to</c> in any other form, a day that
/// does not exist and the last representable day are left as they are; no other key and
/// no other column changes; and a second run moves nothing again.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class Migration304UpgradeTests : DatabaseTest
{
    public Migration304UpgradeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Mig304 = "304_saved_custom_range_keeps_its_last_day.sql";

    private static readonly Guid Ledger = new("30400000-0000-4000-8000-000000000001");
    private static readonly Guid Owner = new("30400000-0000-4000-8000-000000000002");
    private static readonly DateTimeOffset SavedAt = new(2026, 11, 2, 9, 30, 0, TimeSpan.Zero);

    /// <summary>
    /// One saved report per shape: its name, the spec the SPA sent, and the <c>to</c> it
    /// holds after 304 (null when it has none).
    /// </summary>
    private static readonly (string Name, string Spec, string? ToAfter)[] Reports =
    [
        // The custom range: From and To typed in the range picker over a catalog report,
        // whose window keys stay in the spec.
        ("Custom range",
         Aggregation(""" "dateMode":"Static","windowCount":12,"from":"2025-03-01T00:00:00Z","to":"2025-03-15T00:00:00Z" """),
         "2025-03-16T00:00:00Z"),
        ("Custom range ending a month",
         Aggregation(""" "dateMode":"Static","from":"2025-04-01T00:00:00Z","to":"2025-04-30T00:00:00Z" """),
         "2025-05-01T00:00:00Z"),
        ("Custom range ending a year",
         Aggregation(""" "dateMode":"Static","from":"2024-07-01T00:00:00Z","to":"2024-12-31T00:00:00Z" """),
         "2025-01-01T00:00:00Z"),
        ("Custom range ending on 28 February of a leap year",
         Aggregation(""" "dateMode":"Static","from":"2024-02-01T00:00:00Z","to":"2024-02-28T00:00:00Z" """),
         "2024-02-29T00:00:00Z"),
        ("Custom range ending on the leap day",
         Aggregation(""" "dateMode":"Static","from":"2024-02-01T00:00:00Z","to":"2024-02-29T00:00:00Z" """),
         "2024-03-01T00:00:00Z"),
        // Only the To field typed, over a sliding report.
        ("To only",
         Aggregation(""" "dateMode":"Static","windowCount":12,"to":"2025-06-14T00:00:00Z" """),
         "2025-06-15T00:00:00Z"),
        ("Returns custom range",
         Returns(""" "dateMode":"Static","from":"2024-07-01T00:00:00Z","to":"2025-06-30T00:00:00Z" """),
         "2025-07-01T00:00:00Z"),
        // A calendar year picked, then its From typed over: no longer the preset's shape.
        ("Calendar year with its From edited",
         Aggregation(""" "dateMode":"Static","from":"2024-06-01T00:00:00Z","to":"2025-01-01T00:00:00Z" """),
         "2025-01-02T00:00:00Z"),

        // Bounds that were already exclusive.
        ("Calendar year",
         Aggregation(""" "dateMode":"Static","from":"2024-01-01T00:00:00Z","to":"2025-01-01T00:00:00Z" """),
         "2025-01-01T00:00:00Z"),
        ("Cash-flow month",
         CashFlowMonth("2025-03-01T00:00:00Z", "2025-04-01T00:00:00Z"),
         "2025-04-01T00:00:00Z"),
        ("Cash-flow December",
         CashFlowMonth("2024-12-01T00:00:00Z", "2025-01-01T00:00:00Z"),
         "2025-01-01T00:00:00Z"),

        // No to, or one 304 does not read.
        ("From only",
         Aggregation(""" "dateMode":"Static","from":"2025-03-01T00:00:00Z" """),
         null),
        ("Since inception",
         Returns(""" "dateMode":"Static" """),
         null),
        ("Sliding",
         Aggregation(""" "dateMode":"Sliding","windowCount":3 """),
         null),
        // A sliding window from a link edited by hand that also carries a to.
        ("Sliding with a to",
         Aggregation(""" "dateMode":"Sliding","windowCount":3,"to":"2025-03-15T00:00:00Z" """),
         "2025-03-15T00:00:00Z"),
        ("A to in another form",
         Aggregation(""" "dateMode":"Static","from":"2025-03-01T00:00:00Z","to":"2025-03-15" """),
         "2025-03-15"),
        ("A day that does not exist",
         Aggregation(""" "dateMode":"Static","from":"2025-02-01T00:00:00Z","to":"2025-02-30T00:00:00Z" """),
         "2025-02-30T00:00:00Z"),
        ("The last day an instant holds",
         Aggregation(""" "dateMode":"Static","from":"2025-01-01T00:00:00Z","to":"9999-12-31T00:00:00Z" """),
         "9999-12-31T00:00:00Z"),
    ];

    /// <summary>A transaction report as <c>specFromSearch</c> fills it, around a range.</summary>
    private static string Aggregation(string range) =>
        $$"""{"measure":"Spending","groupBy":"Category","bucket":"Month",{{range.Trim()}},"windowUnit":"Month","windowAlign":true,"rollup":false,"view":"table","chartStack":"stacked"}""";

    /// <summary>The Returns report as <c>returnsSpecFromSearch</c> fills it, around a range.</summary>
    private static string Returns(string range) =>
        $$"""{"kind":"returns","measure":"Net","groupBy":"Account","bucket":"Month",{{range.Trim()}},"includeAccounts":true,"returnsShow":"index","view":"chart"}""";

    /// <summary>A month opened from the Overview's cash-flow chart, as the report view fills it.</summary>
    private static string CashFlowMonth(string from, string to) =>
        $$"""{"measure":"Net","groupBy":"Category","bucket":"None","dateMode":"Static","windowUnit":"Month","windowAlign":true,"from":"{{from}}","to":"{{to}}","rollup":true,"view":"table","chartStack":"stacked"}""";

    private const string ToSql = "SELECT name, spec ->> 'to' FROM saved_reports ORDER BY name";

    /// <summary>Every column and every key but <c>to</c>.</summary>
    private const string RestSql = """
        SELECT id, ledger_id, owner_user_id, name, visibility, created_at, updated_at, (spec - 'to')::text
          FROM saved_reports ORDER BY id
        """;

    private (string ConnectionString, string WorkDir) InstallBefore304(string dbName)
    {
        var work = Directory.CreateTempSubdirectory("coffer-mig304-").FullName;
        var cs = Db.EmptyDatabaseConnectionString(dbName);
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig304, work));
        return (cs, work);
    }

    private static async Task SeedAsync(string cs)
    {
        await ExecAsync(cs, $"""
            INSERT INTO users (id, display_name, username, created_by)
            VALUES ('{Owner}', 'Owner', 'owner', 'test');
            INSERT INTO ledgers (id, name) VALUES ('{Ledger}', 'Home');
            """);

        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        foreach (var (name, spec, _) in Reports)
        {
            await using var insert = new NpgsqlCommand("""
                INSERT INTO saved_reports (id, ledger_id, owner_user_id, name, spec, visibility, created_at, updated_at)
                VALUES (@id, @ledger, @owner, @name, @spec::jsonb, 'private', @at, @at)
                """, connection);
            insert.Parameters.AddWithValue("id", Guid.NewGuid());
            insert.Parameters.AddWithValue("ledger", Ledger);
            insert.Parameters.AddWithValue("owner", Owner);
            insert.Parameters.AddWithValue("name", name);
            insert.Parameters.AddWithValue("spec", spec);
            insert.Parameters.AddWithValue("at", SavedAt);
            await insert.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    public async Task Each_custom_range_moves_a_day_later_once_and_nothing_else_changes()
    {
        var (cs, work) = InstallBefore304("mig304_upgrade");
        await SeedAsync(cs);

        // ---- At 303 ---------------------------------------------------------
        // Every row as the SPA sent it, read back by key.
        var seeded = Reports.ToDictionary(r => r.Name, r => SeededTo(r.Spec), StringComparer.Ordinal);
        Assert.Equal(seeded, await ToByNameAsync(cs));
        var restBefore = await UpgradeRehearsal.DigestAsync(cs, RestSql);

        // Applied, then run a second time against the database it changed: a range must
        // move by one day however many times the script runs.
        await UpgradeRehearsal.ApplyAndProveRerunnableAsync(cs, work, Mig304);

        // ---- At 304 ---------------------------------------------------------
        var after = await ToByNameAsync(cs);
        Assert.All(Reports, r => Assert.True(
            after[r.Name] == r.ToAfter,
            $"{r.Name}: to is {after[r.Name] ?? "absent"}, expected {r.ToAfter ?? "absent"}"));
        Assert.Equal(Reports.Length, after.Count);

        // Only spec.to moved: every other key, the stamps and every other column are as
        // they were.
        Assert.Equal(restBefore, await UpgradeRehearsal.DigestAsync(cs, RestSql));
    }

    /// <summary>The <c>to</c> a seeded spec carries, read the way the database reads it.</summary>
    private static string? SeededTo(string spec)
    {
        using var json = System.Text.Json.JsonDocument.Parse(spec);
        return json.RootElement.TryGetProperty("to", out var to) ? to.GetString() : null;
    }

    private static async Task<Dictionary<string, string?>> ToByNameAsync(string cs)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(ToSql, connection);
        await using var reader = await command.ExecuteReaderAsync();
        var result = new Dictionary<string, string?>(StringComparer.Ordinal);
        while (await reader.ReadAsync())
            result[reader.GetString(0)] = reader.IsDBNull(1) ? null : reader.GetString(1);
        return result;
    }

    private static async Task ExecAsync(string cs, string sql)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }
}
