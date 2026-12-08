using System.Diagnostics;

using Coffer.Api.Db;
using Coffer.Api.Scheduling;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// Says when a test host's scheduler has finished its first tick, the one it runs at start
/// with no delay (<see cref="SchedulerService"/>). <see cref="ApiFactory.WaitForBootPassAsync"/>
/// waits on it.
/// </summary>
/// <remarks>
/// <para><b>The issue.</b> That tick runs due jobs, the backup-age and Drive-sync monitors,
/// the upgrade-notice clearing, the WebAuthn challenge sweep and a consistency pass over
/// every ledger, on a background thread, at a moment nothing in a test controls. A test
/// that sets up or asserts what the tick writes, while it may still be running, asserts a
/// race.</para>
/// <para><b>The handling.</b> A test-only job handler, registered by <see cref="ApiFactory"/>
/// beside the app's own. The tick resolves every <see cref="IScheduledJobHandler"/> from a
/// scope of its own and disposes that scope when it ends, whether it succeeded or threw, so
/// this handler's dispose is the tick's end. Nothing schedules its job type, so it never
/// runs. A test that resolves the handlers from a scope of its own also creates one: only an
/// instance created inside <see cref="SchedulerService"/> reports, which the call stack at
/// its creation says.</para>
/// </remarks>
internal sealed class BootPassSignal : IScheduledJobHandler, IDisposable
{
    /// <summary>A job type nothing schedules.</summary>
    public const string Type = "test.boot-pass-signal";

    private readonly TaskCompletionSource _done;
    private readonly bool _inTick;

    public BootPassSignal(TaskCompletionSource done)
    {
        _done = done;
        _inTick = CreatedBySchedulerTick();
    }

    public string JobType => Type;

    public Task<JobRunOutcome> RunAsync(
        AppDbContext db, Guid ledgerId, Guid configuredByUserId, JobRunClock clock,
        CancellationToken cancellationToken) =>
        throw new InvalidOperationException($"Nothing schedules {Type}; the scheduler ran it.");

    public void Dispose()
    {
        if (_inTick) _done.TrySetResult();
    }

    /// <summary>Is a method of <see cref="SchedulerService"/> on the stack, its tick's state
    /// machine included (a type nested in it)?</summary>
    private static bool CreatedBySchedulerTick()
    {
        foreach (var frame in new StackTrace(false).GetFrames())
        {
            var type = frame.GetMethod()?.DeclaringType;
            while (type is not null)
            {
                if (type == typeof(SchedulerService)) return true;
                type = type.DeclaringType;
            }
        }
        return false;
    }
}
