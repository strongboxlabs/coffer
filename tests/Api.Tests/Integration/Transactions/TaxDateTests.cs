using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// End-to-end behaviour of the tax date (<c>transacted_at</c>), read through
/// <c>resolved_transactions</c> — the view the register and reports actually read —
/// and through the register itself.
/// </summary>
/// <remarks>
/// <para>The column stores the tax date AS ENTERED; NULL means not entered (migration
/// 305, ADR-0116). The implied tax date, <c>COALESCE(transacted_at, posted_at)</c> on
/// the UTC day, is derived and never stored, so "not entered" must read back as NULL,
/// not as the posted date, and a date typed on the posted day must read back as that
/// date.</para>
/// <para>On the bank PATCH presence decides (migration 230): an ABSENT field leaves
/// the column alone and an explicit null CLEARS it. A serialized DTO cannot say
/// "clear" (WhenWritingNull), so those bodies are written as JSON. A payload-level
/// assertion cannot see any of this — only reading back can.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class TaxDateTests : DatabaseTest
{
    public TaxDateTests(PostgresFixture fixture, ITestOutputHelper output)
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

    /// <summary>
    /// The stored tax date, as the register and reports read it: NULL when not entered.
    /// The view has no ledger_id of its own — header_id is already unique — so it is
    /// keyed on that.
    /// </summary>
    private async Task<DateTime?> ResolvedTransactedAtAsync(Guid headerId)
    {
        await using var db = Db.NewServiceFactory().Create();
        return await db.Database
            .SqlQuery<DateTime?>($"""
                SELECT DISTINCT transacted_at AS "Value"
                  FROM resolved_transactions
                 WHERE header_id = {headerId}
                """)
            .SingleAsync();
    }

    private static HttpRequestMessage PatchJson(Guid ledgerId, Guid headerId, string json) =>
        new(HttpMethod.Patch, $"/api/ledgers/{ledgerId}/transactions/{headerId}")
        {
            Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json"),
        };

    private static readonly DateTime Posted = new(2026, 1, 2, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime DistinctTaxDate = new(2025, 12, 29, 0, 0, 0, DateTimeKind.Utc);

    private sealed record Bank(SyntheticLedger Ledger, Guid BankId, Guid CategoryId);

    private async Task<Bank> BankAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var category = await ledger.AddCategoryAsync("dividends");
        return new Bank(ledger, bank.Id, category.Id);
    }

    private static async Task<Guid> CreateAsync(HttpClient client, Bank bank, DateTime? transactedAt)
    {
        var resp = await client.PostAsJsonAsync(
            $"/api/ledgers/{bank.Ledger.LedgerId}/transactions",
            new CreateTransactionRequest
            {
                PostedAt = Posted,
                TransactedAt = transactedAt,
                SourceAccountId = bank.BankId,
                Postings = new[] { new TransactionPosting { CounterpartyAccountId = bank.CategoryId, Amount = 120m } },
            });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("headerId").GetGuid();
    }

    [Fact]
    public async Task Create_without_a_tax_date_stores_none()
    {
        var bank = await BankAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, bank.Ledger);

        var headerId = await CreateAsync(client, bank, transactedAt: null);

        // Not entered is NULL, not the posted date: the implied tax date is derived.
        Assert.Null(await ResolvedTransactedAtAsync(headerId));
    }

    /// <summary>
    /// A tax date typed on the posted day is an entry: stored as sent and returned on
    /// the register row, which shows it. The column is the only place that can tell
    /// it from "not entered".
    /// </summary>
    [Fact]
    public async Task Create_with_a_tax_date_on_the_posted_day_keeps_it_and_the_register_returns_it()
    {
        var bank = await BankAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, bank.Ledger);

        var headerId = await CreateAsync(client, bank, transactedAt: Posted);

        Assert.Equal(Posted, await ResolvedTransactedAtAsync(headerId));
        var page = (await client.GetFromJsonAsync<RegisterPage>(
            $"/api/ledgers/{bank.Ledger.LedgerId}/transactions?account_id={bank.BankId}&limit=100"))!;
        var row = Assert.Single(page.Entries).Txn;
        Assert.NotNull(row);
        Assert.Equal(Posted, row!.TransactedAt?.ToUniversalTime());
    }

    [Fact]
    public async Task The_register_returns_no_tax_date_for_a_row_with_none()
    {
        var bank = await BankAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, bank.Ledger);

        await CreateAsync(client, bank, transactedAt: null);

        var page = (await client.GetFromJsonAsync<RegisterPage>(
            $"/api/ledgers/{bank.Ledger.LedgerId}/transactions?account_id={bank.BankId}&limit=100"))!;
        Assert.Null(Assert.Single(page.Entries).Txn!.TransactedAt);
    }

    [Fact]
    public async Task Patch_sets_a_distinct_tax_date()
    {
        var bank = await BankAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, bank.Ledger);
        var headerId = await CreateAsync(client, bank, transactedAt: null);

        // The case the field exists for: booked Dec 29, posted Jan 2.
        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{bank.Ledger.LedgerId}/transactions/{headerId}",
            new PatchTransactionRequest { TransactedAt = DistinctTaxDate });
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        Assert.Equal(DistinctTaxDate, await ResolvedTransactedAtAsync(headerId));
    }

    /// <summary>
    /// A tax date PATCHed onto the posted day, onto a row with none, is an entry, not
    /// a clear: it is stored and kept.
    /// </summary>
    [Fact]
    public async Task Patch_with_a_tax_date_on_the_posted_day_enters_it()
    {
        var bank = await BankAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, bank.Ledger);
        var headerId = await CreateAsync(client, bank, transactedAt: null);

        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{bank.Ledger.LedgerId}/transactions/{headerId}",
            new PatchTransactionRequest { TransactedAt = Posted });
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        Assert.Equal(Posted, await ResolvedTransactedAtAsync(headerId));
    }

    /// <summary>An explicit <c>"transactedAt": null</c> clears an entered tax date,
    /// a same-day one included.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Clearing_a_tax_date_sends_an_explicit_null(bool sameDay)
    {
        var bank = await BankAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, bank.Ledger);
        var entered = sameDay ? Posted : DistinctTaxDate;
        var headerId = await CreateAsync(client, bank, transactedAt: entered);
        Assert.Equal(entered, await ResolvedTransactedAtAsync(headerId));

        var patch = await client.SendAsync(PatchJson(bank.Ledger.LedgerId, headerId, """{"transactedAt": null}"""));
        Assert.Equal(HttpStatusCode.NoContent, patch.StatusCode);

        Assert.Null(await ResolvedTransactedAtAsync(headerId));
    }

    [Fact]
    public async Task Patching_without_a_tax_date_leaves_the_existing_one_alone()
    {
        var bank = await BankAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, bank.Ledger);
        var headerId = await CreateAsync(client, bank, transactedAt: DistinctTaxDate);

        // OMITTING a field means "leave this column alone" — the bank PATCH is not
        // wholesale, so an edit to the payee must not disturb the tax date. Since
        // migration 230 the request decides on PRESENCE: the no-op case is the
        // omitted one, and an explicit null clears (since migration 305).
        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{bank.Ledger.LedgerId}/transactions/{headerId}",
            new PatchTransactionRequest { Payee = "Renamed" });
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        Assert.Equal(DistinctTaxDate, await ResolvedTransactedAtAsync(headerId));
    }

    /// <summary>
    /// An entered tax date stays put when the posted date moves; only the implied one
    /// of a row with none follows it (ADR-0116).
    /// </summary>
    [Fact]
    public async Task Moving_the_posted_date_leaves_an_entered_tax_date_where_it_is()
    {
        var bank = await BankAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, bank.Ledger);
        var entered = await CreateAsync(client, bank, transactedAt: Posted);
        var none = await CreateAsync(client, bank, transactedAt: null);

        var moved = Posted.AddDays(5);
        foreach (var id in new[] { entered, none })
        {
            var patch = await client.PatchAsJsonAsync(
                $"/api/ledgers/{bank.Ledger.LedgerId}/transactions/{id}",
                new PatchTransactionRequest { PostedAt = moved });
            Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());
        }

        Assert.Equal(Posted, await ResolvedTransactedAtAsync(entered));
        Assert.Null(await ResolvedTransactedAtAsync(none));
    }

    private sealed record Brokerage(SyntheticLedger Ledger, Guid BrokerageId, Guid SecurityId);

    private async Task<Brokerage> BrokerageAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        return new Brokerage(ledger, brokerage.Id, security);
    }

    private static readonly DateTime InvestmentPosted = new(2026, 1, 2, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime InvestmentTaxDate = new(2025, 12, 29, 12, 0, 0, DateTimeKind.Utc);

    private static async Task<Guid> CreateBuyAsync(HttpClient client, Brokerage b, DateTime? transactedAt)
    {
        var create = await client.PostAsJsonAsync(
            $"/api/ledgers/{b.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = b.BrokerageId,
                Action = "buy",
                SecurityId = b.SecurityId,
                Shares = 10m,
                Price = 100m,
                PostedAt = InvestmentPosted,
                TransactedAt = transactedAt,
            });
        Assert.Equal(HttpStatusCode.Created, create.StatusCode);
        return (await create.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("headerId").GetGuid();
    }

    private static PatchInvestmentTransactionRequest Buy(Brokerage b, DateTime? transactedAt) => new()
    {
        BrokerageAccountId = b.BrokerageId,
        Action = "buy",
        SecurityId = b.SecurityId,
        Shares = 10m,
        Price = 100m,
        PostedAt = InvestmentPosted,
        TransactedAt = transactedAt,
        Memo = "edited",
    };

    [Fact]
    public async Task Investment_create_without_a_tax_date_stores_none()
    {
        var b = await BrokerageAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, b.Ledger);

        var headerId = await CreateBuyAsync(client, b, transactedAt: null);

        Assert.Null(await ResolvedTransactedAtAsync(headerId));
    }

    /// <summary>
    /// The investment PATCH is wholesale-replace (ADR-0025): the body IS the new
    /// state of the world, so OMITTING the tax date means not entered and clears it to
    /// NULL — the opposite of the bank PATCH, where an omitted field is left alone.
    /// </summary>
    /// <remarks>
    /// The difference is invisible at the call site, so any client of this endpoint
    /// MUST send the tax date on every PATCH. If this test ever starts failing because
    /// the server learned to preserve an omitted tax date, that is a deliberate
    /// semantics change — not a test to relax.
    /// </remarks>
    [Fact]
    public async Task Investment_patch_omitting_the_tax_date_clears_it()
    {
        var b = await BrokerageAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, b.Ledger);
        var headerId = await CreateBuyAsync(client, b, InvestmentTaxDate);
        Assert.Equal(InvestmentTaxDate, await ResolvedTransactedAtAsync(headerId));

        // A PATCH that changes only the memo, with no TransactedAt.
        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{b.Ledger.LedgerId}/investment-transactions/{headerId}", Buy(b, transactedAt: null));
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        // Not entered, NULL; the implied tax date is now the posted date.
        Assert.Null(await ResolvedTransactedAtAsync(headerId));
    }

    /// <summary>
    /// The other half of the contract: a client that DOES send the tax date on every
    /// PATCH keeps it, one on the posted day included, which is stored as entered and
    /// not collapsed to NULL.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Investment_patch_carrying_the_tax_date_preserves_it(bool sameDay)
    {
        var b = await BrokerageAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, b.Ledger);
        var entered = sameDay ? InvestmentPosted : InvestmentTaxDate;
        var headerId = await CreateBuyAsync(client, b, entered);
        // The create stored it, so the PATCH below keeps a value rather than entering one.
        Assert.Equal(entered, await ResolvedTransactedAtAsync(headerId));

        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{b.Ledger.LedgerId}/investment-transactions/{headerId}", Buy(b, entered));
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        Assert.Equal(entered, await ResolvedTransactedAtAsync(headerId));
    }
}
