using System.Globalization;

using Coffer.Api.Contracts;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// <see cref="ReportSpec.PreviousWindow"/> (ADR-0104 D5): the window a comparison reads,
/// worked out from the window the report resolved, so a summary and a drill into one of
/// its previous figures read the same one; and <see cref="ReportSpec.ComparedWindow"/>, the
/// window counted beside it.
/// </summary>
/// <remarks>
/// Each window is resolved as the summary resolves it on the caller's day: snapped from the
/// day's last instant and ending at the next day's start. Every bound is exclusive at its
/// end, so a window "to 26 August" holds 25 August and not the 26th.
/// </remarks>
public sealed class ReportSpecPreviousWindowTests
{
    private static DateOnly Day(string day) => DateOnly.Parse(day, CultureInfo.InvariantCulture);

    private static DateTime Midnight(string day) => Day(day).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

    /// <summary>The window a summary counts and the one it is compared with, on
    /// <paramref name="today"/>.</summary>
    private static ((DateTime? From, DateTime? To) Window, (DateTime From, DateTime To)? Previous) OnDay(
        ReportSpec spec, string today)
    {
        var end = Day(today).AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var resolved = spec.ResolveWindow(end.AddTicks(-TimeSpan.TicksPerMicrosecond), end);
        var window = spec.ComparedWindow(resolved.FromUtc, resolved.ToUtc, end);
        return (window, spec.PreviousWindow(window.FromUtc, window.ToUtc, end));
    }

    private static ReportSpec Sliding(
        ReportWindowUnit unit, int count, bool align, bool complete, ReportCompare compare) => new()
        {
            LedgerId = Guid.NewGuid(),
            DateMode = ReportDateMode.Sliding,
            WindowCount = count,
            WindowUnit = unit,
            WindowAlignToPeriod = align,
            WindowComplete = complete,
            Compare = compare,
        };

    private static ReportSpec Fixed(string? from, string? to, ReportCompare? compare) => new()
    {
        LedgerId = Guid.NewGuid(),
        DateMode = ReportDateMode.Static,
        FromUtc = from is null ? null : Midnight(from),
        ToUtc = to is null ? null : Midnight(to),
        Compare = compare,
    };

    [Theory]
    // Quarter to date on 25 November: 1 October to 25 November, against 1 July to 25 August.
    [InlineData(ReportWindowUnit.Quarter, 1, "2026-11-25", "2026-07-01", "2026-08-26")]
    // Month to date: the same days of the month before.
    [InlineData(ReportWindowUnit.Month, 1, "2026-11-25", "2026-10-01", "2026-10-26")]
    // February has no 30th or 31st: their same span is all of February.
    [InlineData(ReportWindowUnit.Month, 1, "2026-03-30", "2026-02-01", "2026-03-01")]
    [InlineData(ReportWindowUnit.Month, 1, "2026-03-31", "2026-02-01", "2026-03-01")]
    // On a period's last day it is still the same span: 30 days of November, 30 of October.
    [InlineData(ReportWindowUnit.Month, 1, "2026-11-30", "2026-10-01", "2026-10-31")]
    // Year to date on 29 February: to 28 February of the year before.
    [InlineData(ReportWindowUnit.Year, 1, "2028-02-29", "2027-01-01", "2027-03-01")]
    // More than one period: the block before, to the same day of its last month.
    [InlineData(ReportWindowUnit.Month, 3, "2026-11-25", "2026-06-01", "2026-08-26")]
    [InlineData(ReportWindowUnit.Month, 12, "2026-11-25", "2024-12-01", "2025-11-26")]
    // Today against yesterday.
    [InlineData(ReportWindowUnit.Day, 1, "2026-11-25", "2026-11-24", "2026-11-25")]
    public void A_to_date_window_is_compared_with_the_same_span_of_the_periods_before(
        ReportWindowUnit unit, int count, string today, string from, string to)
    {
        var (_, previous) = OnDay(Sliding(unit, count, align: true, complete: false, ReportCompare.PreviousPeriod), today);

        Assert.Equal((Midnight(from), Midnight(to)), previous);
    }

    [Theory]
    // Last month, last quarter, last year: the whole period before.
    [InlineData(ReportWindowUnit.Month, 1, "2026-11-25", "2026-09-01", "2026-10-01")]
    [InlineData(ReportWindowUnit.Quarter, 1, "2026-11-25", "2026-04-01", "2026-07-01")]
    [InlineData(ReportWindowUnit.Year, 1, "2026-11-25", "2024-01-01", "2025-01-01")]
    // The last three whole months on 15 December end on 30 November; the three before end
    // on 31 August, not on the 30th a moved end would land on.
    [InlineData(ReportWindowUnit.Month, 3, "2026-12-15", "2026-06-01", "2026-09-01")]
    public void Whole_periods_are_compared_with_the_whole_periods_before(
        ReportWindowUnit unit, int count, string today, string from, string to)
    {
        var (_, previous) = OnDay(Sliding(unit, count, align: true, complete: true, ReportCompare.PreviousPeriod), today);

        Assert.Equal((Midnight(from), Midnight(to)), previous);
    }

    [Theory]
    // The last 30 days, against the 30 before them.
    [InlineData(ReportWindowUnit.Day, 30, "2026-11-25", "2026-09-27", "2026-10-27")]
    // A rolling month from 28 February (31 March less a month) to 31 March: the month
    // before ends where it starts, so the two never overlap.
    [InlineData(ReportWindowUnit.Month, 1, "2026-03-30", "2026-01-28", "2026-02-28")]
    public void A_rolling_window_is_compared_with_the_window_of_as_many_units_immediately_before(
        ReportWindowUnit unit, int count, string today, string from, string to)
    {
        var (window, previous) = OnDay(Sliding(unit, count, align: false, complete: false, ReportCompare.PreviousPeriod), today);

        Assert.Equal((Midnight(from), Midnight(to)), previous);
        Assert.Equal(window.From, previous!.Value.To);
    }

    [Theory]
    // A calendar year, a quarter, two months: as many whole months before, so 2025 is
    // compared with all of 2024, a day longer.
    [InlineData("2025-01-01", "2026-01-01", "2024-01-01", "2025-01-01")]
    [InlineData("2026-04-01", "2026-07-01", "2026-01-01", "2026-04-01")]
    [InlineData("2026-03-01", "2026-05-01", "2026-01-01", "2026-03-01")]
    // Any other fixed range: as many days before.
    [InlineData("2026-01-15", "2026-02-15", "2025-12-15", "2026-01-15")]
    public void A_fixed_range_is_compared_with_the_range_of_its_length_immediately_before(
        string from, string to, string previousFrom, string previousTo)
    {
        var (_, previous) = OnDay(Fixed(from, to, ReportCompare.PreviousPeriod), "2026-11-25");

        Assert.Equal((Midnight(previousFrom), Midnight(previousTo)), previous);
    }

    [Theory]
    // Compared, a range open at its end runs to the end of today, and so does the window
    // counted beside it: 1 to 25 November against the 25 days before; 1 September to
    // 30 November is three whole months.
    [InlineData("2026-11-01", "2026-11-25", "2026-11-26", "2026-10-07", "2026-11-01")]
    [InlineData("2026-09-01", "2026-11-30", "2026-12-01", "2026-06-01", "2026-09-01")]
    // One that has not started is empty, and so is the window before it.
    [InlineData("2026-12-01", "2026-11-25", "2026-12-01", "2026-12-01", "2026-12-01")]
    public void A_range_open_at_its_end_is_compared_to_date(
        string from, string today, string to, string previousFrom, string previousTo)
    {
        var (window, previous) = OnDay(Fixed(from, null, ReportCompare.PreviousPeriod), today);

        Assert.Equal((Midnight(from), Midnight(to)), (window.From!.Value, window.To!.Value));
        Assert.Equal((Midnight(previousFrom), Midnight(previousTo)), previous);
    }

    [Fact]
    public void Without_a_comparison_a_range_open_at_its_end_stays_open()
    {
        // Only a comparison needs two windows of one span; alone, an open end counts
        // everything from the start, scheduled rows included, as it always has.
        var (window, previous) = OnDay(Fixed("2026-11-01", null, compare: null), "2026-11-25");

        Assert.Equal((Midnight("2026-11-01"), (DateTime?)null), (window.From!.Value, window.To));
        Assert.Null(previous);
    }

    [Theory]
    // 29 February is 28 February a year earlier, at either end.
    [InlineData("2028-02-29", "2028-03-01", "2027-02-28", "2027-03-01")]
    [InlineData("2028-02-01", "2028-03-01", "2027-02-01", "2027-03-01")]
    // A window through 28 February 2028 (its end the 29th) holds 28 February 2027 too.
    [InlineData("2028-01-01", "2028-02-29", "2027-01-01", "2027-03-01")]
    [InlineData("2026-01-15", "2026-02-15", "2025-01-15", "2025-02-15")]
    public void The_previous_year_is_the_same_bounds_a_calendar_year_earlier(
        string from, string to, string previousFrom, string previousTo)
    {
        var (_, previous) = OnDay(Fixed(from, to, ReportCompare.PreviousYear), "2026-11-25");

        Assert.Equal((Midnight(previousFrom), Midnight(previousTo)), previous);
    }

    [Fact]
    public void The_previous_year_of_a_sliding_window_is_its_resolved_bounds_a_year_earlier()
    {
        var (_, quarterToDate) = OnDay(
            Sliding(ReportWindowUnit.Quarter, 1, align: true, complete: false, ReportCompare.PreviousYear), "2026-11-25");
        var (_, yearToDate) = OnDay(
            Sliding(ReportWindowUnit.Year, 1, align: true, complete: false, ReportCompare.PreviousYear), "2028-02-28");

        Assert.Equal((Midnight("2025-10-01"), Midnight("2025-11-26")), quarterToDate);
        // Through 28 February 2028, against through 28 February 2027.
        Assert.Equal((Midnight("2027-01-01"), Midnight("2027-03-01")), yearToDate);
    }

    [Theory]
    [InlineData(null, "2026-06-01")]
    [InlineData(null, null)]
    public void A_range_with_no_start_has_no_previous_window_and_is_refused(string? from, string? to)
    {
        // All time, or a range open at its start: there is no "before" to compare with,
        // and comparing with nothing would read as every group being new.
        var spec = Fixed(from, to, ReportCompare.PreviousPeriod);

        var refused = Assert.Throws<ReportRequestException>(() => OnDay(spec, "2026-11-25"));
        Assert.Equal("Compare needs a range with a start.", refused.Message);
        Assert.Throws<ReportRequestException>(() => OnDay(Fixed(from, to, ReportCompare.PreviousYear), "2026-11-25"));
    }

    [Fact]
    public void Without_a_comparison_there_is_no_previous_window_even_for_all_time()
    {
        Assert.Null(OnDay(Fixed(null, null, compare: null), "2026-11-25").Previous);
        Assert.Null(OnDay(Fixed("2026-01-01", "2026-02-01", compare: null), "2026-11-25").Previous);
    }
}
