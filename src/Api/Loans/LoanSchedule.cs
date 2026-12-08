using Coffer.Api.Contracts;
using Coffer.Domain.Reminders;

namespace Coffer.Api.Loans;

/// <summary>How a run of the schedule's rows ended.</summary>
public enum LoanScheduleOutcome
{
    /// <summary>The rows pay the loan off.</summary>
    PaidOff,

    /// <summary>Nothing was owed going into the first payment: no rows.</summary>
    NothingOwed,

    /// <summary>The first payment's principal is nothing or less (the payment does not
    /// cover the interest), or the loan is not paid off within
    /// <see cref="LoanSchedule.MaxRows"/> payments: no rows.</summary>
    NeverPaidOff,

    /// <summary>The dates ran out before the loan was paid off: no rows.</summary>
    DatesRanOut,
}

/// <summary>The schedule's rows and how their run ended; rows only when it is
/// <see cref="LoanScheduleOutcome.PaidOff"/>.</summary>
public sealed record LoanScheduleRun(LoanScheduleOutcome Outcome, IReadOnlyList<LoanScheduleRow> Rows);

/// <summary>
/// The Loan schedule's pure part (FU-112, ADR-0118): the dates of a loan's payments still to
/// come, and the rows that amortize what is owed over them. No database, no clock.
/// </summary>
/// <remarks>
/// Each row is the split the managed reminder computes for a payment
/// (<see cref="LoanAmortization.PeriodSplit"/> of what is owed going into it), so row 1 is the
/// reminder's own split for the same date; every later row assumes each payment before it was
/// made on time, with no extra principal. The last row pays exactly what is left: a computed
/// payment rounds up (ADR-0114 D15), so it is smaller.
/// </remarks>
public static class LoanSchedule
{
    /// <summary>The most rows a schedule lists; a loan that needs more is
    /// <see cref="LoanScheduleOutcome.NeverPaidOff"/>.</summary>
    public const int MaxRows = 3000;

    /// <summary>How many years of a reminder's rule are expanded at a time.</summary>
    private const int ReminderChunkYears = 10;

    private static readonly RecurrenceExpander Expander = new();

    /// <summary>
    /// Whether the terms alone can date the payments: 1, 2, 3, 4, 6 or 12 a year step by whole
    /// months, 26 by two weeks, 52 by one. Any other count has no calendar step.
    /// </summary>
    public static bool StepsByTerms(int paymentsPerYear) =>
        paymentsPerYear is 1 or 2 or 3 or 4 or 6 or 12 or 26 or 52;

    /// <summary>
    /// The payments the terms date, from <paramref name="firstPaymentDate"/> on, starting with
    /// the first after <paramref name="today"/> (a payment dated today may already be posted,
    /// and the reminder's owed counts a row on the payment's own instant, ADR-0078). Endless.
    /// </summary>
    /// <remarks>Each date is stepped from the first date, never from the date before it, so a
    /// month end does not drift: the 31st of January steps to the 28th of February and back to
    /// the 31st of March.</remarks>
    /// <exception cref="ArgumentOutOfRangeException">The terms have no calendar step
    /// (<see cref="StepsByTerms"/>).</exception>
    public static IEnumerable<DateOnly> DatesFromTerms(DateOnly firstPaymentDate, int paymentsPerYear, DateOnly today)
    {
        if (!StepsByTerms(paymentsPerYear))
            throw new ArgumentOutOfRangeException(nameof(paymentsPerYear), paymentsPerYear, "No calendar step.");
        return StepsFrom(firstPaymentDate, paymentsPerYear).SkipWhile(d => d <= today);
    }

    /// <summary>
    /// The payments a managed reminder dates: its next due date, then each later date of its
    /// rule. A rule that runs out (an UNTIL or a COUNT) is followed by the terms' step from its
    /// last date, since the loan goes on; when the terms have no step the dates end there.
    /// </summary>
    /// <remarks>The rule is expanded <see cref="ReminderChunkYears"/> years at a time; a chunk
    /// with no date ends the rule. The reminder's end date is not read: the loan does not end
    /// when its reminder does.</remarks>
    public static IEnumerable<DateOnly> DatesFromReminder(
        string rrule, DateOnly seriesStart, DateOnly nextDue, int paymentsPerYear)
    {
        yield return nextDue;
        var last = nextDue;
        while (true)
        {
            var windowStart = last.AddDays(1);
            if (windowStart.Year > DateOnly.MaxValue.Year - ReminderChunkYears) yield break;
            var chunk = Expander.Expand(rrule, seriesStart, windowStart, windowStart.AddYears(ReminderChunkYears));
            if (chunk.Count == 0) break;
            foreach (var date in chunk)
            {
                yield return date;
                last = date;
            }
        }

        if (!StepsByTerms(paymentsPerYear)) yield break;
        foreach (var date in StepsFrom(last, paymentsPerYear).Skip(1)) yield return date;
    }

    /// <summary>
    /// The rows that pay off <paramref name="owed"/> (what is owed going into the first
    /// payment) with <paramref name="payment"/> a period, one per date.
    /// </summary>
    /// <remarks>
    /// Row k: <c>(interest, principal) = PeriodSplit(owed, payment, …)</c>. When the principal
    /// reaches what is owed, that row is the last: it pays what is owed plus its interest. A
    /// first row whose principal is nothing or less never pays the loan off (what is owed would
    /// never fall), nor does a loan that needs more than <see cref="MaxRows"/> rows. Escrow is
    /// on every row and never reduces what is owed.
    /// </remarks>
    public static LoanScheduleRun Rows(
        decimal owed, decimal payment, decimal annualRatePercent, int paymentsPerYear, decimal escrow,
        string currencyCode, IEnumerable<DateOnly> dates)
    {
        ArgumentNullException.ThrowIfNull(dates);
        if (owed <= 0m) return new(LoanScheduleOutcome.NothingOwed, []);

        var rows = new List<LoanScheduleRow>();
        foreach (var date in dates)
        {
            if (rows.Count == MaxRows) return new(LoanScheduleOutcome.NeverPaidOff, []);

            var number = rows.Count + 1;
            var (interest, principal) = LoanAmortization.PeriodSplit(
                owed, payment, annualRatePercent, paymentsPerYear, currencyCode);
            if (number == 1 && principal <= 0m) return new(LoanScheduleOutcome.NeverPaidOff, []);

            if (principal >= owed)
            {
                rows.Add(new LoanScheduleRow(number, date, owed + interest, interest, owed, escrow, 0m));
                return new(LoanScheduleOutcome.PaidOff, rows);
            }

            owed -= principal;
            rows.Add(new LoanScheduleRow(number, date, payment, interest, principal, escrow, owed));
        }

        return new(LoanScheduleOutcome.DatesRanOut, []);
    }

    /// <summary>Every date the terms step to from <paramref name="first"/>, itself first.</summary>
    private static IEnumerable<DateOnly> StepsFrom(DateOnly first, int paymentsPerYear)
    {
        for (var k = 0; ; k++)
        {
            DateOnly next;
            switch (paymentsPerYear)
            {
                case 52:
                    if (first.DayNumber + 7L * k > DateOnly.MaxValue.DayNumber) yield break;
                    next = first.AddDays(7 * k);
                    break;
                case 26:
                    if (first.DayNumber + 14L * k > DateOnly.MaxValue.DayNumber) yield break;
                    next = first.AddDays(14 * k);
                    break;
                default:
                    var months = (long)k * (12 / paymentsPerYear);
                    if (first.Year + months / 12 >= DateOnly.MaxValue.Year) yield break;
                    next = first.AddMonths((int)months);
                    break;
            }
            yield return next;
        }
    }
}
