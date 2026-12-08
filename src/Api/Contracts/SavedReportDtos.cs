using System.Text.Json;

namespace Coffer.Api.Contracts;

/// <summary>
/// A memorized report (ADR-0104 D3).
/// </summary>
/// <param name="Spec">
/// The ReportSpec, as a JSON object rather than a string. The column is jsonb
/// and the API surface should match it: returning a quoted string would make
/// every client parse a payload the server already had structured, and would
/// let a malformed spec round-trip unnoticed.
/// </param>
/// <param name="OwnerUserId">
/// Whose report it is. Present on every response because a ledger-shared
/// report is readable by people who cannot edit it, and the UI has to be able
/// to tell those two states apart without a second request.
/// </param>
/// <param name="Description">What the report is for, in its owner's words, or null.</param>
/// <param name="OwnerName">
/// The owner's display name, so a card can say whose shared report it is ("Shared by
/// Member A") without a second request. Every owner a reader can see a report of is a member
/// of the ledger, whose names the members list already shows any member.
/// </param>
public sealed record SavedReportDto(
    Guid Id,
    string Name,
    JsonElement Spec,
    string Visibility,
    Guid OwnerUserId,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    string? Description,
    string OwnerName);

/// <summary>Create a memorized report. Visibility defaults to private; a description
/// that is null or blank is none.</summary>
public sealed class CreateSavedReportRequest
{
    public string? Name { get; init; }
    public JsonElement? Spec { get; init; }
    public string? Visibility { get; init; }
    public string? Description { get; init; }
}

/// <summary>
/// Patch a memorized report. Every field is optional; an omitted field is left
/// alone, which is what lets a rename and a re-share be separate actions
/// without either having to resend the spec.
/// </summary>
public sealed class PatchSavedReportRequest
{
    public string? Name { get; init; }
    public JsonElement? Spec { get; init; }
    public string? Visibility { get; init; }

    /// <summary>
    /// A JSON value rather than a string, because a patch has three things to say about
    /// it: absent (left alone; the value stays <see cref="JsonValueKind.Undefined"/>), null
    /// or a blank string (cleared), or the new text. Not nullable: a <c>string?</c> or a
    /// <c>JsonElement?</c> property reads an explicit null as absent.
    /// </summary>
    public JsonElement Description { get; init; }
}

/// <summary>
/// A saved report's name is one its owner already uses in the ledger
/// (<c>uq_saved_reports_owner_name</c>). Its message is written for the caller.
/// </summary>
/// <remarks>Its own type, as <see cref="ReportRequestException"/> is, so the endpoints
/// catch exactly this and nothing else a save can throw.</remarks>
public sealed class SavedReportNameTakenException(string name)
    : InvalidOperationException($"You already have a report named {name}.")
{
    public string Name { get; } = name;
}

/// <summary>
/// The caller's whole rail for a ledger in its new order (ADR-0104 D2 and D3):
/// each entry names one pin, by the saved report it opens or by its catalog key.
/// </summary>
public sealed class ReorderPinsRequest
{
    public IReadOnlyList<PinOrderEntry?>? Pins { get; init; }
}

/// <summary>One pin of <see cref="ReorderPinsRequest"/>: exactly one of the two.</summary>
public sealed class PinOrderEntry
{
    public Guid? SavedReportId { get; init; }
    public string? CatalogKey { get; init; }
}

/// <summary>
/// One entry in a user's report rail (ADR-0104 D2). Carries the name because
/// the rail renders labels and a pin row has none of its own.
/// </summary>
/// <param name="CatalogKey">
/// Set instead of <paramref name="SavedReportId"/> for a canned report. Name
/// and spec are null then: the client resolves both from its own catalog, so
/// a preset's definition is never frozen into a pin row.
/// </param>
/// <param name="Spec">
/// A saved report's spec, carried here on purpose. A rail entry links into the
/// report view, and that view takes its whole question from the URL — so a
/// link with only an id would open the DEFAULT report under a pinned name,
/// which is the same lie as a stale title. The join already has the row.
/// </param>
public sealed record PinnedReportDto(
    Guid? SavedReportId, string? CatalogKey, string? Name, JsonElement? Spec, int SortOrder);
