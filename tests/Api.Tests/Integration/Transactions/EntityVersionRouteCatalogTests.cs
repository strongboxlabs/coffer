using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;

using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

using Coffer.Api.Db;
using Coffer.Api.Errors;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Unit.Db;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// Every route and connected-app tool that writes an account, category, security, reminder
/// series, tag or budget target either carries the edit version of the row it writes
/// (ADR-0126) or says why it need not, fail closed in both directions, as
/// <see cref="TransactionVersionCatalogTests"/> is for a transaction. Each versioned entry is
/// held to the transport it claims, and every versioned HTTP route is sent a request with no
/// version and must answer <c>422 &lt;entity&gt;-version-required</c>.
/// </summary>
/// <remarks>
/// <para>An entry not yet classified is in the pending file
/// (<see cref="EntityVersionPending"/>), which the test prints and which must be empty at the end
/// of the build. The writers behind the routes are held to the same rule at the repository by
/// <see cref="EntityVersionWriterCatalogTests"/>.</para>
/// <para>Entry value format for <see cref="Versioned"/>: <c>"&lt;transport&gt;:&lt;entity wire name&gt;"</c>,
/// the transport being <see cref="Body"/> (a <c>long? Version</c> on the body type),
/// <see cref="IfMatch"/> (a DELETE route: the handler takes the request and reads
/// <c>If-Match</c>), <see cref="FillMap"/> (a <c>Versions</c> map keyed
/// <c>&lt;categoryId&gt;:&lt;yyyy-MM&gt;</c> on the body type, <c>bulk-version-required</c>) or
/// <see cref="Tool"/> (a tool's optional <c>long[]? versions</c>).</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class EntityVersionRouteCatalogTests : DatabaseTest
{
    public EntityVersionRouteCatalogTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    internal const string Body = "body";
    internal const string IfMatch = "if-match";
    internal const string FillMap = "fill-map";
    internal const string Tool = "tool";

    /// <summary>Checks the version it is sent: <c>"transport:entity"</c>.</summary>
    internal static readonly Dictionary<string, string> Versioned = new(StringComparer.Ordinal)
    {
        // ---- Accounts, categories and tags ----
        [$"PATCH {EntityVersionSurface.Ledger}/accounts/{{accountId:guid}}"] = "body:accounts",
        [$"PATCH {EntityVersionSurface.Ledger}/accounts/{{accountId:guid}}/active"] = "body:accounts",
        [$"PATCH {EntityVersionSurface.Ledger}/accounts/{{accountId:guid}}/feed-mapping"] = "body:accounts",
        [$"DELETE {EntityVersionSurface.Ledger}/accounts/{{accountId:guid}}/feed-mapping"] = "if-match:accounts",
        [$"PATCH {EntityVersionSurface.Ledger}/accounts/{{accountId:guid}}/sync-from-date"] = "body:accounts",
        [$"PATCH {EntityVersionSurface.Ledger}/categories/{{categoryId:guid}}/parent"] = "body:categories",
        [$"POST {EntityVersionSurface.Ledger}/categories/{{categoryId:guid}}/merge"] = "body:categories",
        [$"DELETE {EntityVersionSurface.Ledger}/categories/{{categoryId:guid}}"] = "if-match:categories",
        [$"PATCH {EntityVersionSurface.Ledger}/tags/{{tagId:guid}}"] = "body:tags",
        [$"DELETE {EntityVersionSurface.Ledger}/tags/{{tagId:guid}}"] = "if-match:tags",
        [$"POST {EntityVersionSurface.Ledger}/tags/{{tagId:guid}}/merge"] = "body:tags",
        ["mcp:rename_category"] = "tool:categories",
        ["mcp:reparent_category"] = "tool:categories",
        ["mcp:merge_category"] = "tool:categories",
        ["mcp:delete_category"] = "tool:categories",
        ["mcp:set_account_taxstatus"] = "tool:accounts",
        ["mcp:set_account_counts_in_net_worth"] = "tool:accounts",
        ["mcp:rename_tag"] = "tool:tags",
        ["mcp:merge_tags"] = "tool:tags",
        ["mcp:delete_tag"] = "tool:tags",

        // ---- Budget targets ----
        [$"PUT {EntityVersionSurface.Ledger}/budget/targets"] = "body:budget-targets",
        [$"DELETE {EntityVersionSurface.Ledger}/budget/targets/{{categoryId:guid}}"] = "if-match:budget-targets",
        [$"POST {EntityVersionSurface.Ledger}/budget/targets/fill"] = "fill-map:budget-targets",

        // ---- Reminders ----
        [$"PATCH {EntityVersionSurface.Ledger}/reminders/{{reminderId:guid}}"] = "body:reminders",
        [$"PATCH {EntityVersionSurface.Ledger}/reminders/{{reminderId:guid}}/investment"] = "body:reminders",
        [$"PATCH {EntityVersionSurface.Ledger}/reminders/{{reminderId:guid}}/active"] = "body:reminders",
        [$"POST {EntityVersionSurface.Ledger}/reminders/{{reminderId:guid}}/skip"] = "body:reminders",
        [$"DELETE {EntityVersionSurface.Ledger}/reminders/{{reminderId:guid}}/skip"] = "if-match:reminders",
        [$"POST {EntityVersionSurface.Ledger}/reminders/{{reminderId:guid}}/fire/bank"] = "body:reminders",
        [$"POST {EntityVersionSurface.Ledger}/reminders/{{reminderId:guid}}/fire/investment"] = "body:reminders",

        // ---- Securities and their prices (a price write checks the security's version) ----
        [$"PATCH {EntityVersionSurface.Ledger}/securities/{{securityId:guid}}"] = "body:securities",
        [$"PUT {EntityVersionSurface.Ledger}/securities/{{securityId:guid}}/components"] = "body:securities",
        [$"POST {EntityVersionSurface.Ledger}/securities/{{securityId:guid}}/prices"] = "body:securities",
        [$"PATCH {EntityVersionSurface.Ledger}/securities/{{securityId:guid}}/prices/{{priceId:guid}}"] = "body:securities",
        [$"DELETE {EntityVersionSurface.Ledger}/securities/{{securityId:guid}}/prices/{{priceId:guid}}"] = "if-match:securities",
        ["mcp:set_security_classification"] = "tool:securities",
        ["mcp:update_security"] = "tool:securities",
        ["mcp:set_security_components"] = "tool:securities",
        ["mcp:merge_securities"] = "tool:securities",
        ["mcp:add_price"] = "tool:securities",
        ["mcp:update_price"] = "tool:securities",
        ["mcp:delete_price"] = "tool:securities",
        ["mcp:delete_prices"] = "tool:securities",
    };

    /// <summary>Writes one of the entities and checks no version, and why.</summary>
    internal static readonly Dictionary<string, string> Exempt = new(StringComparer.Ordinal)
    {
        [$"POST {EntityVersionSurface.Ledger}/accounts/"] =
            "a create (an account or, by account type, a category): it takes the ledger lock first and the row starts at version 1",
        [$"POST {EntityVersionSurface.Ledger}/accounts/{{accountId:guid}}/payment-reminder"] =
            "creates a reminder series (version 1) for a loan's payment: it changes no field of the account an editor loads, and the managed reminder is read-only in the account editor",
        [$"POST {EntityVersionSurface.Ledger}/tags/"] =
            "a create: the tag starts at version 1",
        [$"DELETE {EntityVersionSurface.Ledger}/tags/unused"] =
            "deletes only the tags nothing references, re-checking the use under the lock: a tag nothing uses has no editor session to be stale against, and nothing surviving changes",
        ["mcp:create_category"] = "a create: the category starts at version 1, and the tool takes the ledger lock first",
        ["mcp:create_tag"] = "a create: the tag starts at version 1",
        ["mcp:cleanup_unused_tags"] =
            "deletes only the tags nothing references, re-checking the use under the lock: nothing surviving changes",
        [$"POST {EntityVersionSurface.Ledger}/accounts/loan-payment-preview"] =
            "a read over a POST body: it writes nothing, so there is no version to check",
        [$"POST {EntityVersionSurface.Ledger}/accounts/{{accountId:guid}}/sync"] =
            "a feed sync (ingest): no person's edit is open on it, so it checks no version; it bumps each account whose last-sync stamp it moves, "
            + "the stamp the feed panel's sync-from editor shows and sends back (ADR-0126 decision b), and creates nothing an editor loads",
        [$"PUT {EntityVersionSurface.Ledger}/accounts/{{accountId:guid}}/folder"] =
            "writes the folder membership row, not the account row: the account's editor fields are untouched",
        [$"POST {EntityVersionSurface.Ledger}/ingest/csv/import"] = IngestImport,
        [$"POST {EntityVersionSurface.Ledger}/ingest/fidelity/import"] = IngestImport,
        [$"POST {EntityVersionSurface.Ledger}/ingest/ofx/import"] = IngestImport,
        [$"POST {EntityVersionSurface.Ledger}/ingest/qif/import"] = IngestImport,
        [$"POST {EntityVersionSurface.Ledger}/ingest/fidelity/preview"] = "a preview: it writes nothing",
        [$"POST {EntityVersionSurface.Ledger}/ingest/ofx/preview"] = "a preview: it writes nothing",
        [$"POST {EntityVersionSurface.Ledger}/ingest/qif/preview"] = "a preview: it writes nothing",
        [$"PATCH {EntityVersionSurface.Ledger}/transactions/{{headerId:guid}}"] = TransactionEdit,
        [$"POST {EntityVersionSurface.Ledger}/transactions/"] = TransactionEdit,
        [$"POST {EntityVersionSurface.Ledger}/transactions/bulk-set-category"] = TransactionEdit,
        [$"POST {EntityVersionSurface.Ledger}/transactions/balances"] =
            "a read over a POST body: it writes nothing, so there is no version to check",
        [$"POST {EntityVersionSurface.Ledger}/reminders/"] = SeriesCreate,
        [$"POST {EntityVersionSurface.Ledger}/reminders/investment"] = SeriesCreate,
        [$"POST {EntityVersionSurface.Ledger}/securities/"] =
            "a create: the security starts at version 1 and the route takes the ledger write lock first, so there is no stored row to be stale",
    };

    private const string SeriesCreate =
        "a create: the series starts at version 1 and the route takes the ledger write lock first, so there is no stored row to be stale";

    private const string IngestImport =
        "a file import (ingest): it writes transactions, and the accounts, categories, tags and securities it creates start at version 1; "
        + "the import-provider memory it leaves on an account is read by the import picker only, and no editor sends it back";

    private const string TransactionEdit =
        "a transaction write: its version is the header's (ADR-0125); a tag, category or account it names is read, and a tag it "
        + "creates is created at version 1 by the tag dictionary";

    /// <summary>The one deliberate exception to "the HTTP routes require the version": a tool takes
    /// its versions optionally, and says why.</summary>
    internal const string ToolOptionalReason =
        "an external agent writes through the tool without a loaded row, so it has no version to send; "
        + "a call without versions is unconditional and still bumps, one with them is checked (ADR-0126, as ADR-0125 D3)";

    private IReadOnlyList<string> Pending() =>
        EntityVersionPending.Read().Where(p => p.StartsWith("mcp:", StringComparison.Ordinal)
            || p.Contains(' ', StringComparison.Ordinal)).ToList();

    [Fact]
    public async Task Every_route_and_tool_that_writes_a_versioned_entity_is_classified_or_pending()
    {
        var found = await EntityVersionSurface.FindAsync(Db);
        Assert.True(found.Count >= 20, $"The scan found {found.Count} entries; it has stopped matching.");

        var pending = Pending().ToHashSet(StringComparer.Ordinal);
        Output.WriteLine($"{pending.Count} route(s) and tool(s) pending classification:");
        foreach (var p in pending.Order(StringComparer.Ordinal)) Output.WriteLine($"  pending: {p}");

        var listed = Versioned.Keys.Concat(Exempt.Keys).ToHashSet(StringComparer.Ordinal);
        var problems = new List<string>();
        var both = Versioned.Keys.Intersect(Exempt.Keys, StringComparer.Ordinal).ToList();
        if (both.Count > 0) problems.Add("Listed as both versioned and exempt:\n  " + string.Join("\n  ", both));
        var overlap = pending.Where(listed.Contains).Order(StringComparer.Ordinal).ToList();
        if (overlap.Count > 0) problems.Add("Classified AND pending (remove it from the pending file):\n  " + string.Join("\n  ", overlap));
        var unlisted = found.Where(f => !listed.Contains(f) && !pending.Contains(f)).ToList();
        if (unlisted.Count > 0)
            problems.Add("These write a versioned entity and are neither versioned, exempt with a reason, nor pending:\n  "
                + string.Join("\n  ", unlisted));
        var stale = listed.Concat(pending).Where(l => !found.Contains(l)).Order(StringComparer.Ordinal).ToList();
        if (stale.Count > 0) problems.Add("Listed, but no route or tool writes a versioned entity there any more:\n  " + string.Join("\n  ", stale));
        problems.AddRange(Exempt.Where(e => string.IsNullOrWhiteSpace(e.Value)).Select(e => $"{e.Key}: exempt with no reason"));
        problems.AddRange(Versioned.Where(v => !ValidEntry(v.Value)).Select(v => $"{v.Key}: '{v.Value}' is not <transport>:<entity>"));
        if (EntityVersionPending.MustBeEmpty && pending.Count > 0)
            problems.Add("The pending file must be empty at the end of the build:\n  " + string.Join("\n  ", pending.Order(StringComparer.Ordinal)));
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    private static bool ValidEntry(string value)
    {
        var parts = value.Split(':');
        return parts.Length == 2 && parts[0] is Body or IfMatch or FillMap or Tool
            && VersionedEntityNames.FromWire(parts[1]) is not null;
    }

    private static (string Transport, VersionedEntity Entity) Parse(string value)
    {
        var parts = value.Split(':');
        return (parts[0], VersionedEntityNames.FromWire(parts[1])!.Value);
    }

    /// <summary>
    /// Every versioned HTTP route refuses a request that names no version, with the code the
    /// contract gives it, before anything is read or written. Each request is aimed at a row
    /// that does not exist, so a route that did not require the version would answer something
    /// else (not-in-ledger) and fail here. Only a tool is optional.
    /// </summary>
    [Fact]
    public async Task Every_versioned_http_route_requires_its_version_and_only_the_tools_do_not()
    {
        Assert.False(string.IsNullOrWhiteSpace(ToolOptionalReason));

        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var cookie = await ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions
        {
            HandleCookies = false,
        });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var wrong = new List<string>();
        foreach (var (key, value) in Versioned.Where(v => Parse(v.Value).Transport != Tool))
        {
            var (transport, entity) = Parse(value);
            var space = key.IndexOf(' ', StringComparison.Ordinal);
            var method = new HttpMethod(key[..space]);
            var url = ReplaceIds(key[(space + 1)..], ledger.LedgerId);
            using var request = new HttpRequestMessage(method, url);
            var expected = entity.RequiredCode();
            switch (transport)
            {
                case Body:
                    request.Content = JsonContent.Create(new { });
                    break;
                case FillMap:
                    expected = "bulk-version-required";
                    request.Content = JsonContent.Create(new
                    {
                        versions = new Dictionary<string, long> { [$"{Guid.NewGuid()}:2026-01"] = 1 },
                    });
                    break;
            }
            using var response = await client.SendAsync(request);
            var text = await response.Content.ReadAsStringAsync();
            string? code = null;
            try { code = JsonDocument.Parse(text).RootElement.GetProperty("code").GetString(); }
            catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException) { }
            if (response.StatusCode != HttpStatusCode.UnprocessableEntity || code != expected)
                wrong.Add($"{key}: expected 422 {expected}, got {(int)response.StatusCode} {code} {text}");
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    /// <summary>Route parameters replaced by ids that exist nowhere.</summary>
    private static string ReplaceIds(string pattern, Guid ledgerId) =>
        System.Text.RegularExpressions.Regex.Replace(
            pattern.Replace("{ledgerId:guid}", ledgerId.ToString(), StringComparison.Ordinal),
            @"\{\w+:guid\}", _ => Guid.NewGuid().ToString());

    [Fact]
    public async Task Each_versioned_entry_carries_the_transport_it_claims()
    {
        await using var factory = new ApiFactory(Db).WithMcpEnabled();
        using var _ = factory.CreateClient();
        var endpoints = factory.Services.GetRequiredService<EndpointDataSource>()
            .Endpoints.OfType<RouteEndpoint>().ToList();
        var tools = EntityVersionSurface.Tools().ToDictionary(t => t.Name, t => t.Method, StringComparer.Ordinal);

        var wrong = new List<string>();
        foreach (var (key, value) in Versioned)
        {
            var (transport, _) = Parse(value);
            if (transport == Tool)
            {
                var name = key["mcp:".Length..];
                if (!tools.TryGetValue(name, out var tool)) { wrong.Add($"{key}: no such tool"); continue; }
                var versions = tool.GetParameters().FirstOrDefault(p => p.Name == "versions");
                if (versions is null || versions.ParameterType != typeof(long[]))
                    wrong.Add($"{key}: the tool takes no long[] 'versions'");
                continue;
            }

            var endpoint = endpoints.FirstOrDefault(e =>
                (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"])
                    .Any(m => $"{m} {e.RoutePattern.RawText}" == key));
            if (endpoint is null) { wrong.Add($"{key}: no such route"); continue; }

            var bodyType = endpoint.Metadata.GetMetadata<IAcceptsMetadata>()?.RequestType;
            var handler = endpoint.Metadata.GetMetadata<MethodInfo>();
            switch (transport)
            {
                case Body:
                    if (!HasProperty(bodyType, "Version", typeof(long?))) wrong.Add($"{key}: the body has no long? Version");
                    break;
                case FillMap:
                    if (!HasProperty(bodyType, "Versions", typeof(IReadOnlyDictionary<string, long>)))
                        wrong.Add($"{key}: the body has no IReadOnlyDictionary<string, long> Versions");
                    break;
                case IfMatch:
                    if (handler is null || handler.GetParameters().All(p => p.ParameterType != typeof(HttpRequest)))
                        wrong.Add($"{key}: the handler does not take the request, so it cannot read If-Match");
                    break;
            }
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    /// <summary>
    /// A refusal's <c>current</c> is read by the entity's <see cref="IEntityConflictReader"/>: every
    /// entity that has a versioned route or tool registers one, so a conflict never silently
    /// answers <c>current: null</c> for a row that exists.
    /// </summary>
    [Fact]
    public async Task Every_versioned_entity_has_a_conflict_reader()
    {
        await using var factory = new ApiFactory(Db);
        using var _ = factory.CreateClient();
        using var scope = factory.Services.CreateScope();
        var readers = scope.ServiceProvider.GetServices<IEntityConflictReader>().Select(r => r.Entity).ToHashSet();
        var missing = Versioned.Values.Select(v => Parse(v).Entity).Distinct()
            .Where(e => !readers.Contains(e)).Select(e => e.Wire()).Order(StringComparer.Ordinal).ToList();
        Assert.True(missing.Count == 0,
            "These entities have a versioned route or tool and no IEntityConflictReader registered: " + string.Join(", ", missing));
        var duplicated = scope.ServiceProvider.GetServices<IEntityConflictReader>().GroupBy(r => r.Entity)
            .Where(g => g.Count() > 1).Select(g => g.Key.Wire()).ToList();
        Assert.True(duplicated.Count == 0, "More than one reader for: " + string.Join(", ", duplicated));
    }

    private static bool HasProperty(Type? type, string name, Type propertyType) =>
        type?.GetProperty(name, BindingFlags.Public | BindingFlags.Instance)?.PropertyType == propertyType;
}
