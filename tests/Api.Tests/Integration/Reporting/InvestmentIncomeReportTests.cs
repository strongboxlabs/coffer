using System.Net;
using System.Net.Http.Json;
using System.Text;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsReportSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /reports/investment-income</c>, its lines and their file (ADR-0118): what each
/// payment booked to an income category from a brokerage came to, by category, security or
/// account, in the summary's own shape; a reinvested dividend counted as a cash one; the
/// payments with no security as "(no security)"; the lines behind a figure, whose total is
/// that figure exactly; and a payment dated after today never counted.
/// </summary>
/// <remarks>
/// The figures are synthetic income payments, written through the investment entry form.
/// Only the Dividends payments of 2026-Q3 are several; every other cell is one payment of the
/// cell's amount, dated in its quarter.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class InvestmentIncomeReportTests : DatabaseTest
{
    public InvestmentIncomeReportTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string YearToDate = "dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true";

    private static string Url(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/investment-income?today={Today}&{query}";

    private static string LinesUrl(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/investment-income/lines?today={Today}&{query}";

    private static string CsvUrl(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/investment-income/lines.csv?today={Today}&{query}";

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

    private static DateTime Noon(int y, int m, int d) => new(y, m, d, 12, 0, 0, DateTimeKind.Utc);

    /// <summary>A cash dividend written through the investment entry form: the category pair
    /// a real dividend is.</summary>
    private async Task DividendAsync(
        SyntheticLedger ledger, Guid brokerage, Guid security, Guid category, decimal amount, DateTime on)
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        await PostAsync(client, ledger.LedgerId, new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = brokerage, Action = "dividend_cash", SecurityId = security, Amount = amount,
            CategoryAccountId = category, PostedAt = on,
        });
    }

    private sealed record Seed(
        SyntheticLedger Ledger, AccountRow Bank, AccountRow Brokerage, AccountRow Retirement,
        AccountRow Dividends, AccountRow Distributions, AccountRow Interest,
        Guid UsTotal, Guid LargeCap, Guid International, Guid BondIndex);

    private static async Task PostAsync(HttpClient client, Guid ledgerId, CreateInvestmentTransactionRequest request)
    {
        var response = await client.PostAsJsonAsync($"/api/ledgers/{ledgerId}/investment-transactions", request);
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
    }

    private async Task<Seed> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Everyday Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var retirement = await ledger.AddInvestmentAccountAsync("Retirement Account");
        var dividends = await ledger.AddCategoryAsync("Dividends", "income");
        var distributions = await ledger.AddCategoryAsync("Capital gain distributions", "income");
        var interest = await ledger.AddCategoryAsync("Interest", "income");
        var usTotal = await ledger.AddSecurityAsync("US Total Market Index", "USTM");
        var largeCap = await ledger.AddSecurityAsync("Large-Cap Stock B", "LCSB");
        var international = await ledger.AddSecurityAsync("International Index", "INTL");
        var bond = await ledger.AddSecurityAsync("Bond Index", "BNDX");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        Task Cash(AccountRow at, Guid security, AccountRow category, decimal amount, DateTime on) =>
            PostAsync(client, ledger.LedgerId, new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = at.Id, Action = "dividend_cash", SecurityId = security, Amount = amount,
                CategoryAccountId = category.Id, PostedAt = on,
            });
        Task Reinvest(AccountRow at, Guid security, decimal shares, decimal price, DateTime on) =>
            PostAsync(client, ledger.LedgerId, new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = at.Id, Action = "dividend_reinvest", SecurityId = security, Shares = shares,
                Price = price, CategoryAccountId = dividends.Id, PostedAt = on,
            });
        Task InterestOn(decimal amount, DateTime on) =>
            PostAsync(client, ledger.LedgerId, new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = brokerage.Id, Action = "misc", Amount = amount,
                CategoryAccountId = interest.Id, PostedAt = on,
            });

        // Dividends: one payment a quarter, but 2026-Q3's five (the drill's case), two of them
        // reinvested in the Retirement Account.
        await Cash(brokerage, usTotal, dividends, 312.40m, Noon(2026, 3, 31));
        await Cash(brokerage, usTotal, dividends, 335.10m, Noon(2026, 6, 30));
        await Cash(brokerage, usTotal, dividends, 62.10m, Noon(2026, 9, 30));
        await Reinvest(retirement, usTotal, 0.75m, 149.80m, Noon(2026, 9, 30));     // shares × price
        await Cash(brokerage, largeCap, dividends, 18.90m, Noon(2026, 9, 25));
        await Cash(brokerage, international, dividends, 41.20m, Noon(2026, 9, 15));
        await Reinvest(retirement, bond, 10m, 10.63m, Noon(2026, 7, 31));           // shares × price
        await Cash(brokerage, usTotal, dividends, 228.30m, Noon(2026, 11, 16));
        // A capital gain distribution in 2026-Q4.
        await Cash(retirement, usTotal, distributions, 412.75m, Noon(2026, 10, 15));
        // Interest on the Brokerage's cash: no security.
        await InterestOn(98.15m, Noon(2026, 3, 31));
        await InterestOn(101.62m, Noon(2026, 6, 30));
        await InterestOn(104.30m, Noon(2026, 9, 30));
        await InterestOn(69.40m, Noon(2026, 10, 31));

        return new Seed(ledger, bank, brokerage, retirement, dividends, distributions, interest,
            usTotal, largeCap, international, bond);
    }

    [Fact]
    public async Task By_category_quarterly_this_year_each_payment_counts_in_its_category_and_quarter()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<ReportSummaryDto>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&bucket=Quarter"));

        Assert.Equal("USD", r.CurrencyCode);
        Assert.Equal((Utc(2026, 1, 1), Utc(2026, 11, 29)), (r.FromUtc, r.ToUtc));
        Assert.Equal(
            [
                (s.Dividends.Id, "Dividends", 1_216.65m, 304.16m, 60.7m),
                (s.Distributions.Id, "Capital gain distributions", 412.75m, 103.19m, 20.6m),
                (s.Interest.Id, "Interest", 373.47m, 93.37m, 18.6m),
            ],
            r.GroupTotals.Select(g => (g.GroupId!.Value, g.GroupName, g.Amount!.Value, g.Average!.Value, g.Percent!.Value)));
        Assert.All(r.GroupTotals, g => Assert.Equal([g.GroupName], g.GroupPath!));
        Assert.All(r.GroupTotals, g => Assert.Equal("USD", g.CurrencyCode));
        Assert.All(r.GroupTotals, g => Assert.Null(g.Previous));
        Assert.Equal(
            [
                ("2026-Q1", "Dividends", 312.40m), ("2026-Q1", "Interest", 98.15m),
                ("2026-Q2", "Dividends", 335.10m), ("2026-Q2", "Interest", 101.62m),
                ("2026-Q3", "Dividends", 340.85m), ("2026-Q3", "Interest", 104.30m),
                ("2026-Q4", "Capital gain distributions", 412.75m), ("2026-Q4", "Dividends", 228.30m),
                ("2026-Q4", "Interest", 69.40m),
            ],
            r.Rows.Select(x => (x.Period!, x.GroupName, x.Amount!.Value)));
        Assert.Equal(
            [("2026-Q1", 410.55m), ("2026-Q2", 436.72m), ("2026-Q3", 445.15m), ("2026-Q4", 710.45m)],
            r.PeriodTotals.Select(p => (p.Period, p.Amount!.Value)));
        Assert.Equal(2_002.87m, r.Total);
        Assert.Equal(4, r.PeriodCount);
        Assert.Equal(500.72m, r.AverageTotal);
        Assert.Null(r.Previous);
        Assert.Null(r.Rest);
    }

    [Fact]
    public async Task By_security_a_payment_with_no_security_is_its_own_group_and_a_reinvested_dividend_counts()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<ReportSummaryDto>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&grouping=Security"));

        Assert.Empty(r.PeriodTotals);
        Assert.Null(r.PeriodCount);
        Assert.Equal(
            [
                ((Guid?)s.UsTotal, "US Total Market Index", 1_463.00m),
                (null, "(no security)", 373.47m),
                (s.BondIndex, "Bond Index", 106.30m),
                (s.International, "International Index", 41.20m),
                (s.LargeCap, "Large-Cap Stock B", 18.90m),
            ],
            r.GroupTotals.Select(g => (g.GroupId, g.GroupName, g.Amount!.Value)));
        Assert.All(r.Rows, row => Assert.Null(row.Period));
        Assert.Equal(2_002.87m, r.Total);
    }

    [Fact]
    public async Task By_account_each_brokerage_is_a_group()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<ReportSummaryDto>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&grouping=Account"));

        Assert.Equal(
            [(s.Brokerage.Id, "Brokerage", 1_371.47m), (s.Retirement.Id, "Retirement Account", 631.40m)],
            r.GroupTotals.Select(g => (g.GroupId!.Value, g.GroupName, g.Amount!.Value)));
        Assert.All(r.GroupTotals, g => Assert.Equal("USD", g.CurrencyCode));
    }

    [Fact]
    public async Task Filters_by_account_and_security()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var retirement = await GetAsync<ReportSummaryDto>(
            client, Url(s.Ledger.LedgerId, $"{YearToDate}&accountIds={s.Retirement.Id}"));
        Assert.Equal([(s.Distributions.Id, 412.75m), (s.Dividends.Id, 218.65m)],
            retirement.GroupTotals.Select(g => (g.GroupId!.Value, g.Amount!.Value)));
        Assert.Equal(631.40m, retirement.Total);

        var bond = await GetAsync<ReportSummaryDto>(client, Url(s.Ledger.LedgerId, $"{YearToDate}&securityIds={s.BondIndex}"));
        Assert.Equal(106.30m, bond.Total);
    }

    /// <summary>Dividends · 2026-Q3 opens its five payments, newest first,
    /// and the panel's total is the cell exactly.</summary>
    [Fact]
    public async Task The_dividends_of_the_third_quarter_open_their_five_payments()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var r = await GetAsync<InvestmentIncomeLinesResult>(client, LinesUrl(s.Ledger.LedgerId,
            $"{YearToDate}&bucket=Quarter&drillGroupId={s.Dividends.Id}&drillPeriod=2026-Q3"));

        Assert.Equal((340.85m, 5, "USD", false), (r.Total!.Value, r.Count, r.CurrencyCode, r.HasMore));
        Assert.Equal((Utc(2026, 1, 1), Utc(2026, 11, 29)), (r.FromUtc, r.ToUtc));
        Assert.Equal(r.Lines.OrderByDescending(l => l.PostedOn).Select(l => l.PostedOn), r.Lines.Select(l => l.PostedOn));
        Assert.Equal(
            [
                (new DateOnly(2026, 7, 31), "Retirement Account", "Bond Index", "dividend_reinvest", 106.30m),
                (new DateOnly(2026, 9, 15), "Brokerage", "International Index", "dividend_cash", 41.20m),
                (new DateOnly(2026, 9, 25), "Brokerage", "Large-Cap Stock B", "dividend_cash", 18.90m),
                (new DateOnly(2026, 9, 30), "Brokerage", "US Total Market Index", "dividend_cash", 62.10m),
                (new DateOnly(2026, 9, 30), "Retirement Account", "US Total Market Index", "dividend_reinvest", 112.35m),
            ],
            r.Lines.Select(l => (l.PostedOn, l.AccountName!, l.SecurityName!, l.Action!, l.Amount))
                .OrderBy(l => l.PostedOn).ThenBy(l => l.Item2, StringComparer.Ordinal));
        Assert.All(r.Lines, l => Assert.Equal((s.Dividends.Id, "USD"), (l.CategoryId, l.CurrencyCode)));
        Assert.All(r.Lines, l => Assert.Equal(["Dividends"], l.CategoryPath));
        Assert.All(r.Lines, l => Assert.Equal(l.Amount, l.ConvertedAmount));
        Assert.Equal(s.Retirement.Id, r.Lines.Single(l => l.Amount == 112.35m).AccountId);
        Assert.Equal("USTM", r.Lines.Single(l => l.Amount == 112.35m).Ticker);
    }

    /// <summary>
    /// THE gate (ADR-0117 D2): every figure of the report, under every grouping, with and
    /// without a period, the "(no security)" group's included, opens lines whose total
    /// equals it exactly, in its currency, and whose amounts add up to it.
    /// </summary>
    [Theory]
    [InlineData("Category", "Quarter")]
    [InlineData("Security", "None")]
    [InlineData("Security", "Month")]
    [InlineData("Account", "Year")]
    [InlineData("Category", "None")]
    public async Task Every_figure_opens_lines_whose_total_is_that_figure(string grouping, string bucket)
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var query = $"{YearToDate}&grouping={grouping}&bucket={bucket}";
        var r = await GetAsync<ReportSummaryDto>(client, Url(s.Ledger.LedgerId, query));

        static string Group(Guid? id) => id is { } g ? $"&drillGroupId={g}" : "&drillNoGroup=true";

        async Task AssertOpens(string drill, decimal? figure, string currency)
        {
            var lines = await GetAsync<InvestmentIncomeLinesResult>(client, LinesUrl(s.Ledger.LedgerId, query + drill));
            Assert.Equal(figure, lines.Total);
            Assert.Equal(currency, lines.CurrencyCode);
            Assert.Equal(lines.Lines.Count, lines.Count);
            Assert.Equal(figure, lines.Lines.Sum(l => l.ConvertedAmount!.Value));
        }

        await AssertOpens(string.Empty, r.Total, r.CurrencyCode);
        foreach (var g in r.GroupTotals) await AssertOpens(Group(g.GroupId), g.Amount, g.CurrencyCode!);
        foreach (var row in r.Rows.Where(x => x.Period is not null))
            await AssertOpens(Group(row.GroupId) + $"&drillPeriod={row.Period}", row.Amount, row.CurrencyCode!);
        foreach (var p in r.PeriodTotals) await AssertOpens($"&drillPeriod={p.Period}", p.Amount, r.CurrencyCode);
        if (grouping == "Security") Assert.Contains(r.GroupTotals, g => g.GroupId is null);
    }

    [Fact]
    public async Task Lines_come_in_pages_newest_first()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var drill = $"{YearToDate}&bucket=Quarter&drillGroupId={s.Dividends.Id}&drillPeriod=2026-Q3";

        var all = await GetAsync<InvestmentIncomeLinesResult>(client, LinesUrl(s.Ledger.LedgerId, drill));
        var first = await GetAsync<InvestmentIncomeLinesResult>(client, LinesUrl(s.Ledger.LedgerId, $"{drill}&offset=0&limit=2"));
        var last = await GetAsync<InvestmentIncomeLinesResult>(client, LinesUrl(s.Ledger.LedgerId, $"{drill}&offset=4&limit=2"));

        Assert.Equal((5, 2, true, 340.85m), (first.Count, first.Lines.Count, first.HasMore, first.Total!.Value));
        Assert.Equal((0, 2), (first.Offset, first.Limit));
        Assert.Equal(all.Lines.Take(2).Select(l => l.LegId), first.Lines.Select(l => l.LegId));
        Assert.Equal((1, false), (last.Lines.Count, last.HasMore));
        Assert.Equal(all.Lines[4].LegId, last.Lines[0].LegId);
    }

    [Fact]
    public async Task The_lines_file_lists_every_payment_of_the_figure()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        var response = await client.GetAsync(CsvUrl(s.Ledger.LedgerId,
            $"{YearToDate}&bucket=Quarter&drillGroupId={s.Dividends.Id}&drillPeriod=2026-Q3&filename=Dividends 2026-Q3"));
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        Assert.Equal("text/csv; charset=utf-8", response.Content.Headers.ContentType!.ToString());
        Assert.Equal("Dividends 2026-Q3.csv", response.Content.Headers.ContentDisposition!.FileNameStar
            ?? response.Content.Headers.ContentDisposition.FileName!.Trim('"'));
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal([0xEF, 0xBB, 0xBF], bytes.Take(3));
        var rows = Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3).Split("\r\n", StringSplitOptions.RemoveEmptyEntries);

        Assert.Equal("Date,Account,Security,Ticker,Kind,Category,Amount,Currency,Amount (USD)", rows[0]);
        Assert.Equal(6, rows.Length);
        Assert.Contains("2026-07-31,Retirement Account,Bond Index,BNDX,Reinvested dividend,Dividends,106.30,USD,106.30", rows);
        Assert.Contains("2026-09-25,Brokerage,Large-Cap Stock B,LCSB,Dividend,Dividends,18.90,USD,18.90", rows);

        // No drill: every payment of the report, its "Transactions as CSV".
        var everything = await client.GetAsync(CsvUrl(s.Ledger.LedgerId, $"{YearToDate}&grouping=Security"));
        var text = Encoding.UTF8.GetString(await everything.Content.ReadAsByteArrayAsync());
        Assert.Equal(1 + 13, text.Split("\r\n", StringSplitOptions.RemoveEmptyEntries).Length);
        Assert.Contains("2026-10-31,Brokerage,,,Miscellaneous income,Interest,69.40,USD,69.40", text);
    }

    /// <summary>A payment booked to a subcategory groups under it, named by its path.</summary>
    [Fact]
    public async Task A_subcategory_is_named_by_its_path()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var parent = await ledger.AddCategoryAsync("Investment income", "income");
        var child = await ledger.AddCategoryAsync("Dividends", "income", parentId: parent.Id);
        var fund = await ledger.AddSecurityAsync("Index Fund", "IDXF");
        await DividendAsync(ledger, brokerage.Id, fund, child.Id, 25m, Noon(2026, 2, 2));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var r = await GetAsync<ReportSummaryDto>(client, Url(ledger.LedgerId, YearToDate));
        var group = Assert.Single(r.GroupTotals);
        Assert.Equal((child.Id, "Dividends", 25m), (group.GroupId!.Value, group.GroupName, group.Amount!.Value));
        Assert.Equal(["Investment income", "Dividends"], group.GroupPath!);

        var lines = await GetAsync<InvestmentIncomeLinesResult>(client, LinesUrl(ledger.LedgerId, $"{YearToDate}&drillGroupId={child.Id}"));
        Assert.Equal(["Investment income", "Dividends"], Assert.Single(lines.Lines).CategoryPath);
        var csv = await client.GetStringAsync(CsvUrl(ledger.LedgerId, YearToDate));
        Assert.Contains(",Investment income/Dividends,", csv);
    }

    /// <summary>
    /// Only a payment booked to an INCOME category is income (ADR-0118 D9). A health savings
    /// brokerage's medical bill is a miscellaneous entry to an expense category, which the
    /// entry form stamps with the income posting role as it does every category pair; it is
    /// neither in the report, its lines, its file nor the MCP engine, and an adjustment
    /// category is not either. Mutation caught: the reader without the category-kind test.
    /// </summary>
    [Fact]
    public async Task A_category_leg_to_an_expense_or_adjustment_category_is_not_income()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var hsa = await ledger.AddInvestmentAccountAsync("Health Savings");
        var fund = await ledger.AddSecurityAsync("Index Fund", "IDXF");
        var dividends = await ledger.AddCategoryAsync("Dividends", "income");
        var physician = await ledger.AddCategoryAsync("Physician", "expense");
        var correction = await ledger.AddCategoryAsync("Balance correction", "adjustment");
        await DividendAsync(ledger, hsa.Id, fund, dividends.Id, 40m, Noon(2026, 3, 2));
        await using (var form = new ApiFactory(Db).WithoutDevAuth())
        {
            using var formClient = await ClientAsync(form, ledger);
            await PostAsync(formClient, ledger.LedgerId, new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = hsa.Id, Action = "misc", Amount = -125m,
                CategoryAccountId = physician.Id, PostedAt = Noon(2026, 4, 6),
            });
            await PostAsync(formClient, ledger.LedgerId, new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = hsa.Id, Action = "misc", Amount = 3m,
                CategoryAccountId = correction.Id, PostedAt = Noon(2026, 5, 4),
            });
        }
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var r = await GetAsync<ReportSummaryDto>(client, Url(ledger.LedgerId, YearToDate));
        Assert.Equal((dividends.Id, 40m), (Assert.Single(r.GroupTotals).GroupId!.Value, r.Total!.Value));

        var lines = await GetAsync<InvestmentIncomeLinesResult>(client, LinesUrl(ledger.LedgerId, YearToDate));
        Assert.Equal((1, 40m), (lines.Count, lines.Total!.Value));
        Assert.Contains("drillGroupId names no figure of this report.",
            await RefusedAsync(client, LinesUrl(ledger.LedgerId, $"{YearToDate}&drillGroupId={physician.Id}")));

        var csv = await client.GetStringAsync(CsvUrl(ledger.LedgerId, YearToDate));
        Assert.DoesNotContain("Physician", csv);
        Assert.DoesNotContain("Balance correction", csv);

        var clock = new TestClock(new DateTimeOffset(2026, 11, 28, 12, 0, 0, TimeSpan.Zero));
        var engine = await new InvestmentReportingRepository(Db.NewDbContext(), clock).IncomeAsync(
            ledger.LedgerId, null, null, null, null, InvestmentIncomeGroupBy.Category, ReportTimeBucket.None);
        Assert.Equal(40m, engine.Total);
        Assert.Equal([dividends.Id], engine.Rows.Select(row => row.GroupId!.Value));
    }

    /// <summary>
    /// Defect 2: a payment dated after today is Scheduled and has not been received, so the
    /// report and its lines stop at the register's boundary whatever the range. Mutation
    /// caught: the report counting to the range's end.
    /// </summary>
    [Fact]
    public async Task A_payment_dated_after_today_is_never_counted()
    {
        var s = await SeedAsync();
        await DividendAsync(s.Ledger, s.Brokerage.Id, s.UsTotal, s.Dividends.Id, 500m, Noon(2026, 12, 10));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);

        foreach (var range in (string[])
                 [
                     "dateMode=Static&from=2026-01-01T00:00:00Z",
                     "dateMode=Static&from=2026-01-01T00:00:00Z&to=2027-01-01T00:00:00Z",
                     YearToDate,
                 ])
        {
            var r = await GetAsync<ReportSummaryDto>(client, Url(s.Ledger.LedgerId, range));
            Assert.Equal(2_002.87m, r.Total);
            Assert.Equal(Utc(2026, 11, 29), r.ToUtc);
            var lines = await GetAsync<InvestmentIncomeLinesResult>(client, LinesUrl(s.Ledger.LedgerId, range));
            Assert.Equal((13, 2_002.87m), (lines.Count, lines.Total!.Value));
        }

        var thatDay = await GetAsync<ReportSummaryDto>(
            client, $"/api/ledgers/{s.Ledger.LedgerId}/reports/investment-income?today=2026-12-10&dateMode=Static&from=2026-01-01T00:00:00Z");
        Assert.Equal(2_502.87m, thatDay.Total);
    }

    /// <summary>
    /// The MCP engine (<c>investment_income</c>) stops at the server's today when no end is
    /// given (defect 2), and groups by category (the engine half of the tool's new
    /// <c>category</c> grouping). Mutation caught: the engine read with no upper bound.
    /// </summary>
    [Fact]
    public async Task The_mcp_engine_with_no_end_stops_at_the_servers_today_and_groups_by_category()
    {
        var s = await SeedAsync();
        await DividendAsync(s.Ledger, s.Brokerage.Id, s.UsTotal, s.Dividends.Id, 500m, Noon(2026, 12, 10));
        var clock = new TestClock(new DateTimeOffset(2026, 11, 28, 12, 0, 0, TimeSpan.Zero));
        var repo = new InvestmentReportingRepository(Db.NewDbContext(), clock);

        var bySecurity = await repo.IncomeAsync(
            s.Ledger.LedgerId, null, null, null, null, InvestmentIncomeGroupBy.Security, ReportTimeBucket.None);
        Assert.Equal(2_002.87m, bySecurity.Total);
        Assert.Equal(373.47m, bySecurity.Rows.Single(r => r.GroupId is null).Amount);
        Assert.Equal("(no security)", bySecurity.Rows.Single(r => r.GroupId is null).GroupName);

        var byCategory = await new InvestmentReportingRepository(Db.NewDbContext(), clock).IncomeAsync(
            s.Ledger.LedgerId, null, null, null, null, InvestmentIncomeGroupBy.Category, ReportTimeBucket.None);
        Assert.Equal(
            [(s.Dividends.Id, "Dividends", 1_216.65m), (s.Distributions.Id, "Capital gain distributions", 412.75m),
                (s.Interest.Id, "Interest", 373.47m)],
            byCategory.Rows.Select(r => (r.GroupId!.Value, r.GroupName, r.Amount!.Value)));
    }

    /// <summary>
    /// A brokerage kept in euros in a dollar ledger: its payments convert at their dates where
    /// they combine (a category); its own row under Account stays in euros, as do its lines'
    /// figure; a report on it alone is in euros throughout.
    /// </summary>
    [Fact]
    public async Task A_brokerage_in_another_currency_converts_where_it_combines_and_keeps_its_own_row()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var usd = await ledger.AddInvestmentAccountAsync("Brokerage");
        var eur = await ledger.AddInvestmentAccountAsync("Euro Brokerage", currencyCode: "EUR");
        var fund = await ledger.AddSecurityAsync("Index Fund", "IDXF");
        var dividends = await ledger.AddCategoryAsync("Dividends", "income");
        await DividendAsync(ledger, usd.Id, fund, dividends.Id, 75m, Noon(2026, 3, 2));
        await DividendAsync(ledger, eur.Id, fund, dividends.Id, 50m, Noon(2026, 3, 2));
        await DividendAsync(ledger, eur.Id, fund, dividends.Id, 30m, Noon(2026, 4, 1));
        await SeedEurUsdAsync(ledger, (new DateOnly(2026, 3, 2), 1.15m), (new DateOnly(2026, 4, 1), 1.18m));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var byCategory = await GetAsync<ReportSummaryDto>(client, Url(ledger.LedgerId, YearToDate));
        Assert.Equal(75m + 57.5m + 35.4m, Assert.Single(byCategory.GroupTotals).Amount);
        var categoryLines = await GetAsync<InvestmentIncomeLinesResult>(
            client, LinesUrl(ledger.LedgerId, $"{YearToDate}&drillGroupId={dividends.Id}"));
        Assert.Equal(("USD", 167.9m), (categoryLines.CurrencyCode, categoryLines.Total!.Value));
        Assert.Equal([30m, 50m, 75m], categoryLines.Lines.Select(l => l.Amount).Order());
        Assert.Equal([35.4m, 57.5m, 75m], categoryLines.Lines.Select(l => l.ConvertedAmount!.Value).Order());

        var byAccount = await GetAsync<ReportSummaryDto>(client, Url(ledger.LedgerId, $"{YearToDate}&grouping=Account"));
        Assert.Equal([(eur.Id, 80m, "EUR"), (usd.Id, 75m, "USD")],
            byAccount.GroupTotals.Select(g => (g.GroupId!.Value, g.Amount!.Value, g.CurrencyCode!)));
        Assert.Equal(167.9m, byAccount.Total);
        var euroLines = await GetAsync<InvestmentIncomeLinesResult>(
            client, LinesUrl(ledger.LedgerId, $"{YearToDate}&grouping=Account&drillGroupId={eur.Id}"));
        Assert.Equal(("EUR", 80m), (euroLines.CurrencyCode, euroLines.Total!.Value));
        Assert.All(euroLines.Lines, l => Assert.Equal(l.Amount, l.ConvertedAmount));

        var oneAccount = await GetAsync<ReportSummaryDto>(client, Url(ledger.LedgerId, $"{YearToDate}&accountIds={eur.Id}"));
        Assert.Equal(("EUR", 80m), (oneAccount.CurrencyCode, oneAccount.Total!.Value));
    }

    /// <summary>
    /// Converted lines add up to the clicked figure exactly (ADR-0118 D4): each line is
    /// converted and rounded on its own, the figure once over their sum, so the oldest line
    /// takes what the others leave, as a position's last lot does. Two equal euro dividends
    /// at a rate of five places convert to a ten-thousandth less together than each alone,
    /// summed. Paged one line at a time, the last page carries the remainder.
    /// </summary>
    [Fact]
    public async Task Converted_lines_add_up_to_the_figure_exactly_across_pages()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var eur = await ledger.AddInvestmentAccountAsync("Euro Brokerage", currencyCode: "EUR");
        await ledger.AddInvestmentAccountAsync("Brokerage");
        var fund = await ledger.AddSecurityAsync("Index Fund", "IDXF");
        var dividends = await ledger.AddCategoryAsync("Dividends", "income");
        await DividendAsync(ledger, eur.Id, fund, dividends.Id, 1.00m, Noon(2026, 3, 2));
        await DividendAsync(ledger, eur.Id, fund, dividends.Id, 1.00m, Noon(2026, 3, 2).AddHours(3));
        await SeedEurUsdAsync(ledger, (new DateOnly(2026, 3, 2), 1.08335m));
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var lines = await GetAsync<InvestmentIncomeLinesResult>(
            client, LinesUrl(ledger.LedgerId, $"{YearToDate}&drillGroupId={dividends.Id}"));
        Assert.Equal(("USD", 2.1667m), (lines.CurrencyCode, lines.Total!.Value));
        Assert.Equal(lines.Total, lines.Lines.Sum(l => l.ConvertedAmount!.Value));
        // The newest line is its own conversion; the oldest takes the remainder.
        Assert.Equal([1.0834m, 1.0833m], lines.Lines.Select(l => l.ConvertedAmount!.Value));

        var first = await GetAsync<InvestmentIncomeLinesResult>(
            client, LinesUrl(ledger.LedgerId, $"{YearToDate}&drillGroupId={dividends.Id}&limit=1"));
        var last = await GetAsync<InvestmentIncomeLinesResult>(
            client, LinesUrl(ledger.LedgerId, $"{YearToDate}&drillGroupId={dividends.Id}&limit=1&offset=1"));
        Assert.Equal(lines.Lines.Select(l => l.ConvertedAmount),
            first.Lines.Concat(last.Lines).Select(l => l.ConvertedAmount));
    }

    [Fact]
    public async Task Refuses_what_it_cannot_answer()
    {
        var s = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, s.Ledger);
        var id = s.Ledger.LedgerId;

        Assert.Contains("grouping must be Category, Security or Account.", await RefusedAsync(client, Url(id, "grouping=Type")));
        Assert.Contains("bucket must be None, Month, Quarter or Year.", await RefusedAsync(client, Url(id, "bucket=Day")));
        Assert.Contains("accountIds must name the ledger's investment accounts.",
            await RefusedAsync(client, Url(id, $"accountIds={s.Bank.Id}")));
        Assert.Contains("drillGroupId names no figure of this report.",
            await RefusedAsync(client, LinesUrl(id, $"{YearToDate}&drillGroupId={Guid.NewGuid()}")));
        Assert.Contains("drillNoGroup names no figure of this report.",
            await RefusedAsync(client, LinesUrl(id, $"{YearToDate}&drillNoGroup=true")));
        Assert.Contains("drillPeriod names no figure of this report.",
            await RefusedAsync(client, LinesUrl(id, $"{YearToDate}&drillPeriod=2026-Q3")));
        Assert.Contains("drillPeriod names no figure of this report.",
            await RefusedAsync(client, LinesUrl(id, $"{YearToDate}&bucket=Quarter&drillPeriod=2025-Q3")));
        Assert.Contains("A drill names one group",
            await RefusedAsync(client, LinesUrl(id, $"{YearToDate}&grouping=Security&drillGroupId={s.UsTotal}&drillNoGroup=true")));
        Assert.Contains("limit must be a whole number from 1 to 100.",
            await RefusedAsync(client, LinesUrl(id, $"{YearToDate}&limit=0")));
        Assert.Contains("offset must be a whole number, 0 or more.",
            await RefusedAsync(client, LinesUrl(id, $"{YearToDate}&offset=-1")));
        Assert.Contains("drillGroupId must be a GUID.",
            await RefusedAsync(client, CsvUrl(id, $"{YearToDate}&drillGroupId=dividends")));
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
