using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Unit.Infra;

/// <summary>
/// The test-class work queue that lets several test processes split one assembly
/// (<see cref="ClassClaimQueue"/>): the claim is won exactly once, every misconfiguration
/// throws, and a queue file error reaches the caller's failure path instead of escaping.
/// File system only, in a temp directory of its own; no database.
/// </summary>
public sealed class ClassClaimQueueTests : IDisposable
{
    private const string RunId = "run-0001";
    private static readonly DateTimeOffset Instant = new(2026, 1, 2, 3, 4, 5, TimeSpan.Zero);

    private readonly string _dir = Path.Combine(Path.GetTempPath(), "coffer-claim-queue-" + Guid.NewGuid().ToString("N"));

    public ClassClaimQueueTests()
    {
        Directory.CreateDirectory(_dir);
        File.WriteAllText(Path.Combine(_dir, ClassClaimQueue.RunIdFileName), RunId + "\n");
    }

    public void Dispose() => Directory.Delete(_dir, recursive: true);

    private sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private ClassClaimQueue Open(string worker = "w1", string runId = RunId, Action<TextWriter>? claimBody = null) =>
        new(_dir, worker, runId, new FixedTime(Instant), claimBody);

    private string Path_(string name) => Path.Combine(_dir, name);

    // --- the claim -----------------------------------------------------------------------

    [Fact]
    public void Exactly_one_of_many_concurrent_claimants_wins_a_class()
    {
        const int Claimants = 24;
        var queues = Enumerable.Range(0, Claimants).Select(i => Open("w" + i)).ToList();
        using var barrier = new Barrier(Claimants);
        var wins = new bool[Claimants];
        var errors = new System.Collections.Concurrent.ConcurrentBag<Exception>();
        var threads = queues.Select((q, i) => new Thread(() =>
        {
            try
            {
                barrier.SignalAndWait();
                wins[i] = q.TryClaim("Ns.Contended");
            }
            catch (Exception ex) { errors.Add(ex); }
        })).ToList();
        threads.ForEach(t => t.Start());
        threads.ForEach(t => t.Join());

        Assert.Empty(errors);
        Assert.Equal(1, wins.Count(w => w));
        // The claim file names the winner: one worker line, written once.
        var winner = queues[Array.IndexOf(wins, true)].WorkerId;
        var lines = File.ReadAllLines(Path_("Ns.Contended.claim"));
        Assert.Contains($"worker={winner}", lines);
        Assert.Equal(1, lines.Count(l => l.StartsWith("worker=", StringComparison.Ordinal)));
    }

    [Fact]
    public void Concurrent_workers_over_many_classes_run_each_class_exactly_once()
    {
        const int Workers = 8;
        var classes = Enumerable.Range(0, 60).Select(i => $"Ns.C{i:D3}").ToList();
        var queues = Enumerable.Range(0, Workers).Select(i => Open("w" + i)).ToList();
        var ran = new System.Collections.Concurrent.ConcurrentBag<(string Worker, string Class)>();
        var errors = new System.Collections.Concurrent.ConcurrentBag<Exception>();
        using var barrier = new Barrier(Workers);
        var threads = queues.Select(q => new Thread(() =>
        {
            try
            {
                barrier.SignalAndWait();
                q.RunClaimedAsync(classes,
                    name => { ran.Add((q.WorkerId, name)); return Task.FromResult((1, 0)); },
                    () => false, errors.Add).GetAwaiter().GetResult();
            }
            catch (Exception ex) { errors.Add(ex); }
        })).ToList();
        threads.ForEach(t => t.Start());
        threads.ForEach(t => t.Join());

        Assert.Empty(errors);
        Assert.Equal(classes.Count, ran.Count);
        Assert.Equal(classes, ran.Select(r => r.Class).Order(StringComparer.Ordinal).ToList());
        Assert.Equal(classes.Count, Directory.GetFiles(_dir, "*.done").Length);
    }

    [Fact]
    public void A_claimed_class_is_refused_to_the_same_worker_and_its_file_is_left_alone()
    {
        var q = Open();
        Assert.True(q.TryClaim("Ns.A"));
        var before = File.ReadAllText(Path_("Ns.A.claim"));

        Assert.False(Open("w2").TryClaim("Ns.A"));
        Assert.False(q.TryClaim("Ns.A"));
        Assert.Equal(before, File.ReadAllText(Path_("Ns.A.claim")));
    }

    [Fact]
    public void The_claim_file_names_the_worker_the_run_and_the_time()
    {
        Open("w7").TryClaim("Ns.A");

        var lines = File.ReadAllLines(Path_("Ns.A.claim"));
        Assert.Contains("worker=w7", lines);
        Assert.Contains($"run={RunId}", lines);
        Assert.Contains("at=" + Instant.ToString("O"), lines);
        Assert.Contains(lines, l => l.StartsWith("pid=", StringComparison.Ordinal));
    }

    [Fact]
    public void A_failed_write_after_the_claim_file_exists_propagates_and_is_not_a_lost_claim()
    {
        var q = Open(claimBody: _ => throw new IOException("disk full"));

        var ex = Assert.Throws<IOException>(() => q.TryClaim("Ns.A"));

        Assert.Equal("disk full", ex.Message);
        // The file exists, so no other worker will take the class either: the job fails.
        Assert.True(File.Exists(Path_("Ns.A.claim")));
        Assert.False(Open("w2").TryClaim("Ns.A"));
    }

    [Fact]
    public void A_claim_that_cannot_be_created_for_a_reason_other_than_a_holder_throws()
    {
        // A directory where the claim file belongs: not a holder, so not "lost".
        Directory.CreateDirectory(Path_("Ns.A.claim"));

        Assert.ThrowsAny<Exception>(() => Open().TryClaim("Ns.A"));
    }

    [Fact]
    public void A_create_failure_with_no_claim_file_in_place_is_an_error_not_a_lost_claim()
    {
        // A claim path inside a directory that does not exist: the create fails with an
        // IOException on every OS while no claim file exists, so no other worker holds it.
        // Only the file's existence tells a lost claim from an I/O error.
        var name = "missing" + Path.DirectorySeparatorChar + "Ns.A";

        Assert.ThrowsAny<IOException>(() => Open().TryClaim(name));
    }

    // --- the done marker -----------------------------------------------------------------

    [Fact]
    public void The_done_marker_records_the_result_count_and_the_failed_count()
    {
        var q = Open("w3");
        q.TryClaim("Ns.A");

        q.MarkDone("Ns.A", total: 12, failed: 2);

        var lines = File.ReadAllLines(Path_("Ns.A.done"));
        Assert.Contains("total=12", lines);
        Assert.Contains("failed=2", lines);
        Assert.Contains("worker=w3", lines);
        Assert.Contains("at=" + Instant.ToString("O"), lines);
    }

    [Fact]
    public void A_negative_count_is_refused_and_leaves_no_marker()
    {
        var q = Open();

        Assert.Throws<ArgumentOutOfRangeException>(() => q.MarkDone("Ns.A", -1, 0));
        Assert.Throws<ArgumentOutOfRangeException>(() => q.MarkDone("Ns.A", 0, -1));
        Assert.False(File.Exists(Path_("Ns.A.done")));
    }

    // --- configuration fails closed ------------------------------------------------------

    [Fact]
    public void A_run_id_that_does_not_match_the_directorys_is_refused()
    {
        // A directory left by an earlier run: every class is already claimed there.
        var ex = Assert.Throws<InvalidOperationException>(() => Open(runId: "run-0000"));

        Assert.Contains("another run", ex.Message);
    }

    [Fact]
    public void A_directory_with_no_run_id_file_is_refused()
    {
        File.Delete(Path_(ClassClaimQueue.RunIdFileName));

        // The message is the point of the explicit check: it says the orchestrator did not
        // prepare the directory, where a bare read of the file would only say it is absent.
        var ex = Assert.Throws<FileNotFoundException>(() => Open());

        Assert.Contains("orchestrator", ex.Message);
    }

    [Fact]
    public void The_run_id_file_is_compared_without_its_trailing_line_ending()
    {
        File.WriteAllText(Path_(ClassClaimQueue.RunIdFileName), RunId + "\r\n");

        Assert.NotNull(Open());
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void A_blank_run_id_is_refused(string runId) =>
        Assert.Throws<ArgumentException>(() => Open(runId: runId));

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void A_blank_worker_id_is_refused(string worker) =>
        Assert.Throws<ArgumentException>(() => Open(worker));

    [Fact]
    public void A_missing_queue_directory_is_refused()
    {
        Assert.Throws<DirectoryNotFoundException>(() =>
            new ClassClaimQueue(Path_("absent"), "w1", RunId));
    }

    [Fact]
    public void A_whitespace_queue_directory_is_refused()
    {
        Assert.Throws<ArgumentException>(() => new ClassClaimQueue("  ", "w1", RunId));
    }

    [Fact]
    public void The_environment_names_the_queue_and_an_unset_or_empty_directory_is_inert()
    {
        using var env = new EnvScope();

        env.Set(ClassClaimQueue.EnvQueueDir, null);
        Assert.Null(ClassClaimQueue.FromEnvironment());

        env.Set(ClassClaimQueue.EnvQueueDir, "");
        Assert.Null(ClassClaimQueue.FromEnvironment());

        env.Set(ClassClaimQueue.EnvQueueDir, _dir);
        env.Set(ClassClaimQueue.EnvWorkerId, "w5");
        env.Set(ClassClaimQueue.EnvRunId, RunId);
        var q = ClassClaimQueue.FromEnvironment();
        Assert.NotNull(q);
        Assert.Equal("w5", q.WorkerId);
    }

    [Fact]
    public void A_whitespace_queue_directory_in_the_environment_is_a_failure_not_inert()
    {
        using var env = new EnvScope();
        env.Set(ClassClaimQueue.EnvQueueDir, "   ");
        env.Set(ClassClaimQueue.EnvWorkerId, "w1");
        env.Set(ClassClaimQueue.EnvRunId, RunId);

        Assert.Throws<ArgumentException>(() => ClassClaimQueue.FromEnvironment());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" ")]
    public void A_queue_in_the_environment_without_a_worker_id_is_a_failure(string? worker)
    {
        using var env = new EnvScope();
        env.Set(ClassClaimQueue.EnvQueueDir, _dir);
        env.Set(ClassClaimQueue.EnvWorkerId, worker);
        env.Set(ClassClaimQueue.EnvRunId, RunId);

        Assert.Throws<ArgumentException>(() => ClassClaimQueue.FromEnvironment());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public void A_queue_in_the_environment_without_a_run_id_is_a_failure(string? runId)
    {
        using var env = new EnvScope();
        env.Set(ClassClaimQueue.EnvQueueDir, _dir);
        env.Set(ClassClaimQueue.EnvWorkerId, "w1");
        env.Set(ClassClaimQueue.EnvRunId, runId);

        Assert.Throws<ArgumentException>(() => ClassClaimQueue.FromEnvironment());
    }

    /// <summary>Sets the queue's variables for one test and puts every one back as it was.</summary>
    private sealed class EnvScope : IDisposable
    {
        private static readonly string[] Names =
            [ClassClaimQueue.EnvQueueDir, ClassClaimQueue.EnvWorkerId, ClassClaimQueue.EnvRunId];

        private readonly Dictionary<string, string?> _saved =
            Names.ToDictionary(n => n, n => Environment.GetEnvironmentVariable(n));

        public EnvScope()
        {
            foreach (var n in Names) Environment.SetEnvironmentVariable(n, null);
        }

        public void Set(string name, string? value) => Environment.SetEnvironmentVariable(name, value);

        public void Dispose()
        {
            foreach (var (n, v) in _saved) Environment.SetEnvironmentVariable(n, v);
        }
    }

    // --- order.txt -----------------------------------------------------------------------

    [Fact]
    public void The_order_parser_numbers_names_in_file_order_and_skips_blank_lines_comments_and_repeats()
    {
        var order = ClassClaimQueue.ParseOrder(
            ["# longest first", "Ns.Big", "", "   ", "  Ns.Mid\t", "# Ns.Skipped", "Ns.Big", "Ns.Small"]);

        Assert.Equal(["Ns.Big", "Ns.Mid", "Ns.Small"], order.OrderBy(p => p.Value).Select(p => p.Key));
        Assert.Equal([0, 1, 2], order.OrderBy(p => p.Value).Select(p => p.Value));
        Assert.DoesNotContain("# Ns.Skipped", order.Keys);
    }

    [Fact]
    public void Listed_classes_rank_in_file_order_and_unlisted_classes_rank_before_all_of_them()
    {
        File.WriteAllText(Path_(ClassClaimQueue.OrderFileName), "Ns.Big\r\nNs.Mid\r\n");
        var q = Open();

        Assert.Equal(0, q.Rank("Ns.Big"));
        Assert.Equal(1, q.Rank("Ns.Mid"));
        Assert.Equal(-1, q.Rank("Ns.New"));
        Assert.Equal(["Ns.New", "Ns.Big", "Ns.Mid"],
            new[] { "Ns.Mid", "Ns.New", "Ns.Big" }.OrderBy(q.Rank));
    }

    [Fact]
    public void Without_an_order_file_every_class_ranks_alike()
    {
        var q = Open();

        Assert.Equal(-1, q.Rank("Ns.A"));
        Assert.Equal(-1, q.Rank("Ns.B"));
    }

    // --- discovered-<worker> -------------------------------------------------------------

    [Fact]
    public void The_discovered_file_lists_count_tab_class_sorted_by_class()
    {
        Open("w2").WriteDiscovered(
        [
            new("Ns.B", 3), new("Ns.A", 12),
        ]);

        Assert.Equal(["12\tNs.A", "3\tNs.B"], File.ReadAllLines(Path_("discovered-w2")));
    }

    [Fact]
    public void A_second_discovered_write_by_the_same_worker_id_throws_and_keeps_the_first()
    {
        var q = Open("w1");
        q.WriteDiscovered([new("Ns.A", 1)]);

        Assert.ThrowsAny<IOException>(() => q.WriteDiscovered([new("Ns.A", 5)]));
        Assert.ThrowsAny<IOException>(() => Open("w1").WriteDiscovered([new("Ns.A", 7)]));

        Assert.Equal(["1\tNs.A"], File.ReadAllLines(Path_("discovered-w1")));
    }

    [Fact]
    public void Two_classes_that_differ_only_by_case_fail_the_discovered_write_and_write_nothing()
    {
        var q = Open("w1");

        var ex = Assert.Throws<InvalidOperationException>(() =>
            q.WriteDiscovered([new("Ns.Orders", 1), new("Ns.orders", 2), new("Ns.Other", 3)]));

        Assert.Contains("Ns.Orders / Ns.orders", ex.Message);
        Assert.False(File.Exists(Path_("discovered-w1")));
    }

    [Fact]
    public void Names_that_differ_by_more_than_case_are_not_a_collision()
    {
        ClassClaimQueue.EnsureNoCaseCollisions(["Ns.Orders", "Ns.OrdersV2", "Other.Orders"]);
        ClassClaimQueue.EnsureNoCaseCollisions(["Ns.Orders", "Ns.Orders"]);
    }

    // --- the run loop --------------------------------------------------------------------

    private static Func<string, Task<(int, int)>> Counting(List<string> ran, int total = 4, int failed = 1) =>
        name => { ran.Add(name); return Task.FromResult((total, failed)); };

    [Fact]
    public async Task Classes_run_in_rank_order_unlisted_first_and_each_gets_a_done_marker_with_its_counts()
    {
        File.WriteAllText(Path_(ClassClaimQueue.OrderFileName), "Ns.Big\nNs.Small\n");
        var ran = new List<string>();

        await Open().RunClaimedAsync(["Ns.Small", "Ns.New", "Ns.Big"], Counting(ran), () => false,
            ex => Assert.Fail(ex.ToString()));

        Assert.Equal(["Ns.New", "Ns.Big", "Ns.Small"], ran);
        foreach (var name in ran)
            Assert.Contains("total=4", File.ReadAllLines(Path_(name + ".done")));
        Assert.Contains("failed=1", File.ReadAllLines(Path_("Ns.Big.done")));
    }

    [Fact]
    public async Task A_class_another_worker_holds_is_skipped_without_a_marker()
    {
        Open("w2").TryClaim("Ns.B");
        var ran = new List<string>();

        await Open("w1").RunClaimedAsync(["Ns.A", "Ns.B"], Counting(ran), () => false,
            ex => Assert.Fail(ex.ToString()));

        Assert.Equal(["Ns.A"], ran);
        Assert.True(File.Exists(Path_("Ns.A.done")));
        Assert.False(File.Exists(Path_("Ns.B.done")));
    }

    [Fact]
    public async Task A_class_that_ends_on_a_cancelled_run_gets_no_marker_and_ends_the_loop()
    {
        var ran = new List<string>();
        var cancelled = false;

        await Open().RunClaimedAsync(["Ns.A", "Ns.B"],
            name => { ran.Add(name); cancelled = true; return Task.FromResult((2, 0)); },
            () => cancelled, ex => Assert.Fail(ex.ToString()));

        Assert.Equal(["Ns.A"], ran);
        Assert.True(File.Exists(Path_("Ns.A.claim")));
        Assert.False(File.Exists(Path_("Ns.A.done")));
        Assert.False(File.Exists(Path_("Ns.B.claim")));
    }

    [Fact]
    public async Task A_claim_error_goes_to_the_failure_callback_and_stops_the_loop_without_escaping()
    {
        Directory.CreateDirectory(Path_("Ns.B.claim"));
        var ran = new List<string>();
        var failures = new List<Exception>();

        await Open().RunClaimedAsync(["Ns.A", "Ns.B", "Ns.C"], Counting(ran), () => false, failures.Add);

        Assert.Single(failures);
        Assert.Equal(["Ns.A"], ran);
        Assert.False(File.Exists(Path_("Ns.C.claim")));
    }

    [Fact]
    public async Task A_marker_write_error_goes_to_the_failure_callback()
    {
        Directory.CreateDirectory(Path_("Ns.A.done"));
        var failures = new List<Exception>();

        await Open().RunClaimedAsync(["Ns.A"], Counting([]), () => false, failures.Add);

        Assert.Single(failures);
    }

    [Fact]
    public async Task A_collection_whose_fixture_failed_claims_nothing_and_reports_the_cause()
    {
        var ran = new List<string>();
        var failures = new List<Exception>();
        var cause = new InvalidOperationException("fixture did not start");

        await Open().RunClaimedAsync(["Ns.A", "Ns.B"], Counting(ran), () => false, failures.Add, cause);

        Assert.Same(cause, Assert.Single(failures));
        Assert.Empty(ran);
        Assert.Empty(Directory.GetFiles(_dir, "*.claim"));
        // The classes stay for a worker whose fixture started.
        var other = new List<string>();
        await Open("w2").RunClaimedAsync(["Ns.A", "Ns.B"], Counting(other), () => false,
            ex => Assert.Fail(ex.ToString()));
        Assert.Equal(["Ns.A", "Ns.B"], other);
    }

    [Fact]
    public void A_worker_error_is_kept_in_its_own_file_and_the_first_one_wins()
    {
        var q = Open("w4");

        q.TryWriteError(new InvalidOperationException("first cause"));
        q.TryWriteError(new InvalidOperationException("second cause"));

        var text = File.ReadAllText(Path_("error-w4"));
        Assert.Contains("first cause", text);
        Assert.DoesNotContain("second cause", text);
    }

    [Fact]
    public async Task A_failed_claim_write_is_a_failure_and_the_class_does_not_run()
    {
        var ran = new List<string>();
        var failures = new List<Exception>();

        await Open(claimBody: _ => throw new IOException("disk full"))
            .RunClaimedAsync(["Ns.A"], Counting(ran), () => false, failures.Add);

        Assert.Single(failures);
        Assert.Empty(ran);
    }
}
