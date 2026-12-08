using Npgsql;

using Coffer.Api.Migrations;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Schema;

/// <summary>
/// This release upgrades an install from 0.128.0 on, and refuses an older one before it
/// runs anything (ADR-0119): an install older than 0.128.0 would run, on its existing
/// transactions and unguarded, migrations that rewrite transaction money. A fresh install
/// runs them on no data.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class OldestUpgradableInstallTests : DatabaseTest
{
    /// <summary>The last migration 0.128.0 shipped, and the one after it.</summary>
    private const string Mig266 = "266_drop_view_notes_columns_and_register_functions.sql";

    public OldestUpgradableInstallTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    [Fact]
    public async Task An_install_older_than_0_128_0_is_refused_and_left_as_it_was()
    {
        var work = Directory.CreateTempSubdirectory("coffer-too-old-").FullName;
        var cs = Db.EmptyDatabaseConnectionString("too_old_refused");
        // As 0.127.x left it: every migration before 266.
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig266, work));
        var before = await JournalAsync(cs);
        Assert.DoesNotContain(Mig266, before);

        var refused = Assert.Throws<MigrationRunner.InstallTooOldException>(() => UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageAll(work)));
        Assert.Equal(MigrationRunner.TooOldMessage, refused.Message);
        Assert.Equal(before, await JournalAsync(cs));
    }

    [Fact]
    public async Task A_backup_older_than_0_128_0_is_refused_at_restore_in_a_restores_own_words()
    {
        var work = Directory.CreateTempSubdirectory("coffer-too-old-backup-").FullName;
        var cs = Db.EmptyDatabaseConnectionString("too_old_backup");
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig266, work));
        var applied = await JournalAsync(cs);
        var before = applied.ToList();

        var refused = Assert.Throws<Coffer.Api.Backup.BackupException>(() => Coffer.Api.Backup.BackupService.BringRestoredDatabaseUpToDate(
            applied, TestDatabaseCluster.ForMigrationRunner(cs), MigrationsDirectoryLocator.Locate(AppContext.BaseDirectory),
            Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance));
        Assert.Contains("Restore it on Coffer 0.145.0", refused.Message, StringComparison.Ordinal);
        Assert.Equal(before, await JournalAsync(cs));
    }

    [Fact]
    public async Task An_install_at_0_128_0_upgrades_to_this_release()
    {
        var work = Directory.CreateTempSubdirectory("coffer-oldest-").FullName;
        var cs = Db.EmptyDatabaseConnectionString("oldest_upgrades");
        // As 0.128.0 left it: every migration through 266.
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig266, work));
        UpgradeRehearsal.Apply(cs, work, Mig266);

        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageAll(work));
        var journal = await JournalAsync(cs);
        Assert.Contains(Directory.GetFiles(MigrationsDirectoryLocator.Locate(AppContext.BaseDirectory), "*.sql")
            .Select(Path.GetFileName).Order(StringComparer.Ordinal).Last(), journal);
    }

    [Theory]
    [InlineData(new[] { "001_a.sql", "266_b.sql", "309_c.sql" }, new string[0], false)]                       // at head
    [InlineData(new[] { "001_a.sql", "266_b.sql", "309_c.sql" }, new[] { "309_c.sql" }, false)]              // from 0.128.0 on
    [InlineData(new[] { "001_a.sql", "266_b.sql", "309_c.sql" }, new[] { "001_a.sql", "266_b.sql", "309_c.sql" }, false)] // fresh
    [InlineData(new[] { "001_a.sql", "266_b.sql", "309_c.sql" }, new[] { "266_b.sql", "309_c.sql" }, true)]  // older than 0.128.0
    [InlineData(new[] { "001_a.sql", "264_b.sql", "266_c.sql" }, new[] { "266_c.sql" }, false)]              // an older release's own upgrade
    public void The_rule_refuses_only_an_install_part_way_before_0_128_0(string[] known, string[] pending, bool refused)
    {
        void Run() => MigrationRunner.RefuseTooOld(
            known.ToHashSet(StringComparer.Ordinal), pending.ToHashSet(StringComparer.Ordinal));
        if (refused) Assert.Throws<MigrationRunner.InstallTooOldException>(Run);
        else Run();
    }

    private static async Task<List<string>> JournalAsync(string cs)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT scriptname FROM public.__schema_migrations ORDER BY scriptname", connection);
        await using var reader = await command.ExecuteReaderAsync();
        var names = new List<string>();
        while (await reader.ReadAsync()) names.Add(Path.GetFileName(reader.GetString(0).Replace('\\', '/')));
        Assert.NotEmpty(names);
        return names;
    }
}
