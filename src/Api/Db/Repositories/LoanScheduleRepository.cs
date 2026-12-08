using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Loans;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// The Loan schedule report's read (FU-112, ADR-0118): each payment still to come on a
/// loan, split into interest and principal, and when it is paid off.
/// </summary>
/// <remarks>
/// <para>Row 1 is what the loan's managed reminder would split for the same date: the same
/// payment (<see cref="LoanAmortization.PaymentFor"/>), the same owed (the loan's balance as
/// of the payment's own date, midnight UTC, <c>account_balance_as_of_instants</c>, ADR-0078)
/// and the same split (<see cref="LoanAmortization.PeriodSplit"/>). The rows after it are
/// <see cref="LoanSchedule.Rows"/>.</para>
/// <para>The dates are the managed reminder's when the loan has an active one with a next
/// due date; otherwise the terms', stepped from their first payment date, from the first
/// after today.</para>
/// </remarks>
public sealed class LoanScheduleRepository
{
    private const string LoanType = "loan";

    private readonly AppDbContext _db;
    private readonly TimeProvider _clock;

    public LoanScheduleRepository(AppDbContext db, TimeProvider clock)
    {
        _db = db;
        _clock = clock;
    }

    /// <summary>
    /// The schedule of <paramref name="spec"/>'s loan (the ledger's first loan account by
    /// name when it names none) on <paramref name="today"/>, the caller's local date (null for
    /// the register's fallback, the server's UTC date).
    /// </summary>
    /// <exception cref="ReportRequestException">The spec names an account that is not a loan
    /// account of the ledger.</exception>
    public async Task<LoanScheduleResult> ScheduleAsync(
        LoanScheduleSpec spec, DateOnly? today, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(spec);
        var day = ScheduledBoundary.Today(today, _clock);

        var loans = (await _db.Accounts.AsNoTracking()
                .Where(a => a.LedgerId == spec.LedgerId && a.AccountType == LoanType)
                .Select(a => new
                {
                    a.Id, a.Name, a.CurrencyCode,
                    HasTerms = _db.LoanTerms.Any(t => t.AccountId == a.Id),
                })
                .ToListAsync(ct).ConfigureAwait(false))
            .OrderBy(a => a.Name, StringComparer.Ordinal).ThenBy(a => a.Id)
            .ToList();
        var options = loans.Select(a => new LoanAccountOption(a.Id, a.Name, a.HasTerms)).ToList();

        var loan = spec.LoanAccountId is { } asked
            ? loans.FirstOrDefault(a => a.Id == asked)
              ?? throw new ReportRequestException("loanAccountId is not a loan account of this ledger.")
            : loans.FirstOrDefault();
        if (loan is null)
            return new LoanScheduleResult(
                LoanScheduleStates.NoLoan, null, null, null, null, null, 0, null, null, null, null, null, null,
                [], options);

        var terms = await _db.LoanTerms.AsNoTracking()
            .FirstOrDefaultAsync(t => t.LedgerId == spec.LedgerId && t.AccountId == loan.Id, ct)
            .ConfigureAwait(false);
        var reminder = terms is null
            ? null
            : await _db.RecurringTransactions.AsNoTracking()
                .Where(r => r.LedgerId == spec.LedgerId && r.LoanAccountId == loan.Id
                            && r.IsLoanReminder && r.IsActive && r.NextDueDate != null && r.Rrule != null)
                .OrderBy(r => r.Id)
                .Select(r => new { r.Rrule, r.StartDate, NextDueDate = r.NextDueDate!.Value })
                .FirstOrDefaultAsync(ct).ConfigureAwait(false);

        // What the dates are, and the first of them, which is where owed is read.
        IEnumerable<DateOnly>? dates = null;
        string? dateSource = null;
        string? notListed = null;
        if (terms is null)
            notListed = LoanScheduleStates.NoTerms;
        else if (reminder is not null && !string.IsNullOrWhiteSpace(reminder.Rrule) && terms.PaymentsPerYear > 0)
        {
            dates = LoanSchedule.DatesFromReminder(
                reminder.Rrule, reminder.StartDate, reminder.NextDueDate, terms.PaymentsPerYear);
            dateSource = LoanScheduleDateSources.Reminder;
        }
        else if (terms.FirstPaymentDate is not { } first)
            notListed = LoanScheduleStates.NoFirstPaymentDate;
        else if (!LoanSchedule.StepsByTerms(terms.PaymentsPerYear))
            notListed = LoanScheduleStates.PaymentsPerYearUnsupported;
        else
        {
            dates = LoanSchedule.DatesFromTerms(first, terms.PaymentsPerYear, day);
            dateSource = LoanScheduleDateSources.Terms;
        }

        // Owed at the register's now, and going into the first payment: the loan's balance
        // (negative while it is owed) at each instant, read at once.
        var now = ScheduledBoundary.LastCountedInstant(day);
        var firstDate = dates?.Select(d => (DateOnly?)d).FirstOrDefault();
        var firstAt = firstDate?.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        DateTime[] instants = firstAt is { } at ? [now, at] : [now];
        var balances = (await _db.AccountBalanceAsOfInstants(spec.LedgerId, instants, [loan.Id])
                .Select(b => new { b.AsOf, b.Balance })
                .ToListAsync(ct).ConfigureAwait(false))
            .ToDictionary(b => b.AsOf, b => b.Balance);
        decimal BalanceAt(DateTime instant) => balances.GetValueOrDefault(instant);
        var balanceToday = -BalanceAt(now);

        LoanScheduleResult Result(string state, IReadOnlyList<LoanScheduleRow> rows) => new(
            state, loan.Id, loan.Name, loan.CurrencyCode, balanceToday,
            rows.Count > 0
                ? new LoanNextPayment(
                    rows[0].Date, rows[0].PrincipalAndInterest, rows[0].Escrow,
                    rows[0].PrincipalAndInterest + rows[0].Escrow)
                : null,
            rows.Count,
            rows.Count > 0 ? rows[^1].Date : null,
            rows.Count > 0 ? rows.Sum(r => r.Interest) : null,
            terms?.AnnualInterestRate, terms?.PaymentsPerYear, terms?.PaymentIsComputed, dateSource,
            rows, options);

        if (notListed is not null || dates is null || terms is null || firstAt is not { } firstInstant)
            return Result(notListed ?? LoanScheduleStates.NoFirstPaymentDate, []);

        // The reminder's owed: a credit balance owes nothing (ComputeLoanSplitsAsync).
        var balance = BalanceAt(firstInstant);
        var owed = balance < 0m ? -balance : 0m;
        var run = LoanSchedule.Rows(
            owed, LoanAmortization.PaymentFor(terms, loan.CurrencyCode), terms.AnnualInterestRate,
            terms.PaymentsPerYear, terms.EscrowAmount, loan.CurrencyCode, dates);
        return run.Outcome switch
        {
            LoanScheduleOutcome.PaidOff => Result(LoanScheduleStates.Ok, run.Rows),
            LoanScheduleOutcome.NothingOwed => Result(LoanScheduleStates.PaidOff, []),
            LoanScheduleOutcome.NeverPaidOff => Result(LoanScheduleStates.NeverPaidOff, []),
            // A reminder's rule ran out and the terms have no step to go on with.
            _ => Result(LoanScheduleStates.PaymentsPerYearUnsupported, []),
        };
    }
}
