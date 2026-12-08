using Microsoft.EntityFrameworkCore;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// Single entry point for re-deriving holdings + lots after any write
/// that affects investment-shape <c>txn_legs</c> (i.e. legs with
/// <c>security_id IS NOT NULL</c> and <c>quantity IS NOT NULL</c>), or a
/// header field the FIFO walk reads on a header that has them.
/// Every API writer invokes this at its terminal commit boundary via
/// <see cref="HoldingsRecomputeInterceptor"/>; the txn_legs holdings
/// trigger family was dropped in mig 104 per ADR-0032 (recompute at
/// call sites, not via triggers).
/// </summary>
/// <remarks>
/// <para>Parallels <see cref="LegDerivedRecomputeService"/> (mig 102).
/// Same rationale: explicit recompute at the writer is visible,
/// debuggable, and testable in isolation; no per-statement
/// AFTER-trigger ordering for a reader to reason about; no batched
/// SaveChanges interaction with transition tables.</para>
///
/// <para>The service dedupes <c>(account_id, security_id)</c> pairs
/// so a writer can append liberally — multi-leg events on the same
/// holding collapse to one recompute call. The underlying SQL
/// function (<c>recompute_holdings_cost_basis</c>) is idempotent per
/// (account, security).</para>
/// </remarks>
public sealed class HoldingsRecomputeService
{
    private readonly AppDbContext _db;

    public HoldingsRecomputeService(AppDbContext db) => _db = db;

    /// <summary>
    /// Re-derive holdings + lots for every (account, security) pair
    /// in <paramref name="affected"/>. Dedupes; one SQL call per
    /// distinct pair.
    /// </summary>
    /// <remarks>
    /// Each call takes the position's ledger write lock (migration 275): nothing inside a
    /// writer's transaction that took it first, and the call's own statement's when run
    /// outside a transaction (the holdings and realized-gains repairs). A transaction that
    /// wrote without it is refused. No other writer of the ledger runs beside a call, so
    /// the pairs go in whatever order they come.
    /// </remarks>
    /// <param name="affected">Pairs of (holdings-sibling account id,
    /// security id). Empty input is a no-op.</param>
    public async Task RecomputeAsync(
        IEnumerable<(Guid AccountId, Guid SecurityId)> affected,
        CancellationToken cancellationToken = default)
    {
        // Inside a deferring scope the positions are collected and recomputed once at its end.
        if (_db.DeferredRecompute is { } deferred)
        {
            deferred.AddHoldings(affected);
            return;
        }
        await RecomputeNowAsync(affected, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Make sure the holdings row of a position exists, inside a deferring scope too: the
    /// recompute creates a position's row on its first trade, and a write that binds lots to it
    /// reads it. Recomputes the position now when the row is missing; nothing when it is there.
    /// </summary>
    internal async Task EnsureHoldingAsync(Guid accountId, Guid securityId, CancellationToken cancellationToken)
    {
        if (await _db.Holdings.AsNoTracking()
                .AnyAsync(h => h.AccountId == accountId && h.SecurityId == securityId, cancellationToken)
                .ConfigureAwait(false))
            return;
        await RecomputeNowAsync([(accountId, securityId)], cancellationToken).ConfigureAwait(false);
    }

    internal async Task RecomputeNowAsync(
        IEnumerable<(Guid AccountId, Guid SecurityId)> affected, CancellationToken cancellationToken)
    {
        var deduped = affected.Distinct().ToList();

        foreach (var (accountId, securityId) in deduped)
        {
            // EF's HasDbFunction binding requires us to materialise the
            // result; the row is discarded — the side effect on
            // holdings + lots is the point.
            //
            // SingleAsync, not FirstAsync. The function is RETURN QUERY SELECT
            // p_account_id (mig 104), so it yields exactly one row and Single
            // states that. First said only "take whichever comes back", which EF
            // then flagged on every call: "The query uses the 'First' operator
            // without 'OrderBy'... may lead to unpredictable results." That
            // warning was a false alarm — a one-row function has nothing to order
            // — but it was logged in a path that REWRITES MONEY, and a money path
            // whose every run prints an ignorable warning is a path where a real
            // one goes unread. Single also enforces the invariant instead of
            // assuming it: were the function ever widened, this throws rather
            // than silently recomputing against an arbitrary row.
            _ = await _db.RecomputeHoldingsForAccountSecurity(accountId, securityId)
                .Select(r => r.AccountId)
                .SingleAsync(cancellationToken)
                .ConfigureAwait(false);
        }
    }
}
