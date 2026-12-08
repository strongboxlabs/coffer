using System.Collections.Concurrent;
using System.Net;

using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

using Coffer.Api.Endpoints;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// A test host builds its endpoints once, routes to the instances the DI composite holds,
/// and has the endpoints production has (<see cref="SharedEndpointBuild"/>).
/// </summary>
/// <remarks>
/// Fail closed on every side: a host whose sources stop being wrapped, or are wrapped too
/// late for one of the two readers, builds twice and routes to a second set of instances,
/// which the first test sees; a wrap that changed what is mapped, or how it is authorized,
/// makes the endpoint lists differ, which the second sees. Neither passes with nothing to
/// compare: both require endpoints and wrapped sources to exist.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class SharedEndpointBuildTests : DatabaseTest
{
    public SharedEndpointBuildTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    /// <summary>Records the endpoint routing matched for each request, from outside the
    /// routing middleware.</summary>
    private sealed class MatchedEndpoints : IStartupFilter
    {
        public ConcurrentQueue<Endpoint> Matched { get; } = new();

        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (HttpContext context, RequestDelegate inner) =>
            {
                await inner(context);
                if (context.GetEndpoint() is { } endpoint) Matched.Enqueue(endpoint);
            });
            next(app);
        };
    }

    [Fact]
    public async Task A_host_builds_its_endpoints_once_and_routes_to_the_instances_the_DI_composite_holds()
    {
        var matched = new MatchedEndpoints();
        await using var factory = new ApiFactory(Db).WithServices(s => s.AddSingleton<IStartupFilter>(matched));
        using var client = factory.CreateClient();

        // Routed requests: a public one, a signed-in one, and one authorization refuses. The
        // authorization middleware decides each for the endpoint routing matched, so all three
        // check that routing hands it an instance from the one build.
        using (var live = await client.GetAsync(new Uri(HealthEndpoints.LivenessPath, UriKind.Relative)))
            Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        using (var signedIn = await client.GetAsync(new Uri("/api/ledgers", UriKind.Relative)))
            Assert.Equal(HttpStatusCode.OK, signedIn.StatusCode);
        using (var anonymous = factory.Server.CreateClient())
        using (var refused = await anonymous.GetAsync(new Uri("/api/ledgers", UriKind.Relative)))
            Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);

        var di = factory.Services.GetRequiredService<EndpointDataSource>().Endpoints;
        Assert.NotEmpty(di);
        var inDi = di.ToHashSet(ReferenceEqualityComparer.Instance);

        // What routing matched is the instance in the DI composite, not an equal one from a
        // second build.
        var routed = matched.Matched.ToList();
        Assert.Equal(3, routed.Count);
        Assert.All(routed, e => Assert.True(inDi.Contains(e),
            $"routing matched '{e.DisplayName}', an instance the DI composite does not hold: the endpoints were built twice"));

        // Every endpoint, by catalog: each is the one build of a wrapped source, and each
        // source built once, after requests and reads from both composites.
        var build = factory.Services.GetRequiredService<SharedEndpointBuild>();
        Assert.NotEmpty(build.Sources);
        var shared = build.Sources.SelectMany(s => s.Endpoints).ToList();
        Assert.Equal(di.Count, shared.Count);
        Assert.All(shared, e => Assert.True(inDi.Contains(e),
            $"'{e.DisplayName}' of a wrapped source is not the instance the DI composite holds"));
        Assert.Equal(build.Sources.Count, build.Builds);
    }

    [Fact]
    public async Task A_host_has_the_endpoints_production_builds_with_the_same_authorization()
    {
        IReadOnlyList<string> sharedEndpoints;
        await using (var factory = new ApiFactory(Db))
        {
            _ = factory.Services;
            Assert.NotEmpty(factory.Services.GetRequiredService<SharedEndpointBuild>().Sources);
            sharedEndpoints = Describe(factory.Services.GetRequiredService<EndpointDataSource>().Endpoints);
        }

        IReadOnlyList<string> productionEndpoints;
        await using (var factory = new ApiFactory(Db).WithoutSharedEndpointBuild())
        {
            _ = factory.Services;
            // The comparison host is production's shape: nothing wrapped.
            Assert.Empty(factory.Services.GetRequiredService<SharedEndpointBuild>().Sources);
            Assert.DoesNotContain(
                ((CompositeEndpointDataSource)factory.Services.GetRequiredService<EndpointDataSource>()).DataSources,
                s => s is CachingEndpointDataSource);
            productionEndpoints = Describe(factory.Services.GetRequiredService<EndpointDataSource>().Endpoints);
        }

        Assert.NotEmpty(productionEndpoints);
        Assert.Equal(productionEndpoints.Count, sharedEndpoints.Count);
        Assert.Equal(productionEndpoints, sharedEndpoints);
    }

    /// <summary>Each endpoint in order, by what routing and authorization read of it: its
    /// name, route, order and methods, its policies and roles, and whether it allows
    /// anonymous callers.</summary>
    private static List<string> Describe(IReadOnlyList<Endpoint> endpoints) =>
        [.. endpoints.Select(e =>
        {
            var route = e as RouteEndpoint;
            var methods = e.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods ?? [];
            var authorize = e.Metadata.GetOrderedMetadata<IAuthorizeData>()
                .Select(a => $"{a.Policy}/{a.Roles}/{a.AuthenticationSchemes}");
            var anonymous = e.Metadata.GetMetadata<IAllowAnonymous>() is not null;
            return string.Join(" | ",
                e.DisplayName ?? "(no name)",
                route?.RoutePattern.RawText ?? "(not a route)",
                route?.Order.ToString(System.Globalization.CultureInfo.InvariantCulture) ?? "",
                string.Join(",", methods),
                "authorize=" + string.Join(";", authorize),
                "anonymous=" + anonymous);
        })];
}
