using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;

using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;
using Xunit.Abstractions;

using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Stress;

/// <summary>
/// What a register page's position figures (the page's first entry's rank and the entry
/// total) cost beside the page they ride on, at four times the default bank volume, for
/// every sort column of a bank and an investment register and for a filtered page.
/// </summary>
/// <remarks>
/// <para>Each call goes through the real HTTP pipeline as <c>coffer_app</c>; afterwards
/// every statement it sends runs once more under <c>EXPLAIN (ANALYZE, BUFFERS)</c>
/// (<see cref="ExplainCapture"/>), and the execution time of each statement is printed, the
/// rank statement apart from the statements that read the page, with its plan.</para>
/// <para><b>No timing assertion</b>: the figures are the output. What is asserted is that
/// every call answered a full page and a total that holds it, so no figure measures an
/// empty page.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class RegisterPositionCostTests : DatabaseTest
{
    private readonly ITestOutputHelper _output;

    public RegisterPositionCostTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
        _output = output;
    }

    private const string ExplainPrefix = "explain:";

    [Fact]
    public async Task A_register_pages_position_figures_print_their_cost_beside_the_page()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var scale = StressLedger.Scale.Default with
        {
            BankTxns = StressLedger.Scale.Default.BankTxns * 4,
            BuysPerHolding = 100,
            SellsPerHolding = 10,
        };
        var seeded = await StressLedger.SeedLedgerAsync(Db, ledger, scale);

        // The planner has no statistics for a bulk load: take them before measuring.
        await using (var admin = new NpgsqlConnection(Db.SuperuserConnectionString))
        {
            await admin.OpenAsync();
            await using var analyze = new NpgsqlCommand("ANALYZE", admin);
            analyze.CommandTimeout = 600;
            await analyze.ExecuteNonQueryAsync();
        }

        var appConnection = new NpgsqlConnectionStringBuilder(Db.AppConnectionString)
        {
            Options = "-c statement_timeout=120s",
        }.ConnectionString;
        var explain = new ExplainCapture();
        await using var factory = new ApiFactory(Db).WithoutDevAuth()
            .WithConfig("Api:ConnectionString", appConnection)
            .WithServices(explain.Register);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={await ledger.IssueSessionCookieAsync()}");
        client.Timeout = TimeSpan.FromMinutes(10);

        var bank = StressLedger.BankId(ledger.LedgerId, 1);
        var brokerage = seeded.BrokerageId;
        _output.WriteLine(string.Create(CultureInfo.InvariantCulture,
            $"position-cost: seed {seeded.Elapsed.TotalSeconds:F1}s ({scale.TotalTxns:N0} txns)"));

        var shapes = new List<(string Name, string Query)>();
        foreach (var (account, label, columns) in new[]
                 {
                     (bank, "bank", new[] { "date", "amount", "payee", "category" }),
                     (brokerage, "invest", new[] { "date", "amount", "payee", "security", "shares", "price", "action" }),
                 })
        foreach (var column in columns)
        foreach (var dir in new[] { "desc", "asc" })
            shapes.Add(($"{label}.{column}.{dir}", $"account_id={account}&limit=50&sort={column}&dir={dir}"));
        shapes.Add(("bank.amount.desc.filtered", $"account_id={bank}&limit=50&sort=amount&dir=desc&amount_min=100"));
        shapes.Add(("bank.payee.asc.filtered", $"account_id={bank}&limit=50&sort=payee&dir=asc&amount_max=400"));
        shapes.Add(("invest.security.asc.filtered", $"account_id={brokerage}&limit=50&sort=security&dir=asc&amount_min=100"));

        var baseUrl = $"/api/ledgers/{ledger.LedgerId}/transactions";
        foreach (var (name, query) in shapes)
        {
            // A first page, then the page after it by its older cursor: a mid-list one.
            var first = await GetAsync(client, $"{baseUrl}?{query}");
            var cursor = first.RootElement.GetProperty("cursorForOlder").GetString();
            Assert.NotNull(cursor);
            var urls = new[] { $"{baseUrl}?{query}", $"{baseUrl}?{query}&cursor={Uri.EscapeDataString(cursor!)}" };

            foreach (var (url, which) in urls.Zip(new[] { "first", "mid" }))
            {
                await GetAsync(client, url);   // warm
                var watch = System.Diagnostics.Stopwatch.StartNew();
                using var page = await GetAsync(client, url);
                watch.Stop();
                var entries = page.RootElement.GetProperty("entries").GetArrayLength();
                var total = page.RootElement.GetProperty("totalEntries").GetInt32();
                var rank = page.RootElement.GetProperty("firstEntryRank").GetInt32();
                Assert.Equal(50, entries);
                Assert.True(total >= rank + entries, $"{name}/{which}: total {total} < rank {rank} + {entries}");
                _output.WriteLine(string.Create(CultureInfo.InvariantCulture,
                    $"position-cost: {name} {which}: call {watch.Elapsed.TotalMilliseconds:F0} ms; rank {rank} of {total}"));

                explain.Enabled = true;
                await GetAsync(client, url);
                explain.Enabled = false;
                var pageMs = 0.0;
                var rankMs = 0.0;
                var plans = explain.Drain();
                foreach (var (sql, plan) in plans)
                {
                    var ms = double.Parse(
                        Regex.Match(plan, @"Execution Time: ([\d.]+) ms").Groups[1].Value, CultureInfo.InvariantCulture);
                    var isRank = Regex.IsMatch(sql, @"\bsum\(", RegexOptions.IgnoreCase);
                    if (isRank) rankMs += ms; else pageMs += ms;
                    _output.WriteLine(string.Create(CultureInfo.InvariantCulture,
                        $"{ExplainPrefix} {name}/{which} {(isRank ? "RANK" : "page")} statement {ms:F1} ms"));
                    if (isRank && which == "mid")
                        foreach (var line in sql.Split('\n').Concat(plan.Split('\n')))
                            _output.WriteLine($"{ExplainPrefix}   {line.TrimEnd()}");
                }
                _output.WriteLine(string.Create(CultureInfo.InvariantCulture,
                    $"position-cost: {name} {which}: page statements {pageMs:F1} ms; rank statement {rankMs:F1} ms"));
            }
        }
    }

    private static async Task<JsonDocument> GetAsync(HttpClient client, string url)
    {
        using var response = await client.GetAsync(url);
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{url}: {(int)response.StatusCode} {body[..Math.Min(body.Length, 400)]}");
        return JsonDocument.Parse(body);
    }
}
