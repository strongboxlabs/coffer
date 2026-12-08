using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Sync.SimpleFin;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Ingest;

/// <summary>
/// The tax date an ingested row stores (ADR-0116): a feed's date only when it falls on
/// another UTC calendar day than the posted date, otherwise NULL (not entered), never the
/// posted date. One rule, applied where ingested rows are written, for every feed.
/// SimpleFIN, CSV and QIF here; OFX's DTUSER and DTSETTLE in <see cref="OfxIngestTests"/>.
/// </summary>
/// <remarks>
/// Synthetic ledgers, written through the sync and import endpoints and read back from
/// the tables. The originals a rounded figure seeds at insert take the header's written
/// tax date, so they are asserted too.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class IngestTaxDateTests : DatabaseTest
{
    public IngestTaxDateTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    // 1715000000 = 2024-05-06 12:53:20 UTC.
    private const long PostedUnix = 1715000000;

    /// <summary>
    /// A <c>transacted_at</c> on the posted UTC day, at the same instant or another
    /// time, stores NULL on the header and on the originals its rounded figure seeds.
    /// </summary>
    [Theory]
    [InlineData(PostedUnix)]                // the same instant
    [InlineData(PostedUnix - 5 * 3600)]     // 07:53:20 the same UTC day
    [InlineData(PostedUnix + 11 * 3600)]    // 23:53:20 the same UTC day
    public async Task A_feed_tax_date_on_the_posted_utc_day_is_stored_as_none(long transactedUnix)
    {
        var feed = await FeedAsync($$"""
            {"id":"t-1","posted":{{PostedUnix}},"transacted_at":{{transactedUnix}},"amount":"-12.345","payee":"Corner Cafe","description":"CORNER CAFE 0042","pending":false}
            """);

        var header = await HeaderAsync(feed, "t-1");
        Assert.Equal(DateTimeOffset.FromUnixTimeSeconds(PostedUnix).UtcDateTime, header.PostedAt);
        Assert.Null(header.TransactedAt);
        var originals = await OriginalsAsync(header.Id);
        Assert.NotNull(originals);
        Assert.Null(originals!.TransactedAt);
    }

    /// <summary>A <c>transacted_at</c> on another UTC day, a minute past midnight
    /// included, is a tax date and is stored as sent, on the originals too.</summary>
    [Theory]
    [InlineData(PostedUnix - 13 * 3600 - 60)]  // 23:52:20 the day before
    [InlineData(PostedUnix + 11 * 3600 + 400)] // 00:00:00 the day after
    public async Task A_feed_tax_date_on_another_utc_day_is_stored_as_sent(long transactedUnix)
    {
        var feed = await FeedAsync($$"""
            {"id":"t-1","posted":{{PostedUnix}},"transacted_at":{{transactedUnix}},"amount":"-12.345","payee":"Corner Cafe","description":"CORNER CAFE 0042","pending":false}
            """);

        var expected = DateTimeOffset.FromUnixTimeSeconds(transactedUnix).UtcDateTime;
        var header = await HeaderAsync(feed, "t-1");
        Assert.Equal(expected, header.TransactedAt);
        Assert.Equal(expected, (await OriginalsAsync(header.Id))!.TransactedAt);
    }

    /// <summary>A feed row with no <c>transacted_at</c> stores none, not the posted date.</summary>
    [Fact]
    public async Task A_feed_row_without_a_tax_date_stores_none()
    {
        var feed = await FeedAsync($$"""
            {"id":"t-1","posted":{{PostedUnix}},"amount":"-12.34","payee":"Corner Cafe","description":"CORNER CAFE 0042","pending":false}
            """);

        Assert.Null((await HeaderAsync(feed, "t-1")).TransactedAt);
    }

    /// <summary>
    /// A delimited export carries one date and the mapping has no tax-date column, so a
    /// CSV row stores no tax date; sending its date as one would show a tax date on
    /// every row.
    /// </summary>
    [Fact]
    public async Task A_CSV_row_stores_no_tax_date()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        const string mapping = """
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
            """;
        var upload = Upload("2026-09-02,SAMPLE STORE,-12.345\n", "statement.csv", bank.Id, "csv");
        upload.Add(new StringContent(mapping), "mappingYaml");
        Assert.Equal(HttpStatusCode.OK,
            (await client.PostAsync($"/api/ledgers/{ledger.LedgerId}/ingest/csv/import", upload)).StatusCode);

        var header = await SingleHeaderOnAsync(ledger, bank.Id);
        Assert.Equal(new DateTime(2026, 9, 2, 0, 0, 0, DateTimeKind.Utc), header.PostedAt);
        Assert.Null(header.TransactedAt);
        Assert.Null((await OriginalsAsync(header.Id))!.TransactedAt);
    }

    /// <summary>QIF has no tax-date field; a QIF row stores none.</summary>
    [Fact]
    public async Task A_QIF_row_stores_no_tax_date()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/api/ledgers/{ledger.LedgerId}/ingest/qif/import",
            Upload("!Type:Bank\nD01/05/2026\nT-12.34\nPSAMPLE STORE\n^\n", "export.qif", bank.Id, "qif"))).StatusCode);

        Assert.Null((await SingleHeaderOnAsync(ledger, bank.Id)).TransactedAt);
    }

    // ----- helpers -----

    private sealed record Feed(SyntheticLedger Ledger, Guid Bank);

    /// <summary>A ledger with one USD bank account bound to a feed account, synced once
    /// with <paramref name="transaction"/>.</summary>
    private async Task<Feed> FeedAsync(string transaction)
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

        var body = $$"""
            {"connections":[
              {"conn_id":"c-R","name":"Bank R","org_id":"bankr","sfin_url":"https://sfin/bankr"}
            ],"errlist":[],"accounts":[
              {"id":"sf-r","conn_id":"c-R","name":"Checking","currency":"USD","balance":"0","transactions":[
                {{transaction}}
              ]}
            ]}
            """;
        await using var factory = new ApiFactory(Db).WithoutDevAuth()
            .WithService<SimpleFinClient>(_ => new SimpleFinClient(new HttpClient(new StubHandler(req =>
                req.Method == HttpMethod.Post
                    ? new HttpResponseMessage(HttpStatusCode.OK)
                        { Content = new StringContent("https://u:p@bridge.simplefin.org/simplefin/access/abc") }
                    : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body) })), TimeProvider.System));
        using var client = await ClientAsync(factory, ledger);
        var connection = (await (await client.PostAsJsonAsync(
                $"/api/ledgers/{ledger.LedgerId}/feed-connections",
                new CreateFeedConnectionRequest { SetupToken = SetupToken("https://x/c") }))
            .Content.ReadFromJsonAsync<FeedConnectionSummary>())!;
        var bank = await ledger.AddBankAccountAsync("checking", currencyCode: "USD");
        var mapped = await client.SendAsync(new HttpRequestMessage(
            HttpMethod.Patch, $"/api/ledgers/{ledger.LedgerId}/accounts/{bank.Id}/feed-mapping")
        {
            Content = JsonContent.Create(new PatchAccountFeedMappingRequest
            {
                FeedConnectionId = connection.Id,
                SimpleFinAccountId = "sf-r",
            }),
        });
        Assert.Equal(HttpStatusCode.NoContent, mapped.StatusCode);
        var sync = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/feed-connections/{connection.Id}/sync", content: null);
        Assert.Equal(HttpStatusCode.OK, sync.StatusCode);
        return new Feed(ledger, bank.Id);
    }

    private static MultipartFormDataContent Upload(string body, string fileName, Guid accountId, string providerAccountId)
    {
        var content = new MultipartFormDataContent();
        var file = new ByteArrayContent(Encoding.UTF8.GetBytes(body));
        file.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        content.Add(file, "file", fileName);
        content.Add(new StringContent(accountId.ToString()), "accountId");
        content.Add(new StringContent(providerAccountId), "providerAccountId");
        return content;
    }

    private async Task<TxnHeaderRow> HeaderAsync(Feed feed, string externalId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.LedgerId == feed.Ledger.LedgerId && h.ExternalId == externalId);
    }

    private async Task<TxnHeaderRow> SingleHeaderOnAsync(SyntheticLedger ledger, Guid accountId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.LedgerId == ledger.LedgerId && h.OriginatingAccountId == accountId);
    }

    private async Task<TxnHeaderOriginalRow?> OriginalsAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaderOriginals.AsNoTracking().SingleOrDefaultAsync(o => o.HeaderId == headerId);
    }

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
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
