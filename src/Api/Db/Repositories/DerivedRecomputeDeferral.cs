namespace Coffer.Api.Db.Repositories;

/// <summary>
/// A scope in which the recomputes of three stored derivations are collected rather than run,
/// and run once each at the scope's end, before it returns (ADR-0119 D13, the later
/// transfers' step): the stored holdings, lots and realized gains of each position
/// (<see cref="HoldingsRecomputeService"/>), the stored running balances of each account,
/// from the earliest instant asked (<see cref="LegDerivedRecomputeService.RecomputeAsync"/>),
/// and the trade price of each security on each day asked
/// (<see cref="TradePriceRecomputeService.ReseedAsync"/>). Each is a full re-derivation from
/// the legs and headers, so one run over the union of what was asked stores exactly what one
/// run after each write would have left.
/// </summary>
/// <remarks>
/// <para>For work that reads none of them while it runs: the step's re-plans read the FIFO
/// walk, which reads the legs and headers, and exchange rates; the balance guard reads the
/// legs. A write that needs a position's holdings row to exist mid-way asks for it
/// (<see cref="HoldingsRecomputeService.EnsureHoldingAsync"/>).</para>
/// <para>A re-plan writes only a transfer of shares, which prices no day (migration 238), so
/// the trade prices it asks for re-derive to what they were; they are deferred all the same,
/// since each save's re-derivation of them costs a statement per day.</para>
/// <para>Inside a scope already deferring, the work joins it and that scope recomputes. A
/// failure recomputes nothing: the transaction the work runs in rolls back. What else a save
/// derives (posting counts, a header's stored notes and tags, which a later re-plan of the
/// same transfer reads) is derived as each save runs.</para>
/// </remarks>
internal sealed class DerivedRecomputeDeferral
{
    private readonly HashSet<(Guid AccountId, Guid SecurityId)> _holdings = [];
    private readonly Dictionary<Guid, DateTime> _balances = [];
    private readonly HashSet<(Guid LedgerId, Guid SecurityId, DateOnly Day)> _tradeDays = [];

    /// <summary>The positions whose holdings were asked for.</summary>
    public IReadOnlyCollection<(Guid AccountId, Guid SecurityId)> Holdings => _holdings;

    /// <summary>The accounts whose balances were asked for, each from its earliest instant.</summary>
    public IReadOnlyDictionary<Guid, DateTime> Balances => _balances;

    /// <summary>The (ledger, security, day) trade prices whose re-derivation was asked for.</summary>
    public IReadOnlyCollection<(Guid LedgerId, Guid SecurityId, DateOnly Day)> TradeDays => _tradeDays;

    public void AddTradeDays(IEnumerable<(Guid LedgerId, Guid SecurityId, DateOnly Day)> days) => _tradeDays.UnionWith(days);

    public void AddHoldings(IEnumerable<(Guid AccountId, Guid SecurityId)> pairs) => _holdings.UnionWith(pairs);

    public void AddBalances(IEnumerable<(Guid AccountId, DateTime FromPostedAt)> anchors)
    {
        foreach (var (account, from) in anchors)
            if (!_balances.TryGetValue(account, out var was) || from < was) _balances[account] = from;
    }

    /// <summary>Run <paramref name="work"/> in a deferring scope, then recompute each
    /// account's balances and each position's holdings it asked for, once.</summary>
    public static async Task<T> RunAsync<T>(AppDbContext db, Func<Task<T>> work, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(work);
        if (db.DeferredRecompute is not null) return await work().ConfigureAwait(false);
        var deferral = new DerivedRecomputeDeferral();
        db.DeferredRecompute = deferral;
        T result;
        try
        {
            result = await work().ConfigureAwait(false);
        }
        finally
        {
            db.DeferredRecompute = null;
        }
        await new LegDerivedRecomputeService(db)
            .RecomputeAsync(deferral.Balances.Select(b => (b.Key, b.Value)), cancellationToken).ConfigureAwait(false);
        await new HoldingsRecomputeService(db).RecomputeNowAsync(deferral.Holdings, cancellationToken).ConfigureAwait(false);
        await new TradePriceRecomputeService(db).ReseedAsync(deferral.TradeDays, cancellationToken).ConfigureAwait(false);
        return result;
    }
}
