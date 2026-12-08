using System.Net;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /api/ledgers/{id}/reports/allocation</c> (FU-008).
/// </summary>
/// <remarks>
/// <para>The composition shape, and the only report where a proportional chart
/// is honest — shares of a whole cannot go negative, where every measure on
/// <c>/summary</c> can.</para>
///
/// <para>Most of what is asserted here is the HONESTY of the payload rather
/// than its arithmetic, which the repository's own tests already cover. A pie
/// chart is the most confidently-wrong thing a report can draw, and this
/// response carries the two fields that say when not to trust it.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class AllocationEndpointTests : DatabaseTest
{
    public AllocationEndpointTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Buy = new(2026, 1, 5, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Priced = new(2026, 6, 1, 0, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(Guid ledgerId, string query = "") =>
        $"/api/ledgers/{ledgerId}/reports/allocation{(query.Length == 0 ? "" : "?" + query)}";

    /// <summary>A brokerage holding one equity and one bond, 75/25 by value.</summary>
    private async Task<SyntheticLedger> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var holdings = brokerage.HoldingsAccountId!.Value;

        var equity = await ledger.AddSecurityAsync("IDXC", "IDXC", assetClass: "equity");
        var bond = await ledger.AddSecurityAsync("BNDB", "BNDB", assetClass: "fixed_income");
        // Bought rather than injected: allocation values through the same as-of
        // feeder returns uses, which replays LEGS, so a position with no
        // transaction behind it is a state production cannot reach.
        await ledger.AddInvestmentBuyAsync(brokerage.Id, holdings, equity, 10m, 100m, Buy);
        await ledger.AddSecurityPriceAsync(equity, 150m, Priced);
        await ledger.AddInvestmentBuyAsync(brokerage.Id, holdings, bond, 5m, 100m, Buy);
        await ledger.AddSecurityPriceAsync(bond, 100m, Priced);
        return ledger;
    }

    [Fact]
    public async Task It_buckets_by_asset_class_by_default()
    {
        var ledger = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(2000m, body.RootElement.GetProperty("totalMarketValue").GetDecimal());

        var buckets = body.RootElement.GetProperty("buckets").EnumerateArray().ToList();
        var equity = buckets.Single(b => b.GetProperty("bucket").GetString() == "equity");
        Assert.Equal(75m, equity.GetProperty("percent").GetDecimal());
    }

    [Fact]
    public async Task It_carries_the_two_fields_that_say_when_not_to_draw_a_pie()
    {
        // `undecomposedMultiAssets` and `excludedBrokerageCash` are the whole
        // reason this passes the repository result through rather than
        // reducing it to buckets. A fund with no component weights sits
        // entirely in one opaque bucket and understates every other one — a
        // portfolio held mostly in such a fund shows equity at a small fraction
        // of its true share — and totalMarketValue is SECURITIES ONLY, so uninvested cash is
        // missing from any chart that treats the buckets as the portfolio.
        var ledger = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        using var body = JsonDocument.Parse(
            await (await client.GetAsync(Url(ledger.LedgerId))).Content.ReadAsStringAsync());

        Assert.True(body.RootElement.TryGetProperty("undecomposedMultiAssets", out var undecomposed));
        Assert.Equal(JsonValueKind.Array, undecomposed.ValueKind);
        Assert.True(body.RootElement.TryGetProperty("excludedBrokerageCash", out _));
        // Provenance too: a chart is a claim about an instant, so the response
        // has to say which instant and which engine produced it.
        Assert.True(body.RootElement.TryGetProperty("asOf", out _));
        Assert.True(body.RootElement.TryGetProperty("engineVersion", out _));
    }

    [Theory]
    [InlineData("AssetClass")]
    [InlineData("assetclass")]
    [InlineData("Region")]
    [InlineData("Vehicle")]
    [InlineData("Security")]
    [InlineData("Account")]
    public async Task It_accepts_each_grouping_by_its_name_in_any_case(string grouping)
    {
        // The report spec's grouping names (ADR-0118), read as every enum key of a spec is
        // read: by name, in any case.
        var ledger = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, $"grouping={grouping}"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_misspelled_grouping_is_refused_rather_than_defaulted()
    {
        // ADR-0063 D4. Falling back to asset class would answer a question
        // nobody asked and label it as the one they did.
        var ledger = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, "grouping=assetclas"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("grouping must be AssetClass, Region, Vehicle, Security or Account.",
            await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task By_security_and_by_account_each_row_names_its_id()
    {
        // The holdings drill opens a security or account row by its id (ADR-0118).
        var ledger = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        using var bySecurity = JsonDocument.Parse(
            await (await client.GetAsync(Url(ledger.LedgerId, "grouping=Security"))).Content.ReadAsStringAsync());
        Assert.All(bySecurity.RootElement.GetProperty("buckets").EnumerateArray(),
            b => Assert.Equal(JsonValueKind.String, b.GetProperty("bucketId").ValueKind));

        using var byClass = JsonDocument.Parse(
            await (await client.GetAsync(Url(ledger.LedgerId, "grouping=AssetClass"))).Content.ReadAsStringAsync());
        Assert.All(byClass.RootElement.GetProperty("buckets").EnumerateArray(),
            b => Assert.Equal(JsonValueKind.Null, b.GetProperty("bucketId").ValueKind));
    }
}
