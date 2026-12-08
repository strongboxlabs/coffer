using Coffer.Api.Contracts;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// <see cref="ReportSpec.ResolveWindow"/> — ADR-0104 D5. A saved report's date
/// range is a MODE, not a pair of dates, because "Groceries, 12 months" means
/// the last twelve from today and a frozen Oct–Sep window returns a
/// progressively staler answer every month while looking like it worked.
/// </summary>
/// <remarks>
/// Resolution takes the instant as an argument rather than reading the clock,
/// which is what lets these be pure. There is no clock abstraction in the API
/// and this did not need one.
/// </remarks>
public sealed class ReportSpecWindowTests
{
    private static readonly DateTime Now = new(2026, 10, 3, 14, 30, 0, DateTimeKind.Utc);

    private static ReportSpec Spec(Action<SpecBuilder> configure)
    {
        var b = new SpecBuilder();
        configure(b);
        return b.Build();
    }

    private sealed class SpecBuilder
    {
        public ReportDateMode Mode { get; set; } = ReportDateMode.Static;
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public int? Count { get; set; }
        public ReportWindowUnit Unit { get; set; } = ReportWindowUnit.Month;
        public bool Align { get; set; }
        public bool Complete { get; set; }

        public ReportSpec Build() => new()
        {
            LedgerId = Guid.NewGuid(),
            DateMode = Mode,
            FromUtc = From,
            ToUtc = To,
            WindowCount = Count,
            WindowUnit = Unit,
            WindowAlignToPeriod = Align,
            WindowComplete = Complete,
        };
    }

    private static DateTime Utc(int year, int month, int day) => new(year, month, day, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>The window as the summary resolves it on the caller's
    /// <paramref name="today"/>: snapped from the day's last instant, ending at the next
    /// day's start (<c>ScheduledBoundary</c>).</summary>
    private static (DateTime? From, DateTime? To) OnDay(ReportSpec spec, DateOnly today)
    {
        var end = today.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        return spec.ResolveWindow(end.AddTicks(-TimeSpan.TicksPerMicrosecond), end);
    }

    [Theory]
    // Last month, run on November's first day and on its last: October, whole.
    [InlineData(ReportWindowUnit.Month, 1, "2026-11-01", "2026-10-01", "2026-11-01")]
    [InlineData(ReportWindowUnit.Month, 1, "2026-11-30", "2026-10-01", "2026-11-01")]
    // Last quarter, run on Q4's first day and on its last: Q3.
    [InlineData(ReportWindowUnit.Quarter, 1, "2026-10-01", "2026-07-01", "2026-10-01")]
    [InlineData(ReportWindowUnit.Quarter, 1, "2026-12-31", "2026-07-01", "2026-10-01")]
    // Last year, run on its successor's first day and on its last: the calendar year.
    [InlineData(ReportWindowUnit.Year, 1, "2026-01-01", "2025-01-01", "2026-01-01")]
    [InlineData(ReportWindowUnit.Year, 1, "2026-12-31", "2025-01-01", "2026-01-01")]
    // More than one: the last three whole months, January's crossing into last year.
    [InlineData(ReportWindowUnit.Month, 3, "2026-02-14", "2025-11-01", "2026-02-01")]
    public void A_complete_window_ends_where_the_current_period_starts(
        ReportWindowUnit unit, int count, string today, string from, string to)
    {
        var spec = Spec(b =>
        {
            b.Mode = ReportDateMode.Sliding;
            b.Count = count;
            b.Unit = unit;
            b.Align = true;
            b.Complete = true;
        });

        var window = OnDay(spec, Day(today));

        Assert.Equal((Midnight(from), Midnight(to)), (window.From!.Value, window.To!.Value));
    }

    private static DateOnly Day(string day) => DateOnly.Parse(day, System.Globalization.CultureInfo.InvariantCulture);

    private static DateTime Midnight(string day) => Day(day).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

    [Fact]
    public void To_date_windows_are_aligned_windows_of_one_period_that_end_today()
    {
        // Month to date and quarter to date are not complete: they run to the end of today.
        var today = new DateOnly(2026, 11, 25);
        var monthToDate = OnDay(Spec(b => { b.Mode = ReportDateMode.Sliding; b.Count = 1; b.Align = true; }), today);
        var quarterToDate = OnDay(Spec(b =>
        {
            b.Mode = ReportDateMode.Sliding;
            b.Count = 1;
            b.Unit = ReportWindowUnit.Quarter;
            b.Align = true;
        }), today);

        Assert.Equal((Utc(2026, 11, 1), Utc(2026, 11, 26)), (monthToDate.From!.Value, monthToDate.To!.Value));
        Assert.Equal((Utc(2026, 10, 1), Utc(2026, 11, 26)), (quarterToDate.From!.Value, quarterToDate.To!.Value));
    }

    [Fact]
    public void Complete_periods_on_a_window_that_is_not_sliding_and_aligned_are_refused()
    {
        // Read as anything else, a stored "last month" would be another range with
        // nothing on the page to say so.
        var rolling = Spec(b => { b.Mode = ReportDateMode.Sliding; b.Count = 1; b.Complete = true; });
        var fixedRange = Spec(b => { b.From = Utc(2026, 1, 1); b.To = Utc(2026, 2, 1); b.Complete = true; });

        Assert.Throws<ReportRequestException>(() => rolling.ResolveWindow(Now));
        Assert.Throws<ReportRequestException>(() => fixedRange.ResolveWindow(Now));
    }

    [Fact]
    public void Static_mode_hands_back_exactly_what_it_was_given()
    {
        var from = new DateTime(2025, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        var to = new DateTime(2025, 12, 31, 0, 0, 0, DateTimeKind.Utc);

        var (resolvedFrom, resolvedTo) = Spec(b =>
        {
            b.From = from;
            b.To = to;
        }).ResolveWindow(Now);

        // Default mode is Static precisely so every caller written before
        // ADR-0104 keeps the behaviour it had.
        Assert.Equal(from, resolvedFrom);
        Assert.Equal(to, resolvedTo);
    }

    [Fact]
    public void A_rolling_window_counts_back_from_the_instant_it_runs()
    {
        var (from, to) = Spec(b =>
        {
            b.Mode = ReportDateMode.Sliding;
            b.Count = 12;
        }).ResolveWindow(Now);

        Assert.Equal(new DateTime(2025, 10, 3, 14, 30, 0, DateTimeKind.Utc), from);
        Assert.Equal(Now, to);
    }

    [Fact]
    public void An_aligned_window_snaps_to_the_period_so_the_series_has_whole_columns()
    {
        var (from, to) = Spec(b =>
        {
            b.Mode = ReportDateMode.Sliding;
            b.Count = 12;
            b.Align = true;
        }).ResolveWindow(Now);

        // Twelve months INCLUDING the current one: back to the start of
        // November 2025, not to 3 October 2025. The rolling reading would make
        // a monthly series show thirteen columns, two of them partial.
        Assert.Equal(new DateTime(2025, 11, 1, 0, 0, 0, DateTimeKind.Utc), from);
        Assert.Equal(Now, to);
    }

    [Theory]
    [InlineData(1, 2026, 10, 1)]   // this quarter only → Oct 1
    [InlineData(2, 2026, 7, 1)]    // this and the previous → Jul 1
    [InlineData(4, 2026, 1, 1)]    // a year of quarters → Jan 1
    public void Quarter_alignment_lands_on_a_quarter_boundary(
        int count, int year, int month, int day)
    {
        var (from, _) = Spec(b =>
        {
            b.Mode = ReportDateMode.Sliding;
            b.Count = count;
            b.Unit = ReportWindowUnit.Quarter;
            b.Align = true;
        }).ResolveWindow(Now);

        Assert.Equal(new DateTime(year, month, day, 0, 0, 0, DateTimeKind.Utc), from);
    }

    [Fact]
    public void A_sliding_window_without_a_count_is_refused_rather_than_guessed()
    {
        // Defaulting to some N would make a malformed saved row return a
        // plausible wrong answer forever. The caller is code, and code can be
        // fixed.
        var spec = Spec(b => b.Mode = ReportDateMode.Sliding);

        Assert.Throws<ReportRequestException>(() => spec.ResolveWindow(Now));
    }
}
