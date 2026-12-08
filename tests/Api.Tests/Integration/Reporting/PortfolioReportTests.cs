using System.Net;
using System.Net.Http.Json;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsReportSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /reports/portfolio</c> and <c>/reports/portfolio/lots</c> (ADR-0118): what was
/// held on a day, by security or by account, with each brokerage's cash; the lots of a row,
/// which add up exactly to the row the user clicked.
/// </summary>
/// <remarks>
/// The figures are a synthetic portfolio's (<see cref="HoldingsReportSeed"/>), seeded through
/// real trades and closes.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class PortfolioReportTests : DatabaseTest
{
    public PortfolioReportTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static string Url(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/portfolio?today={Today}{(query.Length == 0 ? "" : "&" + query)}";

    private static string LotsUrl(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/portfolio/lots?today={Today}&{query}";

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

    private static void AssertFigures(PortfolioFigures f, decimal? value, decimal? cost, decimal? gain, decimal? gainPct, decimal? pct)
    {
        Assert.Equal(value, f.Value);
        Assert.Equal(cost, f.CostBasis);
        Assert.Equal(gain, f.UnrealizedGain);
        Assert.Equal(gainPct, f.GainPercent);
        Assert.Equal(pct, f.PercentOfPortfolio);
    }

    [Fact]
    public async Task By_security_on_a_day_each_holding_has_its_figures_with_the_brokerage_cash_last()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<PortfolioResult>(client, Url(s.Ledger.LedgerId, "asOf=2026-10-31"));

        Assert.Equal(new DateOnly(2026, 10, 31), r.AsOf);
        Assert.Equal(new DateTime(2026, 10, 31, 23, 59, 59, 999, DateTimeKind.Utc).AddTicks(9990), r.AsOfUtc);
        Assert.Equal("Security", r.Grouping);
        Assert.Equal("USD", r.CurrencyCode);
        var group = Assert.Single(r.Groups);
        Assert.Null(group.GroupId);
        Assert.Null(group.Subtotal);

        Assert.Equal(
            ["US Total Market Index", "Bond Index", "Large-Cap Stock B", "International Index", "Money Market Fund", "Cash"],
            group.Rows.Select(x => x.Name));
        var us = group.Rows[0];
        Assert.Equal(("security", s.UsTotal, "USTM", (Guid?)null), (us.Kind, us.SecurityId!.Value, us.Ticker, us.AccountId));
        Assert.Equal(590m, us.Quantity);
        Assert.Equal(148.20m, us.Price);
        Assert.Equal("close", us.PricedFrom);
        AssertFigures(us.Figures, 87_438m, 66_160m, 21_278m, 32.2m, 58.0m);
        AssertFigures(group.Rows[1].Figures, 38_986.50m, 40_290m, -1_303.50m, -3.2m, 25.8m);
        AssertFigures(group.Rows[2].Figures, 9_568.80m, 7_740.50m, 1_828.30m, 23.6m, 6.3m);
        AssertFigures(group.Rows[3].Figures, 9_315m, 9_012m, 303m, 3.4m, 6.2m);
        AssertFigures(group.Rows[4].Figures, 3_412.50m, 3_412.50m, 0m, 0m, 2.3m);

        var cash = group.Rows[5];
        Assert.Equal(("cash", (Guid?)s.Brokerage.Id, "Brokerage"), (cash.Kind, cash.AccountId, cash.AccountName));
        Assert.Null(cash.SecurityId);
        Assert.Null(cash.Quantity);
        Assert.Null(cash.Price);
        Assert.Null(cash.PricedFrom);
        AssertFigures(cash.Figures, 2_104.60m, null, null, null, 1.4m);

        // The total's value includes the cash; its cost and gain are the securities'.
        AssertFigures(r.Total, 150_825.40m, 126_615m, 22_105.80m, 17.5m, 100m);
        Assert.Null(r.RateUnavailable);
    }

    [Fact]
    public async Task By_account_each_brokerage_is_a_group_with_its_subtotal_and_its_own_cash()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<PortfolioResult>(client, Url(s.Ledger.LedgerId, "asOf=2026-10-31&grouping=Account"));

        Assert.Equal("Account", r.Grouping);
        Assert.Equal(["Brokerage", "Retirement Account"], r.Groups.Select(g => g.GroupName));
        var brokerage = r.Groups[0];
        Assert.Equal(s.Brokerage.Id, brokerage.GroupId);
        Assert.Equal(["US Total Market Index", "Large-Cap Stock B", "International Index", "Cash"],
            brokerage.Rows.Select(x => x.Name));
        Assert.All(brokerage.Rows, x => Assert.Equal(s.Brokerage.Id, x.AccountId));
        Assert.Equal(210m, brokerage.Rows[0].Quantity);
        AssertFigures(brokerage.Rows[0].Figures, 31_122m, 24_360m, 6_762m, 27.8m, 20.6m);
        AssertFigures(brokerage.Rows[3].Figures, 2_104.60m, null, null, null, 1.4m);
        AssertFigures(brokerage.Subtotal!, 52_110.40m, 41_112.50m, 8_893.30m, 21.6m, 34.6m);

        var retirement = r.Groups[1];
        // No cash row: the Retirement Account's cash is zero.
        Assert.Equal(["US Total Market Index", "Bond Index", "Money Market Fund"], retirement.Rows.Select(x => x.Name));
        AssertFigures(retirement.Subtotal!, 98_715m, 85_502.50m, 13_212.50m, 15.5m, 65.4m);

        AssertFigures(r.Total, 150_825.40m, 126_615m, 22_105.80m, 17.5m, 100m);
    }

    [Fact]
    public async Task A_rows_lots_are_its_open_lots_and_add_up_to_the_row_exactly()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var lots = await GetAsync<PortfolioLotsResult>(client,
            LotsUrl(s.Ledger.LedgerId, $"asOf=2026-10-31&securityId={s.UsTotal}"));

        Assert.Equal((new DateOnly(2026, 10, 31), s.UsTotal, "US Total Market Index", "USTM", (Guid?)null),
            (lots.AsOf, lots.SecurityId, lots.Name, lots.Ticker, lots.AccountId));
        Assert.Equal(
            new[]
            {
                new PortfolioLot(s.Retirement.Id, "Retirement Account", new DateOnly(2020, 9, 10), 200m, 20_200m, 29_640m, 9_440m, "Long"),
                new PortfolioLot(s.Brokerage.Id, "Brokerage", new DateOnly(2021, 3, 15), 120m, 11_850m, 17_784m, 5_934m, "Long"),
                new PortfolioLot(s.Brokerage.Id, "Brokerage", new DateOnly(2023, 6, 2), 90m, 12_510m, 13_338m, 828m, "Long"),
                new PortfolioLot(s.Retirement.Id, "Retirement Account", new DateOnly(2026, 2, 20), 180m, 21_600m, 26_676m, 5_076m, "Short"),
            },
            lots.Lots);
        Assert.Equal(new PortfolioLotTotal(590m, 66_160m, 87_438m, 21_278m), lots.Total);
        Assert.Equal(590m, lots.Quantity);
        Assert.Equal("USD", lots.CurrencyCode);
    }

    /// <summary>The gate (ADR-0117 D2): every security row of both groupings opens lots
    /// whose total EQUALS the row, and whose lines add to that total.</summary>
    [Theory]
    [InlineData("Security")]
    [InlineData("Account")]
    public async Task Every_rows_lots_total_equals_the_row_and_the_lines_add_to_it(string grouping)
    {
        var s = await CreateAsync(Db);
        // A position whose value does not split evenly by quantity: three single-share lots.
        var odd = await s.Ledger.AddSecurityAsync("Odd Lot Fund", "ODDL");
        var bh = s.Brokerage.HoldingsAccountId!.Value;
        for (var i = 0; i < 3; i++)
            await s.Ledger.AddInvestmentBuyAsync(s.Brokerage.Id, bh, odd, 1m, 10m + i, Utc(2026, 1, 5 + i));
        await s.Ledger.AddSecurityPriceAsync(odd, 10.005m, Utc(2026, 10, 30));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var report = await GetAsync<PortfolioResult>(client, Url(s.Ledger.LedgerId, $"asOf=2026-10-31&grouping={grouping}"));
        var rows = report.Groups.SelectMany(g => g.Rows).Where(x => x.Kind == "security").ToList();
        Assert.Equal(grouping == "Account" ? 7 : 6, rows.Count);

        foreach (var row in rows)
        {
            var account = row.AccountId is { } a ? $"&accountId={a}" : "";
            var lots = await GetAsync<PortfolioLotsResult>(client, LotsUrl(s.Ledger.LedgerId,
                $"asOf=2026-10-31&grouping={grouping}&securityId={row.SecurityId}{account}"));

            Assert.Equal(row.Quantity, lots.Total.Quantity);
            Assert.Equal(row.Figures.CostBasis, lots.Total.Cost);
            Assert.Equal(row.Figures.Value, lots.Total.Value);
            Assert.Equal(row.Figures.UnrealizedGain, lots.Total.UnrealizedGain);
            Assert.Equal(lots.Total.Quantity, lots.Lots.Sum(l => l.Quantity));
            Assert.Equal(lots.Total.Cost, lots.Lots.Sum(l => l.Cost));
            Assert.Equal(lots.Total.Value, lots.Lots.Sum(l => l.Value));
            Assert.Equal(lots.Total.UnrealizedGain, lots.Lots.Sum(l => l.UnrealizedGain));
            Assert.Equal(row.CurrencyCode, lots.CurrencyCode);
        }

        var oddLots = await GetAsync<PortfolioLotsResult>(client,
            LotsUrl(s.Ledger.LedgerId, $"asOf=2026-10-31&securityId={odd}"));
        Assert.Equal(30.015m, oddLots.Total.Value);
        Assert.Equal([10.01m, 10.01m, 9.995m], oddLots.Lots.Select(l => l.Value));
    }

    [Fact]
    public async Task By_account_a_rows_lots_are_that_brokerages_alone()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var lots = await GetAsync<PortfolioLotsResult>(client, LotsUrl(s.Ledger.LedgerId,
            $"asOf=2026-10-31&grouping=Account&securityId={s.UsTotal}&accountId={s.Brokerage.Id}"));

        Assert.Equal(s.Brokerage.Id, lots.AccountId);
        Assert.Equal([new DateOnly(2021, 3, 15), new DateOnly(2023, 6, 2)], lots.Lots.Select(l => l.AcquiredOn));
        Assert.Equal(new PortfolioLotTotal(210m, 24_360m, 31_122m, 6_762m), lots.Total);
    }

    [Fact]
    public async Task As_of_presets_resolve_on_the_callers_today_and_today_is_the_default()
    {
        var s = await CreateAsync(Db);
        // A later close: today's value differs from the month end's.
        await s.Ledger.AddSecurityPriceAsync(s.UsTotal, 150m, Utc(2026, 11, 20));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var monthEnd = await GetAsync<PortfolioResult>(client, Url(s.Ledger.LedgerId, "asOf=EndOfLastMonth"));
        Assert.Equal(new DateOnly(2026, 10, 31), monthEnd.AsOf);
        Assert.Equal(150_825.40m, monthEnd.Total.Value);

        var today = await GetAsync<PortfolioResult>(client, Url(s.Ledger.LedgerId, ""));
        Assert.Equal(new DateOnly(2026, 11, 28), today.AsOf);
        Assert.Equal(150_825.40m + 590m * (150m - 148.20m), today.Total.Value);
    }

    [Fact]
    public async Task The_account_and_security_filters_narrow_the_rows_and_one_account_is_in_its_currency()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var retirement = await GetAsync<PortfolioResult>(client,
            Url(s.Ledger.LedgerId, $"asOf=2026-10-31&accountIds={s.Retirement.Id}"));
        Assert.Equal(["US Total Market Index", "Bond Index", "Money Market Fund"], retirement.Groups.Single().Rows.Select(x => x.Name));
        Assert.Equal(380m, retirement.Groups.Single().Rows[0].Quantity);
        AssertFigures(retirement.Total, 98_715m, 85_502.50m, 13_212.50m, 15.5m, 100m);

        // A securities filter names securities: no cash row.
        var one = await GetAsync<PortfolioResult>(client,
            Url(s.Ledger.LedgerId, $"asOf=2026-10-31&securityIds={s.UsTotal}&securityIds={s.LargeCap}"));
        Assert.Equal(["US Total Market Index", "Large-Cap Stock B"], one.Groups.Single().Rows.Select(x => x.Name));
        AssertFigures(one.Total, 97_006.80m, 73_900.50m, 23_106.30m, 31.3m, 100m);
        Assert.Equal(90.1m, one.Groups.Single().Rows[0].Figures.PercentOfPortfolio);
    }

    [Fact]
    public async Task Each_price_says_where_it_came_from()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var h = brokerage.HoldingsAccountId!.Value;
        var closed = await ledger.AddSecurityAsync("Closed Fund", "CLSD");
        var traded = await ledger.AddSecurityAsync("Traded Fund", "TRDD");
        var carried = await ledger.AddSecurityAsync("Carried Fund", "CRRD");
        await ledger.AddInvestmentBuyAsync(brokerage.Id, h, closed, 10m, 10m, Utc(2026, 1, 5));
        await ledger.AddSecurityPriceAsync(closed, 12m, Utc(2026, 2, 1));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, h, traded, 10m, 20m, Utc(2026, 1, 5));
        await ledger.AddSharesInAsync(brokerage.Id, h, bank.Id, carried, 10m, 300m, Utc(2026, 1, 5));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var r = await GetAsync<PortfolioResult>(client, Url(ledger.LedgerId, "asOf=2026-10-31"));

        var rows = r.Groups.Single().Rows.Where(x => x.Kind == "security").ToDictionary(x => x.Name);
        Assert.Equal("close", rows["Closed Fund"].PricedFrom);
        Assert.Equal("trade", rows["Traded Fund"].PricedFrom);
        Assert.Equal("cost", rows["Carried Fund"].PricedFrom);
        Assert.Equal(300m, rows["Carried Fund"].Figures.Value);
        Assert.Equal(30m, rows["Carried Fund"].Price);
    }

    [Fact]
    public async Task A_brokerage_in_another_currency_converts_in_the_total_and_stays_its_own_in_its_group()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bankUsd = await ledger.AddBankAccountAsync("Checking");
        var bankEur = await ledger.AddBankAccountAsync("Konto", currencyCode: "EUR");
        var usd = await ledger.AddInvestmentAccountAsync("Brokerage USD");
        var eur = await ledger.AddInvestmentAccountAsync("Brokerage EUR", currencyCode: "EUR");
        var usdFund = await ledger.AddSecurityAsync("Fund USD", "USDF");
        var eurFund = await ledger.AddSecurityAsync("Fund EUR", "EURF");
        await ledger.AddTransactionPairAsync(usd.Id, bankUsd.Id, 1_000m, Utc(2026, 1, 2));
        await ledger.AddTransactionPairAsync(eur.Id, bankEur.Id, 1_550m, Utc(2026, 1, 2));
        await ledger.AddInvestmentBuyAsync(usd.Id, usd.HoldingsAccountId!.Value, usdFund, 5m, 200m, Utc(2026, 1, 5));
        await ledger.AddInvestmentBuyAsync(eur.Id, eur.HoldingsAccountId!.Value, eurFund, 10m, 100m, Utc(2026, 1, 5));
        await ledger.AddInvestmentBuyAsync(eur.Id, eur.HoldingsAccountId!.Value, eurFund, 5m, 110m, Utc(2026, 3, 2));
        await ledger.AddSecurityPriceAsync(usdFund, 210m, Utc(2026, 10, 30));
        await ledger.AddSecurityPriceAsync(eurFund, 120m, Utc(2026, 10, 30), currencyCode: "EUR");
        await SeedRatesAsync(ledger, "EUR", "USD",
            (new DateOnly(2026, 1, 5), 1.10m), (new DateOnly(2026, 3, 2), 1.15m), (new DateOnly(2026, 10, 31), 1.20m));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var bySecurity = await GetAsync<PortfolioResult>(client, Url(ledger.LedgerId, "asOf=2026-10-31"));
        var eurRow = bySecurity.Groups.Single().Rows.Single(x => x.SecurityId == eurFund);
        Assert.Equal("USD", eurRow.CurrencyCode);
        // Value at today's rate; cost lot by lot, each at its buy day's rate.
        AssertFigures(eurRow.Figures, 2_160m, 1_732.50m, 427.50m, 24.7m, 67.3m);
        AssertFigures(bySecurity.Total, 3_210m, 2_732.50m, 477.50m, 17.5m, 100m);

        var lots = await GetAsync<PortfolioLotsResult>(client, LotsUrl(ledger.LedgerId, $"asOf=2026-10-31&securityId={eurFund}"));
        Assert.Equal([1_100m, 632.50m], lots.Lots.Select(l => l.Cost));
        Assert.Equal([1_440m, 720m], lots.Lots.Select(l => l.Value));
        Assert.Equal(new PortfolioLotTotal(15m, 1_732.50m, 2_160m, 427.50m), lots.Total);

        var byAccount = await GetAsync<PortfolioResult>(client, Url(ledger.LedgerId, "asOf=2026-10-31&grouping=Account"));
        var eurGroup = byAccount.Groups.Single(g => g.GroupId == eur.Id);
        Assert.Equal("EUR", eurGroup.CurrencyCode);
        var eurOwn = eurGroup.Rows.Single();
        Assert.Equal("EUR", eurOwn.CurrencyCode);
        AssertFigures(eurOwn.Figures, 1_800m, 1_550m, 250m, 16.1m, 67.3m);
        AssertFigures(eurGroup.Subtotal!, 1_800m, 1_550m, 250m, 16.1m, 67.3m);
        AssertFigures(byAccount.Total, 3_210m, 2_732.50m, 477.50m, 17.5m, 100m);

        var ownLots = await GetAsync<PortfolioLotsResult>(client, LotsUrl(ledger.LedgerId,
            $"asOf=2026-10-31&grouping=Account&securityId={eurFund}&accountId={eur.Id}"));
        Assert.Equal("EUR", ownLots.CurrencyCode);
        Assert.Equal([1_000m, 550m], ownLots.Lots.Select(l => l.Cost));
        Assert.Equal(new PortfolioLotTotal(15m, 1_550m, 1_800m, 250m), ownLots.Total);

        // A list of one account: the whole report is in its currency.
        var eurOnly = await GetAsync<PortfolioResult>(client, Url(ledger.LedgerId, $"asOf=2026-10-31&accountIds={eur.Id}"));
        Assert.Equal("EUR", eurOnly.CurrencyCode);
        AssertFigures(eurOnly.Total, 1_800m, 1_550m, 250m, 16.1m, 100m);
    }

    /// <summary>
    /// A foreign position whose lots, converted at their buy days' rates, fall between cents:
    /// each lot's cost is rounded at the currency's places and the last takes the rest, so the
    /// lots add to the row's cost exactly. Mutation caught: every lot's cost rounded on its own,
    /// so the rounded lots add to a cent more than the row.
    /// </summary>
    [Fact]
    public async Task Converted_lot_costs_between_cents_add_to_the_rows_cost()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bankEur = await ledger.AddBankAccountAsync("Konto", currencyCode: "EUR");
        var eur = await ledger.AddInvestmentAccountAsync("Brokerage EUR", currencyCode: "EUR");
        var eurFund = await ledger.AddSecurityAsync("Fund EUR", "EURF");
        await ledger.AddTransactionPairAsync(eur.Id, bankEur.Id, 1_550m, Utc(2026, 1, 2));
        await ledger.AddInvestmentBuyAsync(eur.Id, eur.HoldingsAccountId!.Value, eurFund, 10m, 100m, Utc(2026, 1, 5));
        await ledger.AddInvestmentBuyAsync(eur.Id, eur.HoldingsAccountId!.Value, eurFund, 5m, 110m, Utc(2026, 3, 2));
        await ledger.AddSecurityPriceAsync(eurFund, 120m, Utc(2026, 10, 30), currencyCode: "EUR");
        // Each buy's cost at its day's rate falls between cents: the first on a half cent.
        await SeedRatesAsync(ledger, "EUR", "USD",
            (new DateOnly(2026, 1, 5), 1.100005m), (new DateOnly(2026, 3, 2), 1.150001m),
            (new DateOnly(2026, 10, 31), 1.20m));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var report = await GetAsync<PortfolioResult>(client, Url(ledger.LedgerId, "asOf=2026-10-31"));
        var row = report.Groups.Single().Rows.Single(x => x.SecurityId == eurFund);
        Assert.Equal("USD", row.CurrencyCode);
        Assert.Equal(1_732.5056m, row.Figures.CostBasis);

        var lots = await GetAsync<PortfolioLotsResult>(client, LotsUrl(ledger.LedgerId, $"asOf=2026-10-31&securityId={eurFund}"));
        Assert.Equal([1_100.01m, 632.4956m], lots.Lots.Select(l => l.Cost));
        Assert.Equal(row.Figures.CostBasis, lots.Total.Cost);
        Assert.Equal(lots.Total.Cost, lots.Lots.Sum(l => l.Cost));
    }

    [Fact]
    public async Task What_the_report_cannot_read_is_refused()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var id = s.Ledger.LedgerId;

        Assert.Contains("grouping must be Security or Account.", await RefusedAsync(client, Url(id, "grouping=Type")));
        Assert.Contains("asOf must be today or earlier.", await RefusedAsync(client, Url(id, "asOf=2026-11-29")));
        Assert.Contains("asOf must be Today, EndOfLastMonth", await RefusedAsync(client, Url(id, "asOf=yesterday")));
        Assert.Contains("securityIds must be GUIDs.", await RefusedAsync(client, Url(id, "securityIds=x")));
        Assert.Contains("today must be a yyyy-MM-dd date.",
            await RefusedAsync(client, $"/api/ledgers/{id}/reports/portfolio?today=28.11.2026"));
        foreach (var notABrokerage in new[] { s.Bank.Id, s.Brokerage.HoldingsAccountId!.Value, Guid.NewGuid() })
            Assert.Contains("accountIds must name the ledger's investment accounts.",
                await RefusedAsync(client, Url(id, $"accountIds={notABrokerage}")));

        Assert.Contains("securityId must be a GUID.", await RefusedAsync(client, LotsUrl(id, "asOf=2026-10-31")));
        Assert.Contains("accountId must be a GUID.",
            await RefusedAsync(client, LotsUrl(id, $"securityId={s.UsTotal}&accountId=x")));
        // A row the report does not have: a security not held, or one brokerage's row of a
        // security only the other holds.
        Assert.Contains("securityId names no figure of this report.",
            await RefusedAsync(client, LotsUrl(id, $"asOf=2026-10-31&securityId={Guid.NewGuid()}")));
        Assert.Contains("securityId names no figure of this report.",
            await RefusedAsync(client, LotsUrl(id, $"asOf=2026-10-31&securityId={s.BondIndex}&accountId={s.Brokerage.Id}")));
        Assert.Contains("securityId names no figure of this report.",
            await RefusedAsync(client, LotsUrl(id, $"asOf=2026-10-31&securityId={s.UsTotal}&securityIds={s.BondIndex}")));
        Assert.Contains("accountId names no figure of this report.",
            await RefusedAsync(client, LotsUrl(id, $"asOf=2026-10-31&securityId={s.UsTotal}&accountId={s.Retirement.Id}&accountIds={s.Brokerage.Id}")));
    }

    [Fact]
    public async Task A_ledger_with_nothing_held_reads_as_an_empty_report()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await ledger.AddInvestmentAccountAsync("Brokerage");
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var r = await GetAsync<PortfolioResult>(client, Url(ledger.LedgerId, ""));

        Assert.Empty(r.Groups.SelectMany(g => g.Rows));
        AssertFigures(r.Total, 0m, 0m, 0m, null, null);
    }

    private static string HoldingsUrl(Guid ledgerId, Guid securityId) =>
        $"/api/ledgers/{ledgerId}/securities/{securityId}/holdings?today={Today}";

    /// <summary>Where a security is held (the security page's Held in panel): each brokerage's
    /// position in its own figures, its lots adding to them exactly, and the total EQUAL to the
    /// portfolio report's row for the security today.</summary>
    [Fact]
    public async Task A_securitys_holdings_are_its_brokerages_positions_with_lots_and_equal_the_reports_row()
    {
        var s = await CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var report = await GetAsync<PortfolioResult>(client, Url(s.Ledger.LedgerId, ""));
        var row = report.Groups.Single().Rows.Single(x => x.SecurityId == s.UsTotal);
        var byAccount = await GetAsync<PortfolioResult>(client, Url(s.Ledger.LedgerId, "grouping=Account"));

        var held = await GetAsync<SecurityHoldingsDto>(client, HoldingsUrl(s.Ledger.LedgerId, s.UsTotal));

        Assert.Equal(["Brokerage", "Retirement Account"], held.Accounts.Select(a => a.AccountName));
        Assert.Equal("USD", held.CurrencyCode);
        Assert.Equal(row.Quantity, held.TotalQuantity);
        Assert.Equal(row.Figures.CostBasis, held.TotalCostBasis);
        Assert.Equal(row.Figures.Value, held.TotalValue);
        Assert.Equal(row.Figures.UnrealizedGain, held.TotalUnrealizedGain);
        foreach (var account in held.Accounts)
        {
            var own = byAccount.Groups.Single(g => g.GroupId == account.AccountId)
                .Rows.Single(x => x.SecurityId == s.UsTotal);
            Assert.Equal(own.Quantity, account.Quantity);
            Assert.Equal(own.Figures.CostBasis, account.CostBasis);
            Assert.Equal(own.Figures.Value, account.Value);
            Assert.Equal(own.Figures.UnrealizedGain, account.UnrealizedGain);
            // The lots add to the position exactly, whatever the rounding.
            Assert.Equal(account.Quantity, account.Lots.Sum(l => l.Quantity));
            Assert.Equal(account.CostBasis, account.Lots.Sum(l => l.Cost));
            Assert.Equal(account.Value, account.Lots.Sum(l => l.Value));
            Assert.Equal(account.Lots.OrderBy(l => l.AcquiredOn).Select(l => l.AcquiredOn), account.Lots.Select(l => l.AcquiredOn));
        }
        Assert.Equal([new DateOnly(2021, 3, 15), new DateOnly(2023, 6, 2)],
            held.Accounts[0].Lots.Select(l => l.AcquiredOn));
    }

    /// <summary>A brokerage in another currency keeps its own figures and lots; the total is in
    /// the reporting currency, each lot converted at its buy day's rate.</summary>
    [Fact]
    public async Task A_securitys_holdings_in_another_currency_stay_the_brokerages_own_and_the_total_converts()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bankEur = await ledger.AddBankAccountAsync("Konto", currencyCode: "EUR");
        var eur = await ledger.AddInvestmentAccountAsync("Brokerage EUR", currencyCode: "EUR");
        var eurFund = await ledger.AddSecurityAsync("Fund EUR", "EURF");
        await ledger.AddTransactionPairAsync(eur.Id, bankEur.Id, 1_550m, Utc(2026, 1, 2));
        await ledger.AddInvestmentBuyAsync(eur.Id, eur.HoldingsAccountId!.Value, eurFund, 10m, 100m, Utc(2026, 1, 5));
        await ledger.AddInvestmentBuyAsync(eur.Id, eur.HoldingsAccountId!.Value, eurFund, 5m, 110m, Utc(2026, 3, 2));
        await ledger.AddSecurityPriceAsync(eurFund, 120m, Utc(2026, 10, 30), currencyCode: "EUR");
        await SeedRatesAsync(ledger, "EUR", "USD",
            (new DateOnly(2026, 1, 5), 1.10m), (new DateOnly(2026, 3, 2), 1.15m), (new DateOnly(2026, 10, 31), 1.20m));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var held = await GetAsync<SecurityHoldingsDto>(client, HoldingsUrl(ledger.LedgerId, eurFund));

        var account = Assert.Single(held.Accounts);
        Assert.Equal(("EUR", 15m, 1_550m, 1_800m, 250m),
            (account.CurrencyCode, account.Quantity, account.CostBasis, account.Value!.Value, account.UnrealizedGain!.Value));
        Assert.Equal([1_000m, 550m], account.Lots.Select(l => l.Cost));
        Assert.Equal([1_200m, 600m], account.Lots.Select(l => l.Value));
        Assert.Equal([100m, 110m], account.Lots.Select(l => l.UnitCost));
        Assert.Equal(("USD", 15m, 1_732.50m, 2_160m, 427.50m),
            (held.CurrencyCode, held.TotalQuantity, held.TotalCostBasis!.Value, held.TotalValue!.Value, held.TotalUnrealizedGain!.Value));
    }

    [Fact]
    public async Task A_security_held_nowhere_has_no_accounts_and_one_of_another_ledger_is_refused()
    {
        var s = await CreateAsync(Db);
        var other = await SyntheticLedger.CreateAsync(Db);
        var notHeld = await s.Ledger.AddSecurityAsync("Never Held", "NEVR");
        var foreign = await other.AddSecurityAsync("Elsewhere", "ELSE");
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var held = await GetAsync<SecurityHoldingsDto>(client, HoldingsUrl(s.Ledger.LedgerId, notHeld));
        Assert.Empty(held.Accounts);
        Assert.Equal((0m, 0m, 0m, 0m), (held.TotalQuantity, held.TotalCostBasis, held.TotalValue, held.TotalUnrealizedGain));

        var refused = await client.GetAsync(HoldingsUrl(s.Ledger.LedgerId, foreign));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, refused.StatusCode);
        Assert.Contains("security-not-in-ledger", await refused.Content.ReadAsStringAsync());
    }

    /// <summary>Stores rates for one pair, covered through the server's today, as the rate
    /// fetcher writes them (the InvestmentConversionTests seed).</summary>
    private async Task SeedRatesAsync(
        SyntheticLedger ledger, string from, string to, params (DateOnly Day, decimal Rate)[] rates)
    {
        await using var db = Db.NewAppDbContextAsUser(ledger.UserId);
        foreach (var (day, rate) in rates)
        {
            db.FxRates.Add(new FxRateRow
            {
                Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, FromCurrency = from, ToCurrency = to,
                RateDate = day, Rate = rate, Source = FxRateSource.Frankfurter,
            });
        }
        db.FxPairCoverage.Add(new FxPairCoverageRow
        {
            LedgerId = ledger.LedgerId, FromCurrency = from, ToCurrency = to,
            FetchedThroughDate = DateOnly.FromDateTime(DateTime.UtcNow),
        });
        await db.SaveChangesAsync();
    }
}
