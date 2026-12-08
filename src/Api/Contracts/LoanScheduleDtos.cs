namespace Coffer.Api.Contracts;

/// <summary>
/// One payment still to come on a loan (FU-112, ADR-0118): its interest and principal,
/// split as the managed reminder splits it, and what is owed after it.
/// </summary>
/// <param name="Number">1-based.</param>
/// <param name="Date">The payment's date.</param>
/// <param name="PrincipalAndInterest">The payment; the last row's is smaller, since it pays
/// exactly what is left (a computed payment rounds up, ADR-0114 D15).</param>
/// <param name="Interest">What is owed going into the payment × the periodic rate, rounded at
/// the loan's places (<see cref="Loans.LoanAmortization.PeriodSplit"/>).</param>
/// <param name="Principal">The rest of the payment.</param>
/// <param name="Escrow">The terms' escrow, on every row. It never reduces what is owed.</param>
/// <param name="BalanceAfter">What is owed after the payment (positive).</param>
public sealed record LoanScheduleRow(
    int Number,
    DateOnly Date,
    decimal PrincipalAndInterest,
    decimal Interest,
    decimal Principal,
    decimal Escrow,
    decimal BalanceAfter);

/// <summary>The schedule's next payment: row 1, with its escrow and the two together.</summary>
public sealed record LoanNextPayment(DateOnly Date, decimal PrincipalAndInterest, decimal Escrow, decimal Total);

/// <summary>One of the ledger's loan accounts, for the report's Loan control.</summary>
/// <param name="HasTerms">It has a <c>loan_terms</c> row.</param>
public sealed record LoanAccountOption(Guid AccountId, string Name, bool HasTerms);

/// <summary>
/// <c>GET /reports/loan-schedule</c> (FU-112, ADR-0118): every payment still to come on one
/// loan, with the figures of its header. A loan the schedule cannot list answers with a
/// <see cref="State"/> other than <c>ok</c> and no rows, never a refusal.
/// </summary>
/// <param name="State"><c>ok</c>, <c>no_loan</c>, <c>no_terms</c>,
/// <c>no_first_payment_date</c>, <c>payments_per_year_unsupported</c>, <c>paid_off</c> or
/// <c>never_paid_off</c> (<see cref="LoanScheduleStates"/>).</param>
/// <param name="CurrencyCode">The loan's own: every figure is in it.</param>
/// <param name="BalanceToday">What is owed at the register's now: the loan's balance, negated,
/// at the last instant today counts.</param>
/// <param name="NextPayment">Row 1; null when there are no rows.</param>
/// <param name="PaymentsLeft">The number of rows.</param>
/// <param name="PaidOffOn">The last row's date; null when there are no rows.</param>
/// <param name="InterestToPay">The rows' interest added up; null when there are no rows.</param>
/// <param name="AnnualInterestRate">The terms' rate, a percent (N% is N).</param>
/// <param name="DateSource"><c>reminder</c> (the dates of the loan's managed payment
/// reminder) or <c>terms</c> (stepped from the terms' first payment date).</param>
/// <param name="Rows">Every payment still to come.</param>
/// <param name="Loans">Every loan account of the ledger, inactive ones too, by name.</param>
public sealed record LoanScheduleResult(
    string State,
    Guid? LoanAccountId,
    string? LoanName,
    string? CurrencyCode,
    decimal? BalanceToday,
    LoanNextPayment? NextPayment,
    int PaymentsLeft,
    DateOnly? PaidOffOn,
    decimal? InterestToPay,
    decimal? AnnualInterestRate,
    int? PaymentsPerYear,
    bool? PaymentIsComputed,
    string? DateSource,
    IReadOnlyList<LoanScheduleRow> Rows,
    IReadOnlyList<LoanAccountOption> Loans);

/// <summary>The values of <see cref="LoanScheduleResult.State"/>.</summary>
public static class LoanScheduleStates
{
    /// <summary>The schedule lists the loan's payments.</summary>
    public const string Ok = "ok";

    /// <summary>The ledger has no loan account.</summary>
    public const string NoLoan = "no_loan";

    /// <summary>The loan has no terms yet.</summary>
    public const string NoTerms = "no_terms";

    /// <summary>No managed reminder dates the payments and the terms have no first
    /// payment date.</summary>
    public const string NoFirstPaymentDate = "no_first_payment_date";

    /// <summary>The payments are dated from the terms, whose payments a year are not one of
    /// 1, 2, 3, 4, 6, 12, 26 or 52.</summary>
    public const string PaymentsPerYearUnsupported = "payments_per_year_unsupported";

    /// <summary>Nothing is owed at the next payment.</summary>
    public const string PaidOff = "paid_off";

    /// <summary>The payment does not cover the next payment's interest, or the loan is not
    /// paid off within <see cref="Loans.LoanSchedule.MaxRows"/> payments.</summary>
    public const string NeverPaidOff = "never_paid_off";
}

/// <summary>The values of <see cref="LoanScheduleResult.DateSource"/>.</summary>
public static class LoanScheduleDateSources
{
    /// <summary>The dates of the loan's managed payment reminder.</summary>
    public const string Reminder = "reminder";

    /// <summary>Stepped from the terms' first payment date.</summary>
    public const string Terms = "terms";
}
