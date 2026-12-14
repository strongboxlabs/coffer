using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;

using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

using ModelContextProtocol.Server;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Infra.TransactionIdSurface;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// Every route and connected-app tool that names a transaction by id either carries the edit
/// version of the row it writes (ADR-0125) or says why it need not. Fail closed in both
/// directions, as <see cref="MergedAwayGuardCatalogTests"/> is, and each versioned entry is held
/// to the transport it claims: a body <c>version</c>, an <c>If-Match</c> header, the selection's
/// <c>headerVersions</c>, or a tool's <c>versions</c>.
/// </summary>
/// <remarks>
/// The surface is <see cref="TransactionIdSurface"/>'s. The write paths a route or tool reaches are
/// held to the same rule at the repository by <c>TransactionVersionLockSiteCatalogTests</c>, and the
/// behaviour of each by <see cref="TransactionVersionTests"/>.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class TransactionVersionCatalogTests : DatabaseTest
{
    public TransactionVersionCatalogTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Body = "body";
    private const string MergeBody = "merge-body";
    private const string IfMatch = "if-match";
    private const string Selection = "selection";
    private const string Tool = "tool";

    /// <summary>Checks the version it is sent, and by which transport.</summary>
    private static readonly Dictionary<string, string> Versioned = new(StringComparer.Ordinal)
    {
        [$"PATCH {Bank}/{{headerId:guid}}"] = Body,
        [$"POST {Bank}/{{headerId:guid}}/approve"] = IfMatch,
        [$"DELETE {Bank}/{{headerId:guid}}"] = IfMatch,
        [$"POST {Bank}/{{headerId:guid}}/merge"] = MergeBody,
        [$"PATCH {Investment}/{{headerId:guid}}"] = Body,
        [$"DELETE {Investment}/{{headerId:guid}}"] = IfMatch,
        [$"POST {Investment}/{{headerId:guid}}/approve"] = IfMatch,
        [$"POST {Investment}/{{headerId:guid}}/merge"] = MergeBody,
        [$"POST {Bank}/bulk-approve"] = Selection,
        [$"POST {Bank}/bulk-set-payee"] = Selection,
        [$"POST {Bank}/bulk-set-memo"] = Selection,
        [$"POST {Bank}/bulk-set-date"] = Selection,
        [$"POST {Bank}/bulk-set-tags"] = Selection,
        [$"POST {Bank}/bulk-set-category"] = Selection,
        [$"POST {Bank}/bulk-delete"] = Selection,
        [$"POST {Bank}/bulk-unhide"] = Selection,
        [$"POST {Bank}/bulk-move-account"] = Selection,
        ["mcp:set_transaction_category"] = Tool,
        ["mcp:set_split_posting_category"] = Tool,
        ["mcp:set_transaction_tags"] = Tool,
        ["mcp:convert_in_kind_transfer"] = Tool,
    };

    private const string Read = "a read: it writes nothing, so there is no version to check";
    private const string Reconciliation =
        "a reconciliation status toggle: a system write by decision; it neither checks nor bumps (ADR-0125)";
    private const string Create = "a create: there is no stored row to be stale, and the new row starts at version 1";
    private const string Reminder =
        "a reminder or an occurrence it posts: a system write, which neither checks nor bumps (ADR-0125)";

    /// <summary>Names a transaction by id and checks no version, and why.</summary>
    private static readonly Dictionary<string, string> Exempt = new(StringComparer.Ordinal)
    {
        [$"PUT {Bank}/{{headerId:guid}}/recon-status"] = Reconciliation,
        [$"POST {Bank}/bulk-recon-status"] = Reconciliation,
        [$"GET {Bank}/{{headerId:guid}}/legs"] = Read + "; it is where an editor reads the version",
        [$"GET {Bank}/{{headerId:guid}}/similar-payees"] = Read,
        [$"GET {Bank}/{{headerId:guid}}/merge-candidates"] = Read,
        [$"GET {Investment}/{{headerId:guid}}/merge-candidates"] = Read,
        [$"POST {Bank}/selection-summary"] = Read,
        [$"POST {Bank}/balances"] = Read,
        ["GET /api/ledgers/{ledgerId:guid}/accounts/{accountId:guid}/securities/{securityId:guid}/lots/"] = Read,
        [$"POST {Bank}/"] = Create,
        ["POST /api/ledgers/{ledgerId:guid}/reminders/"] = Reminder,
        ["POST /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}/fire/bank"] = Reminder,
        ["PATCH /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}"] = Reminder,
    };

    /// <summary>A request type that carries a selection and takes no versions, and why.</summary>
    private static readonly Dictionary<string, string> SelectionExempt = new(StringComparer.Ordinal)
    {
        [nameof(BulkReconStatusRequest)] = Reconciliation,
    };

    /// <summary>The one deliberate exception to "the HTTP routes require the version": a tool takes
    /// its versions optionally, and says why.</summary>
    private const string ToolOptionalReason =
        "an external agent writes through the tool without a loaded row, so it has no version to send; "
        + "a call without versions is unconditional and still bumps, one with them is checked (ADR-0125 D4)";

    [Fact]
    public async Task Every_route_and_tool_that_names_a_transaction_by_id_is_versioned_or_exempt_with_a_reason()
    {
        var found = await FindAsync(Db);
        AssertCatalogued(found, Versioned, Exempt, "edit version");
    }

    /// <summary>
    /// Every versioned HTTP route refuses a request that names no version, with the code the
    /// contract gives it, before anything is read or written. Each request is aimed at a header
    /// that does not exist, so a route that did not require the version would answer something
    /// else (not-in-ledger, an empty selection) and fail here. Only a tool is optional.
    /// </summary>
    [Fact]
    public async Task Every_versioned_http_route_requires_its_version_and_only_the_tools_do_not()
    {
        Assert.All(Versioned.Where(v => v.Value != Tool), v => Assert.DoesNotContain(v.Key, ToolEntries));
        Assert.NotEmpty(ToolEntries);
        Assert.False(string.IsNullOrWhiteSpace(ToolOptionalReason));

        var ledger = await SyntheticLedger.CreateAsync(Db);
        var account = await ledger.AddBankAccountAsync("checking");
        var category = await ledger.AddCategoryAsync("groceries");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var cookie = await ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions
        {
            HandleCookies = false,
        });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var wrong = new List<string>();
        foreach (var (key, transport) in Versioned.Where(v => v.Value != Tool))
        {
            var space = key.IndexOf(' ', StringComparison.Ordinal);
            var method = new HttpMethod(key[..space]);
            var url = key[(space + 1)..]
                .Replace("{ledgerId:guid}", ledger.LedgerId.ToString(), StringComparison.Ordinal)
                .Replace("{headerId:guid}", Guid.NewGuid().ToString(), StringComparison.Ordinal);
            using var request = new HttpRequestMessage(method, url);
            var expected = "transaction-version-required";
            switch (transport)
            {
                case Body:
                    request.Content = JsonContent.Create(new { });
                    break;
                case MergeBody:
                    request.Content = JsonContent.Create(new { fromHeaderId = Guid.NewGuid() });
                    break;
                case Selection:
                    expected = "bulk-version-required";
                    // Every bulk edit's own field is supplied, so the only thing missing is the versions.
                    request.Content = JsonContent.Create(new
                    {
                        selection = new { kind = "explicit", accountId = account.Id, headerIds = new[] { Guid.NewGuid() } },
                        payee = "merchant",
                        memo = "note",
                        date = "2026-01-05",
                        categoryId = category.Id,
                        targetAccountId = account.Id,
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

    private static IEnumerable<string> ToolEntries => Versioned.Where(v => v.Value == Tool).Select(v => v.Key);

    [Fact]
    public async Task Each_versioned_entry_carries_the_transport_it_claims()
    {
        await using var factory = new ApiFactory(Db).WithMcpEnabled();
        using var _ = factory.CreateClient();
        var endpoints = factory.Services.GetRequiredService<EndpointDataSource>()
            .Endpoints.OfType<RouteEndpoint>().ToList();

        var tools = typeof(Coffer.Api.Mcp.McpWriteTools).Assembly.GetTypes()
            .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Static))
            .Select(m => (Method: m, Attribute: m.GetCustomAttribute<McpServerToolAttribute>()))
            .Where(x => x.Attribute is not null)
            .ToDictionary(x => x.Attribute!.Name!, x => x.Method, StringComparer.Ordinal);

        var wrong = new List<string>();
        foreach (var (key, transport) in Versioned)
        {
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
                case MergeBody:
                    if (!HasProperty(bodyType, "Version", typeof(long?)) || !HasProperty(bodyType, "FromVersion", typeof(long?)))
                        wrong.Add($"{key}: the body has no long? Version and FromVersion");
                    break;
                case IfMatch:
                    if (handler is null || handler.GetParameters().All(p => p.ParameterType != typeof(HttpRequest)))
                        wrong.Add($"{key}: the handler does not take the request, so it cannot read If-Match");
                    break;
                case Selection:
                    if (!HasProperty(bodyType, "Selection", typeof(SelectionRequest)))
                        wrong.Add($"{key}: the body carries no selection");
                    break;
            }
        }

        Assert.True(HasProperty(typeof(SelectionRequest), "HeaderVersions", typeof(IReadOnlyDictionary<Guid, long>)),
            "SelectionRequest carries no headerVersions");
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    [Fact]
    public void Every_request_type_that_carries_a_selection_is_versioned_or_exempt_with_a_reason()
    {
        var carriers = typeof(SelectionRequest).Assembly.GetTypes()
            .Where(t => t.Namespace == typeof(SelectionRequest).Namespace
                && t.GetProperties().Any(p => p.PropertyType == typeof(SelectionRequest)))
            .Select(t => t.Name)
            .Order(StringComparer.Ordinal)
            .ToList();
        Assert.True(carriers.Count >= 10, $"The scan found {carriers.Count} selection carriers; it has stopped matching.");

        // Every selection-carrying route is Versioned or Exempt above, so a carrier is held to its route;
        // the types here are held to the same two lists by name, so a new one cannot slip in unclassified.
        var versionedTypes = new HashSet<string>(StringComparer.Ordinal)
        {
            nameof(BulkDeleteRequest), nameof(BulkUnhideRequest), nameof(BulkApproveRequest),
            nameof(BulkSetPayeeRequest), nameof(BulkSetMemoRequest), nameof(BulkSetDateRequest),
            nameof(BulkSetTagsRequest), nameof(BulkSetCategoryRequest), nameof(BulkMoveAccountRequest),
        };
        var unclassified = carriers
            .Where(c => !versionedTypes.Contains(c) && !SelectionExempt.ContainsKey(c))
            .ToList();
        Assert.True(unclassified.Count == 0,
            "These request types carry a selection and are neither versioned nor exempt with a reason:\n  "
            + string.Join("\n  ", unclassified));
        var stale = versionedTypes.Concat(SelectionExempt.Keys).Where(t => !carriers.Contains(t)).ToList();
        Assert.True(stale.Count == 0, "Listed, but no longer a selection carrier:\n  " + string.Join("\n  ", stale));
    }

    [Fact]
    public void Every_register_row_and_save_response_carries_the_version()
    {
        Assert.True(HasProperty(typeof(RegisterRowDto), "Version", typeof(long)), "RegisterRowDto carries no Version");
    }

    private static bool HasProperty(Type? type, string name, Type propertyType) =>
        type?.GetProperty(name, BindingFlags.Public | BindingFlags.Instance)?.PropertyType == propertyType;
}
