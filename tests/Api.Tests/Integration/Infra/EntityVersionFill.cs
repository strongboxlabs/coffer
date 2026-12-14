using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

using Npgsql;

namespace Coffer.Api.Tests.Integration.Infra;

internal sealed class EntityVersionFillStartupFilter(string connectionString) : Microsoft.AspNetCore.Hosting.IStartupFilter
{
    public Action<Microsoft.AspNetCore.Builder.IApplicationBuilder> Configure(
        Action<Microsoft.AspNetCore.Builder.IApplicationBuilder> next) => app =>
    {
        app.Use(new EntityVersionFill(connectionString).InvokeAsync);
        next(app);
    };
}

/// <summary>
/// The version the SPA sends with every write to an account, category, security, reminder,
/// tag or budget cell (ADR-0126), for the tests that drive the HTTP routes without caring about
/// it: the same idea as <see cref="TransactionVersionFill"/>, and opted out of the same way
/// (<see cref="ApiFactory.WithoutVersionFill"/>). A write that names no version gets the row's
/// CURRENT stored version, read at request time, so it is never stale.
/// </summary>
/// <remarks>
/// <para>What it fills, and only where absent: a body <c>version</c> on a PATCH or PUT to a row,
/// and on a POST that acts on a row (a merge, a skip, a fire, a payment reminder); an
/// <c>If-Match</c> header on a DELETE of a row; for the budget, the cell's <c>version</c> on
/// <c>PUT /budget/targets</c> (0 when the cell has no row), <c>If-Match</c> on
/// <c>DELETE /budget/targets/{categoryId}?month=</c>, and <c>versions</c> on
/// <c>POST /budget/targets/fill</c> (every cell the fill writes). A row that does not exist has
/// no version: it is sent as 0, which no stored row has, and the route's own not-found answer
/// follows. A route that does not (yet) read the field ignores it. A request that names any of
/// these itself is left as it is, so a test of a stale or malformed version is not rewritten.</para>
/// <para>No merge route carries a second version for the survivor: a merge checks the folded row's
/// version alone and bumps the survivor (ADR-0126 D2, D4), so <see cref="Survivors"/> is empty. It
/// stays for a route that would add the field.</para>
/// </remarks>
internal sealed partial class EntityVersionFill(string connectionString)
{
    /// <summary>Merge routes that carry the survivor's version: the group, the body field naming
    /// the survivor's id, and the body field that takes its version. None does (the survivor is
    /// bumped, not checked).</summary>
    internal static readonly (string Group, string IdField, string VersionField)[] Survivors = [];

    [GeneratedRegex(
        @"^/api/ledgers/[^/]+/(?<group>accounts|categories|reminders|tags|securities)/(?<id>[0-9a-fA-F-]{36})(?<tail>/[^?]*)?$",
        RegexOptions.CultureInvariant)]
    private static partial Regex RowRoute();

    [GeneratedRegex(@"^/api/ledgers/[^/]+/budget/targets(?:/(?<id>[0-9a-fA-F-]{36})|(?<fill>/fill))?/?$",
        RegexOptions.CultureInvariant)]
    private static partial Regex BudgetRoute();

    private static string Table(string group) => group switch
    {
        "accounts" or "categories" => "accounts",
        "securities" => "securities",
        "reminders" => "recurring_transactions",
        "tags" => "tags",
        _ => throw new ArgumentOutOfRangeException(nameof(group)),
    };

    public async Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        var request = context.Request;
        var path = request.Path.Value ?? "";
        var method = request.Method;
        if (RowRoute().Match(path) is { Success: true } row)
        {
            var group = row.Groups["group"].Value;
            var id = Guid.Parse(row.Groups["id"].Value);
            var tail = row.Groups["tail"].Success ? row.Groups["tail"].Value : "";
            // A price row carries no version of its own: its routes send the SECURITY's (ADR-0126).
            _ = tail;
            {
                if (method == "DELETE")
                    await FillIfMatchAsync(request, await VersionAsync(Table(group), id));
                else if (method is "PATCH" or "PUT" or "POST")
                    await FillBodyAsync(request, async body =>
                    {
                        if (!HasKey(body, "version")) body["version"] = await VersionAsync(Table(group), id);
                        foreach (var (g, idField, versionField) in Survivors.Where(s => s.Group == group))
                        {
                            if (HasKey(body, versionField) || TryGuid(body, idField) is not { } survivor) continue;
                            body[versionField] = await VersionAsync(Table(group), survivor);
                        }
                    });
            }
        }
        else if (BudgetRoute().Match(path) is { Success: true } budget)
        {
            if (budget.Groups["fill"].Success && method == "POST")
                await FillBodyAsync(request, FillFillAsync);
            else if (!budget.Groups["id"].Success && method == "PUT")
                await FillBodyAsync(request, async body =>
                {
                    if (HasKey(body, "version")) return;
                    if (TryGuid(body, "categoryId") is not { } category || TryMonth(Get(body, "month")) is not { } month) return;
                    body["version"] = await CellVersionAsync(category, month);
                });
            else if (budget.Groups["id"].Success && method == "DELETE"
                     && TryMonth(request.Query["month"].ToString()) is { } month)
                await FillIfMatchAsync(request, await CellVersionAsync(Guid.Parse(budget.Groups["id"].Value), month));
        }
        await next(context);
    }

    /// <summary>A fill's <c>versions</c>: every cell it writes, entries or a copy of another month.</summary>
    private async Task FillFillAsync(JsonObject body)
    {
        if (HasKey(body, "versions")) return;
        if (TryMonth(Get(body, "month")) is not { } month) return;
        var categories = new List<Guid>();
        if (Get(body, "entries") is JsonArray entries)
            categories.AddRange(entries.OfType<JsonObject>().Select(e => TryGuid(e, "categoryId")).OfType<Guid>());
        else if (TryMonth(Get(body, "copyFromMonth")) is { } from)
            categories.AddRange(await CategoriesWithCellAsync(from));
        var map = new JsonObject();
        foreach (var category in categories.Distinct())
            map[$"{category:D}:{month.ToString("yyyy-MM", CultureInfo.InvariantCulture)}"] = await CellVersionAsync(category, month);
        body["versions"] = map;
    }

    private static async Task FillIfMatchAsync(HttpRequest request, long version)
    {
        if (request.Headers.ContainsKey("If-Match")) return;
        request.Headers["If-Match"] = $"\"{version.ToString(CultureInfo.InvariantCulture)}\"";
        await Task.CompletedTask;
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

    private static JsonNode? Get(JsonObject o, string key) =>
        o.FirstOrDefault(p => string.Equals(p.Key, key, StringComparison.OrdinalIgnoreCase)).Value;

    private static bool HasKey(JsonObject o, string key) => Get(o, key) is not null;

    private static Guid? TryGuid(JsonObject o, string key) =>
        Get(o, key) is JsonValue v && v.TryGetValue<string>(out var s) && Guid.TryParse(s, out var g) ? g : null;

    /// <summary>The first of the month a <c>yyyy-MM</c> (or fuller) text names.</summary>
    private static DateOnly? TryMonth(JsonNode? node) =>
        node is JsonValue v && v.TryGetValue<string>(out var s) ? TryMonth(s) : null;

    private static DateOnly? TryMonth(string? text) =>
        text is { Length: >= 7 }
        && DateOnly.TryParseExact(text[..7] + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var month)
            ? month : null;

    /// <summary>A row's current version; 0 when there is none.</summary>
    private async Task<long> VersionAsync(string table, Guid id)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        // The table name is one of this class's own constants, never input.
        await using var command = new NpgsqlCommand($"SELECT version FROM {table} WHERE id = @id", connection);
        command.Parameters.AddWithValue("id", id);
        return await command.ExecuteScalarAsync() is long version ? version : 0L;
    }

    /// <summary>A budget cell's current version; 0 when it has no row.</summary>
    private async Task<long> CellVersionAsync(Guid categoryId, DateOnly month)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(
            "SELECT version FROM budget_targets WHERE category_id = @c AND target_month = @m", connection);
        command.Parameters.AddWithValue("c", categoryId);
        command.Parameters.AddWithValue("m", month);
        return await command.ExecuteScalarAsync() is long version ? version : 0L;
    }

    private async Task<List<Guid>> CategoriesWithCellAsync(DateOnly month)
    {
        var result = new List<Guid>();
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT category_id FROM budget_targets WHERE target_month = @m", connection);
        command.Parameters.AddWithValue("m", month);
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync()) result.Add(reader.GetGuid(0));
        return result;
    }
}
