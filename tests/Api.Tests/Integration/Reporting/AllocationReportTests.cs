using System.Net;
using System.Net.Http.Json;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsReportSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The Asset allocation report (ADR-0118): <c>GET /reports/allocation</c> by grouping, as of
/// a day, for some brokerages; and <c>/reports/allocation/holdings</c>, the holdings a row is
/// made of, whose total EQUALS the row.
/// </summary>
/// <remarks>
/// The figures are a synthetic portfolio's (<see cref="HoldingsReportSeed"/>), seeded through
/// real trades and closes.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class AllocationReportTests : DatabaseTest
{
    public AllocationReportTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static string Url(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/allocation?today={Today}{(query.Length == 0 ? "" : "&" + query)}";

    private static string HoldingsUrl(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/allocation/holdings?today={Today}&{query}";

    private static async Task<T> GetAsync<T>(HttpClient client, string url)
    {
        var response = await client.GetAsync(url);
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }

    private static async Task<string> RefusedAsync(HttpClient client, string url)
    {
        var response = await client.GetAsync(url);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        return await response.Content.ReadAsStringAsync();
    }

    /// <summary>The synthetic portfolio plus a balanced fund looked through 60/40, in the
    /// Brokerage: the one holding that splits across rows.</summary>
    private async Task<(HoldingsReportSeed Seed, Guid Balanced)> SeedWithBalancedFundAsync()
    {
        var s = await CreateAsync(Db);
        var balanced = await s.Ledger.AddSecurityAsync("Balanced Fund", "BALF", assetClass: "multi_asset");
        await s.Ledger.AddSecurityComponentAsync(balanced, "equity", 60m, region: "us");
        await s.Ledger.AddSecurityComponentAsync(balanced, "fixed_income", 40m, region: "global");
        await ClassifyAsync(Db, balanced, null, "mutual_fund");
        await s.Ledger.AddInvestmentBuyAsync(
            s.Brokerage.Id, s.Brokerage.HoldingsAccountId!.Value, balanced, 10m, 100m, Utc(2026, 1, 5));
        await s.Ledger.AddSecurityPriceAsync(balanced, 100m, Utc(2026, 10, 30));
        return (s, balanced);
    }

    [Fact]
    public async Task By_asset_class_on_a_day_each_class_has_its_value_and_its_equity_holdings_add_to_the_row()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<AllocationResult>(client, Url(s.Ledger.LedgerId, "asOf=2026-10-31"));

        Assert.Equal(new DateOnly(2026, 10, 31), DateOnly.FromDateTime(r.AsOf));
        Assert.Equal(
            new[] { ("equity", 106_321.80m), ("fixed_income", 38_986.50m), ("cash", 3_412.50m) },
            r.Buckets.Select(b => (b.Bucket, b.MarketValue!.Value)));
        Assert.All(r.Buckets, b => Assert.Null(b.BucketId));
        Assert.Equal(148_720.80m, r.TotalMarketValue);
        Assert.Equal(2_104.60m, r.ExcludedBrokerageCash);

        var equity = await GetAsync<AllocationHoldingsResult>(client,
            HoldingsUrl(s.Ledger.LedgerId, "asOf=2026-10-31&bucket=equity"));
        Assert.Equal(("equity", (Guid?)null, new DateOnly(2026, 10, 31), "USD"),
            (equity.Bucket, equity.BucketId, equity.AsOf, equity.CurrencyCode));
        Assert.Equal(
            new[]
            {
                (s.UsTotal, "US Total Market Index", 87_438m, 82.2m),
                (s.LargeCap, "Large-Cap Stock B", 9_568.80m, 9.0m),
                (s.International, "International Index", 9_315m, 8.8m),
            },
            equity.Holdings.Select(h => (h.SecurityId, h.Name, h.Value!.Value, h.PercentOfBucket!.Value)));
        Assert.All(equity.Holdings, h => Assert.Equal((1m, (Guid?)null), (h.Share!.Value, h.AccountId)));
        Assert.Equal(106_321.80m, equity.Total);
    }

    /// <summary>The gate (ADR-0117 D2): every row of every grouping opens holdings whose
    /// total EQUALS the row's value, and whose lines add to it; a looked-through fund is in
    /// each class by its sleeve's weight.</summary>
    [Theory]
    [InlineData("AssetClass")]
    [InlineData("Region")]
    [InlineData("Vehicle")]
    [InlineData("Security")]
    [InlineData("Account")]
    public async Task Every_rows_holdings_total_equals_the_row(string grouping)
    {
        var (s, balanced) = await SeedWithBalancedFundAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<AllocationResult>(client, Url(s.Ledger.LedgerId, $"asOf=2026-10-31&grouping={grouping}"));
        Assert.NotEmpty(r.Buckets);

        foreach (var row in r.Buckets)
        {
            var name = row.BucketId is { } id ? $"bucketId={id}" : $"bucket={Uri.EscapeDataString(row.Bucket)}";
            var holdings = await GetAsync<AllocationHoldingsResult>(client,
                HoldingsUrl(s.Ledger.LedgerId, $"asOf=2026-10-31&grouping={grouping}&{name}"));

            Assert.Equal(row.MarketValue, holdings.Total);
            Assert.Equal(holdings.Total, holdings.Holdings.Sum(h => h.Value));
            Assert.Equal(row.CurrencyCode, holdings.CurrencyCode);
            Assert.Equal(holdings.Holdings.OrderByDescending(h => h.Value).ThenBy(h => h.SecurityId).ToList(), holdings.Holdings);
        }

        if (grouping is "AssetClass")
        {
            var equity = await GetAsync<AllocationHoldingsResult>(client,
                HoldingsUrl(s.Ledger.LedgerId, "asOf=2026-10-31&bucket=equity"));
            var sleeve = equity.Holdings.Single(h => h.SecurityId == balanced);
            Assert.Equal((600m, 0.6m), (sleeve.Value!.Value, sleeve.Share!.Value));
        }
        if (grouping is "Account")
        {
            Assert.Equal(new Guid?[] { s.Retirement.Id, s.Brokerage.Id }, r.Buckets.Select(b => b.BucketId));
            var brokerage = await GetAsync<AllocationHoldingsResult>(client,
                HoldingsUrl(s.Ledger.LedgerId, $"asOf=2026-10-31&grouping=Account&bucketId={s.Brokerage.Id}"));
            Assert.All(brokerage.Holdings, h => Assert.Equal((s.Brokerage.Id, "Brokerage"), (h.AccountId!.Value, h.AccountName)));
            Assert.Equal(51_005.80m, brokerage.Total);
        }
    }

    /// <summary>Defect 4: the security grouping is keyed by the security, not by its label,
    /// so a ticker-less security whose name is another's ticker is its own row.</summary>
    [Fact]
    public async Task By_security_two_securities_with_one_label_are_two_rows()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var h = brokerage.HoldingsAccountId!.Value;
        var ticker = await ledger.AddSecurityAsync("Alpha Fund", "ABC");
        var named = await ledger.AddSecurityAsync("ABC", ticker: null);
        await ledger.AddInvestmentBuyAsync(brokerage.Id, h, ticker, 10m, 100m, Utc(2026, 1, 5));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, h, named, 5m, 100m, Utc(2026, 1, 5));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var r = await GetAsync<AllocationResult>(client, Url(ledger.LedgerId, "grouping=Security"));

        Assert.Equal(
            new[] { ("ABC", (Guid?)ticker, 1_000m), ("ABC", (Guid?)named, 500m) },
            r.Buckets.Select(b => (b.Bucket, b.BucketId, b.MarketValue!.Value)));
        var second = await GetAsync<AllocationHoldingsResult>(client,
            HoldingsUrl(ledger.LedgerId, $"grouping=Security&bucketId={named}"));
        Assert.Equal(named, second.Holdings.Single().SecurityId);
        Assert.Equal(500m, second.Total);
    }

    /// <summary>Defect 4's account half: the account grouping is keyed by the brokerage, not
    /// by its name, so two brokerages that share a name are two rows, each its own holdings.
    /// Mutation caught: rows keyed by label alone (two rows merged into one), and keyed by
    /// label with the first brokerage's id kept on the row.</summary>
    [Fact]
    public async Task By_account_two_brokerages_with_one_name_are_two_rows()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Everyday Checking");
        var first = await ledger.AddInvestmentAccountAsync("Brokerage");
        var second = await ledger.AddInvestmentAccountAsync("Brokerage");
        var fund = await ledger.AddSecurityAsync("Alpha Fund", "ABC");
        await ledger.AddTransactionPairAsync(first.Id, bank.Id, 1_000m, Utc(2026, 1, 5));
        await ledger.AddTransactionPairAsync(second.Id, bank.Id, 500m, Utc(2026, 1, 5));
        await ledger.AddInvestmentBuyAsync(first.Id, first.HoldingsAccountId!.Value, fund, 10m, 100m, Utc(2026, 1, 5));
        await ledger.AddInvestmentBuyAsync(second.Id, second.HoldingsAccountId!.Value, fund, 5m, 100m, Utc(2026, 1, 5));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var r = await GetAsync<AllocationResult>(client, Url(ledger.LedgerId, "grouping=Account"));

        Assert.Equal(
            new[] { ("Brokerage", (Guid?)first.Id, 1_000m), ("Brokerage", (Guid?)second.Id, 500m) },
            r.Buckets.Select(b => (b.Bucket, b.BucketId, b.MarketValue!.Value)));
        var holdings = await GetAsync<AllocationHoldingsResult>(client,
            HoldingsUrl(ledger.LedgerId, $"grouping=Account&bucketId={second.Id}"));
        Assert.Equal((second.Id, 5m * 100m), (holdings.Holdings.Single().AccountId!.Value, holdings.Total!.Value));
    }

    [Fact]
    public async Task The_account_filter_covers_those_brokerages_and_their_cash_only()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var retirement = await GetAsync<AllocationResult>(client,
            Url(s.Ledger.LedgerId, $"asOf=2026-10-31&accountIds={s.Retirement.Id}"));
        Assert.Equal(
            new[] { ("equity", 56_316m), ("fixed_income", 38_986.50m), ("cash", 3_412.50m) },
            retirement.Buckets.Select(b => (b.Bucket, b.MarketValue!.Value)));
        Assert.Equal((98_715m, 0m), (retirement.TotalMarketValue!.Value, retirement.ExcludedBrokerageCash!.Value));

        var brokerage = await GetAsync<AllocationResult>(client,
            Url(s.Ledger.LedgerId, $"asOf=2026-10-31&accountIds={s.Brokerage.Id}"));
        Assert.Equal((50_005.80m, 2_104.60m), (brokerage.TotalMarketValue!.Value, brokerage.ExcludedBrokerageCash!.Value));

        var equity = await GetAsync<AllocationHoldingsResult>(client,
            HoldingsUrl(s.Ledger.LedgerId, $"asOf=2026-10-31&accountIds={s.Retirement.Id}&bucket=equity"));
        Assert.Equal((s.UsTotal, 56_316m), (equity.Holdings.Single().SecurityId, equity.Total!.Value));
    }

    /// <summary>The home Investments widget sends only a grouping and its today: no
    /// <c>dimension</c>, no <c>asOf</c>. It reads the end of that today, as before.</summary>
    [Fact]
    public async Task The_home_widgets_request_reads_today()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        foreach (var grouping in new[] { "AssetClass", "Region", "Vehicle", "Security", "Account" })
        {
            var r = await GetAsync<AllocationResult>(client,
                $"/api/ledgers/{s.Ledger.LedgerId}/reports/allocation?grouping={grouping}&today={Today}");
            Assert.Equal(new DateTime(2026, 11, 29, 0, 0, 0, DateTimeKind.Utc).AddTicks(-10), r.AsOf);
            Assert.Equal(148_720.80m, r.TotalMarketValue);
        }
    }

    [Fact]
    public async Task What_the_report_cannot_read_is_refused()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var id = s.Ledger.LedgerId;

        Assert.Contains("grouping must be AssetClass, Region, Vehicle, Security or Account.",
            await RefusedAsync(client, Url(id, "grouping=Type")));
        Assert.Contains("asOf must be today or earlier.", await RefusedAsync(client, Url(id, "asOf=2026-11-29")));
        Assert.Contains("accountIds must name the ledger's investment accounts.",
            await RefusedAsync(client, Url(id, $"accountIds={s.Bank.Id}")));

        Assert.Contains("bucket must be an allocation row's label.", await RefusedAsync(client, HoldingsUrl(id, "grouping=Region")));
        Assert.Contains("bucket names no figure of this report.",
            await RefusedAsync(client, HoldingsUrl(id, "bucket=real_assets")));
        Assert.Contains("bucketId must be a GUID.",
            await RefusedAsync(client, HoldingsUrl(id, "grouping=Security&bucket=USTM")));
        Assert.Contains("bucketId names no figure of this report.",
            await RefusedAsync(client, HoldingsUrl(id, $"grouping=Account&bucketId={s.Bank.Id}")));
    }
}
