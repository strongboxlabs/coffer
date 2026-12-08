using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Primitives;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// One build of a test host's endpoints, shared by every reader, where the framework builds
/// them twice. Test-only: <see cref="ApiFactory"/> registers it; production is unchanged.
/// </summary>
/// <remarks>
/// <para><b>The issue.</b> The app's minimal-API endpoints are built by their data sources
/// (one per <c>Map*</c> call or route group, on <c>WebApplication.DataSources</c>), and those
/// sources build them again on every read of <see cref="EndpointDataSource.Endpoints"/>,
/// mostly JIT of the request delegates. Two composites read them in every host: the one in
/// DI, which <c>UseAuthorization</c>'s policy cache reads as the pipeline is built, and the
/// one the routing middleware makes over the same sources, which it reads on the first
/// request. So each host pays the build twice, about a second each, and a test run boots a
/// host per test.</para>
/// <para><b>The handling.</b> Each of the app's top-level sources is wrapped in a
/// <see cref="CachingEndpointDataSource"/> before either composite is made, so both
/// composites read the same build: routing matches the instances the DI composite holds,
/// and authorization decides for the endpoint routing matched, as in production. The sources, their order and the endpoints they make are unchanged, and
/// the host runs production's routing and authorization; <c>SharedEndpointBuildTests</c>
/// holds the endpoint set equal to a host without this, and fails if the wrapping stops
/// taking effect.</para>
/// </remarks>
internal sealed class SharedEndpointBuild
{
    private readonly List<CachingEndpointDataSource> _sources = new();
    private int _builds;

    /// <summary>The app's top-level sources as wrapped, in their order; empty until the
    /// pipeline is configured.</summary>
    public IReadOnlyList<CachingEndpointDataSource> Sources
    {
        get
        {
            lock (_sources) return [.. _sources];
        }
    }

    /// <summary>How many times a wrapped source built its endpoints: once per source in a
    /// host whose sources never change.</summary>
    public int Builds => Volatile.Read(ref _builds);

    internal void Built() => Interlocked.Increment(ref _builds);

    /// <summary>
    /// Wrap the sources of <paramref name="routes"/> in place, keeping their order. Called
    /// once, while the outer pipeline is configured and before any composite is made over
    /// them.
    /// </summary>
    internal void Wrap(IEndpointRouteBuilder routes)
    {
        lock (_sources)
        {
            if (_sources.Count > 0)
                throw new InvalidOperationException("The test host's endpoint sources were wrapped twice.");
            var original = routes.DataSources.ToList();
            if (original.Count == 0)
                throw new InvalidOperationException(
                    "The test host's app has no endpoint sources to share: nothing is mapped, or the "
                    + "pipeline is configured before Program.cs maps its endpoints.");
            if (original.Any(s => s is CachingEndpointDataSource))
                throw new InvalidOperationException("The test host's endpoint sources are already wrapped.");
            routes.DataSources.Clear();
            foreach (var source in original)
            {
                var wrapped = new CachingEndpointDataSource(source, this);
                routes.DataSources.Add(wrapped);
                _sources.Add(wrapped);
            }
        }
    }
}

/// <summary>
/// The startup filter that applies <see cref="SharedEndpointBuild"/>. <see cref="ApiFactory"/>
/// inserts it first, ahead of any filter a test adds.
/// </summary>
/// <remarks>
/// <para><b>Finding the app's route builder.</b> No public API hands a startup filter the
/// app's <see cref="IEndpointRouteBuilder"/>: it is the <see cref="WebApplication"/> itself,
/// which is not in DI. The framework passes it to routing through the outer pipeline's
/// property bag: <c>WebApplicationBuilder</c>, configuring the outer pipeline inside every
/// startup filter, adds the built <see cref="WebApplication"/> to the outer builder's
/// <see cref="IApplicationBuilder.Properties"/> and only then calls <c>UseRouting</c> (which
/// takes its route builder from that entry) and <c>UseEndpoints</c> (which copies its sources
/// into the DI composite's list). So the filter hands the rest of the chain a builder that,
/// on each <see cref="IApplicationBuilder.Use"/>, looks in the bag for a value of the public
/// type <see cref="WebApplication"/>, and wraps its sources the first time one is there.
/// <c>UseRouting</c>'s own <c>Use</c> comes after the entry and before <c>UseEndpoints</c>,
/// and the routing middleware reads the sources only when the pipeline is built, after every
/// filter: so the wrap lands before either composite exists.</para>
/// <para>The lookup is by the public type, never by the framework's internal key, and it
/// fails closed: the host does not start when no <see cref="WebApplication"/> is found, when
/// it has no sources, or when the DI composite holds any source that is not wrapped, which
/// is what a framework that copied the sources earlier would leave.</para>
/// </remarks>
internal sealed class SharedEndpointBuildStartupFilter(SharedEndpointBuild build) : IStartupFilter
{
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        var watching = new RouteBuilderWatch(app, build);
        next(watching);
        if (!watching.Wrapped)
            throw new InvalidOperationException(
                "The test host's outer pipeline never held its WebApplication when a middleware was "
                + "added, so its endpoint sources were not wrapped (SharedEndpointBuild). The "
                + "framework's pipeline set-up has changed.");
        if (app.ApplicationServices.GetRequiredService<EndpointDataSource>() is not CompositeEndpointDataSource composite)
            throw new InvalidOperationException("The test host's EndpointDataSource is not the framework's composite.");
        var shared = composite.DataSources.ToList();
        if (shared.Count == 0 || shared.Any(s => s is not CachingEndpointDataSource))
            throw new InvalidOperationException(
                "The test host's DI endpoint composite holds a source that is not wrapped: it was made "
                + "before the wrap, so the endpoints would still be built twice (SharedEndpointBuild).");
    };

    /// <summary>The outer pipeline's builder, unchanged except that it wraps the app's
    /// endpoint sources as soon as the <see cref="WebApplication"/> is in its property bag.</summary>
    private sealed class RouteBuilderWatch(IApplicationBuilder inner, SharedEndpointBuild build) : IApplicationBuilder
    {
        public bool Wrapped { get; private set; }

        public IServiceProvider ApplicationServices
        {
            get => inner.ApplicationServices;
            set => inner.ApplicationServices = value;
        }

        public IFeatureCollection ServerFeatures => inner.ServerFeatures;

        public IDictionary<string, object?> Properties => inner.Properties;

        public IApplicationBuilder Use(Func<RequestDelegate, RequestDelegate> middleware)
        {
            if (!Wrapped)
            {
                var apps = inner.Properties.Values.OfType<WebApplication>().Distinct().ToList();
                if (apps.Count > 1)
                    throw new InvalidOperationException("The test host's outer pipeline holds more than one WebApplication.");
                if (apps.Count == 1)
                {
                    build.Wrap(apps[0]);
                    Wrapped = true;
                }
            }
            inner.Use(middleware);
            return this;
        }

        public IApplicationBuilder New() => inner.New();

        public RequestDelegate Build() => inner.Build();
    }
}

/// <summary>
/// An endpoint source that builds its inner source's endpoints once and hands every reader
/// that one list, until the inner source says its endpoints changed.
/// </summary>
/// <remarks>
/// The build runs under a lock, so readers that arrive together wait for one build rather
/// than each starting their own. The inner source's change token is followed: when it fires,
/// the list is dropped first and only then is this source's own token fired, so a reader
/// called back re-reads a fresh build, never the old list. A change that fires while a build
/// is running discards that build's result.
/// </remarks>
internal sealed class CachingEndpointDataSource : EndpointDataSource
{
    private readonly EndpointDataSource _inner;
    private readonly SharedEndpointBuild _build;
    private readonly object _gate = new();
    private IReadOnlyList<Endpoint>? _endpoints;
    private long _generation;
    private CancellationTokenSource _changed = new();
    private IChangeToken _changeToken;

    public CachingEndpointDataSource(EndpointDataSource inner, SharedEndpointBuild build)
    {
        _inner = inner;
        _build = build;
        _changeToken = new CancellationChangeToken(_changed.Token);
        // Lives as long as the inner source: both belong to the one host.
        _ = ChangeToken.OnChange(inner.GetChangeToken, OnInnerChanged);
    }

    /// <summary>The source this one wraps.</summary>
    public EndpointDataSource Inner => _inner;

    public override IReadOnlyList<Endpoint> Endpoints
    {
        get
        {
            var built = Volatile.Read(ref _endpoints);
            if (built is not null) return built;
            lock (_gate)
            {
                if (_endpoints is not null) return _endpoints;
                var generation = _generation;
                var endpoints = _inner.Endpoints;
                _build.Built();
                // A change that fired during the build (on this thread: the lock is
                // re-entrant) leaves this result unused, and the next read builds again.
                if (generation == _generation) Volatile.Write(ref _endpoints, endpoints);
                return endpoints;
            }
        }
    }

    public override IChangeToken GetChangeToken()
    {
        lock (_gate) return _changeToken;
    }

    public override IReadOnlyList<Endpoint> GetGroupedEndpoints(RouteGroupContext context) =>
        _inner.GetGroupedEndpoints(context);

    private void OnInnerChanged()
    {
        CancellationTokenSource fired;
        lock (_gate)
        {
            _generation++;
            Volatile.Write(ref _endpoints, null);
            fired = _changed;
            _changed = new CancellationTokenSource();
            _changeToken = new CancellationChangeToken(_changed.Token);
        }
        // Not disposed: a reader may still be registering on the token it was handed.
        fired.Cancel();
    }
}
