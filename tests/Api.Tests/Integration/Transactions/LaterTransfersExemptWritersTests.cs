using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Guard;
using Coffer.Api.Sync.SimpleFin;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// The writers the later transfers' catalog lists as exempt though they write a column the
/// walk reads (ADR-0119 D13, FU-114), each held to its reason on a ledger with a transfer
/// of shares: the write leaves the Transfer lots finding healthy and the transfer's lots as
/// they were. Every ledger here is synthetic.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class LaterTransfersExemptWritersTests : DatabaseTest
{
    public LaterTransfersExemptWritersTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private sealed record Rig(
        SyntheticLedger Ledger, HttpClient Client, ApiFactory Factory,
        Guid A, Guid B, Guid BHoldings, Guid Other, Guid Security, Guid Fees, Guid OtherFees, Guid Move, Boundary.Position P) : IAsyncDisposable
    {
        public Guid Id => Ledger.LedgerId;

        /// <summary><paramref name="k"/> of the tests' shares as stored at this magnitude.</summary>
        public decimal S(decimal k) => k * P.Quantity / Boundary.Typical.Quantity;

        /// <summary>The price a test names as <paramref name="k"/>, with twelve places more.</summary>
        public static decimal Px(decimal k) => k + 0.123456789012m;

        public async Task OkAsync(HttpResponseMessage resp) =>
            Assert.True(resp.IsSuccessStatusCode, $"{(int)resp.StatusCode}: {await resp.Content.ReadAsStringAsync()}");

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    /// <summary>
    /// The first brokerage counts commissions as basis and buys ten shares with a fee, then
    /// moves them to the second; <paramref name="beforeMove"/> runs before the move.
    /// </summary>
    private async Task<(Rig Rig, Guid Buy)> RigAsync(
        Boundary.Position p, Func<SyntheticLedger, Guid, Task>? beforeMove = null, Func<ApiFactory, ApiFactory>? factory = null)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var a = await ledger.AddInvestmentAccountAsync("First");
        var b = await ledger.AddInvestmentAccountAsync("Second");
        var other = await ledger.AddInvestmentAccountAsync("Other");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var fees = await ledger.AddCategoryAsync("Commissions", kind: "expense");
        var otherFees = await ledger.AddCategoryAsync("Broker Fees", kind: "expense");
        var api = new ApiFactory(Db).WithoutDevAuth();
        if (factory is not null) api = factory(api);
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = api.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var commission = await TradeCommission.PatchAsync(api, ledger.LedgerId, a.Id, enabled: true);
        Assert.True(commission.IsSuccessStatusCode, await commission.Content.ReadAsStringAsync());
        async Task<Guid> PostAsync(CreateInvestmentTransactionRequest req)
        {
            var resp = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions", req);
            Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
        }
        var buy = await PostAsync(new()
        {
            BrokerageAccountId = a.Id, Action = "buy", SecurityId = security, Shares = 10m * p.Quantity / Boundary.Typical.Quantity, Price = Rig.Px(10m),
            PostedAt = Utc(2025, 1, 1), FeeAccountId = fees.Id, FeeAmount = 7m,
        });
        if (beforeMove is not null) await beforeMove(ledger, b.HoldingsAccountId!.Value);
        var move = await PostAsync(new()
        {
            BrokerageAccountId = a.Id, Action = "transfer_shares", SecurityId = security, Shares = 10m * p.Quantity / Boundary.Typical.Quantity,
            TransferAccountId = b.Id, PostedAt = Utc(2026, 2, 1),
        });
        return (new Rig(ledger, client, api, a.Id, b.Id, b.HoldingsAccountId!.Value, other.Id, security,
            fees.Id, otherFees.Id, move, p), buy);
    }

    private async Task<List<(decimal Quantity, DateTime AcquiredAt, decimal UnitCost)>> CarriedAsync(Guid transferId)
    {
        await using var db = Db.NewDbContext();
        return (await db.TxnLegs.AsNoTracking()
                .Where(l => l.HeaderId == transferId && l.Quantity > 0m)
                .Select(l => new { Quantity = l.Quantity!.Value, l.CarriedAcquiredAt, l.CarriedUnitCost })
                .ToListAsync())
            .Select(l => (l.Quantity, l.CarriedAcquiredAt!.Value, l.CarriedUnitCost!.Value))
            .OrderBy(l => l.Item2).ToList();
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_snapshot_restore_raises_the_versions_and_leaves_a_later_transfer_as_it_is(Boundary.Position p)
    {
        var (rig, _) = await RigAsync(p);
        await using var _r = rig;
        var before = await CarriedAsync(rig.Move);
        Assert.Single(before);
        var url = $"/api/ledgers/{rig.Id}/snapshots";
        var capture = await rig.Client.PostAsJsonAsync(url, new CreateSnapshotRequest("before"));
        Assert.Equal(HttpStatusCode.OK, capture.StatusCode);
        var snapshot = (await capture.Content.ReadFromJsonAsync<CreateSnapshotResponse>())!.Snapshot!;

        // The restore sets only the headers' edit version; every walk field is what it captured.
        var held = await BalanceEffects.TransferLotsAsync(Db, rig.Id);
        Assert.True(held.Checked > 0 && held.Healthy, "the ledger holds a transfer of shares and its lots are healthy before the restore");
        var restore = await rig.Client.PostAsync($"{url}/{snapshot.Id}/restore", content: null);
        Assert.Equal(HttpStatusCode.NoContent, restore.StatusCode);
        Assert.Equal(before, await CarriedAsync(rig.Move));
        Assert.True((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Healthy);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_category_merge_of_a_fee_folded_into_basis_leaves_a_later_transfer_as_it_is(Boundary.Position p)
    {
        var (rig, _) = await RigAsync(p);
        await using var _r = rig;
        var before = await CarriedAsync(rig.Move);
        // The fee is folded into the lot the move carries.
        var carried = Assert.Single(before);
        Assert.Equal((rig.S(10m), Utc(2025, 1, 1)), (carried.Quantity, carried.AcquiredAt));
        Assert.True(carried.UnitCost > Rig.Px(10m));

        // The fee keeps its role and amount on another category; the walk finds it by its
        // header, not its account.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.MergeCategory, async () =>
            await rig.OkAsync(await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/categories/{rig.Fees}/merge",
                new MergeCategoryRequest(rig.OtherFees, DryRun: false))));
        Assert.Equal(before, await CarriedAsync(rig.Move));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_bulk_move_of_a_trade_is_refused_from_every_register_and_leaves_a_later_transfer_as_it_is(Boundary.Position p)
    {
        var (rig, buy) = await RigAsync(p);
        await using var _r = rig;
        var before = await CarriedAsync(rig.Move);

        // From the fee category's register the trade is read-only; from the brokerage's, moving
        // it, and its shares with it, to another brokerage is refused. Neither writes a row.
        foreach (var (from, to) in new[] { (rig.Fees, rig.OtherFees), (rig.A, rig.Other) })
        {
            var refused = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/transactions/bulk-move-account",
                new BulkMoveAccountRequest
                {
                    Selection = new SelectionRequest { Kind = "explicit", AccountId = from, HeaderIds = [buy] },
                    TargetAccountId = to,
                });
            Assert.Equal(HttpStatusCode.UnprocessableEntity, refused.StatusCode);
        }
        Assert.Equal(before, await CarriedAsync(rig.Move));
        Assert.True((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Healthy);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_holdings_currency_repair_brings_the_rule_into_line_with_the_plan_and_leaves_a_later_transfer_as_it_is(Boundary.Position p)
    {
        // The second brokerage's holdings account reads in euros, its brokerage in dollars: a
        // state an earlier release could leave, which the holdings_currency finding lists. The
        // move is planned in the brokerages' dollars. The repair takes the later transfers'
        // step; here it has nothing to re-plan.
        var (rig, _) = await RigAsync(p, async (ledger, holdings) =>
        {
            await using var db = Db.NewDbContext();
            await db.Accounts.Where(a => a.Id == holdings)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.CurrencyCode, "EUR"));
        });
        await using var _r = rig;
        var before = await CarriedAsync(rig.Move);
        Assert.True((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Healthy);

        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.HoldingsCurrencyRepair, async () =>
            await rig.OkAsync(await rig.Client.PostAsync(
                $"/api/ledgers/{rig.Id}/balances/consistency/{ConsistencyProjections.HoldingsCurrency}/repair", content: null)));
        await using (var db = Db.NewDbContext())
            Assert.Equal("USD", (await db.Accounts.AsNoTracking().SingleAsync(a => a.Id == rig.BHoldings)).CurrencyCode);

        // The rule now compares the cost the move carries in one currency: the plan's own.
        var after = await BalanceEffects.TransferLotsAsync(Db, rig.Id);
        Assert.True(after.Healthy);
        Assert.Equal(1, after.Checked);
        Assert.Equal(before, await CarriedAsync(rig.Move));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Bank_shaped_rows_on_a_brokerage_before_a_transfer_leave_its_lots_as_they_are(Boundary.Position p)
    {
        var (rig, _) = await RigAsync(p);
        await using var _r = rig;
        var before = await CarriedAsync(rig.Move);

        // An imported statement row on the brokerage, before the move: bank-shaped, awaiting
        // review, with no action and no shares.
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.Create, async () =>
        {
            var content = new MultipartFormDataContent();
            var body = new ByteArrayContent(Encoding.UTF8.GetBytes(OfxCashStatement));
            body.Headers.ContentType = new MediaTypeHeaderValue("application/x-ofx");
            content.Add(body, "file", "statement.qfx");
            content.Add(new StringContent(rig.A.ToString()), "accountId");
            content.Add(new StringContent("inv:brokerX:INV-0001"), "providerAccountId");
            await rig.OkAsync(await rig.Client.PostAsync($"/api/ledgers/{rig.Id}/ingest/ofx/import", content));
        });
        Assert.Equal(before, await CarriedAsync(rig.Move));

        // A bank row cannot be entered on the brokerage at all: the bank writers write bank
        // accounts' rows only.
        var bank = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/transactions", new CreateTransactionRequest
        {
            PostedAt = Utc(2025, 6, 1), SourceAccountId = rig.A,
            Postings = [new TransactionPosting { CounterpartyAccountId = rig.Fees, Amount = -1m }],
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, bank.StatusCode);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_bulk_approve_of_a_buy_before_a_transfer_leaves_its_lots_as_they_are(Boundary.Position p)
    {
        var (rig, buy) = await RigAsync(p);
        await using var _r = rig;
        var before = await CarriedAsync(rig.Move);
        Assert.True((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Healthy);
        await using (var db = Db.NewDbContext())
            await db.TxnHeaders.Where(h => h.Id == buy).ExecuteUpdateAsync(s => s.SetProperty(h => h.NeedsReview, _ => true));

        // Approving clears the review flag and nothing else: the buy's shares, cost and date,
        // which the transfer's walk reads, are untouched.
        var approved = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/transactions/bulk-approve",
            new BulkApproveRequest { Selection = new SelectionRequest { Kind = "explicit", AccountId = rig.A, HeaderIds = [buy] } });
        await rig.OkAsync(approved);
        Assert.Equal(1, (await approved.Content.ReadFromJsonAsync<BulkApproveResponse>())!.Approved);

        Assert.Equal(before, await CarriedAsync(rig.Move));
        var after = await BalanceEffects.TransferLotsAsync(Db, rig.Id);
        Assert.True(after.Healthy);
        Assert.Equal(1, after.Checked);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_plain_reminder_fire_refuses_an_investment_template_and_leaves_a_later_transfer_as_it_is(Boundary.Position p)
    {
        var (rig, _) = await RigAsync(p);
        await using var _r = rig;
        var before = await CarriedAsync(rig.Move);

        // The auto-post's fire copies a template as it stands, so a template of a buy dated
        // before the move would put shares into its walk: it is refused before any write.
        var at = Utc(2024, 6, 15);
        var made = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/reminders/investment",
            new CreateInvestmentReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=15", StartDate = DateOnly.FromDateTime(at),
                Transaction = new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = rig.A, Action = "buy", SecurityId = rig.Security, Shares = rig.S(10m), Price = Rig.Px(1m), PostedAt = at,
                },
            });
        Assert.True(made.StatusCode == HttpStatusCode.Created, await made.Content.ReadAsStringAsync());
        var reminderId = (await made.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;

        var fired = await ReminderCloneFire.FireAsync(Db, rig.Id, reminderId, DateOnly.FromDateTime(at));
        Assert.Equal(Coffer.Api.Db.Repositories.RemindersRepository.FireOutcome.ShapeMismatch, fired.Outcome);
        Assert.True((await BalanceEffects.TransferLotsAsync(Db, rig.Id)).Healthy);
        Assert.Equal(before, await CarriedAsync(rig.Move));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_pull_that_clears_a_pending_row_edited_into_a_buy_before_a_transfer_leaves_its_lots_as_they_are(Boundary.Position p)
    {
        // The first brokerage's cash is bound to a feed whose one row arrives pending, before
        // the move; edited into a buy while it awaits review, it is a lot the move takes. The
        // bank then posts it at another figure.
        var feedAmount = "-10.00";
        var feedPending = true;
        var (rig, _) = await RigAsync(p, factory: f => f.WithService<SimpleFinClient>(_ => StubFeed(() => $$"""
            {"connections":[
              {"conn_id":"c-P","name":"Broker P","org_id":"brokerp","sfin_url":"https://sfin/brokerp"}
            ],"errlist":[],"accounts":[
              {"id":"sf-p","conn_id":"c-P","name":"Brokerage","currency":"USD","balance":"100.00","transactions":[
                {"id":"pending-1","posted":1715000000,"amount":"{{feedAmount}}","description":"BUY IDX","pending":{{(feedPending ? "true" : "false")}}}
              ]}
            ]}
            """)));
        await using var _r = rig;
        await using (var seed = Db.NewDbContext())
        {
            var keys = Db.NewLedgerKeyService();
            var row = await seed.Ledgers.SingleAsync(l => l.Id == rig.Id);
            row.WrappedLek = keys.CreateWrappedLek();
            row.LekKekId = keys.CurrentKekId;
            row.LekCreatedAt = DateTime.UtcNow;
            await seed.SaveChangesAsync();
        }
        var connection = (await (await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Id}/feed-connections",
                new CreateFeedConnectionRequest { SetupToken = SetupToken("https://x/c") }))
            .Content.ReadFromJsonAsync<FeedConnectionSummary>())!;
        var mapped = await rig.Client.PatchAsJsonAsync($"/api/ledgers/{rig.Id}/accounts/{rig.A}/feed-mapping",
            new PatchAccountFeedMappingRequest { FeedConnectionId = connection.Id, SimpleFinAccountId = "sf-p" });
        Assert.True(mapped.StatusCode == HttpStatusCode.NoContent, await mapped.Content.ReadAsStringAsync());
        async Task SyncAsync() => await rig.OkAsync(
            await rig.Client.PostAsync($"/api/ledgers/{rig.Id}/feed-connections/{connection.Id}/sync", content: null));

        await SyncAsync();
        Guid pending;
        await using (var db = Db.NewDbContext())
            pending = (await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.LedgerId == rig.Id && h.IsPending)).Id;
        await rig.OkAsync(await rig.Client.PatchAsJsonAsync($"/api/ledgers/{rig.Id}/investment-transactions/{pending}?account_id={rig.A}",
            new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = rig.A, Action = "buy", SecurityId = rig.Security, Shares = rig.S(5m), Price = Rig.Px(2m),
                PostedAt = DateTimeOffset.FromUnixTimeSeconds(1715000000).UtcDateTime,
            }));
        var before = await CarriedAsync(rig.Move);
        Assert.Contains(before, l => l.Quantity == rig.S(5m));

        // The clearing pull flips is_pending, which the walk does not read, and keeps the
        // holdings row's amounts: the move's lots are what they were.
        feedAmount = "-12.00";
        feedPending = false;
        await BalanceEffects.AssertTransferLotsHealthyAsync(Db, rig.Id, BalanceWriter.PromoteOnClear, SyncAsync);
        await using (var db = Db.NewDbContext())
            Assert.False((await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == pending)).IsPending);
        Assert.Equal(before, await CarriedAsync(rig.Move));
    }

    private static SimpleFinClient StubFeed(Func<string> body)
    {
        const string accessUrl = "https://u:p@bridge.simplefin.org/simplefin/access/abc";
        return new SimpleFinClient(new HttpClient(new StubHandler(req =>
            req.Method == HttpMethod.Post
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(accessUrl) }
                : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body()) })), TimeProvider.System);
    }

    private static string SetupToken(string claimUrl) =>
        Convert.ToBase64String(Encoding.UTF8.GetBytes(claimUrl)).Replace('+', '-').Replace('/', '_').TrimEnd('=');

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> impl) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(impl(request));
    }

    private const string OfxCashStatement = """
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
        <INVBANKTRAN>
        <STMTTRN>
        <TRNTYPE>CREDIT
        <DTPOSTED>20260120
        <TRNAMT>42.50
        <FITID>INV-FITID-EXEMPT-CASH
        <NAME>Cash in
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
