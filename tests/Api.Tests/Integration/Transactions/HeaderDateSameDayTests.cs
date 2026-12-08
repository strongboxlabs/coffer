using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Sync.SimpleFin;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// A save that carries a header date on the row's stored day keeps the stored
/// timestamp; a date on another day is applied as sent. The tax date is stored as
/// entered, NULL meaning not entered (ADR-0116): a null carried onto a NULL tax date
/// is no edit, and any date carried onto one is an entry.
/// </summary>
/// <remarks>
/// <para>The editors send a date as midnight UTC of the picked day, and null for a
/// blank tax date. A row whose <c>posted_at</c> or <c>transacted_at</c> carries a time
/// of day (every feed row) would otherwise have that time overwritten by an accept or
/// a save that never touched the date, and re-sort among its same-day
/// neighbours.</para>
///
/// <para>Every comparison is between values read back from the database, i.e. at
/// <c>timestamptz</c>'s microsecond scale, never against an in-memory value of
/// finer scale.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class HeaderDateSameDayTests : DatabaseTest
{
    public HeaderDateSameDayTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    // A feed transaction posted at a time of day (SimpleFIN sends epoch seconds):
    // 1715000000 = 2024-05-06 12:53:20 UTC. With a tax date, 1714900000 =
    // 2024-05-05 09:06:40 UTC, on another day and at another time of day.
    private static string FeedBody(bool withTaxDate) => $$"""
        {"connections":[
          {"conn_id":"c-N","name":"Bank N","org_id":"bankn","sfin_url":"https://sfin/bankn"}
        ],"errlist":[],"accounts":[
          {"id":"sf-n","conn_id":"c-N","name":"Checking","currency":"USD","balance":"100.00","transactions":[
            {"id":"t-1","posted":1715000000,{{(withTaxDate ? "\"transacted_at\":1714900000," : "")}}"amount":"-42.50","payee":"Corner Cafe","description":"CORNER CAFE 0042"}
          ]}
        ]}
        """;

    private static string MidnightUtc(DateTime value) =>
        value.ToUniversalTime().ToString("yyyy-MM-dd'T'00:00:00.000'Z'", CultureInfo.InvariantCulture);

    private static string Json(DateTime? value) => value is { } v ? $"\"{MidnightUtc(v)}\"" : "null";

    private sealed record Feed(SyntheticLedger Ledger, ApiFactory Factory, HttpClient Client, Guid Bank) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private async Task<Feed> FeedAsync(bool withTaxDate)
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

        var body = FeedBody(withTaxDate);
        var factory = new ApiFactory(Db).WithoutDevAuth()
            .WithService<SimpleFinClient>(_ => StubClient(() => body));
        var client = await AuthedClientAsync(factory, ledger);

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

        var sync = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/feed-connections/{connection.Id}/sync", content: null);
        Assert.Equal(HttpStatusCode.OK, sync.StatusCode);
        return new Feed(ledger, factory, client, bank.Id);
    }

    private static async Task<HttpClient> AuthedClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private sealed record Stored(Guid Id, DateTime PostedAt, DateTime? TransactedAt, bool NeedsReview);

    private async Task<Stored> HeaderAsync(Guid ledgerId, Guid? headerId = null)
    {
        await using var db = Db.NewDbContext();
        var h = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(x => x.LedgerId == ledgerId && (headerId == null || x.Id == headerId));
        return new Stored(h.Id, h.PostedAt, h.TransactedAt, h.NeedsReview);
    }

    private async Task<(DateTime PostedAt, DateTime? TransactedAt)?> OriginalAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        var o = await db.TxnHeaderOriginals.AsNoTracking()
            .Where(x => x.HeaderId == headerId)
            .Select(x => new { x.PostedAt, x.TransactedAt })
            .SingleOrDefaultAsync();
        if (o is null) return null;
        Assert.NotNull(o.PostedAt);
        return (o.PostedAt.Value, o.TransactedAt);
    }

    private static HttpRequestMessage PatchJson(string url, string json) =>
        new(HttpMethod.Patch, url) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    // -- bank ---------------------------------------------------------------

    /// <summary>
    /// Accept from the editor, which sends both dates as the editor shows them: the
    /// stored days, or null for a blank tax date. Neither writes, nothing is captured.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Accepting_a_feed_row_on_its_own_days_keeps_the_stored_dates_and_captures_nothing(bool withTaxDate)
    {
        await using var feed = await FeedAsync(withTaxDate);
        var before = await HeaderAsync(feed.Ledger.LedgerId);
        // Premise: a feed row awaiting review whose timestamps are not midnight, with
        // a tax date on another day or none at all.
        Assert.True(before.NeedsReview);
        Assert.NotEqual(TimeSpan.Zero, before.PostedAt.ToUniversalTime().TimeOfDay);
        if (withTaxDate)
        {
            Assert.NotNull(before.TransactedAt);
            Assert.NotEqual(TimeSpan.Zero, before.TransactedAt!.Value.ToUniversalTime().TimeOfDay);
        }
        else
        {
            Assert.Null(before.TransactedAt);
        }

        var response = await feed.Client.SendAsync(PatchJson(
            $"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{before.Id}",
            $$"""{"postedAt": {{Json(before.PostedAt)}}, "transactedAt": {{Json(before.TransactedAt)}}, "approve": true}"""));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        var after = await HeaderAsync(feed.Ledger.LedgerId, before.Id);
        Assert.False(after.NeedsReview);
        Assert.Equal(before.PostedAt.Ticks, after.PostedAt.Ticks);
        Assert.Equal(before.TransactedAt?.Ticks, after.TransactedAt?.Ticks);
        // An unchanged date, or a null onto no tax date, is not an edit, so there is
        // nothing to capture.
        Assert.Null(await OriginalAsync(before.Id));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Saving_a_feed_row_with_the_editors_full_body_on_its_own_days_keeps_the_stored_dates(bool withTaxDate)
    {
        // The editor sends every header field on every save. The payee it carries
        // captures originals (existence, not difference), and what is captured
        // must show the dates as unchanged, a not-entered tax date as NULL.
        await using var feed = await FeedAsync(withTaxDate);
        var before = await HeaderAsync(feed.Ledger.LedgerId);

        var response = await feed.Client.SendAsync(PatchJson(
            $"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{before.Id}",
            $$"""
            {"payee": "Corner Cafe", "checkNumber": null,
             "postedAt": {{Json(before.PostedAt)}}, "transactedAt": {{Json(before.TransactedAt)}},
             "approve": true}
            """));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        var after = await HeaderAsync(feed.Ledger.LedgerId, before.Id);
        Assert.Equal(before.PostedAt.Ticks, after.PostedAt.Ticks);
        Assert.Equal(before.TransactedAt?.Ticks, after.TransactedAt?.Ticks);
        var original = await OriginalAsync(before.Id);
        Assert.NotNull(original);
        Assert.Equal(after.PostedAt.Ticks, original!.Value.PostedAt.Ticks);
        Assert.Equal(after.TransactedAt?.Ticks, original.Value.TransactedAt?.Ticks);
    }

    /// <summary>
    /// The posted date moves; the tax date does not (ADR-0116). An entered one stays
    /// put to the microsecond, and a not-entered one stays NULL, so the implied tax
    /// date follows the new posted date by derivation, not by a write.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Moving_a_feed_rows_posted_date_leaves_its_tax_date_alone(bool withTaxDate)
    {
        await using var feed = await FeedAsync(withTaxDate);
        var before = await HeaderAsync(feed.Ledger.LedgerId);

        var moved = DateTime.SpecifyKind(before.PostedAt.ToUniversalTime().Date.AddDays(3), DateTimeKind.Utc);
        var response = await feed.Client.SendAsync(PatchJson(
            $"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{before.Id}",
            $$"""{"postedAt": "{{MidnightUtc(moved)}}", "transactedAt": {{Json(before.TransactedAt)}}, "approve": true}"""));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        var after = await HeaderAsync(feed.Ledger.LedgerId, before.Id);
        Assert.Equal(moved, after.PostedAt.ToUniversalTime());
        Assert.Equal(before.TransactedAt?.Ticks, after.TransactedAt?.Ticks);
        var original = await OriginalAsync(before.Id);
        Assert.NotNull(original);
        Assert.Equal(before.PostedAt.Ticks, original!.Value.PostedAt.Ticks);
        Assert.Equal(before.TransactedAt?.Ticks, original.Value.TransactedAt?.Ticks);
    }

    /// <summary>
    /// A tax date typed on the posted day, onto a row with none, is an entry: stored
    /// as sent (midnight of that day) and captured as an edit.
    /// </summary>
    [Fact]
    public async Task A_tax_date_typed_on_the_posted_day_onto_a_row_with_none_is_entered()
    {
        await using var feed = await FeedAsync(withTaxDate: false);
        var before = await HeaderAsync(feed.Ledger.LedgerId);
        Assert.Null(before.TransactedAt);

        var day = DateTime.SpecifyKind(before.PostedAt.ToUniversalTime().Date, DateTimeKind.Utc);
        var response = await feed.Client.SendAsync(PatchJson(
            $"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{before.Id}",
            $$"""{"postedAt": {{Json(before.PostedAt)}}, "transactedAt": {{Json(day)}}}"""));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        var after = await HeaderAsync(feed.Ledger.LedgerId, before.Id);
        Assert.Equal(day, after.TransactedAt?.ToUniversalTime());
        Assert.Equal(before.PostedAt.Ticks, after.PostedAt.Ticks);
        var original = await OriginalAsync(before.Id);
        Assert.NotNull(original);
        Assert.Null(original!.Value.TransactedAt);
    }

    /// <summary>
    /// Clearing a feed row's tax date is an edit: the canonical row becomes NULL (not
    /// entered) and the feed's value is captured to the originals first.
    /// </summary>
    [Fact]
    public async Task Clearing_a_feed_rows_tax_date_captures_the_feeds_value()
    {
        await using var feed = await FeedAsync(withTaxDate: true);
        var before = await HeaderAsync(feed.Ledger.LedgerId);
        Assert.NotNull(before.TransactedAt);

        var response = await feed.Client.SendAsync(PatchJson(
            $"/api/ledgers/{feed.Ledger.LedgerId}/transactions/{before.Id}",
            """{"transactedAt": null}"""));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        var after = await HeaderAsync(feed.Ledger.LedgerId, before.Id);
        Assert.Null(after.TransactedAt);
        Assert.Equal(before.PostedAt.Ticks, after.PostedAt.Ticks);
        var original = await OriginalAsync(before.Id);
        Assert.NotNull(original);
        Assert.Equal(before.TransactedAt!.Value.Ticks, original!.Value.TransactedAt?.Ticks);
    }

    // -- investment ---------------------------------------------------------

    private sealed record Event(SyntheticLedger Ledger, ApiFactory Factory, HttpClient Client,
        Guid Brokerage, Guid Security, Guid HeaderId) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }

        public PatchInvestmentTransactionRequest Buy(DateTime postedAt, DateTime? transactedAt = null) => new()
        {
            BrokerageAccountId = Brokerage,
            PostedAt = postedAt,
            TransactedAt = transactedAt,
            Action = "buy",
            SecurityId = Security,
            Shares = 10m,
            Price = 100m,
            Amount = 1000m,
            Approve = true,
        };
    }

    // A time of day with sub-second digits, at the column's microsecond scale.
    private static readonly DateTime EventPostedAt =
        new DateTime(2026, 5, 4, 14, 37, 21, DateTimeKind.Utc).AddTicks(1_234_560);

    // A tax date on another day, also at a time of day.
    private static readonly DateTime EventTaxDate =
        new DateTime(2026, 4, 30, 9, 12, 5, DateTimeKind.Utc).AddTicks(6_543_210);

    private async Task<Event> EventAsync(DateTime? transactedAt = null)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        var securityId = await ledger.AddSecurityAsync("SDAY", ticker: "SDAY");
        var factory = new ApiFactory(Db).WithoutDevAuth();
        var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = brokerage.Id,
                PostedAt = EventPostedAt,
                TransactedAt = transactedAt,
                Action = "buy",
                SecurityId = securityId,
                Shares = 10m,
                Price = 100m,
                Amount = 1000m,
            });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        var headerId = (await resp.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>())
            .GetProperty("headerId").GetGuid();
        return new Event(ledger, factory, client, brokerage.Id, securityId, headerId);
    }

    private static DateTime UtcDay(DateTime value) =>
        DateTime.SpecifyKind(value.ToUniversalTime().Date, DateTimeKind.Utc);

    /// <summary>
    /// The wholesale PATCH carrying both dates as the editor shows them keeps both
    /// stored timestamps: the tax date's own day keeps its time, and a null onto a
    /// not-entered tax date keeps it NULL.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Saving_an_investment_event_on_its_own_days_keeps_the_stored_dates(bool withTaxDate)
    {
        await using var ev = await EventAsync(withTaxDate ? EventTaxDate : null);
        var before = await HeaderAsync(ev.Ledger.LedgerId, ev.HeaderId);
        Assert.NotEqual(TimeSpan.Zero, before.PostedAt.ToUniversalTime().TimeOfDay);
        Assert.Equal(withTaxDate, before.TransactedAt is not null);

        var patch = await ev.Client.PatchAsJsonAsync(
            $"/api/ledgers/{ev.Ledger.LedgerId}/investment-transactions/{ev.HeaderId}",
            ev.Buy(UtcDay(before.PostedAt), transactedAt: before.TransactedAt is { } t ? UtcDay(t) : null));
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        var after = await HeaderAsync(ev.Ledger.LedgerId, ev.HeaderId);
        Assert.Equal(before.PostedAt.Ticks, after.PostedAt.Ticks);
        Assert.Equal(before.TransactedAt?.Ticks, after.TransactedAt?.Ticks);
        // The investment PATCH replaces the whole event and captures on every
        // save; what it captures must show the dates as unchanged.
        var original = await OriginalAsync(ev.HeaderId);
        Assert.NotNull(original);
        Assert.Equal(after.PostedAt.Ticks, original!.Value.PostedAt.Ticks);
        Assert.Equal(after.TransactedAt?.Ticks, original.Value.TransactedAt?.Ticks);
    }

    /// <summary>
    /// Moving the posted date leaves a not-entered tax date NULL: the implied tax date
    /// follows the posted date, and nothing writes the new posted date as a tax date.
    /// </summary>
    [Fact]
    public async Task Saving_an_investment_event_on_another_day_applies_the_request()
    {
        await using var ev = await EventAsync();
        var before = await HeaderAsync(ev.Ledger.LedgerId, ev.HeaderId);
        Assert.Null(before.TransactedAt);

        var moved = UtcDay(before.PostedAt).AddDays(-2);
        var patch = await ev.Client.PatchAsJsonAsync(
            $"/api/ledgers/{ev.Ledger.LedgerId}/investment-transactions/{ev.HeaderId}",
            ev.Buy(moved));
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        var after = await HeaderAsync(ev.Ledger.LedgerId, ev.HeaderId);
        Assert.Equal(moved, after.PostedAt.ToUniversalTime());
        Assert.Null(after.TransactedAt);
        var original = await OriginalAsync(ev.HeaderId);
        Assert.NotNull(original);
        Assert.Equal(before.PostedAt.Ticks, original!.Value.PostedAt.Ticks);
    }

    /// <summary>A tax date typed on the posted day onto an event with none is an
    /// entry, stored as sent.</summary>
    [Fact]
    public async Task A_tax_date_typed_on_the_posted_day_onto_an_investment_event_with_none_is_entered()
    {
        await using var ev = await EventAsync();
        var before = await HeaderAsync(ev.Ledger.LedgerId, ev.HeaderId);
        Assert.Null(before.TransactedAt);

        var day = UtcDay(before.PostedAt);
        var patch = await ev.Client.PatchAsJsonAsync(
            $"/api/ledgers/{ev.Ledger.LedgerId}/investment-transactions/{ev.HeaderId}",
            ev.Buy(day, transactedAt: day));
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        var after = await HeaderAsync(ev.Ledger.LedgerId, ev.HeaderId);
        Assert.Equal(before.PostedAt.Ticks, after.PostedAt.Ticks);
        Assert.Equal(day, after.TransactedAt?.ToUniversalTime());
    }

    // -- harness ------------------------------------------------------------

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
