using Coffer.Domain.Investment;

using Change = Coffer.Domain.Investment.IncomeAccrual.Change;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// Where a payment is counted (<see cref="IncomeAccrual.ByShareDays"/>, ADR-0131). Every figure
/// is worked out by hand: a payment splits in proportion to the shares held times the calendar
/// days they were held overnight, and a piece lands on the date that ends its segment.
/// </summary>
public sealed class IncomeAccrualTests
{
    private static readonly DateTime Origin = new(2025, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    private static DateTime Day(int n, int hour = 0) => Origin.AddDays(n).AddHours(hour);

    private static Change At(int day, decimal quantity, int hour = 0) => new(Day(day, hour), quantity);

    [Fact]
    public void A_slice_that_never_changed_is_counted_on_the_pay_instant()
    {
        var pieces = IncomeAccrual.ByShareDays(10m, Day(28), Day(0), 100m, [], 2);

        var piece = Assert.Single(pieces);
        Assert.Equal(Day(28), piece.Instant);
        Assert.Equal(10m, piece.Amount);
    }

    [Fact]
    public void A_slice_sold_in_full_is_counted_at_the_sale()
    {
        // 100 held from day 0, all sold on day 2, paid on day 5: three days with nothing held
        // weigh nothing, so the whole payment lands on the sale.
        var pieces = IncomeAccrual.ByShareDays(10m, Day(5), Day(0), 100m, [At(2, 0m)], 2);

        var piece = Assert.Single(pieces);
        Assert.Equal(Day(2), piece.Instant);
        Assert.Equal(10m, piece.Amount);
    }

    [Fact]
    public void A_sold_down_slice_with_a_balance_bought_back_is_counted_mostly_at_the_sale()
    {
        // Nothing before day 1; a large position bought on day 1; down to a few shares on day 2
        // (the sale and the small buy back are one date's events); paid on day 5. Its share-days
        // are the large day and three of the few.
        var pieces = IncomeAccrual.ByShareDays(10m, Day(5), Day(0), 0m, [At(1, 100_000m), At(2, 5m)], 2);

        // The few shares' piece is under a cent, so the cent it rounds to goes to the larger
        // remainder, the sale's piece.
        var piece = Assert.Single(pieces);
        Assert.Equal(Day(2), piece.Instant);
        Assert.Equal(10m, piece.Amount);
        Assert.Equal(10m, pieces.Sum(p => p.Amount));
    }

    [Fact]
    public void A_growing_slice_is_counted_on_each_date_that_ends_a_segment()
    {
        // 100 for ten days, then 110 for eighteen: the two segments weigh in that proportion.
        var pieces = IncomeAccrual.ByShareDays(5m, Day(28), Day(0), 100m, [At(10, 110m)], 2);

        Assert.Equal([Day(10), Day(28)], pieces.Select(p => p.Instant));
        Assert.Equal(1.68m, pieces[0].Amount);
        Assert.Equal(5m, pieces.Sum(p => p.Amount));
    }

    [Fact]
    public void A_buy_and_a_sale_on_one_date_leave_no_days()
    {
        // A large position bought on day 3 in the morning and sold again in the evening:
        // nothing extra is held overnight, so only the 5 shares weigh, 3 days before the date
        // and 5 after it.
        var pieces = IncomeAccrual.ByShareDays(
            10m, Day(8), Day(0), 5m, [At(3, 1_005m, hour: 9), At(3, 5m, hour: 17)], 2);

        Assert.Equal([Day(3, 9), Day(8)], pieces.Select(p => p.Instant));
        Assert.Equal(3.75m, pieces[0].Amount);
        Assert.Equal(6.25m, pieces[1].Amount);
    }

    [Fact]
    public void The_order_events_are_given_in_and_their_times_of_day_do_not_matter()
    {
        var inOrder = IncomeAccrual.ByShareDays(
            10m, Day(8), Day(0), 5m, [At(3, 1_005m, hour: 9), At(3, 5m, hour: 17), At(4, 50m, hour: 3)], 2);
        var shuffled = IncomeAccrual.ByShareDays(
            10m, Day(8), Day(0), 5m, [At(4, 50m, hour: 3), At(3, 5m, hour: 17), At(3, 1_005m, hour: 9)], 2);
        // The same events, stamped late in the day instead of early: the same days, the same split.
        var shifted = IncomeAccrual.ByShareDays(
            10m, Day(8, 23), Day(0, 23), 5m, [At(3, 1_005m, hour: 20), At(3, 5m, hour: 23), At(4, 50m, hour: 22)], 2);

        Assert.Equal(inOrder, shuffled);
        Assert.Equal(inOrder.Select(p => p.Amount), shifted.Select(p => p.Amount));
    }

    [Fact]
    public void A_date_counts_what_was_held_at_its_end_and_the_piece_lands_on_its_first_instant()
    {
        // Two events on day 2, early and late. The 40 shares held from the end of day 2 weigh
        // from day 2; the piece that ends the segment before it lands on day 2's first instant.
        var pieces = IncomeAccrual.ByShareDays(9m, Day(5), Day(0), 10m, [At(2, 20m, hour: 6), At(2, 40m, hour: 18)], 2);

        Assert.Equal([Day(2, 6), Day(5)], pieces.Select(p => p.Instant));
        // 10 x 2 and 40 x 3: 20 and 120 of 140.
        Assert.Equal(1.29m, pieces[0].Amount);
        Assert.Equal(7.71m, pieces[1].Amount);
    }

    [Fact]
    public void An_interval_that_starts_on_a_later_date_ignores_the_days_before_it()
    {
        // The previous payment was on day 4: 5 shares for four of the days, 100 held since day 2
        // does not count before it.
        var pieces = IncomeAccrual.ByShareDays(10m, Day(8), Day(4), 0m, [At(2, 100m), At(6, 10m)], 2);

        Assert.Equal([Day(6), Day(8)], pieces.Select(p => p.Instant));
        // 100 x 2 and 10 x 2.
        Assert.Equal(9.09m, pieces[0].Amount);
        Assert.Equal(0.91m, pieces[1].Amount);
    }

    [Fact]
    public void The_pieces_sum_to_the_payment_exactly()
    {
        // Thirds that cents cannot hold: the spare cent goes to the first of equal remainders.
        var pieces = IncomeAccrual.ByShareDays(10m, Day(3), Day(0), 1m, [At(1, 1m), At(2, 1m)], 2);

        Assert.Equal([3.34m, 3.33m, 3.33m], pieces.Select(p => p.Amount));
    }

    [Fact]
    public void A_payment_on_or_before_the_interval_start_has_no_pieces()
    {
        Assert.Empty(IncomeAccrual.ByShareDays(10m, Day(4, 9), Day(4, 2), 100m, [At(4, 0m, hour: 5)], 2));
    }

    [Fact]
    public void A_slice_that_never_held_anything_has_no_pieces()
    {
        Assert.Empty(IncomeAccrual.ByShareDays(10m, Day(8), Day(0), 0m, [At(3, 0m)], 2));
    }

    [Fact]
    public void A_zero_payment_has_no_pieces()
    {
        Assert.Empty(IncomeAccrual.ByShareDays(0m, Day(8), Day(0), 100m, [At(3, 5m)], 2));
    }

    [Fact]
    public void A_sale_earlier_on_the_pay_date_ends_the_last_segment_so_the_capital_is_measured_before_it_left()
    {
        // 100 held for five days, all sold at 09:00 on the pay date, paid at 15:00.
        var pieces = IncomeAccrual.ByShareDays(10m, Day(5, 15), Day(0), 100m, [At(5, 0m, hour: 9)], 2);

        var piece = Assert.Single(pieces);
        Assert.Equal(Day(5, 9), piece.Instant);
        Assert.Equal(10m, piece.Amount);
    }

    [Fact]
    public void A_sale_later_on_the_pay_date_is_after_the_payment_and_does_not_move_it()
    {
        var pieces = IncomeAccrual.ByShareDays(10m, Day(5, 9), Day(0), 100m, [At(5, 0m, hour: 15)], 2);

        var piece = Assert.Single(pieces);
        Assert.Equal(Day(5, 9), piece.Instant);
        Assert.Equal(10m, piece.Amount);
    }

    /// <summary>Whole minor units at any places, by the largest remainder: the pieces add to the
    /// payment exactly, none is negative, every one is a multiple of the unit, and the order the
    /// changes arrive in does not matter.</summary>
    [Theory]
    [InlineData(0, "10")]
    [InlineData(2, "10")]
    [InlineData(3, "1")]
    [InlineData(2, "0.07")]
    [InlineData(0, "7")]
    [InlineData(3, "123456.789")]
    public void Pieces_are_whole_minor_units_that_sum_to_the_payment(int places, string payment)
    {
        var amount = decimal.Parse(payment, System.Globalization.CultureInfo.InvariantCulture);
        var unit = new decimal(1, 0, 0, false, (byte)places);
        Change[] changes = [At(1, 3m), At(2, 7m), At(4, 1m), At(5, 13m)];

        var pieces = IncomeAccrual.ByShareDays(amount, Day(9), Day(0), 1m, changes, places);

        Assert.Equal(amount, pieces.Sum(p => p.Amount));
        Assert.All(pieces, p =>
        {
            Assert.True(p.Amount > 0m);
            Assert.Equal(0m, p.Amount % unit);
        });
        Assert.Equal(pieces, IncomeAccrual.ByShareDays(amount, Day(9), Day(0), 1m, changes.Reverse().ToArray(), places));
    }

    [Fact]
    public void The_spare_unit_goes_to_the_first_of_equal_remainders_at_whole_units()
    {
        var pieces = IncomeAccrual.ByShareDays(10m, Day(3), Day(0), 1m, [At(1, 1m), At(2, 1m)], 0);

        Assert.Equal([4m, 3m, 3m], pieces.Select(p => p.Amount));
    }

    /// <summary>A record-date fund is one of the classes known to pay on one; everything else,
    /// a security with no class at all included, accrues. A money market, bond or CD vehicle
    /// accrues whatever its class says.</summary>
    [Theory]
    [InlineData("equity", null, true)]
    [InlineData("multi_asset", null, true)]
    [InlineData("real_assets", null, true)]
    [InlineData("alternative", null, true)]
    [InlineData(null, "stock", true)]
    [InlineData("cash", null, false)]
    [InlineData("fixed_income", null, false)]
    [InlineData(null, null, false)]
    [InlineData(null, "money_market", false)]
    [InlineData("equity", "money_market", false)]
    [InlineData("equity", "bond", false)]
    [InlineData("equity", "cd", false)]
    [InlineData("equity", "etf", true)]
    [InlineData(null, "mutual_fund", false)]
    public void Only_the_known_record_date_funds_are_left_on_their_pay_date(
        string? assetClass, string? vehicleType, bool recordDate) =>
        Assert.Equal(recordDate, IncomeAccrual.PaidOnRecordDate(assetClass, vehicleType));

    /// <summary>The share counts the ledger allows, to ten years of days: the products must
    /// not overflow, and the split must still be exact.</summary>
    [Theory]
    [InlineData("9999999999999.999999999999", "0.000000000001")]
    [InlineData("0.000000000001", "9999999999999.999999999999")]
    [InlineData("9999999999999.999999999999", "9999999999999.999999999999")]
    public void The_largest_and_smallest_share_counts_split_exactly(string first, string second)
    {
        var q1 = decimal.Parse(first, System.Globalization.CultureInfo.InvariantCulture);
        var q2 = decimal.Parse(second, System.Globalization.CultureInfo.InvariantCulture);

        var pieces = IncomeAccrual.ByShareDays(1_000_000.55m, Day(3650), Day(0), q1, [At(1825, q2)], 2);

        Assert.Equal(1_000_000.55m, pieces.Sum(p => p.Amount));
        Assert.All(pieces, p => Assert.InRange(p.Amount, 0m, 1_000_000.55m));
    }
}
