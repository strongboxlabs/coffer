using System.Diagnostics;
using System.Globalization;
using System.Net.Sockets;
using System.Text;

using Npgsql;
using Xunit.Abstractions;
using Xunit.Sdk;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// Opens the test harness's own host-side connections to the Postgres container, riding
/// out a bounded stall in the connect phase and leaving the evidence behind.
/// </summary>
/// <remarks>
/// <para><b>The issue.</b> Many test processes start at once on a small host, each
/// connecting to its container's mapped port. A connect that stalls for the driver's
/// whole connect timeout fails the fixture, and with it every test of the collection,
/// although nothing about the code under test is wrong. Whether the stall is the port
/// mapping or the test host starved of CPU or threads while the processes start is not
/// established by the failure alone.</para>
/// <para><b>The handling.</b> Only the timeout signature is retried: a bare
/// <see cref="TimeoutException"/>, a driver exception whose cause is one, and a socket
/// error of <see cref="SocketError.TimedOut"/>. A refused connection, an unknown host, an
/// unreachable network, a refused login, a missing database and an exhausted connection
/// pool each fail on the first attempt, unwrapped: they are faults, not stalls, and a
/// retry would only delay their report. A retried connect waits <see cref="Backoff"/>
/// between attempts and starts no attempt at or after <see cref="Deadline"/>. Each attempt
/// is bounded only by the driver's own connect timeout (15 s by default), so
/// the worst case of a retried connect is about the deadline plus one driver connect
/// timeout (15 s), more if the host delays the backoff. Each failed
/// attempt records its elapsed time, the exception type and a snapshot of the host (load,
/// thread pool, processors, GC pause). A recovered stall is written as a diagnostic
/// message that starts with <see cref="Marker"/>, so it is never silent; a stall that
/// outlasts the deadline throws with the whole log in its message and the last exception
/// as the inner one.</para>
/// <para><b>After one connect gives up</b>, the rest of the process's connects make a
/// single attempt each and fail at once on a transient failure (<see cref="GiveUpLatch"/>),
/// naming the first failure: a container that has gone away must not cost every later
/// connect the whole deadline. A connect already retrying when another one trips the latch
/// stops at its next failure. A single attempt that succeeds is returned and does not
/// clear the latch. Once tripped, a later stall in the same process is not ridden out;
/// each later connect can still take up to one driver connect timeout (15 s).</para>
/// <para>No connect log and no message this class itself throws carries an exception
/// message or a connection string (<see cref="Brief"/> returns a non-marker exception's
/// message unchanged, as before).</para>
/// <para>Depends on Npgsql and xunit only: the importer test project links this file
/// next to <c>TestDatabaseCluster.cs</c>.</para>
/// </remarks>
internal static class HarnessConnect
{
    /// <summary>The first line of every diagnostic this class writes, for grepping a run's
    /// output.</summary>
    public const string Marker = "FIXTURE CONNECT RETRIED";

    /// <summary>How long, in total, a connect may keep failing before it is thrown.</summary>
    public static readonly TimeSpan Deadline = TimeSpan.FromSeconds(90);

    /// <summary>The pause between a failed attempt and the next.</summary>
    public static readonly TimeSpan Backoff = TimeSpan.FromSeconds(1);

    /// <summary>The process-wide latch every <see cref="OpenAsync(string, IMessageSink?, CancellationToken)"/>
    /// shares.</summary>
    private static readonly GiveUpLatch ProcessLatch = new();

    /// <summary>
    /// An open connection to <paramref name="connectionString"/>. The caller owns and
    /// disposes it. A recovered stall is written to <paramref name="diagnostics"/>.
    /// </summary>
    public static Task<NpgsqlConnection> OpenAsync(
        string connectionString, IMessageSink? diagnostics, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrEmpty(connectionString);
        var clock = Stopwatch.StartNew();
        return OpenAsync(
            ct => AttemptAsync(() => new NpgsqlConnection(connectionString), (c, t) => c.OpenAsync(t), ct),
            diagnostics,
            () => clock.Elapsed,
            Task.Delay,
            ProcessLatch,
            cancellationToken);
    }

    /// <summary>
    /// <see cref="OpenAsync(string, IMessageSink?, CancellationToken)"/> with the attempt,
    /// the clock, the delay and the latch given, so it runs with no Postgres and no real
    /// time.
    /// </summary>
    internal static async Task<T> OpenAsync<T>(
        Func<CancellationToken, Task<T>> attempt,
        IMessageSink? diagnostics,
        Func<TimeSpan> clock,
        Func<TimeSpan, CancellationToken, Task> delay,
        GiveUpLatch latch,
        CancellationToken cancellationToken)
    {
        var (value, log) = await RetryAsync(attempt, clock, delay, cancellationToken, latch).ConfigureAwait(false);
        Report(log, diagnostics);
        return value;
    }

    /// <summary>One attempt: create the connection, open it, and release it if the open
    /// fails, so a failed attempt never leaves a connection behind.</summary>
    internal static async Task<T> AttemptAsync<T>(
        Func<T> create, Func<T, CancellationToken, Task> open, CancellationToken cancellationToken)
        where T : IAsyncDisposable
    {
        var attempt = create();
        try
        {
            await open(attempt, cancellationToken).ConfigureAwait(false);
            return attempt;
        }
        catch
        {
            await attempt.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    /// <summary>Send <paramref name="log"/> to <paramref name="sink"/> as a diagnostic
    /// message. Nothing is sent when there is no log (the first attempt succeeded), and a
    /// sink that throws never fails the connect: the message is a measurement.</summary>
    internal static void Report(string? log, IMessageSink? sink)
    {
        if (log is null) return;
        try { sink?.OnMessage(new DiagnosticMessage(log)); }
        catch (Exception) { }
    }

    /// <summary>
    /// Run <paramref name="open"/> until it succeeds, its failure is not a connect-phase
    /// transient, or <see cref="Deadline"/> would be passed by the next attempt.
    /// </summary>
    /// <param name="open">One attempt. Must release what a failed attempt opened.</param>
    /// <param name="clock">Time since the first attempt began; monotonic.</param>
    /// <param name="delay">Waits for the given time, throwing if cancelled.</param>
    /// <param name="cancellationToken">Cancels a wait or the loop, at once.</param>
    /// <param name="latch">Whether a connect gave up; set when this one does. Once set,
    /// including while this call is running, this call stops at its next failure.</param>
    /// <param name="snapshot">The host snapshot recorded per failure; the real one when
    /// <see langword="null"/>. One that throws is recorded as a failed snapshot.</param>
    /// <returns>The value, and the attempt log when at least one attempt failed first
    /// (<see langword="null"/> otherwise).</returns>
    /// <exception cref="TimeoutException">The deadline was reached, or the latch was set
    /// and the single attempt failed; the message carries the log and the last exception
    /// is the inner one.</exception>
    internal static async Task<(T Value, string? Log)> RetryAsync<T>(
        Func<CancellationToken, Task<T>> open,
        Func<TimeSpan> clock,
        Func<TimeSpan, CancellationToken, Task> delay,
        CancellationToken cancellationToken,
        GiveUpLatch latch,
        Func<string>? snapshot = null)
    {
        ArgumentNullException.ThrowIfNull(open);
        ArgumentNullException.ThrowIfNull(clock);
        ArgumentNullException.ThrowIfNull(delay);
        ArgumentNullException.ThrowIfNull(latch);
        snapshot ??= HostSnapshot;
        var started = clock();
        var failures = new List<string>();
        for (var attempt = 1; ; attempt++)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                var value = await open(cancellationToken).ConfigureAwait(false);
                return (value, failures.Count == 0 ? null : Format(failures, recovered: true, clock() - started));
            }
            catch (Exception ex) when (IsConnectTransient(ex))
            {
                // A caller's cancellation outranks whatever the attempt failed with.
                cancellationToken.ThrowIfCancellationRequested();
                var elapsed = clock() - started;
                failures.Add(string.Create(CultureInfo.InvariantCulture,
                    $"  attempt {attempt} failed at {elapsed.TotalSeconds:F3} s: {Describe(ex)}; {Snapshot(snapshot)}"));
                // Read at each failure, not once at the start: a connect already retrying
                // stops when another one exhausts its retries.
                if (latch.Tripped)
                    throw new TimeoutException(FailFastMessage(latch.FirstFailure, ex), ex);
                if (elapsed + Backoff >= Deadline)
                {
                    latch.Trip(failures[0].TrimStart());
                    throw new TimeoutException(Format(failures, recovered: false, elapsed), ex);
                }
            }

            await delay(Backoff, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>Whether <paramref name="ex"/> carries the stall's signature: a timeout, bare
    /// or as the cause of the driver's exception, or a socket error of
    /// <see cref="SocketError.TimedOut"/>, bare or as that cause. Every other failure (a
    /// refused connection, an unknown host, an unreachable network, a reset, a server's
    /// answer such as a refused login or a missing database, and an exhausted connection
    /// pool, which the driver reports as a timeout) is not one.</summary>
    internal static bool IsConnectTransient(Exception ex) => ex switch
    {
        // Defensive: a server's answer is never a stall (it has no inner exception, so this arm changes nothing today).
        PostgresException => false,
        TimeoutException => true,
        SocketException { SocketErrorCode: SocketError.TimedOut } => true,
        NpgsqlException npgsql when IsPoolExhausted(npgsql) => false,
        NpgsqlException { InnerException: TimeoutException } => true,
        NpgsqlException { InnerException: SocketException { SocketErrorCode: SocketError.TimedOut } } => true,
        _ => false,
    };

    /// <summary>The driver's "connection pool has been exhausted" failure (Npgsql 10 words
    /// it "The connection pool has been exhausted, either raise 'Max Pool Size' ..."): the
    /// harness holds too many connections, which a retry cannot fix.</summary>
    private static bool IsPoolExhausted(NpgsqlException ex) =>
        ex.Message.Contains("pool has been exhausted", StringComparison.OrdinalIgnoreCase);

    private static string Describe(Exception ex)
    {
        var text = new StringBuilder(ex.GetType().Name);
        if (ex.InnerException is { } inner)
        {
            text.Append(" (").Append(inner.GetType().Name);
            if (inner is SocketException socket)
                text.Append(' ').Append(socket.SocketErrorCode);
            text.Append(')');
        }
        else if (ex is SocketException bare)
        {
            text.Append(' ').Append(bare.SocketErrorCode);
        }
        return text.ToString();
    }

    /// <summary>The snapshot, or what failed taking it: it must never replace the
    /// failure being recorded.</summary>
    private static string Snapshot(Func<string> snapshot)
    {
        try
        {
            return snapshot();
        }
        catch (Exception ex)
        {
            return $"snapshot failed: {ex.GetType().Name}";
        }
    }

    private static string FailFastMessage(string? first, Exception ex) =>
        $"{Marker}: not retried, an earlier connect in this process already exhausted its retries "
        + $"(first failure: {first ?? "unknown"}); this connect made one attempt and failed: {Describe(ex)}";

    private static string Format(List<string> failures, bool recovered, TimeSpan elapsed) =>
        string.Create(CultureInfo.InvariantCulture,
            $"{Marker}: {(recovered ? "recovered after" : "gave up after")} {failures.Count} failed "
            + $"attempt(s) in {elapsed.TotalSeconds:F3} s (deadline {Deadline.TotalSeconds:F0} s)")
        + Environment.NewLine + string.Join(Environment.NewLine, failures);

    /// <summary>
    /// <paramref name="ex"/>'s message, bounded for a place that lists many failures: a
    /// connect log is cut to its first and last line.
    /// </summary>
    internal static string Brief(Exception ex)
    {
        var message = ex.Message;
        if (!message.StartsWith(Marker, StringComparison.Ordinal)) return message;
        var lines = message.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return lines.Length <= 2 ? string.Join(" | ", lines) : lines[0] + " | ... | " + lines[^1];
    }

    /// <summary>The host's state at the moment of a failure: what would show a starved
    /// test process (load, a backed-up thread pool, a long GC pause).</summary>
    internal static string HostSnapshot()
    {
        string load;
        try
        {
            load = File.Exists("/proc/loadavg")
                ? File.ReadLines("/proc/loadavg").FirstOrDefault()?.Trim() ?? "n/a"
                : "n/a";
        }
        catch (Exception)
        {
            load = "n/a";
        }
        return string.Create(CultureInfo.InvariantCulture,
            $"loadavg [{load}], threads {ThreadPool.ThreadCount}, pending work items {ThreadPool.PendingWorkItemCount}, "
            + $"processors {Environment.ProcessorCount}, gc pause {GC.GetTotalPauseDuration().TotalMilliseconds:F0} ms");
    }
}

/// <summary>
/// Whether a connect has already given up in this process. Set once, never cleared: after
/// it, <see cref="HarnessConnect"/> makes one attempt per connect.
/// </summary>
internal sealed class GiveUpLatch
{
    private volatile bool _tripped;
    private string? _first;

    /// <summary>A connect has exhausted its retries.</summary>
    public bool Tripped => _tripped;

    /// <summary>The first exhausted connect's first failure, one line; no connection
    /// string.</summary>
    public string? FirstFailure => Volatile.Read(ref _first);

    /// <summary>Record that a connect gave up. Only the first summary is kept.</summary>
    public void Trip(string summary)
    {
        Interlocked.CompareExchange(ref _first, summary, null);
        _tripped = true;
    }
}
