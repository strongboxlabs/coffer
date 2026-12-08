using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Options;

using Coffer.Api.Configuration;

namespace Coffer.Api.Db;

/// <summary>
/// Creates short-lived <see cref="AppDbContext"/> instances bound to
/// the <c>coffer_service</c> connection string (BYPASSRLS). Used by
/// code paths that cross the authentication boundary or that
/// legitimately need to write across users / ledgers:
/// <list type="bullet">
///   <item><description>The cookie auth handler — looks up sessions by
///   their SHA-256 hash before any user has been resolved.</description></item>
///   <item><description>WebAuthn /begin endpoints — look up the user
///   by username (login) or mint a pending challenge under a NULL
///   user-id (bootstrap setup).</description></item>
///   <item><description>WebAuthn /complete endpoints — verify the
///   assertion, then INSERT auth_sessions / UPDATE webauthn_credentials.
///   These rows are auth-subsystem state, not user content.</description></item>
///   <item><description><c>POST /api/ledgers</c> — inserts a ledger
///   row + an owner grant in one transaction; the grant doesn't exist
///   yet when the ledger insert's <c>WITH CHECK</c> would evaluate
///   (RLS would deny). The endpoint authenticates the user first,
///   then escalates this single write through the service factory.</description></item>
/// </list>
/// Registered as singleton — the <see cref="DbContextOptions{T}"/> is
/// built once and reused. Each <see cref="Create"/> call returns a
/// fresh context the caller is responsible for disposing.
/// </summary>
/// <remarks>
/// <para>
/// Using <see cref="AppDbContext"/> (the same type as the runtime
/// context) means the EF model is shared — entities, FKs, view
/// mappings, all identical. The only difference is the underlying
/// connection. No <see cref="AppUserDbConnectionInterceptor"/> is
/// attached, so connections don't carry an <c>app.user_id</c> GUC;
/// the BYPASSRLS attribute on coffer_service skips RLS regardless.
/// That omission is deliberate and is the whole point of this factory.
/// </para>
/// <para>
/// <b>The four RECOMPUTE interceptors are attached.</b> Options built with
/// <c>UseNpgsql</c> and nothing else would let every writer on a background tick
/// save without recomputing what it changed. <c>FeedSyncJobHandler</c> builds its
/// orchestrator over the supplied service context precisely so RLS does not hide
/// every row, and <see cref="Coffer.Api.Ingest.IngestOrchestrator"/> relies on
/// balance recompute being "automatic via LegDerivedRecomputeInterceptor" — so
/// without them a scheduled feed sync writes <c>txn_legs</c> and leaves
/// <c>txn_header_account_balances</c>, holdings, lots and trade-sourced prices
/// untouched.
/// </para>
/// <para>
/// So the rule is: the service context differs from the request context in the
/// ROLE it connects as, and in nothing else. Anything that makes a write correct
/// belongs on both. Only <see cref="AppUserDbConnectionInterceptor"/> — which
/// exists to carry a request user this context does not have — stays off.
/// </para>
/// </remarks>
public sealed class ServiceDbContextFactory
{
    private readonly DbContextOptions<AppDbContext> _options;
    // ADR-0119: every context the app writes through refuses an unguarded save of a
    // transaction's money, the service context as much as the request's.
    private static readonly Guard.BalanceGuardTouchInterceptor Touch = new();
    private readonly LegDerivedRecomputeInterceptor _legDerived;
    private readonly HoldingsRecomputeInterceptor _holdings;
    private readonly TradePriceFromLegInterceptor _tradePrice;
    private readonly LegNotesRecomputeInterceptor _notes;
    private readonly IInterceptor[] _extra;

    public ServiceDbContextFactory(
        IOptions<ApiOptions> options,
        LegDerivedRecomputeInterceptor legDerived,
        HoldingsRecomputeInterceptor holdings,
        TradePriceFromLegInterceptor tradePrice,
        LegNotesRecomputeInterceptor notes)
        : this(options, legDerived, holdings, tradePrice, notes, [])
    {
    }

    /// <summary>
    /// The production factory plus <paramref name="extra"/> interceptors on every context it
    /// creates, after production's own: a test's seam for injecting a fault into a path that
    /// takes this factory (the app itself passes none).
    /// </summary>
    internal ServiceDbContextFactory(
        IOptions<ApiOptions> options,
        LegDerivedRecomputeInterceptor legDerived,
        HoldingsRecomputeInterceptor holdings,
        TradePriceFromLegInterceptor tradePrice,
        LegNotesRecomputeInterceptor notes,
        IInterceptor[] extra)
    {
        ArgumentNullException.ThrowIfNull(extra);
        ArgumentNullException.ThrowIfNull(options);
        var connectionString = options.Value.ServiceConnectionString;
        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException(
                "Api:ServiceConnectionString is required from PR 3.8 onward — set it in configuration.");
        _legDerived = legDerived;
        _holdings = holdings;
        _tradePrice = tradePrice;
        _notes = notes;
        _extra = extra;
        _options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(connectionString)
            .AddInterceptors([Touch, legDerived, holdings, tradePrice, notes, .. extra])
            .Options;
    }

    /// <summary>
    /// Construct a fresh <see cref="AppDbContext"/> over the
    /// service-role connection string. Caller owns disposal (typically
    /// via <c>await using</c>).
    /// </summary>
    public AppDbContext Create() => new AppDbContext(_options);

    /// <summary>
    /// A context like <see cref="Create"/>'s, on another database: a restore resets the
    /// database it is building before that one goes live. Same role, same interceptors;
    /// only the database differs. Caller owns disposal.
    /// </summary>
    public AppDbContext CreateFor(string connectionString)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(connectionString);
        return new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(connectionString)
            .AddInterceptors([Touch, _legDerived, _holdings, _tradePrice, _notes, .. _extra])
            .Options);
    }
}
