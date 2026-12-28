using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsPerformanceSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The Holdings performance report at the boundary matrix (<see cref="Boundary.Positions"/>,
/// engineering standards 5.2.1): a position bought and sold in full at every magnitude, and
/// the production shapes of a position (a lot count of a hundred, a float sum that is not
/// exact).
/// </summary>
/// <remarks>Synthetic data only.</remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsPerformanceBoundaryTests : DatabaseTest
{
    public HoldingsPerformanceBoundaryTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    public static TheoryData<Boundary.Position> Positions => Boundary.Positions;

    /// <summary>
    /// A position bought on January 10 and sold in full on February 15 returns what its price
    /// did, whatever its size: the return is proceeds over basis less one, the net bought is
    /// the basis less the proceeds, and the gain is the position's gain, each within the cent a
    /// fractional share count rounds a basis by.
    /// </summary>
    [Theory]
    [MemberData(nameof(Positions))]
    public async Task A_position_bought_and_sold_in_full_returns_what_its_price_did(Boundary.Position position)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var security = await ledger.AddSecurityAsync("Held", "HLD", shareDecimals: Boundary.QuantityScale);
        await ledger.AddBoundaryPositionAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, security, position, Utc(2024, 1, 10));
        await ledger.AddInvestmentSellAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, security, position.Quantity, position.SellPrice,
            Utc(2024, 2, 15));
        await ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, ledger, null, Utc(2024, 4, 1));

        var row = Assert.Single(r.Holdings);
        var expected = (double)(position.Proceeds / position.Basis) - 1.0;
        Assert.Equal(expected, row.TimeWeightedCumulative!.Value, 6);
        Assert.Null(row.EndShares);
        Assert.Null(row.EndValue);
        Assert.Equal(D(2024, 2, 15), row.SoldOn);
        var tolerance = (double)position.Tolerance;
        Assert.Equal((double)position.Basis, (double)(row.NetBought!.Value + position.Proceeds), tolerance);
        Assert.Equal((double)position.Gain, (double)row.Gain!.Value, tolerance);
        Assert.Equal(row.TimeWeightedCumulative, r.Combined.TimeWeightedCumulative);
        AssertConsistent(r);
    }

    /// <summary>
    /// A position sold down to a thousandth of itself, then paid a distribution one and a half
    /// times the residual's value: the step on the residual is not the position's return, so
    /// the holding returns what its price did while it was held in size, at both magnitudes.
    /// The distribution is in the gain and the income all the same.
    /// </summary>
    /// <remarks>Mutation caught: the holdings boundaries not carrying earnings (the residual's
    /// +150% compounds into the cumulative figure).</remarks>
    [Theory]
    [MemberData(nameof(Positions))]
    public async Task Income_paid_on_a_sold_down_residual_does_not_compound_into_the_return(
        Boundary.Position position)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var holdings = brokerage.HoldingsAccountId!.Value;
        var security = await ledger.AddSecurityAsync("Held", "HLD", shareDecimals: Boundary.QuantityScale);
        var dividends = await ledger.AddCategoryAsync("Dividends", kind: "income");
        var residual = position.Quantity / 1000m;
        var income = decimal.Round(residual * position.SellPrice * 1.5m, Boundary.MoneyScale);

        await ledger.AddBoundaryPositionAsync(brokerage.Id, holdings, security, position, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(security, position.SellPrice, Utc(2024, 2, 1));
        await ledger.AddInvestmentSellAsync(
            brokerage.Id, holdings, security, position.Quantity - residual, position.SellPrice, Utc(2024, 2, 1));
        await ledger.AddInvestmentDividendAsync(brokerage.Id, security, dividends.Id, income, Utc(2024, 4, 1));
        await ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, ledger, null, Utc(2024, 6, 1));

        var row = Assert.Single(r.Holdings);
        Assert.Equal((double)position.Ratio - 1.0, row.TimeWeightedCumulative!.Value, 6);
        Assert.Equal(income, row.Income);
        Assert.Equal(row.TimeWeightedCumulative, r.Combined.TimeWeightedCumulative);
        AssertConsistent(r);
    }

    /// <summary>
    /// A hundred lots bought one a day are one holding priced once: the return is the price's
    /// over the stretch the lots were bought, the shares are the lots' sum, and the net bought
    /// is the sum of each purchase at its day's price (every price a float sum is not exact in).
    /// </summary>
    [Fact]
    public async Task A_hundred_lots_are_one_holding()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var security = await ledger.AddSecurityAsync("Lots", "LOT");
        var first = Utc(2024, 1, 1);
        decimal shares = 0m;
        decimal bought = 0m;
        for (var i = 0; i < 100; i++)
        {
            var day = first.AddDays(i);
            var price = 100m + (i * 0.1m);
            var quantity = 1.1m;
            await ledger.AddInvestmentBuyAsync(
                brokerage.Id, brokerage.HoldingsAccountId!.Value, security, quantity, price, day);
            await ledger.AddSecurityPriceAsync(security, price, day);
            shares += quantity;
            bought += Math.Round(quantity * price, 2, MidpointRounding.AwayFromZero);
        }
        await ledger.AddSecurityPriceAsync(security, 120m, Utc(2024, 4, 10));

        var r = await RunAsync(Db, ledger, null, Utc(2024, 4, 11));

        var row = Assert.Single(r.Holdings);
        Assert.Equal(shares, row.EndShares);
        Assert.Equal(Math.Round(shares * 120m, 2, MidpointRounding.AwayFromZero), row.EndValue);
        Assert.Equal((double)bought, (double)row.NetBought!.Value, 1.0);
        Assert.Equal(row.EndValue - row.NetBought, row.Gain);
        Assert.NotNull(row.TimeWeightedCumulative);
        AssertConsistent(r);
    }
}
