using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The group of transactions with no payee, and a payee someone typed as "(no payee)"
/// (ADR-0104 D4). Both are named "(no payee)"; they are two groups, told apart
/// by the <c>noPayee</c> mark on the rows, the group totals and a rest that names one,
/// and a top-N cut ranks them apart.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class NoPayeeGroupTests : DatabaseTest
{
    public NoPayeeGroupTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Spent = new(2026, 4, 10, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime From = new(2026, 4, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime To = new(2026, 5, 1, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>Three spends of different sizes: the smallest with no payee, the next to a
    /// payee typed "(no payee)", the largest to Payee A.</summary>
    private async Task<SyntheticLedger> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        await ledger.AddTransactionPairAsync(category.Id, bank.Id, 10m, Spent, payee: null!);
        await ledger.AddTransactionPairAsync(category.Id, bank.Id, 20m, Spent, payee: "(no payee)");
        await ledger.AddTransactionPairAsync(category.Id, bank.Id, 40m, Spent, payee: "Payee A");
        return ledger;
    }

    private async Task<ReportResult> ByPayeeAsync(SyntheticLedger ledger, int? topN = null) =>
        await new ReportingRepository(Db.NewDbContext(), TimeProvider.System).SummarizeAsync(new ReportSpec
        {
            LedgerId = ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            GroupBy = ReportGroupBy.Payee,
            TimeBucket = ReportTimeBucket.Month,
            FromUtc = From,
            ToUtc = To,
            TopN = topN,
        });

    [Fact]
    public async Task No_payee_and_a_payee_named_no_payee_are_two_groups()
    {
        var ledger = await SeedAsync();

        var result = await ByPayeeAsync(ledger);

        Assert.Equal(
            new[] { ("Payee A", false, 40m), ("(no payee)", false, 20m), ("(no payee)", true, 10m) },
            result.Rows.Select(r => (r.GroupName, r.NoPayee, r.Amount!.Value)));
        Assert.Equal(
            new[] { ("Payee A", false, 40m), ("(no payee)", false, 20m), ("(no payee)", true, 10m) },
            result.GroupTotals!.Select(g => (g.GroupName, g.NoPayee, g.Amount!.Value)));
        Assert.Equal(70m, result.Total);
    }

    [Fact]
    public async Task A_top_n_cut_ranks_them_apart_and_a_rest_of_one_names_which()
    {
        var ledger = await SeedAsync();

        // Two kept: Payee A and the typed name; the rest is the transactions with no payee.
        var two = await ByPayeeAsync(ledger, topN: 2);
        Assert.Equal(["Payee A", "(no payee)"], two.Rows.Select(r => r.GroupName));
        Assert.All(two.Rows, r => Assert.False(r.NoPayee));
        var rest = Assert.IsType<ReportRest>(two.Rest);
        Assert.Equal((1, 10m), (rest.Count, rest.Total!.Value));
        Assert.Equal(("(no payee)", true), (rest.Only!.GroupName, rest.Only.NoPayee));

        // One kept: the rest is both "(no payee)" groups, two series, not one.
        var one = await ByPayeeAsync(ledger, topN: 1);
        Assert.Equal((2, 30m), (one.Rest!.Count, one.Rest.Total!.Value));
        Assert.Null(one.Rest.Only);
    }

    [Fact]
    public async Task On_the_wire_only_the_no_payee_group_carries_the_mark()
    {
        var ledger = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        var cookie = await ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var body = await client.GetFromJsonAsync<JsonElement>(
            $"/api/ledgers/{ledger.LedgerId}/reports/summary?measure=Spending&groupBy=Payee&bucket=None"
            + "&dateMode=Static&from=2026-04-01T00:00:00Z&to=2026-05-01T00:00:00Z");

        foreach (var list in new[] { "rows", "groupTotals" })
        {
            var marked = body.GetProperty(list).EnumerateArray()
                .Select(r => (Name: r.GetProperty("groupName").GetString()!, Marked: r.TryGetProperty("noPayee", out var flag) && flag.GetBoolean(),
                              Present: r.TryGetProperty("noPayee", out _), Amount: r.GetProperty("amount").GetDecimal()))
                .ToList();
            // Present, and true, on the spend with no payee alone; absent from the others.
            Assert.Equal(
                new[] { ("Payee A", false, false, 40m), ("(no payee)", false, false, 20m), ("(no payee)", true, true, 10m) },
                marked.Select(m => (m.Name, m.Marked, m.Present, m.Amount)));
        }
    }
}
