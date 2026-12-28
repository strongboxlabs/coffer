using System.Net.Sockets;

using Coffer.Api.Tests.Integration.Infra;
using Npgsql;
using Xunit.Abstractions;
using Xunit.Sdk;

namespace Coffer.Api.Tests.Unit.Infra;

/// <summary>
/// The harness's bounded connect retry (<see cref="HarnessConnect"/>): which failures it
/// rides out, where its deadline falls, what it records, and what it never prints. A fake
/// clock stands in for time (the clock and the delays move only as the script says), so no
/// Postgres is involved and nothing waits.
/// </summary>
public sealed class HarnessConnectTests
{
    private const string SecretMarker = "pw-marker-7f3a";

    private static readonly string LeakyText = $"Host=db.invalid;Username=u;Password={SecretMarker}";

    /// <summary>A scripted connect: each attempt advances the fake clock by its own cost,
    /// then returns or throws what the script says. Delays advance the clock by exactly
    /// what was asked.</summary>
    private sealed class Script(Func<int, Exception?> outcome, Func<int, TimeSpan>? cost = null)
    {
        public TimeSpan Now { get; private set; }
        public int Calls { get; private set; }
        public int Delays { get; private set; }
        public List<Exception> Thrown { get; } = [];
        public GiveUpLatch Latch { get; init; } = new();

        public Func<TimeSpan> Clock => () => Now;

        public Task<int> OpenAsync(CancellationToken ct)
        {
            Calls++;
            Now += cost?.Invoke(Calls) ?? TimeSpan.Zero;
            if (outcome(Calls) is { } failure)
            {
                Thrown.Add(failure);
                throw failure;
            }
            return Task.FromResult(Calls);
        }

        public Task DelayAsync(TimeSpan time, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            Delays++;
            Now += time;
            return Task.CompletedTask;
        }

        public Task<(int Value, string? Log)> RunAsync(CancellationToken ct = default, Func<string>? snapshot = null) =>
            HarnessConnect.RetryAsync(OpenAsync, Clock, DelayAsync, ct, Latch, snapshot);
    }

    private static Task NoDelay(TimeSpan time, CancellationToken ct) => Task.CompletedTask;

    /// <summary>Records every message sent to it; can be told to throw.</summary>
    private sealed class RecordingSink(Exception? failure = null) : LongLivedMarshalByRefObject, IMessageSink
    {
        public List<IMessageSinkMessage> Messages { get; } = [];

        public bool OnMessage(IMessageSinkMessage message)
        {
            if (failure is not null) throw failure;
            Messages.Add(message);
            return true;
        }
    }

    /// <summary>Counts what is disposed.</summary>
    private sealed class FakeConnection : IAsyncDisposable
    {
        public int Disposed { get; private set; }

        public ValueTask DisposeAsync()
        {
            Disposed++;
            return ValueTask.CompletedTask;
        }
    }

    /// <summary>A connect that never completes by itself and ends only when its token is
    /// cancelled (no timer is involved).</summary>
    private static Task<int> HangAsync(CancellationToken ct)
    {
        var hung = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        ct.Register(() => hung.TrySetCanceled(ct));
        return hung.Task;
    }

    private static NpgsqlException ConnectTimeout() =>
        new("The operation has timed out", new TimeoutException(LeakyText));

    private static int LinesStartingWith(string text, string prefix) =>
        text.Split('\n').Count(l => l.TrimStart().StartsWith(prefix, StringComparison.Ordinal));

    // --- success paths ----------------------------------------------------------------

    [Fact]
    public async Task A_first_attempt_that_succeeds_makes_one_call_and_leaves_no_log()
    {
        var script = new Script(_ => null);

        var (value, log) = await script.RunAsync();

        Assert.Equal(1, value);
        Assert.Null(log);
        Assert.Equal(1, script.Calls);
        Assert.Equal(0, script.Delays);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(5)]
    public async Task A_stall_that_clears_after_k_failures_succeeds_and_returns_a_marked_log(int failures)
    {
        var script = new Script(n => n <= failures ? ConnectTimeout() : null);

        var (value, log) = await script.RunAsync();

        Assert.Equal(failures + 1, value);
        Assert.Equal(failures + 1, script.Calls);
        Assert.Equal(failures, script.Delays);
        Assert.NotNull(log);
        Assert.StartsWith(HarnessConnect.Marker, log, StringComparison.Ordinal);
        Assert.Equal(failures, LinesStartingWith(log, "attempt "));
        Assert.Contains($"attempt {failures} failed", log, StringComparison.Ordinal);
        Assert.DoesNotContain($"attempt {failures + 1} failed", log, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_socket_error_and_a_bare_timeout_are_retried_like_a_connect_timeout()
    {
        Exception[] sequence =
        [
            new NpgsqlException("x", new SocketException((int)SocketError.TimedOut)),
            new TimeoutException("y"),
        ];
        var script = new Script(n => n <= sequence.Length ? sequence[n - 1] : null);

        var (_, log) = await script.RunAsync();

        Assert.Equal(3, script.Calls);
        Assert.Contains("TimedOut", log, StringComparison.Ordinal);
        Assert.Contains("TimeoutException", log, StringComparison.Ordinal);
    }

    [Fact]
    public void Only_the_timeout_signature_is_a_connect_transient()
    {
        Assert.True(HarnessConnect.IsConnectTransient(new TimeoutException()));
        Assert.True(HarnessConnect.IsConnectTransient(new NpgsqlException("x", new TimeoutException())));
        Assert.True(HarnessConnect.IsConnectTransient(new SocketException((int)SocketError.TimedOut)));
        Assert.True(HarnessConnect.IsConnectTransient(
            new NpgsqlException("x", new SocketException((int)SocketError.TimedOut))));
    }

    // --- the deadline -----------------------------------------------------------------

    [Fact]
    public async Task The_last_attempt_that_starts_before_the_deadline_is_made_and_may_succeed()
    {
        // Attempts take no time, so they start at 0, 1, ... 89 s; the 90th is the last one
        // that starts before the 90 s deadline.
        var attempts = (int)(HarnessConnect.Deadline / HarnessConnect.Backoff);
        var script = new Script(n => n < attempts ? ConnectTimeout() : null);

        var (value, log) = await script.RunAsync();

        Assert.Equal(attempts, value);
        Assert.Equal(attempts - 1, LinesStartingWith(log!, "attempt "));
    }

    [Fact]
    public async Task An_attempt_that_would_start_at_the_deadline_is_not_made()
    {
        var attempts = (int)(HarnessConnect.Deadline / HarnessConnect.Backoff);
        var script = new Script(n => n <= attempts ? ConnectTimeout() : null);

        var thrown = await Assert.ThrowsAsync<TimeoutException>(() => script.RunAsync());

        Assert.Equal(attempts, script.Calls);
        Assert.Contains($"{attempts} failed attempt(s)", thrown.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_next_attempt_one_tick_before_the_deadline_is_made()
    {
        // The first attempt fails after Deadline - Backoff - 1 tick; the next would start
        // one tick before the deadline.
        var first = HarnessConnect.Deadline - HarnessConnect.Backoff - TimeSpan.FromTicks(1);
        var script = new Script(n => n == 1 ? ConnectTimeout() : null, n => n == 1 ? first : TimeSpan.Zero);

        var (value, _) = await script.RunAsync();

        Assert.Equal(2, value);
        Assert.Equal(2, script.Calls);
    }

    [Fact]
    public async Task The_next_attempt_exactly_at_the_deadline_is_not_made()
    {
        var first = HarnessConnect.Deadline - HarnessConnect.Backoff;
        var script = new Script(n => n == 1 ? ConnectTimeout() : null, n => n == 1 ? first : TimeSpan.Zero);

        await Assert.ThrowsAsync<TimeoutException>(() => script.RunAsync());

        Assert.Equal(1, script.Calls);
        Assert.Equal(0, script.Delays);
    }

    [Fact]
    public async Task A_stall_that_never_clears_throws_with_the_whole_log_and_the_last_exception_inside()
    {
        var script = new Script(_ => ConnectTimeout());

        var thrown = await Assert.ThrowsAsync<TimeoutException>(() => script.RunAsync());

        Assert.Equal(90, script.Calls);
        Assert.Same(script.Thrown[^1], thrown.InnerException);
        Assert.StartsWith(HarnessConnect.Marker, thrown.Message, StringComparison.Ordinal);
        Assert.Contains("90 failed attempt(s)", thrown.Message, StringComparison.Ordinal);
        Assert.Equal(90, LinesStartingWith(thrown.Message, "attempt "));
        Assert.Contains("attempt 1 failed at 0.000 s", thrown.Message, StringComparison.Ordinal);
        Assert.Contains("attempt 90 failed at 89.000 s", thrown.Message, StringComparison.Ordinal);
    }

    // --- what is never retried --------------------------------------------------------

    private const string PoolExhausted =
        "The connection pool has been exhausted, either raise 'Max Pool Size' (currently 100) or 'Timeout' (currently 15 seconds)";

    private static NpgsqlException SocketFailure(SocketError code) => new("x", new SocketException((int)code));

    public static TheoryData<Exception> NonTransient() => new()
    {
        new PostgresException("password authentication failed", "FATAL", "FATAL", "28P01"),
        new PostgresException("database does not exist", "FATAL", "FATAL", "3D000"),
        new NpgsqlException("something else"),
        new InvalidOperationException("not a connect failure"),
        new IOException("not on the list"),
        // A socket error other than a timeout is a fault that fails in milliseconds: a dead
        // container, a wrong port, a wrong host, no route.
        SocketFailure(SocketError.ConnectionRefused),
        SocketFailure(SocketError.HostNotFound),
        SocketFailure(SocketError.NetworkUnreachable),
        SocketFailure(SocketError.HostUnreachable),
        SocketFailure(SocketError.ConnectionReset),
        new SocketException((int)SocketError.ConnectionRefused),
        new SocketException((int)SocketError.HostNotFound),
        // The driver's own pool limit: a harness connection leak, not a stall.
        new NpgsqlException(PoolExhausted, new TimeoutException()),
        new NpgsqlException(PoolExhausted.ToUpperInvariant(), new TimeoutException()),
    };

    [Theory]
    [MemberData(nameof(NonTransient))]
    public async Task Anything_else_is_thrown_on_the_first_attempt_unwrapped(Exception failure)
    {
        var script = new Script(_ => failure);

        var thrown = await Assert.ThrowsAnyAsync<Exception>(() => script.RunAsync());

        Assert.Same(failure, thrown);
        Assert.Equal(1, script.Calls);
        Assert.Equal(0, script.Delays);
    }

    // --- cancellation -----------------------------------------------------------------

    [Fact]
    public async Task Cancelling_during_the_backoff_propagates_at_once()
    {
        using var cts = new CancellationTokenSource();
        var script = new Script(_ => ConnectTimeout());
        Task Cancelling(TimeSpan time, CancellationToken ct)
        {
            cts.Cancel();
            ct.ThrowIfCancellationRequested();
            return Task.CompletedTask;
        }

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            HarnessConnect.RetryAsync(script.OpenAsync, script.Clock, Cancelling, cts.Token, new GiveUpLatch()));

        Assert.Equal(1, script.Calls);
    }

    [Fact]
    public async Task A_token_cancelled_before_the_start_makes_no_attempt()
    {
        using var cts = new CancellationTokenSource();
        await cts.CancelAsync();
        var script = new Script(_ => null);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => script.RunAsync(cts.Token));

        Assert.Equal(0, script.Calls);
    }

    [Fact]
    public async Task A_cancelled_attempt_is_not_retried()
    {
        var script = new Script(_ => new OperationCanceledException());

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => script.RunAsync());

        Assert.Equal(1, script.Calls);
    }

    // --- evidence, and what must not leak ----------------------------------------------

    [Fact]
    public async Task Each_failed_attempt_records_its_time_its_exception_type_and_the_host_snapshot()
    {
        var script = new Script(n => n <= 2 ? ConnectTimeout() : null, _ => TimeSpan.FromSeconds(15));

        var (_, log) = await script.RunAsync(snapshot: () => "SNAP");

        Assert.NotNull(log);
        Assert.Contains("attempt 1 failed at 15.000 s: NpgsqlException (TimeoutException); SNAP", log, StringComparison.Ordinal);
        Assert.Contains("attempt 2 failed at 31.000 s: NpgsqlException (TimeoutException); SNAP", log, StringComparison.Ordinal);
        Assert.Contains("recovered after 2 failed attempt(s) in 47.000 s", log, StringComparison.Ordinal);
    }

    [Fact]
    public void The_host_snapshot_names_load_threads_queue_processors_and_gc_pause()
    {
        var snapshot = HarnessConnect.HostSnapshot();

        foreach (var part in new[] { "loadavg [", "threads ", "pending work items ", "processors ", "gc pause " })
            Assert.Contains(part, snapshot, StringComparison.Ordinal);
        Assert.DoesNotContain('\n', snapshot);
    }

    [Fact]
    public async Task Neither_the_log_nor_the_thrown_message_carries_any_part_of_a_connection_string()
    {
        var recovered = new Script(n => n <= 2 ? ConnectTimeout() : null);
        var (_, log) = await recovered.RunAsync();
        var gaveUp = new Script(_ => ConnectTimeout());
        var thrown = await Assert.ThrowsAsync<TimeoutException>(() => gaveUp.RunAsync());

        foreach (var text in new[] { log!, thrown.Message })
        {
            Assert.DoesNotContain("Password", text, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("Host=", text, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain(SecretMarker, text, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task A_cancelled_caller_outranks_a_transient_failure_and_is_not_retried()
    {
        using var cts = new CancellationTokenSource();
        var calls = 0;
        Task<int> Open(CancellationToken ct)
        {
            calls++;
            cts.Cancel();
            throw ConnectTimeout();
        }

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            HarnessConnect.RetryAsync(Open, () => TimeSpan.Zero, NoDelay, cts.Token, new GiveUpLatch()));

        Assert.Equal(1, calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_caller_cancelling_in_a_failing_attempt_outranks_the_deadline_and_the_latch(bool tripped)
    {
        using var cts = new CancellationTokenSource();
        var latch = new GiveUpLatch();
        if (tripped) latch.Trip("earlier failure");
        var script = new Script(
            _ =>
            {
                cts.Cancel();
                return ConnectTimeout();
            },
            _ => tripped ? TimeSpan.Zero : HarnessConnect.Deadline - HarnessConnect.Backoff) { Latch = latch };

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => script.RunAsync(cts.Token));

        Assert.Equal(1, script.Calls);
        Assert.Equal(tripped, latch.Tripped);
    }

    [Fact]
    public async Task A_caller_cancelling_a_running_attempt_propagates_cancellation_not_a_timeout()
    {
        using var cts = new CancellationTokenSource();
        Task<int> Open(CancellationToken ct)
        {
            cts.Cancel();
            return HangAsync(ct);
        }

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            HarnessConnect.RetryAsync(Open, () => TimeSpan.Zero, NoDelay, cts.Token, new GiveUpLatch()));
    }

    // --- after one connect has given up ------------------------------------------------

    [Fact]
    public async Task Exhausting_the_retries_trips_the_latch_with_the_first_failure()
    {
        var latch = new GiveUpLatch();
        var script = new Script(_ => ConnectTimeout()) { Latch = latch };
        Assert.False(latch.Tripped);

        await Assert.ThrowsAsync<TimeoutException>(() => script.RunAsync());

        Assert.True(latch.Tripped);
        Assert.StartsWith("attempt 1 failed at 0.000 s", latch.FirstFailure, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_recovered_stall_does_not_trip_the_latch()
    {
        var script = new Script(n => n <= 3 ? ConnectTimeout() : null);

        await script.RunAsync();

        Assert.False(script.Latch.Tripped);
    }

    [Fact]
    public async Task After_a_give_up_a_later_connect_makes_one_attempt_and_no_delay_and_says_why()
    {
        var latch = new GiveUpLatch();
        await Assert.ThrowsAsync<TimeoutException>(() => new Script(_ => ConnectTimeout()) { Latch = latch }.RunAsync());
        var later = new Script(_ => ConnectTimeout()) { Latch = latch };

        var thrown = await Assert.ThrowsAsync<TimeoutException>(() => later.RunAsync());

        Assert.Equal(1, later.Calls);
        Assert.Equal(0, later.Delays);
        Assert.Equal(TimeSpan.Zero, later.Now);
        Assert.Same(later.Thrown[0], thrown.InnerException);
        Assert.Contains("already exhausted its retries", thrown.Message, StringComparison.Ordinal);
        Assert.Contains("attempt 1 failed at 0.000 s", thrown.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(SecretMarker, thrown.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task After_a_give_up_a_later_connect_whose_one_attempt_succeeds_returns_and_leaves_the_latch_set()
    {
        var latch = new GiveUpLatch();
        await Assert.ThrowsAsync<TimeoutException>(() => new Script(_ => ConnectTimeout()) { Latch = latch }.RunAsync());
        var later = new Script(_ => null) { Latch = latch };

        var (value, log) = await later.RunAsync();

        Assert.Equal(1, value);
        Assert.Null(log);
        Assert.Equal(1, later.Calls);
        Assert.True(latch.Tripped);
    }

    [Fact]
    public async Task A_connect_already_retrying_stops_at_its_next_failure_when_another_connect_trips_the_latch()
    {
        var latch = new GiveUpLatch();
        var script = new Script(n =>
        {
            // Another connect exhausts its retries while this one is between attempts.
            if (n == 2) latch.Trip("attempt 1 failed at 0.000 s: elsewhere");
            return ConnectTimeout();
        }) { Latch = latch };

        var thrown = await Assert.ThrowsAsync<TimeoutException>(() => script.RunAsync());

        Assert.Equal(2, script.Calls);
        Assert.Equal(1, script.Delays);
        Assert.Same(script.Thrown[1], thrown.InnerException);
        Assert.Contains("already exhausted its retries", thrown.Message, StringComparison.Ordinal);
        Assert.Contains("attempt 1 failed at 0.000 s: elsewhere", thrown.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task When_the_latch_is_tripped_and_the_deadline_is_reached_at_the_same_failure_the_earlier_give_up_is_named()
    {
        var latch = new GiveUpLatch();
        latch.Trip("attempt 1 failed at 0.000 s: elsewhere");
        var late = HarnessConnect.Deadline - HarnessConnect.Backoff;
        var script = new Script(_ => ConnectTimeout(), _ => late) { Latch = latch };

        var thrown = await Assert.ThrowsAsync<TimeoutException>(() => script.RunAsync());

        Assert.Equal(1, script.Calls);
        Assert.Contains("already exhausted its retries", thrown.Message, StringComparison.Ordinal);
        Assert.Contains("attempt 1 failed at 0.000 s: elsewhere", thrown.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("gave up after", thrown.Message, StringComparison.Ordinal);
        Assert.Equal("attempt 1 failed at 0.000 s: elsewhere", latch.FirstFailure);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(17)]
    [InlineData(73)]
    [InlineData(89)]
    [InlineData(90)]
    [InlineData(300)]
    public async Task A_refused_connection_is_rethrown_unchanged_after_one_call_at_any_elapsed_time(double elapsedSeconds)
    {
        var refused = SocketFailure(SocketError.ConnectionRefused);
        var script = new Script(_ => refused, _ => TimeSpan.FromSeconds(elapsedSeconds));

        var thrown = await Assert.ThrowsAsync<NpgsqlException>(() => script.RunAsync());

        Assert.Same(refused, thrown);
        Assert.Equal(1, script.Calls);
        Assert.Equal(0, script.Delays);
        Assert.False(script.Latch.Tripped);
    }

    [Fact]
    public async Task A_latch_that_is_not_shared_is_independent_and_retries_in_full()
    {
        var tripped = new GiveUpLatch();
        await Assert.ThrowsAsync<TimeoutException>(() => new Script(_ => ConnectTimeout()) { Latch = tripped }.RunAsync());
        var other = new Script(_ => ConnectTimeout());

        await Assert.ThrowsAsync<TimeoutException>(() => other.RunAsync());

        Assert.Equal(90, other.Calls);
        Assert.False(ReferenceEquals(tripped, other.Latch));
    }

    // --- reporting: never silent, never fatal ------------------------------------------

    [Fact]
    public async Task A_recovered_stall_sends_exactly_one_diagnostic_that_starts_with_the_marker()
    {
        var script = new Script(n => n <= 2 ? ConnectTimeout() : null);
        var sink = new RecordingSink();

        var value = await HarnessConnect.OpenAsync(
            script.OpenAsync, sink, script.Clock, script.DelayAsync, script.Latch, CancellationToken.None);

        Assert.Equal(3, value);
        var message = Assert.IsType<DiagnosticMessage>(Assert.Single(sink.Messages));
        Assert.StartsWith(HarnessConnect.Marker, message.Message, StringComparison.Ordinal);
        Assert.Contains("recovered after 2 failed attempt(s)", message.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_first_try_success_sends_no_diagnostic()
    {
        var script = new Script(_ => null);
        var sink = new RecordingSink();

        await HarnessConnect.OpenAsync(
            script.OpenAsync, sink, script.Clock, script.DelayAsync, script.Latch, CancellationToken.None);

        Assert.Empty(sink.Messages);
    }

    [Fact]
    public async Task A_sink_that_throws_never_fails_the_connect()
    {
        var script = new Script(n => n <= 1 ? ConnectTimeout() : null);
        var sink = new RecordingSink(new InvalidOperationException("sink broke"));

        var value = await HarnessConnect.OpenAsync(
            script.OpenAsync, sink, script.Clock, script.DelayAsync, script.Latch, CancellationToken.None);

        Assert.Equal(2, value);
    }

    [Fact]
    public async Task A_connect_without_a_sink_returns_normally_after_a_stall()
    {
        var script = new Script(n => n <= 1 ? ConnectTimeout() : null);

        var value = await HarnessConnect.OpenAsync(
            script.OpenAsync, null, script.Clock, script.DelayAsync, script.Latch, CancellationToken.None);

        Assert.Equal(2, value);
    }

    [Fact]
    public void Report_sends_nothing_without_a_log_and_one_message_with_one()
    {
        var sink = new RecordingSink();

        HarnessConnect.Report(null, sink);
        Assert.Empty(sink.Messages);

        HarnessConnect.Report("log text", sink);
        Assert.Equal("log text", Assert.IsType<DiagnosticMessage>(Assert.Single(sink.Messages)).Message);
    }

    [Fact]
    public void Report_swallows_a_throwing_sink_and_accepts_no_sink()
    {
        HarnessConnect.Report("log text", new RecordingSink(new InvalidOperationException("x")));
        HarnessConnect.Report("log text", null);
        HarnessConnect.Report(null, null);
    }

    // --- a failed attempt releases its connection -------------------------------------

    [Fact]
    public async Task A_failed_attempts_connection_is_disposed_and_a_successful_ones_is_not()
    {
        var created = new List<FakeConnection>();
        var script = new Script(_ => null);
        var failures = 2;

        var (connection, _) = await HarnessConnect.RetryAsync(
            ct => HarnessConnect.AttemptAsync(
                () =>
                {
                    var c = new FakeConnection();
                    created.Add(c);
                    return c;
                },
                (_, _) => failures-- > 0 ? throw ConnectTimeout() : Task.CompletedTask,
                ct),
            script.Clock, script.DelayAsync, CancellationToken.None, new GiveUpLatch());

        Assert.Equal(3, created.Count);
        Assert.Equal([1, 1, 0], created.Select(c => c.Disposed));
        Assert.Same(created[2], connection);
    }

    [Fact]
    public async Task A_non_transient_failure_also_disposes_the_attempts_connection()
    {
        var connection = new FakeConnection();

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            HarnessConnect.AttemptAsync(() => connection, (_, _) => throw new InvalidOperationException(), CancellationToken.None));

        Assert.Equal(1, connection.Disposed);
    }

    // --- the snapshot can never replace the failure ------------------------------------

    [Fact]
    public async Task A_snapshot_that_throws_is_recorded_as_failed_and_the_original_failure_stands()
    {
        var script = new Script(n => n <= 1 ? ConnectTimeout() : null);

        var (value, log) = await script.RunAsync(snapshot: () => throw new InvalidOperationException("boom"));

        Assert.Equal(2, value);
        Assert.Contains("attempt 1 failed at 0.000 s: NpgsqlException (TimeoutException); snapshot failed: InvalidOperationException",
            log, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_snapshot_that_throws_does_not_replace_the_give_up()
    {
        var script = new Script(_ => ConnectTimeout());

        var thrown = await Assert.ThrowsAsync<TimeoutException>(() =>
            script.RunAsync(snapshot: () => throw new InvalidOperationException("boom")));

        Assert.Equal(90, script.Calls);
        Assert.Contains("snapshot failed: InvalidOperationException", thrown.Message, StringComparison.Ordinal);
    }

    // --- bounding a drop failure's message ---------------------------------------------

    [Fact]
    public async Task A_connect_log_is_cut_to_its_first_and_last_line_for_a_drop_failure()
    {
        var thrown = await Assert.ThrowsAsync<TimeoutException>(() => new Script(_ => ConnectTimeout()).RunAsync());

        var brief = HarnessConnect.Brief(thrown);

        Assert.StartsWith(HarnessConnect.Marker, brief, StringComparison.Ordinal);
        Assert.Contains("attempt 90 failed at 89.000 s", brief, StringComparison.Ordinal);
        Assert.DoesNotContain("attempt 2 failed", brief, StringComparison.Ordinal);
        Assert.DoesNotContain('\n', brief);
    }

    [Fact]
    public void Any_other_message_is_left_whole()
    {
        var other = new InvalidOperationException("line one\nline two\nline three");

        Assert.Equal(other.Message, HarnessConnect.Brief(other));
    }
}
