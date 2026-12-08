using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Guard;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

using static Coffer.Api.Tests.Integration.Infra.BalanceEffects;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// Each writer of a transaction's money, driven once through the path the app or a
/// connected app uses, with its balance guard held to the whole ledger (ADR-0119,
/// <see cref="BalanceEffects"/>): every cell outside the writer's declaration is unchanged,
/// and every cell inside it is what the declaration says. The writers whose shapes need a
/// rig of their own are named where that rig lives (the category-amounts repair, the
/// transfer re-plan, the promotion on clear and the stray-mark repair); the guard's catalog
/// holds every writer to at least one such test.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BalanceGuardWriterTests : DatabaseTest
{
    public BalanceGuardWriterTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Day = new(2026, 4, 10, 0, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task Every_bank_writer_changes_only_what_it_declares()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var checking = await ledger.AddBankAccountAsync("Account A");
        var savings = await ledger.AddBankAccountAsync("Account B");
        var categoryA = await ledger.AddCategoryAsync("Category A");
        var categoryB = await ledger.AddCategoryAsync("Category B");
        var categoryC = await ledger.AddCategoryAsync("Category C");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        var url = $"/api/ledgers/{ledger.LedgerId}/transactions";
        var id = ledger.LedgerId;

        var row = await AssertBalanceEffectAsync(id, BalanceWriter.Create, () => CreateAsync(client, url, new CreateTransactionRequest
        {
            PostedAt = Day, Payee = "Payee A", SourceAccountId = checking.Id,
            Postings = [new TransactionPosting { CounterpartyAccountId = categoryA.Id, Amount = -9m }],
        }));
        // Cleared first, so every later edit of the row must keep its line cleared.
        await AssertBalanceEffectAsync(id, BalanceWriter.ReconStatusSet, async () => await ReachesAsync(
            await client.PutAsJsonAsync($"{url}/{row}/recon-status", new SetReconStatusRequest { Status = "cleared", AccountId = checking.Id })));
        var leg = await LegAsync(row, checking.Id);
        await AssertBalanceEffectAsync(id, BalanceWriter.BankPatch, async () => await ReachesAsync(await client.PatchAsJsonAsync($"{url}/{row}", new
        {
            payee = "Payee B",
            postedAt = Day.AddDays(1),
            postings = new { sourceAccountId = checking.Id, items = new[] { new { legId = leg, counterpartyAccountId = categoryA.Id, amount = -10m } } },
        })));
        await AssertBalanceEffectAsync(id, BalanceWriter.Recategorize, async () =>
        {
            await using var db = Db.NewRequestDbContextAsUser(ledger.UserId);
            var r = await McpWriteTools.SetTransactionCategory(McpTestGuard.Writable(), new TransactionsRepository(db, TimeProvider.System), id, [row], categoryB.Id);
            Assert.True(r.Recategorized == 1, "rejected: " + string.Join(", ", r.Rejects.Select(x => x.Reason)));
        });

        var split = await CreateAsync(client, url, new CreateTransactionRequest
        {
            PostedAt = Day, Payee = "Payee C", SourceAccountId = checking.Id,
            Postings =
            [
                new TransactionPosting { CounterpartyAccountId = categoryA.Id, Amount = -5m },
                new TransactionPosting { CounterpartyAccountId = categoryB.Id, Amount = -4m },
            ],
        });
        await AssertBalanceEffectAsync(id, BalanceWriter.SplitPostingRecategorize, async () =>
        {
            await using var db = Db.NewRequestDbContextAsUser(ledger.UserId);
            var r = await McpWriteTools.SetSplitPostingCategory(McpTestGuard.Writable(), new TransactionsRepository(db, TimeProvider.System), id, [split], categoryA.Id, categoryC.Id);
            Assert.True(r.Moved == 1, "rejected: " + string.Join(", ", r.Rejects.Select(x => x.Reason)));
        });

        // A row on the account the selection leaves out, uncleared, which the bulk must not reach.
        await CreateAsync(client, url, new CreateTransactionRequest
        {
            PostedAt = Day, Payee = "Payee E", SourceAccountId = checking.Id,
            Postings = [new TransactionPosting { CounterpartyAccountId = categoryA.Id, Amount = -2m }],
        });
        await AssertBalanceEffectAsync(id, BalanceWriter.BulkReconStatus, async () => await ReachesAsync(
            await client.PostAsJsonAsync($"{url}/bulk-recon-status", new { selection = Explicit(checking.Id, row, split), status = "cleared", accountId = checking.Id })));
        await AssertBalanceEffectAsync(id, BalanceWriter.BulkMove, async () => await ReachesAsync(
            await client.PostAsJsonAsync($"{url}/bulk-move-account", new { selection = Explicit(checking.Id, split), targetAccountId = savings.Id })));

        // A manual row and a statement of two rows: one folds into the manual row, the
        // other is deleted (hidden, being imported), brought back, and undone with its import.
        var winner = await CreateAsync(client, url, new CreateTransactionRequest
        {
            PostedAt = Day, Payee = "Payee D", SourceAccountId = checking.Id,
            Postings = [new TransactionPosting { CounterpartyAccountId = categoryA.Id, Amount = -9m }],
        });
        var (operation, rows) = await ImportAsync(client, id, checking.Id, BankStatement(("LOSER-1", -9m), ("OTHER-1", -3m)), "999999999:12345");
        await AssertBalanceEffectAsync(id, BalanceWriter.BankMerge, async () => await ReachesAsync(
            await client.PostAsJsonAsync($"{url}/{rows["LOSER-1"]}/merge", new MergeTransactionRequest { FromHeaderId = winner })));
        await AssertBalanceEffectAsync(id, BalanceWriter.BulkDelete, async () => await ReachesAsync(
            await client.PostAsJsonAsync($"{url}/bulk-delete", new { selection = Explicit(checking.Id, rows["OTHER-1"]) })));
        await AssertBalanceEffectAsync(id, BalanceWriter.BulkUnhide, async () => await ReachesAsync(
            await client.PostAsJsonAsync($"{url}/bulk-unhide", new { selection = Explicit(checking.Id, rows["OTHER-1"]) })));
        await AssertBalanceEffectAsync(id, BalanceWriter.UndoImport, async () => await ReachesAsync(
            await client.PostAsync($"/api/ledgers/{id}/ledger-operations/{operation}/undo-import", null)));
        // Deleting the winner brings its merged row back.
        await AssertBalanceEffectAsync(id, BalanceWriter.BankDelete, async () => await ReachesAsync(await client.DeleteAsync($"{url}/{winner}")));

        await AssertBalanceEffectAsync(id, BalanceWriter.MergeCategory, async () =>
        {
            await using var db = Db.NewRequestDbContextAsUser(ledger.UserId);
            var r = await McpWriteTools.MergeCategory(McpTestGuard.Writable(),
                new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System), id, categoryC.Id, categoryA.Id);
            Assert.True(r.Ok, r.Error);
        });
        await AssertHealthyAsync(client, id);
    }

    [Fact]
    public async Task Every_investment_writer_changes_only_what_it_declares()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var dest = await ledger.AddInvestmentAccountAsync("Brokerage B");
        var security = await ledger.AddSecurityAsync("FAKE", ticker: "FAKE");
        var duplicate = await ledger.AddSecurityAsync("FAKE2", ticker: "FAKE2");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        var url = $"/api/ledgers/{ledger.LedgerId}/investment-transactions";
        var id = ledger.LedgerId;

        var bought = await AssertBalanceEffectAsync(id, BalanceWriter.Create,
            () => InvestAsync(client, url, Trade(source.Id, security, "buy", Day.AddYears(-2), 10m, 100m)));
        // Cleared first, so the edit must keep the brokerage's line cleared.
        await ReachesAsync(await client.PutAsJsonAsync($"/api/ledgers/{id}/transactions/{bought}/recon-status",
            new SetReconStatusRequest { Status = "cleared", AccountId = source.Id }));
        await AssertBalanceEffectAsync(id, BalanceWriter.InvestmentPatch, async () => await ReachesAsync(
            await client.PatchAsJsonAsync($"{url}/{bought}", PatchTrade(source.Id, security, "buy", Day.AddYears(-2), 10m, 101m))));

        // A statement row entered as a purchase while it awaits review, folded into a manual one.
        var manual = await InvestAsync(client, url, Trade(dest.Id, security, "buy", Day.AddDays(-30), 2m, 50m));
        var (_, rows) = await ImportAsync(client, id, dest.Id, BrokerageStatement(("INV-LOSER-1", -100m), Day.AddDays(-30)), "inv:brokerX:INV-0001");
        await ReachesAsync(await client.PatchAsJsonAsync($"{url}/{rows["INV-LOSER-1"]}", PatchTrade(dest.Id, security, "buy", Day.AddDays(-30), 2m, 50m)));
        await AssertBalanceEffectAsync(id, BalanceWriter.InvestmentMerge, async () => await ReachesAsync(
            await client.PostAsJsonAsync($"{url}/{rows["INV-LOSER-1"]}/merge", new MergeTransactionRequest { FromHeaderId = manual })));

        // A purchase of a duplicate security, folded into the kept one.
        await InvestAsync(client, url, Trade(dest.Id, duplicate, "buy", Day.AddDays(-20), 1m, 40m));
        await AssertBalanceEffectAsync(id, BalanceWriter.MergeSecurities, async () =>
        {
            await using var db = Db.NewRequestDbContextAsUser(ledger.UserId);
            var r = await McpWriteTools.MergeSecurities(McpTestGuard.Writable(), new SecuritiesRepository(db, TimeProvider.System), id, duplicate, security, dryRun: false);
            Assert.True(r.Ok, r.Error);
        });

        // A sale and its buy on the other brokerage, converted and undone.
        var sell = await InvestAsync(client, url, Trade(source.Id, security, "sell", Day, -10m, 150m));
        var buy = await InvestAsync(client, url, Trade(dest.Id, security, "buy", Day, 10m, 150m));
        var converted = await AssertBalanceEffectAsync(id, BalanceWriter.InKindConvert, () => InKindConvert.ConvertAsync(Db, ledger, sell, buy));
        Assert.True(converted.Ok, converted.RefusalDetail);
        await AssertBalanceEffectAsync(id, BalanceWriter.InKindUndo, async () => await ReachesAsync(
            await client.DeleteAsync($"{url}/{converted.TransferHeaderId}")));

        await AssertBalanceEffectAsync(id, BalanceWriter.InvestmentDelete, async () => await ReachesAsync(await client.DeleteAsync($"{url}/{buy}")));
        await AssertHealthyAsync(client, id);
    }

    // ---- Helpers ---------------------------------------------------------------------

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static async Task<Guid> CreateAsync(HttpClient client, string url, CreateTransactionRequest request)
    {
        var created = await client.PostAsJsonAsync($"{url}", request);
        Assert.True(created.StatusCode == HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        return (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("headerId").GetGuid();
    }

    private static CreateInvestmentTransactionRequest Trade(
        Guid brokerage, Guid security, string action, DateTime at, decimal shares, decimal price) =>
        new() { BrokerageAccountId = brokerage, PostedAt = at, Action = action, SecurityId = security, Shares = shares, Price = price };

    private static PatchInvestmentTransactionRequest PatchTrade(
        Guid brokerage, Guid security, string action, DateTime at, decimal shares, decimal price) =>
        new() { BrokerageAccountId = brokerage, PostedAt = at, Action = action, SecurityId = security, Shares = shares, Price = price };

    private static async Task<Guid> InvestAsync(HttpClient client, string url, CreateInvestmentTransactionRequest request)
    {
        var resp = await client.PostAsJsonAsync(url, request);
        Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("headerId").GetGuid();
    }

    private async Task<Guid> LegAsync(Guid headerId, Guid accountId)
    {
        await using var db = Db.NewDbContext();
        return (await db.TxnLegs.AsNoTracking().SingleAsync(l => l.HeaderId == headerId && l.AccountId == accountId)).Id;
    }

    private static object Explicit(Guid accountId, params Guid[] headerIds) =>
        new { kind = "explicit", accountId, headerIds };

    private static async Task ReachesAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode} {body}");
    }

    private async Task<(Guid Operation, Dictionary<string, Guid> Rows)> ImportAsync(
        HttpClient client, Guid ledgerId, Guid accountId, string statement, string providerAccountId)
    {
        using var content = new MultipartFormDataContent();
        var body = new ByteArrayContent(Encoding.UTF8.GetBytes(statement));
        body.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        content.Add(body, "file", "statement.qfx");
        content.Add(new StringContent(accountId.ToString()), "accountId");
        content.Add(new StringContent(providerAccountId), "providerAccountId");
        var resp = await client.PostAsync($"/api/ledgers/{ledgerId}/ingest/ofx/import", content);
        Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());

        var fitIds = Regex.Matches(statement, @"<FITID>(\S+)").Select(m => m.Groups[1].Value).ToList();
        await using var db = Db.NewDbContext();
        var written = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledgerId && fitIds.Contains(h.ExternalId!))
            .ToListAsync();
        Assert.Equal(fitIds.Count, written.Count);
        var operation = Assert.Single(written.Select(h => h.LedgerOperationId).Distinct());
        return (operation!.Value, written.ToDictionary(h => h.ExternalId!, h => h.Id));
    }

    private static async Task AssertHealthyAsync(HttpClient client, Guid ledgerId)
    {
        var resp = await client.PostAsync($"/api/ledgers/{ledgerId}/balances/consistency", null);
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.IsSuccessStatusCode, body);
        using var doc = JsonDocument.Parse(body);
        Assert.True(doc.RootElement.GetProperty("healthy").GetBoolean(), body);
    }

    private static string Amount(decimal amount) => amount.ToString("0.00", CultureInfo.InvariantCulture);

    private static string BankStatement(params (string FitId, decimal Amount)[] rows) => $"""
        OFXHEADER:100
        DATA:OFXSGML
        VERSION:102
        SECURITY:NONE
        ENCODING:USASCII

        <OFX>
        <SIGNONMSGSRSV1>
        <SONRS>
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <DTSERVER>20260501120000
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
        <ACCTID>12345
        <ACCTTYPE>CHECKING
        </BANKACCTFROM>
        <BANKTRANLIST>
        <DTSTART>20260401
        <DTEND>20260430
        {string.Concat(rows.Select(r => $"<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20260410\n<TRNAMT>{Amount(r.Amount)}\n<FITID>{r.FitId}\n<NAME>PAYEE A\n</STMTTRN>\n"))}</BANKTRANLIST>
        </STMTRS>
        </STMTTRNRS>
        </BANKMSGSRSV1>
        </OFX>
        """;

    private static string BrokerageStatement((string FitId, decimal Amount) row, DateTime at) => $"""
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
        <DTSERVER>20260501120000
        <LANGUAGE>ENG
        </SONRS>
        </SIGNONMSGSRSV1>
        <INVSTMTMSGSRSV1>
        <INVSTMTTRNRS>
        <TRNUID>0
        <STATUS><CODE>0<SEVERITY>INFO</STATUS>
        <INVSTMTRS>
        <DTASOF>20260430120000
        <CURDEF>USD
        <INVACCTFROM>
        <BROKERID>brokerX
        <ACCTID>INV-0001
        </INVACCTFROM>
        <INVTRANLIST>
        <DTSTART>20260101
        <DTEND>20260430
        <INVBANKTRAN>
        <STMTTRN>
        <TRNTYPE>DEBIT
        <DTPOSTED>{at:yyyyMMdd}
        <TRNAMT>{Amount(row.Amount)}
        <FITID>{row.FitId}
        <NAME>PURCHASE
        </STMTTRN>
        <SUBACCTFUND>CASH
        </INVBANKTRAN>
        </INVTRANLIST>
        </INVSTMTRS>
        </INVSTMTTRNRS>
        </INVSTMTMSGSRSV1>
        </OFX>
        """;
}
