using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Errors;

using static Coffer.Api.Endpoints.ReportsEndpoints;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The Capital gains and Investment income reports over HTTP (ADR-0118):
/// <c>GET /reports/gains</c> and its sales, <c>GET /reports/investment-income</c> and its
/// lines, one page of them or every one as a file.
/// </summary>
/// <remarks>
/// <para>Each reads its request with the one spec reader
/// (<see cref="ReportsEndpoints.ReadSpec(Guid, IQueryCollection, out ReportSpec?)"/>), then
/// its kind's own keys (<c>ReportKindSpecReader</c>), so a request and a saved report read
/// alike. <c>today</c> is the caller's local date, a request parameter never stored. Both
/// reports stop at the register's Scheduled boundary whatever range they are given: a sale
/// or a payment dated after today has not happened.</para>
/// <para>A drill takes the report's request and names the figure it opens; its total is
/// that figure, from the report computed in the same read (ADR-0117 D2). A drill that names
/// no figure of the report is a 400 <c>{ error }</c>, as every refusal here is.</para>
/// </remarks>
public static class InvestmentReportEndpoints
{
    public static IEndpointRouteBuilder MapInvestmentReportEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/gains", GainsAsync);
        group.MapGet("/gains/sales", GainSalesAsync);
        group.MapGet("/investment-income", IncomeAsync);
        group.MapGet("/investment-income/lines", IncomeLinesAsync);
        group.MapGet("/investment-income/lines.csv", IncomeLinesCsvAsync);

        return routes;
    }

    /// <summary>
    /// <c>GET /reports/gains</c> — realized gains on the sales in a range: proceeds, cost,
    /// short- and long-term gain and total gain, by security, by account or by tax treatment,
    /// optionally per period.
    /// </summary>
    /// <remarks>
    /// The range keys, <c>bucket</c> (None, Month, Quarter or Year; None), <c>grouping</c>
    /// (Security, Account or TaxTreatment; Security), <c>accountIds</c> (brokerages; all when
    /// absent), <c>securityIds</c>, <c>taxTreatments</c> (Taxable, TaxDeferred, TaxFree,
    /// Other, NotSet) and <c>today</c>. Each sale counts under its brokerage's tax treatment;
    /// a brokerage with none is NotSet, never Taxable (ADR-0066).
    /// </remarks>
    private static async Task<IResult> GainsAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        if (ReadGains(ledgerId, http.Query, out var spec, out var today) is { } refused) return refused;

        try
        {
            return Results.Ok(await investments.GainsReportAsync(spec!, today, cancellationToken).ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // A window that does not resolve; an account that is not one of the ledger's
            // brokerages.
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/gains/sales</c> — one page of the sales behind one figure of the
    /// Capital gains report, newest first, each with the lots it consumed and their term: the
    /// report's request plus <c>drillGroupId</c> (a security or a brokerage) or
    /// <c>drillGroupKey</c> (a tax treatment), and <c>drillPeriod</c>; no group is every sale
    /// (the Total row). <c>offset</c> and <c>limit</c> (1 to 100; 100), as the income lines
    /// are paged. Its total EQUALS the figure clicked, and the sales behind it add up to it.
    /// </summary>
    private static async Task<IResult> GainSalesAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadGains(ledgerId, q, out var spec, out var today) is { } refused) return refused;
        foreach (var key in (string[])["drillGroupId", "drillGroupKey", "drillPeriod"])
            if (q[key].Count > 1) return Results.BadRequest(new { error = $"{key} must be given once." });

        if (!TryGuid(q["drillGroupId"].ToString(), out var groupId)) return Bad("drillGroupId", "a GUID");
        if (!TryName(q["drillGroupKey"].ToString(), out ReportTaxTreatment? groupKey))
            return Bad("drillGroupKey", "Taxable, TaxDeferred, TaxFree, Other or NotSet");
        if (groupId is not null && groupKey is not null)
            return Results.BadRequest(new { error = "A drill names one group: drillGroupId or drillGroupKey." });
        var period = q["drillPeriod"].ToString();
        foreach (var key in (string[])["offset", "limit"])
            if (q[key].Count > 1) return Results.BadRequest(new { error = $"{key} must be given once." });
        if (!TryInt(q["offset"].ToString(), out var offset) || offset is < 0)
            return Bad("offset", "a whole number, 0 or more");
        if (!TryInt(q["limit"].ToString(), out var limit) || limit is < 1 or > ReportLinesQuery.MaxLimit)
            return Bad("limit", $"a whole number from 1 to {ReportLinesQuery.MaxLimit}");

        try
        {
            return Results.Ok(await investments
                .GainSalesAsync(spec!, new GainsDrill(groupId, groupKey, string.IsNullOrEmpty(period) ? null : period),
                    offset ?? 0, limit ?? ReportLinesQuery.MaxLimit, today, cancellationToken)
                .ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // The report's refusals, and a figure the report does not have.
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/investment-income</c> — what payments booked to income categories
    /// from the chosen brokerages came to, by category, security or account, optionally per
    /// period, in the summary's own shape (<see cref="ReportSummaryDto"/>).
    /// </summary>
    /// <remarks>
    /// The range keys, <c>bucket</c> (None, Month, Quarter or Year; None), <c>grouping</c>
    /// (Category, Security or Account; Category), <c>accountIds</c> (brokerages; all when
    /// absent), <c>securityIds</c> and <c>today</c>. A reinvested dividend counts as a cash
    /// one does: it is booked to an income category the same way.
    /// </remarks>
    private static async Task<IResult> IncomeAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        if (ReadIncome(ledgerId, http.Query, out var spec, out var today) is { } refused) return refused;

        try
        {
            return Results.Ok(await investments.IncomeReportAsync(spec!, today, cancellationToken).ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/investment-income/lines</c> — one page of the payments behind one
    /// figure of the Investment income report, newest first: the report's request plus
    /// <c>drillGroupId</c> (a category, security or brokerage) or <c>drillNoGroup=true</c>
    /// (the payments with no security, or no brokerage), and <c>drillPeriod</c>; no group is
    /// every payment (the Total row). <c>offset</c> and <c>limit</c> (1 to 100; 100). Its
    /// total EQUALS the figure clicked.
    /// </summary>
    private static async Task<IResult> IncomeLinesAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadIncome(ledgerId, q, out var spec, out var today) is { } refused) return refused;
        if (ReadIncomeDrill(q, out var drill) is { } drillProblem) return Results.BadRequest(new { error = drillProblem });
        foreach (var key in (string[])["offset", "limit"])
            if (q[key].Count > 1) return Results.BadRequest(new { error = $"{key} must be given once." });
        if (!TryInt(q["offset"].ToString(), out var offset) || offset is < 0)
            return Bad("offset", "a whole number, 0 or more");
        if (!TryInt(q["limit"].ToString(), out var limit) || limit is < 1 or > ReportLinesQuery.MaxLimit)
            return Bad("limit", $"a whole number from 1 to {ReportLinesQuery.MaxLimit}");

        try
        {
            return Results.Ok(await investments
                .IncomeLinesAsync(spec!, drill, offset ?? 0, limit ?? ReportLinesQuery.MaxLimit, today, cancellationToken)
                .ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/investment-income/lines.csv</c> — every payment of the same question
    /// as a CSV file (<see cref="InvestmentIncomeLinesCsv"/>), named by <c>filename</c>. With
    /// no drill parameter it is every payment of the report: its "Transactions as CSV".
    /// </summary>
    /// <remarks>
    /// Held as <c>/reports/lines.csv</c> holds its file (ADR-0117 D7): checked before a byte is
    /// written, built whole in memory under <see cref="ReportExportMemoryGate"/>'s slot and
    /// cap, 422 <c>report-export-busy</c> while every slot is held and 422
    /// <c>report-export-too-large</c> past the cap, and sent 64 KiB at a time.
    /// </remarks>
    private static async Task<IResult> IncomeLinesCsvAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        ReportExportMemoryGate gate,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadIncome(ledgerId, q, out var spec, out var today) is { } refused) return refused;
        if (ReadIncomeDrill(q, out var drill) is { } drillProblem) return Results.BadRequest(new { error = drillProblem });
        if (q["filename"].Count > 1) return Results.BadRequest(new { error = "filename must be given once." });

        var slot = gate.TryEnter();
        if (slot is null)
            return BusinessError.Problem(BusinessError.Codes.ReportExportBusy, ReportLinesEndpoints.BusyDetail(gate.Slots));
        http.HttpContext.Response.RegisterForDispose(slot);
        var sending = false;
        try
        {
            InvestmentIncomeLinesExport export;
            try
            {
                export = await investments.IncomeLinesExportAsync(spec!, drill, today, cancellationToken)
                    .ConfigureAwait(false);
            }
            catch (ReportRequestException ex)
            {
                return Results.BadRequest(new { error = ex.Message });
            }

            var file = await InvestmentIncomeLinesCsv.BufferAsync(export, gate.MaxExportBytes, cancellationToken)
                .ConfigureAwait(false);
            if (file is null)
                return BusinessError.Problem(BusinessError.Codes.ReportExportTooLarge, ReportLinesCsv.TooLargeDetail);

            file.Position = 0;
            sending = true;
            return Results.Stream(file, ReportLinesCsv.ContentType, ReportLinesCsv.FileName(q["filename"]));
        }
        finally
        {
            // A refused or failed export holds no buffer, so its slot is free at once.
            if (!sending) slot.Dispose();
        }
    }

    /// <summary>The Capital gains request: the one spec reader, the kind's keys, then
    /// <c>today</c>. Null when it reads; else the 400.</summary>
    private static IResult? ReadGains(Guid ledgerId, IQueryCollection q, out GainsSpec? spec, out DateOnly? today)
    {
        spec = null;
        today = null;
        if (ReadSpec(ledgerId, q, out var core) is { } problem) return Results.BadRequest(new { error = problem });
        if (ReportKindSpecReader.ReadGains(core!, name => q[name], out spec) is { } kindProblem)
            return Results.BadRequest(new { error = kindProblem });
        if (q["today"].Count > 1) return Results.BadRequest(new { error = "today must be given once." });
        if (!TryDay(q["today"], out today)) return Bad("today", "a yyyy-MM-dd date");
        return null;
    }

    /// <summary>The Investment income request, read as <see cref="ReadGains"/> reads its.</summary>
    private static IResult? ReadIncome(Guid ledgerId, IQueryCollection q, out IncomeSpec? spec, out DateOnly? today)
    {
        spec = null;
        today = null;
        if (ReadSpec(ledgerId, q, out var core) is { } problem) return Results.BadRequest(new { error = problem });
        if (ReportKindSpecReader.ReadIncome(core!, name => q[name], out spec) is { } kindProblem)
            return Results.BadRequest(new { error = kindProblem });
        if (q["today"].Count > 1) return Results.BadRequest(new { error = "today must be given once." });
        if (!TryDay(q["today"], out today)) return Bad("today", "a yyyy-MM-dd date");
        return null;
    }

    /// <summary>
    /// The figure an income drill names: <c>drillGroupId</c> or <c>drillNoGroup</c> (at most
    /// one; neither is the Total row) and <c>drillPeriod</c>. No drill key at all is null:
    /// every payment of the report. Whether the report has that figure is the repository's
    /// to judge.
    /// </summary>
    private static string? ReadIncomeDrill(IQueryCollection q, out IncomeDrill? drill)
    {
        drill = null;
        foreach (var key in (string[])["drillGroupId", "drillNoGroup", "drillPeriod"])
            if (q[key].Count > 1) return $"{key} must be given once.";
        if (!TryGuid(q["drillGroupId"].ToString(), out var groupId)) return Problem("drillGroupId", "a GUID");
        var noGroup = IsTrue(q["drillNoGroup"] is [var flag] ? flag : null);
        if (groupId is not null && noGroup) return "A drill names one group: drillGroupId or drillNoGroup.";
        var period = q["drillPeriod"].ToString();
        if (groupId is null && !noGroup && string.IsNullOrEmpty(period)) return null;
        drill = new IncomeDrill(groupId, noGroup, string.IsNullOrEmpty(period) ? null : period);
        return null;
    }
}
