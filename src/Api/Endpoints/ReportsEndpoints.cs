using System.Text.Json;

using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The transaction-aggregation report over HTTP (FU-008, ADR-0104).
/// </summary>
/// <remarks>
/// <para>The SPA's general report surface over <see cref="ReportingRepository"/>
/// (ADR-0063), deliberately the SAME repository the MCP server and budget progress
/// use rather than a parallel query path, which is the thing FU-008 asks for in as
/// many words.</para>
///
/// <para>A GET with query parameters, not a POST with a spec body. Every
/// <see cref="ReportSpec"/> field is a scalar or a list of scalars, and a list
/// repeats its key (<c>tagIds=a&amp;tagIds=b</c>), so the whole spec fits in a
/// query string — and that keeps a report a URL you can link, reload and send,
/// which a POST would take away for no gain. It also means the browser and any
/// cache in front of the API can treat a report as what it is: a read.</para>
/// </remarks>
public static class ReportsEndpoints
{
    public static IEndpointRouteBuilder MapReportsEndpoints(this IEndpointRouteBuilder routes)
    {
        // Bound to a local because MapGet returns a RouteHandlerBuilder, not
        // the group — chaining a second one off the first compiles against the
        // wrong receiver.
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/reports")
                          .RequireAuthorization()
                          .RequireLedgerMembership();

        group.MapGet("/summary", SummaryAsync);

        return routes;
    }

    private static async Task<IResult> SummaryAsync(
        Guid ledgerId,
        HttpRequest http,
        ReportingRepository reporting,
        CancellationToken cancellationToken)
    {
        var q = http.Query;

        if (ReadSpec(ledgerId, q, out var spec) is { } problem) return Results.BadRequest(new { error = problem });
        // The caller's local date: a sliding window then ends where the register's
        // Scheduled begins. A request parameter, never part of the spec a saved
        // report persists.
        if (!TryDay(q["today"], out var today)) return Bad("today", "a yyyy-MM-dd date");

        try
        {
            return Results.Ok(await reporting.SummaryAsync(spec!, today, cancellationToken).ConfigureAwait(false));
        }
        catch (ReportRequestException ex)
        {
            // The spec's window refuses to resolve: a sliding window with no count,
            // complete periods on a window that is not sliding and aligned. Caller
            // errors, so a 400 here rather than the 500 an unhandled throw would
            // produce. Only these: any other exception is not the caller's to
            // read (FU-095).
            return Results.BadRequest(new { error = ex.Message });
        }
    }

    /// <summary>
    /// The Returns report's window: <paramref name="read"/>, the one reader's reading of its
    /// keys, with the Returns report's own default where it differs from the aggregation's.
    /// Since inception unless the keys name a mode, as the app opens a Returns report: the
    /// one default set's twelve sliding months is the aggregation's, which a Returns report
    /// has never meant. A named sliding window is read with the one set's defaults.
    /// </summary>
    /// <param name="values">The keys <paramref name="read"/> was read from, to tell a mode
    /// named from one defaulted.</param>
    /// <param name="interval">The series' interval: the request's <c>interval</c>, or a
    /// stored spec's <c>bucket</c>.</param>
    /// <remarks>The returns series and <c>run_saved_report</c> both read a Returns window
    /// here, so a saved Returns report covers one window wherever it runs.</remarks>
    internal static ReportSpec ReturnsWindow(
        ReportSpec read, Func<string, IReadOnlyList<string?>> values, ReportTimeBucket interval)
    {
        ArgumentNullException.ThrowIfNull(read);
        ArgumentNullException.ThrowIfNull(values);
        var named = values("dateMode") is [var mode] && !string.IsNullOrEmpty(mode);
        var sliding = named && read.DateMode == ReportDateMode.Sliding;
        return new ReportSpec
        {
            LedgerId = read.LedgerId,
            DateMode = sliding ? ReportDateMode.Sliding : ReportDateMode.Static,
            WindowCount = sliding ? read.WindowCount : null,
            WindowUnit = read.WindowUnit,
            WindowAlignToPeriod = sliding && read.WindowAlignToPeriod,
            FromUtc = read.FromUtc,
            ToUtc = read.ToUtc,
            TimeBucket = interval,
        };
    }

    internal static IResult Bad(string field, string expected) =>
        Results.BadRequest(new { error = Problem(field, expected) });

    /// <summary>The window a sliding spec that names no count covers, in its unit: one of
    /// the defaults <see cref="ReadSpec(Guid, IQueryCollection, out ReportSpec?)"/> fills in.</summary>
    internal const int DefaultWindowCount = 12;

    /// <summary>
    /// The aggregation report's question as a request's query string asks it: each key a
    /// <see cref="ReportSpec"/> field, a list repeating its key
    /// (<c>tagIds=a&amp;tagIds=b</c>).
    /// </summary>
    /// <returns>A message for the caller when a parameter cannot be read, with
    /// <paramref name="spec"/> null; or null, with the spec.</returns>
    /// <remarks>The one reader of a report spec, with
    /// <see cref="ReadSpec(Guid, JsonElement, out ReportSpec?)"/> for a stored one: see
    /// there for the defaults both fill in.</remarks>
    internal static string? ReadSpec(Guid ledgerId, IQueryCollection query, out ReportSpec? spec)
    {
        ArgumentNullException.ThrowIfNull(query);
        return ReadSpec(ledgerId, name => query[name], stored: false, out spec);
    }

    /// <summary>
    /// A saved report's question as its stored spec holds it: the same keys as the query
    /// string, a list as a JSON array, a flag as a JSON boolean.
    /// </summary>
    /// <returns>A message for the caller when a key cannot be read, with
    /// <paramref name="spec"/> null; or null, with the spec.</returns>
    /// <remarks>
    /// <para>The one reader of a report spec (ADR-0104 D5, the one default set): the summary
    /// endpoint, the Demo's examples phase, which reads each saved report it writes back
    /// through it before writing (ADR-0115), and every caller that runs a saved report read
    /// a spec here, so a saved report asks one question wherever it runs.</para>
    /// <para>A key that is absent, or null, takes the one default set, the same set the SPA
    /// fills in: measure Spending, groupBy Category, bucket Month, dateMode Sliding,
    /// windowCount <see cref="DefaultWindowCount"/> (a sliding window only), windowUnit
    /// Month, windowAlign true, rollup false, no topN, dateBasis Posted, no comparison,
    /// windowComplete false, and no filter. A stored spec may be sparse or full; the two
    /// read alike.</para>
    /// <para>A legacy <c>tagId</c>, from a bookmark or a caller older than <c>tagIds</c>,
    /// reads as a <c>tagIds</c> of one. Keys the summary does not read (the SPA's drawing
    /// choices, a Returns spec's own) are ignored.</para>
    /// <para>A value that cannot be read is refused, never defaulted: the default would
    /// answer a question nobody asked and label it as the one they did.</para>
    /// <para>One key is read as the app reads a saved report rather than as it is stored:
    /// <c>windowComplete</c> holds only on a sliding window aligned to its periods. A fixed
    /// range picked after "Last month" keeps the flag in the SPA's search and in what it
    /// saves, and the app never sends it for such a range; read as stored, the same saved
    /// report would run in the app and be refused wherever else it runs. A request is read
    /// as sent, and the window refuses the flag where it does not apply.</para>
    /// </remarks>
    internal static string? ReadSpec(Guid ledgerId, JsonElement stored, out ReportSpec? spec)
    {
        spec = null;
        if (stored.ValueKind != JsonValueKind.Object) return "A report spec must be a JSON object.";
        return ReadSpec(ledgerId, StoredValues(stored), stored: true, out spec);
    }

    /// <summary>A stored spec's keys as a query string would carry them (<see cref="Texts"/>),
    /// so a reader of request keys reads a saved report's the same way.</summary>
    internal static Func<string, IReadOnlyList<string?>> StoredValues(JsonElement stored) =>
        name => stored.ValueKind == JsonValueKind.Object && stored.TryGetProperty(name, out var value)
            ? Texts(value)
            : [];

    /// <summary>A stored spec's value as the strings a query string would carry: an array
    /// as each element, null as nothing.</summary>
    private static IReadOnlyList<string?> Texts(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.Null or JsonValueKind.Undefined => [],
        JsonValueKind.Array => [.. value.EnumerateArray().Where(e => e.ValueKind != JsonValueKind.Null).Select(Text)],
        _ => [Text(value)],
    };

    /// <summary>One JSON value as text: a string as itself, a boolean as true or false, a
    /// number as written, and anything else as its JSON, which no key reads.</summary>
    private static string Text(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.String => value.GetString()!,
        JsonValueKind.True => "true",
        JsonValueKind.False => "false",
        _ => value.GetRawText(),
    };

    /// <summary>The keys that carry one value; any other the reader reads is a list.</summary>
    private static readonly string[] ScalarSpecKeys =
    [
        "measure", "groupBy", "bucket", "dateMode", "windowCount", "windowUnit", "windowAlign",
        "windowComplete", "from", "to", "rollup", "topN", "tagId", "untagged", "noPayee",
        "minAmount", "maxAmount", "text", "cleared", "dateBasis", "compare",
    ];

    /// <summary>
    /// The most values one list of a spec (<c>accountIds</c>, <c>categoryIds</c>,
    /// <c>tagIds</c>, <c>payees</c>) holds, counted as given. Far more than a filter anyone
    /// picks: the app sends its lists in a URL, which holds a few hundred ids. A stored spec
    /// is read on every listing of the saved reports a ledger shares, so what one may make
    /// the server read is bounded.
    /// </summary>
    internal const int MaxSpecListLength = 1_000;

    /// <summary>The longest text filter a spec holds, once trimmed.</summary>
    internal const int MaxSpecTextLength = 500;

    /// <summary>The spec <paramref name="values"/> gives, each key's values by name (none
    /// when it is absent).</summary>
    /// <param name="stored">A saved report's spec, read as the app reads one
    /// (<see cref="ReadSpec(Guid, JsonElement, out ReportSpec?)"/>); false for a request,
    /// read as sent.</param>
    private static string? ReadSpec(
        Guid ledgerId, Func<string, IReadOnlyList<string?>> values, bool stored, out ReportSpec? spec)
    {
        spec = null;
        foreach (var key in ScalarSpecKeys)
            if (values(key).Count > 1) return $"{key} must be given once.";
        string? One(string key) => values(key) is [var only] ? only : null;

        if (!TryName(One("measure"), out ReportMeasure? measure)) return Problem("measure", "Spending, Income or Net");
        if (!TryName(One("groupBy"), out ReportGroupBy? groupBy))
            return Problem("groupBy", "Category, Account, Payee, Tag or CategoryKind");
        if (!TryName(One("bucket"), out ReportTimeBucket? bucket)) return Problem("bucket", "None, Day, Month, Quarter or Year");
        if (!TryName(One("dateMode"), out ReportDateMode? dateMode)) return Problem("dateMode", "Static or Sliding");
        if (!TryName(One("windowUnit"), out ReportWindowUnit? windowUnit))
            return Problem("windowUnit", "Day, Month, Quarter or Year");
        if (!TryName(One("dateBasis"), out ReportDateBasis? dateBasis)) return Problem("dateBasis", "Posted or Tax");
        if (!TryName(One("compare"), out ReportCompare? compare)) return Problem("compare", "PreviousPeriod or PreviousYear");
        if (!TryName(One("cleared"), out ReportCleared? cleared)) return Problem("cleared", "Cleared or NotCleared");

        if (!TryInt(One("windowCount"), out var windowCount)) return Problem("windowCount", "a whole number");
        if (!TryInt(One("topN"), out var topN)) return Problem("topN", "a whole number");
        if (!TryDate(One("from"), out var fromUtc)) return Problem("from", "an ISO-8601 instant");
        if (!TryDate(One("to"), out var toUtc)) return Problem("to", "an ISO-8601 instant");
        if (!TryAmount(One("minAmount"), out var minAmount)) return Problem("minAmount", "a number, 0 or more");
        if (!TryAmount(One("maxAmount"), out var maxAmount)) return Problem("maxAmount", "a number, 0 or more");

        if (!TryGuid(One("tagId"), out var legacyTagId)) return Problem("tagId", "a GUID");
        foreach (var key in (string[])["tagIds", "accountIds", "categoryIds", "payees"])
            if (values(key).Count > MaxSpecListLength)
                return Problem(key, $"at most {MaxSpecListLength} {(key == "payees" ? "names" : "GUIDs")}");
        if (!TryGuids(values("tagIds"), out var tagIds)) return Problem("tagIds", "GUIDs");
        if (!TryGuids(values("accountIds"), out var accountIds)) return Problem("accountIds", "GUIDs");
        if (!TryGuids(values("categoryIds"), out var categoryIds)) return Problem("categoryIds", "GUIDs");
        if (legacyTagId is { } legacy && !tagIds.Contains(legacy)) tagIds.Add(legacy);

        var payees = values("payees")
            .Where(p => !string.IsNullOrEmpty(p))
            .Select(p => p!)
            .Distinct(StringComparer.Ordinal)
            .ToList();
        var text = One("text")?.Trim();
        if (text?.Length > MaxSpecTextLength) return Problem("text", $"at most {MaxSpecTextLength} characters");

        var mode = dateMode ?? ReportDateMode.Sliding;
        var aligned = IsTrue(One("windowAlign"), absent: true);
        spec = new ReportSpec
        {
            LedgerId = ledgerId,
            Measure = measure ?? ReportMeasure.Spending,
            GroupBy = groupBy ?? ReportGroupBy.Category,
            TimeBucket = bucket ?? ReportTimeBucket.Month,
            DateMode = mode,
            WindowCount = windowCount ?? (mode == ReportDateMode.Sliding ? DefaultWindowCount : null),
            WindowUnit = windowUnit ?? ReportWindowUnit.Month,
            WindowAlignToPeriod = aligned,
            WindowComplete = IsTrue(One("windowComplete"), absent: false)
                             && (!stored || (mode == ReportDateMode.Sliding && aligned)),
            FromUtc = fromUtc,
            ToUtc = toUtc,
            Rollup = IsTrue(One("rollup"), absent: false),
            TopN = topN,
            DateBasis = dateBasis ?? ReportDateBasis.Posted,
            Compare = compare,
            AccountIds = accountIds.Count > 0 ? accountIds : null,
            CategoryIds = categoryIds.Count > 0 ? categoryIds : null,
            Payees = payees.Count > 0 ? payees : null,
            NoPayee = IsTrue(One("noPayee"), absent: false),
            TagIds = tagIds.Count > 0 ? tagIds : null,
            Untagged = IsTrue(One("untagged"), absent: false),
            MinAmount = minAmount,
            MaxAmount = maxAmount,
            Text = string.IsNullOrEmpty(text) ? null : text,
            Cleared = cleared,
        };
        return null;
    }

    internal static string Problem(string field, string expected) => $"{field} must be {expected}.";

    /// <summary>
    /// One of <typeparamref name="T"/>'s names, any case; null when absent. Only a name:
    /// a number, or names joined by commas, which <see cref="Enum.TryParse{TEnum}(string?, bool, out TEnum)"/>
    /// would accept, is refused rather than read as some value nobody named.
    /// </summary>
    internal static bool TryName<T>(string? raw, out T? value) where T : struct, Enum
    {
        value = null;
        if (string.IsNullOrEmpty(raw)) return true;
        var trimmed = raw.Trim();
        foreach (var name in Enum.GetValues<T>())
        {
            if (!string.Equals(name.ToString(), trimmed, StringComparison.OrdinalIgnoreCase)) continue;
            value = name;
            return true;
        }
        return false;
    }

    /// <summary>Every GUID in <paramref name="raw"/>, each once, in order; an empty value is
    /// skipped and one that is not a GUID refuses the list.</summary>
    internal static bool TryGuids(IReadOnlyList<string?> raw, out List<Guid> value)
    {
        value = [];
        // A set beside the list, so each repeat costs one lookup rather than a scan.
        var seen = new HashSet<Guid>();
        foreach (var r in raw)
        {
            if (string.IsNullOrEmpty(r)) continue;
            if (!Guid.TryParse(r, out var id)) return false;
            if (seen.Add(id)) value.Add(id);
        }
        return true;
    }

    /// <summary>An amount filter: a size, so a number of 0 or more, read in the invariant
    /// culture.</summary>
    private static bool TryAmount(string? raw, out decimal? value)
    {
        value = null;
        if (string.IsNullOrEmpty(raw)) return true;
        if (!decimal.TryParse(raw, System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture, out var parsed) || parsed < 0m)
            return false;
        value = parsed;
        return true;
    }

    internal static bool TryEnum<T>(string? raw, T fallback, out T value) where T : struct, Enum
    {
        if (string.IsNullOrEmpty(raw)) { value = fallback; return true; }
        return Enum.TryParse(raw, ignoreCase: true, out value);
    }

    internal static bool TryInt(string? raw, out int? value)
    {
        value = null;
        if (string.IsNullOrEmpty(raw)) return true;
        if (!int.TryParse(raw, out var parsed)) return false;
        value = parsed;
        return true;
    }

    internal static bool TryGuid(string? raw, out Guid? value)
    {
        value = null;
        if (string.IsNullOrEmpty(raw)) return true;
        if (!Guid.TryParse(raw, out var parsed)) return false;
        value = parsed;
        return true;
    }

    internal static bool TryDay(string? raw, out DateOnly? value)
    {
        value = null;
        if (string.IsNullOrEmpty(raw)) return true;
        if (!DateOnly.TryParseExact(raw, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var parsed))
            return false;
        value = parsed;
        return true;
    }

    internal static bool TryDate(string? raw, out DateTime? value)
    {
        value = null;
        if (string.IsNullOrEmpty(raw)) return true;
        if (!DateTime.TryParse(raw, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AdjustToUniversal
                | System.Globalization.DateTimeStyles.AssumeUniversal, out var parsed))
            return false;
        value = DateTime.SpecifyKind(parsed, DateTimeKind.Utc);
        return true;
    }

    /// <summary>
    /// A flag is true when present and not an explicit "false" — so
    /// <c>?rollup</c> and <c>?rollup=true</c> both mean on, which is how a URL
    /// anyone hand-edits is expected to behave.
    /// </summary>
    internal static bool IsTrue(string? raw) => IsTrue(raw, absent: false);

    /// <summary><see cref="IsTrue(string?)"/>, with <paramref name="absent"/> for a flag
    /// that is not there.</summary>
    internal static bool IsTrue(string? raw, bool absent) =>
        raw is null ? absent : !string.Equals(raw, "false", StringComparison.OrdinalIgnoreCase);
}
