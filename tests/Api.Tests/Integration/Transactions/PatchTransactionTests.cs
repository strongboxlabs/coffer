using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// End-to-end checks for
/// <c>PATCH /api/ledgers/{ledgerId}/transactions/{headerId}</c>
/// under ADR-0025. The endpoint applies header-field edits AND
/// reshapes the postings list in one atomic transaction. Tests
/// pin the postings reshape semantics (reconcile-by-legId,
/// single↔split conversion, reorder) plus the header-field
/// semantics migration 230 introduced (presence, not nullness:
/// an omitted field is left alone, a null one is CLEARED, and the
/// feed's values are captured to txn_header_originals on the first
/// edit), the validation surface and cross-ledger guards.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class PatchTransactionTests : DatabaseTest
{
    public PatchTransactionTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> AuthedClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookieValue = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            HandleCookies = false,
        });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookieValue}");
        return client;
    }

    private static HttpRequestMessage Patch(
        Guid ledgerId, Guid headerId, PatchTransactionRequest body) =>
        new(HttpMethod.Patch,
            $"/api/ledgers/{ledgerId}/transactions/{headerId}")
        { Content = JsonContent.Create(body) };

    /// <summary>
    /// PATCH with a hand-written body. The typed DTO cannot express the
    /// distinction migration 230 turns on — a serialized
    /// <c>PatchTransactionRequest</c> omits its null properties, so "clear the
    /// payee" and "don't touch the payee" go over the wire identically. Tests
    /// for that distinction have to state the JSON.
    /// </summary>
    private static HttpRequestMessage PatchJson(
        Guid ledgerId, Guid headerId, string json) =>
        new(HttpMethod.Patch,
            $"/api/ledgers/{ledgerId}/transactions/{headerId}")
        {
            Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json"),
        };

    private async Task<Seed> SeedSingleAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("groceries");
        var toiletries = await ledger.AddCategoryAsync("toiletries");
        var (bankLegId, _) = await ledger.AddTransactionPairAsync(
            bank.Id, groceries.Id, -10m,
            new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc),
            payee: "Original Payee");
        var headerId = await ledger.ResolveHeaderIdAsync(bankLegId);
        return new Seed(ledger, headerId, bank.Id, groceries.Id, toiletries.Id, bankLegId);
    }

    private sealed record Seed(
        SyntheticLedger Ledger,
        Guid HeaderId,
        Guid BankId,
        Guid GroceriesId,
        Guid ToiletriesId,
        Guid BankLegId);

    // -- Header-only path (unchanged from pre-ADR-0025) ----------------

    [Fact]
    public async Task Patch_header_fields_write_the_canonical_row()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        DateTime feedPostedAt;
        string? feedPayee;
        await using (var before = Db.NewDbContext())
        {
            var h = await before.TxnHeaders.AsNoTracking()
                .SingleAsync(x => x.Id == seed.HeaderId);
            feedPostedAt = h.PostedAt;
            feedPayee = h.Payee;
        }

        var newDate = new DateTime(2026, 2, 14, 0, 0, 0, DateTimeKind.Utc);
        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest
            {
                Payee = "Cleaned-up Payee",
                Notes = new TransactionNotesRequest { Side = seed.BankId, Memo = "lunch with a friend" },
                PostedAt = newDate,
            }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == seed.HeaderId);
        Assert.Equal("Cleaned-up Payee", header.Payee);
        // A one-split's memo is the writing side's own, on its leg.
        Assert.Null(header.Memo);
        Assert.Equal("lunch with a friend", await LegMemoAsync(seed.BankLegId));
        Assert.Equal(newDate, header.PostedAt);

        // ...and the feed's values are still recoverable. This is the half of
        // migration 230 that is easy to drop: mutating the canonical row is the
        // obvious part, capturing what it used to say is the part that keeps
        // payee recall and "reset to original" possible.
        var original = await db.TxnHeaderOriginals.AsNoTracking()
            .SingleAsync(o => o.HeaderId == seed.HeaderId);
        Assert.Equal(feedPayee, original.Payee);
        Assert.Equal(feedPostedAt, original.PostedAt);
    }

    [Fact]
    public async Task Patch_leaves_omitted_header_fields_alone()
    {
        var seed = await SeedSingleAsync();
        await seed.Ledger.SetSideMemoAsync(seed.BankLegId, seed.BankId, "first memo", seed.BankId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest { Payee = "second payee" }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == seed.HeaderId);
        Assert.Equal("second payee", header.Payee);
        Assert.Equal("first memo", await LegMemoAsync(seed.BankLegId));
    }

    private async Task<string?> LegMemoAsync(Guid legId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnLegs.AsNoTracking().Where(l => l.Id == legId).Select(l => l.LegMemo).SingleAsync();
    }

    [Fact]
    public async Task Patch_clears_a_header_field_sent_as_null()
    {
        // Migration 230. An override layer that stores user edits in nullable
        // columns with no companion "is overridden" marker makes NULL mean both
        // "not overridden" and "overridden to empty", and a COALESCE always
        // chooses the former: emptying the payee box would save successfully
        // and hand the old text straight back.
        var seed = await SeedSingleAsync();
        await seed.Ledger.EditHeaderAsync(seed.BankLegId, payee: "Typo Payeee");
        await seed.Ledger.SetSideMemoAsync(seed.BankLegId, seed.BankId, "wrong memo", seed.BankId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        // Sent as raw JSON: the point is the wire shape. An explicit null is a
        // request to clear; a key the body omits (check_number here) is not.
        var response = await client.SendAsync(PatchJson(seed.Ledger.LedgerId, seed.HeaderId,
            $$$"""{"payee": null, "notes": {"side": "{{{seed.BankId}}}", "memo": null}}"""));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == seed.HeaderId);
        Assert.Null(header.Payee);
        Assert.Null(header.Memo);
        Assert.Null(await LegMemoAsync(seed.BankLegId));
    }

    [Fact]
    public async Task Patch_with_an_explicit_null_posted_date_is_rejected()
    {
        // posted_at is NOT NULL, so there is no cleared state to move to. Saying
        // so beats ignoring the field: a PATCH that reports success and changes
        // nothing is the failure 230 set out to remove, and silently honouring
        // four fields out of five would reinstate it.
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(PatchJson(seed.Ledger.LedgerId, seed.HeaderId,
            "{\"postedAt\": null}"));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var problem = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("transaction-date-null", problem.GetProperty("code").GetString());
        Assert.DoesNotContain("transactedAt", problem.GetProperty("detail").GetString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Patch_with_an_explicit_null_tax_date_clears_it()
    {
        // transacted_at is nullable since migration 305 (NULL = not entered), so an
        // explicit null is a clear like any other header field's, not a 422.
        var seed = await SeedSingleAsync();
        var entered = new DateTime(2025, 12, 29, 0, 0, 0, DateTimeKind.Utc);
        await seed.Ledger.EditHeaderAsync(seed.BankLegId, transactedAt: entered);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(PatchJson(seed.Ledger.LedgerId, seed.HeaderId,
            "{\"transactedAt\": null}"));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == seed.HeaderId);
        Assert.Null(header.TransactedAt);
        Assert.Equal(new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc), header.PostedAt);
    }

    [Fact]
    public async Task Patch_clearing_a_tax_date_that_was_never_entered_changes_nothing()
    {
        // A clear onto NULL is not an edit: it is accepted (the body names a field),
        // writes nothing, and on a row never edited captures no originals.
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(PatchJson(seed.Ledger.LedgerId, seed.HeaderId,
            "{\"transactedAt\": null}"));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        Assert.Null((await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == seed.HeaderId)).TransactedAt);
        Assert.False(await db.TxnHeaderOriginals.AsNoTracking().AnyAsync(o => o.HeaderId == seed.HeaderId));
    }

    [Fact]
    public async Task Patch_captures_the_original_once_not_on_every_edit()
    {
        // "Original" means what the FEED said, not what the row said before the
        // most recent edit. Re-capturing would quietly redefine it and make a
        // reset restore the second-to-last value.
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        string? feedPayee;
        await using (var before = Db.NewDbContext())
            feedPayee = (await before.TxnHeaders.AsNoTracking()
                .SingleAsync(x => x.Id == seed.HeaderId)).Payee;

        foreach (var name in new[] { "first edit", "second edit" })
        {
            var r = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
                new PatchTransactionRequest { Payee = name }));
            Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        }

        await using var db = Db.NewDbContext();
        var original = await db.TxnHeaderOriginals.AsNoTracking()
            .SingleAsync(o => o.HeaderId == seed.HeaderId);
        Assert.Equal(feedPayee, original.Payee);
        Assert.NotEqual("first edit", original.Payee);
    }

    [Fact]
    public async Task Patch_returns_resolved_entry_when_account_id_supplied()
    {
        // The SPA passes ?account_id=<viewing-account> on PATCH so
        // the server can return the freshly-resolved entry for
        // in-place row swap (mutateEntries) without a window
        // refresh. Pins the response shape: status 200 + the header's
        // entries in that register, here one kind=txn entry whose `id` is
        // the saved leg id (so the SPA can round-trip a re-edit without
        // losing identity).
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(new HttpRequestMessage(
            HttpMethod.Patch,
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions/{seed.HeaderId}?account_id={seed.BankId}")
            {
                Content = JsonContent.Create(new PatchTransactionRequest
                {
                    Payee = "Renamed Payee",
                }),
            });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var entry = Assert.Single(doc.RootElement.GetProperty("entries").EnumerateArray());
        Assert.Equal("txn", entry.GetProperty("kind").GetString());
        var txn = entry.GetProperty("txn");
        Assert.Equal(seed.BankLegId, txn.GetProperty("id").GetGuid());
        Assert.Equal("Renamed Payee", txn.GetProperty("payee").GetString());
    }

    [Fact]
    public async Task Patch_returns_group_entry_when_single_becomes_split()
    {
        // Pin the most important shape-change: when a single-row
        // PATCH adds postings, the response must be a kind=group
        // entry with the new leg ids — without those the SPA's
        // next re-edit can't reference the new legs by id and the
        // server would treat them as new postings.
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(new HttpRequestMessage(
            HttpMethod.Patch,
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions/{seed.HeaderId}?account_id={seed.BankId}")
            {
                Content = JsonContent.Create(new PatchTransactionRequest
                {
                    Postings = new PatchTransactionPostings
                    {
                        SourceAccountId = seed.BankId,
                        Items = new[]
                        {
                            new TransactionPosting
                            {
                                LegId = seed.BankLegId,
                                CounterpartyAccountId = seed.GroceriesId,
                                Amount = -6m,
                            },
                            new TransactionPosting
                            {
                                CounterpartyAccountId = seed.ToiletriesId,
                                Amount = -4m,
                            },
                        },
                    },
                }),
            });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var entry = Assert.Single(doc.RootElement.GetProperty("entries").EnumerateArray());
        Assert.Equal("group", entry.GetProperty("kind").GetString());
        var legs = entry.GetProperty("legs");
        Assert.Equal(2, legs.GetArrayLength());
        // Both legs are on the source account (we asked for the
        // bank-account view) and carry real ids the SPA can echo
        // back on the next edit.
        foreach (var leg in legs.EnumerateArray())
        {
            Assert.NotEqual(Guid.Empty, leg.GetProperty("id").GetGuid());
            Assert.Equal(seed.BankId, leg.GetProperty("accountId").GetGuid());
        }
    }

    [Fact]
    public async Task Patch_persists_check_number_to_the_header()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest { CheckNumber = "9981" }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == seed.HeaderId);
        Assert.Equal("9981", header.CheckNumber);
    }

    // -- Postings reshape: edit-in-place ------------------------------

    [Fact]
    public async Task Patch_with_postings_updates_amounts_canonically_on_txn_legs()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = seed.BankId,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            LegId = seed.BankLegId,
                            CounterpartyAccountId = seed.GroceriesId,
                            Amount = -12.50m,
                        },
                    },
                },
                Notes = new TransactionNotesRequest { Side = seed.BankId, Memo = "updated" },
            }));
        // PATCH with postings + an inferred account_id (from
        // postings.SourceAccountId) returns the resolved entry so
        // the SPA can patch the row in-place via mutateEntries.
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == seed.HeaderId)
            .ToListAsync();
        Assert.Equal(2, legs.Count);
        Assert.Equal(-12.50m, legs.Single(l => l.AccountId == seed.BankId).Amount);
        Assert.Equal(12.50m, legs.Single(l => l.AccountId == seed.GroceriesId).Amount);
        Assert.Equal("updated", legs.Single(l => l.AccountId == seed.BankId).LegMemo);
    }

    [Fact]
    public async Task Patch_converts_single_to_split_by_adding_postings()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        // Convert the original 1-posting transaction into 3 postings
        // by keeping the existing leg + adding two new ones.
        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = seed.BankId,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            LegId = seed.BankLegId,
                            CounterpartyAccountId = seed.GroceriesId,
                            Amount = -4m,
                        },
                        new TransactionPosting
                        {
                            CounterpartyAccountId = seed.ToiletriesId,
                            Amount = -3m,
                        },
                        new TransactionPosting
                        {
                            CounterpartyAccountId = seed.GroceriesId,
                            Amount = -3m,
                        },
                    },
                },
            }));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == seed.HeaderId)
            .OrderBy(l => l.PostingIndex)
            .ToListAsync();
        Assert.Equal(6, legs.Count);
        Assert.Equal(new[] { 0, 0, 1, 1, 2, 2 }, legs.Select(l => l.PostingIndex).ToArray());
        Assert.Equal(0m, legs.Sum(l => l.Amount));
        // Source side still totals the seeded amount (the conversion preserved the
        // original transaction amount via per-posting splits).
        Assert.Equal(-10m, legs.Where(l => l.AccountId == seed.BankId).Sum(l => l.Amount));
    }

    [Fact]
    public async Task Patch_converts_split_to_single_by_dropping_all_but_one_posting()
    {
        // Seed a 3-posting transaction directly.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("groceries");
        var toiletries = await ledger.AddCategoryAsync("toiletries");
        var (originIds, headerId) = await ledger.AddMultiSplitAsync(
            bank.Id,
            new[]
            {
                (groceries.Id, -4m),
                (toiletries.Id, -3m),
                (groceries.Id, -3m),
            },
            new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc));

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Keep only the first posting; drop the other two.
        var response = await client.SendAsync(Patch(ledger.LedgerId, headerId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = bank.Id,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            LegId = originIds[0],
                            CounterpartyAccountId = groceries.Id,
                            Amount = -10m,
                        },
                    },
                },
            }));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId)
            .ToListAsync();
        Assert.Equal(2, legs.Count);
        Assert.All(legs, l => Assert.Equal(0, l.PostingIndex));
        Assert.Equal(-10m, legs.Single(l => l.AccountId == bank.Id).Amount);
    }

    [Fact]
    public async Task Patch_reorders_postings_by_items_order()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("groceries");
        var toiletries = await ledger.AddCategoryAsync("toiletries");
        var (originIds, headerId) = await ledger.AddMultiSplitAsync(
            bank.Id,
            new[] { (groceries.Id, -4m), (toiletries.Id, -3m) },
            new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc));

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Swap the postings: pre-existing index 1 → new index 0,
        // pre-existing index 0 → new index 1.
        var response = await client.SendAsync(Patch(ledger.LedgerId, headerId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = bank.Id,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            LegId = originIds[1],
                            CounterpartyAccountId = toiletries.Id,
                            Amount = -3m,
                        },
                        new TransactionPosting
                        {
                            LegId = originIds[0],
                            CounterpartyAccountId = groceries.Id,
                            Amount = -4m,
                        },
                    },
                },
            }));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId)
            .OrderBy(l => l.PostingIndex)
            .ThenBy(l => l.Id)
            .ToListAsync();
        // Leg originIds[1] should now be at posting_index 0;
        // originIds[0] at posting_index 1.
        Assert.Equal(0, legs.Single(l => l.Id == originIds[1]).PostingIndex);
        Assert.Equal(1, legs.Single(l => l.Id == originIds[0]).PostingIndex);
    }

    [Fact]
    public async Task Patch_rejects_two_postings_that_carry_the_same_legId()
    {
        // Before the guard this returned 200 and silently destroyed a posting:
        // both items resolve to ONE tracked row, the last array position wins, the
        // earlier one writes nothing, and the header ends up with fewer postings
        // than the request listed plus a hole in posting_index — which then trips
        // the `posting_index > 0` split detectors and the `posting_index = 0`
        // canonical-leg lookup. Only a malformed client does this, but "malformed
        // client" is not a reason to lose a user's data quietly.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("groceries");
        var toiletries = await ledger.AddCategoryAsync("toiletries");
        var (originIds, headerId) = await ledger.AddMultiSplitAsync(
            bank.Id,
            new[] { (groceries.Id, -4m), (toiletries.Id, -3m) },
            new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc));

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var response = await client.SendAsync(Patch(ledger.LedgerId, headerId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = bank.Id,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            LegId = originIds[0],
                            CounterpartyAccountId = groceries.Id,
                            Amount = -4m,
                        },
                        // Same legId as above.
                        new TransactionPosting
                        {
                            LegId = originIds[0],
                            CounterpartyAccountId = toiletries.Id,
                            Amount = -3m,
                        },
                    },
                },
            }));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var problem = await response.Content.ReadAsStringAsync();
        Assert.Contains("transaction-posting-leg-id-duplicated", problem);

        // And the transaction is untouched — a rejected reshape must not have
        // partially applied.
        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId)
            .OrderBy(l => l.PostingIndex)
            .ToListAsync();
        Assert.Equal(4, legs.Count);
        Assert.Equal(new[] { 0, 0, 1, 1 }, legs.Select(l => l.PostingIndex).ToArray());
        Assert.Contains(originIds[1], legs.Select(l => l.Id));
    }

    [Fact]
    public async Task Patch_compacts_posting_index_when_a_MIDDLE_posting_is_dropped()
    {
        // The existing drop test keeps the FIRST posting, which already sat at
        // index 0 — so compaction was true by construction and nothing asserted
        // it. A regression that preserved the survivors' original indexes would
        // leave a hole at 1, and several readers key off `posting_index > 0`
        // meaning "split" and `posting_index == 0` meaning "the canonical leg":
        // a hole makes a split render as a single-row transaction, or the
        // reverse. This pins the compaction AND the survivors' relative order.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var alpha = await ledger.AddCategoryAsync("alpha");
        var bravo = await ledger.AddCategoryAsync("bravo");
        var charlie = await ledger.AddCategoryAsync("charlie");
        var (originIds, headerId) = await ledger.AddMultiSplitAsync(
            bank.Id,
            new[] { (alpha.Id, -4m), (bravo.Id, -3m), (charlie.Id, -2m) },
            new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc));

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // Drop the MIDDLE posting (bravo, index 1); keep alpha then charlie.
        var response = await client.SendAsync(Patch(ledger.LedgerId, headerId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = bank.Id,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            LegId = originIds[0],
                            CounterpartyAccountId = alpha.Id,
                            Amount = -4m,
                        },
                        new TransactionPosting
                        {
                            LegId = originIds[2],
                            CounterpartyAccountId = charlie.Id,
                            Amount = -2m,
                        },
                    },
                },
            }));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId)
            .OrderBy(l => l.PostingIndex)
            .ThenBy(l => l.Id)
            .ToListAsync();

        // Two postings, two legs each, indexes 0 and 1 — no hole where bravo was.
        Assert.Equal(4, legs.Count);
        Assert.Equal(new[] { 0, 0, 1, 1 }, legs.Select(l => l.PostingIndex).ToArray());
        // ...and the survivors kept their relative order rather than being
        // renumbered arbitrarily.
        Assert.Equal(0, legs.Single(l => l.Id == originIds[0]).PostingIndex);
        Assert.Equal(1, legs.Single(l => l.Id == originIds[2]).PostingIndex);
        Assert.DoesNotContain(originIds[1], legs.Select(l => l.Id));
    }

    // `Patch_with_postings_drops_existing_leg_overrides` lived here. It seeded a
    // txn_leg_overrides row and asserted the reshape deleted it. Migration 230
    // dropped that table — zero rows in every database, never written by the
    // API — so the test's premise, and its raw-SQL fixture, went with it. The
    // reshape's real contract (the kept leg carries the new amount) is covered
    // by Patch_with_postings_updates_amounts_canonically_on_txn_legs above.

    // -- Validation surface ------------------------------------------

    [Fact]
    public async Task Patch_returns_422_when_no_header_fields_and_no_postings()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest()));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("transaction-patch-empty",
            doc.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Patch_returns_422_posting_leg_not_in_header()
    {
        var seed = await SeedSingleAsync();
        var foreignLeg = Guid.NewGuid(); // not in any header

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = seed.BankId,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            LegId = foreignLeg,
                            CounterpartyAccountId = seed.GroceriesId,
                            Amount = -1m,
                        },
                    },
                },
            }));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("transaction-posting-leg-not-in-header",
            doc.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Patch_returns_422_source_account_mismatch_when_account_has_no_legs_on_header()
    {
        var seed = await SeedSingleAsync();
        // Add a third account in the ledger that has no legs on
        // the test header — supplying it as sourceAccountId means
        // the SPA is trying to move the transaction across accounts
        // via this endpoint, which we explicitly reject.
        var unrelated = await seed.Ledger.AddBankAccountAsync($"unrelated-{Guid.NewGuid():N}");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = unrelated.Id,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            CounterpartyAccountId = seed.BankId,
                            Amount = -1m,
                        },
                    },
                },
            }));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("transaction-source-account-mismatch",
            doc.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Patch_accepts_zero_amount_in_a_postings_reshape()
    {
        // Companion to PostCreateTransactionTests' positive zero-
        // amount test. Reshaping a single-leg row into a 2-posting
        // split where one posting is zero-amount (the merge-into-paycheck
        // case) must succeed end-to-end — the validator was relaxed
        // because the editor surfaces paycheck splits with zero-amount
        // placeholder lines (a surtax line, a contribution-cap line).
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest
            {
                Postings = new PatchTransactionPostings
                {
                    SourceAccountId = seed.BankId,
                    Items = new[]
                    {
                        new TransactionPosting
                        {
                            LegId = seed.BankLegId,
                            CounterpartyAccountId = seed.GroceriesId,
                            Amount = -25m,
                        },
                        new TransactionPosting
                        {
                            CounterpartyAccountId = seed.GroceriesId,
                            Amount = 0m,
                        },
                    },
                },
            }));
        // 200 OK (not 204): the endpoint returns the freshly-
        // resolved register entry when the body's Postings carries
        // a SourceAccountId, so the SPA can patch the row in place.
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == seed.HeaderId)
            .ToListAsync();
        // 2 postings × 2 legs = 4. Two of them are zero-amount.
        Assert.Equal(4, legs.Count);
        Assert.Equal(2, legs.Count(l => l.Amount == 0m));
    }

    [Fact]
    public async Task Patch_returns_422_ledger_not_visible_when_user_has_no_grant()
    {
        var seed = await SeedSingleAsync();
        var otherLedger = await SyntheticLedger.CreateAsync(Db);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, otherLedger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest { Payee = "should be rejected" }));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("ledger-not-visible",
            doc.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Patch_returns_422_transaction_not_in_ledger_when_header_belongs_elsewhere()
    {
        var seed = await SeedSingleAsync();
        var otherLedger = await SyntheticLedger.CreateAsync(Db);
        var otherBank = await otherLedger.AddBankAccountAsync("checking");
        var otherCategory = await otherLedger.AddCategoryAsync("groceries");
        var (otherLegId, _) = await otherLedger.AddTransactionPairAsync(
            otherBank.Id, otherCategory.Id, -1m,
            new DateTime(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc));
        var foreignHeaderId = await otherLedger.ResolveHeaderIdAsync(otherLegId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, foreignHeaderId,
            new PatchTransactionRequest { Payee = "should be rejected" }));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("transaction-not-in-ledger",
            doc.RootElement.GetProperty("code").GetString());
    }

    // -- Approve via PATCH (slice 2c.6a) --------------------------------
    // Replaces the prior dedicated POST /approve endpoint. PATCH with
    // `approve: true` clears needs_review in the same atomic Postgres
    // transaction as any header / postings edits in the same body.

    private async Task SetNeedsReviewAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            UPDATE txn_headers SET needs_review = true WHERE id = {headerId};");
    }

    [Fact]
    public async Task Patch_with_approve_clears_needs_review()
    {
        var seed = await SeedSingleAsync();
        await SetNeedsReviewAsync(seed.HeaderId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest { Approve = true }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var row = await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == seed.HeaderId);
        Assert.False(row.NeedsReview);
    }

    [Fact]
    public async Task Patch_with_approve_and_edits_applies_both_atomically()
    {
        // The typical bank-feed flow: user reviews a needs_review row,
        // sets a category override (via payee/memo edits and / or a
        // postings reshape), and approves — all in one round-trip.
        var seed = await SeedSingleAsync();
        await SetNeedsReviewAsync(seed.HeaderId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest
            {
                Payee = "Grocery Store",
                Approve = true,
            }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == seed.HeaderId);
        Assert.False(header.NeedsReview);
        Assert.Equal("Grocery Store", header.Payee);
    }

    [Fact]
    public async Task Patch_with_approve_is_idempotent_on_already_approved_row()
    {
        var seed = await SeedSingleAsync();
        // Seeded row defaults to needs_review=false. Approving again
        // is a no-op success, not a 422.
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest { Approve = true }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var row = await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == seed.HeaderId);
        Assert.False(row.NeedsReview);
    }

    [Fact]
    public async Task Patch_with_only_approve_false_returns_422_transaction_patch_empty()
    {
        // Empty-body validation still fires when approve is explicitly
        // false (or absent) AND no other field is supplied.
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest { Approve = false }));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("transaction-patch-empty",
            doc.RootElement.GetProperty("code").GetString());
    }

    // -- Tags as first-class (slice 2c.6b) ------------------------------
    // The body's `notes.tags`, written from `notes.side`. Replace semantics:
    // omitted → untouched, [] → cleared, [...] → set matches. On a one-split
    // the set is the writing side's own, on its leg. Tag dictionary is
    // per-ledger; unknown names are created on first use; names that share a
    // tag_name_key are one tag, with first-use spelling preserved.

    private static PatchTransactionRequest TagsFromBank(Seed seed, params string[] tags) =>
        new() { Notes = new TransactionNotesRequest { Side = seed.BankId, Tags = tags } };

    /// <summary>The tags stored on the bank side's leg, and that none sit on the header.</summary>
    private async Task<IReadOnlyList<string>> CurrentTagsForHeaderAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        Assert.False(await db.TxnHeaderTags.AsNoTracking().AnyAsync(p => p.HeaderId == headerId),
            "a one-split carries no header tags");
        return await (from l in db.TxnLegs.AsNoTracking()
                      where l.HeaderId == headerId
                      join a in db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                      where a.AccountType == "bank"
                      join p in db.TxnLegTags.AsNoTracking() on l.Id equals p.LegId
                      join t in db.Tags.AsNoTracking() on p.TagId equals t.Id
                      orderby t.Name
                      select t.Name)
            .ToListAsync();
    }

    [Fact]
    public async Task Patch_with_tags_creates_unknown_tags_and_attaches_them()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed, "food", "travel")));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        Assert.Equal(new[] { "food", "travel" }, await CurrentTagsForHeaderAsync(seed.HeaderId));
    }

    [Fact]
    public async Task Patch_with_tags_reuses_existing_tag_rows_within_the_ledger()
    {
        var seed = await SeedSingleAsync();
        // Pre-create the "food" tag on a different header. The
        // subsequent PATCH should reuse this tag id, not create a
        // second tag with the same name.
        var (otherLegId, _) = await seed.Ledger.AddTransactionPairAsync(
            seed.BankId, seed.GroceriesId, -5m,
            new DateTime(2026, 2, 1, 12, 0, 0, DateTimeKind.Utc));
        await seed.Ledger.SetSideTagsAsync(otherLegId, seed.BankId, ["food"], seed.BankId);
        Guid existingTagId;
        await using (var before = Db.NewDbContext())
            existingTagId = await before.Tags.Where(t => t.LedgerId == seed.Ledger.LedgerId && t.Name == "food")
                .Select(t => t.Id).SingleAsync();

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed, "food")));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        // Exactly one tag row named "food" in this ledger.
        var foodCount = await db.Tags.AsNoTracking()
            .CountAsync(t => t.LedgerId == seed.Ledger.LedgerId && t.Name == "food");
        Assert.Equal(1, foodCount);
        // The PATCHed side's pairing uses the pre-existing id.
        var pairing = await db.TxnLegTags.AsNoTracking()
            .SingleAsync(p => p.LegId == seed.BankLegId);
        Assert.Equal(existingTagId, pairing.TagId);
    }

    [Fact]
    public async Task Patch_with_tags_is_case_insensitive_within_ledger()
    {
        var seed = await SeedSingleAsync();
        // First PATCH creates "Food" (capitalized).
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);
        await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed, "Food")));

        // Second PATCH on a different header uses "FOOD". Same tag
        // row reused; the dictionary still has just one entry.
        var (otherLegId, _) = await seed.Ledger.AddTransactionPairAsync(
            seed.BankId, seed.GroceriesId, -5m,
            new DateTime(2026, 2, 1, 12, 0, 0, DateTimeKind.Utc));
        var otherHeaderId = await seed.Ledger.ResolveHeaderIdAsync(otherLegId);
        await client.SendAsync(Patch(seed.Ledger.LedgerId, otherHeaderId,
            TagsFromBank(seed, "FOOD")));

        await using var db = Db.NewDbContext();
        var foodRows = await db.Tags.AsNoTracking()
            .Where(t => t.LedgerId == seed.Ledger.LedgerId)
            .ToListAsync();
        Assert.Single(foodRows);
        Assert.Equal("Food", foodRows[0].Name); // first-use casing wins
    }

    [Fact]
    public async Task Patch_with_empty_tags_array_clears_all_tags()
    {
        var seed = await SeedSingleAsync();
        await seed.Ledger.SetSideTagsAsync(seed.BankLegId, seed.BankId, ["food", "travel"], seed.BankId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);
        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed)));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        Assert.Empty(await CurrentTagsForHeaderAsync(seed.HeaderId));
    }

    [Fact]
    public async Task Patch_with_tags_diffs_existing_pairings()
    {
        var seed = await SeedSingleAsync();
        await seed.Ledger.SetSideTagsAsync(seed.BankLegId, seed.BankId, ["food", "travel"], seed.BankId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed, "food", "lunch")));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        Assert.Equal(new[] { "food", "lunch" }, await CurrentTagsForHeaderAsync(seed.HeaderId));
    }

    [Fact]
    public async Task Patch_with_omitted_tags_leaves_existing_tags_untouched()
    {
        var seed = await SeedSingleAsync();
        await seed.Ledger.SetSideTagsAsync(seed.BankLegId, seed.BankId, ["food"], seed.BankId);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);
        // PATCH touches only payee — no notes, so the tags must be left alone.
        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest { Payee = "Updated Payee" }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        Assert.Equal(new[] { "food" }, await CurrentTagsForHeaderAsync(seed.HeaderId));
    }

    [Fact]
    public async Task Patch_with_duplicate_tag_names_is_deduplicated()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed, "food", "Food", "FOOD")));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        Assert.Equal(new[] { "food" }, await CurrentTagsForHeaderAsync(seed.HeaderId));
    }

    [Fact]
    public async Task Patch_with_empty_tag_name_returns_422_transaction_tag_empty()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed, "food", "   ")));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("transaction-tag-empty",
            doc.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Patch_with_too_long_tag_name_returns_422_transaction_tag_too_long()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var longName = new string('x', 65);
        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed, longName)));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("transaction-tag-too-long",
            doc.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Patch_with_too_many_tags_returns_422_transaction_tags_too_many()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var tooMany = Enumerable.Range(0, 21).Select(i => $"tag{i}").ToArray();
        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            TagsFromBank(seed, tooMany)));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("transaction-tags-too-many",
            doc.RootElement.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Patch_with_tags_and_other_edits_applies_atomically()
    {
        var seed = await SeedSingleAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.SendAsync(Patch(seed.Ledger.LedgerId, seed.HeaderId,
            new PatchTransactionRequest
            {
                Payee = "Grocery Store",
                Notes = new TransactionNotesRequest
                {
                    Side = seed.BankId, Memo = "weekend grocery run", Tags = ["food", "weekly"],
                },
                Approve = true,
            }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == seed.HeaderId);
        Assert.Equal("Grocery Store", header.Payee);
        Assert.Equal("weekend grocery run", await LegMemoAsync(seed.BankLegId));
        Assert.False(header.NeedsReview);
        Assert.Equal(new[] { "food", "weekly" }, await CurrentTagsForHeaderAsync(seed.HeaderId));
    }
}
