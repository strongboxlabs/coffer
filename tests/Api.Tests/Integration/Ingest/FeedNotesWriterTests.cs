using System.Net;
using System.Net.Http.Json;
using System.Text;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

using Coffer.Api.Contracts;
using Coffer.Api.Sync.SimpleFin;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Ingest;

/// <summary>
/// A feed row's memo is the synced account's own, written through the write
/// primitive on insert and by the resync's payee/memo backfill; a resync never
/// overwrites a memo the register already shows.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class FeedNotesWriterTests : DatabaseTest
{
    public FeedNotesWriterTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static string Body(string transactionJson) => $$"""
        {"connections":[
          {"conn_id":"c-N","name":"Bank N","org_id":"bankn","sfin_url":"https://sfin/bankn"}
        ],"errlist":[],"accounts":[
          {"id":"sf-n","conn_id":"c-N","name":"Checking","currency":"USD","balance":"100.00","transactions":[
            {{transactionJson}}
          ]}
        ]}
        """;

    private const string WithPayee =
        """{"id":"t-1","posted":1715000000,"amount":"-42.50","payee":"Corner Cafe","description":"CORNER CAFE 0042"}""";

    private const string WithoutPayee =
        """{"id":"t-1","posted":1715000000,"amount":"-42.50","description":"CORNER CAFE 0042"}""";

    private sealed record Feed(SyntheticLedger Ledger, ApiFactory Factory, HttpClient Client, Guid ConnectionId, Guid Bank) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }

        public async Task SyncAsync()
        {
            var resp = await Client.PostAsync(
                $"/api/ledgers/{Ledger.LedgerId}/feed-connections/{ConnectionId}/sync", content: null);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }
    }

    private async Task<Feed> FeedAsync(
        Func<string> transaction, Microsoft.EntityFrameworkCore.Diagnostics.IInterceptor? counter = null)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var keys = Db.NewLedgerKeyService();
        await using (var seed = Db.NewDbContext())
        {
            var row = await seed.Ledgers.SingleAsync(l => l.Id == ledger.LedgerId);
            row.WrappedLek = keys.CreateWrappedLek();
            row.LekKekId = keys.CurrentKekId;
            row.LekCreatedAt = DateTime.UtcNow;
            await seed.SaveChangesAsync();
        }

        var factory = new ApiFactory(Db).WithoutDevAuth()
            .WithService<SimpleFinClient>(_ => StubClient(() => Body(transaction())));
        if (counter is not null)
            factory = factory.WithServices(s => s.ConfigureDbContext<Coffer.Api.Db.AppDbContext>(o => o.AddInterceptors(counter)));
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var created = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/feed-connections",
            new CreateFeedConnectionRequest { SetupToken = SetupToken("https://x/c") });
        var connection = (await created.Content.ReadFromJsonAsync<FeedConnectionSummary>())!;
        var bank = await ledger.AddBankAccountAsync("checking");
        var mapped = await client.SendAsync(new HttpRequestMessage(
            HttpMethod.Patch, $"/api/ledgers/{ledger.LedgerId}/accounts/{bank.Id}/feed-mapping")
        {
            Content = JsonContent.Create(new PatchAccountFeedMappingRequest
            {
                FeedConnectionId = connection.Id,
                SimpleFinAccountId = "sf-n",
            }),
        });
        Assert.Equal(HttpStatusCode.NoContent, mapped.StatusCode);
        return new Feed(ledger, factory, client, connection.Id, bank.Id);
    }

    private async Task<(Guid Id, string? Payee, string? HeaderMemo, string? BankMemo, string? OtherMemo)> RowAsync(Feed feed)
    {
        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.LedgerId == feed.Ledger.LedgerId);
        var legs = await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == header.Id).ToListAsync();
        return (header.Id, header.Payee, header.Memo,
            legs.Single(l => l.AccountId == feed.Bank).LegMemo,
            legs.Single(l => l.AccountId != feed.Bank).LegMemo);
    }

    [Fact]
    public async Task A_new_feed_rows_memo_is_the_synced_accounts_own()
    {
        await using var feed = await FeedAsync(() => WithPayee);
        await feed.SyncAsync();

        var row = await RowAsync(feed);
        Assert.Equal("Corner Cafe", row.Payee);
        Assert.Null(row.HeaderMemo);
        Assert.Equal("CORNER CAFE 0042", row.BankMemo);
        Assert.Null(row.OtherMemo);
        await OriginatingAccountCheck.AssertHoldsAsync(Db, feed.Ledger.LedgerId);
    }

    [Fact]
    public async Task The_resync_backfill_writes_the_description_as_the_synced_accounts_memo()
    {
        // A row synced before the feed sent payees: the description is its payee and it
        // has no memo. When the payee arrives, the backfill splits them.
        var transaction = WithoutPayee;
        await using var feed = await FeedAsync(() => transaction);
        await feed.SyncAsync();
        var before = await RowAsync(feed);
        Assert.Equal(("CORNER CAFE 0042", null), (before.Payee, before.BankMemo));

        transaction = WithPayee;
        await feed.SyncAsync();

        var after = await RowAsync(feed);
        Assert.Equal("Corner Cafe", after.Payee);
        Assert.Null(after.HeaderMemo);
        Assert.Equal("CORNER CAFE 0042", after.BankMemo);
    }

    /// <summary>
    /// A pre-split row edited before the payee arrived (its category only) has originals
    /// holding the description as payee and no memo. The backfill restates them with the
    /// new payee and memo as it restates the header (ADR-0114 D15), so payee recall reads
    /// the row as it reads one with no originals.
    /// </summary>
    [Fact]
    public async Task The_resync_backfill_restates_originals_that_still_hold_the_pre_split_values()
    {
        var transaction = WithoutPayee;
        await using var feed = await FeedAsync(() => transaction);
        await feed.SyncAsync();
        var row = await RowAsync(feed);
        var snacks = await feed.Ledger.AddCategoryAsync("Snacks");
        Guid bankLeg;
        await using (var db = Db.NewDbContext())
            bankLeg = (await db.TxnLegs.AsNoTracking().SingleAsync(l => l.HeaderId == row.Id && l.AccountId == feed.Bank)).Id;
        var recategorize = await feed.Client.PatchAsJsonAsync($"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{row.Id}",
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = feed.Bank,
                    Items = [new TransactionPosting { LegId = bankLeg, CounterpartyAccountId = snacks.Id, Amount = -42.50m }],
                },
            });
        Assert.True(recategorize.IsSuccessStatusCode, await recategorize.Content.ReadAsStringAsync());
        var captured = await OriginalsAsync(row.Id);
        Assert.Equal(("CORNER CAFE 0042", (string?)null), (captured.Payee, captured.Memo));

        transaction = WithPayee;
        await feed.SyncAsync();

        var after = await RowAsync(feed);
        Assert.Equal(("Corner Cafe", "CORNER CAFE 0042"), (after.Payee, after.BankMemo));
        var originals = await OriginalsAsync(row.Id);
        Assert.Equal(("Corner Cafe", "CORNER CAFE 0042"), (originals.Payee, originals.Memo));
    }

    /// <summary>Originals that hold anything but the values the backfill replaces are the
    /// feed's own, and the backfill leaves them as they are.</summary>
    [Fact]
    public async Task The_resync_backfill_leaves_originals_that_hold_other_values()
    {
        var transaction = WithPayee;
        await using var feed = await FeedAsync(() => transaction);
        await feed.SyncAsync();
        var row = await RowAsync(feed);
        // The user gives the row the pre-split shape: the description as payee, no memo.
        var edit = await feed.Client.SendAsync(new HttpRequestMessage(
            HttpMethod.Patch, $"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{row.Id}")
        {
            Content = new StringContent(
                $$$"""{"payee":"CORNER CAFE 0042","notes":{"side":"{{{feed.Bank}}}","memo":null}}""",
                Encoding.UTF8, "application/json"),
        });
        Assert.True(edit.IsSuccessStatusCode, await edit.Content.ReadAsStringAsync());
        Assert.Equal(("CORNER CAFE 0042", (string?)null), ((await RowAsync(feed)).Payee, (await RowAsync(feed)).BankMemo));

        transaction = """{"id":"t-1","posted":1715000000,"amount":"-42.50","payee":"Cafe Corner","description":"CORNER CAFE 0042"}""";
        await feed.SyncAsync();

        Assert.Equal("Cafe Corner", (await RowAsync(feed)).Payee);
        var originals = await OriginalsAsync(row.Id);
        Assert.Equal(("Corner Cafe", "CORNER CAFE 0042"), (originals.Payee, originals.Memo));
    }

    private async Task<long> VersionAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => h.Id == headerId).Select(h => h.Version).SingleAsync();
    }

    /// <summary>A save made from a copy of the row that was read at <paramref name="version"/>.</summary>
    private static Task<HttpResponseMessage> StalePayeeSaveAsync(Feed feed, Guid headerId, long version) =>
        feed.Client.PatchAsJsonAsync($"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{headerId}",
            new PatchTransactionRequest { Payee = "Typed by hand", Version = version });

    /// <summary>
    /// The backfill changes the payee and memo an editor loaded (ADR-0125 D6, background bump): the
    /// row's version moves once, an editor open on the old copy is refused with nothing written,
    /// and a resync that finds nothing left to backfill leaves the version alone.
    /// </summary>
    [Fact]
    public async Task The_resync_backfill_bumps_the_row_once_and_an_editor_open_before_it_is_refused()
    {
        var transaction = WithoutPayee;
        await using var feed = await FeedAsync(() => transaction);
        await feed.SyncAsync();
        var row = await RowAsync(feed);
        var opened = await VersionAsync(row.Id);

        transaction = WithPayee;
        await feed.SyncAsync();
        Assert.Equal(opened + 1, await VersionAsync(row.Id));

        var refused = await StalePayeeSaveAsync(feed, row.Id, opened);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Contains("transaction-version-conflict", await refused.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.Equal("Corner Cafe", (await RowAsync(feed)).Payee);
        Assert.Equal(opened + 1, await VersionAsync(row.Id));

        await feed.SyncAsync();
        Assert.Equal(opened + 1, await VersionAsync(row.Id));
    }

    /// <summary>
    /// A bank that posts a pending row clears is_pending and takes its figure: the row's version
    /// moves once, an editor open on the pending copy is refused with nothing written, and the
    /// next sync of the posted row changes nothing.
    /// </summary>
    [Fact]
    public async Task A_promotion_on_clear_bumps_the_row_once_and_an_editor_open_on_the_pending_row_is_refused()
    {
        var pending = true;
        await using var feed = await FeedAsync(() =>
            $$"""{"id":"t-1","posted":1715000000,"amount":"-42.50","payee":"Corner Cafe","description":"CORNER CAFE 0042","pending":{{(pending ? "true" : "false")}}}""");
        await feed.SyncAsync();
        var row = await RowAsync(feed);
        var opened = await VersionAsync(row.Id);

        pending = false;
        await feed.SyncAsync();
        Assert.Equal(opened + 1, await VersionAsync(row.Id));

        var refused = await StalePayeeSaveAsync(feed, row.Id, opened);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Equal("Corner Cafe", (await RowAsync(feed)).Payee);

        await feed.SyncAsync();
        Assert.Equal(opened + 1, await VersionAsync(row.Id));
    }

    /// <summary>
    /// The run reads a row before it takes the ledger lock, so a person's save of that row can
    /// commit between the read and the lock. The run's bump adds one to the stored version under the
    /// lock rather than writing the value it read plus one, so both writes count: here the person's
    /// save lands at the version read (204), the sync's promotion follows, and the row ends two
    /// versions past the copy both started from. An editor reloaded after the person's save, which
    /// holds the version in between, is refused: the promotion changed the amount it shows.
    /// </summary>
    [Fact]
    public async Task A_person_save_between_the_run_reading_a_row_and_taking_the_lock_is_not_cancelled_by_the_bump()
    {
        var pending = true;
        var gate = new UserSaveBeforeIngestLock();
        await using var feed = await FeedAsync(() =>
            $$"""{"id":"t-1","posted":1715000000,"amount":"-42.50","payee":"Corner Cafe","description":"CORNER CAFE 0042","pending":{{(pending ? "true" : "false")}}}""",
            gate);
        await feed.SyncAsync();
        var row = await RowAsync(feed);
        var opened = await VersionAsync(row.Id);

        var saveStatus = (HttpStatusCode)0;
        gate.Action = async () =>
        {
            var saved = await feed.Client.PatchAsJsonAsync(
                $"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{row.Id}",
                new PatchTransactionRequest { Payee = "Typed by hand", Version = opened });
            saveStatus = saved.StatusCode;
        };
        pending = false;
        gate.Active = true;
        await feed.SyncAsync();

        // The contention happened: the person's save ran after the run's read and before its lock.
        Assert.True(gate.Fired, "the run never reached its lock after reading the row, so nothing was contended");
        Assert.Equal(HttpStatusCode.NoContent, saveStatus);
        Assert.Equal(opened + 2, await VersionAsync(row.Id));

        var refused = await StalePayeeSaveAsync(feed, row.Id, opened + 1);
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
    }

    /// <summary>
    /// A sync moves the account's last-sync stamp, which the feed panel's sync-from editor shows,
    /// pre-fills and sends back (ADR-0126 D2, rule b): the account's version moves once with it, and
    /// an editor opened before the sync is refused with the stamp as the sync left it.
    /// </summary>
    [Fact]
    public async Task A_sync_that_moves_the_last_sync_stamp_bumps_the_account_once_and_a_stale_sync_from_editor_is_refused()
    {
        await using var feed = await FeedAsync(() => WithPayee);
        async Task<(long Version, DateTime? Stamp)> AccountAsync()
        {
            await using var db = Db.NewDbContext();
            var row = await db.Accounts.AsNoTracking().SingleAsync(a => a.Id == feed.Bank);
            return (row.Version, row.LastSimpleFinSyncAt);
        }

        var opened = await AccountAsync();
        await feed.SyncAsync();
        var synced = await AccountAsync();
        Assert.NotNull(synced.Stamp);
        Assert.NotEqual(opened.Stamp, synced.Stamp);
        Assert.Equal(opened.Version + 1, synced.Version);

        var stale = await feed.Client.PatchAsJsonAsync(
            $"/api/ledgers/{feed.Ledger.LedgerId}/accounts/{feed.Bank}/sync-from-date",
            new PatchAccountSyncFromDateRequest { SyncFromDate = new DateTime(2026, 1, 5, 0, 0, 0, DateTimeKind.Utc), Version = opened.Version });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(synced, await AccountAsync());

        var current = await feed.Client.PatchAsJsonAsync(
            $"/api/ledgers/{feed.Ledger.LedgerId}/accounts/{feed.Bank}/sync-from-date",
            new PatchAccountSyncFromDateRequest { SyncFromDate = new DateTime(2026, 1, 5, 0, 0, 0, DateTimeKind.Utc), Version = synced.Version });
        Assert.Equal(HttpStatusCode.NoContent, current.StatusCode);
        var set = await AccountAsync();
        Assert.Equal(new DateTime(2026, 1, 5, 0, 0, 0, DateTimeKind.Utc), set.Stamp);
        Assert.Equal(synced.Version + 1, set.Version);
    }

    /// <summary>Runs <see cref="Action"/> once, in the run that is being watched, just before its
    /// first ledger-lock command that follows a read of the transaction headers.</summary>
    private sealed class UserSaveBeforeIngestLock : Microsoft.EntityFrameworkCore.Diagnostics.DbCommandInterceptor
    {
        private int _state;

        public bool Active { get; set; }

        public Func<Task>? Action { get; set; }

        public bool Fired => Volatile.Read(ref _state) == 2;

        public override async ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader>> ReaderExecutingAsync(
            System.Data.Common.DbCommand command, Microsoft.EntityFrameworkCore.Diagnostics.CommandEventData eventData,
            Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            if (Active && Action is not null)
            {
                var text = command.CommandText;
                if (Volatile.Read(ref _state) == 0 && text.Contains("FROM txn_headers", StringComparison.Ordinal))
                    Interlocked.CompareExchange(ref _state, 1, 0);
                else if (text.Contains("fn_ledger_write_lock", StringComparison.Ordinal)
                         && Interlocked.CompareExchange(ref _state, 2, 1) == 1)
                    await Action();
            }
            return result;
        }
    }

    private async Task<Coffer.Api.Db.Entities.TxnHeaderOriginalRow> OriginalsAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaderOriginals.AsNoTracking().SingleAsync(o => o.HeaderId == headerId);
    }

    [Fact]
    public async Task A_resync_leaves_a_memo_the_register_shows_alone()
    {
        // The row still looks pre-split (the payee is the raw description), but the
        // synced account's register already shows a memo, inherited from the other
        // side: the backfill must not write over it.
        var transaction = WithoutPayee;
        await using var feed = await FeedAsync(() => transaction);
        await feed.SyncAsync();
        var row = await RowAsync(feed);
        await using (var db = Db.NewDbContext())
        {
            var other = await db.TxnLegs.AsNoTracking().SingleAsync(l => l.HeaderId == row.Id && l.AccountId != feed.Bank);
            await feed.Ledger.SetSideMemoAsync(other.Id, other.AccountId, "split the bill", feed.Bank);
        }

        transaction = WithPayee;
        await feed.SyncAsync();

        var after = await RowAsync(feed);
        Assert.Equal("CORNER CAFE 0042", after.Payee);   // untouched: the backfill did not fire
        Assert.Null(after.BankMemo);
        Assert.Equal("split the bill", after.OtherMemo);
    }

    [Fact]
    public async Task A_resync_after_the_user_edits_the_memo_keeps_the_edit()
    {
        await using var feed = await FeedAsync(() => WithPayee);
        await feed.SyncAsync();
        var row = await RowAsync(feed);

        var patch = await feed.Client.PatchAsJsonAsync($"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{row.Id}",
            new PatchTransactionRequest { Notes = new TransactionNotesRequest { Side = feed.Bank, Memo = "coffee with a friend" } });
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        await feed.SyncAsync();

        var after = await RowAsync(feed);
        Assert.Equal("coffee with a friend", after.BankMemo);
        // The feed's memo was captured as the original on the first edit.
        await using var db = Db.NewDbContext();
        Assert.Equal("CORNER CAFE 0042", await db.TxnHeaderOriginals.AsNoTracking()
            .Where(o => o.HeaderId == row.Id).Select(o => o.Memo).SingleAsync());
    }

    [Fact]
    public async Task A_split_sent_without_notes_captures_the_feeds_memo_first()
    {
        // A split moves the memo to the header and a collapse joins it with the line's,
        // so a reshape rewrites memos even when no notes are sent.
        await using var feed = await FeedAsync(() => WithPayee);
        await feed.SyncAsync();
        var row = await RowAsync(feed);
        var tips = await feed.Ledger.AddCategoryAsync("Tips");
        Guid bankLeg, otherAccount;
        await using (var db = Db.NewDbContext())
        {
            var legs = await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == row.Id).ToListAsync();
            bankLeg = legs.Single(l => l.AccountId == feed.Bank).Id;
            otherAccount = legs.Single(l => l.AccountId != feed.Bank).AccountId;
        }

        var split = await feed.Client.PatchAsJsonAsync($"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{row.Id}",
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = feed.Bank,
                    Items =
                    [
                        new TransactionPosting { LegId = bankLeg, CounterpartyAccountId = otherAccount, Amount = -40m },
                        new TransactionPosting { CounterpartyAccountId = tips.Id, Amount = -2.50m },
                    ],
                },
            });
        Assert.True(split.IsSuccessStatusCode, await split.Content.ReadAsStringAsync());

        await using var check = Db.NewDbContext();
        Assert.Equal("CORNER CAFE 0042", await check.TxnHeaderOriginals.AsNoTracking()
            .Where(o => o.HeaderId == row.Id).Select(o => o.Memo).SingleAsync());
    }

    [Fact]
    public async Task A_resync_loads_and_stores_notes_in_the_same_round_trips_however_many_rows_it_backfills()
    {
        async Task<int> NotesTableCommandsOnResyncAsync(int rows)
        {
            string Many(bool withPayee) => string.Join(",", Enumerable.Range(1, rows).Select(i => withPayee
                ? $$"""{"id":"t-{{i}}","posted":{{1715000000 + i}},"amount":"-{{i}}.50","payee":"Cafe {{i}}","description":"CAFE {{i}} RAW"}"""
                : $$"""{"id":"t-{{i}}","posted":{{1715000000 + i}},"amount":"-{{i}}.50","description":"CAFE {{i}} RAW"}"""));
            var withPayee = false;
            var counter = new NotesTableCommandCounter();
            await using var feed = await FeedAsync(() => Many(withPayee), counter);
            await feed.SyncAsync();

            withPayee = true;
            counter.Count = 0;
            await feed.SyncAsync();
            var count = counter.Count;

            await using var db = Db.NewDbContext();
            var bankMemos = await db.TxnLegs.AsNoTracking()
                .Where(l => l.LedgerId == feed.Ledger.LedgerId && l.AccountId == feed.Bank)
                .Select(l => l.LegMemo).ToListAsync();
            Assert.Equal(rows, bankMemos.Count);
            Assert.All(bankMemos, m => Assert.Matches("^CAFE [0-9]+ RAW$", m!));
            return count;
        }

        Assert.Equal(await NotesTableCommandsOnResyncAsync(2), await NotesTableCommandsOnResyncAsync(6));
    }

    /// <summary>Counts the commands that touch a table the notes load reads: the legs,
    /// the accounts' facts and both tag pairing tables.</summary>
    private sealed class NotesTableCommandCounter : Microsoft.EntityFrameworkCore.Diagnostics.DbCommandInterceptor
    {
        private static readonly string[] Tables = ["txn_header_tags", "txn_leg_tags", "txn_legs", "accounts"];
        private int _count;

        public int Count { get => Volatile.Read(ref _count); set => Volatile.Write(ref _count, value); }

        private void Seen(System.Data.Common.DbCommand command)
        {
            if (Tables.Any(t => System.Text.RegularExpressions.Regex.IsMatch(command.CommandText, $"\\b{t}\\b")))
                Interlocked.Increment(ref _count);
        }

        public override ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader>> ReaderExecutingAsync(
            System.Data.Common.DbCommand command, Microsoft.EntityFrameworkCore.Diagnostics.CommandEventData eventData,
            Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            Seen(command);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    private static SimpleFinClient StubClient(Func<string> body)
    {
        const string accessUrl = "https://u:p@bridge.simplefin.org/simplefin/access/abc";
        return new SimpleFinClient(new HttpClient(new StubHandler(req =>
            req.Method == HttpMethod.Post
                ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(accessUrl) }
                : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body()) })), TimeProvider.System);
    }

    private static string SetupToken(string claimUrl) =>
        Convert.ToBase64String(Encoding.UTF8.GetBytes(claimUrl))
            .Replace('+', '-').Replace('/', '_').TrimEnd('=');

    private sealed class StubHandler : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, HttpResponseMessage> _impl;
        public StubHandler(Func<HttpRequestMessage, HttpResponseMessage> impl) { _impl = impl; }
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(_impl(request));
    }
}
