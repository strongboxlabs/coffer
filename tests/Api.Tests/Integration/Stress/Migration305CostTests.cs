using System.Diagnostics;
using System.Globalization;
using System.Text.RegularExpressions;

using Npgsql;
using Xunit.Abstractions;

using Coffer.Api.Migrations;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Stress;

/// <summary>
/// Migration 305 timed on the stress ledger, and on the sparse long-lived shape, as an
/// install that upgrades would hold them, with the peak memory of the Postgres backend
/// that runs it (ADR-0116). Its every-build counterpart, on a hand-built set of shapes,
/// is <see cref="Schema.Migration305UpgradeTests"/>.
/// </summary>
/// <remarks>
/// <para><b>The data.</b> The default stress seed, written at head, optionally with
/// <see cref="LongLivedAccounts"/> and <see cref="LongLivedLedger"/> added, is copied into
/// a database staged just before 305, the way a dump is loaded: rows whole, with the
/// triggers and foreign keys out of the way while they load. Before 305 the column is NOT
/// NULL and "not entered" is the posted date, so every header holds a value, mostly the
/// posted date. Over that, in the shape the code before 305 wrote them, picked by a hash
/// of the header's id: tax dates on another day; tax dates on the posted UTC day at
/// another time; OFX investment-shape headers whose tax date is the settlement date,
/// untouched, accepted unchanged, saved untouched at midnight UTC, or replaced by the
/// user; originals rows on a share of the headers, captured from the header as a first
/// edit would; merges that moved the posted date and left the old one as the tax date;
/// and reminder templates with a tax date on another day. A shape with no rows would say
/// nothing of what its rewrite costs.</para>
/// <para><b>The figures.</b> 305's script alone, on one backend, as the runner sends
/// it, wall clock and the peak rise of that backend's private resident memory (RssAnon)
/// over its baseline, sampled from <c>/proc</c> through a superuser connection, beside
/// the row counts of the tables it rewrites and the counts it cleared. The command
/// timeout is DbUp's per-script one, so a script that would time out at an upgrade
/// fails here. Measure, don't assert; what is asserted is that the result is what 305
/// promises: the column nullable, no tax date left on its posted UTC day, every
/// distinct-day value kept that is no OFX settlement date, template's or stand-in, every
/// other value cleared, and no column but transacted_at changed.</para>
/// <para>The expectation is written while the data is shaped, by what each row was made
/// to be, into a schema of its own beside the ledger; it is not derived by the SQL under
/// test.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed partial class Migration305CostTests : DatabaseTest
{
    private const string Prefix = "mig305-cost:";
    private const string Mig305 = "305_tax_date_null_means_not_entered.sql";

    /// <summary>DbUp's per-script timeout (<c>MigrationRunner</c>).</summary>
    private const int RunnerTimeoutSeconds = 600;

    /// <summary>The tables copied, parents first.</summary>
    private static readonly string[] Copied =
    [
        "users", "ledgers", "securities", "accounts", "txn_headers", "txn_legs",
        "holdings", "lots", "realized_gains", "txn_header_originals",
    ];

    /// <summary>The shaped kinds whose tax date 305 must clear although it is on another
    /// day than the posted date.</summary>
    private static readonly string[] ClearedOnAnotherDay =
    [
        "template", "stand-in", "ofx, not edited", "ofx, accepted unchanged", "ofx, saved at midnight",
    ];

    /// <summary>The shaped kinds whose tax date 305 must keep.</summary>
    private static readonly string[] KeptKinds = ["distinct day", "moved, distinct day", "ofx, edited"];

    /// <summary>Every column 305 must leave alone, as one digest per table.</summary>
    private static readonly (string Table, string Sql)[] Figures =
    [
        ("txn_headers", """
            SELECT md5(string_agg(md5((to_jsonb(h) - 'transacted_at')::text), ',' ORDER BY h.id)) FROM txn_headers h
            """),
        ("txn_header_originals", """
            SELECT md5(string_agg(md5((to_jsonb(o) - 'transacted_at')::text), ',' ORDER BY o.header_id))
              FROM txn_header_originals o
            """),
        ("txn_legs", "SELECT md5(string_agg(md5(to_jsonb(l)::text), ',' ORDER BY l.id)) FROM txn_legs l"),
    ];

    private readonly ITestOutputHelper _output;

    public Migration305CostTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
        _output = output;
    }

    private void Print(FormattableString line) => _output.WriteLine($"{Prefix} {line.ToString(CultureInfo.InvariantCulture)}");

    [GeneratedRegex(@"305: (\d+) header tax date\(s\) and (\d+) original tax date\(s\)")]
    private static partial Regex ClearedNotice();

    [Theory]
    [InlineData("default")]
    [InlineData("long-lived")]
    public async Task Migration_305_prints_its_time_and_peak_memory(string shape)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var seeded = await StressLedger.SeedLedgerAsync(Db, ledger, StressLedger.Scale.Default);
        if (shape == "long-lived")
        {
            await LongLivedAccounts.AddAsync(ledger);
            await LongLivedLedger.AddAsync(Db, ledger);
        }
        var ledgerId = ledger.LedgerId;

        var work = Directory.CreateTempSubdirectory("coffer-mig305-cost-").FullName;
        var old = Unpooled(Db.EmptyDatabaseConnectionString(shape == "default" ? "mig305_cost" : "mig305_cost_long"));
        UpgradeRehearsal.RunStaged(old, UpgradeRehearsal.StageBefore(Mig305, work));
        var oldSuperuser = Unpooled(new NpgsqlConnectionStringBuilder(Db.SuperuserConnectionString)
        {
            Database = new NpgsqlConnectionStringBuilder(old).Database,
        }.ConnectionString);

        var copy = Stopwatch.StartNew();
        await using (var from = new NpgsqlConnection(Unpooled(Db.ServiceConnectionString)))
        await using (var to = new NpgsqlConnection(oldSuperuser))
        {
            await from.OpenAsync();
            await to.OpenAsync();
            // A dump's data loads before its triggers and foreign keys exist; the
            // replica role skips both, so the rows arrive as they were, in any order.
            await ExecAsync(to, "SET session_replication_role = replica;");
            foreach (var table in Copied)
            {
                var where = table switch
                {
                    "users" => $"t.id = '{ledger.UserId}'",
                    "ledgers" => $"t.id = '{ledgerId}'",
                    _ => $"t.ledger_id = '{ledgerId}'",
                };
                await CopyAsync(from, to, table, where, await OutsideReferencesAsync(to, table));
            }
            await ExecAsync(to, OldShapeSql(ledgerId));
            await ExecAsync(to, "SET session_replication_role = origin;");
            // The shaping rewrote a share of the headers; autovacuum would have cleared
            // the dead rows and refreshed the statistics on a live install.
            await ExecAsync(to, $"VACUUM (ANALYZE) {string.Join(", ", Copied)};");
        }
        copy.Stop();

        var counts = await CountsAsync(old);
        Print($"{shape}: seed={seeded.Elapsed.TotalSeconds:F1}s copy+shape={copy.Elapsed.TotalSeconds:F1}s {counts}");
        var kinds = await ScalarAsync(oldSuperuser, """
            SELECT string_agg(format('[%s]=%s(kept %s)', label, n, kept), ' ' ORDER BY label)
              FROM (SELECT label, count(*) AS n, count(*) FILTER (WHERE keep) AS kept
                      FROM cost305.headers GROUP BY label) k
            """);
        var originalKinds = await ScalarAsync(oldSuperuser, """
            SELECT format('kept=%s cleared=%s', count(*) FILTER (WHERE keep),
                          count(*) FILTER (WHERE NOT keep AND tx IS NOT NULL))
              FROM cost305.originals
            """);
        Print($"{shape}: header kinds {kinds}");
        Print($"{shape}: originals expected {originalKinds}");

        // ---- The shaping is what it says -----------------------------------------
        Assert.Equal("0", await ScalarAsync(old, "SELECT count(*)::text FROM txn_headers WHERE transacted_at IS NULL"));
        Assert.Equal(await ScalarAsync(old, "SELECT count(*)::text FROM txn_headers"),
            await ScalarAsync(oldSuperuser, "SELECT count(*)::text FROM cost305.headers"));
        foreach (var kind in KeptKinds.Concat(ClearedOnAnotherDay).Append("same day, another time"))
            Assert.True(await ScalarAsync(oldSuperuser, $"SELECT count(*)::text FROM cost305.headers WHERE label = '{kind}'") != "0",
                $"no header was shaped as '{kind}'");
        Assert.Equal("0", await ScalarAsync(oldSuperuser,
            $"SELECT count(*)::text FROM cost305.headers WHERE label IN ({InList(KeptKinds)}) AND NOT keep"));
        Assert.Equal("0", await ScalarAsync(oldSuperuser,
            $"SELECT count(*)::text FROM cost305.headers WHERE label NOT IN ({InList(KeptKinds)}, 'as seeded') AND keep"));
        // The cleared kinds hold a value on another day, so the same-day rule alone
        // would keep them.
        Assert.Equal("0", await ScalarAsync(oldSuperuser, $"""
            SELECT count(*)::text FROM cost305.headers
             WHERE label IN ({InList(ClearedOnAnotherDay)})
               AND (tx AT TIME ZONE 'UTC')::date = (posted AT TIME ZONE 'UTC')::date
            """));
        // A midnight save differs from the captured settlement instant in its time of day,
        // or it would be the same shape as "accepted unchanged".
        Assert.NotEqual("0", await ScalarAsync(oldSuperuser, """
            SELECT count(*)::text FROM cost305.headers e
              JOIN txn_headers h ON h.id = e.header_id
              JOIN txn_header_originals o ON o.header_id = e.header_id
             WHERE e.label = 'ofx, saved at midnight' AND h.transacted_at <> o.transacted_at
            """));
        Assert.NotEqual("0", await ScalarAsync(oldSuperuser,
            "SELECT count(*)::text FROM cost305.originals WHERE keep"));
        Assert.NotEqual("0", await ScalarAsync(oldSuperuser,
            "SELECT count(*)::text FROM cost305.originals WHERE NOT keep AND tx IS NOT NULL"));

        var before = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (table, sql) in Figures) before[table] = await ScalarAsync(old, sql);

        // The script alone, on one backend, as the runner sends it.
        var script = await File.ReadAllTextAsync(Path.Combine(MigrationsDirectoryLocator.Locate(AppContext.BaseDirectory), Mig305));
        var notices = new List<string>();
        var (seconds, rise) = await MeasureAsync(old, async connection =>
        {
            connection.Notice += (_, e) => { lock (notices) notices.Add(e.Notice.MessageText); };
            await using var command = new NpgsqlCommand(script, connection) { CommandTimeout = RunnerTimeoutSeconds };
            await command.ExecuteNonQueryAsync();
        });
        Print($"{shape}: script={seconds:F1}s peak backend rss-anon rise={rise}kB (runner timeout {RunnerTimeoutSeconds}s)");

        var notice = notices.Select(n => ClearedNotice().Match(n)).SingleOrDefault(m => m.Success)
            ?? throw new Xunit.Sdk.XunitException("305 raised no count of what it cleared: " + string.Join(" | ", notices));
        Print($"{shape}: cleared headers={notice.Groups[1].Value} originals={notice.Groups[2].Value}");

        // ---- The column ----------------------------------------------------------
        Assert.Equal("YES", await ScalarAsync(old, """
            SELECT is_nullable FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'txn_headers' AND column_name = 'transacted_at'
            """));

        // ---- No tax date is left on its posted UTC day ------------------------------
        Assert.Equal("0", await ScalarAsync(old, """
            SELECT count(*)::text FROM txn_headers
             WHERE (transacted_at AT TIME ZONE 'UTC')::date = (posted_at AT TIME ZONE 'UTC')::date
            """));
        Assert.Equal("0", await ScalarAsync(old, """
            SELECT count(*)::text FROM txn_header_originals
             WHERE (transacted_at AT TIME ZONE 'UTC')::date = (posted_at AT TIME ZONE 'UTC')::date
            """));

        // ---- Every header is kept or cleared, as it was shaped ----------------------
        Assert.Equal("0", await ScalarAsync(oldSuperuser, """
            SELECT count(*)::text FROM cost305.headers e LEFT JOIN txn_headers h ON h.id = e.header_id
             WHERE h.id IS NULL OR (e.keep AND h.transacted_at IS DISTINCT FROM e.tx)
            """));
        Assert.Equal("0", await ScalarAsync(oldSuperuser, """
            SELECT count(*)::text FROM cost305.headers e JOIN txn_headers h ON h.id = e.header_id
             WHERE NOT e.keep AND h.transacted_at IS NOT NULL
            """));
        Assert.Equal("0", await ScalarAsync(oldSuperuser, """
            SELECT count(*)::text FROM cost305.originals e LEFT JOIN txn_header_originals o ON o.header_id = e.header_id
             WHERE o.header_id IS NULL
                OR (e.keep AND o.transacted_at IS DISTINCT FROM e.tx)
                OR (NOT e.keep AND o.transacted_at IS NOT NULL)
            """));
        Assert.Equal(await ScalarAsync(oldSuperuser, "SELECT count(*)::text FROM cost305.headers WHERE NOT keep"),
            notice.Groups[1].Value);
        Assert.Equal(await ScalarAsync(oldSuperuser, "SELECT count(*)::text FROM cost305.originals WHERE NOT keep AND tx IS NOT NULL"),
            notice.Groups[2].Value);

        // ---- Nothing else changed ---------------------------------------------------
        foreach (var (table, sql) in Figures)
            Assert.True(before[table] == await ScalarAsync(old, sql), $"305 changed a column other than transacted_at in {table}");
    }

    private static string InList(IEnumerable<string> values) => string.Join(", ", values.Select(v => $"'{v}'"));

    /// <summary>
    /// The rows the code before 305 wrote, over the copied ledger, each header labelled
    /// with what it was made to be and whether 305 keeps its tax date. A header is picked
    /// by bytes of the md5 of its id. The seed derives its ids from a ledger id minted per
    /// run, so each run shapes a different sample of rows, with the same proportions.
    /// </summary>
    private static string OldShapeSql(Guid ledgerId) => $"""
        CREATE SCHEMA cost305;
        -- The candidates are the live rows: the long-lived shape's own reminder
        -- templates stay as the seed wrote them, so no template is shaped as anything else.
        CREATE TABLE cost305.pick AS
        SELECT x.id AS header_id, get_byte(x.d, 0) AS b0, get_byte(x.d, 1) AS b1,
               get_byte(x.d, 2) AS b2, get_byte(x.d, 3) AS b3
          FROM (SELECT id, decode(md5(id::text), 'hex') AS d FROM txn_headers
                 WHERE ledger_id = '{ledgerId}' AND NOT is_recurring_template) x;
        ALTER TABLE cost305.pick ADD PRIMARY KEY (header_id);
        CREATE TABLE cost305.headers (
            header_id uuid PRIMARY KEY, label text NOT NULL, keep boolean, posted timestamptz, tx timestamptz);
        CREATE TABLE cost305.originals (header_id uuid PRIMARY KEY, keep boolean NOT NULL, tx timestamptz);

        -- A tax date entered on another day, one to five days before the posted date.
        UPDATE txn_headers h SET transacted_at = h.posted_at - make_interval(days => 1 + p.b3 % 5)
          FROM cost305.pick p WHERE p.header_id = h.id AND p.b0 % 8 = 1;
        INSERT INTO cost305.headers (header_id, label)
        SELECT header_id, 'distinct day' FROM cost305.pick WHERE b0 % 8 = 1;

        -- A feed date on the posted UTC day, at another time.
        UPDATE txn_headers h SET transacted_at = date_trunc('day', h.posted_at, 'UTC') + interval '23 hours 59 minutes'
          FROM cost305.pick p WHERE p.header_id = h.id AND p.b0 % 8 = 2;
        INSERT INTO cost305.headers (header_id, label)
        SELECT header_id, 'same day, another time' FROM cost305.pick WHERE b0 % 8 = 2;

        -- An OFX investment trade as the OFX file provider wrote it: the settlement date,
        -- two days after the trade, stored as the tax date.
        UPDATE txn_headers h
           SET origin = 'file_import', provider_key = 'ofx', external_id = 'ofx-' || h.id::text,
               import_source = NULL, ingest_action_hint = CASE WHEN p.b3 % 2 = 0 THEN 'buy' ELSE 'sell' END,
               transacted_at = h.posted_at + interval '2 days'
          FROM cost305.pick p WHERE p.header_id = h.id AND p.b2 % 40 = 0;
        INSERT INTO cost305.headers (header_id, label)
        SELECT header_id, 'ofx, not edited' FROM cost305.pick WHERE b2 % 40 = 0
        ON CONFLICT (header_id) DO UPDATE SET label = EXCLUDED.label;

        -- An originals row on every fourth header, captured from the header as it stood
        -- by a first edit a day after the row posted.
        INSERT INTO txn_header_originals
            (header_id, ledger_id, payee, memo, posted_at, transacted_at, check_number, captured_at)
        SELECT h.id, h.ledger_id, h.payee, h.memo, h.posted_at, h.transacted_at, h.check_number,
               h.posted_at + interval '1 day'
          FROM txn_headers h JOIN cost305.pick p ON p.header_id = h.id
         WHERE p.b1 % 4 = 0
        ON CONFLICT DO NOTHING;

        -- An OFX trade edited after capture: the user's own tax date on another day, or a
        -- save that kept the settlement day but stored it as midnight UTC; the rest were
        -- accepted with the settlement date as it was.
        UPDATE txn_headers h
           SET transacted_at = CASE WHEN p.b3 % 3 = 0 THEN h.posted_at - interval '1 day'
                                    ELSE date_trunc('day', h.transacted_at, 'UTC') END
          FROM cost305.pick p, txn_header_originals o
         WHERE p.header_id = h.id AND o.header_id = h.id AND p.b2 % 40 = 0 AND p.b3 % 3 IN (0, 1);
        UPDATE cost305.headers e
           SET label = CASE p.b3 % 3 WHEN 0 THEN 'ofx, edited' WHEN 1 THEN 'ofx, saved at midnight'
                                     ELSE 'ofx, accepted unchanged' END
          FROM cost305.pick p, txn_header_originals o
         WHERE p.header_id = e.header_id AND o.header_id = e.header_id AND e.label = 'ofx, not edited';

        -- A merge that moved the posted date three days on, after the originals were
        -- captured, and left the tax date where it was: on a header whose captured tax
        -- date was the posted day, the old posted day's stand-in.
        UPDATE txn_headers h SET posted_at = h.posted_at + interval '3 days'
          FROM cost305.pick p, txn_header_originals o
         WHERE p.header_id = h.id AND o.header_id = h.id AND p.b3 % 10 = 0 AND p.b2 % 40 <> 0;
        INSERT INTO cost305.headers (header_id, label)
        SELECT p.header_id, 'stand-in'
          FROM cost305.pick p JOIN txn_header_originals o ON o.header_id = p.header_id
         WHERE p.b3 % 10 = 0 AND p.b2 % 40 <> 0
        ON CONFLICT (header_id) DO UPDATE
           SET label = CASE WHEN cost305.headers.label = 'distinct day' THEN 'moved, distinct day' ELSE 'stand-in' END;

        -- A reminder template holding a tax date on another day.
        UPDATE txn_headers h SET is_recurring_template = true, transacted_at = h.posted_at - interval '7 days'
          FROM cost305.pick p WHERE p.header_id = h.id AND p.b2 % 40 = 1;
        INSERT INTO cost305.headers (header_id, label)
        SELECT header_id, 'template' FROM cost305.pick WHERE b2 % 40 = 1
        ON CONFLICT (header_id) DO UPDATE SET label = EXCLUDED.label;

        -- Every other header as the seed left it.
        INSERT INTO cost305.headers (header_id, label)
        SELECT id, 'as seeded' FROM txn_headers
        ON CONFLICT DO NOTHING;

        -- What 305 must leave: a tax date on another day is kept unless it is a
        -- template's, a stand-in or an OFX settlement date; an originals row keeps one on
        -- another day than its own posted date, unless its header is an OFX trade.
        UPDATE cost305.headers e
           SET posted = h.posted_at, tx = h.transacted_at,
               keep = (h.transacted_at AT TIME ZONE 'UTC')::date <> (h.posted_at AT TIME ZONE 'UTC')::date
                      AND NOT h.is_recurring_template
                      AND e.label NOT IN ({InList(ClearedOnAnotherDay)})
          FROM txn_headers h WHERE h.id = e.header_id;
        INSERT INTO cost305.originals (header_id, keep, tx)
        SELECT o.header_id,
               o.transacted_at IS NOT NULL
               AND (o.transacted_at AT TIME ZONE 'UTC')::date <> (o.posted_at AT TIME ZONE 'UTC')::date
               AND e.label NOT LIKE 'ofx%',
               o.transacted_at
          FROM txn_header_originals o JOIN cost305.headers e ON e.header_id = o.header_id;
        """;

    /// <summary>The nullable columns of <paramref name="table"/> whose foreign key names a
    /// table not copied: a header's import run or series, a row's folder, and the like.</summary>
    private static async Task<string[]> OutsideReferencesAsync(NpgsqlConnection to, string table)
    {
        await using var command = new NpgsqlCommand("""
            SELECT DISTINCT a.attname
              FROM pg_constraint c
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
             WHERE c.contype = 'f' AND c.conrelid = ('public.' || @t)::regclass
               AND NOT (c.confrelid::regclass::text = ANY (@copied))
               AND NOT a.attnotnull
            """, to);
        command.Parameters.AddWithValue("t", table);
        command.Parameters.AddWithValue("copied", Copied);
        await using var reader = await command.ExecuteReaderAsync();
        var columns = new List<string>();
        while (await reader.ReadAsync()) columns.Add(reader.GetString(0));
        return [.. columns];
    }

    private static async Task<string> CountsAsync(string cs)
    {
        var parts = new List<string>();
        foreach (var table in new[] { "txn_headers", "txn_header_originals", "txn_legs" })
            parts.Add($"{table}={await ScalarAsync(cs, $"SELECT count(*)::text FROM {table}")}");
        parts.Add($"templates={await ScalarAsync(cs, "SELECT count(*)::text FROM txn_headers WHERE is_recurring_template")}");
        return string.Join(' ', parts);
    }

    /// <summary>
    /// Run <paramref name="work"/> on a connection of its own and sample, until it ends,
    /// the private resident memory of every backend of the database; the result is the
    /// largest rise of any backend over the first figure seen for it. The measured
    /// backend's first figure is read before the work is sent, so it holds none of the
    /// work's memory; the sampler's own connect would otherwise let the work start first.
    /// </summary>
    private async Task<(double Seconds, long PeakRiseKb)> MeasureAsync(string cs, Func<NpgsqlConnection, Task> work)
    {
        var database = new NpgsqlConnectionStringBuilder(cs).Database!;
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        using var stop = new CancellationTokenSource();
        var baselineRead = new TaskCompletionSource<long>(TaskCreationOptions.RunContinuationsAsynchronously);
        var sampler = SampleAsync(database, connection.ProcessID, baselineRead, stop.Token);
        long baselineReadBy;
        try { baselineReadBy = await baselineRead.Task.WaitAsync(TimeSpan.FromSeconds(60)); }
        catch (TimeoutException) { await stop.CancelAsync(); throw; }
        var sentAt = Stopwatch.GetTimestamp();
        var watch = Stopwatch.StartNew();
        await work(connection);
        watch.Stop();
        await stop.CancelAsync();
        var rise = await sampler;
        Assert.True(baselineReadBy <= sentAt, "the measured backend's baseline was read after the work was sent");
        return (watch.Elapsed.TotalSeconds, rise);
    }

    /// <summary>Sample until <paramref name="stop"/>; <paramref name="baselineRead"/> gets
    /// the timestamp by which <paramref name="measured"/>'s first figure was in hand.</summary>
    private async Task<long> SampleAsync(
        string database, int measured, TaskCompletionSource<long> baselineRead, CancellationToken stop)
    {
        try
        {
            return await SampleLoopAsync(database, measured, baselineRead, stop);
        }
        catch (Exception e)
        {
            baselineRead.TrySetException(e);
            throw;
        }
    }

    private async Task<long> SampleLoopAsync(
        string database, int measured, TaskCompletionSource<long> baselineRead, CancellationToken stop)
    {
        await using var connection = new NpgsqlConnection(Unpooled(Db.SuperuserConnectionString));
        await connection.OpenAsync(CancellationToken.None);
        var baseline = new Dictionary<int, long>();
        long rise = 0;
        while (!stop.IsCancellationRequested)
        {
            await using (var command = new NpgsqlCommand("""
                SELECT a.pid, pg_read_file('/proc/' || a.pid || '/status')
                  FROM pg_stat_activity a
                 WHERE a.datname = @d AND a.backend_type = 'client backend'
                """, connection))
            {
                command.Parameters.AddWithValue("d", database);
                await using var reader = await command.ExecuteReaderAsync(CancellationToken.None);
                while (await reader.ReadAsync(CancellationToken.None))
                {
                    var pid = reader.GetInt32(0);
                    string status;
                    try { status = reader.GetString(1); }
                    catch (InvalidCastException) { continue; }
                    var anon = Parse(status);
                    if (!baseline.TryGetValue(pid, out var first)) baseline[pid] = first = anon;
                    rise = Math.Max(rise, anon - first);
                }
            }
            if (baseline.ContainsKey(measured)) baselineRead.TrySetResult(Stopwatch.GetTimestamp());
            try { await Task.Delay(5, stop); } catch (OperationCanceledException) { }
        }
        return rise;
    }

    private static long Parse(string status)
    {
        var line = status.Split('\n').FirstOrDefault(l => l.StartsWith("RssAnon:", StringComparison.Ordinal));
        return line is null ? 0 : long.Parse(line["RssAnon:".Length..].Trim().Split(' ')[0], CultureInfo.InvariantCulture);
    }

    /// <summary>Rows of <paramref name="table"/> copied whole through their JSON, in batches.
    /// A column the staged schema does not have yet is left behind by the record type.</summary>
    private static async Task CopyAsync(NpgsqlConnection from, NpgsqlConnection to, string table, string where, string[] dropped)
    {
        var strip = string.Concat(dropped.Select(d => $" - '{d}'"));
        // Before migration 305 txn_headers.transacted_at is NOT NULL and "not entered"
        // is the posted date; a seed row written in the current shape (NULL) is
        // translated to that, as the old app would have stored it.
        var row = table == "txn_headers"
            ? "jsonb_set(to_jsonb(t), '{transacted_at}', to_jsonb(COALESCE(t.transacted_at, t.posted_at)))"
            : "to_jsonb(t)";
        await using var read = new NpgsqlCommand(
            $"SELECT {row}{strip} FROM {table} t WHERE {where}", from) { CommandTimeout = 1800 };
        await using var reader = await read.ExecuteReaderAsync();
        var rows = new List<string>();
        while (await reader.ReadAsync()) rows.Add(reader.GetString(0));
        await reader.DisposeAsync();
        foreach (var batch in rows.Chunk(5000))
        {
            await using var insert = new NpgsqlCommand(
                $"INSERT INTO {table} SELECT * FROM jsonb_populate_recordset(NULL::{table}, @j::jsonb)", to) { CommandTimeout = 1800 };
            insert.Parameters.AddWithValue("j", "[" + string.Join(",", batch) + "]");
            await insert.ExecuteNonQueryAsync();
        }
    }

    private static async Task<string> ScalarAsync(string cs, string sql)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection) { CommandTimeout = 1800 };
        return Convert.ToString(await command.ExecuteScalarAsync(), CultureInfo.InvariantCulture) ?? "";
    }

    private static async Task ExecAsync(NpgsqlConnection connection, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection) { CommandTimeout = 1800 };
        await command.ExecuteNonQueryAsync();
    }

    private static string Unpooled(string connectionString) =>
        new NpgsqlConnectionStringBuilder(connectionString) { Pooling = false, CommandTimeout = 1800 }.ConnectionString;
}
