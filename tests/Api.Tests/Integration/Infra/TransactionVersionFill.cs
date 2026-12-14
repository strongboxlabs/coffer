using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;

using Npgsql;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// The version the SPA sends with every transaction write (ADR-0125), for the tests that drive the
/// HTTP routes without caring about it: in front of the app's pipeline, a write that names no
/// version gets the header's CURRENT stored version, read at request time, so the version travels
/// on the wire exactly where the route requires it and is never stale. One place, in place of a
/// literal at every call.
/// </summary>
/// <remarks>
/// <para>Only what a route requires is filled, and only where it is absent: a body <c>version</c>
/// (and <c>fromVersion</c> on a merge), an <c>If-Match</c> header on a delete or an approve, and
/// <c>selection.headerVersions</c> on an explicit bulk selection (every selected id, read from the
/// database). A request that names any of these itself is left as it is, so a test of a stale
/// version, a malformed one or a partial map is not rewritten. A header that does not exist has no
/// version: it is sent as 0, which no stored row has, and the route's own not-in-ledger answer follows.</para>
/// <para>A test of the requirement itself, which must see the route without it, builds its factory
/// <see cref="ApiFactory.WithoutVersionFill"/>.</para>
/// </remarks>
internal sealed class TransactionVersionFillStartupFilter(string connectionString) : IStartupFilter
{
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use(new TransactionVersionFill(connectionString).InvokeAsync);
        next(app);
    };
}

internal sealed partial class TransactionVersionFill(string connectionString)
{
    [GeneratedRegex(
        @"^/api/ledgers/[^/]+/(?<kind>transactions|investment-transactions)"
        + @"(?:/(?<id>[0-9a-fA-F-]{36})(?:/(?<tail>approve|merge))?|/(?<bulk>bulk-(?:delete|unhide|approve|move-account|set-payee|set-memo|set-date|set-tags|set-category)))?/?$",
        RegexOptions.CultureInvariant)]
    private static partial Regex Route();

    public async Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        var request = context.Request;
        var match = Route().Match(request.Path.Value ?? "");
        if (match.Success)
        {
            var method = request.Method;
            var id = match.Groups["id"].Success ? Guid.Parse(match.Groups["id"].Value) : (Guid?)null;
            var tail = match.Groups["tail"].Success ? match.Groups["tail"].Value : null;
            if (id is { } header && method == "DELETE" && tail is null)
                await FillIfMatchAsync(request, header);
            else if (id is { } approveId && method == "POST" && tail == "approve")
                await FillIfMatchAsync(request, approveId);
            else if (id is { } patchId && method == "PATCH" && tail is null)
                await FillBodyAsync(request, async body =>
                {
                    if (!HasKey(body, "version")) body["version"] = (await VersionsAsync([patchId]))[patchId];
                });
            else if (id is { } mergeId && method == "POST" && tail == "merge")
                await FillBodyAsync(request, async body =>
                {
                    var from = TryGuid(body, "fromHeaderId");
                    var ids = from is { } f ? new[] { mergeId, f } : [mergeId];
                    var versions = await VersionsAsync(ids);
                    if (!HasKey(body, "version")) body["version"] = versions[mergeId];
                    if (from is { } survivor && !HasKey(body, "fromVersion")) body["fromVersion"] = versions[survivor];
                });
            else if (match.Groups["bulk"].Success && method == "POST")
                await FillBodyAsync(request, async body =>
                {
                    if (Get(body, "selection") is not JsonObject selection) return;
                    if (!string.Equals(Get(selection, "kind")?.GetValue<string>(), "explicit", StringComparison.Ordinal)) return;
                    if (HasKey(selection, "headerVersions")) return;
                    if (Get(selection, "headerIds") is not JsonArray array) return;
                    var ids = array.Select(n => Guid.Parse(n!.GetValue<string>())).Distinct().ToList();
                    var versions = await VersionsAsync(ids);
                    var map = new JsonObject();
                    foreach (var headerId in ids) map[headerId.ToString()] = versions[headerId];
                    selection["headerVersions"] = map;
                });
        }
        await next(context);
    }

    private async Task FillIfMatchAsync(HttpRequest request, Guid headerId)
    {
        if (request.Headers.ContainsKey("If-Match")) return;
        var versions = await VersionsAsync([headerId]);
        request.Headers["If-Match"] = $"\"{versions[headerId].ToString(CultureInfo.InvariantCulture)}\"";
    }

    private static async Task FillBodyAsync(HttpRequest request, Func<JsonObject, Task> fill)
    {
        request.EnableBuffering();
        string text;
        using (var reader = new StreamReader(request.Body, Encoding.UTF8, detectEncodingFromByteOrderMarks: false, leaveOpen: true))
            text = await reader.ReadToEndAsync();
        request.Body.Position = 0;
        if (text.Length == 0) return;
        JsonObject? body;
        try { body = JsonNode.Parse(text) as JsonObject; }
        catch (JsonException) { return; }
        if (body is null) return;

        await fill(body);

        var bytes = Encoding.UTF8.GetBytes(body.ToJsonString());
        request.Body = new MemoryStream(bytes);
        request.ContentLength = bytes.Length;
    }

    /// <summary>The key, whatever its case: the tests' serializers write camelCase, a raw body may not.</summary>
    private static JsonNode? Get(JsonObject o, string key) =>
        o.FirstOrDefault(p => string.Equals(p.Key, key, StringComparison.OrdinalIgnoreCase)).Value;

    /// <summary>The key is named with a value: an explicit null is no version, as the route reads it.</summary>
    private static bool HasKey(JsonObject o, string key) => Get(o, key) is not null;

    private static Guid? TryGuid(JsonObject o, string key) =>
        Get(o, key) is JsonValue v && v.TryGetValue<string>(out var s) && Guid.TryParse(s, out var g) ? g : null;

    private async Task<Dictionary<Guid, long>> VersionsAsync(IReadOnlyCollection<Guid> ids)
    {
        var result = ids.Distinct().ToDictionary(i => i, _ => 0L);
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT id, version FROM txn_headers WHERE id = ANY(@ids)", connection);
        command.Parameters.AddWithValue("ids", ids.ToArray());
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync()) result[reader.GetGuid(0)] = reader.GetInt64(1);
        return result;
    }
}
