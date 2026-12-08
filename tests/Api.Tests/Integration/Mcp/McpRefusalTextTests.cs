using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Mcp;

/// <summary>
/// A refusal the caller can correct reaches an MCP client in words, over the wire: an error
/// result whose text is the refusal's message (ADR-0063), so a model can tell what to fix.
/// </summary>
/// <remarks>
/// Left to the SDK, any exception but its own type is answered "An error occurred invoking
/// '&lt;tool&gt;'." whatever it says, and the direct-call tests, which read the exception, pass
/// either way. So this calls the tools through <c>/mcp</c>, as a connected app does: a value a
/// parameter does not take (<see cref="McpArgs"/>), a setting that does not apply, a refusal
/// of the reporting code itself (<c>ReportRequestException</c>), a saved report that is not
/// there, and each refusal of the write path.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class McpRefusalTextTests : DatabaseTest
{
    public McpRefusalTextTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static int _rpcId;

    private static HttpRequestMessage ToolCall(string tool, object arguments) =>
        new(HttpMethod.Post, "/mcp")
        {
            Content = JsonContent.Create(new
            {
                jsonrpc = "2.0",
                id = Interlocked.Increment(ref _rpcId),
                method = "tools/call",
                @params = new { name = tool, arguments },
            }),
        };

    /// <summary>The JSON-RPC result of an MCP answer, as streamable HTTP sends it (one SSE
    /// event carrying the response, or the response itself).</summary>
    private static JsonElement McpResult(string body)
    {
        var json = body.Split('\n').FirstOrDefault(l => l.StartsWith("data:", StringComparison.Ordinal)) is { } data
            ? data["data:".Length..]
            : body;
        return JsonDocument.Parse(json).RootElement.GetProperty("result");
    }

    /// <summary>A client holding a read bearer for <paramref name="ledger"/>'s owner, with an
    /// initialized MCP session.</summary>
    private Task<HttpClient> McpClientAsync(ApiFactory factory, SyntheticLedger ledger) =>
        McpClientAsync(factory, ledger.UserId, McpScopes.Read);

    /// <summary>A client holding a bearer of <paramref name="scopes"/> for
    /// <paramref name="userId"/>, with an initialized MCP session.</summary>
    private async Task<HttpClient> McpClientAsync(ApiFactory factory, Guid userId, string scopes)
    {
        var (token, hash) = McpTokenService.Generate();
        await new McpTokensRepository(Db.NewServiceFactory(), TimeProvider.System)
            .IssueAsync(userId, "refusal-text", hash, scopes, expiresAt: null);

        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));

        using var init = await client.PostAsJsonAsync("/mcp", new
        {
            jsonrpc = "2.0",
            id = Interlocked.Increment(ref _rpcId),
            method = "initialize",
            @params = new
            {
                protocolVersion = "2024-11-05",
                capabilities = new { },
                clientInfo = new { name = "coffer-tests", version = "1.0" },
            },
        });
        init.EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Add("Mcp-Session-Id", init.Headers.GetValues("Mcp-Session-Id").Single());
        using var initialized = await client.PostAsJsonAsync(
            "/mcp", new { jsonrpc = "2.0", method = "notifications/initialized" });
        initialized.EnsureSuccessStatusCode();
        return client;
    }

    /// <summary>The text of the error result a call answers; fails if it answered no error.</summary>
    private static async Task<string> RefusalAsync(HttpClient client, string tool, object arguments)
    {
        using var response = await client.SendAsync(ToolCall(tool, arguments));
        var result = McpResult(await response.Content.ReadAsStringAsync());
        Assert.True(result.TryGetProperty("isError", out var isError) && isError.GetBoolean(),
            $"{tool} did not answer an error: {result}");
        return result.GetProperty("content")[0].GetProperty("text").GetString()!;
    }

    [Fact]
    public async Task A_refusal_the_caller_can_correct_reaches_the_client_as_its_message()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithMcpEnabled().WithoutDevAuth();
        using var client = await McpClientAsync(factory, ledger);

        // A call that is answered, so a session that cannot call tools cannot pass below.
        using (var answered = await client.SendAsync(ToolCall("transaction_summary", new { ledgerId = ledger.LedgerId })))
        {
            var result = McpResult(await answered.Content.ReadAsStringAsync());
            Assert.False(result.TryGetProperty("isError", out var isError) && isError.GetBoolean(),
                "a valid call was refused: " + result);
        }

        Assert.Equal(
            "Unknown groupBy 'week'. Valid values: category, account, payee, tag, categoryKind.",
            await RefusalAsync(client, "transaction_summary", new { ledgerId = ledger.LedgerId, groupBy = "week" }));
        Assert.Equal(
            "windowCount, windowUnit and windowAlign apply only to dateMode 'sliding'.",
            await RefusalAsync(client, "transaction_summary", new { ledgerId = ledger.LedgerId, windowCount = 3 }));
        Assert.Equal(
            "Complete periods need a sliding date range aligned to its periods.",
            await RefusalAsync(client, "transaction_summary", new { ledgerId = ledger.LedgerId, windowComplete = true }));
        Assert.Equal(
            "No saved report with that id in this ledger that you can see. Use list_saved_reports to find one.",
            await RefusalAsync(client, "run_saved_report", new { ledgerId = ledger.LedgerId, reportId = Guid.NewGuid() }));
    }

    // ---- the write path's refusals ----
    //
    // Each is refused where it always was: the deployment's switch and the token's scope by
    // McpWriteGuard at the top of the tool, the caller's role and a missing ledgerId by
    // McpLedgerWriteAuthFilter before the tool runs. What is new is the words the client
    // reads, and that each is recorded as a refusal rather than a fault. Each test sends a
    // category merge that is refused, then shows that nothing was
    // merged, that the attempt's audit row is finalized as an error carrying the words,
    // and that the refusal is logged as a refusal, at Warning, not as a fault.

    private sealed record WriteWorld(SyntheticLedger Ledger, Guid SourceId, Guid TargetId)
    {
        public object Merge => new { ledgerId = Ledger.LedgerId, sourceId = SourceId, targetId = TargetId };
    }

    private async Task<WriteWorld> WriteWorldAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddCategoryAsync("Category S");
        var target = await ledger.AddCategoryAsync("Category T");
        return new WriteWorld(ledger, source.Id, target.Id);
    }

    private static ApiFactory WriteFactory(TestDatabase database, CapturedLogs logs) =>
        new ApiFactory(database).WithMcpEnabled().WithoutDevAuth()
            .WithServices(s => s.AddSingleton<ILoggerProvider>(logs));

    private static void SetWrites(ApiFactory factory, bool enabled) =>
        factory.Services.GetRequiredService<McpRuntimeState>().WritesEnabled = enabled;

    /// <summary>
    /// Asserts the merge wrote nothing, <paramref name="caller"/>'s one audit row for it is
    /// an error carrying <paramref name="text"/>, and the tool-call log holds the refusal at
    /// Warning and no Error.
    /// </summary>
    private async Task AssertRefusedAsync(WriteWorld w, Guid caller, string text, CapturedLogs logs)
    {
        await using var read = Db.NewServiceDbContext();
        Assert.True(await read.Accounts.AsNoTracking().Where(a => a.Id == w.SourceId).Select(a => a.IsActive).SingleAsync(),
            "the refused merge deactivated its source");
        var audit = Assert.Single(await read.McpToolInvocations.AsNoTracking()
            .Where(r => r.UserId == caller && r.ToolName == "merge_category").ToListAsync());
        Assert.Equal(InvocationStatus.Error, audit.Status);
        Assert.NotNull(audit.Result);
        using (var recorded = JsonDocument.Parse(audit.Result))
            Assert.Equal([text], recorded.RootElement.EnumerateArray().Select(c => c.GetProperty("text").GetString()));

        var toolCalls = logs.Lines.Where(l => l.Category == "Coffer.Api.Mcp.ToolCalls").ToList();
        Assert.Contains(toolCalls, l => l.Level == LogLevel.Warning && l.Message.Contains(text, StringComparison.Ordinal));
        Assert.DoesNotContain(toolCalls, l => l.Level >= LogLevel.Error);
    }

    [Fact]
    public async Task A_write_while_writes_are_off_is_refused_in_words()
    {
        var w = await WriteWorldAsync();
        var logs = new CapturedLogs();
        await using var factory = WriteFactory(Db, logs);
        using var client = await McpClientAsync(factory, w.Ledger.UserId, $"{McpScopes.Read} {McpScopes.Write}");
        SetWrites(factory, false);

        const string text = "MCP writes are disabled for this deployment. An administrator must enable them in Settings.";
        Assert.Equal(text, await RefusalAsync(client, "merge_category", w.Merge));
        await AssertRefusedAsync(w, w.Ledger.UserId, text, logs);
    }

    [Fact]
    public async Task A_write_with_a_read_only_token_is_refused_in_words()
    {
        var w = await WriteWorldAsync();
        var logs = new CapturedLogs();
        await using var factory = WriteFactory(Db, logs);
        using var client = await McpClientAsync(factory, w.Ledger.UserId, McpScopes.Read);
        SetWrites(factory, true);

        const string text = "This MCP token is read-only. Writing requires a token granted the 'coffer.write' scope.";
        Assert.Equal(text, await RefusalAsync(client, "merge_category", w.Merge));
        await AssertRefusedAsync(w, w.Ledger.UserId, text, logs);
    }

    /// <summary>
    /// A viewer, and a user with no grant on the ledger, read the same words: they say what
    /// writing needs, and nothing about whether the ledger exists.
    /// </summary>
    [Fact]
    public async Task A_write_by_a_viewer_or_a_stranger_is_refused_in_words()
    {
        var w = await WriteWorldAsync();
        var viewer = await w.Ledger.AddMemberAsync("viewer");
        var stranger = (await SyntheticLedger.CreateAsync(Db)).UserId;
        var logs = new CapturedLogs();
        await using var factory = WriteFactory(Db, logs);
        SetWrites(factory, true);

        const string text = "You cannot write to this ledger: writing needs editor or owner access to it.";
        foreach (var caller in (Guid[])[viewer, stranger])
        {
            using var client = await McpClientAsync(factory, caller, $"{McpScopes.Read} {McpScopes.Write}");
            Assert.Equal(text, await RefusalAsync(client, "merge_category", w.Merge));
            await AssertRefusedAsync(w, caller, text, logs);
        }
    }

    [Fact]
    public async Task A_write_without_its_ledgerId_is_refused_in_words()
    {
        var w = await WriteWorldAsync();
        var logs = new CapturedLogs();
        await using var factory = WriteFactory(Db, logs);
        using var client = await McpClientAsync(factory, w.Ledger.UserId, $"{McpScopes.Read} {McpScopes.Write}");
        SetWrites(factory, true);

        const string text = "A write needs the ledger it writes to: pass ledgerId (a GUID from list_ledgers).";
        Assert.Equal(text, await RefusalAsync(client, "merge_category", new { sourceId = w.SourceId, targetId = w.TargetId }));
        await AssertRefusedAsync(w, w.Ledger.UserId, text, logs);
    }

    /// <summary>
    /// A write that must re-plan a later transfer of shares across currencies, whose lot has
    /// no exchange rate for its day (ADR-0119 D13), is a refusal the caller can correct: the
    /// client reads the code and the missing rate, and nothing is merged.
    /// </summary>
    [Fact]
    public async Task A_write_whose_later_transfer_needs_a_missing_rate_is_refused_in_words()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var first = await ledger.AddInvestmentAccountAsync("Brokerage F");
        var second = await ledger.AddInvestmentAccountAsync("Brokerage G", currencyCode: "EUR");
        var keeper = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var alias = await ledger.AddSecurityAsync("Index Fund Alias", "IDXB");
        var logs = new CapturedLogs();
        await using var factory = WriteFactory(Db, logs);
        SetWrites(factory, true);
        using var web = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        web.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={await ledger.IssueSessionCookieAsync()}");
        async Task PostAsync(string path, object body)
        {
            using var resp = await web.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/{path}", body);
            Assert.True(resp.IsSuccessStatusCode, await resp.Content.ReadAsStringAsync());
        }
        // The move across currencies is planned on the keeper's lot, whose day has a rate;
        // the alias's lot, older, has none.
        await PostAsync("fx-rates", new { fromCurrency = "EUR", toCurrency = "USD", date = "2025-01-01", rate = 1.25m });
        DateTime At(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);
        await PostAsync("investment-transactions", new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = first.Id, Action = "buy", SecurityId = keeper, Shares = 10m, Price = 10m, PostedAt = At(2025, 1, 1),
        });
        await PostAsync("investment-transactions", new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = first.Id, Action = "buy", SecurityId = alias, Shares = 10m, Price = 1m, PostedAt = At(2024, 6, 1),
        });
        await PostAsync("investment-transactions", new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = first.Id, Action = "transfer_shares", SecurityId = keeper, Shares = 10m,
            TransferAccountId = second.Id, PostedAt = At(2026, 2, 1),
        });

        using var client = await McpClientAsync(factory, ledger.UserId, $"{McpScopes.Read} {McpScopes.Write}");
        var text = await RefusalAsync(client, "merge_securities", new { ledgerId = ledger.LedgerId, sourceId = alias, targetId = keeper });
        Assert.StartsWith("rate-unavailable: ", text, StringComparison.Ordinal);
        Assert.Contains("EUR to USD for 2024-06-01", text, StringComparison.Ordinal);

        await using var read = Db.NewServiceDbContext();
        Assert.True(await read.Securities.AsNoTracking().Where(s => s.Id == alias).Select(s => s.IsActive).SingleAsync(),
            "the refused merge deactivated its source");
        var toolCalls = logs.Lines.Where(l => l.Category == "Coffer.Api.Mcp.ToolCalls").ToList();
        Assert.Contains(toolCalls, l => l.Level == LogLevel.Warning && l.Message.Contains("missing exchange rate", StringComparison.Ordinal));
        Assert.DoesNotContain(toolCalls, l => l.Level >= LogLevel.Error);
    }
}
