using System.Runtime.CompilerServices;

using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsAccrualPortfolio;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The acceptance test of the share-days rule (ADR-0131): Holdings performance over one ledger of
/// every shape a payment can meet, read before the rule (the committed snapshot, taken from the
/// engine as it was) and after it, and the difference between them is exactly the expected one.
/// No dollar figure of any holding or of the combined line moves; the holdings the rule leaves
/// alone are identical to the last bit, in their rows and in every point of their lines; the
/// holdings it re-counts over the same capital move by a second-order term at most; and the ones whose
/// payment was measured against the wrong capital move, the money market fund no longer by tens
/// of percent.
/// </summary>
/// <remarks>Synthetic data only. The snapshot is the engine's own output before the change, not a
/// hand-written figure; it is regenerated only by a decision to change the rule again.</remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsAccrualSnapshotTests : DatabaseTest
{
    public HoldingsAccrualSnapshotTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static string SnapshotPath([CallerFilePath] string here = "") =>
        Path.Combine(Path.GetDirectoryName(here)!, "Snapshots", "holdings-before-share-days.json");

    [Fact]
    public async Task The_difference_from_the_snapshot_is_exactly_the_expected_one()
    {
        var before = Parse(await File.ReadAllTextAsync(SnapshotPath()));
        var (result, tickerOf) = await BuildAndRunAsync(Db);
        var after = Parse(Snapshot(result, tickerOf));

        // The same holdings, in the same rows.
        Assert.Equal(before.Rows.Keys.Order(), after.Rows.Keys.Order());
        Assert.Equal(
            Unchanged.Concat(Changed).Concat(SameWithinRounding).Order(),
            before.Rows.Keys.Order());

        // No dollar figure moves, in any row or in the combined line.
        foreach (var ticker in before.Rows.Keys)
        {
            var (was, now) = (before.Rows[ticker], after.Rows[ticker]);
            Assert.Equal((was.StartValue, was.EndValue, was.NetBought, was.Income, was.Gain),
                (now.StartValue, now.EndValue, now.NetBought, now.Income, now.Gain));
        }
        Assert.Equal(
            (before.Combined.StartValue, before.Combined.EndValue, before.Combined.NetBought, before.Combined.Income, before.Combined.Gain),
            (after.Combined.StartValue, after.Combined.EndValue, after.Combined.NetBought, after.Combined.Income, after.Combined.Gain));

        // What the rule leaves alone is identical: the row and every point of the line.
        foreach (var ticker in Unchanged)
        {
            Assert.Equal(before.Rows[ticker], after.Rows[ticker]);
            Assert.Equal(before.Lines[ticker], after.Lines[ticker]);
        }

        // What it re-counts over the same capital moves by the compounding of its pieces at most:
        // (1 + a)(1 + b) against 1 + a + b, a cross term of about a millionth here.
        foreach (var ticker in SameWithinRounding)
        {
            Assert.Equal(before.Rows[ticker].Cumulative!.Value, after.Rows[ticker].Cumulative!.Value, 5);
            for (var i = 0; i < before.Lines[ticker].Count; i++)
                Assert.Equal(before.Lines[ticker][i] ?? double.NaN, after.Lines[ticker][i] ?? double.NaN, 5);
        }

        // What it changes, changes, and in the right direction.
        foreach (var ticker in Changed)
            Assert.NotEqual(before.Rows[ticker].Cumulative!.Value, after.Rows[ticker].Cumulative!.Value, 9);

        // The sold-down money market fund, worked out by hand from the ledger in the portfolio
        // file. The first payment weighs three segments by shares x days; in whole cents the two
        // small pieces round to nothing and the payment is counted whole at the sell down, over
        // the capital held through it. The second has one segment, over the shares then held.
        Assert.True(before.Rows["MMSELLDOWN"].Cumulative > 0.5);
        const double sellDownCapital = 100_000.0;
        const double sellDownFirst = 10.0;
        const double sellDownSecond = 0.01;
        const double sellDownBalance = 15.0;
        Assert.Equal(
            ((1.0 + (sellDownFirst / sellDownCapital)) * (1.0 + (sellDownSecond / sellDownBalance))) - 1.0,
            after.Rows["MMSELLDOWN"].Cumulative!.Value, 9);

        // The bond fund bought into every month, worked out by hand: each payment is spread over
        // the shares and days of its interval, in whole cents, each piece over the capital held
        // through its segment (pieces and capitals in the order of the instants they land on).
        double[] pieces = [3.05, 1.95, 1.62, 3.38, 5.0];
        double[] capitals = [10_000.0, 11_000.0, 11_000.0, 12_000.0, 12_000.0];
        var bondChain = pieces.Zip(capitals, (piece, capital) => 1.0 + (piece / capital))
            .Aggregate(1.0, (all, step) => all * step) - 1.0;
        Assert.Equal(bondChain, after.Rows["BONDGROW"].Cumulative!.Value, 9);
    }
}
