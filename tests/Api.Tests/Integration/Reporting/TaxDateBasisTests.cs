using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The tax-date basis (ADR-0104 D5, ADR-0116): a report counts each posting on its implied tax
/// date, the tax date entered on the transaction or else its posted date, on the UTC day.
/// That date decides the range a posting falls in, the period it is grouped under and the
/// day its exchange rate is read for.
/// </summary>
/// <remarks>
/// Across a year end: a transaction posted in January with a December tax date belongs to
/// last year by tax date and to this year by posted date, and one with no tax date entered
/// belongs where it posted under both.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class TaxDateBasisTests : DatabaseTest
{
    public TaxDateBasisTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int year, int month, int day, int hour = 0) =>
        new(year, month, day, hour, 0, 0, DateTimeKind.Utc);

    private static readonly DateTime December = Utc(2025, 12, 1);
    private static readonly DateTime January = Utc(2026, 1, 1);
    private static readonly DateTime February = Utc(2026, 2, 1);

    /// <summary>A USD ledger with a USD and a EUR account, both spending on Category A: one
    /// spend posted 2 January with a tax date of 30 December entered; one posted 15 January
    /// with none; one in EUR posted 3 January with a tax date of 31 December. EUR converts at
    /// one rate through December and another from January.</summary>
    private async Task<SyntheticLedger> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var home = await ledger.AddBankAccountAsync("Account A");
        var abroad = await ledger.AddBankAccountAsync("Account B", currencyCode: "EUR");
        var category = await ledger.AddCategoryAsync("Category A");

        var entered = await ledger.AddTransactionPairAsync(category.Id, home.Id, 100m, Utc(2026, 1, 2, 10));
        await ledger.EditHeaderAsync(entered.ToTxnId, transactedAt: Utc(2025, 12, 30));
        await ledger.AddTransactionPairAsync(category.Id, home.Id, 50m, Utc(2026, 1, 15, 10));
        var foreign = await ledger.AddTransactionPairAsync(category.Id, abroad.Id, 10m, Utc(2026, 1, 3, 10));
        // An entered tax date keeps the time of day a feed sent: its UTC day is what counts.
        await ledger.EditHeaderAsync(foreign.ToTxnId, transactedAt: Utc(2025, 12, 31, 18));

        await BenchmarkSeed.SeedRatesAsync(
            Db, ledger, "EUR", "USD", new DateOnly(2025, 12, 20), new DateOnly(2026, 1, 20), new DateOnly(2026, 1, 20),
            day => day.Year == 2025 ? 2m : 3m);
        return ledger;
    }

    private async Task<ReportResult> SummaryAsync(
        SyntheticLedger ledger, ReportDateBasis basis, DateTime from, DateTime to, ReportTimeBucket bucket = ReportTimeBucket.Month) =>
        await new ReportingRepository(Db.NewDbContext(), TimeProvider.System).SummarizeAsync(new ReportSpec
        {
            LedgerId = ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            GroupBy = ReportGroupBy.Category,
            TimeBucket = bucket,
            FromUtc = from,
            ToUtc = to,
            DateBasis = basis,
        });

    [Fact]
    public async Task The_range_takes_an_entered_tax_date_and_otherwise_the_posted_date()
    {
        var ledger = await SeedAsync();

        // December by tax date: the first spend and the EUR one at December's rate.
        Assert.Equal(120m, (await SummaryAsync(ledger, ReportDateBasis.Tax, December, January)).Total);
        // January by tax date: only the spend with no tax date, which counts on its posted day.
        Assert.Equal(50m, (await SummaryAsync(ledger, ReportDateBasis.Tax, January, February)).Total);

        // By posted date, December is empty and January holds all three, the EUR one at January's rate.
        var postedDecember = await SummaryAsync(ledger, ReportDateBasis.Posted, December, January);
        Assert.Equal(0m, postedDecember.Total);
        Assert.Empty(postedDecember.Rows);
        Assert.Equal(180m, (await SummaryAsync(ledger, ReportDateBasis.Posted, January, February)).Total);
    }

    [Fact]
    public async Task The_period_is_the_tax_dates_and_the_rate_is_the_tax_dates_day()
    {
        var ledger = await SeedAsync();

        var byYear = await SummaryAsync(ledger, ReportDateBasis.Tax, Utc(2025, 1, 1), Utc(2027, 1, 1), ReportTimeBucket.Year);
        Assert.Equal(
            new Dictionary<string, decimal?> { ["2025"] = 120m, ["2026"] = 50m },
            byYear.PeriodTotals!.ToDictionary(p => p.Period, p => p.Amount));

        // By day, each on its tax date's UTC day; the EUR posting at that day's rate.
        var byDay = await SummaryAsync(ledger, ReportDateBasis.Tax, December, January, ReportTimeBucket.Day);
        Assert.Equal(
            new Dictionary<string, decimal?> { ["2025-12-30"] = 100m, ["2025-12-31"] = 20m },
            byDay.Rows.ToDictionary(r => r.Period!, r => r.Amount));

        var posted = await SummaryAsync(ledger, ReportDateBasis.Posted, Utc(2025, 1, 1), Utc(2027, 1, 1), ReportTimeBucket.Year);
        Assert.Equal(
            new Dictionary<string, decimal?> { ["2025"] = 0m, ["2026"] = 180m },
            posted.PeriodTotals!.ToDictionary(p => p.Period, p => p.Amount));
    }
}
