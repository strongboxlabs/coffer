using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Integration.Mcp;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsPerformanceSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /api/ledgers/{id}/reports/holdings-performance</c>: its parsing, its refusals, the
/// sliding window, the wire shape, the figures a dividend written through the entry form makes
/// against the Investment income report's own, and the saved report that runs it.
/// </summary>
/// <remarks>Synthetic data only. The common stock is ten shares bought at 100 on 2024-01-10 and
/// priced 110 from 2024-03-01.</remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsPerformanceEndpointTests : DatabaseTest
{
    public HoldingsPerformanceEndpointTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(Guid ledgerId, string query = "") =>
        $"/api/ledgers/{ledgerId}/reports/holdings-performance{(query.Length == 0 ? "" : "?" + query)}";

    private sealed record Seed(SyntheticLedger Ledger, AccountRow Bank, AccountRow Brokerage, Guid Security);

    private async Task<Seed> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var security = await ledger.AddSecurityAsync("Growth", "GRW");
        await ledger.AddInvestmentBuyAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, security, 10m, 100m, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(security, 110m, Utc(2024, 3, 1));
        return new Seed(ledger, bank, brokerage, security);
    }

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
    }

    private static void HasAll(JsonElement element, params string[] names)
    {
        foreach (var name in names) Assert.True(element.TryGetProperty(name, out _), $"missing {name}");
    }

    /// <summary>
    /// With nothing but the day it is asked on, the report answers since inception by month, in
    /// camel case, with every figure named, every row's line in the series beside it, and the
    /// dates given once.
    /// </summary>
    [Fact]
    public async Task It_answers_since_inception_in_camel_case_with_the_dates_given_once()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var body = await BodyAsync(await client.GetAsync(Url(s.Ledger.LedgerId, "today=2024-04-15")));

        HasAll(body, "from", "to", "interval", "scope", "currencyCode", "holdings", "combined", "unattributed",
            "series", "benchmark", "computedAt", "engineVersion");
        Assert.Equal("month", body.GetProperty("interval").GetString());
        Assert.Equal("ledger", body.GetProperty("scope").GetString());
        Assert.Equal(2024, body.GetProperty("from").GetDateTime().Year);
        Assert.Equal(JsonValueKind.Null, body.GetProperty("benchmark").ValueKind);

        var row = Assert.Single(body.GetProperty("holdings").EnumerateArray().ToList());
        HasAll(row, "securityId", "ticker", "name", "endShares", "endValue", "startValue", "netBought", "income",
            "gain", "timeWeightedCumulative", "timeWeightedAnnualized", "reason", "versusBenchmark",
            "versusBenchmarkReason", "coveredFrom", "coveredTo", "coveredDays", "soldOn", "addedOn",
            "pricedAtCost", "rateUnavailable");
        Assert.Equal(0.10, row.GetProperty("timeWeightedCumulative").GetDouble(), 9);
        Assert.Equal("under_a_year_covered", row.GetProperty("reason").GetString());
        Assert.Equal(JsonValueKind.Null, row.GetProperty("timeWeightedAnnualized").ValueKind);
        Assert.Equal(JsonValueKind.Null, row.GetProperty("soldOn").ValueKind);

        HasAll(body.GetProperty("combined"), "startValue", "endValue", "netBought", "income", "gain",
            "timeWeightedCumulative", "timeWeightedAnnualized", "reason", "versusBenchmark", "versusBenchmarkReason",
            "coveredFrom", "coveredTo", "coveredDays", "rateUnavailable");
        HasAll(body.GetProperty("unattributed"), "income", "fees", "rateUnavailable");

        var series = body.GetProperty("series");
        HasAll(series, "dates", "combined", "holdings", "benchmark");
        var dates = series.GetProperty("dates").EnumerateArray().ToList();
        Assert.Equal(4, dates.Count);   // January to April 15
        var combined = series.GetProperty("combined");
        HasAll(combined, "values", "reasons");
        Assert.Equal(dates.Count, combined.GetProperty("values").GetArrayLength());
        Assert.Equal(dates.Count, combined.GetProperty("reasons").GetArrayLength());
        var line = Assert.Single(series.GetProperty("holdings").EnumerateArray().ToList());
        Assert.Equal(row.GetProperty("securityId").GetGuid(), line.GetProperty("securityId").GetGuid());
        Assert.Equal(dates.Count, line.GetProperty("values").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, series.GetProperty("benchmark").ValueKind);
    }

    /// <summary>A sliding window resolves against the caller's day, the way the Returns series' does.</summary>
    [Fact]
    public async Task A_sliding_window_resolves_against_the_callers_day()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var body = await BodyAsync(await client.GetAsync(Url(s.Ledger.LedgerId,
            "dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true&interval=Quarter&today=2024-03-15")));

        Assert.Equal("quarter", body.GetProperty("interval").GetString());
        Assert.Equal(Utc(2024, 1, 1), body.GetProperty("from").GetDateTime().ToUniversalTime());
        var dates = body.GetProperty("series").GetProperty("dates").EnumerateArray().ToList();
        Assert.Single(dates);
        Assert.Equal(15, dates[0].GetDateTime().Day);
        var row = Assert.Single(body.GetProperty("holdings").EnumerateArray().ToList());
        Assert.Equal(1100m, row.GetProperty("endValue").GetDecimal());
    }

    /// <summary>
    /// A request the report cannot answer is a 400 with an error and no figures: an interval of
    /// days or one that is no interval, a key given twice, a day that is no day, an id that is no
    /// id or is not a brokerage, and a benchmark that is no symbol.
    /// </summary>
    [Theory]
    [InlineData("interval=Day")]
    [InlineData("interval=Fortnight")]
    [InlineData("interval=Month&interval=Quarter")]
    [InlineData("benchmark=AAA&benchmark=BBB")]
    [InlineData("showInactive=false&showInactive=true")]
    [InlineData("showInactive=maybe")]
    [InlineData("showInactive=0")]
    [InlineData("today=2024-04-01&today=2024-04-02")]
    [InlineData("today=banana")]
    [InlineData("securityIds=not-a-guid")]
    [InlineData("accountIds=not-a-guid")]
    [InlineData("benchmark=not%20a%20symbol!")]
    [InlineData("accountIds=BANK")]
    [InlineData("accountIds=00000000-0000-0000-0000-0000000000AA")]
    public async Task A_request_it_cannot_answer_is_a_400(string query)
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var response = await client.GetAsync(Url(s.Ledger.LedgerId, query.Replace("BANK", s.Bank.Id.ToString())));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        Assert.False(string.IsNullOrWhiteSpace(body.GetProperty("error").GetString()));
        Assert.False(body.TryGetProperty("holdings", out _));
    }

    /// <summary>
    /// A benchmark the ledger no longer holds is answered with its reason, not refused, as the
    /// Returns series answers it; every comparison then says why it has none.
    /// </summary>
    [Fact]
    public async Task A_benchmark_the_ledger_does_not_hold_is_answered_with_its_reason()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var body = await BodyAsync(await client.GetAsync(Url(s.Ledger.LedgerId, "today=2024-04-15&benchmark=ZZZ")));

        Assert.Equal("ZZZ", body.GetProperty("benchmark").GetProperty("symbol").GetString());
        Assert.Equal("benchmark_not_in_ledger", body.GetProperty("benchmark").GetProperty("unavailableReason").GetString());
        var row = Assert.Single(body.GetProperty("holdings").EnumerateArray().ToList());
        Assert.Equal(JsonValueKind.Null, row.GetProperty("versusBenchmark").ValueKind);
        Assert.False(string.IsNullOrEmpty(row.GetProperty("versusBenchmarkReason").GetString()));
        Assert.Equal(JsonValueKind.Object, body.GetProperty("series").GetProperty("benchmark").ValueKind);
    }

    /// <summary>
    /// A row's income is the Investment income report's figure for the same security and days:
    /// a cash dividend and a reinvested one, each written through the entry form, are income of
    /// 50 apiece in the one and in the other.
    /// </summary>
    [Fact]
    public async Task A_rows_income_is_the_investment_income_reports_figure_for_that_security()
    {
        var s = await SeedAsync();
        var dividends = await s.Ledger.AddCategoryAsync("Dividends", "income");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, s.Ledger);
        var posted = await client.PostAsJsonAsync(
            $"/api/ledgers/{s.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = s.Brokerage.Id, Action = "dividend_cash", SecurityId = s.Security, Amount = 50m,
                CategoryAccountId = dividends.Id, PostedAt = new DateTime(2024, 2, 15, 12, 0, 0, DateTimeKind.Utc),
            });
        Assert.Equal(HttpStatusCode.Created, posted.StatusCode);
        posted = await client.PostAsJsonAsync(
            $"/api/ledgers/{s.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = s.Brokerage.Id, Action = "dividend_reinvest", SecurityId = s.Security,
                Shares = 0.5m, Price = 100m, CategoryAccountId = dividends.Id,
                PostedAt = new DateTime(2024, 2, 20, 12, 0, 0, DateTimeKind.Utc),
            });
        Assert.Equal(HttpStatusCode.Created, posted.StatusCode);

        var holdings = await client.GetFromJsonAsync<HoldingsPerformanceResult>(
            Url(s.Ledger.LedgerId, "today=2024-04-15"), Web);
        var income = await client.GetFromJsonAsync<ReportSummaryDto>(
            $"/api/ledgers/{s.Ledger.LedgerId}/reports/investment-income?today=2024-04-15&grouping=Security"
            + "&dateMode=Static&from=2024-01-01T00:00:00Z", Web);

        var row = Assert.Single(holdings!.Holdings);
        var reported = Assert.Single(income!.GroupTotals, g => g.GroupId == s.Security);
        Assert.Equal(100m, reported.Amount);
        Assert.Equal(reported.Amount, row.Income);
        Assert.Equal(10.5m, row.EndShares);
        AssertConsistent(holdings);
    }

    /// <summary>
    /// A saved Holdings performance report is listed as what it is, says what it asks in its
    /// card's words, and runs to exactly what the endpoint answers for the same settings; a
    /// benchmark that is no symbol reads as none.
    /// </summary>
    [Fact]
    public async Task A_saved_report_is_listed_and_run_as_the_endpoint_answers_it()
    {
        var s = await SeedAsync();
        async Task<Guid> SaveAsync(string name, string keys)
        {
            await using var db = Db.NewAppDbContextAsUser(s.Ledger.UserId);
            return (await new SavedReportsRepository(db, TimeProvider.System)
                .CreateAsync(s.Ledger.LedgerId, s.Ledger.UserId, name, "{\"kind\":\"holdings-performance\"" + keys + "}",
                    "private", null)).Id;
        }
        var plain = await SaveAsync("Plain", ",\"interval\":\"Quarter\"");
        var narrowed = await SaveAsync(
            "Narrowed",
            $",\"accountIds\":[\"{s.Brokerage.Id}\"],\"securityIds\":[\"{s.Security}\"],\"benchmark\":\"VT\"");
        var badBenchmark = await SaveAsync("Bad benchmark", ",\"benchmark\":\"not a symbol!\"");

        await using var caller = new SavedReportToolsCaller(Db, s.Ledger.UserId);
        var listed = await caller.ListAsync(s.Ledger.LedgerId);
        Assert.Equal(
            [
                ("Bad benchmark", "holdings-performance", "Holdings performance · monthly · since inception"),
                ("Narrowed", "holdings-performance", "Holdings performance · Brokerage · Growth · monthly · since inception · vs VT"),
                ("Plain", "holdings-performance", "Holdings performance · quarterly · since inception"),
            ],
            listed.Select(r => (r.Name, r.Kind, r.Subtitle!)));

        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var run = await caller.RunAsync(s.Ledger.LedgerId, plain);
        var endpoint = await client.GetFromJsonAsync<HoldingsPerformanceResult>(Url(s.Ledger.LedgerId, "interval=Quarter"), Web);
        Assert.Equal(Comparable(endpoint!), Comparable(Assert.IsType<HoldingsPerformanceResult>(run.HoldingsPerformance)));
        Assert.Null(run.Returns);
        Assert.Null(run.Summary);

        var narrow = await caller.RunAsync(s.Ledger.LedgerId, narrowed);
        Assert.Equal("account", narrow.HoldingsPerformance!.Scope);
        Assert.Equal("benchmark_not_in_ledger", narrow.HoldingsPerformance.Benchmark!.UnavailableReason);

        var bad = await caller.RunAsync(s.Ledger.LedgerId, badBenchmark);
        Assert.Null(bad.HoldingsPerformance!.Benchmark);
    }

    /// <summary>A result as text with its time of computing dropped, so two reads of one thing compare.</summary>
    private static string Comparable(HoldingsPerformanceResult r) =>
        JsonSerializer.Serialize(r with { ComputedAt = default }, Web);
}
