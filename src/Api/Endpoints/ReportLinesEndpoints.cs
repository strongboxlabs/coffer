using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Errors;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The transactions behind a report: <c>GET /reports/lines</c>, one page of them, and
/// <c>GET /reports/lines.csv</c>, every one of them as a file.
/// </summary>
/// <remarks>
/// <para>One route for two lists. Without <c>kind</c> it is a drill-down: the postings
/// behind one figure of the summary the same spec draws, named by the figure's group
/// (<c>drillGroupId</c>, <c>drillPayee</c>, <c>drillNoPayee</c>, <c>drillUntagged</c>,
/// <c>drillKind</c>, or <c>drillRest</c> for Other; none for the Total row), its period
/// (<c>drillPeriod</c>, a label as the summary's rows carry it; none for the whole range)
/// and its window (<c>drillWindow=previous</c> for a Previous figure). Its <c>total</c> is
/// that figure, computed by the code that computed the cell. With
/// <c>kind=transactions</c> it is the Transactions report: real accounts' lines, one for
/// each account a transaction touches, narrowed by <c>kinds</c> and sorted by
/// <c>sortBy</c>/<c>sortDir</c>, with money in, money out and net beside them.</para>
/// <para>The spec is read by <see cref="ReportsEndpoints.ReadSpec(Guid, IQueryCollection, out ReportSpec?)"/>,
/// the one reader, so a drill asks exactly the question the summary answered. A GET with
/// query parameters for the reason the summary is one: a list behind a figure is a URL.</para>
/// <para>A value that cannot be read, or a drill that names no figure of its summary, is a
/// 400 <c>{ error }</c>, as on the summary.</para>
/// </remarks>
public static class ReportLinesEndpoints
{
    public static IEndpointRouteBuilder MapReportLinesEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/lines", LinesAsync);
        group.MapGet("/lines.csv", LinesCsvAsync);

        return routes;
    }

    /// <summary><c>GET /reports/lines</c>: a page of lines (<c>offset</c>, <c>limit</c> up
    /// to <see cref="ReportLinesQuery.MaxLimit"/>, which is also its default).</summary>
    private static async Task<IResult> LinesAsync(
        Guid ledgerId,
        HttpRequest http,
        ReportingRepository reporting,
        CancellationToken cancellationToken)
    {
        if (ReadQuery(ledgerId, http.Query, paged: true, out var query, out var today) is { } problem)
            return Results.BadRequest(new { error = problem });

        try
        {
            return Results.Ok(await reporting.LinesAsync(query!, today, cancellationToken).ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // A drill that names no figure of its summary, or a window that does not
            // resolve: the caller's to read (FU-095).
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// <c>GET /reports/lines.csv</c>: every line of the same question, as a CSV file
    /// (<see cref="ReportLinesCsv"/>), named by <c>filename</c>.
    /// </summary>
    /// <remarks>
    /// <para>The question is checked and its window resolved before the first byte is
    /// written, so a refusal is still a 400.</para>
    /// <para>The file is then written whole, in the one snapshot the export reads, into a
    /// buffer in memory, never on disk, and the snapshot is ended before the first byte is
    /// sent. A client that reads slowly holds that buffer, never a database connection or a
    /// snapshot that holds back vacuum: one that held them for as long as a download took
    /// could take every connection the instance has. The buffer is handed to the server
    /// 64 KiB at a time, each chunk once the last is taken, so a slow download holds no second
    /// copy of the file.</para>
    /// <para>The buffer holds at most <see cref="ReportLinesCsv.MaxExportBytes"/> (ADR-0117
    /// D7). A file that would be larger is refused with 422 <c>report-export-too-large</c>
    /// before any byte of it is sent: nothing past the cap is kept and no line is built past
    /// it, though the driver still reads and discards the query's remaining rows before the
    /// snapshot and its connection are released, at the database's pace, never the
    /// client's.</para>
    /// <para>At most <see cref="ReportExportMemoryGate.Slots"/> exports are held at once
    /// (<see cref="ReportExportMemoryGate"/>): as many as the GC's heap holds, from one to
    /// four (<see cref="ReportExportMemoryGate.SlotsFor"/>). The slot is taken before the
    /// lines are read and held until the response has completed, since the buffer lives until
    /// the download ends; a refusal releases it at once. One more export while every slot is
    /// held is refused at once with 422 <c>report-export-busy</c>, whose detail names the
    /// count, and can be retried.</para>
    /// </remarks>
    private static async Task<IResult> LinesCsvAsync(
        Guid ledgerId,
        HttpRequest http,
        ReportingRepository reporting,
        ReportExportMemoryGate gate,
        CancellationToken cancellationToken)
    {
        if (ReadQuery(ledgerId, http.Query, paged: false, out var query, out var today) is { } problem)
            return Results.BadRequest(new { error = problem });
        if (http.Query["filename"].Count > 1)
            return Results.BadRequest(new { error = "filename must be given once." });

        var slot = gate.TryEnter();
        if (slot is null)
            return BusinessError.Problem(BusinessError.Codes.ReportExportBusy, BusyDetail(gate.Slots));
        // Released when the response has completed, however it ends: a download the client
        // finishes or abandons alike.
        http.HttpContext.Response.RegisterForDispose(slot);
        var sending = false;
        try
        {
            ReportLinesExport export;
            try
            {
                export = await reporting.ExportLinesAsync(query!, today, cancellationToken).ConfigureAwait(false);
            }
            catch (ReportRequestException ex)
            {
                return Results.BadRequest(new { error = ex.Message });
            }

            MemoryStream? file;
            await using (export.ConfigureAwait(false))
                file = await ReportLinesCsv.BufferAsync(export, gate.MaxExportBytes, cancellationToken).ConfigureAwait(false);

            if (file is null)
                return BusinessError.Problem(BusinessError.Codes.ReportExportTooLarge, ReportLinesCsv.TooLargeDetail);

            // A stream result copies the buffer to the body 64 KiB at a time, awaiting each
            // write, takes its length for Content-Length and disposes it once sent. Never one
            // write of the whole buffer, nor MemoryStream's CopyToAsync or WriteTo, which
            // write all that remains in one call: the server would take a second whole copy.
            file.Position = 0;
            sending = true;
            return Results.Stream(file, ReportLinesCsv.ContentType, ReportLinesCsv.FileName(http.Query["filename"]));
        }
        finally
        {
            // A refused or failed export holds no buffer, so its slot is free at once.
            if (!sending) slot.Dispose();
        }
    }

    /// <summary>The refusal while every one of the gate's <paramref name="slots"/> is held,
    /// naming how many the server holds.</summary>
    internal static string BusyDetail(int slots) =>
        slots == 1
            ? "Another export is being prepared or downloaded, and the server holds one at a time in memory. "
              + "Try again in a moment."
            : $"Other exports are being prepared or downloaded, and the server holds {slots} at a time in memory. "
              + "Try again in a moment.";

    /// <summary>The keys besides the spec's that carry one value.</summary>
    private static readonly string[] ScalarKeys =
    [
        "kind", "today", "offset", "limit", "sortBy", "sortDir",
        "drillGroupId", "drillPayee", "drillNoPayee", "drillUntagged", "drillKind", "drillRest",
        "drillPeriod", "drillWindow",
    ];

    /// <summary>The keys that name a drill's figure, which a transaction list has none of.</summary>
    private static readonly string[] DrillKeys =
    [
        "drillGroupId", "drillPayee", "drillNoPayee", "drillUntagged", "drillKind", "drillRest",
        "drillPeriod", "drillWindow",
    ];

    /// <summary>
    /// The aggregation's sorts, which order a summary's rows in the browser: carried by a
    /// spec, they say nothing about a list of lines, which keeps its default order.
    /// </summary>
    private static readonly string[] SummarySorts = ["Group", "Total", "Average", "Percent", "Change"];

    /// <summary>
    /// A lines request: the spec, as the summary reads it, and the list's own keys.
    /// </summary>
    /// <param name="paged">Whether <c>offset</c> and <c>limit</c> are read: an export has
    /// no pages.</param>
    /// <returns>A message for the caller when a parameter cannot be read, with
    /// <paramref name="query"/> null; or null, with the query.</returns>
    internal static string? ReadQuery(
        Guid ledgerId, IQueryCollection q, bool paged, out ReportLinesQuery? query, out DateOnly? today)
    {
        ArgumentNullException.ThrowIfNull(q);
        query = null;
        today = null;

        foreach (var key in ScalarKeys)
            if (q[key].Count > 1) return $"{key} must be given once.";
        string? One(string key) => q[key] is { Count: 1 } values ? values[0] : null;

        if (ReportsEndpoints.ReadSpec(ledgerId, q, out var spec) is { } problem) return problem;

        var kind = One("kind");
        var listed = string.Equals(kind, "transactions", StringComparison.OrdinalIgnoreCase);
        if (!string.IsNullOrEmpty(kind) && !listed)
            return "kind must be transactions, or absent for the transactions behind a figure.";

        if (!ReportsEndpoints.TryDay(One("today"), out today)) return ReportsEndpoints.Problem("today", "a yyyy-MM-dd date");

        var offset = 0;
        var limit = ReportLinesQuery.MaxLimit;
        if (paged)
        {
            if (!ReportsEndpoints.TryInt(One("offset"), out var o) || o is < 0)
                return ReportsEndpoints.Problem("offset", "a whole number, 0 or more");
            if (!ReportsEndpoints.TryInt(One("limit"), out var l) || l is < 1 or > ReportLinesQuery.MaxLimit)
                return ReportsEndpoints.Problem("limit", $"a whole number from 1 to {ReportLinesQuery.MaxLimit}");
            offset = o ?? 0;
            limit = l ?? ReportLinesQuery.MaxLimit;
        }

        if (ReadListing(key => q[key], out var sortBy, out var descending, out var kinds) is { } listingProblem)
            return listingProblem;

        ReportDrill? drill = null;
        if (listed)
        {
            if (DrillKeys.FirstOrDefault(q.ContainsKey) is { } drillKey)
                return $"{drillKey} names a figure of a summary; the Transactions report has none.";
        }
        else if (ReadDrill(One, out drill) is { } drillProblem)
        {
            return drillProblem;
        }

        query = new ReportLinesQuery
        {
            Spec = spec!,
            Drill = drill,
            Kinds = kinds,
            SortBy = sortBy,
            Descending = descending,
            Offset = offset,
            Limit = limit,
        };
        return null;
    }

    /// <summary>
    /// The Transactions report's own keys: <c>sortBy</c> (Date when absent, or when it is one
    /// of the aggregation's sorts), <c>sortDir</c> (desc when absent) and <c>kinds</c> (every
    /// line when absent). Read from a request's query or from a saved report's stored spec
    /// (<see cref="ReportsEndpoints.StoredValues"/>), so a saved Transactions report runs in
    /// the order and with the kinds the app runs it with.
    /// </summary>
    /// <returns>A message for the caller when a key cannot be read; or null.</returns>
    internal static string? ReadListing(
        Func<string, IReadOnlyList<string?>> values, out ReportLinesSort sortBy, out bool descending,
        out IReadOnlyList<ReportLineKind>? kinds)
    {
        ArgumentNullException.ThrowIfNull(values);
        sortBy = ReportLinesSort.Date;
        descending = true;
        kinds = null;

        foreach (var key in (string[])["sortBy", "sortDir"])
            if (values(key).Count > 1) return $"{key} must be given once.";
        string? One(string key) => values(key) is [var only] ? only : null;

        var sortByRaw = One("sortBy");
        if (!ReportsEndpoints.TryName(sortByRaw, out ReportLinesSort? sort))
        {
            if (!SummarySorts.Contains(sortByRaw!.Trim(), StringComparer.OrdinalIgnoreCase))
                return ReportsEndpoints.Problem("sortBy", "Date, Amount or Payee");
        }
        else if (sort is { } named) sortBy = named;

        var direction = One("sortDir")?.Trim().ToLowerInvariant() switch
        {
            null or "" or "desc" => true,
            "asc" => false,
            _ => (bool?)null,
        };
        if (direction is not { } isDescending) return ReportsEndpoints.Problem("sortDir", "asc or desc");
        descending = isDescending;

        List<ReportLineKind> listed = [];
        foreach (var raw in values("kinds"))
        {
            if (string.IsNullOrEmpty(raw)) continue;
            if (!ReportsEndpoints.TryName(raw, out ReportLineKind? k)) return ReportsEndpoints.Problem("kinds", "Expense, Income or Transfer");
            if (!listed.Contains(k!.Value)) listed.Add(k.Value);
        }
        kinds = listed.Count > 0 ? listed : null;
        return null;
    }

    /// <summary>
    /// The figure a drill names: its group (at most one selector; none is the Total row),
    /// its period and its window. Whether the summary has that figure is the repository's
    /// to judge, against the spec.
    /// </summary>
    private static string? ReadDrill(Func<string, string?> one, out ReportDrill? drill)
    {
        drill = null;
        if (!ReportsEndpoints.TryGuid(one("drillGroupId"), out var groupId))
            return ReportsEndpoints.Problem("drillGroupId", "a GUID");
        if (!ReportsEndpoints.TryName(one("drillKind"), out ReportCategoryKind? categoryKind))
            return ReportsEndpoints.Problem("drillKind", "Expense, Income or Adjustment");
        var payee = one("drillPayee");
        var noPayee = ReportsEndpoints.IsTrue(one("drillNoPayee"), absent: false);
        var untagged = ReportsEndpoints.IsTrue(one("drillUntagged"), absent: false);
        var rest = ReportsEndpoints.IsTrue(one("drillRest"), absent: false);

        (bool Given, ReportDrillBy By)[] selectors =
        [
            (groupId is not null, ReportDrillBy.Group),
            (!string.IsNullOrEmpty(payee), ReportDrillBy.Payee),
            (noPayee, ReportDrillBy.NoPayee),
            (untagged, ReportDrillBy.Untagged),
            (categoryKind is not null, ReportDrillBy.Kind),
            (rest, ReportDrillBy.Rest),
        ];
        var named = selectors.Where(s => s.Given).Select(s => s.By).ToList();
        if (named.Count > 1)
            return "A drill names one group: one of drillGroupId, drillPayee, drillNoPayee, drillUntagged, "
                   + "drillKind or drillRest.";

        var window = one("drillWindow")?.Trim().ToLowerInvariant();
        if (window is not (null or "" or "current" or "previous"))
            return ReportsEndpoints.Problem("drillWindow", "current or previous");
        var period = one("drillPeriod");

        drill = new ReportDrill
        {
            By = named.Count == 1 ? named[0] : ReportDrillBy.Total,
            GroupId = groupId,
            Payee = string.IsNullOrEmpty(payee) ? null : payee,
            Kind = categoryKind,
            Period = string.IsNullOrEmpty(period) ? null : period,
            Previous = window == "previous",
        };
        return null;
    }
}
