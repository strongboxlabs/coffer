using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// A merge (or delete) of a shared entity changes what each transaction that used it shows, so it
/// raises that transaction's version once and checks nothing (ADR-0125 D6, rule b): a save from an
/// editor opened before the merge is refused <c>409 transaction-version-conflict</c> with nothing
/// changed, a transaction the merge did not touch keeps its version, and a merge that finds nothing to
/// change bumps nothing. The tag, category and security cases each hold all of it.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class MergeBumpsTransactionVersionsTests : DatabaseTest
{
    public MergeBumpsTransactionVersionsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime Day = new(2026, 3, 2, 12, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(SyntheticLedger ledger, string tail) => $"/api/ledgers/{ledger.LedgerId}/{tail}";

    private async Task<Dictionary<Guid, long>> VersionsAsync(IEnumerable<Guid> headers)
    {
        var ids = headers.ToArray();
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => ids.Contains(h.Id)).ToDictionaryAsync(h => h.Id, h => h.Version);
    }

    private async Task<string?> PayeeAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => h.Id == headerId).Select(h => h.Payee).SingleAsync();
    }

    /// <summary>An editor opened before the merge saves the version it read: refused, nothing changed.</summary>
    private async Task AssertStaleSaveRefusedAsync(HttpClient client, SyntheticLedger ledger, Guid headerId, long opened)
    {
        var payee = await PayeeAsync(headerId);
        var refused = await client.PatchAsJsonAsync(Url(ledger, $"transactions/{headerId}"),
            new PatchTransactionRequest { Payee = "Typed by hand", Version = opened });
        var text = await refused.Content.ReadAsStringAsync();
        Assert.True(refused.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)refused.StatusCode}: {text}");
        Assert.Contains("transaction-version-conflict", text, StringComparison.Ordinal);
        Assert.Equal(payee, await PayeeAsync(headerId));
    }

    private static HttpRequestMessage Delete(string url, long ifMatch)
    {
        var request = new HttpRequestMessage(HttpMethod.Delete, url);
        request.Headers.TryAddWithoutValidation("If-Match", $"\"{ifMatch}\"");
        return request;
    }

    /// <summary>Transactions on a tag merge: a header that carried the folded tag (alone, and together with
    /// the survivor) is bumped once each, an untagged one is not; a merge of a tag nothing carries bumps
    /// nothing; the stale editor is refused.</summary>
    [Fact]
    public async Task A_tag_merge_bumps_each_transaction_that_carried_the_folded_tag_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var source = await ledger.AddBareTagAsync("folded");
        var survivor = await ledger.AddBareTagAsync("survivor");
        var unused = await ledger.AddBareTagAsync("unused");
        var carried = new List<Guid>();
        for (var i = 0; i < 12; i++)
        {
            var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -(i + 1), Day.AddDays(i), $"Payee {i}");
            await ledger.AddTagAsync(leg, "folded");
            carried.Add(await ledger.ResolveHeaderIdAsync(leg));
        }
        await ledger.AddTagAsync(carried[0], "survivor");
        var (otherLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -99m, Day.AddDays(30), "Payee Other");
        var untouched = await ledger.ResolveHeaderIdAsync(otherLeg);
        var opened = await VersionsAsync(carried.Append(untouched));
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        // Nothing carries the tag: the merge changes no transaction, so no transaction is bumped.
        var empty = await client.PostAsJsonAsync(Url(ledger, $"tags/{unused}/merge"), new { intoTagId = survivor, version = 1 });
        Assert.True(empty.IsSuccessStatusCode, await empty.Content.ReadAsStringAsync());
        Assert.Equal(opened, await VersionsAsync(opened.Keys));

        var merged = await client.PostAsJsonAsync(Url(ledger, $"tags/{source}/merge"), new { intoTagId = survivor, version = 1 });
        Assert.True(merged.IsSuccessStatusCode, await merged.Content.ReadAsStringAsync());

        var after = await VersionsAsync(opened.Keys);
        foreach (var header in carried) Assert.Equal(opened[header] + 1, after[header]);
        Assert.Equal(opened[untouched], after[untouched]);
        await AssertStaleSaveRefusedAsync(client, ledger, carried[0], opened[carried[0]]);
        await AssertStaleSaveRefusedAsync(client, ledger, carried[5], opened[carried[5]]);
        Assert.Equal(after, await VersionsAsync(opened.Keys));
    }

    /// <summary>A tag delete takes the tag off every transaction that carried it: each is bumped once.</summary>
    [Fact]
    public async Task A_tag_delete_bumps_each_transaction_that_carried_the_tag_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var tag = await ledger.AddBareTagAsync("doomed");
        var carried = new List<Guid>();
        for (var i = 0; i < 6; i++)
        {
            var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -(i + 1), Day.AddDays(i), $"Payee {i}");
            await ledger.AddTagAsync(leg, "doomed");
            carried.Add(await ledger.ResolveHeaderIdAsync(leg));
        }
        var (otherLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -50m, Day.AddDays(20), "Payee Other");
        var untouched = await ledger.ResolveHeaderIdAsync(otherLeg);
        var opened = await VersionsAsync(carried.Append(untouched));
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        // A refused delete (stale tag version) changes nothing and bumps nothing.
        var stale = await client.SendAsync(Delete(Url(ledger, $"tags/{tag}"), 9));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(opened, await VersionsAsync(opened.Keys));

        var deleted = await client.SendAsync(Delete(Url(ledger, $"tags/{tag}"), 1));
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);

        var after = await VersionsAsync(opened.Keys);
        foreach (var header in carried) Assert.Equal(opened[header] + 1, after[header]);
        Assert.Equal(opened[untouched], after[untouched]);
        await AssertStaleSaveRefusedAsync(client, ledger, carried[2], opened[carried[2]]);
    }

    /// <summary>A category merge moves every transaction's category line: each header is bumped once
    /// (a split with two lines on the folded category once, not twice), one on another category is not.</summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_category_merge_bumps_each_moved_transaction_once(Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var source = await ledger.AddCategoryAsync("Category A");
        var survivor = await ledger.AddCategoryAsync("Category B");
        var elsewhere = await ledger.AddCategoryAsync("Category C");
        var moved = new List<Guid>();
        for (var i = 0; i < 8; i++)
        {
            var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, source.Id, -p.Basis, Day.AddDays(i), $"Payee {i}");
            moved.Add(await ledger.ResolveHeaderIdAsync(leg));
        }
        var (_, split) = await ledger.AddMultiSplitAsync(bank.Id, [(source.Id, -p.Basis), (source.Id, -p.Basis)], Day.AddDays(10));
        moved.Add(split);
        var (otherLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, elsewhere.Id, -p.Basis, Day.AddDays(20), "Payee Other");
        var untouched = await ledger.ResolveHeaderIdAsync(otherLeg);
        var opened = await VersionsAsync(moved.Append(untouched));
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        // A refused merge (stale category version) bumps nothing.
        var stale = await client.PostAsJsonAsync(Url(ledger, $"categories/{source.Id}/merge"), new { targetId = survivor.Id, version = 9 });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(opened, await VersionsAsync(opened.Keys));

        var merged = await client.PostAsJsonAsync(Url(ledger, $"categories/{source.Id}/merge"), new { targetId = survivor.Id, version = 1 });
        Assert.True(merged.IsSuccessStatusCode, await merged.Content.ReadAsStringAsync());

        var after = await VersionsAsync(opened.Keys);
        foreach (var header in moved) Assert.Equal(opened[header] + 1, after[header]);
        Assert.Equal(opened[untouched], after[untouched]);
        await AssertStaleSaveRefusedAsync(client, ledger, moved[0], opened[moved[0]]);
        await AssertStaleSaveRefusedAsync(client, ledger, split, opened[split]);

        // A merge of a category no transaction uses moves none: nothing is bumped.
        var empty = await ledger.AddCategoryAsync("Category D");
        var again = await client.PostAsJsonAsync(Url(ledger, $"categories/{empty.Id}/merge"), new { targetId = survivor.Id, version = 1 });
        Assert.True(again.IsSuccessStatusCode, await again.Content.ReadAsStringAsync());
        Assert.Equal(after, await VersionsAsync(opened.Keys));
    }

    /// <summary>A security merge repoints every line of the folded security: each header with one is
    /// bumped once; a header on another security is not; a dry run and a merge into itself bump nothing.</summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_security_merge_bumps_each_transaction_on_the_folded_security_once(Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var first = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var second = await ledger.AddInvestmentAccountAsync("Brokerage B");
        var source = await ledger.AddSecurityAsync("Index Fund Alias", "IDXA");
        var target = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var other = await ledger.AddSecurityAsync("Bond Fund", "BND");
        var onSource = new List<Guid>();
        foreach (var (account, day) in new[] { (first, 0), (first, 3), (second, 6) })
        {
            var leg = await ledger.AddInvestmentBuyAsync(account.Id, account.HoldingsAccountId!.Value, source, p.Quantity, 1m, Day.AddDays(day));
            onSource.Add(await ledger.ResolveHeaderIdAsync(leg));
        }
        var targetLeg = await ledger.AddInvestmentBuyAsync(first.Id, first.HoldingsAccountId!.Value, target, p.Quantity, 1m, Day.AddDays(9));
        var onTarget = await ledger.ResolveHeaderIdAsync(targetLeg);
        var otherLeg = await ledger.AddInvestmentBuyAsync(first.Id, first.HoldingsAccountId!.Value, other, p.Quantity, 1m, Day.AddDays(12));
        var onOther = await ledger.ResolveHeaderIdAsync(otherLeg);
        await ledger.RecomputeHoldingsAsync();
        var opened = await VersionsAsync(onSource.Append(onTarget).Append(onOther));

        async Task<SecuritiesRepository.MergeSecuritiesOutcome> MergeAsync(Guid from, Guid into, bool dryRun)
        {
            await using var context = Db.NewRequestDbContextAsUser(ledger.UserId);
            return await new SecuritiesRepository(context, TimeProvider.System)
                .MergeSecuritiesAsync(ledger.LedgerId, from, into, dryRun);
        }

        // A dry run and a merge into itself change nothing.
        Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.Ok, (await MergeAsync(source, target, dryRun: true)).Result);
        Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.SameSecurity, (await MergeAsync(source, source, dryRun: false)).Result);
        Assert.Equal(opened, await VersionsAsync(opened.Keys));

        Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.Ok, (await MergeAsync(source, target, dryRun: false)).Result);

        var after = await VersionsAsync(opened.Keys);
        foreach (var header in onSource) Assert.Equal(opened[header] + 1, after[header]);
        Assert.Equal(opened[onTarget], after[onTarget]);
        Assert.Equal(opened[onOther], after[onOther]);

        // An editor opened on a repointed buy before the merge is refused, and nothing changes.
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var refused = await client.PatchAsJsonAsync(
            Url(ledger, $"investment-transactions/{onSource[0]}?account_id={first.Id}"),
            new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = first.Id, Action = "buy", SecurityId = target, Shares = p.Quantity, Price = 2m,
                PostedAt = Day, Version = opened[onSource[0]],
            });
        var text = await refused.Content.ReadAsStringAsync();
        Assert.True(refused.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)refused.StatusCode}: {text}");
        Assert.Contains("transaction-version-conflict", text, StringComparison.Ordinal);
        Assert.Equal(after, await VersionsAsync(opened.Keys));
    }
}
