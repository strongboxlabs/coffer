using System.Collections.Concurrent;
using System.Runtime.CompilerServices;

using Coffer.Api.Db.Guard;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// The balance guard's test backstop (ADR-0119, <see cref="BalanceGuardBackstop"/>): set
/// before any test runs, so every guard in the suite compares the whole ledger and records
/// each write it verified. A write outside its writer's declared scope then fails on every
/// test ledger, however narrow the scope the app compares.
/// </summary>
internal static class BalanceEffects
{
    [ModuleInitializer]
    internal static void Arm()
    {
        BalanceGuardBackstop.Verified ??= new ConcurrentDictionary<Guid, ConcurrentBag<BalanceWriter>>();
        BalanceGuardBackstop.WholeLedger = true;
        BalanceGuardBackstop.TransferLotsUnchanged = true;
    }

    /// <summary>
    /// Run <paramref name="act"/>, a write through a real path, and assert that
    /// <paramref name="writer"/>'s guard verified it on <paramref name="ledgerId"/>, comparing
    /// the whole ledger: every cell outside the writer's declaration is unchanged, and every
    /// cell inside it is what the declaration says. A writer no such test names fails the
    /// guard's catalog.
    /// </summary>
    public static async Task<T> AssertBalanceEffectAsync<T>(Guid ledgerId, BalanceWriter writer, Func<Task<T>> act)
    {
        ArgumentNullException.ThrowIfNull(act);
        Assert.True(BalanceGuardBackstop.WholeLedger, "The balance guard's backstop is not armed.");
        var log = BalanceGuardBackstop.Verified!.GetOrAdd(ledgerId, _ => []);
        var before = log.Count(w => w == writer);
        var result = await act().ConfigureAwait(false);
        Assert.True(log.Count(w => w == writer) > before,
            $"The {writer} writer's balance guard verified no write on ledger {ledgerId}: the path did not reach "
            + "that writer, or the writer opened no guard of its own.");
        return result;
    }

    /// <summary>
    /// Run <paramref name="act"/>, a write through a real path, on a ledger whose transfers
    /// of shares all hold their lots, and assert that they still do after it (ADR-0119 D13,
    /// the Transfer lots finding): the writer took the later transfers' step. Held, as
    /// <see cref="AssertBalanceEffectAsync"/>, to <paramref name="writer"/>'s guard over the
    /// whole ledger. Every writer the later-transfers catalog lists as taking the step is
    /// named by such a test.
    /// </summary>
    /// <param name="healthyBefore">False for the one writer whose subject is a transfer out
    /// of step: the Transfer lots repair's re-plan.</param>
    public static async Task AssertTransferLotsHealthyAsync(
        TestDatabase db, Guid ledgerId, BalanceWriter writer, Func<Task> act, bool healthyBefore = true)
    {
        ArgumentNullException.ThrowIfNull(db);
        var before = await TransferLotsAsync(db, ledgerId).ConfigureAwait(false);
        Assert.True(before.Checked > 0, "The ledger holds no transfer of shares, so the write proves nothing.");
        if (healthyBefore) Assert.True(before.Healthy, "Transfer lots is not healthy before the write: " + Describe(before));
        await AssertBalanceEffectAsync(ledgerId, writer, act).ConfigureAwait(false);
        var after = await TransferLotsAsync(db, ledgerId).ConfigureAwait(false);
        Assert.True(after.Healthy, $"The {writer} writer left transfers out of step: " + Describe(after));
    }

    /// <summary>The Transfer lots finding of <paramref name="ledgerId"/>.</summary>
    public static async Task<Coffer.Api.Contracts.ProjectionConsistency> TransferLotsAsync(TestDatabase db, Guid ledgerId)
    {
        ArgumentNullException.ThrowIfNull(db);
        await using var context = db.NewDbContext();
        var consistency = new Coffer.Api.Db.Repositories.LedgerConsistencyRepository(context,
            new Coffer.Api.Db.Repositories.RegisterRepository(context, TimeProvider.System),
            new Coffer.Api.Db.Repositories.HoldingsRecomputeService(context), TimeProvider.System);
        return Assert.Single((await consistency.CheckAsync(ledgerId).ConfigureAwait(false)).Projections,
            p => p.Projection == Coffer.Api.Contracts.ConsistencyProjections.TransferLots);
    }

    private static string Describe(Coffer.Api.Contracts.ProjectionConsistency p) =>
        string.Join("; ", p.Mismatches.Select(m => $"{m.HeaderId} stored {m.Stored} expected {m.Expected}"));

    /// <summary><see cref="AssertBalanceEffectAsync{T}"/> for a write that returns nothing.</summary>
    public static Task AssertBalanceEffectAsync(Guid ledgerId, BalanceWriter writer, Func<Task> act)
    {
        ArgumentNullException.ThrowIfNull(act);
        return AssertBalanceEffectAsync<bool>(ledgerId, writer, async () =>
        {
            await act().ConfigureAwait(false);
            return true;
        });
    }
}
