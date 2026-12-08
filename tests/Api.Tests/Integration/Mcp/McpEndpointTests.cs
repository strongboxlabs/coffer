using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Mcp;

/// <summary>
/// The MCP endpoint's security boundary (ADR-0063 §D7): <c>/mcp</c> is gated by
/// the authorization policy, so an unauthenticated JSON-RPC call is rejected
/// before any tool runs. Tool correctness is proven by the reporting/investment
/// repository tests; the end-to-end protocol round-trip is validated against a
/// real MCP client on dev. This test locks the gate so a future refactor can't
/// silently expose the financial tools anonymously.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class McpEndpointTests : DatabaseTest
{
    public McpEndpointTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly object InitializeRequest = new
    {
        jsonrpc = "2.0",
        id = 1,
        method = "initialize",
        @params = new
        {
            protocolVersion = "2024-11-05",
            capabilities = new { },
            clientInfo = new { name = "coffer-tests", version = "1.0" },
        },
    };

    private static HttpRequestMessage NewInitialize()
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/mcp")
        {
            Content = JsonContent.Create(InitializeRequest),
        };
        // Streamable-HTTP requires the client to accept both JSON and SSE.
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        return request;
    }

    [Fact]
    public async Task Unauthenticated_call_is_rejected()
    {
        await using var factory = new ApiFactory(Db).WithMcpEnabled().WithoutDevAuth();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            HandleCookies = false,
        });

        var response = await client.SendAsync(NewInitialize());

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Authenticated_call_passes_the_gate()
    {
        // Dev-auth factory adds X-Dev-Auth, so the request is authenticated.
        // We only assert it clears the authorization gate (not 401/403) — the
        // protocol body itself is the real client's job to validate on dev.
        await using var factory = new ApiFactory(Db).WithMcpEnabled();
        using var client = factory.CreateClient();

        var response = await client.SendAsync(NewInitialize());

        Assert.NotEqual(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.NotEqual(HttpStatusCode.Forbidden, response.StatusCode);
    }

    /// <summary>
    /// The transport must stay STATEFUL, i.e. `initialize` must hand back an
    /// `Mcp-Session-Id`. Program.cs explains why: stateless mode closes the
    /// server-to-client SSE stream, which makes mcp-remote — the bridge claude.ai
    /// and Claude Desktop use — reconnect-loop and drop the connector.
    ///
    /// Since SDK 2.1.0, `HttpServerTransportOptions.Stateless` defaults to TRUE
    /// (1.4.1 defaulted to false). A flip of that default compiles clean with zero
    /// warnings and leaves every other MCP test passing; its only symptom is a
    /// connector that stops working. An explicit setting can be dropped by a future refactor just as
    /// easily as a default can change under us, so the behaviour is asserted here
    /// rather than the option value: a session id is what the client needs, and
    /// it's what breaks.
    /// </summary>
    [Fact]
    public async Task Initialize_returns_a_session_id_because_the_transport_is_stateful()
    {
        await using var factory = new ApiFactory(Db).WithMcpEnabled();
        using var client = factory.CreateClient();

        var response = await client.SendAsync(NewInitialize());

        Assert.True(
            response.Headers.TryGetValues("Mcp-Session-Id", out var ids),
            "No Mcp-Session-Id on the initialize response — the MCP transport is "
                + "running STATELESS. Check HttpServerTransportOptions.Stateless in "
                + "Program.cs; the SDK's default is true and must be overridden.");
        Assert.False(string.IsNullOrWhiteSpace(ids!.FirstOrDefault()));
    }

    /// <summary>
    /// The budget tool is REGISTERED, proven over the wire rather than by calling
    /// the static method.
    /// </summary>
    /// <remarks>
    /// Read tools register by assembly scan for <c>[McpServerToolType]</c>. That is
    /// convenient and silent: a class that loses the attribute, or a tool whose
    /// signature the SDK declines to bind, disappears from the surface while every
    /// direct-call unit test stays green — the feature is inert and nothing says so.
    /// So this asks the SERVER what it exposes.
    /// </remarks>
    [Fact]
    public async Task Budget_progress_is_actually_exposed_as_a_tool()
    {
        var body = await ListToolsAsync();

        // Anchor on a tool that has always been there, so a body that failed to
        // parse or came back empty cannot read as "budget_progress is missing".
        Assert.Contains("transaction_summary", body, StringComparison.Ordinal);
        Assert.Contains("budget_progress", body, StringComparison.Ordinal);
    }

    /// <summary>
    /// The saved-report tools are REGISTERED, over the wire, for the reason
    /// <see cref="Budget_progress_is_actually_exposed_as_a_tool"/> gives: their class is
    /// found by the assembly scan, and a parameter the SDK declined to bind (a repository
    /// it cannot resolve, a type it cannot describe) would drop a tool silently.
    /// </summary>
    [Fact]
    public async Task The_saved_report_tools_are_actually_exposed_as_tools()
    {
        var body = await ListToolsAsync();

        Assert.Contains("\"transaction_summary\"", body, StringComparison.Ordinal);
        Assert.Contains("\"list_saved_reports\"", body, StringComparison.Ordinal);
        Assert.Contains("\"run_saved_report\"", body, StringComparison.Ordinal);
        // And the summary's new settings reach its schema, so a model is offered them.
        Assert.Contains("\"windowComplete\"", body, StringComparison.Ordinal);
        Assert.Contains("\"categoryIds\"", body, StringComparison.Ordinal);
    }

    /// <summary>What the server says it exposes: <c>tools/list</c> on a fresh session.</summary>
    private async Task<string> ListToolsAsync()
    {
        await using var factory = new ApiFactory(Db).WithMcpEnabled();
        using var client = factory.CreateClient();

        // Stateful transport: tools/list has to carry the session initialize hands back.
        var init = await client.SendAsync(NewInitialize());
        Assert.True(init.Headers.TryGetValues("Mcp-Session-Id", out var ids));
        var sessionId = ids!.First();

        var request = new HttpRequestMessage(HttpMethod.Post, "/mcp")
        {
            Content = JsonContent.Create(new
            {
                jsonrpc = "2.0",
                id = 2,
                method = "tools/list",
            }),
        };
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        request.Headers.Add("Mcp-Session-Id", sessionId);

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadAsStringAsync();
    }
}
