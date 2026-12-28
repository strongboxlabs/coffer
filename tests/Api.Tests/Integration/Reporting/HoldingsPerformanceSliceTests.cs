using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsPerformanceSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// Income and fees paid to an account's slice of a pooled holding (ADR-0130): "paid after a
/// sale in full counts at the sale" is judged on the slice of the account that was paid, not on
/// the pooled quantity, so another account still holding the security does not move the payment
/// onto its pay date and a base the payment itself is most of. Boundary matrix of engineering
/// standards 5.2.1 plus the production shape (a hundred shares held, a hundred thousand traded).
/// The fixture's default security is an equity one, a record-date fund, which keeps this rule
/// (ADR-0131); the money market, bond and unclassified ones are spread by share-days instead
/// (<see cref="HoldingsPerformanceAccrualTests"/>).
/// </summary>
/// <remarks>Synthetic data only. Mutation caught: <c>CountedAt</c> reading the pooled quantity.</remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsPerformanceSliceTests : DatabaseTest
{
    public HoldingsPerformanceSliceTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    public static TheoryData<Boundary.Position> Positions => Boundary.Positions;

    private sealed record Pool(
        SyntheticLedger Ledger, AccountRow A, AccountRow B, Guid Security, Guid Dividends);

    /// <summary>Two accounts holding one fund: A bought on January 10, nothing in B yet. The
    /// price is flat at <paramref name="price"/> on every day used.</summary>
    private async Task<Pool> PoolAsync(decimal heldInA, decimal price, int shareDecimals = 0)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var a = await ledger.AddInvestmentAccountAsync("Account A");
        var b = await ledger.AddInvestmentAccountAsync("Account B");
        var security = await ledger.AddSecurityAsync("Fund", "FND", shareDecimals: shareDecimals);
        var dividends = await ledger.AddCategoryAsync("Dividends", "income");
        await ledger.AddInvestmentBuyAsync(a.Id, a.HoldingsAccountId!.Value, security, heldInA, price, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(security, price, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(security, price, Utc(2024, 1, 31));
        return new Pool(ledger, a, b, security, dividends.Id);
    }

    private static async Task TradeInBAsync(Pool p, decimal bought, decimal sold, decimal price)
    {
        foreach (var day in new[] { 1, 2, 5 }) await p.Ledger.AddSecurityPriceAsync(p.Security, price, Utc(2024, 2, day));
        await p.Ledger.AddInvestmentBuyAsync(p.B.Id, p.B.HoldingsAccountId!.Value, p.Security, bought, price, Utc(2024, 2, 1));
        await p.Ledger.AddInvestmentSellAsync(p.B.Id, p.B.HoldingsAccountId!.Value, p.Security, sold, price, Utc(2024, 2, 2));
    }

    /// <summary>
    /// The reported shape: a hundred shares held in A, a hundred thousand bought in B and all
    /// sold the next day, ten dollars of interest three days later. The ten dollars is measured
    /// against what B's sale emptied (about a hundred thousand), not against A's hundred.
    /// </summary>
    [Fact]
    public async Task Income_paid_to_an_emptied_slice_is_measured_against_what_it_emptied()
    {
        var p = await PoolAsync(100m, 1m);
        await TradeInBAsync(p, 100_000m, 100_000m, 1m);
        await p.Ledger.AddInvestmentDividendAsync(p.B.Id, p.Security, p.Dividends, 10m, Utc(2024, 2, 5));
        await p.Ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, p.Ledger, null, Utc(2024, 3, 1));

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10m, row.Income);
        Assert.Equal(10m, row.Gain);
        Assert.Equal(10.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(row.TimeWeightedCumulative, r.Combined.TimeWeightedCumulative);
        AssertConsistent(r);
    }

    /// <summary>The same at every magnitude: B's slice and A's are equal, the payment half of
    /// one of them, so the right base is both slices and the wrong one is one slice and the
    /// payment (a third against a quarter).</summary>
    [Theory]
    [MemberData(nameof(Positions))]
    public async Task Income_paid_to_an_emptied_slice_counts_at_the_sale_at_every_magnitude(Boundary.Position position)
    {
        var price = position.SellPrice;
        var p = await PoolAsync(position.Quantity, price, Boundary.QuantityScale);
        await TradeInBAsync(p, position.Quantity, position.Quantity, price);
        var each = decimal.Round(position.Quantity * price, Boundary.MoneyScale);
        var income = decimal.Round(each / 2m, Boundary.MoneyScale);
        await p.Ledger.AddInvestmentDividendAsync(p.B.Id, p.Security, p.Dividends, income, Utc(2024, 2, 5));
        await p.Ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, p.Ledger, null, Utc(2024, 3, 1));

        var row = Assert.Single(r.Holdings);
        Assert.Equal(income, row.Income);
        Assert.Equal((double)(income / (2m * each)), row.TimeWeightedCumulative!.Value, 4);
        Assert.Equal(row.TimeWeightedCumulative, r.Combined.TimeWeightedCumulative);
        AssertConsistent(r);
    }

    /// <summary>A fee posted to the emptied slice counts at the sale the same way, as a
    /// negative.</summary>
    [Fact]
    public async Task A_fee_paid_to_an_emptied_slice_counts_at_the_sale()
    {
        var p = await PoolAsync(100m, 1m);
        await TradeInBAsync(p, 100_000m, 100_000m, 1m);
        var fees = await p.Ledger.AddCategoryAsync("Fees", "expense");
        await AddFeeAsync(p.Ledger, p.B.Id, p.Security, fees.Id, 10m, Utc(2024, 2, 5));
        await p.Ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, p.Ledger, null, Utc(2024, 3, 1));

        var row = Assert.Single(r.Holdings);
        Assert.Equal(-10m, row.Gain);
        Assert.Equal(-10.0 / 100_100.0, row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>A slice that still holds a share when it is paid is paid on the pay date, on
    /// the pooled base of that day: the rule is about a slice sold in full and nothing else.</summary>
    [Fact]
    public async Task Income_paid_to_a_slice_still_held_counts_on_its_pay_date()
    {
        var p = await PoolAsync(100m, 1m);
        await TradeInBAsync(p, 100_000m, 99_999m, 1m);
        await p.Ledger.AddInvestmentDividendAsync(p.B.Id, p.Security, p.Dividends, 10m, Utc(2024, 2, 5));
        await p.Ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, p.Ledger, null, Utc(2024, 3, 1));

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10.0 / 101.0, row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }

    /// <summary>A slice that never held the security counts a payment on its pay date, as
    /// before: there is no sale to count it at.</summary>
    [Fact]
    public async Task Income_paid_to_a_slice_that_never_held_counts_on_its_pay_date()
    {
        var p = await PoolAsync(100m, 1m);
        await p.Ledger.AddSecurityPriceAsync(p.Security, 1m, Utc(2024, 2, 5));
        await p.Ledger.AddInvestmentDividendAsync(p.B.Id, p.Security, p.Dividends, 10m, Utc(2024, 2, 5));
        await p.Ledger.RecomputeHoldingsAsync();

        var r = await RunAsync(Db, p.Ledger, null, Utc(2024, 3, 1));

        var row = Assert.Single(r.Holdings);
        Assert.Equal(10.0 / 100.0, row.TimeWeightedCumulative!.Value, 9);
        AssertConsistent(r);
    }
}
