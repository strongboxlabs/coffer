using System.ComponentModel;

using ModelContextProtocol.Server;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Mcp;

/// <summary>
/// MCP tools over a ledger's loans (ADR-0118): the Loan schedule report, each payment still
/// to come, through the code the report's endpoint calls. Read-only; RLS scopes every read
/// to the bearer's user.
/// </summary>
[McpServerToolType]
public static class LoanTools
{
    [McpServerTool(Name = "loan_schedule"), Description(
        "The Loan schedule report for one loan account (type 'loan'): EVERY payment still to " +
        "come, in rows (number, date, principalAndInterest, interest, principal, escrow, " +
        "balanceAfter), each split into interest and principal as the loan's managed payment " +
        "reminder splits it, with balanceToday (what is owed at the end of today, UTC, as the " +
        "register counts it), nextPayment (date, principalAndInterest, escrow, total), " +
        "paymentsLeft, paidOffOn (the last row's date) and interestToPay (the rows' interest " +
        "summed). Escrow is paid with each payment and never reduces the balance; the last " +
        "payment is what is left, so it may be smaller. Dates: the managed reminder's next due " +
        "date and its rule when the loan has an active one, otherwise the loan terms' first " +
        "payment date stepped by payments a year, from the first after today. Row 1's balance " +
        "is what is owed on its own date, so a payment already entered for a later day counts. " +
        "state says when there is no schedule (rows then empty): 'no_loan' (the ledger has no " +
        "loan account), 'no_terms' (the loan has no terms yet), 'no_first_payment_date', " +
        "'payments_per_year_unsupported' (only 1, 2, 3, 4, 6, 12, 26 or 52 a year are " +
        "stepped), 'paid_off' (nothing is owed), 'never_paid_off' (the payment does not cover " +
        "the interest, or the loan runs past 3000 payments); 'ok' otherwise. dateSource is " +
        "'reminder' or 'terms'. loans lists every loan account of the ledger (inactive ones " +
        "too) with hasTerms. Figures are in the loan's own currency (currencyCode). A " +
        "loanAccountId that is not a loan account of the ledger is refused. Use list_accounts " +
        "(type 'loan') to resolve ids.")]
    public static async Task<LoanScheduleResult> LoanSchedule(
        LoanScheduleRepository repository,
        [Description("Ledger id (GUID) from list_ledgers.")] Guid ledgerId,
        [Description("The loan account (GUID) from list_accounts, type 'loan'. Omit for the ledger's " +
                     "first loan account by name.")]
        Guid? loanAccountId = null,
        CancellationToken cancellationToken = default) =>
        // No date: the register's own fallback, the server's UTC date (ScheduledBoundary).
        await repository.ScheduleAsync(new LoanScheduleSpec(ledgerId, loanAccountId), today: null, cancellationToken)
            .ConfigureAwait(false);
}
