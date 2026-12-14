using Microsoft.AspNetCore.Http;

using Coffer.Api.Errors;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The edit version a DELETE or an approve names in <c>If-Match</c> (ADR-0125): the number
/// <c>RegisterRowDto.Version</c> carried, as <c>"7"</c> (the header's own quoting) or bare
/// <c>7</c>. The HTTP routes require it (<see cref="ReadRequired"/>): the SPA always sends the
/// version it read. <see cref="Read"/> is the lenient read, where absent or <c>*</c> means none.
/// </summary>
internal static class EditVersionHeader
{
    /// <summary>
    /// Reads the version from <paramref name="request"/>.
    /// </summary>
    /// <returns>The version, null when none is named, or a refusal when the header is not a
    /// number.</returns>
    public static (long? Version, IResult? Refusal) Read(HttpRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var raw = request.Headers.IfMatch.ToString().Trim();
        if (raw.Length == 0 || raw == "*") return (null, null);
        var text = raw.StartsWith("W/", StringComparison.Ordinal) ? raw[2..] : raw;
        text = text.Trim('"');
        return long.TryParse(text, System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out var version)
            ? (version, null)
            : (null, BusinessError.Problem(BusinessError.Codes.TransactionVersionInvalid,
                "If-Match must carry the transaction's version number, as read from its register row."));
    }

    /// <summary>
    /// <see cref="Read"/> for an HTTP route, which requires the version: absent or <c>*</c> is
    /// <c>transaction-version-required</c>, and a header that is not a number stays
    /// <c>transaction-version-invalid</c>.
    /// </summary>
    public static (long? Version, IResult? Refusal) ReadRequired(HttpRequest request)
    {
        var (version, refusal) = Read(request);
        if (refusal is not null) return (null, refusal);
        return version is null
            ? (null, Required("If-Match must carry the version of the transaction, as read from its register row."))
            : (version, null);
    }

    /// <summary><see cref="Read(HttpRequest)"/> for another entity (ADR-0126): a header that is
    /// not a number is that entity's <c>&lt;entity&gt;-version-invalid</c>.</summary>
    public static (long? Version, IResult? Refusal) Read(HttpRequest request, Coffer.Api.Db.VersionedEntity entity)
    {
        ArgumentNullException.ThrowIfNull(request);
        var (version, refusal) = Read(request);
        return refusal is null
            ? (version, null)
            : (null, BusinessError.Problem(Coffer.Api.Db.VersionedEntityNames.InvalidCode(entity),
                $"If-Match must carry the {Coffer.Api.Db.VersionedEntityNames.Noun(entity)}'s version number, as read."));
    }

    /// <summary><see cref="ReadRequired(HttpRequest)"/> for another entity (ADR-0126), on a DELETE
    /// route: absent or <c>*</c> is <c>&lt;entity&gt;-version-required</c>.</summary>
    public static (long? Version, IResult? Refusal) ReadRequired(HttpRequest request, Coffer.Api.Db.VersionedEntity entity)
    {
        var (version, refusal) = Read(request, entity);
        if (refusal is not null) return (null, refusal);
        return version is null
            ? (null, Required(entity, $"If-Match must carry the version of the {Coffer.Api.Db.VersionedEntityNames.Noun(entity)}, as read."))
            : (version, null);
    }

    /// <summary>The refusal of an HTTP write to <paramref name="entity"/> that names no version
    /// (ADR-0126): <c>422 &lt;entity&gt;-version-required</c>, nothing read or written.</summary>
    public static IResult Required(Coffer.Api.Db.VersionedEntity entity, string detail) =>
        BusinessError.Problem(Coffer.Api.Db.VersionedEntityNames.RequiredCode(entity), detail);

    /// <summary>The refusal of a body that names no <paramref name="field"/>, or null when it does
    /// (ADR-0126, for another entity).</summary>
    public static IResult? RequireBodyVersion(Coffer.Api.Db.VersionedEntity entity, long? version, string field = "version") =>
        version is null
            ? Required(entity, $"{field} is required: send the version of the {Coffer.Api.Db.VersionedEntityNames.Noun(entity)} as read.")
            : null;

    /// <summary>
    /// A budget fill's <c>versions</c> map (ADR-0126): keyed <see cref="Coffer.Api.Db.BudgetCellKey"/>
    /// form, it names no cell the fill does not touch (an extra key is <c>bulk-version-required</c>
    /// with <c>unexpectedKeys</c>), a key that is not that form is <c>budget-targets-version-invalid</c>,
    /// and every cell that already has a row (<paramref name="existingKeys"/>, read before the lock
    /// for this refusal alone) must have its key (<c>bulk-version-required</c> with
    /// <c>missingKeys</c>). A cell with no row may omit its key: it is read as 0, "must not
    /// exist", and the check under the lock refuses it if another write has created it since.
    /// </summary>
    /// <param name="touchedKeys">The keys of the cells the fill writes.</param>
    /// <param name="existingKeys">The keys, among those, that have a row now.</param>
    /// <param name="versions">The client's map; null is an empty map.</param>
    /// <returns>The refusal, or null.</returns>
    public static IResult? RequireCellVersions(
        IReadOnlyCollection<string> touchedKeys, IReadOnlyCollection<string> existingKeys,
        IReadOnlyDictionary<string, long>? versions)
    {
        ArgumentNullException.ThrowIfNull(touchedKeys);
        ArgumentNullException.ThrowIfNull(existingKeys);
        var named = versions ?? new Dictionary<string, long>();
        var bad = named.Keys.Where(k => !Coffer.Api.Db.BudgetCellKey.TryParse(k, out _, out _)).Order(StringComparer.Ordinal).ToList();
        if (bad.Count > 0)
            return BusinessError.Problem(
                Coffer.Api.Db.VersionedEntityNames.InvalidCode(Coffer.Api.Db.VersionedEntity.BudgetTargets),
                "versions must be keyed <categoryId>:<yyyy-MM>.", title: null,
                extra: new Dictionary<string, object?> { ["invalidKeys"] = bad.Take(50).ToList() });
        var touched = touchedKeys.ToHashSet(StringComparer.Ordinal);
        var missing = existingKeys.Where(k => !named.ContainsKey(k)).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var unexpected = named.Keys.Where(k => !touched.Contains(k)).Order(StringComparer.Ordinal).ToList();
        if (missing.Count == 0 && unexpected.Count == 0) return null;
        return BusinessError.Problem(
            BusinessError.Codes.BulkVersionRequired,
            "versions must hold the version of every existing cell the fill writes, and of no other cell, "
            + "keyed <categoryId>:<yyyy-MM>, as read. Nothing was changed.",
            title: null,
            extra: new Dictionary<string, object?>
            {
                ["missingKeys"] = missing.Take(50).ToList(),
                ["missingCount"] = missing.Count,
                ["unexpectedKeys"] = unexpected.Take(50).ToList(),
            });
    }

    /// <summary>The refusal of an HTTP write that names no version (ADR-0125): nothing is read or written.</summary>
    public static IResult Required(string detail) =>
        BusinessError.Problem(BusinessError.Codes.TransactionVersionRequired, detail);

    /// <summary>The refusal of a body that names no <paramref name="field"/>, or null when it does.</summary>
    public static IResult? RequireBodyVersion(long? version, string field = "version") =>
        version is null
            ? Required($"{field} is required: send the version of the transaction as read from its register row.")
            : null;

    /// <summary>
    /// An explicit selection of a versioned bulk route names the version of every selected
    /// header and of no other: a missing entry is <c>bulk-version-required</c> (naming the first
    /// fifty in <c>missingHeaderIds</c>), and so is an entry for an id the selection does not hold
    /// (<c>unexpectedHeaderIds</c>). A select-all is exempt: its rows are resolved from a predicate
    /// at apply time, so no list of versions could have been read.
    /// </summary>
    /// <returns>The refusal, or null.</returns>
    public static IResult? RequireSelectionVersions(Coffer.Api.Contracts.SelectionRequest selection)
    {
        ArgumentNullException.ThrowIfNull(selection);
        if (selection.Kind != "explicit") return null;
        var named = selection.HeaderVersions ?? new Dictionary<Guid, long>();
        var ids = selection.HeaderIds.ToHashSet();
        var missing = ids.Where(id => !named.ContainsKey(id)).Order().ToList();
        var unexpected = named.Keys.Where(id => !ids.Contains(id)).Order().ToList();
        if (missing.Count == 0 && unexpected.Count == 0) return null;
        return BusinessError.Problem(
            BusinessError.Codes.BulkVersionRequired,
            "selection.headerVersions must hold the version of every selected transaction, and of no other, "
            + "as read from the register. Nothing was changed.",
            title: null,
            extra: new Dictionary<string, object?>
            {
                ["missingHeaderIds"] = missing.Take(50).ToList(),
                ["missingCount"] = missing.Count,
                ["unexpectedHeaderIds"] = unexpected.Take(50).ToList(),
            });
    }
}
