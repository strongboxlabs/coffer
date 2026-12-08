using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

using static Coffer.Api.Endpoints.ReportsEndpoints;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The holdings reports over HTTP (ADR-0118): <c>GET /reports/portfolio</c> and its lots,
/// <c>GET /reports/allocation</c> and its holdings.
/// </summary>
/// <remarks>
/// <para>Each reads its request with the one spec reader
/// (<see cref="ReportsEndpoints.ReadSpec(Guid, IQueryCollection, out ReportSpec?)"/>), then
/// its kind's own keys (<c>ReportKindSpecReader</c>), so a request and a saved report read
/// alike. <c>today</c> is the caller's local date, a request parameter never stored. A drill
/// takes the report's request and names the figure it opens; its total is computed by the
/// code that computed that figure, in the same read (ADR-0117 D2).</para>
/// </remarks>
public static class PortfolioReportEndpoints
{
    public static IEndpointRouteBuilder MapPortfolioReportEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/portfolio", PortfolioAsync);
        group.MapGet("/portfolio/lots", PortfolioLotsAsync);
        group.MapGet("/allocation", AllocationAsync);
        group.MapGet("/allocation/holdings", AllocationHoldingsAsync);

        return routes;
    }

    /// <summary>
    /// <c>GET /reports/portfolio</c> — what the chosen brokerages held at the end of one day:
    /// shares, price, value, cost basis and unrealized gain per security, and each
    /// brokerage's cash (ADR-0118).
    /// </summary>
    /// <remarks>
    /// <para><c>asOf</c> (Today, EndOfLastMonth, EndOfLastQuarter, EndOfLastYear, or a
    /// <c>yyyy-MM-dd</c> day; Today when absent), <c>grouping</c> (Security or Account;
    /// Security), <c>accountIds</c> (brokerages; all when absent), <c>securityIds</c> and
    /// <c>today</c>. A day after today is refused: there are no projected holdings.</para>
    /// </remarks>
    private static async Task<IResult> PortfolioAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadPortfolio(ledgerId, q, out var spec, out var today) is { } refused) return refused;

        try
        {
            return Results.Ok(await investments.PortfolioAsync(spec!, today, cancellationToken).ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // As of after today; an account that is not one of the ledger's brokerages.
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/portfolio/lots</c> — the open lots of one portfolio row: the
    /// portfolio's request plus <c>securityId</c> and, for a row of the Account grouping,
    /// <c>accountId</c> (absent: every chosen brokerage). Its total EQUALS the row's shares,
    /// cost basis and value.
    /// </summary>
    private static async Task<IResult> PortfolioLotsAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadPortfolio(ledgerId, q, out var spec, out var today) is { } refused) return refused;
        if (q["securityId"].Count > 1) return Results.BadRequest(new { error = "securityId must be given once." });
        if (q["accountId"].Count > 1) return Results.BadRequest(new { error = "accountId must be given once." });
        if (!Guid.TryParse(q["securityId"].ToString(), out var securityId)) return Bad("securityId", "a GUID");
        Guid? accountId = null;
        if (!string.IsNullOrEmpty(q["accountId"]))
        {
            if (!Guid.TryParse(q["accountId"].ToString(), out var account)) return Bad("accountId", "a GUID");
            accountId = account;
        }

        try
        {
            return Results.Ok(await investments
                .PortfolioLotsAsync(spec!, securityId, accountId, today, cancellationToken)
                .ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // The report's refusals, and a row the report does not have.
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/allocation</c> — portfolio composition at the end of one day
    /// (FU-008, ADR-0118). The one report shape where a proportional chart is honest,
    /// because shares of a whole cannot go negative.
    /// </summary>
    /// <remarks>
    /// <para><c>asOf</c> (a preset or a day; Today when absent), <c>grouping</c> (AssetClass,
    /// Region, Vehicle, Security or Account; AssetClass), <c>accountIds</c> (brokerages; all
    /// when absent) and <c>today</c>. The home Investments widget sends only
    /// <c>grouping</c> and <c>today</c>.</para>
    /// <para>The response is passed through WHOLE rather than reduced to
    /// buckets, and that is the point. Two fields decide whether the buckets
    /// may be drawn as a complete picture at all:</para>
    /// <list type="bullet">
    ///   <item><c>undecomposedMultiAssets</c> — a multi-asset fund with no
    ///   component weights sits entirely in one opaque bucket and understates
    ///   every other one: the more of a portfolio such a fund holds, the
    ///   further below its true share equity reads. A pie drawn over that is confidently wrong, so the caller gets the flag.</item>
    ///   <item><c>excludedBrokerageCash</c> — <c>totalMarketValue</c> is
    ///   SECURITIES ONLY. Uninvested cash has no asset class, so a chart that
    ///   treats the buckets as the whole portfolio is short by this.</item>
    /// </list>
    /// </remarks>
    private static async Task<IResult> AllocationAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        if (ReadAllocation(ledgerId, q, out var spec, out var today) is { } refused) return refused;

        try
        {
            return Results.Ok(await investments.AllocationReportAsync(spec!, today, cancellationToken)
                .ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/allocation/holdings</c> — the holdings one allocation row is made
    /// of: the allocation's request plus <c>bucket</c> (the row's label, under AssetClass,
    /// Region and Vehicle, "Unclassified" included) or <c>bucketId</c> (the row's security
    /// or brokerage, under Security and Account). Its total EQUALS the row's value.
    /// </summary>
    /// <remarks>
    /// <c>bucket</c> here names a row, not the aggregation's period, so it is kept from the
    /// one spec reader, which would read it as one (an allocation has no period).
    /// </remarks>
    private static async Task<IResult> AllocationHoldingsAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        var q = http.Query;
        var bucketValues = q["bucket"];
        var specQuery = new QueryCollection(q
            .Where(kv => !string.Equals(kv.Key, "bucket", StringComparison.OrdinalIgnoreCase))
            .ToDictionary(kv => kv.Key, kv => kv.Value, StringComparer.OrdinalIgnoreCase));
        if (ReadAllocation(ledgerId, specQuery, out var spec, out var today) is { } refused) return refused;

        string? bucket = null;
        Guid? bucketId = null;
        if (spec!.Grouping is ReportGrouping.Security or ReportGrouping.Account)
        {
            if (q["bucketId"].Count > 1) return Results.BadRequest(new { error = "bucketId must be given once." });
            if (!Guid.TryParse(q["bucketId"].ToString(), out var id)) return Bad("bucketId", "a GUID");
            bucketId = id;
        }
        else
        {
            if (bucketValues.Count > 1) return Results.BadRequest(new { error = "bucket must be given once." });
            bucket = bucketValues.ToString();
            if (string.IsNullOrEmpty(bucket)) return Bad("bucket", "an allocation row's label");
        }

        try
        {
            return Results.Ok(await investments
                .AllocationHoldingsAsync(spec, bucket, bucketId, today, cancellationToken)
                .ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>The Portfolio request: the one spec reader, the kind's keys, then
    /// <c>today</c>. Null when it reads; else the 400.</summary>
    private static IResult? ReadPortfolio(
        Guid ledgerId, IQueryCollection q, out PortfolioSpec? spec, out DateOnly? today)
    {
        spec = null;
        today = null;
        if (ReadSpec(ledgerId, q, out var core) is { } problem) return Results.BadRequest(new { error = problem });
        if (ReportKindSpecReader.ReadPortfolio(core!, name => q[name], out spec) is { } kindProblem)
            return Results.BadRequest(new { error = kindProblem });
        if (!TryDay(q["today"], out today)) return Bad("today", "a yyyy-MM-dd date");
        return null;
    }

    /// <summary>The Asset allocation request, read as <see cref="ReadPortfolio"/> reads its.</summary>
    private static IResult? ReadAllocation(
        Guid ledgerId, IQueryCollection q, out AllocationSpec? spec, out DateOnly? today)
    {
        spec = null;
        today = null;
        if (ReadSpec(ledgerId, q, out var core) is { } problem) return Results.BadRequest(new { error = problem });
        if (ReportKindSpecReader.ReadAllocation(core!, name => q[name], out spec) is { } kindProblem)
            return Results.BadRequest(new { error = kindProblem });
        if (!TryDay(q["today"], out today)) return Bad("today", "a yyyy-MM-dd date");
        return null;
    }
}
