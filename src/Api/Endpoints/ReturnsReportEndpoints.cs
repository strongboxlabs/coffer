using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

using static Coffer.Api.Endpoints.ReportsEndpoints;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The Returns report over HTTP: <c>GET /reports/returns</c> and
/// <c>GET /reports/returns-series</c>.
/// </summary>
/// <remarks>
/// <para>Read by the one spec reader's helpers in <see cref="ReportsEndpoints"/>, whose
/// <see cref="ReportsEndpoints.ReturnsWindow"/> also reads a saved Returns report's
/// window for <c>run_saved_report</c>.</para>
/// </remarks>
public static class ReturnsReportEndpoints
{
    public static IEndpointRouteBuilder MapReturnsReportEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/returns", ReturnsAsync);
        group.MapGet("/returns-series", ReturnsSeriesAsync);

        return routes;
    }

    /// <summary>
    /// <c>GET /reports/returns</c> — time- and money-weighted return over a
    /// window (FU-008). The last of the three surfaces.
    /// </summary>
    /// <remarks>
    /// <para><b>This is a number, not a curve.</b> The result is TWR and MWR
    /// for ONE window, plus start value, end value, net contributions and gain:
    /// the window's change in value that contributions and withdrawals do not
    /// explain (price movement, realized or not, plus dividends and interest, less
    /// fees and investment expenses; not annualized; for the whole scope). A
    /// performance line over time is a different calculation with its own
    /// endpoint, <c>/reports/returns-series</c>, which chains the same
    /// time-weighted return and reads each period end as a mark on it; this
    /// surface does not pretend otherwise by returning a two-point line.</para>
    ///
    /// <para>Passed through whole, for the same reason allocation is. Either
    /// rate can be null with a reason beside it (too short a window, a gap in
    /// valuations), and a caller that read only the rate would plot a zero
    /// where the honest answer is "not computable". <c>accounts</c> carries
    /// every brokerage the window covered at ledger scope, which is the only
    /// safe way to pick accounts: choosing by CURRENT balance silently drops
    /// any account that held money when the window opened and was emptied
    /// before it closed, and a rollover source is exactly that.</para>
    /// </remarks>
    private static async Task<IResult> ReturnsAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        var q = http.Query;

        if (!TryGuid(q["accountId"], out var accountId)) return Bad("accountId", "a GUID");
        if (!TryDate(q["from"], out var fromUtc)) return Bad("from", "an ISO-8601 instant");
        if (!TryDate(q["to"], out var toUtc)) return Bad("to", "an ISO-8601 instant");
        // The caller's local date: "now" is then the end of their today as the
        // register counts it, the instant the overview values investments at.
        if (!TryDay(q["today"], out var today)) return Bad("today", "a yyyy-MM-dd date");

        // Both optional, unlike net-worth history: omitted means
        // since-inception to now, which is exact here rather than invented —
        // the scope resolver derives the start from the ledger's own first
        // flow.
        try
        {
            return Results.Ok(await investments
                .ReturnsAsync(ledgerId, accountId is { } one ? [one] : null, fromUtc, toUtc, today, cancellationToken)
                .ConfigureAwait(false));
        }
        catch (ReportRequestException ex) when (ex.Message == InvestmentReportingRepository.AccountIdsNotBrokerages)
        {
            // An accountId that is not one of the ledger's brokerages, in this route's own
            // words: it takes one account, and its wire is unchanged (ADR-0118).
            return Results.BadRequest(new { error = "accountId is not an investment account of this ledger." });
        }
        catch (ReportRequestException ex)
        {
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/returns-series</c> — the time-weighted index, cumulative gain and
    /// money-weighted return of the 12 months ending there, at the end of each period
    /// (ADR-0104 D6).
    /// </summary>
    /// <remarks>
    /// <para>The window is optional. With no <c>from</c> (and no sliding window) the series
    /// starts at the scope's own inception, and with no <c>to</c> it ends at the caller's
    /// today. <c>to</c> is an exclusive bound, as on <c>/summary</c> and <c>/returns</c>: the
    /// last point is the instant before it, and a calendar year (<c>to</c> the next year's
    /// first day) has twelve month ends. For a window whose last day is no later than the
    /// caller's today, the last point is the figure <c>/returns</c> gives for the same
    /// <c>from</c> and <c>to</c>. A window that ends later stops its last point at the
    /// caller's now, while <c>/returns</c> values the end itself, and so also counts what is
    /// dated between today and that end, scheduled rows included. A window that opens after
    /// the caller's today is a 200 with the combined line and no point on it, and
    /// <c>summary</c> null (ADR-0118 D2).
    /// <c>dateMode=Sliding</c> with <c>windowCount</c>, <c>windowUnit</c> and
    /// <c>windowAlign</c> resolves exactly as on <c>/summary</c>, so a saved report slides.</para>
    /// <para>The window's keys are read by the one spec reader's rules (ADR-0104 D5): a value
    /// by its name in any case, never its number or names joined by a comma; each key once;
    /// an absent <c>windowCount</c> or <c>windowAlign</c> on a sliding window is the one
    /// default set's, twelve and aligned. Where the Returns report's own defaults differ from
    /// the aggregation's they hold, as <c>run_saved_report</c> reads a Returns spec
    /// (<see cref="ReturnsWindow"/>): no <c>dateMode</c> is since inception, not twelve
    /// months. The series' own keys are read once too.</para>
    /// <para>The accounts (ADR-0118): no <c>accountIds</c> is the ledger's line, one is that
    /// brokerage's line alone, in its currency, and several are one combined line for the
    /// group (<c>scope: accounts</c>, in the reporting currency, naming its
    /// <c>accountIds</c>), whose perimeter holds them all, so money moved between two of them
    /// is internal. <c>showEachAccount</c> (absent is off) adds a line per brokerage of the
    /// ledger or the group. An id that is not one of the ledger's brokerages is a 400. The
    /// keys these replace are still read, never written: a legacy <c>accountId</c> as a list
    /// of one, a legacy <c>includeAccounts</c> as <c>showEachAccount</c> when no
    /// <c>accountId</c> is given (<see cref="ReportKindSpecReader.ReadReturnsAccounts"/>).
    /// <c>summary</c> is the combined line's whole range, what <c>/reports/returns</c> computes
    /// for the same accounts from the series' start to its last period end.</para>
    /// <para>The result is passed through whole: a point's rate is null with its reason beside
    /// it. A combined line is converted into the reporting currency (one account's is in its
    /// own), each brokerage's own stays in its currency, and a point that needs a missing rate
    /// is null with the <c>rate_unavailable</c> reason and names it (ADR-0114 D7, D9).</para>
    /// <para><c>benchmark</c> names one of the ledger's benchmark symbols, and every point then
    /// carries its value (ADR-0114 D3). A value that is not a symbol is a 400. A symbol that
    /// is not one of the ledger's is answered, not refused: a saved report keeps its pick
    /// after the symbol is removed, and the result says <c>benchmark_not_in_ledger</c>
    /// (ADR-0114 D1).</para>
    /// </remarks>
    private static async Task<IResult> ReturnsSeriesAsync(
        Guid ledgerId,
        HttpRequest http,
        InvestmentReportingRepository investments,
        TimeProvider clock,
        CancellationToken cancellationToken)
    {
        var q = http.Query;

        // The window by the one reader's rules, then the series' own keys by the same ones,
        // and its accounts by the Returns kind's reader, which also reads the keys they
        // replaced (an open tab from before ADR-0118), as a saved report's are read.
        if (ReadSpec(ledgerId, q, out var read) is { } problem) return Results.BadRequest(new { error = problem });
        foreach (var key in ReturnsSeriesKeys)
            if (q[key].Count > 1) return Results.BadRequest(new { error = $"{key} must be given once." });
        if (ReportKindSpecReader.ReadReturnsAccounts(read!, name => q[name], out var accountIds, out var showEachAccount)
            is { } accountsProblem)
            return Results.BadRequest(new { error = accountsProblem });
        string? One(string key) => q[key] is [var only] ? only : null;

        // A day is refused by the engine, which names what it takes; no interval at all is
        // not one.
        if (!TryName(One("interval"), out ReportTimeBucket? asked) || asked == ReportTimeBucket.None)
            return Bad("interval", "Month, Quarter or Year");
        if (!TryDay(One("today"), out var today)) return Bad("today", "a yyyy-MM-dd date");
        var benchmark = One("benchmark");
        if (string.IsNullOrEmpty(benchmark)) benchmark = null;
        else if (!BenchmarkSymbol.IsValid(benchmark)) return Bad("benchmark", "a benchmark symbol, such as VT");

        var interval = asked ?? ReportTimeBucket.Month;
        var spec = ReturnsWindow(read!, name => q[name], interval);

        try
        {
            // Resolved here, against the caller's day, as /summary does: with no day sent,
            // the register's fallback, the server's UTC date (ADR-0104 D5).
            var (from, to) = spec.ResolveWindow(
                ScheduledBoundary.LastCountedInstant(today, clock),
                ScheduledBoundary.ScheduledFrom(today, clock));

            return Results.Ok(await investments
                .ReturnsSeriesAsync(
                    ledgerId, accountIds, showEachAccount, from, to, interval, today,
                    cancellationToken, benchmark)
                .ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // A daily interval, a range past the period cap, a sliding window of no length,
            // an account that is not one of the ledger's brokerages.
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>The returns series' keys beside its window's and its accounts', each read
    /// once (<c>accountIds</c> is the one reader's; <c>showEachAccount</c>, <c>accountId</c>
    /// and <c>includeAccounts</c> the Returns kind's, <see cref="ReportKindSpecReader.ReadReturnsAccounts"/>).</summary>
    private static readonly string[] ReturnsSeriesKeys = ["interval", "benchmark", "today"];
}
