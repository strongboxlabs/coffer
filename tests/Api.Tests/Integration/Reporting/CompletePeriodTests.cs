using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// Complete periods (ADR-0104 D5): Last month, Last quarter and Last year are sliding,
/// aligned windows that end where the current period starts, so they cover whole periods
/// only, and the same ones whichever day of the current period the report runs on.
/// </summary>
/// <remarks>
/// <see cref="Coffer.Api.Tests.Unit.ReportSpecWindowTests"/> proves the arithmetic; these
/// prove the summary filters by it. Each posting sits on the first or the last day of a
/// period, half an hour inside it, so a window a period or a day out of place moves a
/// posting in or out of the total. The amounts are powers of two, so a total names the
/// postings it holds.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class CompletePeriodTests : DatabaseTest
{
    public CompletePeriodTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime FirstThing(int year, int month, int day) => new(year, month, day, 0, 30, 0, DateTimeKind.Utc);

    private static DateTime LastThing(int year, int month, int day) => new(year, month, day, 23, 30, 0, DateTimeKind.Utc);

    private async Task<SyntheticLedger> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        foreach (var (at, amount) in new[]
                 {
                     (FirstThing(2025, 1, 1), 1m),
                     (LastThing(2025, 12, 31), 2m),
                     (FirstThing(2026, 1, 1), 4m),
                     (LastThing(2026, 6, 30), 8m),
                     (FirstThing(2026, 7, 1), 16m),
                     (LastThing(2026, 9, 30), 32m),
                     (FirstThing(2026, 10, 1), 64m),
                     (LastThing(2026, 10, 31), 128m),
                     (FirstThing(2026, 11, 1), 256m),
                 })
            await ledger.AddTransactionPairAsync(category.Id, bank.Id, amount, at);
        return ledger;
    }

    private async Task<ReportResult> LastAsync(SyntheticLedger ledger, ReportWindowUnit unit, int count, DateOnly today) =>
        await new ReportingRepository(Db.NewDbContext(), TimeProvider.System).SummarizeAsync(new ReportSpec
        {
            LedgerId = ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            DateMode = ReportDateMode.Sliding,
            WindowCount = count,
            WindowUnit = unit,
            WindowAlignToPeriod = true,
            WindowComplete = true,
        }, today);

    [Theory]
    // Last month, run on November's first day and on its last: October's two.
    [InlineData(ReportWindowUnit.Month, 1, "2026-11-01", 64 + 128)]
    [InlineData(ReportWindowUnit.Month, 1, "2026-11-30", 64 + 128)]
    // Last quarter, run on Q4's first day and on its last: Q3's two.
    [InlineData(ReportWindowUnit.Quarter, 1, "2026-10-01", 16 + 32)]
    [InlineData(ReportWindowUnit.Quarter, 1, "2026-12-31", 16 + 32)]
    // Last year, run on 2026's first day and on its last: 2025's two.
    [InlineData(ReportWindowUnit.Year, 1, "2026-01-01", 1 + 2)]
    [InlineData(ReportWindowUnit.Year, 1, "2026-12-31", 1 + 2)]
    // Last two quarters on Q4's first day: Q2's last day and all of Q3.
    [InlineData(ReportWindowUnit.Quarter, 2, "2026-10-01", 8 + 16 + 32)]
    public async Task A_complete_window_holds_whole_periods_whichever_day_it_runs(
        ReportWindowUnit unit, int count, string today, int expected)
    {
        var ledger = await SeedAsync();

        var result = await LastAsync(ledger, unit, count, DateOnly.Parse(today, System.Globalization.CultureInfo.InvariantCulture));

        Assert.Equal((decimal)expected, result.Total);
    }

    [Fact]
    public async Task The_endpoint_resolves_last_month_and_names_its_bounds()
    {
        var ledger = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        var cookie = await ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var body = await client.GetFromJsonAsync<JsonElement>(
            $"/api/ledgers/{ledger.LedgerId}/reports/summary?measure=Spending&groupBy=Category&bucket=Month"
            + "&dateMode=Sliding&windowCount=1&windowUnit=Month&windowAlign=true&windowComplete=true&today=2026-11-25");

        Assert.Equal(192m, body.GetProperty("total").GetDecimal());
        Assert.Equal(new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc), body.GetProperty("fromUtc").GetDateTime().ToUniversalTime());
        Assert.Equal(new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc), body.GetProperty("toUtc").GetDateTime().ToUniversalTime());
        Assert.Equal("2026-10", Assert.Single(body.GetProperty("periodTotals").EnumerateArray()).GetProperty("period").GetString());
    }
}
