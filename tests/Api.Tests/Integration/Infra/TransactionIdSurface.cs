using System.Reflection;
using System.Text.RegularExpressions;

using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.Extensions.DependencyInjection;

using ModelContextProtocol.Server;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// Every route and connected-app tool that names a transaction by id, as
/// <c>"METHOD pattern"</c> or <c>"mcp:tool"</c>: the surface a fail-closed catalog of
/// per-transaction gates lists in full (<c>MergedAwayGuardCatalogTests</c>,
/// <c>InKindLockCatalogTests</c>).
/// </summary>
/// <remarks>
/// <para>A name says transaction when it contains header, transaction, txn or leg, in any
/// case. A route names a transaction by id when (1) a route parameter's name says
/// transaction, or the parameter follows a literal segment that does (<c>/transactions/{id}</c>);
/// (2) a handler parameter of an id type (<c>Guid</c>, <c>Guid?</c>, an array or any
/// <c>IEnumerable</c> of them), bound from the route or the query string, has such a name;
/// or (3) a parameter that is not a service (the request body, or an
/// <c>[AsParameters]</c> type) carries a property ending in <c>HeaderId</c>,
/// <c>TransactionId</c>, <c>TxnId</c> or <c>LegId</c> (singular or plural), at any depth up
/// to <see cref="MaxDepth"/>, looking through nullables, arrays and collections. A tool
/// names one by (2) or (3) over its own parameters. (settled by Claude, 2026-11-18)</para>
/// </remarks>
internal static class TransactionIdSurface
{
    public const string Bank = "/api/ledgers/{ledgerId:guid}/transactions";
    public const string Investment = "/api/ledgers/{ledgerId:guid}/investment-transactions";
    private const int MaxDepth = 4;

    private static readonly Regex IdProperty =
        new("(Header|Transaction|Txn|Leg)Ids?$", RegexOptions.CultureInvariant);

    /// <summary>The surface, scanned from a running app's endpoints and the MCP tools.
    /// Fails closed on the scan itself: one entry per way it can see a transaction id must
    /// be in it, so a matcher that stopped matching cannot pass on a smaller set.</summary>
    public static async Task<SortedSet<string>> FindAsync(TestDatabase db)
    {
        await using var factory = new ApiFactory(db).WithMcpEnabled();
        using var _ = factory.CreateClient();
        var isService = factory.Services.GetRequiredService<IServiceProviderIsService>();
        var endpoints = factory.Services.GetRequiredService<EndpointDataSource>()
            .Endpoints.OfType<RouteEndpoint>().ToList();
        Assert.NotEmpty(endpoints);

        var found = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var endpoint in endpoints)
        {
            var pattern = endpoint.RoutePattern.RawText ?? "";
            var byRoute = RouteNamesTransaction(endpoint.RoutePattern);
            var handler = endpoint.Metadata.GetMetadata<MethodInfo>();
            var byParameter = handler is not null
                && handler.GetParameters().Any(p => NamesTransactionById(p, isService));
            var bodyType = endpoint.Metadata.GetMetadata<IAcceptsMetadata>()?.RequestType;
            var byBody = bodyType is not null && CarriesTransactionIds(bodyType, depth: 0);
            if (!byRoute && !byParameter && !byBody) continue;
            foreach (var method in endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"])
                found.Add($"{method} {pattern}");
        }

        foreach (var tool in typeof(Coffer.Api.Mcp.McpWriteTools).Assembly.GetTypes()
                     .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Static))
                     .Select(m => (Method: m, Tool: m.GetCustomAttribute<McpServerToolAttribute>()))
                     .Where(x => x.Tool is not null))
        {
            if (tool.Method.GetParameters().Any(p => NamesTransactionById(p, isService)))
                found.Add($"mcp:{tool.Tool!.Name}");
        }

        Assert.Contains($"PATCH {Bank}/{{headerId:guid}}", found);                // route parameter
        Assert.Contains($"POST {Bank}/bulk-delete", found);                        // body, nested
        Assert.Contains("mcp:set_transaction_tags", found);                        // tool, Guid[]
        Assert.Contains("mcp:set_transaction_category", found);                    // tool, Guid[]
        Assert.Contains(found, f => f.EndsWith("/lots/", StringComparison.Ordinal));  // query, Guid?
        Assert.Contains("PATCH /api/ledgers/{ledgerId:guid}/reminders/{reminderId:guid}", found); // body, LegId
        return found;
    }

    /// <summary>Holds a catalog to the surface in both directions: every entry found is
    /// listed exactly once, as guarded or exempt, and every listed entry is still found.</summary>
    public static void AssertCatalogued(
        IReadOnlySet<string> found, IReadOnlyDictionary<string, string> guarded,
        IReadOnlyDictionary<string, string> exempt, string guardName)
    {
        var listed = guarded.Keys.Concat(exempt.Keys).ToHashSet(StringComparer.Ordinal);
        var both = guarded.Keys.Intersect(exempt.Keys, StringComparer.Ordinal).ToList();
        Assert.True(both.Count == 0, "Listed as both guarded and exempt:\n  " + string.Join("\n  ", both));

        var unlisted = found.Where(f => !listed.Contains(f)).ToList();
        Assert.True(unlisted.Count == 0,
            $"These name a transaction by id and are neither guarded ({guardName}) "
            + "nor exempt with a reason:\n  " + string.Join("\n  ", unlisted));

        var stale = listed.Where(l => !found.Contains(l)).Order(StringComparer.Ordinal).ToList();
        Assert.True(stale.Count == 0,
            "Listed, but no route or tool names a transaction by id there any more:\n  " + string.Join("\n  ", stale));
    }

    /// <summary>A name that says header, transaction, txn or leg.</summary>
    private static bool SaysTransaction(string? name) =>
        name is not null
        && (name.Contains("header", StringComparison.OrdinalIgnoreCase)
            || name.Contains("transaction", StringComparison.OrdinalIgnoreCase)
            || name.Contains("txn", StringComparison.OrdinalIgnoreCase)
            || name.Contains("leg", StringComparison.OrdinalIgnoreCase));

    /// <summary>A route parameter whose name says transaction, or that follows a literal
    /// segment that does, such as <c>/transactions/{id}</c>.</summary>
    private static bool RouteNamesTransaction(RoutePattern pattern)
    {
        var previousSaysTransaction = false;
        foreach (var segment in pattern.PathSegments)
        {
            foreach (var part in segment.Parts)
            {
                if (part is RoutePatternParameterPart parameter
                    && (SaysTransaction(parameter.Name) || previousSaysTransaction))
                    return true;
            }
            previousSaysTransaction = segment.Parts.All(p => p is RoutePatternLiteralPart)
                && segment.Parts.OfType<RoutePatternLiteralPart>().Any(l => SaysTransaction(l.Content));
        }
        return false;
    }

    /// <summary>A handler or tool parameter that names a transaction by id: an id-typed one
    /// whose name (or bound query name) says transaction, or a non-service one that carries
    /// a transaction id property.</summary>
    private static bool NamesTransactionById(ParameterInfo p, IServiceProviderIsService isService)
    {
        if (IsIdType(p.ParameterType))
        {
            var boundName = p.GetCustomAttributes()
                .OfType<IFromQueryMetadata>().Select(a => a.Name)
                .Concat(p.GetCustomAttributes().OfType<IFromRouteMetadata>().Select(a => a.Name))
                .FirstOrDefault(n => n is not null);
            return SaysTransaction(p.Name) || SaysTransaction(boundName);
        }
        if (isService.IsService(p.ParameterType)) return false;
        return CarriesTransactionIds(p.ParameterType, depth: 0);
    }

    /// <summary><c>Guid</c>, <c>Guid?</c>, or an array or <c>IEnumerable</c> of either.</summary>
    private static bool IsIdType(Type type)
    {
        if (type == typeof(Guid) || type == typeof(Guid?)) return true;
        var element = ElementType(type);
        return element is not null && (element == typeof(Guid) || element == typeof(Guid?));
    }

    /// <summary>The element type of an array or <c>IEnumerable&lt;T&gt;</c> (not a string),
    /// else null.</summary>
    private static Type? ElementType(Type type)
    {
        if (type == typeof(string)) return null;
        if (type.IsArray) return type.GetElementType();
        if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(IEnumerable<>))
            return type.GetGenericArguments()[0];
        return type.GetInterfaces()
            .FirstOrDefault(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IEnumerable<>))
            ?.GetGenericArguments()[0];
    }

    /// <summary>A Coffer type that carries a transaction id: a property ending in HeaderId,
    /// TransactionId, TxnId or LegId (or the plural), itself or nested, looking through
    /// nullables, arrays and collections.</summary>
    private static bool CarriesTransactionIds(Type type, int depth)
    {
        if (depth > MaxDepth) return false;
        type = Nullable.GetUnderlyingType(type) ?? type;
        if (ElementType(type) is { } element) return CarriesTransactionIds(element, depth);
        if (type.Namespace is not { } ns || !ns.StartsWith("Coffer.", StringComparison.Ordinal)
            || type.IsEnum || type.IsPrimitive)
            return false;
        foreach (var property in type.GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (IdProperty.IsMatch(property.Name)) return true;
            if (CarriesTransactionIds(property.PropertyType, depth + 1)) return true;
        }
        return false;
    }
}
