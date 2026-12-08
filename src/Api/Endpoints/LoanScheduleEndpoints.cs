using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

using static Coffer.Api.Endpoints.ReportsEndpoints;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The Loan schedule report over HTTP (FU-112, ADR-0118).
/// </summary>
public static class LoanScheduleEndpoints
{
    public static IEndpointRouteBuilder MapLoanScheduleEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/loan-schedule", ScheduleAsync);

        return routes;
    }

    /// <summary>
    /// <c>GET /reports/loan-schedule</c> — every payment still to come on one loan, split into
    /// interest and principal as its managed payment reminder splits it, with escrow beside
    /// them, and when the loan is paid off.
    /// </summary>
    /// <remarks>
    /// <c>loanAccountId</c> (the ledger's first loan account by name when absent) and
    /// <c>today</c>, the caller's local date. A loan the schedule cannot list (no terms, no
    /// dates, nothing owed, a payment that never pays it off; or no loan account at all)
    /// answers 200 with its <c>state</c> and no rows. Only a request that cannot be read, or
    /// a <c>loanAccountId</c> that is not one of the ledger's loan accounts, is a 400
    /// <c>{ error }</c>.
    /// </remarks>
    private static async Task<IResult> ScheduleAsync(
        Guid ledgerId,
        HttpRequest http,
        LoanScheduleRepository loans,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadSpec(ledgerId, q, out var core) is { } problem) return Results.BadRequest(new { error = problem });
        if (ReportKindSpecReader.ReadLoanSchedule(core!, name => q[name], out var spec) is { } kindProblem)
            return Results.BadRequest(new { error = kindProblem });
        if (q["today"].Count > 1) return Results.BadRequest(new { error = "today must be given once." });
        if (!TryDay(q["today"], out var today)) return Bad("today", "a yyyy-MM-dd date");

        try
        {
            return Results.Ok(await loans.ScheduleAsync(spec!, today, cancellationToken).ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // A loanAccountId that is not one of the ledger's loan accounts.
            return Results.BadRequest(new { error = ex.Message });
        }
    }
}
