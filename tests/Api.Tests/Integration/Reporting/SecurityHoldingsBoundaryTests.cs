using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// A security's holdings by account (the security page's Held in panel) at every magnitude
/// of the boundary matrix (engineering standards 5.2.1): the position, its lots and the
/// total agree, and the lots add to the position exactly.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SecurityHoldingsBoundaryTests : DatabaseTest
{
    public SecurityHoldingsBoundaryTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_position_at_any_magnitude_reads_with_lots_that_add_to_it_exactly(Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var holdings = brokerage.HoldingsAccountId!.Value;
        var sec = await ledger.AddSecurityAsync("Index Fund", "IDX");
        await ledger.AddTransactionPairAsync(brokerage.Id, bank.Id, p.Basis, Utc(2024, 1, 10));
        await ledger.AddBoundaryPositionAsync(brokerage.Id, holdings, sec, p, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(sec, p.SellPrice, Utc(2024, 6, 1));

        await using var db = Db.NewDbContext();
        var held = await new InvestmentReportingRepository(db, TimeProvider.System)
            .SecurityHoldingsAsync(ledger.LedgerId, sec, today: null);

        Assert.NotNull(held);
        var account = Assert.Single(held.Accounts);
        Assert.Equal(brokerage.Id, account.AccountId);
        Assert.Equal(p.Quantity, account.Quantity);
        Assert.Equal(p.Quantity, held.TotalQuantity);
        Assert.NotNull(account.Value);

        // Valued at the quoted price; a quantity that overflowed or was dropped fails here.
        var expected = decimal.Round(p.Quantity * p.SellPrice, 2, MidpointRounding.AwayFromZero);
        Assert.True(Math.Abs(account.Value!.Value - expected) <= p.Tolerance,
            $"{p.Name}: value {account.Value}, expected {expected}");
        Assert.Equal(account.Value - account.CostBasis, account.UnrealizedGain);

        // The lots add to the position exactly, whatever each was rounded to.
        Assert.NotEmpty(account.Lots);
        Assert.Equal(account.Quantity, account.Lots.Sum(l => l.Quantity));
        Assert.Equal(account.CostBasis, account.Lots.Sum(l => l.Cost));
        Assert.Equal(account.Value, account.Lots.Sum(l => l.Value));

        // One currency: the total is the one account's figures.
        Assert.Equal(account.CostBasis, held.TotalCostBasis);
        Assert.Equal(account.Value, held.TotalValue);
    }
}
