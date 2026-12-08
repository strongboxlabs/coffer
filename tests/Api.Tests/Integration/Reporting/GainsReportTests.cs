using System.Net;
using System.Net.Http.Json;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsReportSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /reports/gains</c> and <c>/reports/gains/sales</c> (ADR-0118): realized gains by
/// security, account or tax treatment, each sale under its brokerage's tax treatment (a
/// brokerage with none is Not set, never Taxable); the sales behind a figure, which add up to
/// exactly the figure clicked; and a sale dated after today never counted.
/// </summary>
/// <remarks>
/// The figures are four synthetic sales,
/// seeded as trades and run through the FIFO recompute that writes <c>realized_gains</c>.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class GainsReportTests : DatabaseTest
{
    public GainsReportTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    /// <summary>Year to date, as the catalog opens the report.</summary>
    private const string YearToDate = "dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true";

    private static string Url(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/gains?today={Today}&{query}";

    private static string SalesUrl(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/gains/sales?today={Today}&{query}";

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

    private static GainsFigures Figures(decimal proceeds, decimal cost, decimal st, decimal lt, decimal gain) =>
        new(proceeds, cost, st, lt, gain);

    /// <summary>Two brokerages and four sales: S1 and S2 in the taxable Brokerage,
    /// S3 and S4 in the tax-deferred Retirement Account, each from one lot.</summary>
    private sealed record Seed(
        SyntheticLedger Ledger, AccountRow Bank, AccountRow Brokerage, AccountRow Retirement,
        Guid LargeCap, Guid International, Guid BondIndex, Guid UsTotal);

    private async Task<Seed> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Everyday Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var retirement = await ledger.AddInvestmentAccountAsync("Retirement Account");
        await SetTaxStatusAsync(brokerage.Id, "taxable");
        await SetTaxStatusAsync(retirement.Id, "tax_deferred");
        var bh = brokerage.HoldingsAccountId!.Value;
        var rh = retirement.HoldingsAccountId!.Value;

        var largeCap = await ledger.AddSecurityAsync("Large-Cap Stock B", "LCSB");
        var international = await ledger.AddSecurityAsync("International Index", "INTL");
        var bond = await ledger.AddSecurityAsync("Bond Index", "BNDX");
        var usTotal = await ledger.AddSecurityAsync("US Total Market Index", "USTM");

        // S1: Large-Cap Stock B, bought in 2022 and sold in 2026 at a gain (long-term).
        await TradeAsync(ledger, brokerage.Id, bh, largeCap, 15m, 172.01m, Utc(2022, 4, 8), 199.00m, Utc(2026, 3, 12));
        // S2: International Index, bought and sold in 2026 at a loss (short-term).
        await TradeAsync(ledger, brokerage.Id, bh, international, 200m, 31.54m, Utc(2026, 1, 15), 30.70m, Utc(2026, 8, 21));
        // S3: Bond Index, bought in 2023 and sold in 2026 at a loss (long-term).
        await TradeAsync(ledger, retirement.Id, rh, bond, 1_000m, 10.20m, Utc(2023, 2, 14), 9.92m, Utc(2026, 5, 6));
        // S4: US Total Market Index, bought in 2020 and sold in 2026 at a gain (long-term).
        await TradeAsync(ledger, retirement.Id, rh, usTotal, 50m, 101m, Utc(2020, 9, 10), 147m, Utc(2026, 9, 30));
        await ledger.RecomputeHoldingsAsync();

        return new Seed(ledger, bank, brokerage, retirement, largeCap, international, bond, usTotal);
    }

    /// <summary>One lot bought and sold whole; the projection row the recompute refreshes.</summary>
    private static async Task TradeAsync(
        SyntheticLedger ledger, Guid brokerage, Guid holdings, Guid security, decimal shares,
        decimal buyPrice, DateTime boughtOn, decimal sellPrice, DateTime soldOn)
    {
        await ledger.AddHoldingAsync(holdings, security, 0m, 0m);
        await ledger.AddInvestmentBuyAsync(brokerage, holdings, security, shares, buyPrice, boughtOn);
        await ledger.AddInvestmentSellAsync(brokerage, holdings, security, shares, sellPrice, soldOn);
    }

    private async Task SetTaxStatusAsync(Guid accountId, string? taxStatus)
    {
        await using var ctx = Db.NewDbContext();
        await ctx.Accounts.Where(a => a.Id == accountId)
            .ExecuteUpdateAsync(s => s.SetProperty(a => a.TaxStatus, taxStatus));
    }

    [Fact]
    public async Task By_tax_treatment_this_year_each_sale_counts_under_its_brokerages_treatment()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<GainsResult>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&grouping=TaxTreatment"));

        Assert.Equal("USD", r.CurrencyCode);
        Assert.Equal(Utc(2026, 1, 1), r.FromUtc);
        Assert.Equal(Utc(2026, 11, 29), r.ToUtc);
        Assert.Empty(r.Rows);
        Assert.Empty(r.PeriodTotals);
        Assert.Equal(
            [
                (null, "Taxable", "Taxable", Figures(9_125.00m, 8_888.15m, -168.00m, 404.85m, 236.85m)),
                (null, "TaxDeferred", "Tax-deferred", Figures(17_270.00m, 15_250.00m, 0m, 2_020.00m, 2_020.00m)),
            ],
            r.GroupTotals.Select(g => (g.GroupId, g.GroupKey, g.GroupName, g.Figures)));
        Assert.All(r.GroupTotals, g => Assert.Equal("USD", g.CurrencyCode));
        Assert.Equal(Figures(26_395.00m, 24_138.15m, -168.00m, 2_424.85m, 2_256.85m), r.Total);
    }

    [Fact]
    public async Task Taxable_gains_this_year_by_security_keeps_only_the_taxable_brokerages_sales()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<GainsResult>(
            client, Url(s.Ledger.LedgerId, $"{YearToDate}&grouping=Security&taxTreatments=Taxable"));

        Assert.Equal(
            [
                (s.LargeCap, "Large-Cap Stock B", "LCSB", Figures(2_985.00m, 2_580.15m, 0m, 404.85m, 404.85m)),
                (s.International, "International Index", "INTL", Figures(6_140.00m, 6_308.00m, -168.00m, 0m, -168.00m)),
            ],
            r.GroupTotals.Select(g => (g.GroupId!.Value, g.GroupName, g.Ticker, g.Figures)));
        Assert.All(r.GroupTotals, g => Assert.Null(g.GroupKey));
        Assert.Equal(236.85m, r.Total.Gain);
    }

    /// <summary>
    /// A brokerage with no tax treatment is Not set: never counted as taxable, in its own
    /// group, and kept or dropped by the filter as Not set. Mutation caught: a null treatment
    /// read as Taxable (the Taxable group and filter would hold its sale).
    /// </summary>
    [Fact]
    public async Task A_brokerage_with_no_tax_treatment_is_not_set_and_never_taxable()
    {
        var s = await SeedAsync();
        await SetTaxStatusAsync(s.Brokerage.Id, null);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var byTreatment = await GetAsync<GainsResult>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&grouping=TaxTreatment"));
        Assert.Equal(
            [("TaxDeferred", "Tax-deferred", 2_020.00m), ("NotSet", "Not set", 236.85m)],
            byTreatment.GroupTotals.Select(g => (g.GroupKey, g.GroupName, g.Figures.Gain!.Value)));

        var taxable = await GetAsync<GainsResult>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&taxTreatments=Taxable"));
        Assert.Empty(taxable.GroupTotals);
        Assert.Equal(Figures(0m, 0m, 0m, 0m, 0m), taxable.Total);

        var notSet = await GetAsync<GainsResult>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&taxTreatments=NotSet"));
        Assert.Equal(236.85m, notSet.Total.Gain);
        var sales = await GetAsync<GainSalesResult>(
            client, SalesUrl(s.Ledger.LedgerId, $"{YearToDate}&grouping=TaxTreatment&drillGroupKey=NotSet"));
        Assert.All(sales.Sales, sale => Assert.Equal("NotSet", sale.TaxTreatment));
        Assert.Equal(2, sales.Count);
    }

    /// <summary>Taxable · Total gain opens its two sales, newest first, each
    /// with its lot and term, and the panel's total is the row's figures exactly.</summary>
    [Fact]
    public async Task The_taxable_rows_sales_are_the_two_brokerage_sales_with_their_lots()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<GainSalesResult>(
            client, SalesUrl(s.Ledger.LedgerId, $"{YearToDate}&grouping=TaxTreatment&drillGroupKey=Taxable"));

        Assert.Equal(2, r.Count);
        Assert.Equal("USD", r.CurrencyCode);
        Assert.Equal(Figures(9_125.00m, 8_888.15m, -168.00m, 404.85m, 236.85m), r.Total);

        var s2 = r.Sales[0];
        Assert.Equal(
            (new DateOnly(2026, 8, 21), s.Brokerage.Id, "Brokerage", s.International, "INTL", "International Index",
                "Taxable", 200m, "Short", "USD"),
            (s2.SoldOn, s2.AccountId, s2.AccountName, s2.SecurityId, s2.Ticker, s2.SecurityName, s2.TaxTreatment,
                s2.Quantity, s2.Term, s2.CurrencyCode));
        Assert.Equal(Figures(6_140.00m, 6_308.00m, -168.00m, 0m, -168.00m), s2.Figures);
        Assert.Equal([(new DateOnly(2026, 1, 15), 200m, (decimal?)6_308.00m, "Short")],
            s2.Lots.Select(l => (l.AcquiredOn, l.Quantity, l.Cost, l.Term)));
        Assert.NotEqual(Guid.Empty, s2.HeaderId);

        var s1 = r.Sales[1];
        Assert.Equal((new DateOnly(2026, 3, 12), s.LargeCap, 15m, "Long"), (s1.SoldOn, s1.SecurityId, s1.Quantity, s1.Term));
        Assert.Equal(Figures(2_985.00m, 2_580.15m, 0m, 404.85m, 404.85m), s1.Figures);
        Assert.Equal([(new DateOnly(2022, 4, 8), 15m, (decimal?)2_580.15m, "Long")],
            s1.Lots.Select(l => (l.AcquiredOn, l.Quantity, l.Cost, l.Term)));
    }

    /// <summary>
    /// THE gate (ADR-0117 D2): every figure of the report, under every grouping, with and
    /// without a period, opens sales whose total equals it exactly, in its currency; the
    /// sales add up to it, and each sale's lots add up to its cost.
    /// </summary>
    [Theory]
    [InlineData("Security", "None")]
    [InlineData("Account", "None")]
    [InlineData("TaxTreatment", "None")]
    [InlineData("Security", "Quarter")]
    [InlineData("Account", "Month")]
    [InlineData("TaxTreatment", "Year")]
    public async Task Every_figure_opens_sales_whose_total_is_that_figure(string grouping, string bucket)
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var query = $"{YearToDate}&grouping={grouping}&bucket={bucket}";
        var r = await GetAsync<GainsResult>(client, Url(s.Ledger.LedgerId, query));

        string GroupParam(Guid? id, string? key) => id is { } g ? $"&drillGroupId={g}" : $"&drillGroupKey={key}";

        async Task AssertOpens(string drill, GainsFigures figure, string currency, int? count = null)
        {
            var sales = await GetAsync<GainSalesResult>(client, SalesUrl(s.Ledger.LedgerId, query + drill));
            Assert.Equal(figure, sales.Total);
            Assert.Equal(currency, sales.CurrencyCode);
            Assert.Equal(sales.Sales.Count, sales.Count);
            if (count is { } n) Assert.Equal(n, sales.Count);
            Assert.Equal(figure.Gain, sales.Sales.Sum(x => x.Figures.Gain!.Value));
            Assert.Equal(figure.Proceeds, sales.Sales.Sum(x => x.Figures.Proceeds!.Value));
            Assert.Equal(figure.ShortTerm, sales.Sales.Sum(x => x.Figures.ShortTerm!.Value));
            Assert.Equal(sales.Sales.OrderByDescending(x => x.SoldOn).Select(x => x.SellLegId), sales.Sales.Select(x => x.SellLegId));
            Assert.All(sales.Sales, sale => Assert.Equal(sale.Figures.Cost, sale.Lots.Sum(l => l.Cost)));
        }

        await AssertOpens(string.Empty, r.Total, r.CurrencyCode, count: 4);
        foreach (var g in r.GroupTotals) await AssertOpens(GroupParam(g.GroupId, g.GroupKey), g.Figures, g.CurrencyCode);
        foreach (var row in r.Rows)
            await AssertOpens(GroupParam(row.GroupId, row.GroupKey) + $"&drillPeriod={row.Period}", row.Figures, row.CurrencyCode);
        foreach (var p in r.PeriodTotals) await AssertOpens($"&drillPeriod={p.Period}", p.Figures, r.CurrencyCode);

        if (bucket != "None")
        {
            Assert.NotEmpty(r.Rows);
            // Every period of the window, whether or not it had a sale.
            Assert.Equal(
                bucket switch { "Quarter" => 4, "Month" => 11, _ => 1 },
                r.PeriodTotals.Count);
        }
    }

    [Fact]
    public async Task Quarterly_it_has_a_row_per_quarter_and_group_with_sales_and_every_quarters_total()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<GainsResult>(
            client, Url(s.Ledger.LedgerId, $"{YearToDate}&grouping=TaxTreatment&bucket=Quarter"));

        Assert.Equal(
            [
                ("2026-Q1", "Taxable", 404.85m), ("2026-Q2", "TaxDeferred", -280.00m),
                ("2026-Q3", "Taxable", -168.00m), ("2026-Q3", "TaxDeferred", 2_300.00m),
            ],
            r.Rows.Select(x => (x.Period, x.GroupKey!, x.Figures.Gain!.Value)));
        Assert.Equal(
            [("2026-Q1", 404.85m), ("2026-Q2", -280.00m), ("2026-Q3", 2_132.00m), ("2026-Q4", 0m)],
            r.PeriodTotals.Select(p => (p.Period, p.Figures.Gain!.Value)));
        Assert.Equal(2, r.GroupTotals.Count);
    }

    /// <summary>
    /// A sale whose lots straddle the one-year line counts in both columns, as the cost-basis
    /// records store it, and its term is Mixed: one lot long, one short.
    /// </summary>
    [Fact]
    public async Task A_sale_straddling_the_year_counts_in_both_columns_and_is_mixed()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var holdings = brokerage.HoldingsAccountId!.Value;
        var fund = await ledger.AddSecurityAsync("Index Fund", "IDXF");
        await ledger.AddHoldingAsync(holdings, fund, 0m, 0m);
        await ledger.AddInvestmentBuyAsync(brokerage.Id, holdings, fund, 10m, 100m, Utc(2024, 1, 2));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, holdings, fund, 10m, 200m, Utc(2026, 2, 2));
        await ledger.AddInvestmentSellAsync(brokerage.Id, holdings, fund, 15m, 300m, Utc(2026, 3, 2));
        await ledger.RecomputeHoldingsAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var r = await GetAsync<GainsResult>(client, Url(ledger.LedgerId, YearToDate));
        // The old lot's part of the proceeds is long-term, the half of the new lot sold is
        // short-term, each against its own cost.
        Assert.Equal(Figures(4_500m, 2_000m, 500m, 2_000m, 2_500m), Assert.Single(r.GroupTotals).Figures);

        var sales = await GetAsync<GainSalesResult>(client, SalesUrl(ledger.LedgerId, $"{YearToDate}&drillGroupId={fund}"));
        var sale = Assert.Single(sales.Sales);
        Assert.Equal("Mixed", sale.Term);
        Assert.Equal("NotSet", sale.TaxTreatment);
        Assert.Equal(
            [(new DateOnly(2024, 1, 2), 10m, (decimal?)1_000m, "Long"), (new DateOnly(2026, 2, 2), 5m, (decimal?)1_000m, "Short")],
            sale.Lots.Select(l => (l.AcquiredOn, l.Quantity, l.Cost, l.Term)));
    }

    /// <summary>
    /// Defect 2: a sale dated after today is Scheduled and has not happened, so the report
    /// stops at the register's boundary whatever the range: one with no end, and one ending
    /// later. Mutation caught: the report counting to the range's end (the scheduled sale's
    /// gain would be in the total).
    /// </summary>
    [Fact]
    public async Task A_sale_dated_after_today_is_never_counted()
    {
        var s = await SeedAsync();
        var bh = s.Brokerage.HoldingsAccountId!.Value;
        var later = await s.Ledger.AddSecurityAsync("Later Fund", "LATR");
        await TradeAsync(s.Ledger, s.Brokerage.Id, bh, later, 10m, 100m, Utc(2026, 2, 2), 200m, Utc(2026, 12, 15));
        await s.Ledger.RecomputeHoldingsAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        foreach (var range in (string[])
                 [
                     "dateMode=Static&from=2026-01-01T00:00:00Z",
                     "dateMode=Static&from=2026-01-01T00:00:00Z&to=2027-01-01T00:00:00Z",
                     YearToDate,
                 ])
        {
            var r = await GetAsync<GainsResult>(client, Url(s.Ledger.LedgerId, range));
            Assert.Equal(2_256.85m, r.Total.Gain);
            Assert.Equal(Utc(2026, 11, 29), r.ToUtc);
            Assert.DoesNotContain(r.GroupTotals, g => g.GroupId == later);
            var sales = await GetAsync<GainSalesResult>(client, SalesUrl(s.Ledger.LedgerId, range));
            Assert.Equal(4, sales.Count);
        }

        // The day the sale is dated counts it.
        var thatDay = await GetAsync<GainsResult>(
            client, $"/api/ledgers/{s.Ledger.LedgerId}/reports/gains?today=2026-12-15&dateMode=Static&from=2026-01-01T00:00:00Z");
        Assert.Equal(2_256.85m + 1_000m, thatDay.Total.Gain);
    }

    /// <summary>
    /// A brokerage kept in euros in a dollar ledger: its sale converts as a trade does (the
    /// proceeds at the sale's date, the lot at its acquisition date) wherever it combines with
    /// others; its own row under Account stays in euros; and a report on it alone is in euros
    /// throughout.
    /// </summary>
    [Fact]
    public async Task A_brokerage_in_another_currency_converts_where_it_combines_and_keeps_its_own_row()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var usd = await ledger.AddInvestmentAccountAsync("Brokerage");
        var eur = await ledger.AddInvestmentAccountAsync("Euro Brokerage", currencyCode: "EUR");
        var fund = await ledger.AddSecurityAsync("Index Fund", "IDXF");
        await ledger.AddHoldingAsync(usd.HoldingsAccountId!.Value, fund, 0m, 0m);
        await ledger.AddHoldingAsync(eur.HoldingsAccountId!.Value, fund, 0m, 0m);
        await ledger.AddInvestmentBuyAsync(usd.Id, usd.HoldingsAccountId!.Value, fund, 5m, 200m, Utc(2026, 1, 5));
        await ledger.AddInvestmentSellAsync(usd.Id, usd.HoldingsAccountId!.Value, fund, 1m, 250m, Utc(2026, 3, 2));
        await ledger.AddInvestmentBuyAsync(eur.Id, eur.HoldingsAccountId!.Value, fund, 10m, 100m, Utc(2026, 1, 5));
        await ledger.AddInvestmentSellAsync(eur.Id, eur.HoldingsAccountId!.Value, fund, 4m, 150m, Utc(2026, 3, 2));
        await ledger.RecomputeHoldingsAsync();
        await SeedEurUsdAsync(ledger, (new DateOnly(2026, 1, 5), 1.10m), (new DateOnly(2026, 3, 2), 1.15m));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        // The euro sale: its proceeds at the sale day's rate, its cost at the buy day's.
        var bySecurity = await GetAsync<GainsResult>(client, Url(ledger.LedgerId, YearToDate));
        Assert.Equal("USD", bySecurity.CurrencyCode);
        Assert.Equal(Figures(250m + 690m, 200m + 440m, 50m + 250m, 0m, 50m + 250m), Assert.Single(bySecurity.GroupTotals).Figures);

        var byAccount = await GetAsync<GainsResult>(client, Url(ledger.LedgerId, $"{YearToDate}&grouping=Account"));
        Assert.Equal(
            [(eur.Id, "EUR", Figures(600m, 400m, 200m, 0m, 200m)), (usd.Id, "USD", Figures(250m, 200m, 50m, 0m, 50m))],
            byAccount.GroupTotals.Select(g => (g.GroupId!.Value, g.CurrencyCode, g.Figures)));
        Assert.Equal(300m, byAccount.Total.Gain);
        var euroSales = await GetAsync<GainSalesResult>(
            client, SalesUrl(ledger.LedgerId, $"{YearToDate}&grouping=Account&drillGroupId={eur.Id}"));
        Assert.Equal(("EUR", 200m), (euroSales.CurrencyCode, euroSales.Total.Gain!.Value));
        Assert.Equal(400m, Assert.Single(Assert.Single(euroSales.Sales).Lots).Cost);

        var oneAccount = await GetAsync<GainsResult>(client, Url(ledger.LedgerId, $"{YearToDate}&accountIds={eur.Id}"));
        Assert.Equal(("EUR", 200m), (oneAccount.CurrencyCode, oneAccount.Total.Gain!.Value));
    }

    /// <summary>
    /// Converted sales add up to the clicked figure exactly (ADR-0118 D4): each sale is
    /// converted and rounded on its own, the figure once over all of them, so the oldest sale
    /// takes what the others leave of each figure, as a position's last lot does, and its last
    /// lot what the others leave of its cost. Two sales of one euro share at a rate of five
    /// places convert to proceeds that are a ten-thousandth less together than each alone,
    /// summed. MCP's <c>realized_gains</c> holds its sales
    /// to its totals the same way, a security's sales to its row.
    /// </summary>
    [Fact]
    public async Task Converted_sales_add_up_to_the_figure_exactly_here_and_over_mcp()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await ledger.AddInvestmentAccountAsync("Brokerage");
        var eur = await ledger.AddInvestmentAccountAsync("Euro Brokerage", currencyCode: "EUR");
        var eh = eur.HoldingsAccountId!.Value;
        var fund = await ledger.AddSecurityAsync("Index Fund", "IDXF");
        await ledger.AddHoldingAsync(eh, fund, 0m, 0m);
        await ledger.AddInvestmentBuyAsync(eur.Id, eh, fund, 2m, 0.50m, Utc(2026, 1, 5));
        await ledger.AddInvestmentSellAsync(eur.Id, eh, fund, 1m, 1.00m, Utc(2026, 3, 2));
        await ledger.AddInvestmentSellAsync(eur.Id, eh, fund, 1m, 1.00m, Utc(2026, 3, 3));
        await ledger.RecomputeHoldingsAsync();
        await SeedEurUsdAsync(ledger,
            (new DateOnly(2026, 1, 5), 1.08335m), (new DateOnly(2026, 3, 2), 1.08335m), (new DateOnly(2026, 3, 3), 1.08335m));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var sales = await GetAsync<GainSalesResult>(client, SalesUrl(ledger.LedgerId, YearToDate));
        Assert.Equal(("USD", 2.1667m), (sales.CurrencyCode, sales.Total.Proceeds!.Value));
        static decimal Sum(IEnumerable<GainSale> s, Func<GainsFigures, decimal?> f) => s.Sum(x => f(x.Figures)!.Value);
        Assert.Equal(
            (sales.Total.Proceeds, sales.Total.Cost, sales.Total.Gain, sales.Total.ShortTerm, sales.Total.LongTerm),
            ((decimal?)Sum(sales.Sales, f => f.Proceeds), (decimal?)Sum(sales.Sales, f => f.Cost),
             (decimal?)Sum(sales.Sales, f => f.Gain), (decimal?)Sum(sales.Sales, f => f.ShortTerm),
             (decimal?)Sum(sales.Sales, f => f.LongTerm)));
        // The newest sale is its own conversion; the oldest takes the remainder.
        Assert.Equal([1.0834m, 1.0833m], sales.Sales.Select(s => s.Figures.Proceeds!.Value));
        Assert.All(sales.Sales, s => Assert.Equal(s.Figures.Cost, s.Lots.Sum(l => l.Cost)));

        var mcp = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(ledger.LedgerId, Utc(2026, 1, 1), null, null, null, includeSales: true);
        var listed = mcp.Sales!;
        Assert.Equal(
            (mcp.TotalProceeds, mcp.TotalCostBasisSold, mcp.TotalRealizedGain,
             mcp.TotalRealizedGainShortTerm, mcp.TotalRealizedGainLongTerm),
            ((decimal?)Sum(listed, f => f.Proceeds), (decimal?)Sum(listed, f => f.Cost), (decimal?)Sum(listed, f => f.Gain),
             (decimal?)Sum(listed, f => f.ShortTerm), (decimal?)Sum(listed, f => f.LongTerm)));
    }

    /// <summary>
    /// The sales come a page at a time, newest first, as an income figure's lines do: 100 a
    /// page by default, each page with the count and the total of every sale behind the
    /// figure, and whether more follow.
    /// </summary>
    [Fact]
    public async Task Sales_come_in_pages_with_the_count_and_total_of_every_sale()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var id = s.Ledger.LedgerId;

        var all = await GetAsync<GainSalesResult>(client, SalesUrl(id, YearToDate));
        Assert.Equal((4, 0, 100, false), (all.Count, all.Offset, all.Limit, all.HasMore));
        var first = await GetAsync<GainSalesResult>(client, SalesUrl(id, $"{YearToDate}&limit=3"));
        Assert.Equal((4, 0, 3, true, 3), (first.Count, first.Offset, first.Limit, first.HasMore, first.Sales.Count));
        Assert.Equal(all.Total, first.Total);
        var rest = await GetAsync<GainSalesResult>(client, SalesUrl(id, $"{YearToDate}&limit=3&offset=3"));
        Assert.Equal((4, 3, false), (rest.Count, rest.Offset, rest.HasMore));
        Assert.Equal(all.Total, rest.Total);
        Assert.Equal(all.Sales.Select(x => x.SellLegId), first.Sales.Concat(rest.Sales).Select(x => x.SellLegId));

        Assert.Contains("limit must be a whole number from 1 to 100.", await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&limit=0")));
        Assert.Contains("limit must be a whole number from 1 to 100.", await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&limit=101")));
        Assert.Contains("offset must be a whole number, 0 or more.", await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&offset=-1")));
    }

    [Fact]
    public async Task Filters_by_account_and_security()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var retirement = await GetAsync<GainsResult>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&accountIds={s.Retirement.Id}"));
        Assert.Equal([s.UsTotal, s.BondIndex], retirement.GroupTotals.Select(g => g.GroupId!.Value));
        Assert.Equal(2_020.00m, retirement.Total.Gain);

        var one = await GetAsync<GainsResult>(
            client, Url(s.Ledger.LedgerId, $"{YearToDate}&securityIds={s.BondIndex}&securityIds={s.LargeCap}"));
        Assert.Equal([s.LargeCap, s.BondIndex], one.GroupTotals.Select(g => g.GroupId!.Value));
        Assert.Equal(404.85m - 280.00m, one.Total.Gain);
    }

    [Fact]
    public async Task Refuses_what_it_cannot_answer()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var id = s.Ledger.LedgerId;

        Assert.Contains("grouping must be Security, Account or TaxTreatment.", await RefusedAsync(client, Url(id, "grouping=Category")));
        Assert.Contains("bucket must be None, Month, Quarter or Year.", await RefusedAsync(client, Url(id, "bucket=Day")));
        Assert.Contains("taxTreatments must be Taxable, TaxDeferred, TaxFree, Other or NotSet.",
            await RefusedAsync(client, Url(id, "taxTreatments=Sheltered")));
        Assert.Contains("accountIds must name the ledger's investment accounts.",
            await RefusedAsync(client, Url(id, $"accountIds={s.Bank.Id}")));
        Assert.Contains("today must be a yyyy-MM-dd date.",
            await RefusedAsync(client, $"/api/ledgers/{id}/reports/gains?today=tomorrow"));

        Assert.Contains("drillGroupKey names no figure of this report.",
            await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&drillGroupKey=Taxable")));
        Assert.Contains("drillGroupId names no figure of this report.",
            await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&grouping=TaxTreatment&drillGroupId={s.LargeCap}")));
        Assert.Contains("drillGroupId names no figure of this report.",
            await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&drillGroupId={Guid.NewGuid()}")));
        Assert.Contains("drillPeriod names no figure of this report.",
            await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&drillPeriod=2026-Q3")));
        Assert.Contains("drillPeriod names no figure of this report.",
            await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&bucket=Quarter&drillPeriod=2025-Q3")));
        Assert.Contains("drillGroupId names no figure of this report.",
            await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&bucket=Quarter&drillGroupId={s.LargeCap}&drillPeriod=2026-Q2")));
        Assert.Contains("A drill names one group",
            await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&drillGroupId={s.LargeCap}&drillGroupKey=Taxable")));
        Assert.Contains("drillGroupKey must be Taxable, TaxDeferred, TaxFree, Other or NotSet.",
            await RefusedAsync(client, SalesUrl(id, $"{YearToDate}&grouping=TaxTreatment&drillGroupKey=Roth")));
    }

    /// <summary>
    /// The MCP engine (<c>realized_gains</c>) stops at the server's today too when no end is
    /// given (defect 2): a sale dated after it is Scheduled. Mutation caught: the engine read
    /// with no upper bound (the pre-fix behaviour), which counts it.
    /// </summary>
    [Fact]
    public async Task The_mcp_engine_with_no_end_stops_at_the_servers_today()
    {
        var s = await SeedAsync();
        var bh = s.Brokerage.HoldingsAccountId!.Value;
        var later = await s.Ledger.AddSecurityAsync("Later Fund", "LATR");
        await TradeAsync(s.Ledger, s.Brokerage.Id, bh, later, 10m, 100m, Utc(2026, 2, 2), 200m, Utc(2026, 12, 15));
        await s.Ledger.RecomputeHoldingsAsync();
        var clock = new TestClock(new DateTimeOffset(2026, 11, 28, 12, 0, 0, TimeSpan.Zero));

        var result = await new InvestmentReportingRepository(Db.NewDbContext(), clock)
            .RealizedGainsAsync(s.Ledger.LedgerId, null, null, null, null);

        Assert.Equal(2_256.85m, result.TotalRealizedGain);
        Assert.DoesNotContain(result.Rows, r => r.SecurityId == later);
    }

    /// <summary>EUR→USD on the days given, covered through the server's UTC today.</summary>
    private async Task SeedEurUsdAsync(SyntheticLedger ledger, params (DateOnly Day, decimal Rate)[] rates)
    {
        await using var db = Db.NewAppDbContextAsUser(ledger.UserId);
        foreach (var (day, rate) in rates)
        {
            db.FxRates.Add(new FxRateRow
            {
                Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, FromCurrency = "EUR", ToCurrency = "USD",
                RateDate = day, Rate = rate, Source = FxRateSource.Frankfurter,
            });
        }
        db.FxPairCoverage.Add(new FxPairCoverageRow
        {
            LedgerId = ledger.LedgerId, FromCurrency = "EUR", ToCurrency = "USD",
            FetchedThroughDate = DateOnly.FromDateTime(DateTime.UtcNow),
        });
        await db.SaveChangesAsync();
    }
}
