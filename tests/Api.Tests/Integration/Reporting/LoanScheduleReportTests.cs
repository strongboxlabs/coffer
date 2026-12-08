using System.Net;
using System.Net.Http.Json;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsReportSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /reports/loan-schedule</c> (FU-112, ADR-0118): every payment still to come on a
/// loan, split into interest and principal as its managed reminder splits it, and every
/// state the schedule answers instead of rows.
/// </summary>
/// <remarks>
/// <para>The FU-112 gates: (1) row 1's interest and principal EQUAL the split the managed
/// reminder computes for the same date, read through the reminder's own public path (its
/// detail, priced for the next payment); (2) the rows' principal adds up to what is owed
/// going into row 1; (3) the last row pays exactly what is left and is no more than a
/// payment.</para>
/// <para>The mortgage is a synthetic "Home Mortgage": monthly, its payment computed from
/// terms whose original principal is chosen so the payment rounds up to a chosen figure,
/// with an escrow amount and a balance owed. Synthetic figures only.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class LoanScheduleReportTests : DatabaseTest
{
    public LoanScheduleReportTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const decimal Owed = 212_430.55m;
    private const decimal Payment = 1_325.33m;
    private const decimal Escrow = 412.00m;

    private static string Url(Guid ledgerId, string query = "") =>
        $"/api/ledgers/{ledgerId}/reports/loan-schedule?today={Today}{(query.Length > 0 ? "&" + query : "")}";

    private static async Task<LoanScheduleResult> GetAsync(HttpClient client, string url)
    {
        var response = await client.GetAsync(url);
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<LoanScheduleResult>())!;
    }

    private static async Task<string> RefusedAsync(HttpClient client, string url)
    {
        var response = await client.GetAsync(url);
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.BadRequest, body);
        return body;
    }

    private sealed record Seed(SyntheticLedger Ledger, AccountRow Checking, AccountRow Interest, AccountRow EscrowCategory);

    private async Task<Seed> LedgerAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Everyday Checking");
        var interest = await ledger.AddCategoryAsync("Mortgage Interest", "expense");
        var escrow = await ledger.AddCategoryAsync("Escrow", "expense");
        return new Seed(ledger, checking, interest, escrow);
    }

    /// <summary>A loan account owing <paramref name="owed"/>, with terms unless
    /// <paramref name="withTerms"/> is false.</summary>
    private async Task<AccountRow> LoanAsync(
        Seed seed, string name, decimal owed = Owed, bool withTerms = true, int paymentsPerYear = 12,
        DateOnly? firstPaymentDate = null, bool noFirstPaymentDate = false, decimal? fixedPayment = null,
        bool active = true)
    {
        var loan = await seed.Ledger.AddAccountAsync(name, "loan", openingBalance: -owed);
        if (!active) await seed.Ledger.SetIsActiveAsync(loan.Id, false);
        if (!withTerms) return loan;

        await using var db = Db.NewDbContext();
        db.LoanTerms.Add(new LoanTermsRow
        {
            AccountId = loan.Id, LedgerId = seed.Ledger.LedgerId,
            OriginalPrincipal = 240_007m, AnnualInterestRate = 5.25m, Points = 0m,
            PaymentCount = 360, PaymentsPerYear = paymentsPerYear,
            FirstPaymentDate = noFirstPaymentDate ? null : firstPaymentDate ?? new DateOnly(2022, 9, 1),
            EscrowAmount = Escrow, InterestAccountId = seed.Interest.Id, EscrowAccountId = seed.EscrowCategory.Id,
            PaymentIsComputed = fixedPayment is null, FixedPayment = fixedPayment,
        });
        await db.SaveChangesAsync();
        return loan;
    }

    private static LoanScheduleRow Row(int n, string date, decimal pi, decimal interest, decimal principal, decimal after) =>
        new(n, DateOnly.Parse(date, System.Globalization.CultureInfo.InvariantCulture), pi, interest, principal, Escrow, after);

    /// <summary>Gates 2 and 3 on any listed schedule.</summary>
    private static void AssertPaysOffExactly(LoanScheduleResult result, decimal owedGoingIn)
    {
        Assert.Equal(LoanScheduleStates.Ok, result.State);
        Assert.Equal(owedGoingIn, result.Rows.Sum(r => r.Principal));
        var last = result.Rows[^1];
        Assert.Equal(0m, last.BalanceAfter);
        Assert.Equal(result.Rows[^2].BalanceAfter, last.Principal);
        Assert.True(last.PrincipalAndInterest <= result.Rows[0].PrincipalAndInterest);
        Assert.All(result.Rows, r => Assert.Equal(r.Interest + r.Principal, r.PrincipalAndInterest));
        Assert.Equal(result.Rows.Count, result.PaymentsLeft);
        Assert.Equal(last.Date, result.PaidOffOn);
        Assert.Equal(result.Rows.Sum(r => r.Interest), result.InterestToPay);
    }

    [Fact]
    public async Task The_mortgage_dated_by_its_terms_lists_its_payments_from_the_first_date_after_today()
    {
        var seed = await LedgerAsync();
        var loan = await LoanAsync(seed, "Home Mortgage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);

        // No loanAccountId: the ledger's only loan.
        var result = await GetAsync(client, Url(seed.Ledger.LedgerId));

        Assert.Equal(LoanScheduleStates.Ok, result.State);
        Assert.Equal(loan.Id, result.LoanAccountId);
        Assert.Equal("Home Mortgage", result.LoanName);
        Assert.Equal("USD", result.CurrencyCode);
        Assert.Equal(LoanScheduleDateSources.Terms, result.DateSource);
        Assert.Equal(5.25m, result.AnnualInterestRate);
        Assert.Equal(12, result.PaymentsPerYear);
        Assert.True(result.PaymentIsComputed);
        Assert.Equal(Owed, result.BalanceToday);
        Assert.Equal(new LoanNextPayment(new DateOnly(2026, 12, 1), Payment, Escrow, 1_737.33m), result.NextPayment);
        Assert.Equal(
            [
                Row(1, "2026-12-01", 1325.33m, 929.38m, 395.95m, 212034.60m),
                Row(2, "2027-01-01", 1325.33m, 927.65m, 397.68m, 211636.92m),
                Row(3, "2027-02-01", 1325.33m, 925.91m, 399.42m, 211237.50m),
                Row(4, "2027-03-01", 1325.33m, 924.16m, 401.17m, 210836.33m),
                Row(5, "2027-04-01", 1325.33m, 922.41m, 402.92m, 210433.41m),
                Row(6, "2027-05-01", 1325.33m, 920.65m, 404.68m, 210028.73m),
            ],
            result.Rows.Take(6));
        AssertPaysOffExactly(result, Owed);
        Assert.Equal([new LoanAccountOption(loan.Id, "Home Mortgage", true)], result.Loans);
    }

    [Fact]
    public async Task Row_one_is_the_managed_reminders_split_for_the_same_date()
    {
        var seed = await LedgerAsync();
        // No first payment date: the reminder alone dates the payments.
        var loan = await LoanAsync(seed, "Home Mortgage", noFirstPaymentDate: true);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);
        var setup = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/accounts/{loan.Id}/payment-reminder",
            new SetupPaymentReminderRequest(seed.Checking.Id, new DateOnly(2026, 12, 5)));
        Assert.True(setup.IsSuccessStatusCode, await setup.Content.ReadAsStringAsync());
        // Extra principal dated between today and the payment: it is not in today's balance,
        // but it is in what the payment owes (both read at their own instants, ADR-0078).
        await seed.Ledger.AddTransactionPairAsync(loan.Id, seed.Checking.Id, 5_000m, Utc(2026, 12, 3));

        var result = await GetAsync(client, Url(seed.Ledger.LedgerId, $"loanAccountId={loan.Id}"));
        var reminderId = await ReminderIdAsync(loan.Id);
        var detail = (await client.GetFromJsonAsync<ReminderDetail>(
            $"/api/ledgers/{seed.Ledger.LedgerId}/reminders/{reminderId}"))!;

        Assert.Equal(LoanScheduleDateSources.Reminder, result.DateSource);
        Assert.Equal(detail.NextDueDate, result.Rows[0].Date);
        Assert.Equal(
            [new DateOnly(2026, 12, 5), new DateOnly(2027, 1, 5), new DateOnly(2027, 2, 5)],
            result.Rows.Take(3).Select(r => r.Date));
        // FU-112 gate 1: the reminder's priced legs for the next payment.
        decimal Leg(Guid accountId) => detail.Legs.Single(l => l.AccountId == accountId).Amount;
        Assert.Equal(Leg(loan.Id), result.Rows[0].Principal);
        Assert.Equal(Leg(seed.Interest.Id), result.Rows[0].Interest);
        Assert.Equal(Leg(seed.EscrowCategory.Id), result.Rows[0].Escrow);
        Assert.Equal(Payment, result.Rows[0].PrincipalAndInterest);
        // Gates 2 and 3, from what the first payment owes.
        AssertPaysOffExactly(result, Owed - 5_000m);
        Assert.Equal(Owed, result.BalanceToday);
    }

    [Fact]
    public async Task An_inactive_reminder_leaves_the_dates_to_the_terms()
    {
        var seed = await LedgerAsync();
        var loan = await LoanAsync(seed, "Home Mortgage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);
        var setup = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/accounts/{loan.Id}/payment-reminder",
            new SetupPaymentReminderRequest(seed.Checking.Id, new DateOnly(2026, 12, 5)));
        Assert.True(setup.IsSuccessStatusCode, await setup.Content.ReadAsStringAsync());
        await using (var db = Db.NewDbContext())
            await db.RecurringTransactions.Where(r => r.LoanAccountId == loan.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(r => r.IsActive, false));

        var result = await GetAsync(client, Url(seed.Ledger.LedgerId));

        Assert.Equal(LoanScheduleDateSources.Terms, result.DateSource);
        Assert.Equal(new DateOnly(2026, 12, 1), result.Rows[0].Date);
    }

    [Fact]
    public async Task Today_counts_a_payment_dated_today_and_not_one_dated_after()
    {
        var seed = await LedgerAsync();
        // Payments on the 28th: today's may already be posted, so row 1 is next month's.
        var loan = await LoanAsync(seed, "Home Mortgage", firstPaymentDate: new DateOnly(2022, 9, 28));
        await seed.Ledger.AddTransactionPairAsync(loan.Id, seed.Checking.Id, 1_000m, Utc(2026, 11, 28));
        await seed.Ledger.AddTransactionPairAsync(loan.Id, seed.Checking.Id, 500m, Utc(2026, 11, 29));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);

        var result = await GetAsync(client, Url(seed.Ledger.LedgerId));

        Assert.Equal(Owed - 1_000m, result.BalanceToday);
        Assert.Equal(new DateOnly(2026, 12, 28), result.Rows[0].Date);
        AssertPaysOffExactly(result, Owed - 1_500m);
    }

    [Fact]
    public async Task A_loan_the_schedule_cannot_list_answers_with_its_state()
    {
        var seed = await LedgerAsync();
        var noTerms = await LoanAsync(seed, "Car Loan", withTerms: false);
        var noDate = await LoanAsync(seed, "Loan B", noFirstPaymentDate: true);
        var twiceMonthly = await LoanAsync(seed, "Loan C", paymentsPerYear: 24);
        var paidOff = await LoanAsync(seed, "Loan D", owed: 0m);
        var tooSmall = await LoanAsync(seed, "Loan E", fixedPayment: 900m);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);

        async Task<LoanScheduleResult> Of(AccountRow loan)
        {
            var result = await GetAsync(client, Url(seed.Ledger.LedgerId, $"loanAccountId={loan.Id}"));
            Assert.Equal(loan.Id, result.LoanAccountId);
            Assert.Equal(loan.Name, result.LoanName);
            Assert.Equal("USD", result.CurrencyCode);
            Assert.Empty(result.Rows);
            Assert.Equal(0, result.PaymentsLeft);
            Assert.Null(result.NextPayment);
            Assert.Null(result.PaidOffOn);
            Assert.Null(result.InterestToPay);
            return result;
        }

        var none = await Of(noTerms);
        Assert.Equal(LoanScheduleStates.NoTerms, none.State);
        Assert.Null(none.PaymentsPerYear);
        Assert.Equal(Owed, none.BalanceToday);

        Assert.Equal(LoanScheduleStates.NoFirstPaymentDate, (await Of(noDate)).State);

        var unsupported = await Of(twiceMonthly);
        Assert.Equal(LoanScheduleStates.PaymentsPerYearUnsupported, unsupported.State);
        Assert.Equal(24, unsupported.PaymentsPerYear);

        var settled = await Of(paidOff);
        Assert.Equal(LoanScheduleStates.PaidOff, settled.State);
        Assert.Equal(0m, settled.BalanceToday);

        var never = await Of(tooSmall);
        Assert.Equal(LoanScheduleStates.NeverPaidOff, never.State);
        Assert.False(never.PaymentIsComputed);
        Assert.Equal(LoanScheduleDateSources.Terms, never.DateSource);
    }

    [Fact]
    public async Task A_ledger_with_no_loan_says_so()
    {
        var seed = await LedgerAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);

        var result = await GetAsync(client, Url(seed.Ledger.LedgerId));

        Assert.Equal(LoanScheduleStates.NoLoan, result.State);
        Assert.Null(result.LoanAccountId);
        Assert.Null(result.LoanName);
        Assert.Null(result.CurrencyCode);
        Assert.Null(result.BalanceToday);
        Assert.Empty(result.Rows);
        Assert.Empty(result.Loans);
    }

    [Fact]
    public async Task The_loans_are_every_loan_by_name_and_the_first_is_the_default()
    {
        var seed = await LedgerAsync();
        var mortgage = await LoanAsync(seed, "Home Mortgage");
        var boat = await LoanAsync(seed, "boat loan", withTerms: false);           // ordinal: after upper case
        var car = await LoanAsync(seed, "Car Loan", withTerms: false, active: false);
        await seed.Ledger.AddAccountAsync("Visa", "credit_card", openingBalance: -100m);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);

        var result = await GetAsync(client, Url(seed.Ledger.LedgerId));

        Assert.Equal(
            [
                new LoanAccountOption(car.Id, "Car Loan", false),
                new LoanAccountOption(mortgage.Id, "Home Mortgage", true),
                new LoanAccountOption(boat.Id, "boat loan", false),
            ],
            result.Loans);
        // The first by name, inactive or not.
        Assert.Equal(car.Id, result.LoanAccountId);
        Assert.Equal(LoanScheduleStates.NoTerms, result.State);
    }

    [Fact]
    public async Task A_request_that_cannot_be_read_or_names_no_loan_of_the_ledger_is_refused()
    {
        var seed = await LedgerAsync();
        var loan = await LoanAsync(seed, "Home Mortgage");
        var other = await LedgerAsync();
        var othersLoan = await LoanAsync(other, "Home Mortgage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, seed.Ledger);
        var l = seed.Ledger.LedgerId;

        Assert.Contains("loanAccountId must be a GUID.", await RefusedAsync(client, Url(l, "loanAccountId=nope")));
        Assert.Contains("loanAccountId must be given once.",
            await RefusedAsync(client, Url(l, $"loanAccountId={loan.Id}&loanAccountId={loan.Id}")));
        foreach (var id in new[] { seed.Checking.Id, seed.Interest.Id, othersLoan.Id, Guid.NewGuid() })
            Assert.Contains("loanAccountId is not a loan account of this ledger.",
                await RefusedAsync(client, Url(l, $"loanAccountId={id}")));
        var badToday = await client.GetAsync($"/api/ledgers/{l}/reports/loan-schedule?today=28-11-2026");
        Assert.Equal(HttpStatusCode.BadRequest, badToday.StatusCode);
        Assert.Contains("today must be a yyyy-MM-dd date.", await badToday.Content.ReadAsStringAsync());
    }

    private async Task<Guid> ReminderIdAsync(Guid loanId)
    {
        await using var db = Db.NewDbContext();
        return await db.RecurringTransactions.Where(r => r.LoanAccountId == loanId).Select(r => r.Id).SingleAsync();
    }
}
