using System.Globalization;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// A shared work queue of test classes, kept in one directory so several concurrent
/// test processes can split the classes between them. File-system only: no xunit types,
/// so it can be unit tested on its own.
/// </summary>
/// <remarks>
/// <para>Files in the queue directory (the contract with <c>scripts/ci-dotnet-shards.sh</c>):
/// <c>run-id</c> (written by the orchestrator; every worker's <c>COFFER_TEST_RUN_ID</c> must
/// equal it, which stops a worker from running against a directory left by an earlier run),
/// <c>order.txt</c> (optional, longest class first), <c>&lt;class&gt;.claim</c>,
/// <c>&lt;class&gt;.done</c>, <c>discovered-&lt;worker&gt;</c> and, only when a worker failed before
/// running anything, <c>error-&lt;worker&gt;</c>.</para>
/// <para>A claim is <c>File.Open(&lt;dir&gt;/&lt;class&gt;.claim, FileMode.CreateNew)</c>: exactly one
/// caller wins (CREATE_NEW on NTFS, O_EXCL on Linux). A <c>.done</c> marker is written only
/// after a class ran to the end on a run that was not cancelled. A claim with no marker is a
/// worker that died, or was cut short, mid-class; the orchestrator fails the job on it.</para>
/// <para>Every misconfiguration throws: a worker that cannot tell what it is meant to run must
/// not run everything, or nothing, and report success.</para>
/// </remarks>
public sealed class ClassClaimQueue
{
    public const string EnvQueueDir = "COFFER_TEST_QUEUE_DIR";
    public const string EnvWorkerId = "COFFER_TEST_WORKER_ID";
    public const string EnvRunId = "COFFER_TEST_RUN_ID";
    public const string OrderFileName = "order.txt";
    public const string RunIdFileName = "run-id";

    private readonly string _dir;
    private readonly string _workerId;
    private readonly string _runId;
    private readonly TimeProvider _time;
    private readonly Action<TextWriter>? _claimBody;
    private readonly Dictionary<string, int> _rank;

    /// <summary>
    /// Opens the queue. A missing or blank directory, a blank worker or run id, and a run id that
    /// does not match the directory's <c>run-id</c> file are errors, never an empty queue.
    /// </summary>
    public ClassClaimQueue(string directory, string workerId, string runId, TimeProvider? time = null)
        : this(directory, workerId, runId, time, claimBody: null)
    {
    }

    // claimBody replaces the claim file's content writer; the tests use it to fail a write after
    // the file has been created.
    internal ClassClaimQueue(string directory, string workerId, string runId, TimeProvider? time,
        Action<TextWriter>? claimBody)
    {
        if (string.IsNullOrWhiteSpace(directory))
            throw new ArgumentException($"{EnvQueueDir} is blank.", nameof(directory));
        if (!Directory.Exists(directory))
            throw new DirectoryNotFoundException(
                $"{EnvQueueDir} is set to '{directory}', which does not exist. " +
                "Refusing to run: a worker with no queue would run everything or nothing.");
        if (string.IsNullOrWhiteSpace(workerId))
            throw new ArgumentException(
                $"{EnvWorkerId} is required when {EnvQueueDir} is set, and it is blank.", nameof(workerId));
        if (string.IsNullOrWhiteSpace(runId))
            throw new ArgumentException(
                $"{EnvRunId} is required when {EnvQueueDir} is set, and it is blank.", nameof(runId));

        var runIdPath = Path.Combine(directory, RunIdFileName);
        if (!File.Exists(runIdPath))
            throw new FileNotFoundException(
                $"'{runIdPath}' is missing. The orchestrator writes the run id there before any worker starts; " +
                "refusing to run against a directory it did not prepare.", runIdPath);
        var onDisk = File.ReadAllText(runIdPath).Trim();
        if (!string.Equals(onDisk, runId.Trim(), StringComparison.Ordinal))
            throw new InvalidOperationException(
                $"{EnvRunId} '{runId.Trim()}' does not match '{runIdPath}' ('{onDisk}'). The queue directory belongs to " +
                "another run: its classes are already claimed, so this worker would run nothing and report success.");

        _dir = directory;
        _workerId = workerId.Trim();
        _runId = runId.Trim();
        _time = time ?? TimeProvider.System;
        _claimBody = claimBody;
        _rank = ReadOrder(Path.Combine(directory, OrderFileName));
    }

    /// <summary>
    /// The queue named by the environment, or null when <c>COFFER_TEST_QUEUE_DIR</c> is unset or
    /// the empty string (the hook is then inert). A whitespace-only value is not "unset": it is a
    /// misconfigured queue and throws like a missing directory.
    /// </summary>
    public static ClassClaimQueue? FromEnvironment()
    {
        var dir = Environment.GetEnvironmentVariable(EnvQueueDir);
        if (string.IsNullOrEmpty(dir)) return null;
        return new ClassClaimQueue(dir,
            Environment.GetEnvironmentVariable(EnvWorkerId) ?? "",
            Environment.GetEnvironmentVariable(EnvRunId) ?? "");
    }

    public string WorkerId => _workerId;

    /// <summary>
    /// Claims a class for this worker. False only when another worker already holds it. Once the
    /// claim file exists the claim is won: a failure writing its content propagates, it is never
    /// reported as a lost claim.
    /// </summary>
    public bool TryClaim(string className)
    {
        FileStream file;
        try
        {
            file = new FileStream(ClaimPath(className), FileMode.CreateNew, FileAccess.Write, FileShare.Read);
        }
        catch (IOException) when (File.Exists(ClaimPath(className)))
        {
            return false;
        }

        using (file)
        using (var w = new StreamWriter(file))
        {
            if (_claimBody is not null) _claimBody(w);
            else
            {
                w.WriteLine($"worker={_workerId}");
                w.WriteLine($"pid={Environment.ProcessId.ToString(CultureInfo.InvariantCulture)}");
                w.WriteLine($"run={_runId}");
                w.WriteLine($"at={_time.GetUtcNow():O}");
            }
        }
        return true;
    }

    /// <summary>
    /// Marks a claimed class as having run to the end: <c>total</c> results and how many of them
    /// failed. Call only for a class that completed on a run that was not cancelled.
    /// </summary>
    public void MarkDone(string className, int total, int failed)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(total);
        ArgumentOutOfRangeException.ThrowIfNegative(failed);
        File.WriteAllText(DonePath(className),
            $"total={total.ToString(CultureInfo.InvariantCulture)}{Environment.NewLine}" +
            $"failed={failed.ToString(CultureInfo.InvariantCulture)}{Environment.NewLine}" +
            $"worker={_workerId}{Environment.NewLine}" +
            $"at={_time.GetUtcNow():O}{Environment.NewLine}");
    }

    /// <summary>
    /// Writes this worker's discovered classes and test case counts, <c>count TAB class</c>, sorted.
    /// It writes once: a second call, or a second worker with the same id, finds the file and
    /// throws, so two writers never merge into one count. Throws when two classes differ only by
    /// case (<see cref="EnsureNoCaseCollisions"/>).
    /// </summary>
    public void WriteDiscovered(IEnumerable<KeyValuePair<string, int>> classCounts)
    {
        var list = classCounts.ToList();
        EnsureNoCaseCollisions(list.Select(p => p.Key));
        var lines = list
            .OrderBy(p => p.Key, StringComparer.Ordinal)
            .Select(p => $"{p.Value.ToString(CultureInfo.InvariantCulture)}\t{p.Key}");
        // CreateNew: an existing file is an error, not something to overwrite.
        using var f = new FileStream(Path.Combine(_dir, $"discovered-{_workerId}"), FileMode.CreateNew,
            FileAccess.Write, FileShare.Read);
        using var w = new StreamWriter(f);
        foreach (var line in lines) w.WriteLine(line);
    }

    /// <summary>
    /// Leaves the cause of a failure that stopped this worker before it ran anything in
    /// <c>error-&lt;worker&gt;</c>, for the orchestrator to print: a worker's own log shows such a
    /// crash with no message. Best effort and never throws; the first error wins.
    /// </summary>
    public void TryWriteError(Exception error)
    {
        try
        {
            using var f = new FileStream(Path.Combine(_dir, $"error-{_workerId}"), FileMode.CreateNew,
                FileAccess.Write, FileShare.Read);
            using var w = new StreamWriter(f);
            w.WriteLine(error.ToString());
        }
        catch (Exception)
        {
            // The failure itself is reported another way; this only adds detail.
        }
    }

    /// <summary>
    /// Claim files are named by class, and NTFS and APFS compare names without case, so two classes
    /// that differ only by case would share one claim. Fails closed.
    /// </summary>
    public static void EnsureNoCaseCollisions(IEnumerable<string> classNames)
    {
        var clashes = classNames
            .Distinct(StringComparer.Ordinal)
            .GroupBy(n => n, StringComparer.OrdinalIgnoreCase)
            .Where(g => g.Count() > 1)
            .Select(g => string.Join(" / ", g.Order(StringComparer.Ordinal)))
            .Order(StringComparer.Ordinal)
            .ToList();
        if (clashes.Count > 0)
            throw new InvalidOperationException(
                "Test classes whose names differ only by case would share one claim file: " + string.Join("; ", clashes));
    }

    /// <summary>
    /// Position of a class in order.txt. A class with no line ranks -1 and so sorts before every
    /// listed class: by design a new class is run early and visibly, even though a long unlisted
    /// class then starts ahead of the listed ones and can lengthen the tail.
    /// </summary>
    public int Rank(string className) => _rank.TryGetValue(className, out var r) ? r : -1;

    /// <summary>
    /// Runs the classes this worker can claim, in rank order. <paramref name="runClass"/> returns
    /// the class's result count and failed count. A claimed class gets its <c>.done</c> marker only
    /// when it finished and <paramref name="cancelled"/> is still false. A queue file error stops
    /// the loop and goes to <paramref name="fail"/>; it never escapes, so the caller's teardown
    /// still runs. When <paramref name="blockedBy"/> is given (the collection's fixture failed, so
    /// every class in it would fail at once) nothing is claimed: the classes stay for the workers
    /// whose collection is healthy, and the cause goes to <paramref name="fail"/>. Either cause is
    /// also left in <c>error-&lt;worker&gt;</c> (<see cref="TryWriteError"/>), so the reconciliation
    /// names it ahead of the duplicate or missing results it leads to.
    /// </summary>
    public async Task RunClaimedAsync(IEnumerable<string> classNames,
        Func<string, Task<(int Total, int Failed)>> runClass, Func<bool> cancelled,
        Action<Exception> fail, Exception? blockedBy = null)
    {
        if (blockedBy is not null)
        {
            TryWriteError(blockedBy);
            fail(blockedBy);
            return;
        }
        try
        {
            foreach (var name in classNames.OrderBy(Rank))
            {
                // A class another worker holds is skipped whole.
                if (!TryClaim(name)) continue;

                var (total, failed) = await runClass(name);

                // A cancelled run may have cut the class short: no marker, so reconciliation
                // sees a claim with no .done.
                if (cancelled()) break;
                MarkDone(name, total, failed);
            }
        }
        catch (Exception ex)
        {
            TryWriteError(ex);
            fail(ex);
        }
    }

    private string ClaimPath(string className) => Path.Combine(_dir, className + ".claim");
    private string DonePath(string className) => Path.Combine(_dir, className + ".done");

    /// <summary>One class name per line, in run order. Blank lines and <c>#</c> comments are skipped; the first of a repeated name wins.</summary>
    internal static Dictionary<string, int> ParseOrder(IEnumerable<string> lines)
    {
        var map = new Dictionary<string, int>(StringComparer.Ordinal);
        var i = 0;
        foreach (var line in lines)
        {
            var name = line.Trim();
            if (name.Length == 0 || name[0] == '#') continue;
            if (map.TryAdd(name, i)) i++;
        }
        return map;
    }

    private static Dictionary<string, int> ReadOrder(string path) =>
        File.Exists(path) ? ParseOrder(File.ReadLines(path)) : new Dictionary<string, int>(StringComparer.Ordinal);
}
