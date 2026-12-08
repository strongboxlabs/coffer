using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

using static Coffer.Api.Endpoints.ReportsEndpoints;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The Net worth and Account balances reports over HTTP (ADR-0118):
/// <c>GET /reports/net-worth-history</c> and <c>GET /reports/balances</c>.
/// </summary>
/// <remarks>
/// <para>Each reads its request with the one spec reader
/// (<see cref="ReportsEndpoints.ReadSpec(Guid, IQueryCollection, out ReportSpec?)"/>), then
/// its kind's own keys (<c>ReportKindSpecReader</c>), so a request and a saved report read
/// alike. <c>today</c> is the caller's local date, a request parameter never stored.</para>
/// </remarks>
public static class NetWorthReportEndpoints
{
    public static IEndpointRouteBuilder MapNetWorthReportEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/net-worth-history", NetWorthHistoryAsync);
        group.MapGet("/balances", BalancesAsync);

        return routes;
    }

    /// <summary>
    /// <c>GET /reports/net-worth-history</c> — the Net worth report: assets, liabilities
    /// and net worth at the end of each period of a range, and the change from the point
    /// before (FU-008, ADR-0118).
    /// </summary>
    /// <remarks>
    /// <para>The range keys (<c>dateMode</c>, <c>windowCount</c>, <c>windowUnit</c>,
    /// <c>windowAlign</c>, <c>windowComplete</c>, <c>from</c>, <c>to</c>), <c>bucket</c>
    /// (Day, Month, Quarter or Year; Month when absent), <c>accountIds</c> and
    /// <c>today</c>. The range resolves as <c>/summary</c>'s does, and its <c>to</c> is
    /// EXCLUSIVE, as on every report (ADR-0104 D5): the series is valued through the last
    /// instant before it. A range with no start is refused: a net-worth series would have to
    /// invent its own. The only bound on a daily series is the point cap.</para>
    /// </remarks>
    private static async Task<IResult> NetWorthHistoryAsync(
        Guid ledgerId,
        HttpRequest http,
        AccountsReportingRepository accounts,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadSpec(ledgerId, q, out var core) is { } problem) return Results.BadRequest(new { error = problem });
        if (ReportKindSpecReader.ReadNetWorth(core!, name => q[name], out var spec) is { } kindProblem)
            return Results.BadRequest(new { error = kindProblem });
        if (!TryDay(q["today"], out var today)) return Bad("today", "a yyyy-MM-dd date");

        try
        {
            return Results.Ok(await accounts.NetWorthReportAsync(spec!, today, cancellationToken).ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // The caller's: a range of no start, or one past the point cap, or that refuses
            // to resolve; an account that is not the ledger's.
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/balances</c> — the Account balances report: every account's balance
    /// at the end of one day, grouped by type or folder, with net worth (ADR-0118).
    /// </summary>
    /// <remarks>
    /// <para><c>asOf</c> (Today, EndOfLastMonth, EndOfLastQuarter, EndOfLastYear, or a
    /// <c>yyyy-MM-dd</c> day; Today when absent), <c>grouping</c> (Type or Folder; Type),
    /// <c>accountIds</c> and <c>today</c>. A day after today is refused: there are no
    /// projected balances. A net-worth history point opens this report on its day, and the
    /// two figures are one computation.</para>
    /// </remarks>
    private static async Task<IResult> BalancesAsync(
        Guid ledgerId,
        HttpRequest http,
        AccountsReportingRepository accounts,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadSpec(ledgerId, q, out var core) is { } problem) return Results.BadRequest(new { error = problem });
        if (ReportKindSpecReader.ReadBalances(core!, name => q[name], out var spec) is { } kindProblem)
            return Results.BadRequest(new { error = kindProblem });
        if (!TryDay(q["today"], out var today)) return Bad("today", "a yyyy-MM-dd date");

        try
        {
            return Results.Ok(await accounts.BalancesAsync(spec!, today, cancellationToken).ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // As of after today; an account that is not the ledger's.
            return Results.BadRequest(new { error = ex.Message });
        }
    }
}
