using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reminders;

/// <summary>
/// A category merge, a security merge, a tag merge and a tag delete rewrite a reminder's TEMPLATE
/// (its legs, its security, its tags), and the reminder editor holds and checks only the SERIES
/// version (ADR-0126 D11). So each writer also raises the version of every series whose template it
/// rewrote, once, with no check (ADR-0126 D2 rule b): an editor opened before the merge is refused
/// <c>409 reminders-version-conflict</c> with nothing changed instead of rebuilding the template on the
/// merged-away entity; a series whose template the writer did not touch keeps its version; a writer
/// that finds no template to change bumps no series.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ReminderTemplateMergeBumpsTests : DatabaseTest
{
    public ReminderTemplateMergeBumpsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(SyntheticLedger ledger, string tail) => $"/api/ledgers/{ledger.LedgerId}/{tail}";

    private static HttpRequestMessage Delete(string url, long ifMatch)
    {
        var request = new HttpRequestMessage(HttpMethod.Delete, url);
        request.Headers.TryAddWithoutValidation("If-Match", $"\"{ifMatch}\"");
        return request;
    }

    private async Task<Guid> CreateBankAsync(
        HttpClient client, SyntheticLedger ledger, Guid bank, Guid counterparty, decimal amount, string payee,
        string[]? tags = null)
    {
        var response = await client.PostAsJsonAsync(Url(ledger, "reminders"), new CreateReminderRequest
        {
            Rrule = "FREQ=MONTHLY;BYMONTHDAY=1",
            StartDate = new DateOnly(2026, 1, 1),
            Payee = payee,
            SourceAccountId = bank,
            Postings = [new TransactionPosting { CounterpartyAccountId = counterparty, Amount = amount }],
            Notes = tags is null ? null : new TransactionNotesRequest { Side = bank, Tags = tags },
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;
    }

    private static async Task<ReminderDetail> ReadAsync(HttpClient client, SyntheticLedger ledger, Guid series)
        => (await client.GetFromJsonAsync<ReminderDetail>(Url(ledger, $"reminders/{series}")))!;

    /// <summary>What an editor loads of a template, without the leg ids a save regenerates.</summary>
    private static string Shape(ReminderDetail d) => JsonSerializer.Serialize(new
    {
        d.Payee,
        d.Memo,
        d.Tags,
        Legs = d.Legs.OrderBy(l => l.PostingIndex).ThenBy(l => l.AccountId)
            .Select(l => new { l.AccountId, l.PostingIndex, l.Amount, l.SecurityId, l.Quantity, l.UnitPrice, l.LegTags }),
    });

    private async Task<Dictionary<Guid, long>> SeriesVersionsAsync(IEnumerable<Guid> series)
    {
        var ids = series.ToArray();
        await using var db = Db.NewDbContext();
        return await db.RecurringTransactions.AsNoTracking().Where(r => ids.Contains(r.Id))
            .ToDictionaryAsync(r => r.Id, r => r.Version);
    }

    private async Task<long> CategoryVersionAsync(Guid id)
    {
        await using var db = Db.NewDbContext();
        return await db.Accounts.AsNoTracking().Where(a => a.Id == id).Select(a => a.Version).SingleAsync();
    }

    private async Task<(Guid Id, long Version)> TagAsync(SyntheticLedger ledger, string name)
    {
        await using var db = Db.NewDbContext();
        var row = await db.Tags.AsNoTracking().Where(t => t.LedgerId == ledger.LedgerId && t.Name == name)
            .Select(t => new { t.Id, t.Version }).SingleAsync();
        return (row.Id, row.Version);
    }

    /// <summary>An editor opened before the writer saves what it read, rebuilding the template as it
    /// loaded it: refused with the stale-series code, and the template is exactly as the writer left it.</summary>
    private async Task AssertStaleEditRefusedAsync(
        HttpClient client, SyntheticLedger ledger, Guid series, long opened, EditReminderRequest request)
    {
        var before = await ReadAsync(client, ledger, series);
        var refused = await client.PatchAsJsonAsync(Url(ledger, $"reminders/{series}"), request);
        var text = await refused.Content.ReadAsStringAsync();
        Assert.True(refused.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)refused.StatusCode}: {text}");
        Assert.Contains("reminders-version-conflict", text, StringComparison.Ordinal);
        var after = await ReadAsync(client, ledger, series);
        Assert.Equal(Shape(before), Shape(after));
        Assert.Equal(before.Version, after.Version);
        Assert.True(after.Version > opened);
    }

    private static EditReminderRequest BankEdit(long opened, Guid bank, Guid counterparty, decimal amount, string[]? tags = null)
        => new()
        {
            Version = opened,
            Payee = "Typed by hand",
            Postings = new PatchReminderPostings
            {
                SourceAccountId = bank,
                Items = [new TransactionPosting { CounterpartyAccountId = counterparty, Amount = amount }],
            },
            Notes = tags is null ? null : new TransactionNotesRequest { Side = bank, Tags = tags },
        };

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_category_merge_bumps_the_series_whose_template_it_rewrote_once_and_refuses_the_stale_editor(
        Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var source = await ledger.AddCategoryAsync("Category A");
        var survivor = await ledger.AddCategoryAsync("Category B");
        var elsewhere = await ledger.AddCategoryAsync("Category C");
        var unusedCategory = await ledger.AddCategoryAsync("Category D");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var affected = await CreateBankAsync(client, ledger, bank.Id, source.Id, -p.Basis, "Payee A");
        var affectedToo = await CreateBankAsync(client, ledger, bank.Id, source.Id, -p.Basis, "Payee B");
        var untouched = await CreateBankAsync(client, ledger, bank.Id, elsewhere.Id, -p.Basis, "Payee C");
        var opened = await SeriesVersionsAsync([affected, affectedToo, untouched]);

        // A refused merge (stale category version) writes nothing: no series is bumped.
        var stale = await client.PostAsJsonAsync(Url(ledger, $"categories/{source.Id}/merge"),
            new { targetId = survivor.Id, version = 99 });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(opened, await SeriesVersionsAsync(opened.Keys));

        // A merge of a category no template uses rewrites none: no series is bumped.
        var empty = await client.PostAsJsonAsync(Url(ledger, $"categories/{unusedCategory.Id}/merge"),
            new { targetId = survivor.Id, version = await CategoryVersionAsync(unusedCategory.Id) });
        Assert.True(empty.IsSuccessStatusCode, await empty.Content.ReadAsStringAsync());
        Assert.Equal(opened, await SeriesVersionsAsync(opened.Keys));

        var merged = await client.PostAsJsonAsync(Url(ledger, $"categories/{source.Id}/merge"),
            new { targetId = survivor.Id, version = await CategoryVersionAsync(source.Id) });
        Assert.True(merged.IsSuccessStatusCode, await merged.Content.ReadAsStringAsync());

        var after = await SeriesVersionsAsync(opened.Keys);
        Assert.Equal(opened[affected] + 1, after[affected]);
        Assert.Equal(opened[affectedToo] + 1, after[affectedToo]);
        Assert.Equal(opened[untouched], after[untouched]);
        var detail = await ReadAsync(client, ledger, affected);
        Assert.Contains(detail.Legs, l => l.AccountId == survivor.Id && l.Amount == p.Basis);
        Assert.DoesNotContain(detail.Legs, l => l.AccountId == source.Id);

        // The editor's save is refused on the version. (A save that also resent the folded
        // category as a counterparty is refused earlier still, 422 account-inactive; a payee-only
        // save is what proves the version check alone.)
        await AssertStaleEditRefusedAsync(client, ledger, affected, opened[affected],
            new EditReminderRequest { Version = opened[affected], Payee = "Typed by hand" });
        Assert.Equal(after, await SeriesVersionsAsync(opened.Keys));
        var rewritten = await ReadAsync(client, ledger, affected);
        Assert.DoesNotContain(rewritten.Legs, l => l.AccountId == source.Id);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_security_merge_bumps_the_series_whose_template_it_rewrote_once_and_refuses_the_stale_editor(
        Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var source = await ledger.AddSecurityAsync("Index Fund Alias", "IDXA");
        var target = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var other = await ledger.AddSecurityAsync("Bond Fund", "BND");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        async Task<Guid> CreateAsync(Guid security)
        {
            var response = await client.PostAsJsonAsync(Url(ledger, "reminders/investment"), new CreateInvestmentReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=15",
                StartDate = new DateOnly(2026, 1, 15),
                Transaction = new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = brokerage.Id, Action = "buy", SecurityId = security,
                    Shares = p.Quantity, Price = p.BuyPrice,
                },
            });
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;
        }

        var affected = await CreateAsync(source);
        var untouched = await CreateAsync(other);
        var opened = await SeriesVersionsAsync([affected, untouched]);

        async Task<SecuritiesRepository.MergeSecuritiesOutcome> MergeAsync(Guid from, Guid into, bool dryRun)
        {
            await using var context = Db.NewRequestDbContextAsUser(ledger.UserId);
            return await new SecuritiesRepository(context, TimeProvider.System)
                .MergeSecuritiesAsync(ledger.LedgerId, from, into, dryRun);
        }

        // A dry run and a merge into itself change nothing.
        Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.Ok, (await MergeAsync(source, target, dryRun: true)).Result);
        Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.SameSecurity, (await MergeAsync(source, source, dryRun: false)).Result);
        Assert.Equal(opened, await SeriesVersionsAsync(opened.Keys));

        Assert.Equal(SecuritiesRepository.MergeSecuritiesResult.Ok, (await MergeAsync(source, target, dryRun: false)).Result);

        var after = await SeriesVersionsAsync(opened.Keys);
        Assert.Equal(opened[affected] + 1, after[affected]);
        Assert.Equal(opened[untouched], after[untouched]);
        Assert.Contains((await ReadAsync(client, ledger, affected)).Legs, l => l.SecurityId == target);

        var refused = await client.PatchAsJsonAsync(Url(ledger, $"reminders/{affected}/investment"),
            new EditInvestmentReminderRequest
            {
                Version = opened[affected],
                Transaction = new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = brokerage.Id, Action = "buy", SecurityId = source,
                    Shares = p.Quantity, Price = p.BuyPrice,
                },
            });
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Contains("reminders-version-conflict", await refused.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.Equal(after, await SeriesVersionsAsync(opened.Keys));
        var detail = await ReadAsync(client, ledger, affected);
        Assert.DoesNotContain(detail.Legs, l => l.SecurityId == source);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_tag_merge_bumps_the_series_whose_template_carried_the_tag_once_and_refuses_the_stale_editor(
        Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var survivorId = await ledger.AddBareTagAsync("survivor");
        var unusedId = await ledger.AddBareTagAsync("unused");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var affected = await CreateBankAsync(client, ledger, bank.Id, category.Id, -p.Basis, "Payee A", ["folded"]);
        var untouched = await CreateBankAsync(client, ledger, bank.Id, category.Id, -p.Basis, "Payee B", ["survivor"]);
        var plain = await CreateBankAsync(client, ledger, bank.Id, category.Id, -p.Basis, "Payee C");
        var opened = await SeriesVersionsAsync([affected, untouched, plain]);
        var folded = await TagAsync(ledger, "folded");

        // A merge of a tag no template carries rewrites none: no series is bumped.
        var empty = await client.PostAsJsonAsync(Url(ledger, $"tags/{unusedId}/merge"), new { intoTagId = survivorId, version = 1 });
        Assert.True(empty.IsSuccessStatusCode, await empty.Content.ReadAsStringAsync());
        Assert.Equal(opened, await SeriesVersionsAsync(opened.Keys));

        var merged = await client.PostAsJsonAsync(Url(ledger, $"tags/{folded.Id}/merge"),
            new { intoTagId = survivorId, version = folded.Version });
        Assert.True(merged.IsSuccessStatusCode, await merged.Content.ReadAsStringAsync());

        var after = await SeriesVersionsAsync(opened.Keys);
        Assert.Equal(opened[affected] + 1, after[affected]);
        Assert.Equal(opened[untouched], after[untouched]);
        Assert.Equal(opened[plain], after[plain]);

        await AssertStaleEditRefusedAsync(client, ledger, affected, opened[affected],
            BankEdit(opened[affected], bank.Id, category.Id, -p.Basis, ["folded"]));
        Assert.Equal(after, await SeriesVersionsAsync(opened.Keys));
        await using var db = Db.NewDbContext();
        Assert.False(await db.Tags.AsNoTracking().AnyAsync(t => t.LedgerId == ledger.LedgerId && t.Name == "folded"));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_tag_delete_bumps_the_series_whose_template_carried_the_tag_once_and_refuses_the_stale_editor(
        Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);
        var affected = await CreateBankAsync(client, ledger, bank.Id, category.Id, -p.Basis, "Payee A", ["doomed"]);
        var untouched = await CreateBankAsync(client, ledger, bank.Id, category.Id, -p.Basis, "Payee B", ["kept"]);
        var opened = await SeriesVersionsAsync([affected, untouched]);
        var doomed = await TagAsync(ledger, "doomed");

        // A refused delete (stale tag version) changes nothing and bumps nothing.
        var stale = await client.SendAsync(Delete(Url(ledger, $"tags/{doomed.Id}"), doomed.Version + 9));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(opened, await SeriesVersionsAsync(opened.Keys));

        var deleted = await client.SendAsync(Delete(Url(ledger, $"tags/{doomed.Id}"), doomed.Version));
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);

        var after = await SeriesVersionsAsync(opened.Keys);
        Assert.Equal(opened[affected] + 1, after[affected]);
        Assert.Equal(opened[untouched], after[untouched]);

        await AssertStaleEditRefusedAsync(client, ledger, affected, opened[affected],
            BankEdit(opened[affected], bank.Id, category.Id, -p.Basis, ["doomed"]));
        Assert.Equal(after, await SeriesVersionsAsync(opened.Keys));
        await using var db = Db.NewDbContext();
        Assert.False(await db.Tags.AsNoTracking().AnyAsync(t => t.LedgerId == ledger.LedgerId && t.Name == "doomed"));
    }
}
