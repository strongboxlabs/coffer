using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Xunit.Abstractions;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Stress;

/// <summary>
/// What each bulk edit (<c>bulk-set-payee</c>, <c>-memo</c>, <c>-tags</c>, <c>-category</c>,
/// <c>-date</c>) costs over a select-all of 250, 1000 and 4000 bank rows of one account.
/// </summary>
/// <remarks>
/// <para>Each call goes through the real HTTP pipeline; its wall-clock seconds and the response
/// counts are printed. <b>No timing assertion</b>: the figures are the output. What is
/// asserted is that every call changed every row, so no figure measures an empty edit.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class BulkEditCostTests : DatabaseTest
{
    private readonly ITestOutputHelper _output;

    public BulkEditCostTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
        _output = output;
    }

    [Theory]
    [InlineData(250)]
    [InlineData(1000)]
    [InlineData(4000)]
    public async Task A_select_all_bulk_edit_prints_its_cost_at_this_many_rows(int rows)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        Coffer.Api.Db.Guard.BalanceGuardBackstop.AtOwnScope[ledger.LedgerId] = true;
        var bank = await ledger.AddBankAccountAsync("stress-checking");
        var categories = new[]
        {
            await ledger.AddCategoryAsync("stress-cat-1"),
            await ledger.AddCategoryAsync("stress-cat-2"),
            await ledger.AddCategoryAsync("stress-cat-3"),
        };
        var target = await ledger.AddCategoryAsync("stress-cat-target");

        var seedWatch = System.Diagnostics.Stopwatch.StartNew();
        var first = new DateTime(2012, 1, 1, 12, 0, 0, DateTimeKind.Utc);
        for (var i = 0; i < rows; i++)
            await ledger.AddTransactionPairAsync(
                bank.Id, categories[i % categories.Length].Id, -(10m + (i % 7)), first.AddDays(i),
                payee: $"stress-payee-{i % 5}");
        seedWatch.Stop();
        Line($"bulk-edit-cost: n={rows} seed {seedWatch.Elapsed.TotalSeconds:F1}s");

        var factory = new ApiFactory(Db).WithoutDevAuth();
        await using var _ = factory;
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={await ledger.IssueSessionCookieAsync()}");
        client.Timeout = TimeSpan.FromMinutes(15);

        var baseUrl = $"/api/ledgers/{ledger.LedgerId}/transactions";
        var edits = new (string Route, object Body)[]
        {
            ("bulk-set-payee", new { payee = "stress-new-payee" }),
            ("bulk-set-memo", new { memo = "stress bulk memo" }),
            ("bulk-set-tags", new { tags = new[] { "stress-tag-a", "stress-tag-b" } }),
            ("bulk-set-category", new { categoryId = target.Id }),
            // A past day no seeded row is on (the rows end in 2022): every row moves.
            ("bulk-set-date", new { date = "2025-06-15" }),
        };

        foreach (var (route, body) in edits)
        {
            var selection = new { kind = "all", accountId = bank.Id, selectedAt = DateTime.UtcNow.AddMinutes(1) };
            var payload = JsonSerializer.SerializeToElement(body);
            var request = new Dictionary<string, object?> { ["selection"] = selection };
            foreach (var p in payload.EnumerateObject()) request[p.Name] = p.Value;

            var watch = System.Diagnostics.Stopwatch.StartNew();
            using var response = await client.PostAsJsonAsync($"{baseUrl}/{route}", request);
            var text = await response.Content.ReadAsStringAsync();
            watch.Stop();
            Assert.True(response.IsSuccessStatusCode, $"{route}: {(int)response.StatusCode} {text[..Math.Min(text.Length, 400)]}");
            var result = JsonSerializer.Deserialize<BulkEditResponse>(text, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
            Line($"bulk-edit-cost: n={rows} {route}: {watch.Elapsed.TotalSeconds:F2}s "
                + $"changed={result.Changed} unchanged={result.Unchanged} excluded={result.Excluded}");
            Assert.Equal(rows, result.Changed);
        }
    }

    private void Line(string text) => _output.WriteLine(string.Create(CultureInfo.InvariantCulture, $"{text}"));
}
