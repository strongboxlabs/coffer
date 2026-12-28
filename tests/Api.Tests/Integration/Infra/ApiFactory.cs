using System.Diagnostics;
using System.Globalization;

using Coffer.Api.Auth;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// <see cref="WebApplicationFactory{TEntryPoint}"/> bound to the API's
/// <c>Program</c> so test code drives a real HTTP pipeline. The factory
/// pre-sets the env vars <c>Program.cs</c> reads eagerly during host
/// build (so the registration-time dev-auth gate sees the test's
/// chosen mode), overlays runtime-bound config to point at the test's
/// own <see cref="TestDatabase"/>, and exposes
/// <see cref="WithService{TService}(Func{IServiceProvider, TService})"/>
/// for per-test DI substitution.
/// </summary>
public sealed class ApiFactory : WebApplicationFactory<Program>
{
    private readonly string _appConnectionString;
    private readonly string _serviceConnectionString;
    private readonly List<Action<IServiceCollection>> _serviceOverrides = new();
    private readonly Dictionary<string, string?> _configOverrides = new();
    private bool _devAuthEnabled = true;
    private bool _mcpEnabled;
    private string _environment = "Development";

    /// <summary>The database this host runs on.</summary>
    public TestDatabase Database { get; }

    /// <summary>A host on <paramref name="database"/>, the test's own.</summary>
    public ApiFactory(TestDatabase database)
    {
        ArgumentNullException.ThrowIfNull(database);
        Database = database;
        _appConnectionString = database.AppConnectionString;
        _serviceConnectionString = database.ServiceConnectionString;
        ApplyEnvOverrides();
        Undisposed.TryAdd(this, CreatedBy());
    }

    /// <summary>
    /// Every factory built and not yet disposed, with the test that built it. A host that
    /// is never disposed stays registered process-wide (its tracing listener, its
    /// container's timers) and is kept for the rest of the run, so
    /// <see cref="PostgresFixture"/> fails the run on any left here at its end.
    /// </summary>
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<ApiFactory, string> Undisposed =
        new(ReferenceEqualityComparer.Instance);

    /// <summary>The tests whose factories were never disposed, one entry per factory.</summary>
    internal static IReadOnlyList<string> NotDisposed => [.. Undisposed.Values.Order(StringComparer.Ordinal)];

    /// <summary>The framework rate limiters of the hosts this factory started, disposed
    /// with them (see <see cref="PipelineRateLimiters"/> and <see cref="ReleaseProcessWideHolders"/>).</summary>
    private readonly List<System.Threading.RateLimiting.PartitionedRateLimiter<Microsoft.AspNetCore.Http.HttpContext>> _rateLimiters = new();

    /// <summary>The HTTP client factories of the hosts this factory started, whose timers
    /// stop with them (see <see cref="HttpClientFactoryTimers"/>).</summary>
    private readonly List<IHttpClientFactory> _httpClientFactories = new();

    protected override IHost CreateHost(IHostBuilder builder)
    {
        // From the host's build to its start returning: what a host costs before a test's
        // first request (HostTimings). Measured only; nothing here depends on it.
        var started = Stopwatch.GetTimestamp();
        var host = base.CreateHost(builder);
        try
        {
            var limiters = PipelineRateLimiters.Find(host.Services.GetRequiredService<IServer>());
            var httpClients = host.Services.GetRequiredService<IHttpClientFactory>();
            lock (_rateLimiters)
            {
                _rateLimiters.AddRange(limiters);
                _httpClientFactories.Add(httpClients);
            }
        }
        catch (Exception findFailed)
        {
            // The factory records a host only once this returns, so a host that cannot be
            // returned is stopped and disposed here, or its process-wide registrations stay.
            try { host.StopAsync().GetAwaiter().GetResult(); }
            catch (Exception stopFailed) { throw new AggregateException(findFailed, stopFailed); }
            finally { host.Dispose(); }
            throw;
        }
        HostTimings.Booted(Stopwatch.GetElapsedTime(started));
        return host;
    }

    /// <summary>1 once a dispose of this factory has begun: the framework's sync and async
    /// disposes call each other, and only the outermost is timed (HostTimings).</summary>
    private int _disposeTimed;

    public override async ValueTask DisposeAsync()
    {
        var started = Stopwatch.GetTimestamp();
        var outermost = Interlocked.Exchange(ref _disposeTimed, 1) == 0;
        Undisposed.TryRemove(this, out _);
        await base.DisposeAsync().ConfigureAwait(false);
        ReleaseProcessWideHolders();
        if (outermost) HostTimings.Disposed(Stopwatch.GetElapsedTime(started));
    }

    protected override void Dispose(bool disposing)
    {
        var started = Stopwatch.GetTimestamp();
        var outermost = disposing && Interlocked.Exchange(ref _disposeTimed, 1) == 0;
        if (disposing) Undisposed.TryRemove(this, out _);
        base.Dispose(disposing);
        if (disposing) ReleaseProcessWideHolders();
        if (outermost) HostTimings.Disposed(Stopwatch.GetElapsedTime(started));
    }

    /// <summary>
    /// Once the hosts are stopped, lets go of what the framework and libraries keep
    /// process-wide for a host and never release: one host per process makes that harmless
    /// in production, a host per test would keep every one. The rate limiters of the hosts
    /// this factory started are disposed, so their timers stop; their HTTP client factories'
    /// handler-expiry timers are stopped; and the MCP tools' descriptors cached under the
    /// SDK's process-wide options are dropped.
    /// </summary>
    private void ReleaseProcessWideHolders()
    {
        McpToolDescriptorCache.Release();
        System.Threading.RateLimiting.PartitionedRateLimiter<Microsoft.AspNetCore.Http.HttpContext>[] limiters;
        IHttpClientFactory[] httpClients;
        lock (_rateLimiters)
        {
            limiters = [.. _rateLimiters];
            _rateLimiters.Clear();
            httpClients = [.. _httpClientFactories];
            _httpClientFactories.Clear();
        }
        foreach (var limiter in limiters) limiter.Dispose();
        foreach (var factory in httpClients) HttpClientFactoryTimers.Stop(factory);
    }

    /// <summary>The test method that is building this factory: the first frame outside it
    /// in this assembly, with an async method's state machine named for its method.</summary>
    private static string CreatedBy()
    {
        foreach (var frame in new System.Diagnostics.StackTrace(2, false).GetFrames())
        {
            var type = frame.GetMethod()?.DeclaringType;
            if (type is null || type == typeof(ApiFactory) || type.Assembly != typeof(ApiFactory).Assembly) continue;
            var method = frame.GetMethod()!.Name;
            if (type.Name.StartsWith('<') && type.DeclaringType is { } owner)
            {
                method = type.Name[1..type.Name.IndexOf('>', StringComparison.Ordinal)];
                type = owner;
            }
            return $"{type.FullName}.{method}";
        }
        return "(unknown)";
    }

    /// <summary>
    /// Replace the registration of <typeparamref name="TService"/> with the
    /// supplied factory so the test can substitute a mock or stub. Returns
    /// the same factory for fluent chaining.
    /// </summary>
    public ApiFactory WithService<TService>(Func<IServiceProvider, TService> factory)
        where TService : class
    {
        _serviceOverrides.Add(services =>
        {
            services.RemoveAll(typeof(TService));
            services.AddScoped<TService>(factory);
        });
        return this;
    }

    /// <summary>
    /// Add services WITHOUT replacing any — for a registration that must sit beside the
    /// framework's own, such as an <c>IStartupFilter</c> that shapes requests before the
    /// app's pipeline sees them.
    /// </summary>
    public ApiFactory WithServices(Action<IServiceCollection> configure)
    {
        _serviceOverrides.Add(configure);
        return this;
    }

    /// <summary>
    /// Disable the dev-auth scheme for this factory. Tests that need to
    /// assert per-user authentication via the real cookie path (or that
    /// "no auth" returns 401) call this so dev-auth can't fall through
    /// and mask the real behaviour as the system user. Must be called
    /// before <see cref="WebApplicationFactory{TEntryPoint}.CreateClient()"/>
    /// — env vars are read by <c>Program.cs</c> at host build time.
    /// </summary>
    public ApiFactory WithoutDevAuth()
    {
        _devAuthEnabled = false;
        ApplyEnvOverrides();
        return this;
    }

    /// <summary>
    /// Enable the MCP server (ADR-0063) for this factory. MCP is off by default,
    /// so the <c>/mcp</c> endpoint + token-management endpoints + bearer scheme
    /// are only registered when this is set. Drives <c>COFFER_API__Mcp__Enabled</c>
    /// via env var because <c>Program.cs</c> reads the gate eagerly at host build
    /// (same mechanism as <see cref="WithoutDevAuth"/>). Must be called before
    /// <see cref="WebApplicationFactory{TEntryPoint}.CreateClient()"/>.
    /// </summary>
    public ApiFactory WithMcpEnabled()
    {
        _mcpEnabled = true;
        ApplyEnvOverrides();
        return this;
    }

    /// <summary>
    /// Host this factory in another environment, e.g. Production, for a test of what
    /// is mapped there. Dev auth is never registered outside Development, so such a
    /// factory drives the real cookie path only. Must be called before
    /// <see cref="WebApplicationFactory{TEntryPoint}.CreateClient()"/>.
    /// </summary>
    public ApiFactory WithEnvironment(string environment)
    {
        _environment = environment;
        ApplyEnvOverrides();
        return this;
    }

    /// <summary>
    /// Override a runtime-bound config key for this factory (applied after
    /// the in-memory defaults, so it wins). Must be called before
    /// <see cref="WebApplicationFactory{TEntryPoint}.CreateClient()"/>.
    /// Used e.g. to set a low recovery-login rate limit so the limiter is
    /// exercisable.
    /// </summary>
    public ApiFactory WithConfig(string key, string? value)
    {
        _configOverrides[key] = value;
        return this;
    }

    /// <summary>
    /// Set the env vars that <c>Program.cs</c> reads eagerly during
    /// <see cref="WebApplicationFactory{TEntryPoint}"/>'s host build:
    /// <c>ASPNETCORE_ENVIRONMENT</c> for the registration-time
    /// <c>builder.Environment.IsDevelopment()</c> check, and
    /// <c>COFFER_API__DevAuth</c> for the matching <c>Api:DevAuth</c>
    /// option. The factory's <see cref="ConfigureWebHost"/> overlays
    /// (in-memory config) apply at <c>builder.Build()</c> which is
    /// AFTER the eager read; env vars are the only way to influence the
    /// pre-build code path.
    /// </summary>
    /// <remarks>
    /// Process-global mutation: safe inside the sequential
    /// <c>ApiCollection</c> (xUnit runs collection members one at a
    /// time). Each <see cref="ApiFactory"/> constructor + every
    /// <see cref="WithoutDevAuth"/> call rewrites these vars to known
    /// values, so a prior test's settings can't leak into the next
    /// test's host build.
    /// </remarks>
    private void ApplyEnvOverrides()
    {
        Environment.SetEnvironmentVariable("ASPNETCORE_ENVIRONMENT", _environment);
        Environment.SetEnvironmentVariable("COFFER_API__DevAuth",
            _devAuthEnabled ? "true" : "false");
        Environment.SetEnvironmentVariable("COFFER_API__Mcp__Enabled",
            _mcpEnabled ? "true" : "false");
        // ADR-0026 + ADR-0092 D1 — Program.cs resolves the master KEK eagerly at
        // startup and fails fast if it finds none. Point Api:MasterKey:Path at a
        // fixture key file so every host build starts. The key file is the only
        // source (ADR-0094), so there is nothing else to take precedence over it.
        Environment.SetEnvironmentVariable(
            "COFFER_API__MasterKey__Path", EnsureFixtureKeyFile());
    }

    /// <summary>Deterministic fixture KEK — 32 zero bytes. The test container
    /// holds nothing worth protecting, and a fixed key keeps wrapped values
    /// comparable across host builds.</summary>
    private const string FixtureKekBase64 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

    /// <summary>
    /// Write the fixture key to a temp file and return its path. Stable within a
    /// process — host builds happen repeatedly across a collection and every one
    /// must resolve the same key — but scoped PER PROCESS by pid.
    /// </summary>
    /// <remarks>
    /// The pid matters: the suite is spread across N parallel
    /// <c>dotnet test</c> processes (shards, or queue workers) precisely because this class mutates
    /// process-global env vars. A single shared filename would have those processes
    /// writing one file concurrently, so a reader could catch a half-written key —
    /// a rare, ugly flake. Per-pid files cost nothing and cannot race.
    /// </remarks>
    private static string EnsureFixtureKeyFile()
    {
        var path = Path.Combine(
            Path.GetTempPath(),
            $"coffer-tests-master.{Environment.ProcessId}.key");
        File.WriteAllText(path, FixtureKekBase64);
        return path;
    }

    /// <summary>
    /// When dev-auth is enabled for this factory, opt every request in via the
    /// <c>X-Dev-Auth</c> header the handler requires (DevAuth authenticates only a
    /// request that opts in). Factories created with
    /// <see cref="WithoutDevAuth"/> skip this and drive the real cookie path.
    /// </summary>
    protected override void ConfigureClient(System.Net.Http.HttpClient client)
    {
        base.ConfigureClient(client);
        if (_devAuthEnabled)
        {
            client.DefaultRequestHeaders.Add(DevAuthHandler.OptInHeader, "1");
        }
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        _webHostConfigured = true;

        // Belt-and-suspenders: the env var above pinned env to Development
        // for Program.cs's eager read. UseEnvironment additionally signals
        // it via IWebHostBuilder for any host-time consumer.
        builder.UseEnvironment(_environment);

        builder.ConfigureAppConfiguration((_, config) =>
        {
            config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                // Runtime-bound config (consumed via IOptions inside the
                // app); these don't need to ride env vars because nothing
                // reads them eagerly during Program.cs's startup.
                //
                // Both connection strings point at the test's own database
                // with different role credentials. coffer_app for the
                // runtime AppDbContext (RLS applies; the interceptor SETs
                // app.user_id per request from the authenticated cookie),
                // coffer_service for the migrations + pre-auth + escalation
                // paths.
                ["Api:ConnectionString"]        = _appConnectionString,
                ["Api:ServiceConnectionString"] = _serviceConnectionString,
                // The test's database is a clone of the migrated template
                // (DbUp's journal would make an app-boot run a no-op), so skip
                // migrations on boot. Crucially this ALSO disables the Program.cs
                // bootstrap-restore block (gated on !Migrations:Skip, ADR-0061):
                // test processes (shards or queue workers) share this bin's data/restore-staging dir, so a
                // restore-endpoint test's staged .cofferbak must never trip a
                // clean-restore during another test's host startup — which
                // raced to a FileNotFound host crash (and, post-#326, would run
                // the schema wipe against that test's database).
                ["Migrations:Skip"]             = "true",
                ["Api:Fido2:RpId"]              = "localhost",
                ["Api:Fido2:Origins:0"]         = "http://localhost",
                // Recovery-login rate limit: lifted high in tests so the
                // shared loopback partition can't trip the fixed window
                // across cases (the limiter is exercised by a dedicated
                // test that sets its own low value).
                ["Api:Auth:RecoveryRateLimitPerMinute"] = "100000",
                ["Api:Auth:RecoveryAttemptsPerAccountPerHour"] = "100000",
                // DCR rate limit likewise lifted so the shared loopback partition
                // can't trip across cases; a dedicated test sets its own low value.
                ["Api:Mcp:DcrRateLimitPerMinute"] = "100000",
                // Every test server boots as a server, and the test processes share this machine's
                // temp: a boot sweep would delete another process's upload mid-request.
                ["Api:Backup:SweepTempAtBoot"] = "false",
                // Boot moves OAuth key files into the database and deletes them (FU-069);
                // the content root is src/Api, where a developer's native run keeps its own.
                ["Api:Mcp:LegacyKeyDirectory"] = Path.Combine(
                    Path.GetTempPath(), $"coffer-tests-openiddict.{Environment.ProcessId}"),
                // Api:DevAuth deliberately omitted — it's set via env var
                // so the registration-time gate in Program.cs sees it.
            });

            // Per-test overrides win over the defaults above.
            if (_configOverrides.Count > 0)
                config.AddInMemoryCollection(_configOverrides);
        });

        builder.ConfigureServices(services =>
        {
            foreach (var apply in _serviceOverrides)
                apply(services);

            // After the overrides, so a test that replaces the job handlers keeps this one.
            services.AddScoped<Coffer.Api.Scheduling.IScheduledJobHandler>(_ => new BootPassSignal(_bootPass));

            // First of all startup filters, ahead of any a test adds: the endpoint sources are
            // wrapped before any composite is made over them, and the first request is timed
            // from the outermost middleware.
            var endpointBuild = new SharedEndpointBuild();
            services.AddSingleton(endpointBuild);
            if (_sharedEndpointBuild)
                services.Insert(0, ServiceDescriptor.Singleton<IStartupFilter>(new SharedEndpointBuildStartupFilter(endpointBuild)));
            services.Insert(0, ServiceDescriptor.Singleton<IStartupFilter>(new FirstRequestTimer()));

            // The version a transaction write must carry (ADR-0125), filled in where a test names none.
            if (_fillVersions)
            {
                services.AddSingleton<IStartupFilter>(new TransactionVersionFillStartupFilter(_serviceConnectionString));
                // The same for an account, category, security, reminder, tag or budget cell (ADR-0126).
                services.AddSingleton<IStartupFilter>(new EntityVersionFillStartupFilter(_serviceConnectionString));
            }
        });
    }

    private bool _fillVersions = true;

    /// <summary>
    /// Host this factory without <see cref="TransactionVersionFillStartupFilter"/>, which gives a
    /// transaction write that names no version the row's current one. For the tests of the
    /// requirement itself (ADR-0125), which must reach the route without it. Call before the host
    /// is built.
    /// </summary>
    public ApiFactory WithoutVersionFill()
    {
        if (_webHostConfigured)
            throw new InvalidOperationException("WithoutVersionFill must be called before the host is built.");
        _fillVersions = false;
        return this;
    }

    /// <summary>Off only for <c>SharedEndpointBuildTests</c>' production comparison.</summary>
    private bool _sharedEndpointBuild = true;

    /// <summary>Set once the host is being built, after which a setting read by
    /// <see cref="ConfigureWebHost"/> no longer takes effect.</summary>
    private bool _webHostConfigured;

    /// <summary>
    /// Host this factory without <see cref="SharedEndpointBuild"/>: its endpoints are built
    /// as production builds them, once per reader. For the guard test's comparison only; every
    /// other host shares one build. Throws once the host is built, when it would do nothing.
    /// </summary>
    internal ApiFactory WithoutSharedEndpointBuild()
    {
        if (_webHostConfigured)
            throw new InvalidOperationException(
                $"{nameof(WithoutSharedEndpointBuild)} was called after the host was built, so it would have no effect.");
        _sharedEndpointBuild = false;
        return this;
    }

    /// <summary>Set when this factory's host has finished its scheduler's first tick.</summary>
    private readonly TaskCompletionSource _bootPass = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>How long <see cref="WaitForBootPassAsync"/> waits by default.</summary>
    internal static readonly TimeSpan BootPassTimeout = TimeSpan.FromSeconds(60);

    /// <summary>
    /// Start the host if it has not started, then wait until its scheduler has finished the
    /// tick it runs at start (see <see cref="BootPassSignal"/>), so nothing that tick writes
    /// is still to come.
    /// </summary>
    /// <remarks>
    /// The next tick is <see cref="Coffer.Api.Scheduling.SchedulerService.TickInterval"/>
    /// away, so a test that waits first sets up and asserts on settled state for the rest of
    /// its run. Fails the test, naming the cause, when the tick does not end within
    /// <paramref name="timeout"/> (<see cref="BootPassTimeout"/> by default): a host whose
    /// scheduler is not running never reports one.
    /// </remarks>
    public async Task WaitForBootPassAsync(TimeSpan? timeout = null)
    {
        _ = Services;
        var limit = timeout ?? BootPassTimeout;
        try
        {
            await _bootPass.Task.WaitAsync(limit).ConfigureAwait(false);
        }
        catch (TimeoutException)
        {
            throw new Xunit.Sdk.XunitException(
                $"The test host's scheduler did not finish its first tick within {limit.TotalSeconds:0} s: "
                + "it is not running, the tick is stuck, or the tick failed before it resolved its job handlers "
                + "(SchedulerService.TickAsync; the host's log has the error).");
        }
    }
}

/// <summary>
/// Times each host's first request, from its entry into the outermost middleware to its
/// response, into <see cref="HostTimings"/>. That request pays what a host defers past its
/// start: the routing middleware's endpoint read and route table, and the JIT of what the
/// request runs.
/// </summary>
/// <remarks>Measured in the server's pipeline, not in a client handler: a test's client can
/// come from <c>Server.CreateClient()</c>, which no factory hook sees, and the time between
/// creating a client and sending on it is the test's, not the host's.</remarks>
internal sealed class FirstRequestTimer : IStartupFilter
{
    private int _seen;

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use(async (HttpContext context, RequestDelegate inner) =>
        {
            if (Interlocked.Exchange(ref _seen, 1) != 0)
            {
                await inner(context).ConfigureAwait(false);
                return;
            }
            var started = Stopwatch.GetTimestamp();
            try
            {
                await inner(context).ConfigureAwait(false);
            }
            finally
            {
                HostTimings.FirstRequest(Stopwatch.GetElapsedTime(started));
            }
        });
        next(app);
    };
}

/// <summary>
/// What this process's test hosts cost: how many <see cref="ApiFactory"/> hosts were booted and
/// the seconds from each one's build to its start returning, how many hosts served a first
/// request and the seconds those first requests took (<see cref="FirstRequestTimer"/>), and how
/// many factories were disposed and the seconds that took. Summed across the process and
/// written as one line at the end of the run (<see cref="PostgresFixture.DisposeAsync"/>), which
/// scripts/ci-dotnet-shards.sh prints for each shard or queue worker.
/// </summary>
/// <remarks>A measurement only: no test reads it, and recording never throws.</remarks>
internal static class HostTimings
{
    /// <summary>The line's first words, which scripts/ci-dotnet-shards.sh looks for.</summary>
    public const string Marker = "HOST TIMINGS:";

    private static long _boots;
    private static long _bootTicks;
    private static long _firstRequests;
    private static long _firstRequestTicks;
    private static long _disposes;
    private static long _disposeTicks;

    public static void Booted(TimeSpan elapsed)
    {
        Interlocked.Increment(ref _boots);
        Interlocked.Add(ref _bootTicks, elapsed.Ticks);
    }

    public static void FirstRequest(TimeSpan elapsed)
    {
        Interlocked.Increment(ref _firstRequests);
        Interlocked.Add(ref _firstRequestTicks, elapsed.Ticks);
    }

    public static void Disposed(TimeSpan elapsed)
    {
        Interlocked.Increment(ref _disposes);
        Interlocked.Add(ref _disposeTicks, elapsed.Ticks);
    }

    /// <summary>The process's line: counts, total seconds and the mean in milliseconds.</summary>
    public static string Summary()
    {
        var boots = Interlocked.Read(ref _boots);
        var boot = TimeSpan.FromTicks(Interlocked.Read(ref _bootTicks));
        var firsts = Interlocked.Read(ref _firstRequests);
        var first = TimeSpan.FromTicks(Interlocked.Read(ref _firstRequestTicks));
        var disposes = Interlocked.Read(ref _disposes);
        var dispose = TimeSpan.FromTicks(Interlocked.Read(ref _disposeTicks));
        var bootMean = boots == 0 ? 0 : boot.TotalMilliseconds / boots;
        var firstMean = firsts == 0 ? 0 : first.TotalMilliseconds / firsts;
        var disposeMean = disposes == 0 ? 0 : dispose.TotalMilliseconds / disposes;
        return string.Create(CultureInfo.InvariantCulture,
            $"{Marker} boots={boots} boot_s={boot.TotalSeconds:F1} boot_mean_ms={bootMean:F0} first_requests={firsts} first_request_s={first.TotalSeconds:F1} first_request_mean_ms={firstMean:F0} disposes={disposes} dispose_s={dispose.TotalSeconds:F1} dispose_mean_ms={disposeMean:F0}");
    }
}
