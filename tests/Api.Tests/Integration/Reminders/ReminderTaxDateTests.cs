using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reminders;

/// <summary>
/// Reminders and the tax date (ADR-0116): a series carries none, so its template
/// stores NULL whatever the create or edit body says; an occurrence takes one only
/// when it is posted, from the tax date typed into Post or skip, with the bank
/// create's meaning (null = not entered).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ReminderTaxDateTests : DatabaseTest
{
    public ReminderTaxDateTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> AuthedClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookieValue = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookieValue}");
        return client;
    }

    private sealed record Series(SyntheticLedger Ledger, Guid BankId, Guid CategoryId, Guid ReminderId);

    private static async Task<Series> BankSeriesAsync(SyntheticLedger ledger, HttpClient client)
    {
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("utilities");
        var created = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/reminders",
            new CreateReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=1",
                StartDate = new DateOnly(2026, 1, 1),
                SourceAccountId = bank.Id,
                Payee = "Utility",
                Postings = new[] { new TransactionPosting { CounterpartyAccountId = cat.Id, Amount = -84.99m } },
            });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var reminderId = (await created.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;
        return new Series(ledger, bank.Id, cat.Id, reminderId);
    }

    private async Task<DateTime?> TemplateTransactedAtAsync(Guid ledgerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledgerId && h.IsRecurringTemplate)
            .Select(h => h.TransactedAt)
            .SingleAsync();
    }

    [Fact]
    public async Task A_bank_series_template_stores_no_tax_date_on_create_or_edit()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var series = await BankSeriesAsync(ledger, client);

        Assert.Null(await TemplateTransactedAtAsync(ledger.LedgerId));

        // An edit that moves the start date rebuilds nothing into a tax date.
        var edit = await client.PatchAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/reminders/{series.ReminderId}",
            new EditReminderRequest { StartDate = new DateOnly(2026, 2, 1) });
        Assert.True(edit.IsSuccessStatusCode, await edit.Content.ReadAsStringAsync());
        Assert.Null(await TemplateTransactedAtAsync(ledger.LedgerId));
    }

    /// <summary>The investment series body embeds the create body, which has a tax
    /// date field; a series carries none, so a value sent there is not stored.</summary>
    [Fact]
    public async Task An_investment_series_template_stores_no_tax_date_even_when_one_is_sent()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        var securityId = await ledger.AddSecurityAsync("Index Fund A", "TESTX");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var created = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/reminders/investment",
            new CreateInvestmentReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=15",
                StartDate = new DateOnly(2026, 1, 15),
                Transaction = new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = brokerage.Id, Action = "buy",
                    SecurityId = securityId, Shares = 10m, Price = 100m,
                    TransactedAt = new DateTime(2026, 1, 10, 0, 0, 0, DateTimeKind.Utc),
                },
            });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);

        Assert.Null(await TemplateTransactedAtAsync(ledger.LedgerId));
    }

    /// <summary>
    /// Post or skip on a bank series keeps the tax date typed into the dialog, a
    /// same-day one included, and stores none when the field was left blank.
    /// </summary>
    [Theory]
    [InlineData(null)]
    [InlineData("2025-12-29T00:00:00Z")]
    [InlineData("2026-01-01T00:00:00Z")]
    public async Task Posting_a_bank_occurrence_stores_the_tax_date_typed_or_none(string? typed)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var series = await BankSeriesAsync(ledger, client);
        DateTime? transactedAt = typed is null
            ? null
            : DateTime.Parse(typed, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal);

        var fire = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/reminders/{series.ReminderId}/fire/bank",
            new FireBankReminderRequest
            {
                OccurrenceDate = new DateOnly(2026, 1, 1),
                SourceAccountId = series.BankId,
                TransactedAt = transactedAt,
                Postings = new[] { new TransactionPosting { CounterpartyAccountId = series.CategoryId, Amount = -90.50m } },
            });
        Assert.Equal(HttpStatusCode.OK, fire.StatusCode);
        var committedId = (await fire.Content.ReadFromJsonAsync<FireReminderResponse>())!.HeaderId;

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == committedId);
        Assert.Equal(new DateOnly(2026, 1, 1), DateOnly.FromDateTime(header.PostedAt));
        Assert.Equal(transactedAt, header.TransactedAt?.ToUniversalTime());
        // The template is untouched by the occurrence's tax date.
        Assert.Null(await TemplateTransactedAtAsync(ledger.LedgerId));
    }
}
