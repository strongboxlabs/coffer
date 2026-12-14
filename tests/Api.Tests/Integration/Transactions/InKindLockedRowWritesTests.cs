using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// An in-kind conversion's rows stay as it wrote them (ADR-0065 D4 amended, ADR-0119 D12,
/// InKindLinks): every write a user aims at an original or either correction is refused in
/// the lock's own words, a merge neither starts from nor folds into one, a bulk action
/// refuses a selection that names one and leaves them out of a select-all, and undo-import
/// refuses an import one of whose rows a conversion holds. Each correction's reconciliation
/// status stays its account's to set, and deleting the transfer is the undo.
/// </summary>
/// <remarks>The rows are reached only through real paths: a sale entered by hand, its buy
/// on another brokerage arriving on a statement and entered, with a fee, while it awaited
/// review, the convert, which the fee makes write a correction per brokerage, and on each
/// brokerage two more statement rows awaiting review of its correction's amount there.
/// Against each correction: the bank writes by id, the investment delete, both merge routes'
/// candidates and the merges into a conversion's row, the bulk actions, the selection summary
/// and the MCP category and tag tools. The investment edit and approve, the bulk unhide and
/// the convert itself are aimed at the originals; they reach the same lock
/// (<c>InKindLinks</c>) as the writes above. Each refusal leaves the conversion's rows exactly
/// as they were, and each route is shown to reach a row no conversion names.</remarks>
[Collection(ApiCollection.Name)]
public sealed class InKindLockedRowWritesTests : DatabaseTest
{
    public InKindLockedRowWritesTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Day = new(2024, 6, 1, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>One correction and what each check aims at it: the brokerage that owns it,
    /// the other brokerage, the original of its side, the two statement rows awaiting review
    /// of its amount on its brokerage, and the settled row of that amount and week no
    /// conversion names.</summary>
    private sealed record Correction(
        string Name, Guid Id, Guid Account, Guid Other, Guid Original, Guid Review1, Guid Review2, Guid Free);

    /// <remarks>At each magnitude of <see cref="Boundary"/> (engineering standards 5.2.1): the
    /// position bought at its buy price, sold and bought again at its sell price, so every
    /// statement row and correction is its proceeds; the fee stays a small fixed figure.</remarks>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Every_write_by_id_keeps_a_conversions_rows_as_written_and_the_transfers_delete_undoes_it(Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var dest = await ledger.AddInvestmentAccountAsync("Brokerage B");
        var security = await ledger.AddSecurityAsync("FAKE", ticker: "FAKE");
        var categoryA = await ledger.AddCategoryAsync("Category A");
        var categoryB = await ledger.AddCategoryAsync("Category B");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);
        var inv = $"/api/ledgers/{ledger.LedgerId}/investment-transactions";
        var bank = $"/api/ledgers/{ledger.LedgerId}/transactions";

        var opening = await InvestAsync(client, inv, Trade(source.Id, security, "buy", Day.AddYears(-4), p.Quantity, p.BuyPrice));
        var sell = await InvestAsync(client, inv, Trade(source.Id, security, "sell", Day, -p.Quantity, p.SellPrice));
        // The buy arrives on a statement, its fee in the total, and is entered as a purchase
        // with that fee while it awaits review.
        var (buyOperation, buyRows) = await ImportAsync(client, ledger.LedgerId, dest.Id, "INV-B", ("B-1", -(p.Proceeds + 7m)));
        var buy = buyRows["B-1"];
        await AssertReachesAsync("PATCH into a purchase",
            await client.PatchAsJsonAsync($"{inv}/{buy}", PatchTrade(dest.Id, security, "buy", p.Quantity, p.SellPrice, feeAccountId: categoryA.Id, fee: 7m)));
        await AssertReachesAsync("POST approve", await client.PostAsync($"{inv}/{buy}/approve", null));

        var converted = await InKindConvert.ConvertAsync(Db, ledger, sell, buy);
        Assert.True(converted.Ok, converted.RefusalDetail);
        var transfer = converted.TransferHeaderId!.Value;
        // The buy's fee is the destination's to carry: a correction per brokerage, the
        // source's holding the re-paired cash and the destination's the fee.
        var sourceCorrection = converted.SourceCorrectionHeaderId!.Value;
        var destCorrection = converted.DestinationCorrectionHeaderId!.Value;
        Guid[] rows = [sell, buy, sourceCorrection, destCorrection, transfer];

        // ---- Select-all: it reaches each correction and acts on neither -------------
        // Before any other row lands on either brokerage on the day; the opening buy, the
        // one row there no conversion names, is left out by id so nothing is removed.
        var selectedAt = DateTime.UtcNow.AddHours(1);
        object All(Guid accountId, string statusFilter, params Guid[] exclude) =>
            new { kind = "all", accountId, statusFilter, selectedAt, excludeIds = exclude.Append(opening).ToArray() };
        foreach (var (name, id, account) in new[] { ("the source's correction", sourceCorrection, source.Id), ("the destination's correction", destCorrection, dest.Id) })
        {
            var all = await SummaryAsync(client, bank, All(account, "all"));
            var allBut = await SummaryAsync(client, bank, All(account, "all", id));
            Assert.True(all.TotalCount - allBut.TotalCount == 1, $"a select-all on its brokerage reaches {name}");
            Assert.Equal(all.TotalCount, all.ReadOnlyCount);
            Assert.Equal(0, all.Count);
            var before = await StatesAsync(rows);
            var deleteAll = await client.PostAsJsonAsync($"{bank}/bulk-delete", new { selection = All(account, "all") });
            await AssertReachesAsync($"bulk-delete select-all over {name}", deleteAll);
            Assert.Equal(new BulkDeleteResponse(0, 0), await deleteAll.Content.ReadFromJsonAsync<BulkDeleteResponse>());
            Assert.Equal(before, await StatesAsync(rows));
        }

        // On each brokerage, two statement rows awaiting review, each of that brokerage's
        // correction's amount there, and a settled row of that amount and week no
        // conversion names.
        var (_, sourceReviews) = await ImportAsync(client, ledger.LedgerId, source.Id, "INV-A", ("R-1", p.Proceeds), ("R-2", p.Proceeds));
        var (_, destReviews) = await ImportAsync(client, ledger.LedgerId, dest.Id, "INV-B", ("D-1", -7m), ("D-2", -7m));
        var free = await InvestAsync(client, inv, new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = dest.Id, Action = "transfer", TransferAccountId = source.Id, Amount = -p.Proceeds, PostedAt = Day.AddDays(2),
        });
        var freeDest = await InvestAsync(client, inv, new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = dest.Id, Action = "transfer", TransferAccountId = source.Id, Amount = -7m, PostedAt = Day.AddDays(2),
        });
        Correction[] corrections =
        [
            new("the source's correction", sourceCorrection, source.Id, dest.Id, sell, sourceReviews["R-1"], sourceReviews["R-2"], free),
            new("the destination's correction", destCorrection, dest.Id, source.Id, buy, destReviews["D-1"], destReviews["D-2"], freeDest),
        ];

        // ---- One transaction by id -----------------------------------------------
        foreach (var c in corrections)
        {
            await AssertRefusedAsync($"PATCH payee of {c.Name}", "in-kind-row-locked", rows,
                () => client.PatchAsJsonAsync($"{bank}/{c.Id}", new { payee = "Payee B" }));
            await AssertRefusedAsync($"PATCH approve of {c.Name}", "in-kind-row-locked", rows,
                () => client.PatchAsJsonAsync($"{bank}/{c.Id}", new { approve = true }));
            await AssertRefusedAsync($"POST approve of {c.Name}", "in-kind-row-locked", rows,
                () => client.PostAsync($"{bank}/{c.Id}/approve", null));
            await AssertRefusedAsync($"DELETE of {c.Name}", "in-kind-row-locked", rows, () => client.DeleteAsync($"{bank}/{c.Id}"));
            await AssertRefusedAsync($"investment DELETE of {c.Name}", "in-kind-row-locked", rows,
                () => client.DeleteAsync($"{inv}/{c.Id}"));
        }
        await AssertRefusedAsync("PUT recon-status of an original", "in-kind-row-locked", rows,
            () => client.PutAsJsonAsync($"{bank}/{sell}/recon-status", new SetReconStatusRequest { Status = "cleared", AccountId = source.Id }));
        await AssertRefusedAsync("investment PATCH", "in-kind-row-locked", rows,
            () => client.PatchAsJsonAsync($"{inv}/{sell}", PatchTrade(source.Id, security, "sell", -p.Quantity, p.SellPrice + 1m)));
        await AssertRefusedAsync("investment POST approve", "in-kind-row-locked", rows,
            () => client.PostAsync($"{inv}/{sell}/approve", null));
        await AssertRefusedAsync("investment DELETE of an original", "in-kind-row-locked", rows,
            () => client.DeleteAsync($"{inv}/{buy}"));

        // ---- Merges: no conversion's row is offered, folded into, or folded away --
        foreach (var c in corrections)
        {
            foreach (var route in new[] { bank, inv })
            {
                var offered = await CandidatesAsync(client, $"{route}/{c.Review1}/merge-candidates");
                Assert.Contains(c.Free, offered);
                Assert.DoesNotContain(c.Id, offered);
                Assert.DoesNotContain(transfer, offered);
                foreach (var winner in new[] { c.Id, transfer })
                    await AssertRefusedAsync($"merge into a conversion's row via {route}, beside {c.Name}", "merge-source-invalid", rows,
                        () => client.PostAsJsonAsync($"{route}/{c.Review1}/merge", new MergeTransactionRequest { FromHeaderId = winner }));
            }
            await AssertRefusedAsync($"merge of {c.Name} away", "in-kind-row-locked", rows,
                () => client.PostAsJsonAsync($"{bank}/{c.Id}/merge", new MergeTransactionRequest { FromHeaderId = c.Free }));
        }

        // ---- Bulk ------------------------------------------------------------------
        foreach (var c in corrections)
        {
            await AssertRefusedAsync($"bulk-delete of {c.Name}", "in-kind-row-locked", rows,
                () => client.PostAsJsonAsync($"{bank}/bulk-delete", new { selection = Explicit(c.Account, c.Id) }));
            await AssertRefusedAsync($"bulk-move-account of {c.Name}", "in-kind-row-locked", rows,
                () => client.PostAsJsonAsync($"{bank}/bulk-move-account", new { selection = Explicit(c.Account, c.Id), targetAccountId = c.Other }));

            // The summary counts the correction read-only.
            var summary = await SummaryAsync(client, bank, Explicit(c.Account, c.Id));
            Assert.Equal(1, summary.ReadOnlyCount);
        }
        await AssertRefusedAsync("bulk-delete of the transfer", "in-kind-row-locked", rows,
            () => client.PostAsJsonAsync($"{bank}/bulk-delete", new { selection = Explicit(source.Id, transfer) }));
        await AssertRefusedAsync("bulk-unhide", "in-kind-row-locked", rows,
            () => client.PostAsJsonAsync($"{bank}/bulk-unhide", new { selection = Explicit(source.Id, sell) }));

        // A select-all over the hidden view reaches the hidden original and leaves it out.
        foreach (var c in corrections)
        {
            var hidden = await SummaryAsync(client, bank, All(c.Account, "hidden"));
            var hiddenBut = await SummaryAsync(client, bank, All(c.Account, "hidden", c.Original));
            Assert.True(hidden.TotalCount - hiddenBut.TotalCount == 1, $"a select-all over the hidden view reaches the original beside {c.Name}");
            Assert.Equal(0, hidden.Count);
            var before = await StatesAsync(rows);
            var unhideAll = await client.PostAsJsonAsync($"{bank}/bulk-unhide", new { selection = All(c.Account, "hidden") });
            await AssertReachesAsync("bulk-unhide select-all", unhideAll);
            Assert.Equal(0, (await unhideAll.Content.ReadFromJsonAsync<BulkUnhideResponse>())!.Unhidden);
            Assert.Equal(before, await StatesAsync(rows));
        }

        // Approve: a selection that names a locked row is refused whole, like the other bulk writes.
        foreach (var c in corrections)
        {
            await AssertRefusedAsync($"bulk-approve naming an original beside {c.Name}", "in-kind-row-locked", rows,
                () => client.PostAsJsonAsync($"{bank}/bulk-approve", new
                {
                    selection = new { kind = "explicit", accountId = c.Account, headerIds = new[] { c.Original, c.Id } },
                }));
        }

        // The bulk edits (FU-027) refuse such a selection whole, in each of the five fields.
        foreach (var c in corrections)
        {
            var named = Explicit(c.Account, c.Original, c.Id);
            (string Route, object Body)[] edits =
            [
                ("bulk-set-payee", new { selection = named, payee = "Payee B" }),
                ("bulk-set-memo", new { selection = named, memo = "a memo" }),
                ("bulk-set-date", new { selection = named, date = "2024-06-09" }),
                ("bulk-set-tags", new { selection = named, tags = new[] { "a tag" } }),
                ("bulk-set-category", new { selection = named, categoryId = categoryB.Id }),
            ];
            foreach (var (route, body) in edits)
                await AssertRefusedAsync($"{route} naming an original beside {c.Name}", "in-kind-row-locked", rows,
                    () => client.PostAsJsonAsync($"{bank}/{route}", body));
        }

        // Reconciliation: a selection that names an original is refused whole; each
        // correction's line is its account's.
        foreach (var c in corrections)
        {
            await AssertRefusedAsync($"bulk-recon-status naming an original beside {c.Name}", "in-kind-row-locked", rows,
                () => client.PostAsJsonAsync($"{bank}/bulk-recon-status", new
                {
                    selection = new { kind = "explicit", accountId = c.Account, headerIds = new[] { c.Original, c.Id } },
                    status = "cleared",
                    accountId = c.Account,
                }));
            var originals = await StatesAsync([sell, buy]);
            var recon = await client.PostAsJsonAsync($"{bank}/bulk-recon-status", new
            {
                selection = new { kind = "explicit", accountId = c.Account, headerIds = new[] { c.Id } },
                status = "cleared",
                accountId = c.Account,
            });
            await AssertReachesAsync($"bulk-recon-status of {c.Name}", recon);
            Assert.Equal(1, (await recon.Content.ReadFromJsonAsync<BulkReconStatusResponse>())!.Updated);
            Assert.Equal("cleared", await ReconAsync(c.Id, c.Account));
            Assert.Equal(originals, await StatesAsync([sell, buy]));
            await AssertReachesAsync($"PUT recon-status of {c.Name}", await client.PutAsJsonAsync($"{bank}/{c.Id}/recon-status",
                new SetReconStatusRequest { Status = "uncleared", AccountId = c.Account }));
            Assert.Equal("uncleared", await ReconAsync(c.Id, c.Account));
        }

        // ---- The connected-app tools ------------------------------------------------
        var untouched = await StatesAsync(rows);
        foreach (var c in corrections)
        {
            await using (var db = Db.NewServiceFactory().Create())
            {
                var r = await McpWriteTools.SetTransactionCategory(McpTestGuard.Writable(),
                    new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId, [c.Id], categoryB.Id);
                Assert.Equal("in-kind-row-locked", Assert.Single(r.Rejects).Reason);
            }
            await using (var db = Db.NewServiceFactory().Create())
            {
                // The destination's correction holds the fee's line on Category A: a write
                // that reached it would move that line.
                var r = await McpWriteTools.SetSplitPostingCategory(McpTestGuard.Writable(),
                    new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId, [c.Id], categoryA.Id, categoryB.Id);
                Assert.Equal("in-kind-row-locked", Assert.Single(r.Rejects).Reason);
            }
            await using (var db = Db.NewServiceFactory().Create())
            {
                var refused = await Assert.ThrowsAsync<InKindLockedException>(() => McpWriteTools.SetTransactionTags(McpTestGuard.Writable(),
                    new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId, [c.Free, c.Id], c.Account, ["Tag A"]));
                Assert.Equal(c.Id, refused.HeaderId);
            }
        }
        await using (var db = Db.NewServiceFactory().Create())
        {
            var again = await McpWriteTools.ConvertInKindTransfer(McpTestGuard.Writable(),
                new InvestmentTransactionsRepository(db, TimeProvider.System), ledger.LedgerId, sell, [buy]);
            Assert.Equal(InKindConversionRefusals.AlreadyConverted, again.Refusal);
        }
        Assert.Equal(untouched, await StatesAsync(rows));

        // ---- Undo-import refuses the import an original came from, dry run too ------
        var undoUrl = $"/api/ledgers/{ledger.LedgerId}/ledger-operations/{buyOperation}/undo-import";
        await AssertRefusedAsync("undo-import dry run", "import-holds-in-kind-conversion", rows,
            () => client.PostAsync($"{undoUrl}?dryRun=true", null));
        await AssertRefusedAsync("undo-import", "import-holds-in-kind-conversion", rows,
            () => client.PostAsync(undoUrl, null));

        // ---- The anchors: each route reaches a row no conversion names ---------------
        foreach (var c in corrections)
        {
            await AssertReachesAsync($"bank merge beside {c.Name}", await client.PostAsJsonAsync($"{bank}/{c.Review1}/merge",
                new MergeTransactionRequest { FromHeaderId = c.Free }));
            await AssertReachesAsync($"investment merge beside {c.Name}", await client.PostAsJsonAsync($"{inv}/{c.Review2}/merge",
                new MergeTransactionRequest { FromHeaderId = c.Free }));
        }

        // Deleting the transfer undoes the conversion; the import is then the import's to undo.
        await AssertReachesAsync("DELETE the transfer", await client.DeleteAsync($"{inv}/{transfer}"));
        await using (var db = Db.NewDbContext())
        {
            Assert.False(await db.TxnHeaders.AnyAsync(h => h.Id == transfer || h.Id == sourceCorrection || h.Id == destCorrection));
            Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
        }
        var undo = await client.PostAsync(undoUrl, null);
        await AssertReachesAsync("undo-import", undo);
        Assert.Equal(1, (await undo.Content.ReadFromJsonAsync<UndoImportResult>())!.Deleted);
        await AssertHealthyAsync(client, ledger.LedgerId);
    }

    // ---- Helpers ---------------------------------------------------------------------

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static CreateInvestmentTransactionRequest Trade(
        Guid brokerage, Guid security, string action, DateTime at, decimal shares, decimal price) =>
        new() { BrokerageAccountId = brokerage, PostedAt = at, Action = action, SecurityId = security, Shares = shares, Price = price };

    private static PatchInvestmentTransactionRequest PatchTrade(
        Guid brokerage, Guid security, string action, decimal shares, decimal price, Guid? feeAccountId = null, decimal? fee = null) =>
        new()
        {
            BrokerageAccountId = brokerage, PostedAt = Day, Action = action, SecurityId = security, Shares = shares, Price = price,
            FeeAccountId = feeAccountId, FeeAmount = fee,
        };

    private static async Task<Guid> InvestAsync(HttpClient client, string url, CreateInvestmentTransactionRequest request)
    {
        var resp = await client.PostAsJsonAsync(url, request);
        Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("headerId").GetGuid();
    }

    /// <summary>Import a brokerage statement of cash rows on <see cref="Day"/>; the rows it
    /// wrote, by FITID, and the import's operation.</summary>
    private async Task<(Guid Operation, Dictionary<string, Guid> Rows)> ImportAsync(
        HttpClient client, Guid ledgerId, Guid accountId, string acctId, params (string FitId, decimal Amount)[] rows)
    {
        using var content = new MultipartFormDataContent();
        var body = new ByteArrayContent(Encoding.UTF8.GetBytes(Statement(acctId, rows)));
        body.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        content.Add(body, "file", "statement.qfx");
        content.Add(new StringContent(accountId.ToString()), "accountId");
        content.Add(new StringContent($"inv:brokerX:{acctId}"), "providerAccountId");
        var resp = await client.PostAsync($"/api/ledgers/{ledgerId}/ingest/ofx/import", content);
        Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());

        await using var db = Db.NewDbContext();
        var fitIds = rows.Select(r => r.FitId).ToList();
        var written = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledgerId && fitIds.Contains(h.ExternalId!))
            .ToListAsync();
        Assert.Equal(rows.Length, written.Count);
        Assert.All(written, h => Assert.True(h.NeedsReview));
        var operation = Assert.Single(written.Select(h => h.LedgerOperationId).Distinct());
        return (operation!.Value, written.ToDictionary(h => h.ExternalId!, h => h.Id));
    }

    private static object Explicit(Guid accountId, params Guid[] headerIds) =>
        new { kind = "explicit", accountId, headerIds };

    private static async Task<SelectionSummary> SummaryAsync(HttpClient client, string bank, object selection)
    {
        var resp = await client.PostAsJsonAsync($"{bank}/selection-summary", selection);
        await AssertReachesAsync("selection-summary", resp);
        return (await resp.Content.ReadFromJsonAsync<SelectionSummary>())!;
    }

    private static async Task<List<Guid>> CandidatesAsync(HttpClient client, string url)
    {
        var resp = await client.GetAsync(url);
        await AssertReachesAsync(url, resp);
        var list = await resp.Content.ReadFromJsonAsync<JsonElement>();
        return list.EnumerateArray().Select(c => c.GetProperty("headerId").GetGuid()).ToList();
    }

    /// <summary>The write is refused with <paramref name="code"/> and leaves every one of the
    /// conversion's rows as it was.</summary>
    private async Task AssertRefusedAsync(string what, string code, Guid[] rows, Func<Task<HttpResponseMessage>> send)
    {
        var before = await StatesAsync(rows);
        var response = await send();
        var body = await response.Content.ReadAsStringAsync();
        Output.WriteLine($"{what}: {(int)response.StatusCode} {body}");
        Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"{what}: {(int)response.StatusCode} {body}");
        using var doc = JsonDocument.Parse(body);
        Assert.Equal(code, doc.RootElement.GetProperty("code").GetString());
        Assert.True(before == await StatesAsync(rows), $"{what} changed a conversion's row");
    }

    private static async Task AssertReachesAsync(string what, HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{what}: {(int)response.StatusCode} {body}");
    }

    private async Task<string?> ReconAsync(Guid headerId, Guid accountId)
    {
        await using var db = Db.NewDbContext();
        return await (from l in db.TxnLegs.AsNoTracking()
                      join r in db.TxnLegRecon.AsNoTracking() on l.Id equals r.LegId
                      where l.HeaderId == headerId && l.AccountId == accountId
                      select r.Status).SingleOrDefaultAsync();
    }

    /// <summary>Every stored part of the transactions a write could touch.</summary>
    private async Task<string> StatesAsync(Guid[] headerIds)
    {
        await using var db = Db.NewDbContext();
        var parts = new List<object>();
        foreach (var headerId in headerIds)
        {
            var h = await db.TxnHeaders.AsNoTracking().SingleAsync(x => x.Id == headerId);
            var legs = await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == headerId)
                .OrderBy(l => l.PostingIndex).ThenBy(l => l.Id)
                .Select(l => new { l.Id, l.AccountId, l.Amount, l.PostingIndex, l.LegMemo, l.PostingRole, l.SecurityId, l.Quantity })
                .ToListAsync();
            var legIds = legs.Select(l => l.Id).ToList();
            var recon = await db.TxnLegRecon.AsNoTracking().Where(r => legIds.Contains(r.LegId))
                .OrderBy(r => r.LegId).Select(r => new { r.LegId, r.Status }).ToListAsync();
            var headerTags = await db.TxnHeaderTags.AsNoTracking().Where(t => t.HeaderId == headerId)
                .Select(t => t.TagId).OrderBy(t => t).ToListAsync();
            var legTags = await db.TxnLegTags.AsNoTracking().Where(t => legIds.Contains(t.LegId))
                .OrderBy(t => t.LegId).ThenBy(t => t.TagId).Select(t => new { t.LegId, t.TagId }).ToListAsync();
            parts.Add(new
            {
                h.Payee, h.Memo, h.PostedAt, h.TransactedAt, h.NeedsReview, h.IsHidden, h.IsMergedInto, h.Action,
                h.OriginatingAccountId, legs, recon, headerTags, legTags,
            });
        }
        return JsonSerializer.Serialize(parts);
    }

    private static async Task AssertHealthyAsync(HttpClient client, Guid ledgerId)
    {
        var resp = await client.PostAsync($"/api/ledgers/{ledgerId}/balances/consistency", null);
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.IsSuccessStatusCode, body);
        using var doc = JsonDocument.Parse(body);
        Assert.True(doc.RootElement.GetProperty("healthy").GetBoolean(), body);
    }

    private static string Statement(string acctId, (string FitId, decimal Amount)[] rows)
    {
        var lines = string.Concat(rows.Select(r => $"""
            <INVBANKTRAN>
            <STMTTRN>
            <TRNTYPE>{(r.Amount < 0m ? "DEBIT" : "CREDIT")}
            <DTPOSTED>20240601
            <TRNAMT>{r.Amount.ToString("0.00", CultureInfo.InvariantCulture)}
            <FITID>{r.FitId}
            <NAME>STATEMENT ROW
            </STMTTRN>
            <SUBACCTFUND>CASH
            </INVBANKTRAN>

            """));
        return $"""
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
            <DTSERVER>20240701120000
            <LANGUAGE>ENG
            </SONRS>
            </SIGNONMSGSRSV1>
            <INVSTMTMSGSRSV1>
            <INVSTMTTRNRS>
            <TRNUID>0
            <STATUS><CODE>0<SEVERITY>INFO</STATUS>
            <INVSTMTRS>
            <DTASOF>20240630120000
            <CURDEF>USD
            <INVACCTFROM>
            <BROKERID>brokerX
            <ACCTID>{acctId}
            </INVACCTFROM>
            <INVTRANLIST>
            <DTSTART>20240601
            <DTEND>20240630
            {lines}</INVTRANLIST>
            </INVSTMTRS>
            </INVSTMTTRNRS>
            </INVSTMTMSGSRSV1>
            </OFX>
            """;
    }
}
