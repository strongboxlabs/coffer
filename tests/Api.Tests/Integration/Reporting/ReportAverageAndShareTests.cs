using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The figures beside each group's total (ADR-0104 D4): the periods a window holds, each
/// group's average per period and its share of the total, computed on the server
/// (ADR-0109 D8) from unrounded figures and rounded once at their destination: money at
/// its currency's places, a share to one decimal. None adds two currencies (ADR-0114 D7).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ReportAverageAndShareTests : DatabaseTest
{
    public ReportAverageAndShareTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(string day) =>
        DateOnly.Parse(day, CultureInfo.InvariantCulture).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

    private static readonly DateTime January = new(2026, 1, 15, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime March = new(2026, 3, 15, 12, 0, 0, DateTimeKind.Utc);

    private ReportingRepository Reporting() => new(Db.NewDbContext(), TimeProvider.System);

    /// <summary>The first quarter of 2026, by <paramref name="bucket"/>.</summary>
    private Task<ReportResult> QuarterAsync(
        Guid ledgerId, ReportGroupBy groupBy = ReportGroupBy.Category,
        ReportTimeBucket bucket = ReportTimeBucket.Month, ReportMeasure measure = ReportMeasure.Spending, int? topN = null) =>
        Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = ledgerId,
            Measure = measure,
            TimeBucket = bucket,
            GroupBy = groupBy,
            FromUtc = Utc("2026-01-01"),
            ToUtc = Utc("2026-04-01"),
            TopN = topN,
        });

    private static ReportGroupTotal Group(ReportResult result, AccountRow row) =>
        Assert.Single(result.GroupTotals!, g => g.GroupId == row.Id);

    private sealed record TwoCategories(SyntheticLedger Ledger, AccountRow Bank, AccountRow First, AccountRow Second);

    /// <summary>Category A: one spend in January. Category B: a smaller one in January and
    /// another in March.</summary>
    private async Task<TwoCategories> SeedTwoAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var first = await ledger.AddCategoryAsync("Category A");
        var second = await ledger.AddCategoryAsync("Category B");
        await ledger.AddTransactionPairAsync(first.Id, bank.Id, 100m, January);
        await ledger.AddTransactionPairAsync(second.Id, bank.Id, 10m, January);
        await ledger.AddTransactionPairAsync(second.Id, bank.Id, 20m, March);
        return new TwoCategories(ledger, bank, first, second);
    }

    [Fact]
    public async Task Each_average_divides_by_every_period_of_the_window_and_is_rounded_at_the_currencys_places()
    {
        var seed = await SeedTwoAsync();

        var result = await QuarterAsync(seed.Ledger.LedgerId);

        // Three months, February's empty one among them.
        Assert.Equal(3, result.PeriodCount);
        // A figure over three periods, at the dollar's two places, not four.
        Assert.Equal(33.33m, Group(result, seed.First).Average);
        Assert.Equal(10m, Group(result, seed.Second).Average);
        Assert.Equal(130m, result.Total);
        Assert.Equal(43.33m, result.AverageTotal);
    }

    [Fact]
    public async Task With_no_periods_or_a_window_open_at_an_end_there_is_no_average()
    {
        var seed = await SeedTwoAsync();

        var none = await QuarterAsync(seed.Ledger.LedgerId, bucket: ReportTimeBucket.None);
        var openEnd = await Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = seed.Ledger.LedgerId,
            TimeBucket = ReportTimeBucket.Month,
            FromUtc = Utc("2026-01-01"),
        });

        foreach (var result in new[] { none, openEnd })
        {
            Assert.Null(result.PeriodCount);
            Assert.Null(result.AverageTotal);
            Assert.All(result.GroupTotals!, g => Assert.Null(g.Average));
        }
    }

    [Theory]
    // A fixed range from mid-February to mid-August by quarter: Q1 and Q3 partial, Q2 whole.
    [InlineData("static", "2026-02-15", "2026-08-15", ReportTimeBucket.Quarter, 3)]
    [InlineData("static", "2026-01-01", "2027-01-01", ReportTimeBucket.Day, 365)]
    // The last three months to date on 25 November: September, October and November so far.
    [InlineData("months", null, null, ReportTimeBucket.Month, 3)]
    // The last 30 days on 25 November, from 27 October: two months, both partial.
    [InlineData("days", null, null, ReportTimeBucket.Month, 2)]
    public async Task A_partial_first_or_last_period_counts_as_a_period(
        string window, string? from, string? to, ReportTimeBucket bucket, int periods)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var spec = window switch
        {
            "static" => new ReportSpec { LedgerId = ledger.LedgerId, TimeBucket = bucket, FromUtc = Utc(from!), ToUtc = Utc(to!) },
            "months" => new ReportSpec
            {
                LedgerId = ledger.LedgerId, TimeBucket = bucket, DateMode = ReportDateMode.Sliding,
                WindowCount = 3, WindowUnit = ReportWindowUnit.Month, WindowAlignToPeriod = true,
            },
            _ => new ReportSpec
            {
                LedgerId = ledger.LedgerId, TimeBucket = bucket, DateMode = ReportDateMode.Sliding,
                WindowCount = 30, WindowUnit = ReportWindowUnit.Day,
            },
        };

        var result = await Reporting().SummarizeAsync(spec, new DateOnly(2026, 11, 25));

        Assert.Equal(periods, result.PeriodCount);
        Assert.Equal(periods, result.PeriodTotals!.Count);
    }

    [Fact]
    public async Task Each_share_is_of_the_total_to_one_decimal()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var first = await ledger.AddCategoryAsync("Category A");
        var second = await ledger.AddCategoryAsync("Category B");
        await ledger.AddTransactionPairAsync(first.Id, bank.Id, 1m, January);
        await ledger.AddTransactionPairAsync(second.Id, bank.Id, 2m, January);

        var result = await QuarterAsync(ledger.LedgerId);

        Assert.Equal((33.3m, 66.7m), (Group(result, first).Percent, Group(result, second).Percent));
    }

    [Fact]
    public async Task Under_rollup_a_parents_share_is_its_subtrees()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var parent = await ledger.AddCategoryAsync("Category A");
        var child = await ledger.AddCategoryAsync("Category A1", parentId: parent.Id);
        var other = await ledger.AddCategoryAsync("Category B");
        await ledger.AddTransactionPairAsync(parent.Id, bank.Id, 10m, January);
        await ledger.AddTransactionPairAsync(child.Id, bank.Id, 30m, January);
        await ledger.AddTransactionPairAsync(other.Id, bank.Id, 60m, January);

        var result = await Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = ledger.LedgerId,
            TimeBucket = ReportTimeBucket.Month,
            FromUtc = Utc("2026-01-01"),
            ToUtc = Utc("2026-04-01"),
            Rollup = true,
        });

        Assert.Equal((40.0m, 30.0m, 60.0m), (Group(result, parent).Percent, Group(result, child).Percent, Group(result, other).Percent));
        // The parent's average is its subtree's too.
        Assert.Equal(13.33m, Group(result, parent).Average);
    }

    [Fact]
    public async Task There_is_no_share_of_a_net_total_or_of_a_zero_one_and_a_refund_can_take_one_past_100()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var first = await ledger.AddCategoryAsync("Category A");
        var refunded = await ledger.AddCategoryAsync("Category B");
        var salary = await ledger.AddCategoryAsync("Category C", "income");
        await ledger.AddTransactionPairAsync(first.Id, bank.Id, 100m, January);
        // A refund: money back into the account from Category B.
        await ledger.AddTransactionPairAsync(bank.Id, refunded.Id, 50m, January);
        await ledger.AddTransactionPairAsync(bank.Id, salary.Id, 1000m, January);

        var spending = await QuarterAsync(ledger.LedgerId);
        // The refund leaves a total smaller than the spend: the spend's share is past a
        // whole, and the refund's below none.
        Assert.Equal(50m, spending.Total);
        Assert.Equal((200.0m, -100.0m), (Group(spending, first).Percent, Group(spending, refunded).Percent));

        // Income less spending can sit near zero or below it: no share of it.
        var net = await QuarterAsync(ledger.LedgerId, measure: ReportMeasure.Net);
        Assert.All(net.GroupTotals!, g => Assert.Null(g.Percent));
        Assert.All(net.GroupTotals!, g => Assert.NotNull(g.Average));

        // A refund that cancels the spending leaves a total of nothing to take a share of.
        await ledger.AddTransactionPairAsync(bank.Id, first.Id, 50m, January);
        var cancelled = await QuarterAsync(ledger.LedgerId);
        Assert.Equal(0m, cancelled.Total);
        Assert.All(cancelled.GroupTotals!, g => Assert.Null(g.Percent));
    }

    [Fact]
    public async Task A_total_that_rounds_to_nothing_at_its_currencys_places_has_no_shares()
    {
        // A USD ledger. Euros spent on Category A and refunded from Category B three days
        // later, converted at the two days' rates: a total under a cent, which the dollar's
        // two places show as nothing. No group is a share of it.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var euro = await ledger.AddBankAccountAsync("Account B", currencyCode: "EUR");
        var first = await ledger.AddCategoryAsync("Category A");
        var second = await ledger.AddCategoryAsync("Category B");
        await ledger.AddTransactionPairAsync(first.Id, euro.Id, 10m, Utc("2026-01-10").AddHours(12));
        await ledger.AddTransactionPairAsync(euro.Id, second.Id, 10m, Utc("2026-01-13").AddHours(12));
        await BenchmarkSeed.SeedRatesAsync(
            Db, ledger, "EUR", "USD", new DateOnly(2026, 1, 1), new DateOnly(2026, 3, 31), new DateOnly(2026, 3, 31),
            day => day < new DateOnly(2026, 1, 13) ? 1.0801m : 1.0800m);

        var result = await QuarterAsync(ledger.LedgerId);

        Assert.Equal(0.001m, result.Total);
        Assert.Equal((10.801m, -10.8m), (Group(result, first).Amount!.Value, Group(result, second).Amount!.Value));
        Assert.All(result.GroupTotals!, g => Assert.Null(g.Percent));
    }

    [Fact]
    public async Task A_tags_share_is_of_the_tag_total_which_counts_a_posting_once_per_tag()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var tagged = await ledger.AddTransactionPairAsync(category.Id, bank.Id, 100m, January);
        await ledger.AddTransactionPairAsync(category.Id, bank.Id, 50m, January);
        var first = await ledger.AddLegTagAsync(tagged.ToTxnId, "Tag A");
        var second = await ledger.AddLegTagAsync(tagged.ToTxnId, "Tag B");

        var result = await QuarterAsync(ledger.LedgerId, ReportGroupBy.Tag);

        // The tagged posting counts under each of its two tags and the untagged one once:
        // each share is of that total, which counts the tagged posting twice.
        Assert.Equal(250m, result.Total);
        var shares = result.GroupTotals!.ToDictionary(g => g.GroupName, g => g.Percent);
        Assert.Equal(40.0m, shares["Tag A"]);
        Assert.Equal(40.0m, shares["Tag B"]);
        Assert.Equal(20.0m, shares["(untagged)"]);
        Assert.Contains(result.GroupTotals!, g => g.GroupId == first);
        Assert.Contains(result.GroupTotals!, g => g.GroupId == second);
    }

    private sealed record ThreeCurrencies(SyntheticLedger Ledger, AccountRow Home, AccountRow Euro, AccountRow Yen);

    /// <summary>
    /// A USD ledger: Account A (USD), Account B (EUR) and Account C (JPY) each spend on
    /// Category A in January.
    /// </summary>
    private async Task<ThreeCurrencies> SeedThreeCurrenciesAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var home = await ledger.AddBankAccountAsync("Account A");
        var euro = await ledger.AddBankAccountAsync("Account B", currencyCode: "EUR");
        var yen = await ledger.AddBankAccountAsync("Account C", currencyCode: "JPY");
        var category = await ledger.AddCategoryAsync("Category A");
        await ledger.AddTransactionPairAsync(category.Id, home.Id, 100m, January);
        await ledger.AddTransactionPairAsync(category.Id, euro.Id, 60m, January);
        await ledger.AddTransactionPairAsync(category.Id, yen.Id, 1000m, January);
        return new ThreeCurrencies(ledger, home, euro, yen);
    }

    private Task SeedEuroAsync(SyntheticLedger ledger) => BenchmarkSeed.SeedRatesAsync(
        Db, ledger, "EUR", "USD", new DateOnly(2026, 1, 1), new DateOnly(2026, 3, 31), new DateOnly(2026, 3, 31), _ => 1.5m);

    private Task SeedYenAsync(SyntheticLedger ledger) => BenchmarkSeed.SeedRatesAsync(
        Db, ledger, "JPY", "USD", new DateOnly(2026, 1, 1), new DateOnly(2026, 3, 31), new DateOnly(2026, 3, 31), _ => 0.01m);

    [Fact]
    public async Task By_account_a_share_comes_from_converted_figures_and_an_average_stays_in_the_accounts_currency()
    {
        var seed = await SeedThreeCurrenciesAsync();
        await SeedEuroAsync(seed.Ledger);
        await SeedYenAsync(seed.Ledger);

        var result = await QuarterAsync(seed.Ledger.LedgerId, ReportGroupBy.Account);

        // Each account's figure converted at its currency's rate, then added: the total in dollars.
        Assert.Equal(200m, result.Total);
        var home = Group(result, seed.Home);
        var euro = Group(result, seed.Euro);
        var yen = Group(result, seed.Yen);
        // Each account's share is of its converted figure, not of its own amount.
        Assert.Equal((50.0m, 45.0m, 5.0m), (home.Percent, euro.Percent, yen.Percent));
        // Each average in the account's own currency, at its places: the yen account's is
        // whole yen, yen having no minor unit.
        Assert.Equal(("USD", 33.33m), (home.CurrencyCode, home.Average));
        Assert.Equal(("EUR", 20m), (euro.CurrencyCode, euro.Average));
        Assert.Equal(("JPY", 333m), (yen.CurrencyCode, yen.Average));
        Assert.Equal(66.67m, result.AverageTotal);
    }

    [Fact]
    public async Task A_missing_rate_withholds_every_share_and_each_average_that_needs_it()
    {
        var seed = await SeedThreeCurrenciesAsync();
        // No yen rate.
        await SeedEuroAsync(seed.Ledger);
        var why = new RateUnavailable("JPY", "USD", DateOnly.FromDateTime(January));

        var byAccount = await QuarterAsync(seed.Ledger.LedgerId, ReportGroupBy.Account);

        Assert.Null(byAccount.Total);
        Assert.Equal([why], byAccount.RateUnavailable);
        Assert.Null(byAccount.AverageTotal);
        // A share needs the total, so none has one; each account's own average needs no rate.
        Assert.All(byAccount.GroupTotals!, g => Assert.Null(g.Percent));
        Assert.Equal(333m, Group(byAccount, seed.Yen).Average);
        Assert.Equal(20m, Group(byAccount, seed.Euro).Average);

        // By category the group combines accounts, so its figure and its average need the rate.
        var byCategory = await QuarterAsync(seed.Ledger.LedgerId);
        var category = Assert.Single(byCategory.GroupTotals!);
        Assert.Equal(((decimal?)null, (decimal?)null, (decimal?)null), (category.Amount, category.Average, category.Percent));
        Assert.Equal([why], category.RateUnavailable);
    }

    [Fact]
    public async Task A_converted_average_is_rounded_once_from_the_unrounded_figure()
    {
        // A euro figure at a rate that leaves a converted figure with a residue past four
        // places, kept to the four places a converted figure keeps, on a half cent. Its
        // average over one month is rounded once, from the unrounded figure, at the
        // dollar's places; rounding the four-place figure again would round the half cent up.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var euro = await ledger.AddBankAccountAsync("Account B", currencyCode: "EUR");
        var category = await ledger.AddCategoryAsync("Category A");
        await ledger.AddTransactionPairAsync(category.Id, euro.Id, 10m, January);
        await BenchmarkSeed.SeedRatesAsync(
            Db, ledger, "EUR", "USD", new DateOnly(2026, 1, 1), new DateOnly(2026, 1, 31), new DateOnly(2026, 1, 31), _ => 1.000495m);

        var result = await Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = ledger.LedgerId,
            TimeBucket = ReportTimeBucket.Month,
            FromUtc = Utc("2026-01-01"),
            ToUtc = Utc("2026-02-01"),
        });

        var group = Assert.Single(result.GroupTotals!);
        Assert.Equal(10.005m, group.Amount);
        Assert.Equal(10.00m, group.Average);
        Assert.Equal(10.00m, result.AverageTotal);
    }

    [Fact]
    public async Task The_rest_has_an_average_and_a_share_of_its_own()
    {
        var seed = await SeedTwoAsync();

        // Category A kept; Category B's two spends are the rest.
        var result = await QuarterAsync(seed.Ledger.LedgerId, topN: 1);

        var rest = Assert.IsType<ReportRest>(result.Rest);
        Assert.Equal((30m, 10m, 23.1m), (rest.Total, rest.Average, rest.Percent));
    }

    [Fact]
    public async Task A_category_kind_group_names_its_kind()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var spent = await ledger.AddCategoryAsync("Category A");
        var earned = await ledger.AddCategoryAsync("Category B", "income");
        await ledger.AddTransactionPairAsync(spent.Id, bank.Id, 40m, January);
        await ledger.AddTransactionPairAsync(bank.Id, earned.Id, 100m, January);

        var result = await QuarterAsync(ledger.LedgerId, ReportGroupBy.CategoryKind, measure: ReportMeasure.Net);

        Assert.Equal(
            new Dictionary<string, string?> { ["expense"] = "Expense", ["income"] = "Income" },
            result.GroupTotals!.ToDictionary(g => g.GroupName, g => g.Kind));
        Assert.All(result.Rows, r => Assert.Equal(r.GroupName == "income" ? "Income" : "Expense", r.Kind));

        // Every other grouping leaves it unset.
        var byCategory = await QuarterAsync(ledger.LedgerId, measure: ReportMeasure.Net);
        Assert.All(byCategory.GroupTotals!, g => Assert.Null(g.Kind));
        Assert.All(byCategory.Rows, r => Assert.Null(r.Kind));
    }

    [Fact]
    public async Task The_endpoint_sends_every_figure_and_null_where_one_does_not_apply()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var spent = await ledger.AddCategoryAsync("Category A");
        var earned = await ledger.AddCategoryAsync("Category B", "income");
        await ledger.AddTransactionPairAsync(spent.Id, bank.Id, 40m, January);
        await ledger.AddTransactionPairAsync(bank.Id, earned.Id, 100m, January);
        await using var factory = new ApiFactory(Db);
        var cookie = await ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var body = await client.GetFromJsonAsync<JsonElement>(
            $"/api/ledgers/{ledger.LedgerId}/reports/summary?measure=Net&groupBy=CategoryKind&bucket=Month"
            + "&dateMode=Static&from=2026-01-01T00:00:00Z&to=2026-04-01T00:00:00Z");

        Assert.Equal(3, body.GetProperty("periodCount").GetInt32());
        Assert.Equal(20m, body.GetProperty("averageTotal").GetDecimal());
        Assert.Equal(JsonValueKind.Null, body.GetProperty("previous").ValueKind);
        var income = body.GetProperty("groupTotals").EnumerateArray()
            .Single(g => g.GetProperty("groupName").GetString() == "income");
        Assert.Equal(
            ["groupId", "groupName", "amount", "currencyCode", "groupPath", "kind", "average", "percent", "previous", "change", "changePercent"],
            income.EnumerateObject().Select(p => p.Name).ToArray());
        Assert.Equal("Income", income.GetProperty("kind").GetString());
        Assert.Equal(33.33m, income.GetProperty("average").GetDecimal());
        // Under Net there is no share.
        Assert.Equal(JsonValueKind.Null, income.GetProperty("percent").ValueKind);
        var row = body.GetProperty("rows").EnumerateArray().First(r => r.GetProperty("groupName").GetString() == "income");
        Assert.Equal("Income", row.GetProperty("kind").GetString());
    }
}
