using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// The background bump (ADR-0125 D6, rule b): a write no person drives that changes a field a
/// transaction editor loads and can send back raises the version of each header it changed, once,
/// checking nothing, so an editor open on the old copy is refused when it saves. A run that finds
/// nothing to change bumps nothing. The ingest and re-plan writers are tested beside their own
/// suites (<c>FeedNotesWriterTests</c>, <c>OfxIngestTests</c>, <c>LaterTransfersWritersTests</c>).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BackgroundVersionBumpTests : DatabaseTest
{
    public BackgroundVersionBumpTests(PostgresFixture fixture, ITestOutputHelper output)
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

    private async Task<long> VersionAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => h.Id == headerId).Select(h => h.Version).SingleAsync();
    }

    private async Task SetLegAmountAsync(SyntheticLedger ledger, Guid legId, decimal amount)
    {
        Guid accountId;
        await using (var db = Db.NewDbContext())
        {
            await using var write = await db.BeginLedgerWriteAsync(ledger.LedgerId);
            var leg = await db.TxnLegs.SingleAsync(l => l.Id == legId);
            leg.Amount = amount;
            accountId = leg.AccountId;
            await db.SaveChangesAsync();
            await write.CommitAsync();
        }
        await ledger.RecomputeBalancesAsync([accountId]);
    }

    private static async Task RepairAsync(HttpClient client, Guid ledgerId, string projection)
    {
        var resp = await client.PostAsync($"/api/ledgers/{ledgerId}/balances/consistency/{projection}/repair", content: null);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
    }

    private static async Task AssertStaleSaveRefusedAsync(HttpClient client, Guid ledgerId, Guid headerId, long staleVersion)
    {
        var refused = await client.PatchAsJsonAsync($"/api/ledgers/{ledgerId}/transactions/{headerId}",
            new PatchTransactionRequest { Payee = "Typed by hand", Version = staleVersion });
        var text = await refused.Content.ReadAsStringAsync();
        Assert.True(refused.StatusCode == HttpStatusCode.Conflict, $"expected 409, got {(int)refused.StatusCode}: {text}");
        Assert.Contains("transaction-version-conflict", text, StringComparison.Ordinal);
    }

    private async Task<string?> PayeeAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => h.Id == headerId).Select(h => h.Payee).SingleAsync();
    }

    /// <summary>
    /// The category-amounts repair rewrites the category lines an editor loads: each header it
    /// rewrites is bumped once (a split of two postings both rewritten, once), one it leaves is
    /// not, an editor open before it is refused with nothing changed, and a second repair of the
    /// healthy ledger bumps nothing.
    /// </summary>
    [Fact]
    public async Task The_category_amounts_repair_bumps_each_header_it_rewrites_once_and_none_it_leaves()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var food = await ledger.AddCategoryAsync("Category A");
        var fun = await ledger.AddCategoryAsync("Category B");

        var (brokenLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, food.Id, -10m, Day, payee: "Payee A");
        var broken = await ledger.ResolveHeaderIdAsync(brokenLeg);
        await SetLegAmountAsync(ledger, brokenLeg, 11m);
        var (_, kept) = await ledger.AddTransactionPairAsync(bank.Id, food.Id, -3m, Day.AddDays(1), payee: "Payee B");
        var mirrored = await ledger.ResolveHeaderIdAsync(kept);
        var (_, split) = await ledger.AddMultiSplitAsync(bank.Id, [(food.Id, -10m), (fun.Id, -5m)], Day.AddDays(2));
        await using (var db = Db.NewDbContext())
        {
            var categoryLegs = await db.TxnLegs.AsNoTracking()
                .Where(l => l.HeaderId == split && (l.AccountId == food.Id || l.AccountId == fun.Id))
                .Select(l => l.Id).ToListAsync();
            Assert.Equal(2, categoryLegs.Count);
            foreach (var leg in categoryLegs) await SetLegAmountAsync(ledger, leg, 99m);
        }

        var opened = (Broken: await VersionAsync(broken), Mirrored: await VersionAsync(mirrored), Split: await VersionAsync(split));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        await RepairAsync(client, ledger.LedgerId, ConsistencyProjections.CategoryAmounts);

        Assert.Equal(opened.Broken + 1, await VersionAsync(broken));
        Assert.Equal(opened.Split + 1, await VersionAsync(split));
        Assert.Equal(opened.Mirrored, await VersionAsync(mirrored));
        await AssertStaleSaveRefusedAsync(client, ledger.LedgerId, broken, opened.Broken);
        Assert.Equal("Payee A", await PayeeAsync(broken));

        await RepairAsync(client, ledger.LedgerId, ConsistencyProjections.CategoryAmounts);
        Assert.Equal(opened.Broken + 1, await VersionAsync(broken));
        Assert.Equal(opened.Split + 1, await VersionAsync(split));
    }

    /// <summary>
    /// The stored-notes repair recomputes the memo-and-tags presentation of the headers that
    /// drifted, which an editor loads: each is bumped once, a header that did not drift is not, an
    /// editor open before it is refused with nothing changed, and a second repair bumps nothing.
    /// </summary>
    [Fact]
    public async Task The_stored_notes_repair_bumps_each_drifted_header_once_and_none_that_held()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var (driftLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -10m, Day, payee: "Payee Drift");
        var drifted = await ledger.ResolveHeaderIdAsync(driftLeg);
        var (steadyLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -11m, Day.AddDays(1), payee: "Payee Steady");
        var steady = await ledger.ResolveHeaderIdAsync(steadyLeg);
        await using (var db = Db.NewDbContext())
            await db.TxnLegs.Where(l => l.Id == driftLeg)
                .ExecuteUpdateAsync(s => s.SetProperty(l => l.LegMemo, "written past the API"));
        var opened = (Drifted: await VersionAsync(drifted), Steady: await VersionAsync(steady));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        await RepairAsync(client, ledger.LedgerId, ConsistencyProjections.StoredNotes);
        await using (var check = Db.NewServiceDbContext())
            Assert.Empty(await LegNotes.DifferencesAsync(check, ledger.LedgerId, CancellationToken.None));

        Assert.Equal(opened.Drifted + 1, await VersionAsync(drifted));
        Assert.Equal(opened.Steady, await VersionAsync(steady));
        await AssertStaleSaveRefusedAsync(client, ledger.LedgerId, drifted, opened.Drifted);
        Assert.Equal("Payee Drift", await PayeeAsync(drifted));

        await RepairAsync(client, ledger.LedgerId, ConsistencyProjections.StoredNotes);
        Assert.Equal(opened.Drifted + 1, await VersionAsync(drifted));
    }

    /// <summary>
    /// The category-amounts repair also rewrites a reminder's template lines, and the reminder
    /// editor holds the SERIES version: the series whose template was rewritten is bumped once, one
    /// whose template held is not, and a second repair bumps nothing (ADR-0126 D2, rule b).
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_category_amounts_repair_bumps_the_series_whose_template_it_rewrites_once(Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var food = await ledger.AddCategoryAsync("Category A");
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        async Task<Guid> CreateAsync(string payee)
        {
            var created = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/reminders", new CreateReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=1",
                StartDate = new DateOnly(2026, 1, 1),
                Payee = payee,
                SourceAccountId = bank.Id,
                Postings = [new TransactionPosting { CounterpartyAccountId = food.Id, Amount = -p.Basis }],
            });
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
            return (await created.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;
        }

        async Task<long> SeriesVersionAsync(Guid series)
        {
            await using var db = Db.NewDbContext();
            return await db.RecurringTransactions.AsNoTracking().Where(r => r.Id == series).Select(r => r.Version).SingleAsync();
        }

        var broken = await CreateAsync("Payee A");
        var healthy = await CreateAsync("Payee B");
        Guid categoryLeg;
        await using (var db = Db.NewDbContext())
        {
            var template = await db.RecurringTransactions.AsNoTracking().Where(r => r.Id == broken)
                .Select(r => r.TemplateHeaderId).SingleAsync();
            categoryLeg = await db.TxnLegs.AsNoTracking()
                .Where(l => l.HeaderId == template && l.AccountId == food.Id).Select(l => l.Id).SingleAsync();
        }
        await SetLegAmountAsync(ledger, categoryLeg, p.Basis + 1m);
        var opened = (Broken: await SeriesVersionAsync(broken), Healthy: await SeriesVersionAsync(healthy));

        await RepairAsync(client, ledger.LedgerId, ConsistencyProjections.CategoryAmounts);

        Assert.Equal(opened.Broken + 1, await SeriesVersionAsync(broken));
        Assert.Equal(opened.Healthy, await SeriesVersionAsync(healthy));
        await using (var db = Db.NewDbContext())
            Assert.Equal(p.Basis, await db.TxnLegs.AsNoTracking().Where(l => l.Id == categoryLeg).Select(l => l.Amount).SingleAsync());

        await RepairAsync(client, ledger.LedgerId, ConsistencyProjections.CategoryAmounts);
        Assert.Equal(opened.Broken + 1, await SeriesVersionAsync(broken));
        Assert.Equal(opened.Healthy, await SeriesVersionAsync(healthy));
    }

    /// <summary>
    /// The helper the entity merges call (tag, category, security): one bump per distinct header,
    /// none for the ids it is told to leave, none for another ledger's header or an empty list.
    /// </summary>
    [Fact]
    public async Task The_background_bump_helper_bumps_each_distinct_header_of_the_ledger_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var other = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var otherBank = await other.AddBankAccountAsync("Account B");
        var category = await ledger.AddCategoryAsync("Category A");
        var otherCategory = await other.AddCategoryAsync("Category B");
        var headers = new List<Guid>();
        for (var i = 0; i < 3; i++)
        {
            var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, category.Id, -(i + 1), Day.AddDays(i), payee: $"Payee {i}");
            headers.Add(await ledger.ResolveHeaderIdAsync(leg));
        }
        var (foreignLeg, _) = await other.AddTransactionPairAsync(otherBank.Id, otherCategory.Id, -1m, Day, payee: "Payee X");
        var foreign = await other.ResolveHeaderIdAsync(foreignLeg);

        int bumped;
        await using (var db = Db.NewDbContext())
        {
            await using var write = await db.BeginLedgerWriteAsync(ledger.LedgerId);
            bumped = await TransactionBackgroundBumps.BumpAsync(
                db, ledger.LedgerId, [headers[0], headers[0], headers[1], headers[2], foreign], CancellationToken.None,
                except: new HashSet<Guid> { headers[2] });
            Assert.Equal(0, await TransactionBackgroundBumps.BumpAsync(db, ledger.LedgerId, [], CancellationToken.None));
            await write.CommitAsync();
        }

        Assert.Equal(2, bumped);
        Assert.Equal(2L, await VersionAsync(headers[0]));
        Assert.Equal(2L, await VersionAsync(headers[1]));
        Assert.Equal(1L, await VersionAsync(headers[2]));
        Assert.Equal(1L, await VersionAsync(foreign));
    }
}
