using System.Text.Json;

using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Errors;
using Coffer.Api.Mcp;

namespace Coffer.Api.Endpoints;

/// <summary>
/// Memorized reports (ADR-0104 D3, migration 244). Same auth contract as the
/// other per-ledger surfaces: an authenticated user plus a ledger-grant check
/// before any row is read or written.
/// </summary>
/// <remarks>
/// Visibility is enforced by row-level security, not here. The policy on
/// <c>saved_reports</c> restricts reads to rows you own or the ledger shares,
/// and writes to rows you own, so these handlers can be written as if every
/// row were visible and still cannot leak one. What they add is the difference
/// between a silent no-op and a 404.
/// </remarks>
public static class SavedReportsEndpoints
{
    public static IEndpointRouteBuilder MapSavedReportsEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports/saved")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/", ListAsync);
        group.MapGet("/{reportId:guid}", GetAsync);
        // A write's body is bounded before it is read: a spec is stored as sent and read
        // again on every listing and run of it, by every member it is shared with.
        group.MapPost("/", CreateAsync).WithMetadata(new RequestSizeLimitAttribute(MaxBodyBytes));
        group.MapPatch("/{reportId:guid}", PatchAsync).WithMetadata(new RequestSizeLimitAttribute(MaxBodyBytes));
        group.MapDelete("/{reportId:guid}", DeleteAsync);

        // Pins live beside saved reports because they are about them, and the
        // rail reads both on the same page load.
        var pins = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports/pins")
                         .RequireAuthorization()
                         .RequireLedgerMembership();
        pins.MapGet("/", ListPinsAsync);
        pins.MapPut("/order", ReorderPinsAsync);
        pins.MapPut("/saved/{reportId:guid}", PinSavedAsync);
        pins.MapDelete("/saved/{reportId:guid}", UnpinSavedAsync);
        // Separate routes rather than one polymorphic id: a catalog key is a
        // slug and a saved report is a GUID, and a single path would have to
        // guess which it was looking at.
        pins.MapPut("/catalog/{catalogKey}", PinCatalogAsync);
        pins.MapDelete("/catalog/{catalogKey}", UnpinCatalogAsync);

        return routes;
    }

    private static async Task<IResult> ListAsync(
        Guid ledgerId,
        SavedReportsRepository reports,
        CancellationToken cancellationToken) =>
        Results.Ok(await reports.ListAsync(ledgerId, cancellationToken).ConfigureAwait(false));

    private static async Task<IResult> GetAsync(
        Guid ledgerId,
        Guid reportId,
        SavedReportsRepository reports,
        CancellationToken cancellationToken)
    {
        var report = await reports.GetAsync(ledgerId, reportId, cancellationToken).ConfigureAwait(false);
        return report is null ? Results.NotFound() : Results.Ok(report);
    }

    private static async Task<IResult> CreateAsync(
        Guid ledgerId,
        CreateSavedReportRequest request,
        ICurrentUserAccessor currentUser,
        SavedReportsRepository reports,
        CancellationToken cancellationToken)
    {
        if (Validate(ledgerId, request.Name, request.Spec, request.Visibility) is { } problem)
            return problem;
        var description = request.Description?.Trim() ?? string.Empty;
        if (DescriptionProblem(description) is { } descriptionProblem)
            return descriptionProblem;

        try
        {
            var created = await reports.CreateAsync(
                ledgerId,
                currentUser.UserId,
                request.Name!.Trim(),
                request.Spec!.Value.GetRawText(),
                request.Visibility ?? SavedReportVisibility.Private,
                description.Length == 0 ? null : description,
                cancellationToken).ConfigureAwait(false);

            return Results.Created($"/api/ledgers/{ledgerId}/reports/saved/{created.Id}", created);
        }
        catch (SavedReportNameTakenException taken)
        {
            return NameTaken(taken);
        }
    }

    private static async Task<IResult> PatchAsync(
        Guid ledgerId,
        Guid reportId,
        PatchSavedReportRequest request,
        ICurrentUserAccessor currentUser,
        SavedReportsRepository reports,
        CancellationToken cancellationToken)
    {
        // A patch may omit everything it does not change, so each field is
        // validated only when it is present.
        if (request.Name is not null && string.IsNullOrWhiteSpace(request.Name))
            return Results.BadRequest(new { error = "name must not be blank." });
        if (request.Spec is { } spec && spec.ValueKind != JsonValueKind.Object)
            return Results.BadRequest(new { error = "spec must be a JSON object." });
        if (request.Spec is { } patched && SpecFieldProblem(ledgerId, patched) is { } fieldProblem)
            return fieldProblem;
        if (request.Visibility is not null && !SavedReportVisibility.IsValid(request.Visibility))
            return Results.BadRequest(new { error = "visibility must be 'private' or 'ledger'." });
        // Null or blank clears it, as an empty string to the repository; absent leaves it.
        string? description = null;
        if (request.Description.ValueKind != JsonValueKind.Undefined)
        {
            var given = request.Description;
            if (given.ValueKind is not (JsonValueKind.Null or JsonValueKind.String))
                return Results.BadRequest(new { error = "description must be text or null." });
            description = given.ValueKind == JsonValueKind.Null ? string.Empty : given.GetString()!.Trim();
            if (DescriptionProblem(description) is { } descriptionProblem)
                return descriptionProblem;
        }

        SavedReportDto? updated;
        try
        {
            updated = await reports.UpdateAsync(
                ledgerId, reportId, currentUser.UserId,
                request.Name?.Trim(),
                request.Spec?.GetRawText(),
                request.Visibility,
                description,
                cancellationToken).ConfigureAwait(false);
        }
        catch (SavedReportNameTakenException taken)
        {
            return NameTaken(taken);
        }

        // 404 and not 403 for a report someone else owns. The alternative
        // confirms that a private report with that id exists, which is the one
        // thing its owner did not share.
        return updated is null ? Results.NotFound() : Results.Ok(updated);
    }

    /// <summary>
    /// A save or rename to a name its owner already uses in this ledger: a business
    /// rejection (422, <see cref="BusinessError.Codes.SavedReportNameTaken"/>) whose detail is
    /// the sentence the Edit details and Save as dialogs show under the name field. Only the
    /// owner's own names can collide, since two owners may each keep a report of one name, so
    /// it reveals nothing about anyone else's.
    /// </summary>
    private static IResult NameTaken(SavedReportNameTakenException taken) =>
        BusinessError.Problem(BusinessError.Codes.SavedReportNameTaken, taken.Message);

    /// <summary>A trimmed description longer than a saved report may keep, as a 400, or
    /// null.</summary>
    private static IResult? DescriptionProblem(string trimmed) =>
        trimmed.Length > SavedReportRow.MaxDescriptionLength
            ? Results.BadRequest(new { error = $"description must be at most {SavedReportRow.MaxDescriptionLength} characters." })
            : null;

    private static async Task<IResult> DeleteAsync(
        Guid ledgerId,
        Guid reportId,
        ICurrentUserAccessor currentUser,
        SavedReportsRepository reports,
        CancellationToken cancellationToken) =>
        await reports.DeleteAsync(ledgerId, reportId, currentUser.UserId, cancellationToken)
            .ConfigureAwait(false)
            ? Results.NoContent()
            : Results.NotFound();

    private static async Task<IResult> ListPinsAsync(
        Guid ledgerId,
        ReportPinsRepository pins,
        CancellationToken cancellationToken) =>
        Results.Ok(await pins.ListAsync(ledgerId, cancellationToken).ConfigureAwait(false));

    private static async Task<IResult> ReorderPinsAsync(
        Guid ledgerId,
        ReorderPinsRequest request,
        ICurrentUserAccessor currentUser,
        ReportPinsRepository pins,
        CancellationToken cancellationToken)
    {
        if (request.Pins is not { } entries)
            return Results.BadRequest(new { error = "pins is required." });
        if (entries.Any(e => e is null || (e.SavedReportId is null) == (e.CatalogKey is null)))
            return Results.BadRequest(new { error = "Each pin names a savedReportId or a catalogKey, and not both." });

        // A list that is not the rail as it is now is a business rejection the SPA dispatches
        // on: it read the rail before a pin was added or removed elsewhere, or one went while
        // this order was being saved. The rail puts its old order back, shows the detail and
        // reads the pins again.
        return await pins.ReorderAsync(ledgerId, currentUser.UserId, [.. entries.Select(e => e!)], cancellationToken)
            .ConfigureAwait(false)
            ? Results.NoContent()
            : BusinessError.Problem(BusinessError.Codes.ReportPinsOrderStale, PinsOrderStaleDetail);
    }

    /// <summary>The detail of <see cref="BusinessError.Codes.ReportPinsOrderStale"/>, which the
    /// rail shows as the reason its move did not happen.</summary>
    internal const string PinsOrderStaleDetail =
        "Your pinned reports changed since this list was read. Here they are as they are now.";

    private static async Task<IResult> PinSavedAsync(
        Guid ledgerId,
        Guid reportId,
        ICurrentUserAccessor currentUser,
        ReportPinsRepository pins,
        CancellationToken cancellationToken) =>
        // 404 when the report is not one this user can see — the same reason
        // the saved-report handlers prefer it to 403: a 403 would confirm that
        // a private report with that id exists.
        await pins.PinSavedAsync(ledgerId, reportId, currentUser.UserId, cancellationToken)
            .ConfigureAwait(false)
            ? Results.NoContent()
            : Results.NotFound();

    private static async Task<IResult> UnpinSavedAsync(
        Guid ledgerId,
        Guid reportId,
        ICurrentUserAccessor currentUser,
        ReportPinsRepository pins,
        CancellationToken cancellationToken)
    {
        await pins.UnpinSavedAsync(ledgerId, reportId, currentUser.UserId, cancellationToken)
            .ConfigureAwait(false);
        // Always 204. Unpinning something already unpinned is the toggle
        // arriving twice, not an error worth telling anyone about.
        return Results.NoContent();
    }

    private static async Task<IResult> PinCatalogAsync(
        Guid ledgerId,
        string catalogKey,
        ICurrentUserAccessor currentUser,
        ReportPinsRepository pins,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(catalogKey))
            return Results.BadRequest(new { error = "catalogKey is required." });

        await pins.PinCatalogAsync(ledgerId, catalogKey.Trim(), currentUser.UserId, cancellationToken)
            .ConfigureAwait(false);
        return Results.NoContent();
    }

    private static async Task<IResult> UnpinCatalogAsync(
        Guid ledgerId,
        string catalogKey,
        ICurrentUserAccessor currentUser,
        ReportPinsRepository pins,
        CancellationToken cancellationToken)
    {
        await pins.UnpinCatalogAsync(ledgerId, catalogKey.Trim(), currentUser.UserId, cancellationToken)
            .ConfigureAwait(false);
        return Results.NoContent();
    }

    /// <summary>
    /// The most bytes a save or an edit of a saved report may send. The app's own specs are
    /// a few hundred bytes; this holds every id list at
    /// <see cref="ReportsEndpoints.MaxSpecListLength"/> values with as many payees beside
    /// them. The bound is on the request itself, so an oversized body is refused before any
    /// of it is parsed.
    /// </summary>
    internal const long MaxBodyBytes = 256 * 1024;

    /// <summary>
    /// A new saved report's checks: a name, a spec that is a JSON object the reader of its
    /// kind reads, and a known visibility. The 400 the first failure gets, or null.
    /// </summary>
    /// <remarks>Shared with the Demo's examples phase, which runs them on each saved report
    /// it writes (ADR-0115).</remarks>
    internal static IResult? Validate(Guid ledgerId, string? name, JsonElement? spec, string? visibility)
    {
        if (string.IsNullOrWhiteSpace(name))
            return Results.BadRequest(new { error = "name is required." });
        if (spec is not { } value || value.ValueKind != JsonValueKind.Object)
            return Results.BadRequest(new { error = "spec must be a JSON object." });
        if (SpecFieldProblem(ledgerId, value) is { } fieldProblem)
            return fieldProblem;
        if (visibility is not null && !SavedReportVisibility.IsValid(visibility))
            return Results.BadRequest(new { error = "visibility must be 'private' or 'ledger'." });
        return null;
    }

    /// <summary>
    /// A spec's checks before it is stored as it came. It must read as the report it is, by
    /// the reader every runner of a saved report reads it with
    /// (<see cref="SavedReportQuestion.Read"/>: the one spec reader, and each kind's own
    /// keys), so a spec that would be refused, or one longer than the reader reads, is never
    /// stored for a member's listing to meet. A Returns report's <c>benchmark</c> is absent,
    /// null, or a benchmark symbol (ADR-0114 D1): the reader drops a malformed one, as the
    /// app does, so it is checked here. It is not checked against the ledger's benchmarks: a
    /// pick that names a symbol removed since stays valid and draws nothing, so re-saving such
    /// a report succeeds.
    /// </summary>
    private static IResult? SpecFieldProblem(Guid ledgerId, JsonElement spec)
    {
        if (spec.TryGetProperty("benchmark", out var benchmark)
            && benchmark.ValueKind != JsonValueKind.Null
            && (benchmark.ValueKind != JsonValueKind.String || !BenchmarkSymbol.IsValid(benchmark.GetString())))
            return Results.BadRequest(new { error = "spec.benchmark must be a benchmark symbol, such as VT, or null." });
        if (SavedReportQuestion.Read(ledgerId, spec, out _) is { } unread)
            return Results.BadRequest(new { error = $"spec.{unread}" });
        return null;
    }
}
