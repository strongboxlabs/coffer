using System.Reflection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

using ModelContextProtocol.Server;

using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// Every route and connected-app write tool that writes an account, category, security,
/// reminder series, tag or budget target (ADR-0126), as <c>"METHOD pattern"</c> or
/// <c>"mcp:tool"</c>: the surface <c>EntityVersionRouteCatalogTests</c> lists in full.
/// </summary>
/// <remarks>
/// A route is on the surface when it is not a read (GET, HEAD, OPTIONS) and (1) its pattern is
/// under one of the entity groups (<see cref="Groups"/>) or (2) its handler takes one of the
/// entities' repositories (<see cref="Repositories"/>), so a route elsewhere that writes them
/// (an import, a feed) is found too. A snapshot restore is NOT on the surface: its route is under
/// <c>/snapshots</c> and its handler takes none of those repositories. It is a whole-ledger write
/// that no editor sends a version to; the writer catalog classifies it (<c>RestoreAsync</c>) and
/// <c>EntityVersionSnapshotRestoreTests</c> tests what it does to every version. A tool is on the surface when it is a write tool
/// (<see cref="McpWriteTools.ToolNames"/>) that takes one of those repositories, or the
/// tools that reach them by another service (<see cref="ToolsByName"/>).
/// </remarks>
internal static class EntityVersionSurface
{
    public const string Ledger = "/api/ledgers/{ledgerId:guid}";

    /// <summary>The route groups of the versioned entities.</summary>
    public static readonly string[] Groups =
        ["accounts", "categories", "budget", "reminders", "tags", "securities"];

    /// <summary>The repositories whose writes the surface follows.</summary>
    public static readonly Type[] Repositories =
    [
        typeof(AccountsRepository), typeof(BudgetTargetsRepository), typeof(RemindersRepository),
        typeof(SecuritiesRepository), typeof(TagsRepository),
    ];

    /// <summary>Write tools that name the entities but reach them by a service the scan does not
    /// follow (a tool that writes through the generic request surface). Empty: every one takes a
    /// repository.</summary>
    public static readonly string[] ToolsByName = [];

    public static async Task<SortedSet<string>> FindAsync(TestDatabase db)
    {
        await using var factory = new ApiFactory(db).WithMcpEnabled();
        using var _ = factory.CreateClient();
        var endpoints = factory.Services.GetRequiredService<EndpointDataSource>()
            .Endpoints.OfType<RouteEndpoint>().ToList();
        Assert.NotEmpty(endpoints);

        var found = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var endpoint in endpoints)
        {
            var pattern = endpoint.RoutePattern.RawText ?? "";
            var methods = endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"];
            var handler = endpoint.Metadata.GetMetadata<MethodInfo>();
            var underGroup = Groups.Any(g => pattern.StartsWith($"{Ledger}/{g}", StringComparison.Ordinal));
            var byRepository = handler is not null
                && handler.GetParameters().Any(p => Repositories.Contains(p.ParameterType));
            if (!underGroup && !byRepository) continue;
            foreach (var method in methods.Where(m => m is not ("GET" or "HEAD" or "OPTIONS")))
                found.Add($"{method} {pattern}");
        }

        foreach (var (method, tool) in Tools())
        {
            if (!McpWriteTools.ToolNames.Contains(tool)) continue;
            if (method.GetParameters().Any(p => Repositories.Contains(p.ParameterType))
                || ToolsByName.Contains(tool))
                found.Add($"mcp:{tool}");
        }

        Assert.Contains($"PATCH {Ledger}/accounts/{{accountId:guid}}", found);
        Assert.Contains($"PUT {Ledger}/budget/targets", found);
        Assert.Contains($"POST {Ledger}/reminders/{{reminderId:guid}}/fire/bank", found);
        Assert.Contains("mcp:rename_category", found);
        Assert.Contains("mcp:merge_tags", found);
        return found;
    }

    public static IEnumerable<(MethodInfo Method, string Name)> Tools() =>
        typeof(McpWriteTools).Assembly.GetTypes()
            .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Static))
            .Select(m => (Method: m, Attribute: m.GetCustomAttribute<McpServerToolAttribute>()))
            .Where(x => x.Attribute?.Name is not null)
            .Select(x => (x.Method, x.Attribute!.Name!));
}
