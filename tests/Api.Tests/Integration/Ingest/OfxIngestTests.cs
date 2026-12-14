using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;
using System.Text.Json;

namespace Coffer.Api.Tests.Integration.Ingest;

/// <summary>
/// End-to-end checks for ADR-0031 Phase 4 — the OFX/QFX file
/// import (slice 1: bank + credit card; investment lands in slice
/// 2). Exercises both the preview and import endpoints against
/// real-shape OFX 1.x SGML, OFX 2.x XML, and QFX wire formats.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class OfxIngestTests : DatabaseTest
{
    public OfxIngestTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> AuthedClientAsync(
        ApiFactory factory, SyntheticLedger ledger)
    {
        var cookieValue = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            HandleCookies = false,
        });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookieValue}");
        return client;
    }

    private static MultipartFormDataContent FileUpload(
        string ofxBody,
        Guid? accountId = null,
        string? providerAccountId = null)
    {
        var content = new MultipartFormDataContent();
        var stream = new ByteArrayContent(Encoding.UTF8.GetBytes(ofxBody));
        stream.Headers.ContentType = new MediaTypeHeaderValue("application/x-ofx");
        content.Add(stream, "file", "statement.qfx");
        if (accountId is not null)
            content.Add(new StringContent(accountId.Value.ToString()), "accountId");
        if (providerAccountId is not null)
            content.Add(new StringContent(providerAccountId), "providerAccountId");
        return content;
    }

    // -------------------------------------------------------------
    // Fixtures: real-shape minimal OFX/QFX bodies.
    // -------------------------------------------------------------

    /// <summary>
    /// OFX 1.x (SGML) bank statement. Single account, two
    /// transactions. The header block + unclosed tags follow
    /// the OFX 1.x SGML format.
    /// </summary>
    private const string Ofx1BankSingleAccount = """
        OFXHEADER:100
        DATA:OFXSGML
        VERSION:102
        SECURITY:NONE
        ENCODING:USASCII
        CHARSET:1252
        COMPRESSION:NONE
        OLDFILEUID:NONE
        NEWFILEUID:NONE

        <OFX>
        <SIGNONMSGSRSV1>
        <SONRS>
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <DTSERVER>20260201120000
        <LANGUAGE>ENG
        </SONRS>
        </SIGNONMSGSRSV1>
        <BANKMSGSRSV1>
        <STMTTRNRS>
        <TRNUID>0
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <STMTRS>
        <CURDEF>USD
        <BANKACCTFROM>
        <BANKID>999999999
        <ACCTID>1234567890
        <ACCTTYPE>CHECKING
        </BANKACCTFROM>
        <BANKTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        <STMTTRN>
        <TRNTYPE>DEBIT
        <DTPOSTED>20260105
        <TRNAMT>-12.34
        <FITID>FITID-COFFEE-1
        <NAME>COFFEE SHOP
        <MEMO>COFFEE SHOP 0042
        </STMTTRN>
        <STMTTRN>
        <TRNTYPE>CREDIT
        <DTPOSTED>20260115
        <TRNAMT>2500.00
        <FITID>FITID-PAYROLL-1
        <NAME>PAYROLL
        </STMTTRN>
        </BANKTRANLIST>
        </STMTRS>
        </STMTTRNRS>
        </BANKMSGSRSV1>
        </OFX>
        """;

    /// <summary>
    /// QFX (OFX 1.x + Intuit's INTU.BID header). Multi-account:
    /// bank checking + credit card. Used to verify the preview
    /// surfaces both blocks and the import correctly filters by
    /// providerAccountId.
    /// </summary>
    private const string QfxMultiAccount = """
        OFXHEADER:100
        DATA:OFXSGML
        VERSION:102
        SECURITY:NONE
        ENCODING:USASCII
        CHARSET:1252
        COMPRESSION:NONE
        OLDFILEUID:NONE
        NEWFILEUID:NONE

        <OFX>
        <SIGNONMSGSRSV1>
        <SONRS>
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <DTSERVER>20260201120000
        <LANGUAGE>ENG
        <INTU.BID>12345
        </SONRS>
        </SIGNONMSGSRSV1>
        <BANKMSGSRSV1>
        <STMTTRNRS>
        <TRNUID>0
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <STMTRS>
        <CURDEF>USD
        <BANKACCTFROM>
        <BANKID>999999999
        <ACCTID>1111111111
        <ACCTTYPE>CHECKING
        </BANKACCTFROM>
        <BANKTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        <STMTTRN>
        <TRNTYPE>DEBIT
        <DTPOSTED>20260110
        <TRNAMT>-50.00
        <FITID>FITID-BANK-A
        <NAME>GROCERY
        </STMTTRN>
        </BANKTRANLIST>
        </STMTRS>
        </STMTTRNRS>
        </BANKMSGSRSV1>
        <CREDITCARDMSGSRSV1>
        <CCSTMTTRNRS>
        <TRNUID>1
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <CCSTMTRS>
        <CURDEF>USD
        <CCACCTFROM>
        <ACCTID>4111111111111111
        </CCACCTFROM>
        <BANKTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        <STMTTRN>
        <TRNTYPE>DEBIT
        <DTPOSTED>20260112
        <TRNAMT>-19.99
        <FITID>FITID-CARD-A
        <NAME>STREAMING SERVICE
        </STMTTRN>
        </BANKTRANLIST>
        </CCSTMTRS>
        </CCSTMTTRNRS>
        </CREDITCARDMSGSRSV1>
        </OFX>
        """;

    // -------------------------------------------------------------
    // Preview
    // -------------------------------------------------------------

    [Fact]
    public async Task Preview_returns_discovered_accounts_for_multi_account_qfx()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/preview",
            FileUpload(QfxMultiAccount));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        var preview = await resp.Content.ReadFromJsonAsync<FileIngestPreviewResponse>();
        Assert.NotNull(preview);
        Assert.Equal(2, preview!.Accounts.Count);

        var bank = Assert.Single(preview.Accounts, a => a.AccountType == "bank");
        Assert.Equal("999999999:1111111111", bank.ProviderAccountId);
        Assert.Equal(1, bank.TransactionCount);
        Assert.Equal("USD", bank.Currency);

        var card = Assert.Single(preview.Accounts, a => a.AccountType == "credit_card");
        Assert.Equal("card:4111111111111111", card.ProviderAccountId);
        Assert.Equal(1, card.TransactionCount);
    }

    [Fact]
    public async Task Preview_rejects_empty_upload_with_422()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/preview",
            new MultipartFormDataContent
            {
                { new StringContent("not a file"), "stray", "stray.txt" },
            });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
    }

    [Fact]
    public async Task Preview_rejects_garbage_with_422()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/preview",
            FileUpload("this is not an OFX file at all"));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
    }

    // -------------------------------------------------------------
    // Import
    // -------------------------------------------------------------

    [Fact]
    public async Task Import_persists_bank_transactions_with_ofx_origin_and_fitid()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(Ofx1BankSingleAccount, accountId: bank.Id, providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        var result = await resp.Content.ReadFromJsonAsync<FileIngestImportResponse>();
        Assert.NotNull(result);
        Assert.Equal(2, result!.TransactionsForReview);
        Assert.Equal(0, result.AlreadyKnown);

        await using var db = Db.NewDbContext();
        var headers = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledger.LedgerId && h.Origin == "file_import" && h.ProviderKey == "ofx")
            .OrderBy(h => h.PostedAt)
            .ToListAsync();
        Assert.Equal(2, headers.Count);

        var coffee = headers[0];
        Assert.Equal("FITID-COFFEE-1", coffee.ExternalId);
        // OFX-protocol fields populated natively (mig 105: OFX
        // providers own this surface; SimpleFIN doesn't write here).
        Assert.Equal("FITID-COFFEE-1", coffee.OnlineMatchFitid);
        Assert.Equal("999999999", coffee.OnlineMatchFiId);
        Assert.Equal("COFFEE SHOP", coffee.Payee);
        Assert.True(coffee.NeedsReview);

        // An upload's run is recorded as one: only the Demo's seeded import, which nothing
        // uploaded, passes another value (ADR-0115 D3).
        var run = await db.LedgerOperations.AsNoTracking().SingleAsync(o => o.LedgerId == ledger.LedgerId);
        Assert.Equal(("ofx", "file-upload"), (run.ProviderKey, run.TriggeredVia));
    }

    /// <summary>
    /// A statement in another currency than the account imported into is refused before
    /// the import run opens, so neither a run nor a row is written (ADR-0114 D13); the
    /// same file imports into an account in its own currency.
    /// </summary>
    [Fact]
    public async Task A_statement_in_another_currency_than_the_account_is_refused_before_the_run_opens()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var dollars = await ledger.AddBankAccountAsync("checking", currencyCode: "USD");
        var euros = await ledger.AddBankAccountAsync("girokonto", currencyCode: "EUR");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var euroStatement = Ofx1BankSingleAccount.Replace("<CURDEF>USD", "<CURDEF>EUR", StringComparison.Ordinal);

        var refused = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(euroStatement, accountId: dollars.Id, providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, refused.StatusCode);
        using (var problem = JsonDocument.Parse(await refused.Content.ReadAsStringAsync()))
            Assert.Equal("ofx_statement_currency_mismatch", problem.RootElement.GetProperty("code").GetString());
        await using (var db = Db.NewDbContext())
        {
            Assert.Equal(0, await db.LedgerOperations.CountAsync(r => r.LedgerId == ledger.LedgerId));
            Assert.Equal(0, await db.TxnHeaders.CountAsync(h => h.LedgerId == ledger.LedgerId));
        }

        var imported = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(euroStatement, accountId: euros.Id, providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.OK, imported.StatusCode);
        await using var check = Db.NewDbContext();
        Assert.Equal(2, await check.TxnHeaders.CountAsync(h => h.LedgerId == ledger.LedgerId
                                                                && h.OriginatingAccountId == euros.Id));
    }

    /// <summary>QIF and CSV state no currency, so either imports into an account in any
    /// currency.</summary>
    [Fact]
    public async Task A_file_that_states_no_currency_imports_into_an_account_in_any_currency()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var euros = await ledger.AddBankAccountAsync("girokonto", currencyCode: "EUR");
        var yen = await ledger.AddBankAccountAsync("futsuu", currencyCode: "JPY");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var qif = new MultipartFormDataContent();
        qif.Add(new ByteArrayContent(Encoding.UTF8.GetBytes("!Type:Bank\nD01/05/2026\nT-12.34\nPSAMPLE STORE\n^\n")),
            "file", "export.qif");
        qif.Add(new StringContent(euros.Id.ToString()), "accountId");
        qif.Add(new StringContent("qif"), "providerAccountId");
        Assert.Equal(HttpStatusCode.OK,
            (await client.PostAsync($"/api/ledgers/{ledger.LedgerId}/ingest/qif/import", qif)).StatusCode);

        var csv = new MultipartFormDataContent();
        csv.Add(new ByteArrayContent(Encoding.UTF8.GetBytes("2026-09-02,SAMPLE STORE,-1200\n")), "file", "statement.csv");
        csv.Add(new StringContent(yen.Id.ToString()), "accountId");
        csv.Add(new StringContent("csv"), "providerAccountId");
        csv.Add(new StringContent("""
            version: 1
            delimiter: comma
            header_rows: 0
            date:
              column: 1
              format: yyyy-MM-dd
            payee:
              column: 2
            amount:
              shape: signed
              column: 3
            """), "mappingYaml");
        Assert.Equal(HttpStatusCode.OK,
            (await client.PostAsync($"/api/ledgers/{ledger.LedgerId}/ingest/csv/import", csv)).StatusCode);

        await using var db = Db.NewDbContext();
        Assert.Equal(1, await db.TxnHeaders.CountAsync(h => h.OriginatingAccountId == euros.Id));
        Assert.Equal(1, await db.TxnHeaders.CountAsync(h => h.OriginatingAccountId == yen.Id));
    }

    [Fact]
    public async Task An_imported_rows_memo_is_the_imported_accounts_own()
    {
        // A one-split's memo sits on the side that entered it, never the header; an
        // ingested row is entered from the account imported into, which owns it.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(Ofx1BankSingleAccount, accountId: bank.Id, providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        await using var db = Db.NewDbContext();
        var coffee = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.LedgerId == ledger.LedgerId && h.ExternalId == "FITID-COFFEE-1");
        Assert.Null(coffee.Memo);
        Assert.Equal(bank.Id, coffee.OriginatingAccountId);
        var notes = await ledger.LoadNotesAsync(coffee.Id);
        Assert.Equal("COFFEE SHOP 0042", notes.Legs.Single(l => l.Key.AccountId == bank.Id).Value.Memo);
        Assert.All(notes.Legs.Where(l => l.Key.AccountId != bank.Id), l => Assert.True(l.Value.IsEmpty));
        await OriginatingAccountCheck.AssertHoldsAsync(Db, ledger.LedgerId);
    }

    [Fact]
    public async Task Import_dispatches_only_the_requested_provider_account()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Multi-account file; import only the bank block. The card
        // transaction must NOT be persisted.
        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(QfxMultiAccount, accountId: bank.Id, providerAccountId: "999999999:1111111111"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        await using var db = Db.NewDbContext();
        var headers = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledger.LedgerId && h.Origin == "file_import" && h.ProviderKey == "ofx")
            .Select(h => h.ExternalId)
            .ToListAsync();
        Assert.Single(headers);
        Assert.Equal("FITID-BANK-A", headers[0]);
    }

    [Fact]
    public async Task Reimport_dedups_against_existing_ofx_fitid()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // First import.
        var first = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(Ofx1BankSingleAccount, accountId: bank.Id, providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(2, (await first.Content.ReadFromJsonAsync<FileIngestImportResponse>())!.TransactionsForReview);

        // Second import — same file, same FITIDs.
        var second = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(Ofx1BankSingleAccount, accountId: bank.Id, providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        var result = await second.Content.ReadFromJsonAsync<FileIngestImportResponse>();
        Assert.NotNull(result);
        Assert.Equal(0, result!.TransactionsForReview);
        Assert.Equal(2, result.AlreadyKnown);

        // DB end-state: exactly 2 rows, not 4.
        await using var db = Db.NewDbContext();
        var count = await db.TxnHeaders.AsNoTracking()
            .CountAsync(h => h.LedgerId == ledger.LedgerId && h.Origin == "file_import" && h.ProviderKey == "ofx");
        Assert.Equal(2, count);
    }

    [Fact]
    public async Task Import_dedups_against_md_preserved_online_match_fitid_cross_source()
    {
        // Cross-source FITID dedup (the real double-entry bug). An
        // MD-imported ledger preserves OFX state on online_match_fi_id
        // (BANKID) + online_match_fitid (FITID) under a DIFFERENT
        // provider_key. The external_id/provider_key branch alone
        // misses it, so re-importing the same bank's OFX would
        // double-enter the row. The OFX-only online-match OR-branch
        // must recognise it as already-known.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var uncategorized = await ledger.AddBankAccountAsync("seed-counterparty");

        // Seed an MD-imported header carrying the same BANKID +
        // FITID the Ofx1BankSingleAccount fixture's first row uses
        // (BANKID 999999999, FITID FITID-COFFEE-1), under a non-ofx
        // provider_key and is_merged_into = null (a live header).
        await using (var seed = Db.NewDbContext())
        {
            var headerId = Guid.NewGuid();
            var header = TxnHeaderRow.NewIngested(
                headerId, ledger.LedgerId, bank.Id,
                origin: "online_import",
                externalId: "md-coffee-1",          // MD's own id — NOT the OFX FITID
                onlineMatchFitid: "FITID-COFFEE-1", // preserved OFX FITID
                onlineMatchFiId: "999999999");      // preserved OFX BANKID
            header.ProviderKey = "moneydance";      // != "ofx" — the cross-source case
            header.Payee = "COFFEE SHOP";
            header.PostedAt = new DateTime(2026, 1, 5, 0, 0, 0, DateTimeKind.Utc);
            header.IsPending = false;
            header.NeedsReview = false;
            header.IsMergedInto = null;
            seed.TxnHeaders.Add(header);
            seed.TxnLegs.Add(new TxnLegRow
            {
                Id = Guid.NewGuid(), HeaderId = headerId, LedgerId = ledger.LedgerId,
                AccountId = bank.Id, PostingIndex = 0, Amount = -12.34m,
            });
            seed.TxnLegs.Add(new TxnLegRow
            {
                Id = Guid.NewGuid(), HeaderId = headerId, LedgerId = ledger.LedgerId,
                AccountId = uncategorized.Id, PostingIndex = 0, Amount = 12.34m,
            });
            await seed.SaveChangesAsync();
        }
        // Written past every writer: store the presentation as the upgrade's backfill does.
        await ledger.RecomputeAllNotesAsync();

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Import the OFX file: its FITID-COFFEE-1 row matches the
        // seeded MD row by (BANKID, FITID); FITID-PAYROLL-1 is new.
        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(Ofx1BankSingleAccount, accountId: bank.Id, providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        var result = await resp.Content.ReadFromJsonAsync<FileIngestImportResponse>();
        Assert.NotNull(result);
        // The coffee row is deduped against MD's preserved OFX state;
        // only the payroll row is inserted.
        Assert.Equal(1, result!.TransactionsForReview);
        Assert.Equal(1, result.AlreadyKnown);

        // No second coffee header was inserted under the ofx
        // provider_key — the OFX-origin set has exactly the one new
        // payroll row.
        await using var db = Db.NewDbContext();
        var ofxHeaders = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledger.LedgerId && h.ProviderKey == "ofx")
            .Select(h => h.ExternalId)
            .ToListAsync();
        Assert.Equal(new[] { "FITID-PAYROLL-1" }, ofxHeaders);
        // The new row is owned by the account it was imported into (mig 263).
        Assert.Equal(bank.Id, await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledger.LedgerId && h.ProviderKey == "ofx")
            .Select(h => h.OriginatingAccountId)
            .SingleAsync());

        // The coffee FITID exists exactly once across the whole
        // ledger (the seeded MD row) — never double-entered.
        var coffeeCount = await db.TxnHeaders.AsNoTracking()
            .CountAsync(h => h.LedgerId == ledger.LedgerId
                             && h.OnlineMatchFitid == "FITID-COFFEE-1");
        Assert.Equal(1, coffeeCount);
    }

    // -------------------------------------------------------------
    // Tax date (ADR-0116): DTUSER is stored only when it falls on another
    // UTC day than DTPOSTED; DTSETTLE is never a tax date.
    // -------------------------------------------------------------

    /// <summary>One bank row posted midday 2026-01-05 UTC with the given DTUSER. Its
    /// amount has a third decimal, so ingest rounds it and seeds the originals at insert,
    /// which lets a test read the tax date the originals took.</summary>
    private static string BankStatementWithDateUser(string fitId, string dateUser) => $"""
        OFXHEADER:100
        DATA:OFXSGML
        VERSION:102
        SECURITY:NONE
        ENCODING:USASCII
        CHARSET:1252
        COMPRESSION:NONE
        OLDFILEUID:NONE
        NEWFILEUID:NONE

        <OFX>
        <SIGNONMSGSRSV1>
        <SONRS>
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <DTSERVER>20260201120000
        <LANGUAGE>ENG
        </SONRS>
        </SIGNONMSGSRSV1>
        <BANKMSGSRSV1>
        <STMTTRNRS>
        <TRNUID>0
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <STMTRS>
        <CURDEF>USD
        <BANKACCTFROM>
        <BANKID>999999999
        <ACCTID>1234567890
        <ACCTTYPE>CHECKING
        </BANKACCTFROM>
        <BANKTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        <STMTTRN>
        <TRNTYPE>DEBIT
        <DTPOSTED>20260105120000[+0]
        <DTUSER>{dateUser}
        <TRNAMT>-12.345
        <FITID>{fitId}
        <NAME>SAMPLE STORE
        </STMTTRN>
        </BANKTRANLIST>
        </STMTRS>
        </STMTTRNRS>
        </BANKMSGSRSV1>
        </OFX>
        """;

    private async Task<(DateTime PostedAt, DateTime? TransactedAt, TxnHeaderOriginalRow? Original)> ImportBankRowAsync(
        string dateUser)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(BankStatementWithDateUser("FITID-TAX-1", dateUser),
                accountId: bank.Id, providerAccountId: "999999999:1234567890"));
        Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.LedgerId == ledger.LedgerId && h.ExternalId == "FITID-TAX-1");
        var original = await db.TxnHeaderOriginals.AsNoTracking()
            .SingleOrDefaultAsync(o => o.HeaderId == header.Id);
        return (header.PostedAt, header.TransactedAt, original);
    }

    /// <summary>
    /// A DTUSER on the posted UTC day, at another time, is the feed's copy of the
    /// posted date, not a tax date: stored NULL (not entered). Pins the day rule,
    /// not an instant comparison, which would keep it.
    /// </summary>
    [Fact]
    public async Task A_dtuser_on_the_posted_utc_day_is_stored_as_no_tax_date()
    {
        var (posted, transacted, original) = await ImportBankRowAsync("20260105030000[+0]");

        Assert.Equal(new DateTime(2026, 1, 5, 12, 0, 0, DateTimeKind.Utc), posted);
        Assert.Null(transacted);
        Assert.NotNull(original);
        Assert.Null(original.TransactedAt);
    }

    /// <summary>A DTUSER on another UTC day is a tax date and is stored as sent, on the
    /// header and in the originals.</summary>
    [Fact]
    public async Task A_dtuser_on_another_utc_day_is_stored_as_the_tax_date()
    {
        var (_, transacted, original) = await ImportBankRowAsync("20260103120000[+0]");

        var expected = new DateTime(2026, 1, 3, 12, 0, 0, DateTimeKind.Utc);
        Assert.Equal(expected, transacted);
        Assert.NotNull(original);
        Assert.Equal(expected, original.TransactedAt);
    }

    /// <summary>
    /// DTSETTLE is the settlement date; the trade date (DTTRADE, the posted date) is
    /// the tax event, so a late-December trade settling in January stores no tax
    /// date. The settlement date stays in the raw payload.
    /// </summary>
    [Fact]
    public async Task An_investment_settlement_date_is_not_stored_as_a_tax_date()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var statement = OfxInvestmentStatement.Replace(
            "<DTTRADE>20260105", "<DTTRADE>20251230120000[+0]\n<DTSETTLE>20260102120000[+0]",
            StringComparison.Ordinal);
        Assert.Contains("<DTSETTLE>20260102", statement, StringComparison.Ordinal);
        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(statement, accountId: brokerage.Id, providerAccountId: "inv:brokerX:INV-0001"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        await using var db = Db.NewDbContext();
        var buy = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.LedgerId == ledger.LedgerId && h.ExternalId == "INV-FITID-BUY-1");
        Assert.Equal(2025, buy.PostedAt.Year);
        Assert.Null(buy.TransactedAt);
        using var parsed = JsonDocument.Parse(buy.ProviderRawPayload!);
        Assert.Equal(2026, parsed.RootElement.GetProperty("SettlementDate").GetDateTimeOffset().Year);
    }

    // -------------------------------------------------------------
    // Slice 2: Investment (INVSTMTMSGSRSV1) — action mapping +
    // SECLIST CUSIP→ticker + skipped-type warnings.
    // -------------------------------------------------------------

    /// <summary>
    /// OFX investment statement covering one of each supported
    /// transaction type plus two skipped TRANSFERs — one whole-unit
    /// IN, one fractional OUT — with a SECLIST entry resolving the
    /// security's CUSIP to a ticker.
    /// Synthesised — no real account names, FIIDs, or CUSIPs.
    /// </summary>
    private const string OfxInvestmentStatement = """
        OFXHEADER:100
        DATA:OFXSGML
        VERSION:102
        SECURITY:NONE
        ENCODING:USASCII
        CHARSET:1252
        COMPRESSION:NONE
        OLDFILEUID:NONE
        NEWFILEUID:NONE

        <OFX>
        <SIGNONMSGSRSV1>
        <SONRS>
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <DTSERVER>20260201120000
        <LANGUAGE>ENG
        </SONRS>
        </SIGNONMSGSRSV1>
        <INVSTMTMSGSRSV1>
        <INVSTMTTRNRS>
        <TRNUID>0
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <INVSTMTRS>
        <DTASOF>20260131120000
        <CURDEF>USD
        <INVACCTFROM>
        <BROKERID>brokerX
        <ACCTID>INV-0001
        </INVACCTFROM>
        <INVTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        <BUYSTOCK>
        <INVBUY>
        <INVTRAN>
        <FITID>INV-FITID-BUY-1
        <DTTRADE>20260105
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <UNITS>10
        <UNITPRICE>50.00
        <COMMISSION>1.00
        <TOTAL>-501.00
        <SUBACCTSEC>CASH
        <SUBACCTFUND>CASH
        </INVBUY>
        <BUYTYPE>BUY
        </BUYSTOCK>
        <SELLSTOCK>
        <INVSELL>
        <INVTRAN>
        <FITID>INV-FITID-SELL-1
        <DTTRADE>20260110
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <UNITS>5
        <UNITPRICE>55.00
        <TOTAL>275.00
        <SUBACCTSEC>CASH
        <SUBACCTFUND>CASH
        </INVSELL>
        <SELLTYPE>SELL
        </SELLSTOCK>
        <INCOME>
        <INVTRAN>
        <FITID>INV-FITID-DIV-1
        <DTTRADE>20260115
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <INCOMETYPE>DIV
        <TOTAL>3.50
        <SUBACCTSEC>CASH
        <SUBACCTFUND>CASH
        </INCOME>
        <REINVEST>
        <INVTRAN>
        <FITID>INV-FITID-REINV-1
        <DTTRADE>20260120
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <INCOMETYPE>DIV
        <TOTAL>-12.00
        <SUBACCTSEC>CASH
        <UNITS>0.2
        <UNITPRICE>60.00
        </REINVEST>
        <TRANSFER>
        <INVTRAN>
        <FITID>INV-FITID-XFR-1
        <DTTRADE>20260125
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SUBACCTSEC>CASH
        <UNITS>1
        <TFERACTION>IN
        <POSTYPE>LONG
        </TRANSFER>
        <TRANSFER>
        <INVTRAN>
        <FITID>INV-FITID-XFR-2
        <DTTRADE>20260131
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SUBACCTSEC>OTHER
        <UNITS>-0.000876543
        <TFERACTION>OUT
        <POSTYPE>LONG
        </TRANSFER>
        </INVTRANLIST>
        </INVSTMTRS>
        </INVSTMTTRNRS>
        </INVSTMTMSGSRSV1>
        <SECLISTMSGSRSV1>
        <SECLIST>
        <STOCKINFO>
        <SECINFO>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SECNAME>Fake Test Stock
        <TICKER>FAKE
        </SECINFO>
        </STOCKINFO>
        </SECLIST>
        </SECLISTMSGSRSV1>
        </OFX>
        """;

    /// <summary>
    /// A REINVEST whose stated TOTAL does NOT equal units x unit price.
    /// </summary>
    /// <remarks>
    /// A three-decimal unit count at a printed two-decimal price multiplies to a
    /// cent less than the total the statement settles. That is not a broken file — ADR-0073 D1 says the printed
    /// per-share price is rounded and "price x shares need NOT equal the
    /// amount". The shape matters because a REINVEST's cash leg is reported as
    /// ZERO by design (no cash moves), so before mig 228 nothing carried the
    /// total and the editor rebuilt it from the two rounded numbers — landing a
    /// cent out, and persisting that on Accept.
    ///
    /// The existing investment fixture cannot catch this: its reinvest is a
    /// fractional unit count at a whole price whose product IS the total, so an
    /// assertion there passes whether the value was carried or recomputed.
    /// Synthesised — no real account names, FIIDs, or CUSIPs.
    /// </remarks>
    private const string OfxReinvestRoundingStatement = """
        OFXHEADER:100
        DATA:OFXSGML
        VERSION:102
        SECURITY:NONE
        ENCODING:USASCII
        CHARSET:1252
        COMPRESSION:NONE
        OLDFILEUID:NONE
        NEWFILEUID:NONE

        <OFX>
        <SIGNONMSGSRSV1>
        <SONRS>
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <DTSERVER>20260201120000
        <LANGUAGE>ENG
        </SONRS>
        </SIGNONMSGSRSV1>
        <INVSTMTMSGSRSV1>
        <INVSTMTTRNRS>
        <TRNUID>0
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <INVSTMTRS>
        <DTASOF>20260131120000
        <CURDEF>USD
        <INVACCTFROM>
        <BROKERID>brokerX
        <ACCTID>INV-0001
        </INVACCTFROM>
        <INVTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        <REINVEST>
        <INVTRAN>
        <FITID>INV-FITID-REINV-ROUND
        <DTTRADE>20260120
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <INCOMETYPE>DIV
        <TOTAL>-108.47
        <SUBACCTSEC>CASH
        <UNITS>4.321
        <UNITPRICE>25.10
        </REINVEST>
        </INVTRANLIST>
        </INVSTMTRS>
        </INVSTMTTRNRS>
        </INVSTMTMSGSRSV1>
        <SECLISTMSGSRSV1>
        <SECLIST>
        <STOCKINFO>
        <SECINFO>
        <SECID>
        <UNIQUEID>FAKE0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SECNAME>Fake Test Stock
        <TICKER>FAKE
        </SECINFO>
        </STOCKINFO>
        </SECLIST>
        </SECLISTMSGSRSV1>
        </OFX>
        """;

    /// <summary>
    /// An OFX investment statement carrying nothing but an option buy
    /// and an option sell. OfxNet models BUYOPT / SELLOPT as
    /// OfxBuyInvestment / OfxSellInvestment subclasses, so before the
    /// classifier declined them explicitly these imported as a plain
    /// buy and a plain sell — an options contract entering the ledger
    /// as a share position, silently, while CLOSUREOPT warned.
    /// Synthesised — no real account names, FIIDs, or CUSIPs.
    /// </summary>
    private const string OfxOptionsStatement = """
        OFXHEADER:100
        DATA:OFXSGML
        VERSION:102
        SECURITY:NONE
        ENCODING:USASCII
        CHARSET:1252
        COMPRESSION:NONE
        OLDFILEUID:NONE
        NEWFILEUID:NONE

        <OFX>
        <SIGNONMSGSRSV1>
        <SONRS>
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <DTSERVER>20260201120000
        <LANGUAGE>ENG
        </SONRS>
        </SIGNONMSGSRSV1>
        <INVSTMTMSGSRSV1>
        <INVSTMTTRNRS>
        <TRNUID>1
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <INVSTMTRS>
        <DTASOF>20260201120000
        <CURDEF>USD
        <INVACCTFROM>
        <BROKERID>fake.example
        <ACCTID>FAKE-OPT-1
        </INVACCTFROM>
        <INVTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        <BUYOPT>
        <INVBUY>
        <INVTRAN>
        <FITID>INV-FITID-BUYOPT-1
        <DTTRADE>20260112
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0002
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <UNITS>2
        <UNITPRICE>3.50
        <TOTAL>-700.00
        <SUBACCTSEC>CASH
        <SUBACCTFUND>CASH
        </INVBUY>
        <OPTBUYTYPE>BUYTOOPEN
        <SHPERCTRCT>100
        </BUYOPT>
        <SELLOPT>
        <INVSELL>
        <INVTRAN>
        <FITID>INV-FITID-SELLOPT-1
        <DTTRADE>20260118
        </INVTRAN>
        <SECID>
        <UNIQUEID>FAKE0002
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <UNITS>-1
        <UNITPRICE>2.25
        <TOTAL>225.00
        <SUBACCTSEC>CASH
        <SUBACCTFUND>CASH
        </INVSELL>
        <OPTSELLTYPE>SELLTOCLOSE
        <SHPERCTRCT>100
        <SECURED>COVERED
        </SELLOPT>
        </INVTRANLIST>
        </INVSTMTRS>
        </INVSTMTTRNRS>
        </INVSTMTMSGSRSV1>
        <SECLISTMSGSRSV1>
        <SECLIST>
        <OPTINFO>
        <SECINFO>
        <SECID>
        <UNIQUEID>FAKE0002
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SECNAME>Fake Test Option
        <TICKER>FAKEOPT
        </SECINFO>
        <OPTTYPE>CALL
        <STRIKEPRICE>55.00
        <DTEXPIRE>20260320
        <SHPERCTRCT>100
        </OPTINFO>
        </SECLIST>
        </SECLISTMSGSRSV1>
        </OFX>
        """;

    [Fact]
    public async Task Malformed_aggregate_is_rejected_as_bad_input_not_a_500()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Derived from the good fixture rather than written out again, so
        // the two cannot drift into testing different files. SECURED is
        // required on SELLOPT; without it the file is malformed.
        var malformed = OfxOptionsStatement.Replace(
            "<SECURED>COVERED\n", string.Empty, StringComparison.Ordinal);
        Assert.NotEqual(OfxOptionsStatement, malformed);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/preview",
            FileUpload(malformed));

        // 500 before the enumeration was guarded: OfxNet raises its
        // missing-element errors lazily, inside GetStatements(), and the
        // parse guard only covered Load. The user got a trace id and no
        // way to learn which row was wrong.
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
    }

    [Fact]
    public async Task Option_rows_are_skipped_with_a_warning_not_imported_as_shares()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/preview",
            FileUpload(OfxOptionsStatement));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        var preview = await resp.Content.ReadFromJsonAsync<FileIngestPreviewResponse>();
        Assert.NotNull(preview);
        var account = Assert.Single(preview!.Accounts);

        // Nothing imports. Before the classifier declined these ahead of
        // its buy/sell arms the same file produced two transactions, and
        // the count is the assertion that catches a regression: put the
        // BUYOPT arm back below OfxBuyInvestment and this reads 2.
        Assert.Equal(0, account.TransactionCount);

        var warnings = preview.Errors
            .Where(e => e.Code == "ofx_investment_type_unsupported")
            .Select(e => e.Message)
            .ToList();
        Assert.Equal(2, warnings.Count);
        Assert.Contains(
            "OFX BUYOPT row skipped (FAKEOPT, 2 units, 2026-01-12). "
                + "Options are outside the ADR-0027 action catalog.",
            warnings);
        Assert.Contains(
            "OFX SELLOPT row skipped (FAKEOPT, -1 units, 2026-01-18). "
                + "Options are outside the ADR-0027 action catalog.",
            warnings);
    }

    [Fact]
    public async Task Preview_surfaces_investment_block_with_supported_count()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/preview",
            FileUpload(OfxInvestmentStatement));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        var preview = await resp.Content.ReadFromJsonAsync<FileIngestPreviewResponse>();
        Assert.NotNull(preview);
        var inv = Assert.Single(preview!.Accounts);
        Assert.Equal("investment", inv.AccountType);
        Assert.Equal("inv:brokerX:INV-0001", inv.ProviderAccountId);
        // 4 supported (BUY/SELL/INCOME/REINVEST) + 0 INVBANKTRAN + 0
        // skipped (both TRANSFERs warn but aren't counted toward import).
        Assert.Equal(4, inv.TransactionCount);
        // TRANSFER surfaces as a warning so the user knows it was
        // skipped — slice 2 does not yet support share-only moves.
        var warnings = preview.Errors
            .Where(e => e.Code == "ofx_investment_type_unsupported")
            .Select(e => e.Message)
            .ToList();
        Assert.Equal(2, warnings.Count);

        // The warning has to let the user find the row on their own
        // statement, so it carries the wire tag + direction, the
        // resolved ticker, the units and the trade date — and NOT the
        // OfxNet class name or the FITID (see DescribeUnsupported).
        Assert.Contains(
            "OFX TRANSFER (IN) row skipped (FAKE, 1 units, 2026-01-25). "
                + "Share-only moves aren't imported in this slice.",
            warnings);
        // Fractional units keep full 12dp precision without trailing
        // zeros — a residual sweep of a tiny fraction of a share would
        // otherwise round to zero units and leave the user nothing to
        // find the row by.
        Assert.Contains(
            "OFX TRANSFER (OUT) row skipped (FAKE, -0.000876543 units, 2026-01-31). "
                + "Share-only moves aren't imported in this slice.",
            warnings);
        Assert.DoesNotContain(warnings, m => m.Contains("OfxTransfer", StringComparison.Ordinal));
        Assert.DoesNotContain(warnings, m => m.Contains("INV-FITID-XFR", StringComparison.Ordinal));
    }

    /// <summary>
    /// The reinvest's stated TOTAL is carried, not recomputed from the two
    /// rounded numbers beside it.
    /// </summary>
    /// <remarks>
    /// This is the assertion the older reinvest coverage could not make. There
    /// the file's units times price equal its total exactly, so a recomputed value
    /// and a carried one are indistinguishable. Here units times the printed price
    /// round to a cent below what the statement settles — so the settled figure
    /// can ONLY have come from TOTAL.
    ///
    /// A REINVEST's cash leg stays 0: no cash moves, and reporting the total as
    /// a movement walks the balance down on every reinvest. That is exactly why
    /// the figure needs its own carrier.
    /// </remarks>
    [Fact]
    public async Task Import_carries_the_reinvest_total_when_it_differs_from_shares_times_price()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(OfxReinvestRoundingStatement, accountId: brokerage.Id,
                providerAccountId: "inv:brokerX:INV-0001"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.LedgerId == ledger.LedgerId
                && h.ExternalId == "INV-FITID-REINV-ROUND");

        Assert.Equal(4.321m, header.IngestShares);
        Assert.Equal(25.10m, header.IngestUnitPrice);
        // Units times price rounds to a cent below TOTAL; the statement's figure wins.
        Assert.Equal(108.47m, header.IngestAmount);
        Assert.NotEqual(
            decimal.Round(4.321m * 25.10m, 2),
            header.IngestAmount);

        // The parsed record is kept so the NEXT field we discover we needed is
        // recoverable — the reason this cent could not be repaired retroactively
        // is that the payload was null and the original TOTAL was simply gone.
        //
        // Asserting on Total and Units specifically: a payload that merely
        // EXISTS proves nothing, because the way this degrades is by losing
        // fields rather than by failing. System.Text.Json serializes the
        // declared type, so a value handed over as its abstract OFX base would
        // serialize to the base properties alone — dropping exactly these.
        // (The helper's parameter is `object`, which makes STJ use the runtime
        // type, so that particular route is closed; this asserts the OUTCOME,
        // which holds however the serialization is later rewired.)
        Assert.NotNull(header.ProviderRawPayload);
        using var parsed = JsonDocument.Parse(header.ProviderRawPayload!);
        Assert.Equal(
            -108.47m,
            parsed.RootElement.GetProperty("Total").GetDecimal());
        Assert.Equal(4.321m, parsed.RootElement.GetProperty("Units").GetDecimal());
    }

    /// <summary>
    /// Re-importing the same file REPAIRS a row that predates a carrier.
    /// </summary>
    /// <remarks>
    /// A file path that counts a known FITID and <c>continue</c>s without writing
    /// anything means a carrier added after a row was first imported can never
    /// reach it. Mig 228's <c>ingest_amount</c> is such a carrier: without it the
    /// editor rebuilds a REINVEST's total from shares x price and can land a cent
    /// out, and the obvious repair, re-importing the file, must not report a dedup
    /// and change nothing.
    ///
    /// The NULL here simulates exactly that row: imported before the column
    /// existed, so the migration left it empty with nothing to backfill from.
    /// </remarks>
    [Fact]
    public async Task Reimport_backfills_carriers_the_stored_row_is_missing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        async Task<FileIngestImportResponse> ImportAsync()
        {
            var r = await client.PostAsync(
                $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
                FileUpload(OfxReinvestRoundingStatement, accountId: brokerage.Id,
                    providerAccountId: "inv:brokerX:INV-0001"));
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            return (await r.Content.ReadFromJsonAsync<FileIngestImportResponse>())!;
        }

        var first = await ImportAsync();
        Assert.Equal(1, first.TransactionsForReview);

        // Age the row back to how a pre-228 import left it.
        await using (var db = Db.NewDbContext())
        {
            // LEDGER-SCOPED, as the product's own writes are: the FITID is only
            // unique within a ledger.
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE txn_headers SET ingest_amount = NULL, provider_raw_payload = NULL WHERE external_id = 'INV-FITID-REINV-ROUND' AND ledger_id = {ledger.LedgerId}");
        }

        var second = await ImportAsync();
        // Still deduped — this does not create a second row.
        Assert.Equal(0, second.TransactionsForReview);
        Assert.Equal(1, second.AlreadyKnown);

        await using (var db = Db.NewDbContext())
        {
            var rows = await db.TxnHeaders.AsNoTracking()
                .Where(h => h.LedgerId == ledger.LedgerId
                    && h.ExternalId == "INV-FITID-REINV-ROUND")
                .ToListAsync();
            var header = Assert.Single(rows);
            // …and the carriers it was missing are now filled from the file.
            Assert.Equal(108.47m, header.IngestAmount);
            Assert.NotNull(header.ProviderRawPayload);
        }
    }

    /// <summary>
    /// A hint an editor pre-fills from, arriving on an existing row through a re-import, is a change
    /// to what that editor loads (ADR-0125 D6, background bump): the row's version moves once, and
    /// a re-import that finds every hint already stored changes nothing.
    /// </summary>
    [Fact]
    public async Task Reimport_that_backfills_a_hint_bumps_the_row_once_and_a_further_reimport_bumps_none()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        async Task ImportAsync()
        {
            var r = await client.PostAsync(
                $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
                FileUpload(OfxReinvestRoundingStatement, accountId: brokerage.Id,
                    providerAccountId: "inv:brokerX:INV-0001"));
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        }
        async Task<long> VersionAsync()
        {
            await using var db = Db.NewDbContext();
            return await db.TxnHeaders.AsNoTracking()
                .Where(h => h.LedgerId == ledger.LedgerId && h.ExternalId == "INV-FITID-REINV-ROUND")
                .Select(h => h.Version).SingleAsync();
        }

        await ImportAsync();
        await using (var db = Db.NewDbContext())
            await db.TxnHeaders
                .Where(h => h.LedgerId == ledger.LedgerId && h.ExternalId == "INV-FITID-REINV-ROUND")
                .ExecuteUpdateAsync(s => s.SetProperty(h => h.IngestAmount, (decimal?)null));
        var opened = await VersionAsync();

        await ImportAsync();
        Assert.Equal(opened + 1, await VersionAsync());

        await ImportAsync();
        Assert.Equal(opened + 1, await VersionAsync());
    }

    /// <summary>A re-import never overwrites a carrier that already holds a
    /// value — once captured it is an archive, and a person may have a reason
    /// for what is stored.</summary>
    [Fact]
    public async Task Reimport_does_not_overwrite_a_carrier_that_is_already_set()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var content = FileUpload(OfxReinvestRoundingStatement, accountId: brokerage.Id,
            providerAccountId: "inv:brokerX:INV-0001");
        Assert.Equal(HttpStatusCode.OK,
            (await client.PostAsync(
                $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import", content)).StatusCode);

        await using (var db = Db.NewDbContext())
        {
            // Ledger-scoped, as above.
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE txn_headers SET ingest_amount = 999.99 WHERE external_id = 'INV-FITID-REINV-ROUND' AND ledger_id = {ledger.LedgerId}");
        }

        Assert.Equal(HttpStatusCode.OK,
            (await client.PostAsync(
                $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
                FileUpload(OfxReinvestRoundingStatement, accountId: brokerage.Id,
                    providerAccountId: "inv:brokerX:INV-0001"))).StatusCode);

        await using (var db = Db.NewDbContext())
        {
            var header = await db.TxnHeaders.AsNoTracking()
                .SingleAsync(h => h.LedgerId == ledger.LedgerId
                    && h.ExternalId == "INV-FITID-REINV-ROUND");
            Assert.Equal(999.99m, header.IngestAmount);
        }
    }

    [Fact]
    public async Task Import_persists_investment_actions_with_ticker_hints()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(OfxInvestmentStatement, accountId: brokerage.Id, providerAccountId: "inv:brokerX:INV-0001"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        var result = await resp.Content.ReadFromJsonAsync<FileIngestImportResponse>();
        Assert.NotNull(result);
        Assert.Equal(4, result!.TransactionsForReview);
        // TRANSFER stays in the Errors list (warning, not failure).
        Assert.Contains(result.Errors, e => e.Code == "ofx_investment_type_unsupported");

        await using var db = Db.NewDbContext();
        var headers = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledger.LedgerId && h.ProviderKey == "ofx")
            .OrderBy(h => h.PostedAt)
            .ToListAsync();
        Assert.Equal(4, headers.Count);

        // Per-row classification: action hint persisted on every
        // supported row.
        var actionsByFit = headers.ToDictionary(h => h.ExternalId!, h => h.IngestActionHint);
        Assert.Equal("buy",                actionsByFit["INV-FITID-BUY-1"]);
        Assert.Equal("sell",               actionsByFit["INV-FITID-SELL-1"]);
        Assert.Equal("dividend_cash",      actionsByFit["INV-FITID-DIV-1"]);
        Assert.Equal("dividend_reinvest",  actionsByFit["INV-FITID-REINV-1"]);

        // No provider_security_mapping was pre-populated, so the
        // resolved view's LEFT JOIN against provider_security_mappings
        // (ADR-0038, mig 115) returns null for every leg of every row.
        // The editor's Phase 3d upgrade flow lets the user create
        // the mapping at first-use.
        await using (var rv = Db.NewDbContext())
        {
            var resolvedIds = await rv.ResolvedTransactions.AsNoTracking()
                .Where(r => headers.Select(h => h.Id).Contains(r.HeaderId))
                .Select(r => r.IngestSecurityId)
                .ToListAsync();
            Assert.NotEmpty(resolvedIds);
            Assert.All(resolvedIds, id => Assert.Null(id));
        }

        // Mig 113: investment-row prefill carriers populated from
        // the OFX wire. The fixture's BUYSTOCK carries UNITS,
        // UNITPRICE and a COMMISSION → ingest_fee is the commission.
        // SELLSTOCK carries UNITS and UNITPRICE but no fees →
        // ingest_fee = null (zero collapses to null per ExtractFee).
        // INCOME has no shares (cash-only) → all three null.
        // REINVEST carries UNITS and UNITPRICE, no fees → fees null.
        var buy = headers.Single(h => h.ExternalId == "INV-FITID-BUY-1");
        Assert.Equal(10m, buy.IngestShares);
        Assert.Equal(50m, buy.IngestUnitPrice);
        Assert.Equal(1m,  buy.IngestFee);

        var sell = headers.Single(h => h.ExternalId == "INV-FITID-SELL-1");
        Assert.Equal(5m,  sell.IngestShares);
        Assert.Equal(55m, sell.IngestUnitPrice);
        Assert.Null(sell.IngestFee);

        var dividend = headers.Single(h => h.ExternalId == "INV-FITID-DIV-1");
        Assert.Null(dividend.IngestShares);
        Assert.Null(dividend.IngestUnitPrice);
        Assert.Null(dividend.IngestFee);

        var reinvest = headers.Single(h => h.ExternalId == "INV-FITID-REINV-1");
        Assert.Equal(0.2m, reinvest.IngestShares);
        Assert.Equal(60m,  reinvest.IngestUnitPrice);
        Assert.Null(reinvest.IngestFee);
        // Mig 228: the file's TOTAL, carried as a magnitude. Here it happens to
        // equal units x price, so this alone cannot prove it was CARRIED rather
        // than recomputed — Import_carries_the_reinvest_total_when_it_differs
        // below is the assertion that can.
        Assert.Equal(12m, reinvest.IngestAmount);
        // A cash dividend's own amount already is its total; nothing to carry.
        Assert.Null(dividend.IngestAmount);

        // OFX REINVEST is a net-zero cash event on the brokerage:
        // the dividend income IS the buy funding; no cash actually
        // lands in or leaves the account. The bank-shape leg's
        // amount must be 0 (NOT the OFX wire's `Total`, which is the
        // dividend's dollar value with a misleading negative sign).
        // Otherwise the user's running cash balance walks down by
        // the dividend on every reinvest, which is wrong. The
        // editor takes the buy's magnitude from `IngestAmount` — the
        // total the file stated (mig 228) — falling back to
        // `IngestShares * IngestUnitPrice` only for rows that carry
        // none, since those two rounded numbers need not multiply to
        // the settled total (ADR-0073 D1);
        // income + buy legs net to zero on the brokerage cash side
        // per ADR-0028 — matching this bank-shape contract.
        var reinvestLegs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == reinvest.Id)
            .ToListAsync();
        Assert.NotEmpty(reinvestLegs);
        Assert.All(reinvestLegs, l => Assert.Equal(0m, l.Amount));

        // Mig 114: the SECLIST-resolved ticker is persisted on every
        // security-bearing row. The fixture's SECLIST maps CUSIP
        // FAKE0001 → ticker FAKE, so every supported row carries
        // "FAKE" — feeds the SPA's Accept-time
        // provider_security_mapping record.
        Assert.All(headers, h => Assert.Equal("FAKE", h.IngestSecurityTickerHint));
    }

    [Fact]
    public async Task Upserting_a_provider_security_mapping_resolves_ingest_security_id_on_already_imported_rows()
    {
        // A user's "accept one FAKE row, every other FAKE row's
        // picker stays empty" scenario. Mig 114 persists the ticker
        // hint at ingest; ADR-0038 / mig 115 has resolved_transactions
        // LEFT JOIN provider_security_mappings on it — recording a
        // mapping makes the resolved id appear on every matching row
        // on the next read, with no backfill anywhere in the code.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Import 4 OFX investment rows; all reference the same
        // CUSIP, all map to ticker "FAKE" via SECLIST. No mapping
        // pre-populated, so the view returns null for ingest_security_id
        // on every leg of every row.
        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(OfxInvestmentStatement,
                accountId: brokerage.Id,
                providerAccountId: "inv:brokerX:INV-0001"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        List<Guid> headerIds;
        await using (var db = Db.NewDbContext())
        {
            headerIds = await db.TxnHeaders.AsNoTracking()
                .Where(h => h.LedgerId == ledger.LedgerId
                            && h.ProviderKey == "ofx"
                            && h.IngestSecurityTickerHint == "FAKE")
                .Select(h => h.Id)
                .ToListAsync();
            Assert.Equal(4, headerIds.Count);

            var preResolution = await db.ResolvedTransactions.AsNoTracking()
                .Where(r => headerIds.Contains(r.HeaderId))
                .Select(r => r.IngestSecurityId)
                .ToListAsync();
            Assert.NotEmpty(preResolution);
            Assert.All(preResolution, id => Assert.Null(id));
        }

        // Simulate the user accepting the first row's editor flow —
        // they pick a security in the typeahead and the
        // InvestmentTransactionsEndpoint forwards the
        // ProviderSecurityHint to UpsertAsync.
        var securityId = await ledger.AddSecurityAsync("Fake Test Stock", ticker: "FAKE");
        await using (var ctx = Db.NewDbContext())
        {
            var repo = new Coffer.Api.Db.Repositories.ProviderSecurityMappingsRepository(ctx, TimeProvider.System);
            await repo.UpsertAsync(
                ledger.LedgerId,
                providerKey: "ofx",
                providerSecurityId: "FAKE",
                securityId: securityId,
                createdByUserId: null);
        }

        // The mapping now exists; the view's JOIN resolves it on the
        // next read for every header carrying the matching ticker
        // hint — no backfill needed, including for the four rows the
        // user hasn't opened yet.
        await using (var db = Db.NewDbContext())
        {
            var postResolution = await db.ResolvedTransactions.AsNoTracking()
                .Where(r => headerIds.Contains(r.HeaderId))
                .Select(r => r.IngestSecurityId)
                .ToListAsync();
            Assert.NotEmpty(postResolution);
            Assert.All(postResolution, id => Assert.Equal(securityId, id));
        }
    }

    [Fact]
    public async Task Import_resolves_seclist_ticker_against_existing_provider_mapping()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        // Pre-populate a (provider_key='ofx', provider_security_id='FAKE') →
        // security_id mapping so the SECLIST resolver's ticker hint
        // lands on a real Coffer security at insert time.
        var securityId = await ledger.AddSecurityAsync("Fake Test Stock", ticker: "FAKE");
        await using (var db = Db.NewDbContext())
        {
            db.ProviderSecurityMappings.Add(new Coffer.Api.Db.Entities.ProviderSecurityMappingRow
            {
                Id = Guid.NewGuid(),
                LedgerId = ledger.LedgerId,
                ProviderKey = "ofx",
                ProviderSecurityId = "FAKE",
                SecurityId = securityId,
                CreatedAt = DateTime.UtcNow,
            });
            await db.SaveChangesAsync();
        }

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(OfxInvestmentStatement, accountId: brokerage.Id, providerAccountId: "inv:brokerX:INV-0001"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        await using var verify = Db.NewDbContext();
        var headerIds = await verify.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledger.LedgerId && h.ProviderKey == "ofx")
            .Select(h => h.Id)
            .ToListAsync();
        // With the mapping in place, the SECLIST resolver lifts
        // CUSIP `FAKE0001` to ticker `FAKE`; the resolved view's
        // JOIN against provider_security_mappings (ADR-0038)
        // returns `securityId` for every leg of every row.
        var resolvedIds = await verify.ResolvedTransactions.AsNoTracking()
            .Where(r => headerIds.Contains(r.HeaderId))
            .Select(r => r.IngestSecurityId)
            .ToListAsync();
        Assert.NotEmpty(resolvedIds);
        Assert.All(resolvedIds, id => Assert.Equal(securityId, id));
    }

    [Fact]
    public async Task Import_422s_when_account_does_not_belong_to_ledger()
    {
        var alice = await SyntheticLedger.CreateAsync(Db);
        var bob = await SyntheticLedger.CreateAsync(Db);
        var bobAccount = await bob.AddBankAccountAsync("bobs-checking");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, alice);

        // alice's session uploading a file targeted at bob's account.
        var resp = await client.PostAsync(
            $"/api/ledgers/{alice.LedgerId}/ingest/ofx/import",
            FileUpload(Ofx1BankSingleAccount, accountId: bobAccount.Id, providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
    }
    /// <summary>
    /// An unreviewed row split across several categories counts ONCE toward the
    /// account's review count.
    /// </summary>
    /// <remarks>
    /// The count reads the register's legs, one per posting, and counts entries.
    /// Splitting a row before approving it puts several legs on the same account,
    /// which that register shows as one split entry, so a per-leg count would report
    /// one transaction as several — visible in the dot's tooltip and aria-label, which
    /// say "N transactions to review".
    ///
    /// Reached the way a person reaches it: import, then split without
    /// approving. A PATCH that carries postings but no Approve leaves
    /// needs_review standing.
    /// </remarks>
    [Fact]
    public async Task An_unreviewed_row_split_across_categories_counts_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Checking");
        var groceries = await ledger.AddCategoryAsync("Groceries");
        var household = await ledger.AddCategoryAsync("Household");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(Ofx1BankSingleAccount, accountId: checking.Id,
                providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        Guid headerId;
        await using (var db = Db.NewDbContext())
        {
            headerId = (await db.TxnHeaders.AsNoTracking()
                .SingleAsync(h => h.LedgerId == ledger.LedgerId
                    && h.ExternalId == "FITID-COFFEE-1")).Id;
        }

        var before = await ReviewCountAsync(client, ledger, checking.Id);

        // Split the coffee debit in two, WITHOUT approving: two legs on Checking.
        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/transactions/{headerId}",
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = checking.Id,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            CounterpartyAccountId = groceries.Id, Amount = -10.00m,
                        },
                        new TransactionPosting
                        {
                            CounterpartyAccountId = household.Id, Amount = -2.34m,
                        },
                    },
                },
            });
        Assert.True(patch.StatusCode is HttpStatusCode.OK or HttpStatusCode.NoContent,
            $"expected 2xx, got {(int)patch.StatusCode}: "
            + await patch.Content.ReadAsStringAsync());

        await using (var db = Db.NewDbContext())
        {
            // The premise: the split really did land two legs on this account,
            // and the row really is still awaiting review.
            var legs = await db.TxnLegs.AsNoTracking()
                .CountAsync(l => l.HeaderId == headerId && l.AccountId == checking.Id);
            Assert.Equal(2, legs);
            var header = await db.TxnHeaders.AsNoTracking()
                .SingleAsync(h => h.Id == headerId);
            Assert.True(header.NeedsReview);
        }

        // Still one transaction to review, not two.
        Assert.Equal(before, await ReviewCountAsync(client, ledger, checking.Id));
    }

    /// <summary>
    /// A row awaiting review whose split puts two lines on one other real account counts
    /// once on its own account and twice on that one: that register shows each line as
    /// an entry of its own, and the count counts entries as the register shows them.
    /// </summary>
    [Fact]
    public async Task An_unreviewed_split_onto_one_other_account_counts_each_of_its_entries_there()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var accountA = await ledger.AddBankAccountAsync("Account A");
        var accountB = await ledger.AddBankAccountAsync("Account B");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            FileUpload(Ofx1BankSingleAccount, accountId: accountA.Id,
                providerAccountId: "999999999:1234567890"));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        Guid headerId;
        await using (var db = Db.NewDbContext())
        {
            headerId = (await db.TxnHeaders.AsNoTracking()
                .SingleAsync(h => h.LedgerId == ledger.LedgerId
                    && h.ExternalId == "FITID-COFFEE-1")).Id;
        }
        var beforeOnA = await ReviewCountAsync(client, ledger, accountA.Id);
        Assert.Equal(0, await ReviewCountAsync(client, ledger, accountB.Id));

        // Split the debit in two, both lines to Account B, WITHOUT approving.
        const decimal LineOne = -10.00m, LineTwo = -2.34m;
        var patch = await client.PatchAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/transactions/{headerId}",
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = accountA.Id,
                    Items = new[]
                    {
                        new TransactionPosting { CounterpartyAccountId = accountB.Id, Amount = LineOne },
                        new TransactionPosting { CounterpartyAccountId = accountB.Id, Amount = LineTwo },
                    },
                },
            });
        Assert.True(patch.IsSuccessStatusCode,
            $"expected 2xx, got {(int)patch.StatusCode}: " + await patch.Content.ReadAsStringAsync());

        // The premise: two legs on Account B, and the row still awaits review.
        await using (var db = Db.NewDbContext())
        {
            Assert.Equal(2, await db.TxnLegs.AsNoTracking()
                .CountAsync(l => l.HeaderId == headerId && l.AccountId == accountB.Id));
            Assert.True((await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == headerId)).NeedsReview);
        }

        // One split entry on its own account; one entry per line on the other.
        Assert.Equal(beforeOnA, await ReviewCountAsync(client, ledger, accountA.Id));
        Assert.Equal(2, await ReviewCountAsync(client, ledger, accountB.Id));
        using var counts = JsonDocument.Parse(await client.GetStringAsync(
            $"/api/ledgers/{ledger.LedgerId}/transactions/status-counts?account_id={accountB.Id}"));
        Assert.Equal(2, counts.RootElement.GetProperty("needsReview").GetInt32());
    }

    /// <summary>
    /// Every account's review count comes from one statement, however many accounts have
    /// rows to review: the count is part of the account listing's own read, not one read
    /// per account.
    /// </summary>
    [Fact]
    public async Task The_accounts_listing_reads_every_review_count_in_one_statement()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var accountA = await ledger.AddBankAccountAsync("Account A");
        var accountB = await ledger.AddBankAccountAsync("Account B");

        var capture = new ExplainCapture
        {
            Selects = sql => sql.Contains("resolved_transactions", StringComparison.Ordinal),
        };
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithServices(capture.Register);
        using var client = await AuthedClientAsync(factory, ledger);

        foreach (var (account, number) in new[] { (accountA, "1234567890"), (accountB, "1234567891") })
        {
            var resp = await client.PostAsync(
                $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
                FileUpload(Ofx1BankSingleAccount.Replace("<ACCTID>1234567890", $"<ACCTID>{number}", StringComparison.Ordinal),
                    accountId: account.Id, providerAccountId: $"999999999:{number}"));
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }

        capture.Enabled = true;
        var accounts = await client.GetFromJsonAsync<List<JsonElement>>(
            $"/api/ledgers/{ledger.LedgerId}/accounts?includeInactive=true");
        capture.Enabled = false;
        var statements = capture.Drain();
        foreach (var (sql, plan) in statements)
            Output.WriteLine(sql + Environment.NewLine + plan);

        // The premise: more than one account has a count, so a read per account would show.
        Assert.True(accounts!.Count(a => a.GetProperty("needsReviewCount").GetInt32() > 0) >= 2);
        Assert.Single(statements);
        Assert.Contains("FROM accounts", statements[0].Sql, StringComparison.Ordinal);
    }

    /// <summary>The review count the sidebar dot reads, for one account.</summary>
    private static async Task<int> ReviewCountAsync(
        HttpClient client, SyntheticLedger ledger, Guid accountId)
    {
        var accounts = await client.GetFromJsonAsync<List<JsonElement>>(
            $"/api/ledgers/{ledger.LedgerId}/accounts");
        return accounts!
            .Single(a => a.GetProperty("id").GetGuid() == accountId)
            .GetProperty("needsReviewCount").GetInt32();
    }

}

