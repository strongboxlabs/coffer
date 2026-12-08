using System.Net;
using System.Net.Http.Json;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Support;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsReportSeed;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// <see cref="SyntheticLedger.AddInvestmentDividendAsync"/> writes the dividend the app
/// writes: the investment entry form's <c>dividend_cash</c> (and every other path that writes
/// one: an accepted import goes through that form, a reminder's template through the same
/// posting builder, the Moneydance import drops the zero security split), one category pair
/// with the security on the brokerage's leg and no leg on the holdings sibling.
/// </summary>
/// <remarks>
/// A seed that adds a zero security leg on the holdings sibling at the pair's posting index
/// makes that index three legs, so every reader that pairs a leg with the other legs of its
/// posting (the resolved view) pairs the category leg twice, and every income reader counts
/// the dividend twice. Tests that seed with it then fail or pass against a ledger the app
/// cannot hold.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class DividendSeedShapeTests : DatabaseTest
{
    public DividendSeedShapeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime At = new(2026, 3, 2, 12, 0, 0, DateTimeKind.Utc);

    private sealed record LegShape(
        string Side, int PostingIndex, decimal Amount, bool CarriesSecurity, decimal? Quantity,
        decimal? UnitPrice, string? PostingRole);

    private async Task<(string? Action, IReadOnlyList<LegShape> Legs)> ShapeAsync(
        Guid headerId, Guid brokerage, Guid holdings, Guid category, Guid security)
    {
        await using var db = Db.NewDbContext();
        var action = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.Id == headerId).Select(h => h.Action).SingleAsync();
        var legs = await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == headerId).ToListAsync();
        string Side(Guid accountId) =>
            accountId == brokerage ? "brokerage"
            : accountId == holdings ? "holdings"
            : accountId == category ? "category"
            : accountId.ToString();
        return (action, legs
            .Select(l => new LegShape(Side(l.AccountId), l.PostingIndex, l.Amount, l.SecurityId == security,
                l.Quantity, l.UnitPrice, l.PostingRole))
            .OrderBy(l => l.Side, StringComparer.Ordinal)
            .ToList());
    }

    [Fact]
    public async Task The_seeded_dividend_has_the_legs_the_entry_form_writes()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var holdings = brokerage.HoldingsAccountId!.Value;
        var category = await ledger.AddCategoryAsync("Dividends", "income");
        var security = await ledger.AddSecurityAsync("Fund A", "FNDA");

        var seeded = await ledger.AddInvestmentDividendAsync(brokerage.Id, security, category.Id, 25m, At);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = brokerage.Id, Action = "dividend_cash", SecurityId = security,
                Amount = 25m, CategoryAccountId = category.Id, PostedAt = At.AddDays(1),
            });
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        var entered = (await response.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>())
            .GetProperty("headerId").GetGuid();

        var fromForm = await ShapeAsync(entered, brokerage.Id, holdings, category.Id, security);
        var fromSeed = await ShapeAsync(seeded, brokerage.Id, holdings, category.Id, security);

        // The anchor: the form's dividend is one category pair, the security on the cash leg.
        Assert.Equal("dividend_cash", fromForm.Action);
        Assert.Equal(
            [
                new LegShape("brokerage", 0, 25m, true, null, null, "income"),
                new LegShape("category", 0, -25m, false, null, null, "income"),
            ],
            fromForm.Legs);
        Assert.Equal(fromForm.Action, fromSeed.Action);
        Assert.Equal(fromForm.Legs, fromSeed.Legs);
    }

    [Fact]
    public async Task The_income_readers_count_a_seeded_dividend_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var category = await ledger.AddCategoryAsync("Dividends", "income");
        var security = await ledger.AddSecurityAsync("Fund A", "FNDA");
        await ledger.AddInvestmentDividendAsync(brokerage.Id, security, category.Id, 25m, At);

        var clock = new TestClock(new DateTimeOffset(2026, 11, 28, 12, 0, 0, TimeSpan.Zero));
        var income = await new InvestmentReportingRepository(Db.NewDbContext(), clock).IncomeAsync(
            ledger.LedgerId, null, null, null, null, InvestmentIncomeGroupBy.Security, ReportTimeBucket.None);

        Assert.Equal(25m, income.Total);
        Assert.Equal((security, 25m), (income.Rows.Single().GroupId!.Value, income.Rows.Single().Amount!.Value));
    }
}
