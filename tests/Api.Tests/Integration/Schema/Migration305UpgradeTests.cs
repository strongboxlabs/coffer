using System.Globalization;

using Npgsql;

using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Schema;

/// <summary>
/// Migration 305 rehearsed against an install seeded the way the code before it wrote:
/// transacted_at NOT NULL, "no distinct tax date" stored as the posted date, Moneydance
/// and feed dates on the posted day stored as sent, OFX settlement dates stored as the
/// tax date, and merge survivors whose tax date stayed on the old posted day.
/// </summary>
/// <remarks>
/// <para>What it proves: the column becomes nullable with the new comment; every seeded
/// shape ends exactly as the model says; across every header and originals row nothing
/// but transacted_at changes, a value either stays or becomes NULL, and the UTC day of
/// the implied tax date, COALESCE(transacted_at, posted_at), is unchanged except on the
/// rows whose stored value was no tax date on another day (an OFX settlement date, a
/// moved merge survivor's stand-in, a reminder template's), where it moves to the posted
/// day; and a second run changes
/// nothing, a tax date entered after the upgrade included.</para>
/// <para>The migration runs with the session's TimeZone set to UTC+14, and two rows
/// sit where that zone's calendar day and the UTC day disagree in each direction, so a
/// day taken in the session's zone instead of UTC fails here.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class Migration305UpgradeTests : DatabaseTest
{
    private const string Mig305 = "305_tax_date_null_means_not_entered.sql";

    /// <summary>UTC+14 all year: its calendar day differs from UTC's for ten hours of
    /// every UTC day.</summary>
    private const string SessionZone = "Pacific/Kiritimati";

    private const string ExpectedComment =
        "Tax date as entered; NULL = not entered. Implied = COALESCE(transacted_at, posted_at), UTC day.";

    private static readonly Guid Ledger = new("30500000-0000-4000-8000-000000000001");
    private static readonly Guid Bank = new("30500000-0000-4000-8000-000000000002");
    private static readonly Guid Brokerage = new("30500000-0000-4000-8000-000000000003");
    private static readonly Guid Holdings = new("30500000-0000-4000-8000-000000000004");

    /// <summary>One header as the code before 305 could leave it, what 305 must leave in
    /// it, and its originals row if it has one.</summary>
    private sealed record Shape(
        string Name,
        Guid Id,
        DateTime Posted,
        DateTime Transacted,
        DateTime? Expected,
        string Origin = "manual",
        string? ProviderKey = null,
        string? ImportSource = null,
        string? Hint = null,
        string? Action = null,
        bool Template = false,
        Guid? Account = null,
        Original? Originals = null,
        bool ImpliedMovesToPosted = false);

    private sealed record Original(DateTime Posted, DateTime? Transacted, DateTime? Expected);

    private static DateTime Utc(string value) => DateTime.ParseExact(
        value, "yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture,
        DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal);

    private static Guid Id(int n) => new($"30500000-0000-4000-8000-{n:D12}");

    /// <summary>The named shapes, each with the state 305 must leave.</summary>
    private static readonly Shape[] Named =
    [
        // The 189 fallback: the posted instant itself.
        new("same instant", Id(101), Utc("2026-03-02 00:00"), Utc("2026-03-02 00:00"), null),
        // A Moneydance td on dt's day (MD dates are midnight UTC).
        new("Moneydance td on dt", Id(102), Utc("2026-03-02 00:00"), Utc("2026-03-02 00:00"), null,
            Origin: "online_import", ProviderKey: "mdplus", ImportSource: "moneydance_export"),
        // A feed date on the posted UTC day at another time.
        new("same UTC day, another time", Id(103), Utc("2026-03-03 00:00"), Utc("2026-03-03 18:45"), null,
            Origin: "online_import", ProviderKey: "simplefin"),
        // An entered tax date on another day.
        new("distinct day", Id(104), Utc("2026-03-04 00:00"), Utc("2026-02-27 00:00"), Utc("2026-02-27 00:00")),
        // Different UTC days, one calendar day in UTC+14 (both 6 March there).
        new("UTC days differ, session day same", Id(105), Utc("2026-03-05 23:00"), Utc("2026-03-06 01:00"),
            Utc("2026-03-06 01:00")),
        // One UTC day, two calendar days in UTC+14 (7 and 8 March there).
        new("UTC day same, session days differ", Id(106), Utc("2026-03-07 09:00"), Utc("2026-03-07 11:00"), null),
        // A reminder template carries no tax date, even one on another day: no write path
        // stored one there, and an occurrence takes its own when it is posted.
        new("template, distinct day", Id(107), Utc("2026-04-01 00:00"), Utc("2026-03-15 00:00"), null,
            Template: true, ImpliedMovesToPosted: true),
        // A merge moved the posted date and left the old posted day as the tax date.
        new("merge-moved stand-in", Id(108), Utc("2026-03-10 00:00"), Utc("2026-03-01 00:00"), null,
            Origin: "online_import", ProviderKey: "simplefin",
            Originals: new(Utc("2026-03-01 12:00"), Utc("2026-03-01 00:00"), null),
            ImpliedMovesToPosted: true),
        // A merge moved the posted date of a row whose feed date was another day.
        new("merge survivor, distinct date from the feed", Id(109), Utc("2026-03-12 00:00"), Utc("2026-02-25 00:00"),
            Utc("2026-02-25 00:00"), Origin: "online_import", ProviderKey: "simplefin",
            Originals: new(Utc("2026-03-01 00:00"), Utc("2026-02-25 00:00"), Utc("2026-02-25 00:00"))),
        // A merge moved the posted date, and the user then typed a tax date of their own.
        new("merge survivor, entered date", Id(110), Utc("2026-03-14 00:00"), Utc("2026-02-20 00:00"),
            Utc("2026-02-20 00:00"), Origin: "online_import", ProviderKey: "simplefin",
            Originals: new(Utc("2026-03-02 00:00"), Utc("2026-03-02 00:00"), null)),
        // An OFX trade whose settlement date was stored as its tax date, never edited.
        new("OFX settlement, not edited", Id(111), Utc("2025-12-30 00:00"), Utc("2026-01-02 00:00"), null,
            Origin: "file_import", ProviderKey: "ofx", Hint: "buy", Account: Brokerage,
            ImpliedMovesToPosted: true),
        // Accepted in the editor with the settlement date left as it was.
        new("OFX settlement, accepted unchanged", Id(112), Utc("2025-12-29 00:00"), Utc("2025-12-31 00:00"), null,
            Origin: "file_import", ProviderKey: "ofx", Hint: "sell", Action: "sell", Account: Brokerage,
            Originals: new(Utc("2025-12-29 00:00"), Utc("2025-12-31 00:00"), null),
            ImpliedMovesToPosted: true),
        // The user replaced the settlement date with a tax date of their own.
        new("OFX settlement, edited by the user", Id(113), Utc("2025-11-03 00:00"), Utc("2025-11-01 00:00"),
            Utc("2025-11-01 00:00"), Origin: "file_import", ProviderKey: "ofx", Hint: "buy", Action: "buy",
            Account: Brokerage, Originals: new(Utc("2025-11-03 00:00"), Utc("2025-11-05 00:00"), null)),
        // Saved untouched by an investment PATCH that stored the editor's date as
        // midnight UTC: the settlement day is unchanged, only its time of day differs
        // from the captured instant, so the row was not edited.
        new("OFX settlement, saved untouched at midnight UTC", Id(118), Utc("2025-12-29 00:00"),
            Utc("2025-12-31 00:00"), null, Origin: "file_import", ProviderKey: "ofx", Hint: "buy", Action: "buy",
            Account: Brokerage, Originals: new(Utc("2025-12-29 00:00"), Utc("2025-12-31 17:00"), null),
            ImpliedMovesToPosted: true),
        // A QIF investment import writes the same origin, no import source and an action
        // hint, but its date is the user's own: rule 4 is OFX only.
        new("QIF investment row, distinct day", Id(119), Utc("2026-02-02 00:00"), Utc("2026-01-30 00:00"),
            Utc("2026-01-30 00:00"), Origin: "file_import", ProviderKey: "qif", Hint: "buy", Action: "buy",
            Account: Brokerage),
        // The same with originals holding that date: neither the header nor the
        // originals rule may take it for a settlement date.
        new("QIF investment row with originals, distinct day", Id(120), Utc("2026-02-04 00:00"),
            Utc("2026-02-01 00:00"), Utc("2026-02-01 00:00"), Origin: "file_import", ProviderKey: "qif",
            Hint: "sell", Action: "sell", Account: Brokerage,
            Originals: new(Utc("2026-02-04 00:00"), Utc("2026-02-01 00:00"), Utc("2026-02-01 00:00"))),
        // An OFX bank row: its date is DTUSER, the user's transaction date.
        new("OFX bank row, DTUSER", Id(114), Utc("2026-01-10 00:00"), Utc("2026-01-08 00:00"),
            Utc("2026-01-08 00:00"), Origin: "file_import", ProviderKey: "ofx"),
        // A Moneydance row classified as OFX whose FITID matched an OFX investment
        // import, which backfilled the hint: its td is Moneydance's, not a settlement date.
        new("Moneydance OFX row with a hint", Id(115), Utc("2026-01-12 00:00"), Utc("2026-01-09 00:00"),
            Utc("2026-01-09 00:00"), Origin: "file_import", ProviderKey: "ofx",
            ImportSource: "moneydance_export", Hint: "buy", Account: Brokerage),
        // A feed row edited after a same-day feed date was captured.
        new("originals, same day", Id(116), Utc("2026-01-20 00:00"), Utc("2026-01-18 00:00"),
            Utc("2026-01-18 00:00"), Origin: "online_import", ProviderKey: "simplefin",
            Originals: new(Utc("2026-01-20 00:00"), Utc("2026-01-20 07:00"), null)),
        // A feed row edited after a distinct feed date was captured.
        new("originals, distinct day", Id(117), Utc("2026-01-22 00:00"), Utc("2026-01-21 00:00"),
            Utc("2026-01-21 00:00"), Origin: "online_import", ProviderKey: "simplefin",
            Originals: new(Utc("2026-01-22 00:00"), Utc("2026-01-21 00:00"), Utc("2026-01-21 00:00"))),
    ];

    /// <summary>
    /// A grid around the UTC day boundary: posted at the start, the middle and the last
    /// minute of a day, the tax date a minute, an hour, half a day and a day either side.
    /// The expectation is derived here, not by the SQL under test.
    /// </summary>
    private static IEnumerable<Shape> Grid()
    {
        TimeSpan[] postedTimes = [TimeSpan.Zero, new(11, 30, 0), new(23, 59, 0)];
        TimeSpan[] offsets =
        [
            TimeSpan.FromHours(-25), TimeSpan.FromHours(-12), TimeSpan.FromHours(-1), TimeSpan.FromMinutes(-1),
            TimeSpan.Zero, TimeSpan.FromMinutes(1), TimeSpan.FromHours(1), TimeSpan.FromHours(12), TimeSpan.FromHours(25),
        ];
        var n = 200;
        foreach (var time in postedTimes)
        {
            foreach (var offset in offsets)
            {
                var posted = Utc("2026-05-01 00:00").AddDays(n - 200) + time;
                var transacted = posted + offset;
                yield return new($"grid {n}", Id(n), posted, transacted,
                    transacted.Date == posted.Date ? null : transacted);
                n++;
            }
        }
    }

    public Migration305UpgradeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    [Fact]
    public async Task An_install_before_305_keeps_only_entered_tax_dates_and_nothing_else_changes()
    {
        var work = Directory.CreateTempSubdirectory("coffer-mig305-").FullName;
        // Every session here, the migration runner's included, runs in the other zone.
        // Unpooled, so no connection in a pool of this string outlives the test.
        var cs = new NpgsqlConnectionStringBuilder(Db.EmptyDatabaseConnectionString("mig305_upgrade"))
        {
            Timezone = SessionZone,
            Pooling = false,
        }.ConnectionString;
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig305, work));

        Shape[] shapes = [.. Named, .. Grid()];
        await SeedAsync(cs, shapes);

        // ---- At 304 ---------------------------------------------------------
        Assert.Equal([SessionZone], await ListAsync(cs, "SHOW timezone"));
        Assert.Equal(["NO"], await ListAsync(cs, """
            SELECT is_nullable FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'txn_headers' AND column_name = 'transacted_at'
            """));
        Assert.Empty(await ListAsync(cs, "SELECT id::text FROM txn_headers WHERE transacted_at IS NULL"));
        // The two zone rows discriminate: a day taken in the session's zone reads each
        // the other way round from its UTC day.
        Assert.Equal(["105|false|true", "106|true|false"], await ListAsync(cs, $"""
            SELECT right(id::text, 3)
                   || '|' || ((transacted_at AT TIME ZONE 'UTC')::date = (posted_at AT TIME ZONE 'UTC')::date)
                   || '|' || (transacted_at::date = posted_at::date)
              FROM txn_headers WHERE id IN ('{Id(105)}', '{Id(106)}') ORDER BY id
            """));
        var headersBefore = await HeadersAsync(cs);
        var originalsBefore = await OriginalsAsync(cs);
        Assert.Equal(shapes.Length, headersBefore.Count);
        Assert.Equal(shapes.Count(s => s.Originals is not null), originalsBefore.Count);

        UpgradeRehearsal.Apply(cs, work, Mig305);

        // ---- The column -------------------------------------------------------
        Assert.Equal(["YES"], await ListAsync(cs, """
            SELECT is_nullable FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'txn_headers' AND column_name = 'transacted_at'
            """));
        Assert.Equal([ExpectedComment], await ListAsync(cs,
            "SELECT col_description('public.txn_headers'::regclass, a.attnum) FROM pg_attribute a "
            + "WHERE a.attrelid = 'public.txn_headers'::regclass AND a.attname = 'transacted_at'"));

        // ---- Every header -----------------------------------------------------
        var headersAfter = await HeadersAsync(cs);
        Assert.Equal(headersBefore.Keys.Order(), headersAfter.Keys.Order());
        foreach (var shape in shapes)
        {
            var before = headersBefore[shape.Id];
            var after = headersAfter[shape.Id];
            Assert.True(shape.Expected == after.Transacted,
                $"{shape.Name}: transacted_at {Show(after.Transacted)}, expected {Show(shape.Expected)}");
            Assert.True(before.Rest == after.Rest, $"{shape.Name}: a column other than transacted_at changed");
            Assert.True(after.Transacted is null || after.Transacted == before.Transacted,
                $"{shape.Name}: transacted_at was rewritten to another value");
            var expectedImplied = shape.ImpliedMovesToPosted ? before.Posted.Date : before.ImpliedDay;
            Assert.True(expectedImplied == after.ImpliedDay,
                $"{shape.Name}: implied tax day {after.ImpliedDay:yyyy-MM-dd}, expected {expectedImplied:yyyy-MM-dd}");
        }

        // ---- Every originals row ----------------------------------------------
        var originalsAfter = await OriginalsAsync(cs);
        Assert.Equal(originalsBefore.Keys.Order(), originalsAfter.Keys.Order());
        foreach (var shape in shapes.Where(s => s.Originals is not null))
        {
            var before = originalsBefore[shape.Id];
            var after = originalsAfter[shape.Id];
            Assert.True(shape.Originals!.Expected == after.Transacted,
                $"{shape.Name} originals: transacted_at {Show(after.Transacted)}, expected {Show(shape.Originals.Expected)}");
            Assert.True(before.Rest == after.Rest, $"{shape.Name} originals: a column other than transacted_at changed");
            Assert.True(after.Transacted is null || after.Transacted == before.Transacted,
                $"{shape.Name} originals: transacted_at was rewritten to another value");
        }

        // ---- A second run ------------------------------------------------------
        // A same-day tax date entered after the upgrade is a real entry, and a second
        // run must not take it for a stand-in.
        await ExecAsync(cs, $"UPDATE txn_headers SET transacted_at = posted_at WHERE id = '{Id(101)}'");
        const string headersDigestSql = "SELECT to_jsonb(h)::text FROM txn_headers h ORDER BY id";
        const string originalsDigestSql = "SELECT to_jsonb(o)::text FROM txn_header_originals o ORDER BY header_id";
        var headersDigest = await UpgradeRehearsal.DigestAsync(cs, headersDigestSql);
        var originalsDigest = await UpgradeRehearsal.DigestAsync(cs, originalsDigestSql);

        await UpgradeRehearsal.ApplyAndProveRerunnableAsync(cs, work, Mig305);

        Assert.Equal(headersDigest, await UpgradeRehearsal.DigestAsync(cs, headersDigestSql));
        Assert.Equal(originalsDigest, await UpgradeRehearsal.DigestAsync(cs, originalsDigestSql));
        Assert.Equal([ExpectedComment], await ListAsync(cs,
            "SELECT col_description('public.txn_headers'::regclass, a.attnum) FROM pg_attribute a "
            + "WHERE a.attrelid = 'public.txn_headers'::regclass AND a.attname = 'transacted_at'"));
    }

    private static string Show(DateTime? value) =>
        value?.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) ?? "NULL";

    /// <summary>The ledger, its accounts and every shape, in one batch.</summary>
    private static Task SeedAsync(string cs, IReadOnlyList<Shape> shapes)
    {
        var sql = new System.Text.StringBuilder($"""
            INSERT INTO ledgers (id, name, currency_code) VALUES ('{Ledger}', 'Home', 'USD');
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code) VALUES
                ('{Bank}', '{Ledger}', 'Bank', 'bank', 'USD');
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, is_system) VALUES
                ('{Holdings}', '{Ledger}', 'Brokerage Holdings', 'investment', 'USD', true);
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, holdings_account_id) VALUES
                ('{Brokerage}', '{Ledger}', 'Brokerage', 'investment', 'USD', '{Holdings}');

            """);

        foreach (var s in shapes)
        {
            var externalId = s.Origin == "manual" ? null : $"ext-{s.Id}";
            sql.AppendLine(CultureInfo.InvariantCulture, $"""
                INSERT INTO txn_headers
                    (id, ledger_id, origin, provider_key, external_id, import_source, ingest_action_hint, action,
                     is_recurring_template, payee, posted_at, transacted_at, originating_account_id)
                VALUES ('{s.Id}', '{Ledger}', '{s.Origin}', {Text(s.ProviderKey)}, {Text(externalId)},
                        {Text(s.ImportSource)}, {Text(s.Hint)}, {Text(s.Action)}, {(s.Template ? "true" : "false")},
                        'Shop', {Stamp(s.Posted)}, {Stamp(s.Transacted)}, '{s.Account ?? Bank}');
                """);
            if (s.Originals is { } o)
            {
                sql.AppendLine(CultureInfo.InvariantCulture, $"""
                    INSERT INTO txn_header_originals
                        (header_id, ledger_id, payee, memo, posted_at, transacted_at, check_number, captured_at)
                    VALUES ('{s.Id}', '{Ledger}', 'SHOP FEED', NULL, {Stamp(o.Posted)}, {Stamp(o.Transacted)}, NULL,
                            TIMESTAMPTZ '2026-06-01 00:00:00+00');
                    """);
            }
        }
        return ExecAsync(cs, sql.ToString());
    }

    private static string Text(string? value) => value is null ? "NULL" : $"'{value}'";

    private static string Stamp(DateTime? value) => value is { } v
        ? $"TIMESTAMPTZ '{v.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture)}+00'"
        : "NULL";

    private sealed record HeaderState(DateTime Posted, DateTime? Transacted, string Rest)
    {
        public DateTime ImpliedDay => (Transacted ?? Posted).Date;
    }

    private sealed record OriginalState(DateTime? Transacted, string Rest);

    /// <summary>Every header: its dates, and every other column as one value.</summary>
    private static async Task<Dictionary<Guid, HeaderState>> HeadersAsync(string cs)
    {
        var result = new Dictionary<Guid, HeaderState>();
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(
            "SELECT id, posted_at, transacted_at, (to_jsonb(h) - 'transacted_at')::text FROM txn_headers h",
            connection);
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            result[reader.GetGuid(0)] = new HeaderState(
                reader.GetDateTime(1),
                await reader.IsDBNullAsync(2) ? null : reader.GetDateTime(2),
                reader.GetString(3));
        }
        return result;
    }

    /// <summary>Every originals row: its tax date, and every other column as one value.</summary>
    private static async Task<Dictionary<Guid, OriginalState>> OriginalsAsync(string cs)
    {
        var result = new Dictionary<Guid, OriginalState>();
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(
            "SELECT header_id, transacted_at, (to_jsonb(o) - 'transacted_at')::text FROM txn_header_originals o",
            connection);
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            result[reader.GetGuid(0)] = new OriginalState(
                await reader.IsDBNullAsync(1) ? null : reader.GetDateTime(1),
                reader.GetString(2));
        }
        return result;
    }

    private static async Task<List<string>> ListAsync(string cs, string sql)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await using var reader = await command.ExecuteReaderAsync();
        var result = new List<string>();
        while (await reader.ReadAsync())
            result.Add(Convert.ToString(reader.GetValue(0), CultureInfo.InvariantCulture)!);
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
