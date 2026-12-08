using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Loans;

namespace Coffer.Api.Tests.Loans;

/// <summary>
/// The Loan schedule's pure part (FU-112, ADR-0118): the dates of the payments still to come,
/// from the terms or from the managed reminder's rule, and the rows that amortize what is
/// owed over them, each split by <see cref="LoanAmortization.PeriodSplit"/> as the reminder
/// splits a payment.
/// </summary>
/// <remarks>
/// The mortgage is a synthetic one: monthly, with a given principal and interest, escrow
/// and balance owed. Its rows 1–6 and its last three rows (271–273, from what is owed going
/// into row 271) are reproduced exactly. The whole run's payment count, payoff date and
/// interest total are asserted from an independent decimal amortization of the same inputs
/// (rows 1–6 amortize to 277 payments).
/// </remarks>
public sealed class LoanScheduleTests
{
    private const decimal Rate = 5.25m;
    private const decimal Payment = 1325.33m;
    private const decimal Escrow = 412.00m;
    private const decimal Owed = 212430.55m;
    private static readonly DateOnly Today = new(2026, 11, 28);

    private static IEnumerable<DateOnly> Monthly(DateOnly from)
    {
        for (var k = 0; ; k++) yield return from.AddMonths(k);
    }

    private static LoanScheduleRun Mortgage(decimal escrow = Escrow) =>
        LoanSchedule.Rows(Owed, Payment, Rate, 12, escrow, "USD", Monthly(new DateOnly(2026, 12, 1)));

    private static LoanScheduleRow Row(int n, string date, decimal pi, decimal interest, decimal principal, decimal after) =>
        new(n, DateOnly.Parse(date, System.Globalization.CultureInfo.InvariantCulture), pi, interest, principal, Escrow, after);

    [Fact]
    public void The_mortgage_reproduces_its_given_first_six_rows()
    {
        var run = Mortgage();

        Assert.Equal(LoanScheduleOutcome.PaidOff, run.Outcome);
        Assert.Equal(
            [
                Row(1, "2026-12-01", 1325.33m, 929.38m, 395.95m, 212034.60m),
                Row(2, "2027-01-01", 1325.33m, 927.65m, 397.68m, 211636.92m),
                Row(3, "2027-02-01", 1325.33m, 925.91m, 399.42m, 211237.50m),
                Row(4, "2027-03-01", 1325.33m, 924.16m, 401.17m, 210836.33m),
                Row(5, "2027-04-01", 1325.33m, 922.41m, 402.92m, 210433.41m),
                Row(6, "2027-05-01", 1325.33m, 920.65m, 404.68m, 210028.73m),
            ],
            run.Rows.Take(6));
    }

    [Fact]
    public void The_last_rows_reproduce_the_given_ones_and_the_last_pays_exactly_what_is_left()
    {
        // What is owed going into the given row 271: its balance after plus its principal.
        var run = LoanSchedule.Rows(
            2428.11m + 1308.98m, Payment, Rate, 12, Escrow, "USD", Monthly(new DateOnly(2049, 6, 1)));

        Assert.Equal(LoanScheduleOutcome.PaidOff, run.Outcome);
        Assert.Equal(
            [
                Row(1, "2049-06-01", 1325.33m, 16.35m, 1308.98m, 2428.11m),
                Row(2, "2049-07-01", 1325.33m, 10.62m, 1314.71m, 1113.40m),
                Row(3, "2049-08-01", 1118.27m, 4.87m, 1113.40m, 0m),
            ],
            run.Rows);
    }

    [Fact]
    public void The_whole_run_pays_off_exactly_what_was_owed()
    {
        var rows = Mortgage().Rows;

        // FU-112 gate 2: the principal adds up to what was owed, to the cent.
        Assert.Equal(Owed, rows.Sum(r => r.Principal));
        // Gate 3: the last row pays exactly what is left, which is no more than a payment.
        var last = rows[^1];
        Assert.Equal(0m, last.BalanceAfter);
        Assert.Equal(rows[^2].BalanceAfter, last.Principal);
        Assert.Equal(last.Principal + last.Interest, last.PrincipalAndInterest);
        Assert.True(last.PrincipalAndInterest <= Payment);
        // Every other row is the payment, split into interest and the rest, and each balance
        // follows from the one before.
        var owed = Owed;
        foreach (var row in rows)
        {
            Assert.Equal(row.Interest + row.Principal, row.PrincipalAndInterest);
            if (row != last) Assert.Equal(Payment, row.PrincipalAndInterest);
            Assert.Equal(owed - row.Principal, row.BalanceAfter);
            owed = row.BalanceAfter;
        }
        Assert.Equal(Enumerable.Range(1, rows.Count), rows.Select(r => r.Number));
        // The whole run, by an independent decimal amortization of the same inputs.
        Assert.Equal(277, rows.Count);
        Assert.Equal(new DateOnly(2049, 12, 1), last.Date);
        Assert.Equal(154354.42m, rows.Sum(r => r.Interest));
        Assert.Equal(993.89m, last.PrincipalAndInterest);
    }

    [Fact]
    public void Each_row_is_the_reminders_split_of_what_is_owed_going_into_it()
    {
        var owed = Owed;
        foreach (var row in Mortgage().Rows.SkipLast(1))
        {
            Assert.Equal(LoanAmortization.PeriodSplit(owed, Payment, Rate, 12, "USD"), (row.Interest, row.Principal));
            owed = row.BalanceAfter;
        }
    }

    [Fact]
    public void Escrow_is_its_own_column_and_never_reduces_what_is_owed()
    {
        var with = Mortgage(Escrow).Rows;
        var without = Mortgage(0m).Rows;

        Assert.All(with, r => Assert.Equal(Escrow, r.Escrow));
        Assert.Equal(without.Select(r => r with { Escrow = Escrow }), with);
    }

    [Theory]
    [InlineData(929.38)]   // exactly the first payment's interest: no principal at all
    [InlineData(900.00)]   // below it: what is owed would grow
    public void A_payment_that_does_not_cover_the_interest_is_never_paid_off(double payment)
    {
        var run = LoanSchedule.Rows(Owed, (decimal)payment, Rate, 12, Escrow, "USD", Monthly(new DateOnly(2026, 12, 1)));

        Assert.Equal(LoanScheduleOutcome.NeverPaidOff, run.Outcome);
        Assert.Empty(run.Rows);
    }

    [Fact]
    public void A_loan_not_paid_off_within_the_cap_is_never_paid_off()
    {
        // A payment one cent above the first month's interest pays a cent of principal, which
        // grows 0.1% a month: thousands of payments, far past the cap.
        var run = LoanSchedule.Rows(1000000m, 1000.01m, 1.2m, 12, 0m, "USD", Monthly(new DateOnly(2026, 12, 1)));

        Assert.Equal(LoanScheduleOutcome.NeverPaidOff, run.Outcome);
        Assert.Empty(run.Rows);
    }

    [Fact]
    public void A_loan_paid_off_in_exactly_the_cap_is_listed()
    {
        // No interest: as many equal payments as the cap pay off what is owed.
        var run = LoanSchedule.Rows(3000m, 1m, 0m, 52, 0m, "USD", LoanSchedule.DatesFromTerms(new DateOnly(2026, 12, 1), 52, Today));

        Assert.Equal(LoanScheduleOutcome.PaidOff, run.Outcome);
        Assert.Equal(LoanSchedule.MaxRows, run.Rows.Count);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-12.5)]
    public void Nothing_owed_lists_no_rows(double owed)
    {
        var run = LoanSchedule.Rows((decimal)owed, Payment, Rate, 12, Escrow, "USD", Monthly(new DateOnly(2026, 12, 1)));

        Assert.Equal(LoanScheduleOutcome.NothingOwed, run.Outcome);
        Assert.Empty(run.Rows);
    }

    [Fact]
    public void A_zero_rate_loan_pays_principal_only()
    {
        var rows = LoanSchedule.Rows(1150m, 100m, 0m, 12, 0m, "USD", Monthly(new DateOnly(2026, 12, 1))).Rows;

        Assert.Equal(12, rows.Count);
        Assert.All(rows, r => Assert.Equal(0m, r.Interest));
        Assert.Equal(50m, rows[^1].PrincipalAndInterest);
    }

    [Fact]
    public void A_whole_unit_currency_splits_in_whole_units()
    {
        var rows = LoanSchedule.Rows(1000000m, 30000m, 3m, 12, 0m, "JPY", Monthly(new DateOnly(2026, 12, 1))).Rows;

        Assert.All(rows, r => Assert.Equal(decimal.Truncate(r.Interest), r.Interest));
        Assert.Equal(2500m, rows[0].Interest);
        Assert.Equal(1000000m, rows.Sum(r => r.Principal));
    }

    [Fact]
    public void Dates_that_run_out_before_the_loan_is_paid_off_list_no_rows()
    {
        var run = LoanSchedule.Rows(Owed, Payment, Rate, 12, Escrow, "USD", Monthly(new DateOnly(2026, 12, 1)).Take(10));

        Assert.Equal(LoanScheduleOutcome.DatesRanOut, run.Outcome);
        Assert.Empty(run.Rows);
    }

    // ---- dates from the terms (no managed reminder) ----

    [Theory]
    [InlineData(1, true)]
    [InlineData(2, true)]
    [InlineData(3, true)]
    [InlineData(4, true)]
    [InlineData(6, true)]
    [InlineData(12, true)]
    [InlineData(26, true)]
    [InlineData(52, true)]
    [InlineData(0, false)]
    [InlineData(5, false)]
    [InlineData(24, false)]
    [InlineData(365, false)]
    public void The_terms_step_by_eight_payments_a_year(int paymentsPerYear, bool steps) =>
        Assert.Equal(steps, LoanSchedule.StepsByTerms(paymentsPerYear));

    [Fact]
    public void The_first_row_is_the_first_payment_after_today()
    {
        var dates = LoanSchedule.DatesFromTerms(new DateOnly(2022, 9, 1), 12, Today).Take(2);

        Assert.Equal([new DateOnly(2026, 12, 1), new DateOnly(2027, 1, 1)], dates);
    }

    [Fact]
    public void A_payment_dated_today_is_not_still_to_come()
    {
        // It may already be posted, and the reminder's owed counts a row on its own instant.
        var dates = LoanSchedule.DatesFromTerms(new DateOnly(2022, 1, 28), 12, Today).First();

        Assert.Equal(new DateOnly(2026, 12, 28), dates);
    }

    [Fact]
    public void A_first_payment_after_today_is_the_first_row()
    {
        Assert.Equal(new DateOnly(2027, 3, 15), LoanSchedule.DatesFromTerms(new DateOnly(2027, 3, 15), 12, Today).First());
    }

    [Fact]
    public void Month_steps_count_from_the_first_date_so_a_month_end_does_not_drift()
    {
        var dates = LoanSchedule.DatesFromTerms(new DateOnly(2022, 1, 31), 12, Today).Take(5);

        Assert.Equal(
            [
                new DateOnly(2026, 11, 30), new DateOnly(2026, 12, 31), new DateOnly(2027, 1, 31),
                new DateOnly(2027, 2, 28), new DateOnly(2027, 3, 31),
            ],
            dates);
    }

    [Theory]
    [InlineData(1, "2027-06-30", "2028-06-30")]
    [InlineData(2, "2026-12-30", "2027-06-30")]   // a month end steps to the 30th of a longer month
    [InlineData(3, "2027-02-28", "2027-06-30")]
    [InlineData(4, "2026-12-30", "2027-03-30")]
    [InlineData(6, "2026-12-30", "2027-02-28")]
    [InlineData(26, "2026-12-02", "2026-12-16")]
    [InlineData(52, "2026-12-02", "2026-12-09")]
    public void Each_supported_cadence_steps_from_the_first_date(int paymentsPerYear, string first, string second)
    {
        // First payments: 2024-06-30 (months) or 2024-12-04, a Wednesday (weeks).
        var start = paymentsPerYear >= 26 ? new DateOnly(2024, 12, 4) : new DateOnly(2024, 6, 30);

        var dates = LoanSchedule.DatesFromTerms(start, paymentsPerYear, Today).Take(2)
            .Select(d => d.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture));

        Assert.Equal([first, second], dates);
    }

    // ---- dates from the managed reminder ----

    [Fact]
    public void A_reminder_dates_row_one_at_its_next_due_date_then_by_its_rule()
    {
        var dates = LoanSchedule.DatesFromReminder(
            "FREQ=MONTHLY;BYMONTHDAY=15", new DateOnly(2025, 1, 15), new DateOnly(2026, 12, 15), 12).Take(300).ToList();

        Assert.Equal(new DateOnly(2026, 12, 15), dates[0]);
        // 300 dates cross many expansion chunks with no gap and no repeat.
        Assert.Equal(Enumerable.Range(0, 300).Select(k => new DateOnly(2026, 12, 15).AddMonths(k)), dates);
    }

    [Fact]
    public void An_overdue_next_due_date_is_still_row_one()
    {
        var dates = LoanSchedule.DatesFromReminder(
            "FREQ=MONTHLY;BYMONTHDAY=1", new DateOnly(2025, 1, 1), new DateOnly(2026, 10, 1), 12).Take(3);

        Assert.Equal([new DateOnly(2026, 10, 1), new DateOnly(2026, 11, 1), new DateOnly(2026, 12, 1)], dates);
    }

    [Fact]
    public void A_next_due_date_off_the_rule_is_followed_by_the_rules_next_date()
    {
        var dates = LoanSchedule.DatesFromReminder(
            "FREQ=MONTHLY;BYMONTHDAY=15", new DateOnly(2025, 1, 15), new DateOnly(2026, 12, 20), 12).Take(3);

        Assert.Equal([new DateOnly(2026, 12, 20), new DateOnly(2027, 1, 15), new DateOnly(2027, 2, 15)], dates);
    }

    [Fact]
    public void A_biweekly_reminder_steps_fourteen_days()
    {
        var dates = LoanSchedule.DatesFromReminder(
            "FREQ=WEEKLY;INTERVAL=2", new DateOnly(2026, 1, 14), new DateOnly(2026, 12, 2), 26).Take(3);

        Assert.Equal([new DateOnly(2026, 12, 2), new DateOnly(2026, 12, 16), new DateOnly(2026, 12, 30)], dates);
    }

    [Fact]
    public void A_rule_that_runs_out_continues_by_the_terms_step_from_its_last_date()
    {
        // The loan goes on after its reminder's rule stops.
        var dates = LoanSchedule.DatesFromReminder(
            "FREQ=MONTHLY;BYMONTHDAY=15;COUNT=24", new DateOnly(2025, 1, 15), new DateOnly(2026, 11, 15), 12).Take(4);

        Assert.Equal(
            [
                new DateOnly(2026, 11, 15), new DateOnly(2026, 12, 15), new DateOnly(2027, 1, 15),
                new DateOnly(2027, 2, 15),
            ],
            dates);
    }

    [Fact]
    public void A_rule_that_runs_out_with_no_terms_step_ends_the_dates()
    {
        var dates = LoanSchedule.DatesFromReminder(
            "FREQ=MONTHLY;BYMONTHDAY=15;COUNT=24", new DateOnly(2025, 1, 15), new DateOnly(2026, 11, 15), 24).ToList();

        Assert.Equal([new DateOnly(2026, 11, 15), new DateOnly(2026, 12, 15)], dates);
    }

    // ---- the payment ----

    [Fact]
    public void The_payment_is_computed_from_the_original_terms_rounded_up()
    {
        var terms = new LoanTermsRow
        {
            OriginalPrincipal = 240007m, AnnualInterestRate = Rate, PaymentCount = 360, PaymentsPerYear = 12,
            PaymentIsComputed = true, FixedPayment = 999m,
        };

        Assert.Equal(1325.33m, LoanAmortization.PaymentFor(terms, "USD"));
    }

    [Theory]
    [InlineData(1500.00, 1500.00)]
    [InlineData(null, 0)]
    public void A_fixed_payment_is_the_stored_one(double? stored, double expected)
    {
        var terms = new LoanTermsRow
        {
            OriginalPrincipal = 240007m, AnnualInterestRate = Rate, PaymentCount = 360, PaymentsPerYear = 12,
            PaymentIsComputed = false, FixedPayment = (decimal?)stored,
        };

        Assert.Equal((decimal)expected, LoanAmortization.PaymentFor(terms, "USD"));
    }
}
