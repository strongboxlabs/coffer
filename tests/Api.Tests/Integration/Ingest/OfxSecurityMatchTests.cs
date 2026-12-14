using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Ingest;

/// <summary>
/// FU-023: the OFX import dialog's "Match securities" step. The preview reports the
/// securities an investment block references under the key an import stores them by;
/// the import takes the user's chosen mappings and applies them as one unit before the
/// run.
/// </summary>
/// <remarks>
/// Synthesised throughout: no real securities, accounts, CUSIPs or amounts. The file
/// holds three securities, one per way the provider's id gets resolved: a SECLIST
/// ticker, a SECLIST FIID with no ticker, and a CUSIP the SECLIST does not list (the raw
/// UNIQUEID is the key).
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class OfxSecurityMatchTests : DatabaseTest
{
    private const string BlockKey = "inv:brokerM:MATCH-0001";

    public OfxSecurityMatchTests(PostgresFixture fixture, ITestOutputHelper output)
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

    private static MultipartFormDataContent Upload(
        string body, Guid? accountId = null, string? providerAccountId = null, string? securityMappings = null)
    {
        var content = new MultipartFormDataContent();
        var file = new ByteArrayContent(Encoding.UTF8.GetBytes(body));
        file.Headers.ContentType = new MediaTypeHeaderValue("application/x-ofx");
        content.Add(file, "file", "statement.qfx");
        if (accountId is not null) content.Add(new StringContent(accountId.Value.ToString()), "accountId");
        if (providerAccountId is not null) content.Add(new StringContent(providerAccountId), "providerAccountId");
        if (securityMappings is not null) content.Add(new StringContent(securityMappings), "securityMappings");
        return content;
    }

    private static string Mappings(params (string ProviderSecurityId, Guid SecurityId)[] pairs) =>
        JsonSerializer.Serialize(pairs.Select(p => new { providerSecurityId = p.ProviderSecurityId, securityId = p.SecurityId }));

    private static string Buy(string fitId, string cusip) => $"""
        <BUYSTOCK>
        <INVBUY>
        <INVTRAN>
        <FITID>{fitId}
        <DTTRADE>20260105
        </INVTRAN>
        <SECID>
        <UNIQUEID>{cusip}
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <UNITS>10
        <UNITPRICE>5.00
        <TOTAL>-50.00
        <SUBACCTSEC>CASH
        <SUBACCTFUND>CASH
        </INVBUY>
        <BUYTYPE>BUY
        </BUYSTOCK>
        """;

    /// <summary>ALPH0001 twice (SECLIST ticker ALPH), BRAV0002 once (SECLIST FIID BRAVFI, no
    /// ticker), CHAR0003 once (not in the SECLIST), and a TRANSFER of SKIP0004, a row the
    /// import skips, which must not be offered for mapping.</summary>
    private static readonly string Statement = $"""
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
        <BROKERID>brokerM
        <ACCTID>MATCH-0001
        </INVACCTFROM>
        <INVTRANLIST>
        <DTSTART>20260101
        <DTEND>20260131
        {Buy("M-FIT-1", "ALPH0001")}
        {Buy("M-FIT-2", "ALPH0001")}
        {Buy("M-FIT-3", "BRAV0002")}
        {Buy("M-FIT-4", "CHAR0003")}
        <TRANSFER>
        <INVTRAN>
        <FITID>M-FIT-5
        <DTTRADE>20260125
        </INVTRAN>
        <SECID>
        <UNIQUEID>SKIP0004
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SUBACCTSEC>CASH
        <UNITS>1
        <TFERACTION>IN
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
        <UNIQUEID>ALPH0001
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SECNAME>Alpha Test Fund
        <TICKER>ALPH
        </SECINFO>
        </STOCKINFO>
        <STOCKINFO>
        <SECINFO>
        <SECID>
        <UNIQUEID>BRAV0002
        <UNIQUEIDTYPE>CUSIP
        </SECID>
        <SECNAME>Bravo Test Fund
        <FIID>BRAVFI
        </SECINFO>
        </STOCKINFO>
        </SECLIST>
        </SECLISTMSGSRSV1>
        </OFX>
        """;

    [Fact]
    public async Task Preview_lists_the_securities_an_investment_block_imports_under_the_key_the_import_stores()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/preview", Upload(Statement));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var preview = await resp.Content.ReadFromJsonAsync<FileIngestPreviewResponse>();
        var block = Assert.Single(preview!.Accounts);
        Assert.Equal(BlockKey, block.ProviderAccountId);

        var securities = block.Securities!.ToDictionary(s => s.ProviderSecurityId);
        // The SKIP0004 transfer is not imported, so it is not offered; the other three
        // come under the key each way of resolving produces.
        Assert.Equal(["ALPH", "BRAVFI", "CHAR0003"], securities.Keys.Order().ToArray());

        var alph = securities["ALPH"];
        Assert.Equal("Alpha Test Fund", alph.Name);
        Assert.Equal("ALPH", alph.Ticker);
        Assert.Equal("ALPH0001", alph.Cusip);
        Assert.Equal("CUSIP", alph.IdType);
        Assert.Equal(2, alph.TransactionCount);
        Assert.Null(alph.MappedSecurityId);

        // No SECLIST ticker: the key is the FIID, and no ticker is claimed.
        Assert.Null(securities["BRAVFI"].Ticker);
        Assert.Equal("Bravo Test Fund", securities["BRAVFI"].Name);
        Assert.Equal("BRAV0002", securities["BRAVFI"].Cusip);
        Assert.Equal(1, securities["BRAVFI"].TransactionCount);

        // Unlisted in the SECLIST: the raw UNIQUEID is the key, and there is no name.
        Assert.Null(securities["CHAR0003"].Name);
        Assert.Equal("CHAR0003", securities["CHAR0003"].Cusip);
    }

    [Fact]
    public async Task Preview_reports_the_security_an_existing_mapping_already_resolves()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var mappedTo = await ledger.AddSecurityAsync("Alpha Test Fund", ticker: "ALPH");
        await using (var seed = Db.NewDbContext())
        {
            seed.ProviderSecurityMappings.Add(new Coffer.Api.Db.Entities.ProviderSecurityMappingRow
            {
                Id = Guid.NewGuid(),
                LedgerId = ledger.LedgerId,
                ProviderKey = "ofx",
                ProviderSecurityId = "ALPH",
                SecurityId = mappedTo,
                CreatedAt = DateTime.UtcNow,
            });
            await seed.SaveChangesAsync();
        }
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/preview", Upload(Statement));
        var preview = await resp.Content.ReadFromJsonAsync<FileIngestPreviewResponse>();
        var securities = Assert.Single(preview!.Accounts).Securities!.ToDictionary(s => s.ProviderSecurityId);

        Assert.Equal(mappedTo, securities["ALPH"].MappedSecurityId);
        Assert.Null(securities["BRAVFI"].MappedSecurityId);
    }

    [Fact]
    public async Task Import_with_mappings_records_them_and_every_row_of_a_matched_security_resolves()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        var alpha = await ledger.AddSecurityAsync("Alpha Test Fund", ticker: "ALPH");
        var bravo = await ledger.AddSecurityAsync("Bravo Test Fund");
        var charlie = await ledger.AddSecurityAsync("Charlie Test Fund");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            Upload(Statement, brokerage.Id, BlockKey,
                Mappings(("ALPH", alpha), ("BRAVFI", bravo), ("CHAR0003", charlie))));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        await using var db = Db.NewDbContext();
        var rows = await db.ProviderSecurityMappings.AsNoTracking()
            .Where(m => m.LedgerId == ledger.LedgerId).ToListAsync();
        Assert.Equal(3, rows.Count);
        Assert.All(rows, m => Assert.Equal("ofx", m.ProviderKey));

        // The FIID and raw-UNIQUEID keys are the ones the rows carry, so the mapping the
        // preview named is the one the register's resolved view joins on.
        var resolved = await (
            from h in db.TxnHeaders.AsNoTracking()
            join r in db.ResolvedTransactions.AsNoTracking() on h.Id equals r.HeaderId
            where h.LedgerId == ledger.LedgerId && h.ProviderKey == "ofx"
            select new { h.ExternalId, r.IngestSecurityId }).Distinct().ToListAsync();
        Assert.Equal(4, resolved.Select(r => r.ExternalId).Distinct().Count());
        Assert.Equal(alpha, resolved.Single(r => r.ExternalId == "M-FIT-1").IngestSecurityId);
        Assert.Equal(alpha, resolved.Single(r => r.ExternalId == "M-FIT-2").IngestSecurityId);
        Assert.Equal(bravo, resolved.Single(r => r.ExternalId == "M-FIT-3").IngestSecurityId);
        Assert.Equal(charlie, resolved.Single(r => r.ExternalId == "M-FIT-4").IngestSecurityId);
    }

    [Fact]
    public async Task A_refused_mapping_writes_no_mapping_and_no_import_row()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var other = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        var mine = await ledger.AddSecurityAsync("Alpha Test Fund", ticker: "ALPH");
        var foreign = await other.AddSecurityAsync("Foreign Test Fund");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // The first entry is valid; the second names another ledger's security.
        var foreignResp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            Upload(Statement, brokerage.Id, BlockKey, Mappings(("ALPH", mine), ("BRAVFI", foreign))));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, foreignResp.StatusCode);
        using (var problem = JsonDocument.Parse(await foreignResp.Content.ReadAsStringAsync()))
            Assert.Equal("security-not-in-ledger", problem.RootElement.GetProperty("code").GetString());

        // An id that is no security anywhere.
        var unknownResp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
            Upload(Statement, brokerage.Id, BlockKey, Mappings(("ALPH", mine), ("BRAVFI", Guid.NewGuid()))));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, unknownResp.StatusCode);

        await using var db = Db.NewDbContext();
        Assert.Equal(0, await db.ProviderSecurityMappings.CountAsync(m => m.LedgerId == ledger.LedgerId));
        Assert.Equal(0, await db.TxnHeaders.CountAsync(h => h.LedgerId == ledger.LedgerId));
        Assert.Equal(0, await db.LedgerOperations.CountAsync(r => r.LedgerId == ledger.LedgerId));
        Assert.Equal(0, await db.ProviderSecurityMappings.CountAsync(m => m.LedgerId == other.LedgerId));
    }

    [Fact]
    public async Task A_blank_provider_security_id_or_malformed_list_is_refused_and_writes_nothing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        var mine = await ledger.AddSecurityAsync("Alpha Test Fund", ticker: "ALPH");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        foreach (var bad in new[] { Mappings(("ALPH", mine), ("  ", mine)), "{not a list", "[null]" })
        {
            var resp = await client.PostAsync(
                $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import",
                Upload(Statement, brokerage.Id, BlockKey, bad));
            Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
            using var problem = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            Assert.Equal("ofx_security_mappings_invalid", problem.RootElement.GetProperty("code").GetString());
        }

        await using var db = Db.NewDbContext();
        Assert.Equal(0, await db.ProviderSecurityMappings.CountAsync(m => m.LedgerId == ledger.LedgerId));
        Assert.Equal(0, await db.TxnHeaders.CountAsync(h => h.LedgerId == ledger.LedgerId));
    }

    [Fact]
    public async Task Sending_the_same_mappings_again_is_harmless_and_a_changed_choice_relinks()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        var first = await ledger.AddSecurityAsync("Alpha Test Fund", ticker: "ALPH");
        var second = await ledger.AddSecurityAsync("Alpha Other Fund");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var path = $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import";

        for (var i = 0; i < 2; i++)
        {
            var resp = await client.PostAsync(path, Upload(Statement, brokerage.Id, BlockKey, Mappings(("ALPH", first))));
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }
        await using (var db = Db.NewDbContext())
        {
            var only = await db.ProviderSecurityMappings.AsNoTracking()
                .SingleAsync(m => m.LedgerId == ledger.LedgerId);
            Assert.Equal(first, only.SecurityId);
            Assert.Equal("ALPH", only.ProviderSecurityId);
        }

        var relink = await client.PostAsync(path, Upload(Statement, brokerage.Id, BlockKey, Mappings(("ALPH", second))));
        Assert.Equal(HttpStatusCode.OK, relink.StatusCode);
        await using (var db = Db.NewDbContext())
        {
            var only = await db.ProviderSecurityMappings.AsNoTracking()
                .SingleAsync(m => m.LedgerId == ledger.LedgerId);
            Assert.Equal(second, only.SecurityId);
        }
    }

    [Fact]
    public async Task An_import_without_mappings_writes_none_and_leaves_the_rows_to_per_row_resolution()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var resp = await client.PostAsync(
            $"/api/ledgers/{ledger.LedgerId}/ingest/ofx/import", Upload(Statement, brokerage.Id, BlockKey));
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);

        await using var db = Db.NewDbContext();
        Assert.Equal(0, await db.ProviderSecurityMappings.CountAsync(m => m.LedgerId == ledger.LedgerId));
        Assert.Equal(4, await db.TxnHeaders.CountAsync(h => h.LedgerId == ledger.LedgerId && h.ProviderKey == "ofx"));
    }
}
