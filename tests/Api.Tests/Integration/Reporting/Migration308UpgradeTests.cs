using System.Text.Json;

using Npgsql;

using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// Migration 308 rehearsed against an install whose saved Returns reports were written by
/// the release before it: one brokerage in <c>accountId</c>, each brokerage's line in
/// <c>includeAccounts</c> (absent meaning on), and accounts that had no
/// <c>counts_in_net_worth</c>.
/// </summary>
/// <remarks>
/// <para><b>Pinned:</b> every rewritten Returns spec reads after the upgrade, through the
/// reader the app and MCP run it with (<see cref="SavedReportQuestion"/>), exactly as the
/// release before read it: the one account it followed (alone), or the ledger with each
/// brokerage's line unless <c>includeAccounts</c> said false. A stored <c>accountIds</c>, which
/// that release never read on a Returns spec, is dropped, and an empty <c>accountId</c> reads
/// as absent, as the API read it. A spec the API refused before
/// (a malformed <c>accountId</c>) is left as it was and still refused; a spec of another
/// kind, or a Returns spec with neither key, is untouched. Nobody's <c>updated_at</c> moves,
/// an existing account counts in net worth, and a second run changes nothing.</para>
/// <para><b>The seeds</b> are SQL, the columns the tables had at 307: the repositories write
/// today's columns.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class Migration308UpgradeTests : DatabaseTest
{
    public Migration308UpgradeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Mig308 = "308_counts_in_net_worth_security_repoint_and_returns_keys.sql";

    private static readonly Guid Ledger = new("30800000-0000-4000-8000-000000000001");
    private static readonly Guid Owner = new("30800000-0000-4000-8000-0000000000a1");
    private static readonly Guid Checking = new("30800000-0000-4000-8000-0000000000c1");
    private static readonly Guid Brokerage = new("6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b");
    private static readonly Guid Retirement = new("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
    private static readonly DateTime Stamp = new(2026, 11, 2, 9, 30, 0, DateTimeKind.Utc);

    private static readonly string BrokerageUpper = Brokerage.ToString().ToUpperInvariant();

    /// <summary>
    /// Each spec as 307 stored it, as 308 leaves it, and what the release before read it
    /// as: the accounts it followed and whether each brokerage drew its own line. Null for
    /// a spec the API refuses, before and after.
    /// </summary>
    private static readonly (string Name, string Before, string After, (Guid[]? AccountIds, bool Each)? Read)[] Specs =
    [
        ("One account, upper case",
         $$"""{"kind": "returns", "accountId": "{{BrokerageUpper}}", "includeAccounts": true, "bucket": "Quarter"}""",
         $$"""{"kind": "returns", "bucket": "Quarter", "accountIds": ["{{Brokerage}}"], "showEachAccount": false}""",
         ([Brokerage], false)),
        ("One account, an empty list beside it",
         $$"""{"kind": "returns", "accountId": "{{Brokerage}}", "accountIds": []}""",
         $$"""{"kind": "returns", "accountIds": ["{{Brokerage}}"], "showEachAccount": false}""",
         ([Brokerage], false)),
        ("One account, show each already given",
         $$"""{"kind": "returns", "accountId": "{{Brokerage}}", "showEachAccount": true}""",
         $$"""{"kind": "returns", "accountIds": ["{{Brokerage}}"], "showEachAccount": true}""",
         ([Brokerage], true)),
        // A Returns spec's "accountIds" was never read before 308 (the old SPA's search kept
        // it for every kind, so a carried-over link could store one): the accounts come from
        // the old keys alone, and a stored list is dropped.
        ("One account, a list beside it",
         $$"""{"kind": "returns", "accountId": "{{Brokerage}}", "accountIds": ["{{Retirement}}"]}""",
         $$"""{"kind": "returns", "accountIds": ["{{Brokerage}}"], "showEachAccount": false}""",
         ([Brokerage], false)),
        ("Neither key, an inert list",
         $$"""{"kind": "returns", "accountIds": ["{{Checking}}"]}""",
         """{"kind": "returns", "showEachAccount": true}""",
         (null, true)),
        ("Flag false, an inert list",
         $$"""{"kind": "returns", "includeAccounts": false, "accountIds": ["{{Retirement}}"]}""",
         """{"kind": "returns", "showEachAccount": false}""",
         (null, false)),
        // An empty accountId reads as absent, as the API reads it (TryGuid).
        ("Empty account",
         """{"kind": "returns", "accountId": ""}""",
         """{"kind": "returns", "showEachAccount": true}""",
         (null, true)),
        ("Empty account, flag false, an inert list",
         $$"""{"kind": "returns", "accountId": "", "includeAccounts": "false", "accountIds": ["{{Brokerage}}"]}""",
         """{"kind": "returns", "showEachAccount": false}""",
         (null, false)),
        ("Null account, no flag",
         """{"kind": "returns", "accountId": null, "view": "table"}""",
         """{"kind": "returns", "view": "table", "showEachAccount": true}""",
         (null, true)),
        ("Null account, show each already given",
         """{"kind": "returns", "accountId": null, "includeAccounts": true, "showEachAccount": false}""",
         """{"kind": "returns", "showEachAccount": false}""",
         (null, false)),
        ("Flag true",
         """{"kind": "returns", "includeAccounts": true, "benchmark": "VT"}""",
         """{"kind": "returns", "benchmark": "VT", "showEachAccount": true}""",
         (null, true)),
        ("Flag false",
         """{"kind": "returns", "includeAccounts": false}""",
         """{"kind": "returns", "showEachAccount": false}""",
         (null, false)),
        ("Flag the string false",
         """{"kind": "returns", "includeAccounts": "false"}""",
         """{"kind": "returns", "showEachAccount": false}""",
         (null, false)),
        ("Flag the string FALSE",
         """{"kind": "returns", "includeAccounts": "FALSE"}""",
         """{"kind": "returns", "showEachAccount": false}""",
         (null, false)),
        ("Flag a list of false",
         """{"kind": "returns", "includeAccounts": ["false"]}""",
         """{"kind": "returns", "showEachAccount": false}""",
         (null, false)),
        ("Flag any other text",
         """{"kind": "returns", "includeAccounts": "no"}""",
         """{"kind": "returns", "showEachAccount": true}""",
         (null, true)),
        ("Flag null",
         """{"kind": "returns", "includeAccounts": null}""",
         """{"kind": "returns", "showEachAccount": true}""",
         (null, true)),
        ("Malformed account",
         """{"kind": "returns", "accountId": "not-a-uuid", "includeAccounts": true}""",
         """{"kind": "returns", "accountId": "not-a-uuid", "includeAccounts": true}""",
         null),
        ("Number account",
         """{"kind": "returns", "accountId": 7}""",
         """{"kind": "returns", "accountId": 7}""",
         null),
        // Neither legacy key: the ledger with each brokerage's line, as the old default
        // drew it; the new default is off, so it is written.
        ("Returns with neither key",
         """{"kind": "returns", "bucket": "Year"}""",
         """{"kind": "returns", "bucket": "Year", "showEachAccount": true}""",
         (null, true)),
        ("Returns with neither key, show each null",
         """{"kind": "returns", "showEachAccount": null}""",
         """{"kind": "returns", "showEachAccount": true}""",
         (null, true)),
        ("Returns with show each already given",
         """{"kind": "returns", "showEachAccount": false}""",
         """{"kind": "returns", "showEachAccount": false}""",
         (null, false)),
        // The kind as the API matches it: one value, in a list or not.
        ("Kind in a list",
         $$"""{"kind": ["returns"], "accountId": "{{Retirement}}"}""",
         $$"""{"kind": ["returns"], "accountIds": ["{{Retirement}}"], "showEachAccount": false}""",
         ([Retirement], false)),
        ("Kind in another case",
         """{"kind": "Returns", "includeAccounts": false}""",
         """{"kind": "Returns", "includeAccounts": false}""",
         null),
        ("Another kind with the keys",
         $$"""{"kind": "transactions", "accountId": "{{Brokerage}}", "includeAccounts": false}""",
         $$"""{"kind": "transactions", "accountId": "{{Brokerage}}", "includeAccounts": false}""",
         null),
        ("Income and expenses with the keys",
         $$"""{"measure": "Spending", "accountId": "{{BrokerageUpper}}"}""",
         $$"""{"measure": "Spending", "accountId": "{{BrokerageUpper}}"}""",
         null),
    ];

    private (string ConnectionString, string WorkDir) InstallBefore308(string dbName)
    {
        var work = Directory.CreateTempSubdirectory("coffer-mig308-").FullName;
        var cs = Db.EmptyDatabaseConnectionString(dbName);
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig308, work));
        return (cs, work);
    }

    private static async Task SeedAsync(string cs)
    {
        await ExecAsync(cs, $"""
            INSERT INTO users (id, display_name, username, created_by) VALUES ('{Owner}', 'Owner A', 'owner-a', 'test');
            INSERT INTO ledgers (id, name) VALUES ('{Ledger}', 'Household');
            INSERT INTO user_ledger_grants (user_id, ledger_id, role) VALUES ('{Owner}', '{Ledger}', 'owner');
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code)
            VALUES ('{Checking}', '{Ledger}', 'Everyday Checking', 'bank', 'USD');
            """);

        foreach (var (name, before, _, _) in Specs)
        {
            await using var connection = new NpgsqlConnection(cs);
            await connection.OpenAsync();
            await using var insert = new NpgsqlCommand("""
                INSERT INTO saved_reports (id, ledger_id, owner_user_id, name, spec, visibility, created_at, updated_at)
                VALUES (gen_random_uuid(), @ledger, @owner, @name, @spec::jsonb, 'private', @at, @at)
                """, connection);
            insert.Parameters.AddWithValue("ledger", Ledger);
            insert.Parameters.AddWithValue("owner", Owner);
            insert.Parameters.AddWithValue("name", name);
            insert.Parameters.AddWithValue("spec", before);
            insert.Parameters.AddWithValue("at", Stamp);
            await insert.ExecuteNonQueryAsync();
        }
    }

    [Fact]
    public async Task Returns_specs_name_their_accounts_in_the_new_keys_and_read_as_before_and_a_second_run_changes_nothing()
    {
        var (cs, work) = InstallBefore308("mig308_upgrade");
        await SeedAsync(cs);

        // Applied, then run a second time against the database it changed.
        await UpgradeRehearsal.ApplyAndProveRerunnableAsync(cs, work, Mig308);

        foreach (var (name, _, after, read) in Specs)
        {
            var stored = await ScalarAsync<string>(cs, "SELECT spec::text FROM saved_reports WHERE name = @name", ("name", name));
            Assert.True(await ScalarAsync<bool>(cs, "SELECT spec = @after::jsonb FROM saved_reports WHERE name = @name",
                ("after", after), ("name", name)), $"{name}: {stored}");

            using var spec = JsonDocument.Parse(stored);
            var problem = SavedReportQuestion.Read(Ledger, spec.RootElement, out var question);
            if (read is not { } expected)
            {
                // Refused before and after, or another report: no Returns question to compare.
                Assert.True(problem is not null || question!.Kind != SavedReportQuestion.Returns, name);
                continue;
            }
            Assert.True(problem is null, $"{name}: {problem}");
            Assert.Equal(SavedReportQuestion.Returns, question!.Kind);
            Assert.Equal(expected.AccountIds, question.AccountIds);
            Assert.Equal(expected.Each, question.ShowEachAccount);
        }

        // No Returns spec holds a legacy key it could read, and nobody's report is stamped
        // as edited.
        Assert.Equal(2L, await ScalarAsync<long>(cs, """
            SELECT count(*) FROM saved_reports
             WHERE spec ->> 'kind' = 'returns' AND (spec ? 'accountId' OR spec ? 'includeAccounts')
            """));
        Assert.Equal(0L, await ScalarAsync<long>(cs,
            "SELECT count(*) FROM saved_reports WHERE created_at <> @at OR updated_at <> @at", ("at", Stamp)));
    }

    [Fact]
    public async Task An_existing_account_counts_in_net_worth_and_a_new_one_does_by_default()
    {
        var (cs, work) = InstallBefore308("mig308_accounts");
        await SeedAsync(cs);

        UpgradeRehearsal.Apply(cs, work, Mig308);

        Assert.True(await ScalarAsync<bool>(cs, "SELECT counts_in_net_worth FROM accounts WHERE id = @id", ("id", Checking)));
        await ExecAsync(cs, $"""
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code)
            VALUES ('30800000-0000-4000-8000-0000000000c2', '{Ledger}', 'Joint Savings', 'bank', 'USD');
            """);
        Assert.Equal(0L, await ScalarAsync<long>(cs, "SELECT count(*) FROM accounts WHERE NOT counts_in_net_worth"));
        Assert.Equal("NO", await ScalarAsync<string>(cs, """
            SELECT is_nullable FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'counts_in_net_worth'
            """));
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
