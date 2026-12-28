using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

using static Coffer.Api.Endpoints.ReportsEndpoints;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The Holdings performance report over HTTP: <c>GET /reports/holdings-performance</c>.
/// </summary>
public static class HoldingsPerformanceReportEndpoints
{
    public static IEndpointRouteBuilder MapHoldingsPerformanceReportEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/holdings-performance", HoldingsPerformanceAsync);

        return routes;
    }

    /// <summary>
    /// <c>GET /reports/holdings-performance</c>: each holding's time-weighted return over a
    /// window, abstracted from buying and selling, one combined line for the holdings together,
    /// and every holding's cumulative line at the end of each period.
    /// </summary>
    /// <remarks>
    /// <para>The window and its keys are the Returns series': no <c>from</c> starts at the first
    /// share movement of the holdings shown, no <c>to</c> ends at the caller's today, an explicit
    /// <c>to</c> is exclusive, <c>dateMode=Sliding</c> resolves as on <c>/summary</c>
    /// (<see cref="ReportsEndpoints.ReturnsWindow"/>), and <c>interval</c> is Month (absent),
    /// Quarter or Year. <c>accountIds</c> are brokerages (none is every one, one is its own
    /// currency, several a group); <c>securityIds</c> are the holdings shown. An id that is not
    /// one of the ledger's brokerages is a 400.</para>
    /// <para>Every holding's line is returned on every request: which of them a chart draws is
    /// the reader's choice in the browser and no key. <c>showInactive=false</c> is the one filter
    /// on the roster itself: securities whose <c>IsActive</c> flag is false are removed before
    /// anything is computed (absent or true shows them, ADR-0127). <c>benchmark</c> is one of the ledger's
    /// symbols; one the ledger no longer holds is answered with
    /// <c>benchmark_not_in_ledger</c>, a value that is not a symbol is a 400 (ADR-0114 D1).</para>
    /// </remarks>
    private static async Task<IResult> HoldingsPerformanceAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        var q = http.Query;

        if (ReadSpec(ledgerId, q, out var read) is { } problem) return Results.BadRequest(new { error = problem });
        if (ReportKindSpecReader.ReadHoldingsPerformance(read!, name => q[name], out var spec) is { } kindProblem)
            return Results.BadRequest(new { error = kindProblem });
        if (!TryDay(q["today"], out var today)) return Bad("today", "a yyyy-MM-dd date");
        if (spec!.Benchmark is { } symbol && !BenchmarkSymbol.IsValid(symbol))
            return Bad("benchmark", "a benchmark symbol, such as VT");

        try
        {
            var (from, to) = spec.Window.ResolveWindow(
                ScheduledBoundary.LastCountedInstant(today, clock),
                ScheduledBoundary.ScheduledFrom(today, clock));

            return Results.Ok(await investments
                .HoldingsPerformanceAsync(
                    ledgerId, spec.AccountIds, spec.SecurityIds, from, to, spec.Interval, today,
                    cancellationToken, spec.Benchmark, spec.ShowInactive)
                .ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // A range past the period cap, a sliding window of no length, an account that is not
            // one of the ledger's brokerages.
            return Results.BadRequest(new { error = ex.Message });
        }
    }
}
