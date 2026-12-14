using System.Net;
using System.Net.Http.Json;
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
/// The edit version of a transaction (ADR-0125, migration 316): a write that names the version it
/// read is refused, with nothing written, when another edit has moved the row on; a write that
/// names none is unconditional; every user write bumps the header once; a system writer neither
/// checks nor bumps. One test per way in, each holding the refusal to the same four facts: the
/// status and code, the current version and entries in the body, and the stored state unchanged.
/// </summary>
/// <remarks>
/// Money and share counts come from <see cref="Boundary.Positions"/>, so a refusal that left a
/// figure behind at the magnitudes the columns hold fails on the exact stored value. Splits are
/// seeded as the product writes them (one header, several postings, one version).
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class TransactionVersionTests : DatabaseTest
{
    public TransactionVersionTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Conflict = "transaction-version-conflict";
    private const string BulkConflict = "bulk-version-conflict";
    private static readonly DateTime Day = new(2026, 3, 2, 12, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(SyntheticLedger ledger, string tail) =>
        $"/api/ledgers/{ledger.LedgerId}/{tail}";

    private static HttpRequestMessage WithIfMatch(HttpMethod method, string url, string? ifMatch)
    {
        var request = new HttpRequestMessage(method, url);
        if (ifMatch is not null) request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        return request;
    }

    private async Task<long> VersionAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => h.Id == headerId).Select(h => h.Version).SingleAsync();
    }

    /// <summary>Everything a refused write must leave as it was: the headers and legs of
    /// <paramref name="ids"/> with their versions, and every tag link in the ledger.</summary>
    private async Task<string> StateAsync(params Guid[] ids)
    {
        await using var db = Db.NewDbContext();
        var headers = await db.TxnHeaders.AsNoTracking().Where(h => ids.Contains(h.Id)).OrderBy(h => h.Id).ToListAsync();
        var legs = await db.TxnLegs.AsNoTracking().Where(l => ids.Contains(l.HeaderId)).OrderBy(l => l.Id).ToListAsync();
        var tagLinks = await db.TxnLegTags.CountAsync() + await db.TxnHeaderTags.CountAsync();
        return string.Join(";", headers.Select(h =>
                   $"{h.Id}|{h.Payee}|{h.CheckNumber}|{h.NeedsReview}|{h.IsHidden}|{h.PostedAt:o}|{h.Version}"))
               + "#" + string.Join(";", legs.Select(l => $"{l.Id}|{l.AccountId}|{l.Amount}|{l.Quantity}"))
               + $"#{tagLinks}";
    }

    private async Task FlagForReviewAsync(params Guid[] headerIds)
    {
        await using var db = Db.NewDbContext();
        await db.TxnHeaders.Where(h => headerIds.Contains(h.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(h => h.NeedsReview, _ => true));
    }

    private static async Task<JsonElement> ReadAsync(HttpResponseMessage response) =>
        await response.Content.ReadFromJsonAsync<JsonElement>();

    /// <summary>A refused single write: 409, the code, the header, its current version, and the
    /// entries the editor reloads from, each carrying that version.</summary>
    private static async Task AssertConflictAsync(HttpResponseMessage response, Guid headerId, long currentVersion)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)response.StatusCode}: {text}");
        using var doc = JsonDocument.Parse(text);
        var root = doc.RootElement;
        Assert.Equal(Conflict, root.GetProperty("code").GetString());
        Assert.Equal(headerId, root.GetProperty("headerId").GetGuid());
        Assert.Equal(currentVersion, root.GetProperty("currentVersion").GetInt64());
        var entries = root.GetProperty("currentEntries");
        Assert.Equal(JsonValueKind.Array, entries.ValueKind);
        Assert.NotEmpty(entries.EnumerateArray());
        foreach (var entry in entries.EnumerateArray())
            Assert.Equal(currentVersion, entry.GetProperty("txn").GetProperty("version").GetInt64());
    }

    private static async Task AssertBulkConflictAsync(HttpResponseMessage response, int staleCount, params Guid[] staleIds)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)response.StatusCode}: {text}");
        using var doc = JsonDocument.Parse(text);
        Assert.Equal(BulkConflict, doc.RootElement.GetProperty("code").GetString());
        Assert.Equal(staleCount, doc.RootElement.GetProperty("staleCount").GetInt32());
        Assert.Equal(staleIds.Order(), doc.RootElement.GetProperty("staleHeaderIds").EnumerateArray()
            .Select(e => e.GetGuid()).Order());
    }

    private sealed record Seed(SyntheticLedger Ledger, Guid Bank, Guid Bank2, Guid Category, Guid Category2);

    private async Task<Seed> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var bank2 = await ledger.AddBankAccountAsync("savings");
        var category = await ledger.AddCategoryAsync("groceries");
        var category2 = await ledger.AddCategoryAsync("dining");
        return new Seed(ledger, bank.Id, bank2.Id, category.Id, category2.Id);
    }

    private async Task<Guid> PairAsync(Seed seed, decimal amount, int day, string payee = "merchant")
    {
        var (leg, _) = await seed.Ledger.AddTransactionPairAsync(
            seed.Bank, seed.Category, amount, Day.AddDays(day), payee);
        return await seed.Ledger.ResolveHeaderIdAsync(leg);
    }

    // ---- Reads ---------------------------------------------------------------------------------

    [Fact]
    public async Task A_register_row_carries_the_version_and_the_postings_of_a_split_share_it()
    {
        var seed = await SeedAsync();
        var single = await PairAsync(seed, -10m, 0);
        var (_, split) = await seed.Ledger.AddMultiSplitAsync(
            seed.Bank, [(seed.Category, -10m), (seed.Category2, -5m)], Day.AddDays(1));
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);

        var patch = await client.PatchAsJsonAsync(Url(seed.Ledger, $"transactions/{split}"),
            new PatchTransactionRequest { Payee = "renamed", Version = 1 });
        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

        foreach (var (id, expected) in new[] { (single, 1L), (split, 2L) })
        {
            var rows = (await client.GetFromJsonAsync<JsonElement>(Url(seed.Ledger, $"transactions/{id}/legs")))
                .EnumerateArray().ToList();
            Assert.NotEmpty(rows);
            Assert.All(rows, r => Assert.Equal(expected, r.GetProperty("version").GetInt64()));
        }
        Assert.True((await VersionAsync(split)) == 2, "a split is one header, one version, bumped once");
    }

    // ---- Bank PATCH ----------------------------------------------------------------------------

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_patch_with_a_stale_version_is_refused_and_writes_nothing(Boundary.Position p)
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -p.Basis, 0);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"transactions/{id}");

        // Another client edits first, at the version it read, and moves the row on.
        var first = await client.PatchAsJsonAsync(url, new PatchTransactionRequest { Payee = "first", Version = 1 });
        Assert.True(first.IsSuccessStatusCode, await first.Content.ReadAsStringAsync());
        Assert.Equal(2, await VersionAsync(id));
        var before = await StateAsync(id);

        var stale = await client.PatchAsJsonAsync(url, new PatchTransactionRequest { Payee = "second", Version = 1 });

        await AssertConflictAsync(stale, id, currentVersion: 2);
        Assert.Equal(before, await StateAsync(id));
    }

    [Fact]
    public async Task A_patch_that_changes_several_header_fields_bumps_the_version_exactly_once()
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -42m, 0);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);

        var patch = await client.PatchAsJsonAsync(Url(seed.Ledger, $"transactions/{id}"),
            new PatchTransactionRequest
            {
                Payee = "renamed", CheckNumber = "1001", PostedAt = Day.AddDays(3), Version = 1,
            });

        Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());
        Assert.Equal(2, await VersionAsync(id));
        var rows = (await client.GetFromJsonAsync<JsonElement>(Url(seed.Ledger, $"transactions/{id}/legs")))
            .EnumerateArray().ToList();
        Assert.NotEmpty(rows);
        Assert.All(rows, r => Assert.Equal(2, r.GetProperty("version").GetInt64()));
    }

    // ---- The HTTP routes require the version ---------------------------------------------------

    private static async Task AssertRequiredAsync(HttpResponseMessage response, string code = "transaction-version-required")
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"expected 422, got {(int)response.StatusCode}: {text}");
        using var doc = JsonDocument.Parse(text);
        Assert.Equal(code, doc.RootElement.GetProperty("code").GetString());
    }

    [Theory]
    [InlineData("PATCH", "transactions", "")]
    [InlineData("PATCH", "investment-transactions", "")]
    [InlineData("DELETE", "transactions", "")]
    [InlineData("DELETE", "investment-transactions", "")]
    [InlineData("POST", "transactions", "/approve")]
    [InlineData("POST", "investment-transactions", "/approve")]
    [InlineData("POST", "transactions", "/merge")]
    [InlineData("POST", "investment-transactions", "/merge")]
    public async Task A_route_that_names_no_version_is_refused_and_writes_nothing(string method, string route, string tail)
    {
        var seed = await SeedAsync();
        var id = route == "transactions" ? await PairAsync(seed, -10m, 0) : await InvestmentBuyAsync(seed, 3m, 10m);
        var other = route == "transactions" ? await PairAsync(seed, -10m, 0, "other") : await InvestmentBuyAsync(seed, 2m, 10m);
        await FlagForReviewAsync(id);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"{route}/{id}{tail}");
        var before = await StateAsync(id, other);

        HttpResponseMessage response = (method, tail) switch
        {
            ("PATCH", _) when route == "transactions" => await client.PatchAsJsonAsync(url, new PatchTransactionRequest { Payee = "renamed" }),
            ("PATCH", _) => await client.PatchAsJsonAsync(url, new PatchInvestmentTransactionRequest { Memo = "note" }),
            (_, "/merge") => await client.PostAsJsonAsync(url, new MergeTransactionRequest { FromHeaderId = other }),
            _ => await client.SendAsync(WithIfMatch(new HttpMethod(method), url, null)),
        };

        await AssertRequiredAsync(response);
        Assert.Equal(before, await StateAsync(id, other));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_merge_that_names_only_one_of_its_two_versions_is_refused(bool onlyRoute)
    {
        var seed = await SeedAsync();
        var folded = await PairAsync(seed, -25m, 0, "feed row");
        var survivor = await PairAsync(seed, -25m, 0, "manual row");
        await FlagForReviewAsync(folded);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var before = await StateAsync(folded, survivor);

        var response = await client.PostAsJsonAsync(Url(seed.Ledger, $"transactions/{folded}/merge"),
            new MergeTransactionRequest
            {
                FromHeaderId = survivor,
                Version = onlyRoute ? 1 : null,
                FromVersion = onlyRoute ? null : 1,
            });

        await AssertRequiredAsync(response);
        Assert.Equal(before, await StateAsync(folded, survivor));
    }

    [Fact]
    public async Task An_if_match_of_star_does_not_count_as_a_version()
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -10m, 0);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(
            WithIfMatch(HttpMethod.Delete, Url(seed.Ledger, $"transactions/{id}"), "*"));

        await AssertRequiredAsync(response);
        await using var db = Db.NewDbContext();
        Assert.True(await db.TxnHeaders.AnyAsync(h => h.Id == id));
    }

    [Fact]
    public async Task A_missing_version_is_refused_before_the_rest_of_the_body_is_judged()
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -10m, 0);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);

        // An empty patch is its own refusal, but only for a caller that named the version.
        var response = await client.PatchAsJsonAsync(Url(seed.Ledger, $"transactions/{id}"), new PatchTransactionRequest());

        await AssertRequiredAsync(response);
    }

    // ---- Approve -------------------------------------------------------------------------------

    [Theory]
    [InlineData("transactions")]
    [InlineData("investment-transactions")]
    public async Task An_approve_with_a_stale_if_match_is_refused_and_a_current_one_bumps(string route)
    {
        var seed = await SeedAsync();
        var (id, ledgerUrl) = route == "transactions"
            ? (await PairAsync(seed, -10m, 0), "transactions")
            : (await InvestmentBuyAsync(seed, 3m, 10m), "investment-transactions");
        await FlagForReviewAsync(id);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"{ledgerUrl}/{id}/approve");
        var before = await StateAsync(id);

        var stale = await client.SendAsync(WithIfMatch(HttpMethod.Post, url, "\"99\""));
        await AssertConflictAsync(stale, id, currentVersion: 1);
        Assert.Equal(before, await StateAsync(id));

        var ok = await client.SendAsync(WithIfMatch(HttpMethod.Post, url, "\"1\""));
        Assert.True(ok.IsSuccessStatusCode, await ok.Content.ReadAsStringAsync());
        Assert.Equal(2, await VersionAsync(id));
    }

    [Fact]
    public async Task An_if_match_that_is_not_a_number_is_refused_before_anything_is_read()
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -10m, 0);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var before = await StateAsync(id);

        var response = await client.SendAsync(
            WithIfMatch(HttpMethod.Delete, Url(seed.Ledger, $"transactions/{id}"), "\"abc\""));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("transaction-version-invalid", (await ReadAsync(response)).GetProperty("code").GetString());
        Assert.Equal(before, await StateAsync(id));
    }

    // ---- Delete --------------------------------------------------------------------------------

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_delete_with_a_stale_if_match_is_refused_and_a_current_one_deletes(Boundary.Position p)
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -p.Basis, 0);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"transactions/{id}");
        var before = await StateAsync(id);

        var stale = await client.SendAsync(WithIfMatch(HttpMethod.Delete, url, "\"5\""));
        await AssertConflictAsync(stale, id, currentVersion: 1);
        Assert.Equal(before, await StateAsync(id));

        var ok = await client.SendAsync(WithIfMatch(HttpMethod.Delete, url, "1"));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        await using var db = Db.NewDbContext();
        Assert.False(await db.TxnHeaders.AnyAsync(h => h.Id == id));
    }

    [Fact]
    public async Task A_soft_delete_bumps_the_version_of_the_row_it_hides()
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -10m, 0);
        await using (var db = Db.NewDbContext())
            await db.TxnHeaders.Where(h => h.Id == id)
                .ExecuteUpdateAsync(s => s.SetProperty(h => h.ExternalId, _ => "feed-1"));
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"transactions/{id}");
        var before = await StateAsync(id);

        var stale = await client.SendAsync(WithIfMatch(HttpMethod.Delete, url, "\"4\""));
        await AssertConflictAsync(stale, id, currentVersion: 1);
        Assert.Equal(before, await StateAsync(id));

        var ok = await client.SendAsync(WithIfMatch(HttpMethod.Delete, url, "\"1\""));
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        await using var read = Db.NewDbContext();
        var row = await read.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == id);
        Assert.True(row.IsHidden);
        Assert.Equal(2, row.Version);
    }

    // ---- Merge ---------------------------------------------------------------------------------

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_merge_refuses_a_stale_version_at_either_end_and_bumps_both_rows_when_it_folds(bool staleRoute)
    {
        var seed = await SeedAsync();
        var folded = await PairAsync(seed, -25m, 0, "feed row");
        var survivor = await PairAsync(seed, -25m, 0, "manual row");
        await FlagForReviewAsync(folded);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"transactions/{folded}/merge");
        var before = await StateAsync(folded, survivor);

        var stale = await client.PostAsJsonAsync(url, new MergeTransactionRequest
        {
            FromHeaderId = survivor,
            Version = staleRoute ? 9 : 1,
            FromVersion = staleRoute ? 1 : 9,
        });
        await AssertConflictAsync(stale, staleRoute ? folded : survivor, currentVersion: 1);
        Assert.Equal(before, await StateAsync(folded, survivor));

        var ok = await client.PostAsJsonAsync(url, new MergeTransactionRequest
        {
            FromHeaderId = survivor, Version = 1, FromVersion = 1,
        });
        Assert.True(ok.IsSuccessStatusCode, await ok.Content.ReadAsStringAsync());
        Assert.Equal(2, await VersionAsync(folded));
        Assert.Equal(2, await VersionAsync(survivor));
    }

    // ---- System writers ------------------------------------------------------------------------

    [Fact]
    public async Task A_reconciliation_toggle_neither_checks_nor_bumps()
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -10m, 0);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);

        var toggle = await client.PutAsJsonAsync(Url(seed.Ledger, $"transactions/{id}/recon-status"),
            new SetReconStatusRequest { Status = "cleared", AccountId = seed.Bank });
        Assert.Equal(HttpStatusCode.NoContent, toggle.StatusCode);

        Assert.Equal(1, await VersionAsync(id));
    }

    // ---- Bulk, explicit selections -------------------------------------------------------------

    public static TheoryData<string> BulkRoutes =>
    [
        "bulk-approve", "bulk-delete", "bulk-unhide", "bulk-move-account",
        "bulk-set-payee", "bulk-set-memo", "bulk-set-date", "bulk-set-tags", "bulk-set-category",
    ];

    private static object BulkBody(string route, Seed seed, object selection) => route switch
    {
        "bulk-move-account" => new { selection, targetAccountId = seed.Bank2 },
        "bulk-set-payee" => new { selection, payee = "renamed" },
        "bulk-set-memo" => new { selection, memo = "note" },
        "bulk-set-date" => new { selection, date = new DateOnly(2026, 4, 15) },
        "bulk-set-tags" => new { selection, tags = new[] { "label" } },
        "bulk-set-category" => new { selection, categoryId = seed.Category2 },
        _ => new { selection },
    };

    [Theory]
    [MemberData(nameof(BulkRoutes))]
    public async Task A_bulk_write_with_one_stale_version_is_refused_whole_and_writes_nothing(string route)
    {
        var seed = await SeedAsync();
        var ids = new[]
        {
            await PairAsync(seed, -10m, 0), await PairAsync(seed, -11m, 1), await PairAsync(seed, -12m, 2),
        };
        await FlagForReviewAsync(ids);
        if (route == "bulk-unhide")
            foreach (var id in ids) await seed.Ledger.HideTransactionAsync(id);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"transactions/{route}");
        var before = await StateAsync(ids);

        object Selection(long second) => new
        {
            kind = "explicit", accountId = seed.Bank, headerIds = ids,
            headerVersions = new Dictionary<Guid, long> { [ids[0]] = 1, [ids[1]] = second, [ids[2]] = 1 },
        };

        var stale = await client.PostAsJsonAsync(url, BulkBody(route, seed, Selection(second: 7)));
        await AssertBulkConflictAsync(stale, staleCount: 1, ids[1]);
        Assert.Equal(before, await StateAsync(ids));

        var ok = await client.PostAsJsonAsync(url, BulkBody(route, seed, Selection(second: 1)));
        Assert.True(ok.IsSuccessStatusCode, await ok.Content.ReadAsStringAsync());
        if (route == "bulk-delete")
        {
            await using var db = Db.NewDbContext();
            Assert.False(await db.TxnHeaders.AnyAsync(h => ids.Contains(h.Id)));
        }
        else
        {
            foreach (var id in ids) Assert.Equal(2, await VersionAsync(id));
        }
    }

    [Theory]
    [MemberData(nameof(BulkRoutes))]
    public async Task An_explicit_bulk_write_whose_versions_do_not_cover_the_selection_is_refused_and_writes_nothing(string route)
    {
        var seed = await SeedAsync();
        var ids = new[] { await PairAsync(seed, -10m, 0), await PairAsync(seed, -11m, 1), await PairAsync(seed, -12m, 2) };
        var stranger = await PairAsync(seed, -13m, 3);
        await FlagForReviewAsync(ids);
        if (route == "bulk-unhide")
            foreach (var id in ids) await seed.Ledger.HideTransactionAsync(id);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"transactions/{route}");
        var before = await StateAsync([.. ids, stranger]);

        // No map at all.
        var none = await client.PostAsJsonAsync(url, BulkBody(route, seed,
            new { kind = "explicit", accountId = seed.Bank, headerIds = ids }));
        await AssertBulkRequiredAsync(none, missing: ids);

        // A map that leaves one selected row out.
        var partial = await client.PostAsJsonAsync(url, BulkBody(route, seed, new
        {
            kind = "explicit", accountId = seed.Bank, headerIds = ids,
            headerVersions = new Dictionary<Guid, long> { [ids[0]] = 1, [ids[1]] = 1 },
        }));
        await AssertBulkRequiredAsync(partial, missing: [ids[2]]);

        // A map that names a row the selection does not hold.
        var extra = await client.PostAsJsonAsync(url, BulkBody(route, seed, new
        {
            kind = "explicit", accountId = seed.Bank, headerIds = ids,
            headerVersions = new Dictionary<Guid, long> { [ids[0]] = 1, [ids[1]] = 1, [ids[2]] = 1, [stranger] = 1 },
        }));
        await AssertBulkRequiredAsync(extra, missing: []);

        Assert.Equal(before, await StateAsync([.. ids, stranger]));
    }

    private static async Task AssertBulkRequiredAsync(HttpResponseMessage response, Guid[] missing)
    {
        var text = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"expected 422, got {(int)response.StatusCode}: {text}");
        using var doc = JsonDocument.Parse(text);
        Assert.Equal("bulk-version-required", doc.RootElement.GetProperty("code").GetString());
        Assert.Equal(missing.Order(), doc.RootElement.GetProperty("missingHeaderIds").EnumerateArray()
            .Select(e => e.GetGuid()).Order());
    }

    [Fact]
    public async Task A_select_all_is_exempt_whatever_versions_it_carries()
    {
        var seed = await SeedAsync();
        var ids = new[] { await PairAsync(seed, -10m, 0), await PairAsync(seed, -11m, 1) };
        await FlagForReviewAsync(ids);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);

        var ok = await client.PostAsJsonAsync(Url(seed.Ledger, "transactions/bulk-approve"),
            new
            {
                selection = new
                {
                    kind = "all", accountId = seed.Bank, statusFilter = "needs_review",
                    selectedAt = DateTime.UtcNow.AddSeconds(1),
                    headerVersions = new Dictionary<Guid, long> { [ids[0]] = 99 },
                },
            });

        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(2, (await ReadAsync(ok)).GetProperty("approved").GetInt32());
        foreach (var id in ids) Assert.Equal(2, await VersionAsync(id));
    }

    [Fact]
    public async Task A_bulk_reconciliation_toggle_is_a_system_write()
    {
        var seed = await SeedAsync();
        var ids = new[] { await PairAsync(seed, -10m, 0), await PairAsync(seed, -11m, 1) };
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(Url(seed.Ledger, "transactions/bulk-recon-status"),
            new BulkReconStatusRequest
            {
                Selection = new SelectionRequest { Kind = "explicit", AccountId = seed.Bank, HeaderIds = ids },
                Status = "cleared", AccountId = seed.Bank,
            });

        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
        foreach (var id in ids) Assert.Equal(1, await VersionAsync(id));
    }

    // ---- Investment ----------------------------------------------------------------------------

    private async Task<Guid> InvestmentBuyAsync(Seed seed, decimal shares, decimal price)
    {
        var brokerage = await seed.Ledger.AddInvestmentAccountAsync($"brokerage-{Guid.NewGuid():N}");
        var security = await seed.Ledger.AddSecurityAsync($"FAKE{Guid.NewGuid():N}"[..8], ticker: $"T{Guid.NewGuid():N}"[..6]);
        return await PostBuyAsync(seed, brokerage.Id, security, shares, price, amount: null, Day);
    }

    private async Task<Guid> PostBuyAsync(
        Seed seed, Guid brokerage, Guid security, decimal shares, decimal price, decimal? amount, DateTime at)
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var response = await client.PostAsJsonAsync(Url(seed.Ledger, "investment-transactions"),
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = brokerage, PostedAt = at, Action = "buy",
                SecurityId = security, Shares = shares, Price = price, Amount = amount,
            });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await ReadAsync(response)).GetProperty("headerId").GetGuid();
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_investment_patch_or_delete_with_a_stale_version_is_refused_and_writes_nothing(Boundary.Position p)
    {
        var seed = await SeedAsync();
        var brokerage = await seed.Ledger.AddInvestmentAccountAsync("brokerage");
        var security = await seed.Ledger.AddSecurityAsync("FAKE", ticker: "FAKE");
        var id = await PostBuyAsync(seed, brokerage.Id, security, p.Quantity, p.BuyPrice, p.Basis, Day);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"investment-transactions/{id}");

        PatchInvestmentTransactionRequest Patch(long? version) => new()
        {
            BrokerageAccountId = brokerage.Id, PostedAt = Day, Action = "buy", SecurityId = security,
            Shares = p.Quantity, Price = p.BuyPrice, Amount = p.Basis, Version = version,
        };

        var first = await client.PatchAsJsonAsync(url, Patch(1));
        Assert.True(first.IsSuccessStatusCode, await first.Content.ReadAsStringAsync());
        Assert.Equal(2, await VersionAsync(id));
        var before = await StateAsync(id);

        var stalePatch = await client.PatchAsJsonAsync(url, Patch(1));
        await AssertConflictAsync(stalePatch, id, currentVersion: 2);
        Assert.Equal(before, await StateAsync(id));

        var staleDelete = await client.SendAsync(WithIfMatch(HttpMethod.Delete, url, "\"1\""));
        await AssertConflictAsync(staleDelete, id, currentVersion: 2);
        Assert.Equal(before, await StateAsync(id));

        var ok = await client.PatchAsJsonAsync(url, Patch(2));
        Assert.True(ok.IsSuccessStatusCode, await ok.Content.ReadAsStringAsync());
        Assert.Equal(3, await VersionAsync(id));
    }

    // ---- MCP -----------------------------------------------------------------------------------

    private static readonly McpWriteGuard Guard = McpTestGuard.Writable();

    [Fact]
    public async Task The_category_tools_refuse_a_stale_version_whole_and_a_current_one_bumps_each_row()
    {
        var seed = await SeedAsync();
        var ids = new[] { await PairAsync(seed, -10m, 0), await PairAsync(seed, -11m, 1) };
        var before = await StateAsync(ids);

        await using (var db = Db.NewRequestDbContextAsUser(seed.Ledger.UserId))
        {
            var repo = new TransactionsRepository(db, TimeProvider.System);
            var refused = await Assert.ThrowsAsync<BulkVersionConflictException>(() =>
                McpWriteTools.SetTransactionCategory(Guard, repo, seed.Ledger.LedgerId, ids, seed.Category2,
                    versions: [1, 5]));
            Assert.Equal([ids[1]], refused.StaleHeaderIds);
        }
        Assert.Equal(before, await StateAsync(ids));

        await using (var db = Db.NewRequestDbContextAsUser(seed.Ledger.UserId))
        {
            var repo = new TransactionsRepository(db, TimeProvider.System);
            var ok = await McpWriteTools.SetTransactionCategory(Guard, repo, seed.Ledger.LedgerId, ids, seed.Category2,
                versions: [1, 1]);
            Assert.True(ok.Ok);
            Assert.Equal(2, ok.Recategorized);
        }
        foreach (var id in ids) Assert.Equal(2, await VersionAsync(id));
    }

    [Fact]
    public async Task The_tags_tool_refuses_a_stale_version_whole_and_a_call_without_versions_still_bumps()
    {
        var seed = await SeedAsync();
        var ids = new[] { await PairAsync(seed, -10m, 0), await PairAsync(seed, -11m, 1) };
        var before = await StateAsync(ids);

        await using (var db = Db.NewRequestDbContextAsUser(seed.Ledger.UserId))
        {
            var repo = new TransactionsRepository(db, TimeProvider.System);
            await Assert.ThrowsAsync<BulkVersionConflictException>(() =>
                McpWriteTools.SetTransactionTags(Guard, repo, seed.Ledger.LedgerId, ids, seed.Bank, ["label"],
                    versions: [2, 1]));
        }
        Assert.Equal(before, await StateAsync(ids));

        await using (var db = Db.NewRequestDbContextAsUser(seed.Ledger.UserId))
        {
            var repo = new TransactionsRepository(db, TimeProvider.System);
            var ok = await McpWriteTools.SetTransactionTags(Guard, repo, seed.Ledger.LedgerId, ids, seed.Bank, ["label"]);
            Assert.True(ok.Ok, ok.Error);
        }
        foreach (var id in ids) Assert.Equal(2, await VersionAsync(id));
    }

    [Fact]
    public async Task A_versions_array_that_does_not_match_the_ids_is_refused()
    {
        var seed = await SeedAsync();
        var id = await PairAsync(seed, -10m, 0);
        await using var db = Db.NewRequestDbContextAsUser(seed.Ledger.UserId);
        var repo = new TransactionsRepository(db, TimeProvider.System);

        await Assert.ThrowsAsync<McpRefusalException>(() =>
            McpWriteTools.SetTransactionCategory(Guard, repo, seed.Ledger.LedgerId, [id], seed.Category2,
                versions: [1, 1]));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_in_kind_convert_refuses_a_stale_version_and_bumps_the_hidden_originals(Boundary.Position p)
    {
        var seed = await SeedAsync();
        var source = await seed.Ledger.AddInvestmentAccountAsync("source brokerage");
        var dest = await seed.Ledger.AddInvestmentAccountAsync("destination brokerage");
        var security = await seed.Ledger.AddSecurityAsync("FAKE", ticker: "FAKE");
        await PostBuyAsync(seed, source.Id, security, p.Quantity, p.BuyPrice, p.Basis,
            new DateTime(2025, 1, 2, 12, 0, 0, DateTimeKind.Utc));
        var saleDay = new DateTime(2026, 1, 20, 12, 0, 0, DateTimeKind.Utc);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var sellResponse = await client.PostAsJsonAsync(Url(seed.Ledger, "investment-transactions"),
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = source.Id, PostedAt = saleDay, Action = "sell",
                SecurityId = security, Shares = -p.Quantity, Price = p.SellPrice,
            });
        Assert.Equal(HttpStatusCode.Created, sellResponse.StatusCode);
        var sell = (await ReadAsync(sellResponse)).GetProperty("headerId").GetGuid();
        var buy = await PostBuyAsync(seed, dest.Id, security, p.Quantity, p.SellPrice, amount: null, saleDay);
        var before = await StateAsync(sell, buy);

        await using (var db = Db.NewRequestDbContextAsUser(seed.Ledger.UserId))
        {
            var repo = new InvestmentTransactionsRepository(db, TimeProvider.System);
            var refused = await Assert.ThrowsAsync<TransactionVersionConflictException>(() =>
                McpWriteTools.ConvertInKindTransfer(Guard, repo, seed.Ledger.LedgerId, sell, [buy],
                    versions: [1, 4]));
            Assert.Equal(buy, refused.HeaderId);
            Assert.Equal(1, refused.CurrentVersion);
        }
        Assert.Equal(before, await StateAsync(sell, buy));
        await using (var read = Db.NewDbContext())
            Assert.False(await read.TxnHeaders.AnyAsync(h => h.LedgerId == seed.Ledger.LedgerId && h.Action == "transfer_shares"));

        await using (var db = Db.NewRequestDbContextAsUser(seed.Ledger.UserId))
        {
            var repo = new InvestmentTransactionsRepository(db, TimeProvider.System);
            var ok = await McpWriteTools.ConvertInKindTransfer(Guard, repo, seed.Ledger.LedgerId, sell, [buy],
                versions: [1, 1]);
            Assert.True(ok.Ok, ok.RefusalDetail);
        }
        Assert.Equal(2, await VersionAsync(sell));
        Assert.Equal(2, await VersionAsync(buy));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Undoing_an_in_kind_conversion_brings_the_originals_back_at_a_new_version(Boundary.Position p)
    {
        var seed = await SeedAsync();
        var source = await seed.Ledger.AddInvestmentAccountAsync("source brokerage");
        var dest = await seed.Ledger.AddInvestmentAccountAsync("destination brokerage");
        var security = await seed.Ledger.AddSecurityAsync("FAKE", ticker: "FAKE");
        await PostBuyAsync(seed, source.Id, security, p.Quantity, p.BuyPrice, p.Basis,
            new DateTime(2025, 1, 2, 12, 0, 0, DateTimeKind.Utc));
        var saleDay = new DateTime(2026, 1, 20, 12, 0, 0, DateTimeKind.Utc);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var sellResponse = await client.PostAsJsonAsync(Url(seed.Ledger, "investment-transactions"),
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = source.Id, PostedAt = saleDay, Action = "sell",
                SecurityId = security, Shares = -p.Quantity, Price = p.SellPrice,
            });
        Assert.Equal(HttpStatusCode.Created, sellResponse.StatusCode);
        var sell = (await ReadAsync(sellResponse)).GetProperty("headerId").GetGuid();
        var buy = await PostBuyAsync(seed, dest.Id, security, p.Quantity, p.SellPrice, amount: null, saleDay);
        await using (var db = Db.NewRequestDbContextAsUser(seed.Ledger.UserId))
        {
            var repo = new InvestmentTransactionsRepository(db, TimeProvider.System);
            var ok = await McpWriteTools.ConvertInKindTransfer(Guard, repo, seed.Ledger.LedgerId, sell, [buy],
                versions: [1, 1]);
            Assert.True(ok.Ok, ok.RefusalDetail);
        }
        Guid transfer;
        long transferVersion;
        await using (var read = Db.NewDbContext())
        {
            var row = await read.TxnHeaders.AsNoTracking()
                .Where(h => h.LedgerId == seed.Ledger.LedgerId && h.Action == "transfer_shares")
                .Select(h => new { h.Id, h.Version }).SingleAsync();
            transfer = row.Id;
            transferVersion = row.Version;
        }
        Assert.Equal(2, await VersionAsync(sell));

        // The undo is the delete of the transfer; the originals come back, and their version is
        // not the one they carried while hidden.
        using var request = WithIfMatch(HttpMethod.Delete, Url(seed.Ledger, $"investment-transactions/{transfer}"),
            $"\"{transferVersion}\"");
        var undo = await client.SendAsync(request);
        Assert.True(undo.IsSuccessStatusCode, await undo.Content.ReadAsStringAsync());
        Assert.Equal(3, await VersionAsync(sell));
        Assert.Equal(3, await VersionAsync(buy));
    }

    // ---- A snapshot restore never repeats a version --------------------------------------------

    [Fact]
    public async Task A_restore_brings_every_header_back_above_any_version_the_ledger_issued_before_it()
    {
        var seed = await SeedAsync();
        var edited = await PairAsync(seed, -12m, 0);
        var untouched = await PairAsync(seed, -5m, 1);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, seed.Ledger);
        var url = Url(seed.Ledger, $"transactions/{edited}");

        var capture = await client.PostAsJsonAsync(Url(seed.Ledger, "snapshots"), new CreateSnapshotRequest("before"));
        Assert.Equal(HttpStatusCode.OK, capture.StatusCode);
        var snapshot = (await capture.Content.ReadFromJsonAsync<CreateSnapshotResponse>())!.Snapshot!;

        // The header is edited several times after the capture: versions 2, 3 and 4 are issued.
        for (long version = 1; version <= 3; version++)
        {
            var edit = await client.PatchAsJsonAsync(url,
                new PatchTransactionRequest { Payee = $"edit {version}", Version = version });
            Assert.True(edit.IsSuccessStatusCode, await edit.Content.ReadAsStringAsync());
        }
        Assert.Equal(4, await VersionAsync(edited));
        var issued = Math.Max(await VersionAsync(edited), await VersionAsync(untouched));

        var restore = await client.PostAsync(Url(seed.Ledger, $"snapshots/{snapshot.Id}/restore"), content: null);
        Assert.Equal(HttpStatusCode.NoContent, restore.StatusCode);

        // Both come back above everything issued before the restore. The captured version was 1,
        // which a tab opened before the capture still holds for content the restore has put back.
        Assert.True(await VersionAsync(edited) > issued, "a restored header's version exceeds every version issued before");
        Assert.True(await VersionAsync(untouched) > issued, "so does a header that was never edited");
        foreach (var held in new long[] { 1, 2, 3, 4 })
        {
            var before = await StateAsync(edited);
            var stale = await client.PatchAsJsonAsync(url, new PatchTransactionRequest { Payee = "stale", Version = held });
            await AssertConflictAsync(stale, edited, currentVersion: await VersionAsync(edited));
            Assert.Equal(before, await StateAsync(edited));
        }

        // A tab that reads again is accepted.
        var current = await VersionAsync(edited);
        var fresh = await client.PatchAsJsonAsync(url, new PatchTransactionRequest { Payee = "fresh", Version = current });
        Assert.True(fresh.IsSuccessStatusCode, await fresh.Content.ReadAsStringAsync());
        Assert.Equal(current + 1, await VersionAsync(edited));
    }
}
