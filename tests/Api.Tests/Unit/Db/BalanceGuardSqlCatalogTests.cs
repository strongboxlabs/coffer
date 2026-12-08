using System.Text.RegularExpressions;

namespace Coffer.Api.Tests.Unit.Db;

/// <summary>
/// The SQL side of the balance guard's catalog (ADR-0119): every database function the app
/// maps, every live trigger, and every migration from <see cref="FirstGuardedMigration"/> on is
/// classified by the frame columns it writes (a leg's header, account, posting, amount,
/// security and shares; a header's date and hidden, merged and pending flags; a cleared
/// status), following the functions it calls. One that writes any of them unlisted fails, as
/// does a listed one that no longer does.
/// </summary>
/// <remarks>
/// <para>A migration commits on its own, so no runtime guard can stop it. A migration may
/// write transaction money only when it is listed here with its reason and the upgrade
/// rehearsal that asserts its effect; old bad data is fixed instead through a consistency
/// finding and its guarded repair. The migrations before <see cref="FirstGuardedMigration"/>
/// shipped before the guard: an install older than 0.128.0, the last release one of them
/// arrived in, is refused an upgrade (<c>MigrationRunner</c>, ADR-0119).</para>
/// <para>Read from the migrations' text, comments stripped: a function is its last
/// definition; a trigger lives until dropped, or until its table is. Crude on purpose, with
/// floors so a parser that stopped matching cannot pass on less.</para>
/// </remarks>
public sealed class BalanceGuardSqlCatalogTests
{
    /// <summary>The first migration written under the guard's rule.</summary>
    private const int FirstGuardedMigration = Coffer.Api.Migrations.MigrationRunner.FirstGuardedMigration;

    private static readonly Dictionary<string, string[]> Frame = new(StringComparer.Ordinal)
    {
        ["txn_legs"] = ["header_id", "account_id", "posting_index", "amount", "security_id", "quantity"],
        ["txn_headers"] = ["posted_at", "is_hidden", "is_merged_into", "is_pending"],
        ["txn_leg_recon"] = ["status"],
    };

    /// <summary>The columns the FIFO walk and the Transfer lots rule read beyond the frame
    /// (ADR-0119 D13): a leg's role (a fee folds into basis) and carried lot, a header's
    /// action (a transfer sorts last) and template flag, a brokerage's trade-commission flag,
    /// a holdings account's currency and its brokerage's link, and a security's splits. A
    /// writer of one changes what a later transfer should hold, and takes the later
    /// transfers' step in the app (<c>LaterTransfersCatalogTests</c>); in the database it is
    /// listed here.</summary>
    private static readonly Dictionary<string, string[]> WalkInputs = new(StringComparer.Ordinal)
    {
        ["txn_legs"] = ["posting_role", "carried_acquired_at", "carried_unit_cost"],
        ["txn_headers"] = ["action", "is_recurring_template"],
        ["accounts"] = ["is_trade_commission", "currency_code", "holdings_account_id"],
        ["security_splits"] = ["security_id", "split_at", "ratio"],
    };

    /// <summary>Mapped functions and trigger functions that write a walk input, and why no
    /// later transfer needs re-planning.</summary>
    private static readonly Dictionary<string, string> WalkFunctionsListed = new(StringComparer.Ordinal)
    {
        ["ledger_delete"] = "the whole ledger goes, its transfers with it",
        ["ledger_snapshot_restore"] =
            "a ledger restored whole, each transfer as it was captured: the Transfer lots finding lists one out of step then",
        ["ledger_snapshot_restore_stored"] =
            "a ledger restored whole, each transfer as it was captured: the Transfer lots finding lists one out of step then",
    };

    /// <summary>Migrations from <see cref="FirstGuardedMigration"/> on that write a walk
    /// input as they run, and why.</summary>
    private static readonly Dictionary<int, string> WalkMigrationsListed = new()
    {
        [309] = "backfills each arriving leg's carried lot from the lots stored then, failing closed; it defines the carried "
            + "lot the walk reads from then on, and the Transfer lots finding lists any transfer left out of step",
    };

    /// <summary>Mapped functions and trigger functions that write frame columns, and why
    /// that is safe.</summary>
    private static readonly Dictionary<string, string> FunctionsListed = new(StringComparer.Ordinal)
    {
        ["ledger_delete"] = "the whole ledger goes, its transactions with it: nothing is left to compare",
        ["ledger_snapshot_restore"] =
            "a ledger restored whole from its snapshot; the restore compares it with the digest taken at capture",
        ["ledger_snapshot_restore_stored"] =
            "a ledger restored whole from a stored snapshot; the restore compares it with the digest taken at capture",
    };

    /// <summary>Migrations from <see cref="FirstGuardedMigration"/> on that write frame
    /// columns as they run: the reason, and the rehearsal test class that asserts the
    /// effect on an existing install.</summary>
    private static readonly Dictionary<int, (string Reason, string Rehearsal)> MigrationsListed = [];

    [Fact]
    public void Every_mapped_function_and_live_trigger_that_writes_a_frame_column_is_listed()
    {
        var schema = Schema.Read(Frame);
        Assert.True(schema.Functions.Count >= 100, $"{schema.Functions.Count} functions parsed; the parser has stopped matching.");
        var mapped = Regex.Matches(File.ReadAllText(Path.Combine(RepoRoot(), "src", "Api", "Db", "AppDbContext.cs")),
                @"HasName\(""(\w+)""\)")
            .Select(m => m.Groups[1].Value).ToHashSet(StringComparer.Ordinal);
        Assert.True(mapped.Count >= 40, $"{mapped.Count} mapped functions; the scan has stopped matching.");
        var undefined = mapped.Where(n => !schema.Functions.ContainsKey(n)).ToList();
        Assert.True(undefined.Count == 0, "Mapped, but no migration defines them: " + string.Join(", ", undefined));

        var reached = mapped.Concat(schema.Triggers.Values).ToHashSet(StringComparer.Ordinal);
        var writing = reached
            .Select(n => (Name: n, Writes: schema.Closure(n)))
            .Where(f => f.Writes.Count > 0)
            .ToDictionary(f => f.Name, f => f.Writes, StringComparer.Ordinal);
        // The floor: the ledger delete writes legs and headers, and the scan must see it.
        Assert.Contains("ledger_delete", writing.Keys);

        var unlisted = writing.Keys.Where(n => !FunctionsListed.ContainsKey(n)).Order(StringComparer.Ordinal)
            .Select(n => $"{n}: {string.Join("; ", writing[n])}").ToList();
        var stale = FunctionsListed.Keys.Where(n => !writing.ContainsKey(n)).Order(StringComparer.Ordinal).ToList();
        Assert.True(unlisted.Count == 0 && stale.Count == 0,
            (unlisted.Count == 0 ? "" : "These write a transaction's frame columns and are not listed:\n  " + string.Join("\n  ", unlisted) + "\n")
            + (stale.Count == 0 ? "" : "Listed, but no longer mapped or writing a frame column:\n  " + string.Join("\n  ", stale)));
    }

    /// <summary>The migrations that shipped before the guard, by name, pinned: every other
    /// file is scanned, whatever its number, so one numbered below
    /// <see cref="FirstGuardedMigration"/> that lands later (a branch that took its number
    /// earlier) is scanned too.</summary>
    private static HashSet<string> PreGuardMigrations() =>
        File.ReadAllLines(Path.Combine(RepoRoot(), "tests", "Api.Tests", "Unit", "Db", "pre-guard-migrations.txt"))
            .Select(l => l.Trim()).Where(l => l.Length > 0).ToHashSet(StringComparer.Ordinal);

    [Fact]
    public void Every_function_trigger_and_migration_that_writes_a_walk_input_is_listed()
    {
        var schema = Schema.Read(WalkInputs);
        var mapped = Regex.Matches(File.ReadAllText(Path.Combine(RepoRoot(), "src", "Api", "Db", "AppDbContext.cs")),
                @"HasName\(""(\w+)""\)")
            .Select(m => m.Groups[1].Value).ToHashSet(StringComparer.Ordinal);
        var writing = mapped.Concat(schema.Triggers.Values).ToHashSet(StringComparer.Ordinal)
            .Select(n => (Name: n, Writes: schema.Closure(n)))
            .Where(f => f.Writes.Count > 0)
            .ToDictionary(f => f.Name, f => f.Writes, StringComparer.Ordinal);
        // The floor: the snapshot restore writes splits and roles, and the scan must see it.
        Assert.Contains("ledger_snapshot_restore", writing.Keys);
        var unlisted = writing.Keys.Where(n => !WalkFunctionsListed.ContainsKey(n)).Order(StringComparer.Ordinal)
            .Select(n => $"{n}: {string.Join("; ", writing[n])}").ToList();
        var stale = WalkFunctionsListed.Keys.Where(n => !writing.ContainsKey(n)).Order(StringComparer.Ordinal).ToList();

        var preGuard = PreGuardMigrations();
        var migrations = schema.Migrations
            .Where(m => !preGuard.Contains(m.Name))
            .Select(m => (m.Number, Writes: schema.RunTimeWrites(m)))
            .Where(m => m.Writes.Count > 0)
            .ToDictionary(m => m.Number, m => m.Writes);
        unlisted.AddRange(migrations.Keys.Where(n => !WalkMigrationsListed.ContainsKey(n)).Order()
            .Select(n => $"migration {n}: {string.Join("; ", migrations[n])}"));
        stale.AddRange(WalkMigrationsListed.Keys.Where(n => !migrations.ContainsKey(n)).Select(n => $"migration {n}"));
        Assert.True(unlisted.Count == 0 && stale.Count == 0,
            (unlisted.Count == 0 ? "" : "These write a column the walk reads and are not listed:\n  " + string.Join("\n  ", unlisted) + "\n")
            + (stale.Count == 0 ? "" : "Listed, but no longer writing one:\n  " + string.Join("\n  ", stale)));
    }

    [Fact]
    public void A_migration_writes_transaction_money_only_when_listed_with_its_rehearsal()
    {
        var schema = Schema.Read(Frame);
        Assert.True(schema.Migrations.Count >= 280, $"{schema.Migrations.Count} migrations read; the scan has stopped matching.");
        var preGuard = PreGuardMigrations();
        Assert.True(preGuard.Count >= 280, $"{preGuard.Count} pinned pre-guard migrations; the list has been cut.");
        var names = schema.Migrations.Select(m => m.Name).ToHashSet(StringComparer.Ordinal);
        var gone = preGuard.Where(n => !names.Contains(n)).Order(StringComparer.Ordinal).ToList();
        Assert.True(gone.Count == 0, "Pinned as shipped before the guard, but no such migration: " + string.Join(", ", gone));
        Assert.True(preGuard.All(n => int.Parse(n[..n.IndexOf('_', StringComparison.Ordinal)], System.Globalization.CultureInfo.InvariantCulture) < FirstGuardedMigration),
            "The pre-guard list names a migration from the guard on.");

        var writing = schema.Migrations
            .Where(m => !preGuard.Contains(m.Name))
            .Select(m => (m.Number, Writes: schema.RunTimeWrites(m)))
            .Where(m => m.Writes.Count > 0)
            .ToDictionary(m => m.Number, m => m.Writes);

        var unlisted = writing.Keys.Where(n => !MigrationsListed.ContainsKey(n)).Order()
            .Select(n => $"{n}: {string.Join("; ", writing[n])}").ToList();
        var stale = MigrationsListed.Keys.Where(n => !writing.ContainsKey(n)).Order().ToList();
        Assert.True(unlisted.Count == 0 && stale.Count == 0,
            (unlisted.Count == 0 ? "" : "These migrations write transaction money as they run and are not listed "
                + "(fix old data through a consistency finding and its guarded repair instead):\n  " + string.Join("\n  ", unlisted) + "\n")
            + (stale.Count == 0 ? "" : "Listed, but no longer writing:\n  " + string.Join(", ", stale)));

        var tests = Directory.EnumerateFiles(Path.Combine(RepoRoot(), "tests", "Api.Tests"), "*.cs", SearchOption.AllDirectories)
            .Select(File.ReadAllText).ToList();
        foreach (var (number, (_, rehearsal)) in MigrationsListed)
            Assert.True(tests.Any(t => Regex.IsMatch(t, $@"\bclass\s+{rehearsal}\b")),
                $"Migration {number} names the rehearsal {rehearsal}, which no test defines.");
    }

    [Fact]
    public void The_scan_sees_a_migration_that_writes_an_amount()
    {
        // The scan can fail: a migration-time update of a leg's amount, through a DO block
        // and through a function it calls, is seen; a function's body that is only defined is
        // not, nor is a column outside the frame.
        var schema = Schema.Parse(Frame, [
            (1, "1_a.sql", "CREATE FUNCTION f_move() RETURNS void LANGUAGE plpgsql AS $$ BEGIN UPDATE txn_legs SET amount = 0; END $$;"),
            (2, "2_a.sql", "GRANT EXECUTE ON FUNCTION f_move() TO coffer_app; UPDATE txn_legs SET header_total_postings = 2;"),
            (3, "3_a.sql", "SELECT f_move();"),
            (4, "4_a.sql", "DO $$ BEGIN UPDATE txn_headers h SET is_hidden = true WHERE h.id IS NULL; END $$;"),
            // The repo's usual data migration: DECLARE first, the write after a semicolon.
            (5, "5_a.sql", "DO $x$ DECLARE n int; BEGIN SELECT count(*) INTO n FROM txn_legs; IF n > 0 THEN UPDATE txn_legs SET amount = amount; END IF; END $x$;"),
            (6, "6_a.sql", "DO $x$ DECLARE r record; BEGIN FOR r IN SELECT id FROM txn_headers LOOP PERFORM f_move(); END LOOP; END $x$;"),
        ]);
        Assert.Empty(schema.RunTimeWrites(schema.Migrations[0]));
        Assert.Empty(schema.RunTimeWrites(schema.Migrations[1]));
        Assert.NotEmpty(schema.RunTimeWrites(schema.Migrations[2]));
        Assert.NotEmpty(schema.RunTimeWrites(schema.Migrations[3]));
        Assert.NotEmpty(schema.RunTimeWrites(schema.Migrations[4]));
        Assert.NotEmpty(schema.RunTimeWrites(schema.Migrations[5]));
    }

    /// <summary>The migrations, read as text.</summary>
    private sealed class Schema
    {
        public required List<(int Number, string Name, string RunTime)> Migrations { get; init; }
        public required Dictionary<string, string> Functions { get; init; }
        /// <summary>Live triggers, "name@table", to their function.</summary>
        public required Dictionary<string, string> Triggers { get; init; }

        /// <summary>The columns, by table, whose writes the scan reports.</summary>
        public required Dictionary<string, string[]> Columns { get; init; }

        private readonly Dictionary<string, IReadOnlyList<string>> _closures = new(StringComparer.Ordinal);

        public static Schema Read(Dictionary<string, string[]> columns)
        {
            var dir = Path.Combine(RepoRoot(), "db", "migrations");
            var files = Directory.EnumerateFiles(dir, "*.sql")
                .Select(p => (Path: p, Match: Regex.Match(Path.GetFileName(p), @"^(\d+)_")))
                .Where(f => f.Match.Success)
                .Select(f => (int.Parse(f.Match.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture),
                              Path.GetFileName(f.Path), File.ReadAllText(f.Path)))
                .OrderBy(f => f.Item1).ThenBy(f => f.Item2, StringComparer.Ordinal)
                .ToList();
            return Parse(columns, files);
        }

        public static Schema Parse(Dictionary<string, string[]> columns, IReadOnlyList<(int Number, string Name, string Sql)> files)
        {
            var functions = new Dictionary<string, (int File, string Body)>(StringComparer.Ordinal);
            var triggers = new Dictionary<string, string>(StringComparer.Ordinal);
            var migrations = new List<(int, string, string)>();
            foreach (var (number, fileName, raw) in files)
            {
                var sql = Regex.Replace(raw, @"--[^\n]*", "");
                var runTime = new System.Text.StringBuilder();
                var at = 0;
                foreach (Match create in Regex.Matches(sql, @"CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\(", RegexOptions.IgnoreCase))
                {
                    if (create.Index < at) continue;
                    var tag = Regex.Match(sql[create.Index..], @"\bAS\s+(\$[A-Za-z_]*\$)", RegexOptions.IgnoreCase);
                    if (!tag.Success) continue;
                    var bodyStart = create.Index + tag.Index + tag.Length;
                    var bodyEnd = sql.IndexOf(tag.Groups[1].Value, bodyStart, StringComparison.Ordinal);
                    if (bodyEnd < 0) continue;
                    functions[create.Groups[1].Value.ToLowerInvariant()] = (number, sql[bodyStart..bodyEnd]);
                    runTime.Append(sql, at, create.Index - at);
                    at = bodyEnd + tag.Groups[1].Value.Length;
                }
                runTime.Append(sql, at, sql.Length - at);

                foreach (Match drop in Regex.Matches(sql, @"DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?(?:public\.)?(\w+)", RegexOptions.IgnoreCase))
                {
                    var name = drop.Groups[1].Value.ToLowerInvariant();
                    if (functions.TryGetValue(name, out var def) && def.File != number) functions.Remove(name);
                }
                foreach (Match t in Regex.Matches(sql,
                             @"CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+(\w+)[\s\S]*?\bON\s+(?:public\.)?(\w+)[\s\S]*?EXECUTE\s+(?:FUNCTION|PROCEDURE)\s+(?:public\.)?(\w+)\s*\(",
                             RegexOptions.IgnoreCase))
                    triggers[$"{t.Groups[1].Value.ToLowerInvariant()}@{t.Groups[2].Value.ToLowerInvariant()}"] = t.Groups[3].Value.ToLowerInvariant();
                foreach (Match t in Regex.Matches(sql, @"DROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?(\w+)\s+ON\s+(?:public\.)?(\w+)", RegexOptions.IgnoreCase))
                    triggers.Remove($"{t.Groups[1].Value.ToLowerInvariant()}@{t.Groups[2].Value.ToLowerInvariant()}");
                foreach (Match t in Regex.Matches(sql, @"DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?(\w+)", RegexOptions.IgnoreCase))
                {
                    var table = t.Groups[1].Value.ToLowerInvariant();
                    foreach (var key in triggers.Keys.Where(k => k.EndsWith("@" + table, StringComparison.Ordinal)).ToList())
                        triggers.Remove(key);
                }
                migrations.Add((number, fileName, runTime.ToString()));
            }
            return new Schema
            {
                Migrations = migrations,
                Functions = functions.ToDictionary(f => f.Key, f => f.Value.Body, StringComparer.Ordinal),
                Triggers = triggers,
                Columns = columns,
            };
        }

        /// <summary>The frame columns <paramref name="name"/> writes, itself or through a
        /// function it calls.</summary>
        public IReadOnlyList<string> Closure(string name) => Closure(name, new HashSet<string>(StringComparer.Ordinal));

        private IReadOnlyList<string> Closure(string name, HashSet<string> seen)
        {
            if (_closures.TryGetValue(name, out var done)) return done;
            if (!seen.Add(name) || !Functions.TryGetValue(name, out var body)) return [];
            var writes = Writes(body).Select(w => $"{name}: {w}").ToList();
            foreach (var callee in Calls(body).Where(c => c != name))
                writes.AddRange(Closure(callee, seen));
            var result = writes.Distinct().ToList();
            _closures[name] = result;
            return result;
        }

        /// <summary>What a migration writes as it runs: its own statements, DO blocks
        /// included, and the functions its executed statements call. A function it only
        /// defines, grants or comments on does not run.</summary>
        public IReadOnlyList<string> RunTimeWrites((int Number, string Name, string RunTime) migration)
        {
            // A DO block runs whole, its DECLARE section, loops and IFs included: each is
            // read entire, never split at its own semicolons.
            var blocks = new List<string>();
            var rest = Regex.Replace(migration.RunTime, @"\bDO\b[^$;]*?(\$[A-Za-z_]*\$)([\s\S]*?)\1", m =>
            {
                blocks.Add(m.Groups[2].Value);
                return ";";
            }, RegexOptions.IgnoreCase);
            var executed = Regex.Split(rest, @";")
                .Select(s => s.Trim())
                .Where(s => Regex.IsMatch(s, @"^(SELECT|PERFORM|UPDATE|INSERT|DELETE|WITH|CALL|TRUNCATE)\b", RegexOptions.IgnoreCase))
                .Concat(blocks)
                .ToList();
            var text = string.Join(";\n", executed);
            return [.. Writes(text).Concat(Calls(text).SelectMany(c => Closure(c))).Distinct()];
        }

        private IEnumerable<string> Calls(string text) =>
            Functions.Keys.Where(n => Regex.IsMatch(text, $@"\b{n}\s*\(", RegexOptions.IgnoreCase));

        private IEnumerable<string> Writes(string sql)
        {
            var tables = string.Join("|", Columns.Keys);
            foreach (Match update in Regex.Matches(sql,
                         @"\bUPDATE\s+(?:ONLY\s+)?(?:public\.)?(" + tables + @")\b(?:\s+(?:AS\s+)?(?!SET\b)\w+)?\s+SET\s+([\s\S]*?)(?=\bFROM\b|\bWHERE\b|\bRETURNING\b|;|$)",
                         RegexOptions.IgnoreCase))
            {
                var table = update.Groups[1].Value.ToLowerInvariant();
                var columns = Regex.Matches(update.Groups[2].Value, @"(?:^|,)\s*(?:\w+\.)?(\w+)\s*=")
                    .Select(c => c.Groups[1].Value.ToLowerInvariant())
                    .Where(c => Columns[table].Contains(c))
                    .ToList();
                if (columns.Count > 0) yield return $"UPDATE {table} ({string.Join(", ", columns)})";
            }
            // A row added or removed: the transaction tables and the splits, every column of
            // which the scan reads; an account added holds no transfer yet.
            foreach (Match m in Regex.Matches(sql,
                         @"\b(INSERT\s+INTO|DELETE\s+FROM(?:\s+ONLY)?|TRUNCATE(?:\s+TABLE)?)\s+(?:public\.)?(txn_legs|txn_headers|txn_leg_recon|security_splits)\b",
                         RegexOptions.IgnoreCase))
            {
                var table = m.Groups[2].Value.ToLowerInvariant();
                if (!Columns.ContainsKey(table)) continue;
                yield return $"{Regex.Replace(m.Groups[1].Value.ToUpperInvariant(), @"\s+", " ")} {table}";
            }
        }
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Dockerfile"))
                && Directory.Exists(Path.Combine(dir.FullName, "src", "Api")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException($"Could not find the repository root walking up from {AppContext.BaseDirectory}.");
    }
}
