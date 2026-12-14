using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Snapshots;

/// <summary>
/// A snapshot restore puts back every row of the five tables migration 317 gave an edit
/// version, each at a version above any the table held before the restore (ADR-0126, as ADR-0125
/// D6 does for headers), so a tab opened before the restore cannot match a restored row's
/// version for content it never read. One check per table: edit the rows several times after
/// the capture, restore, and the version an old editor holds is refused as stale (below the
/// restored one).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class EntityVersionSnapshotRestoreTests : DatabaseTest
{
    public EntityVersionSnapshotRestoreTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const int Edits = 5;

    private sealed record Seeded(
        SyntheticLedger Ledger, Guid Account, Guid Category, Guid Security, Guid Tag, Guid OtherTag, Guid Reminder, Guid BudgetCategory);

    private async Task<Seeded> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var account = await ledger.AddBankAccountAsync("Everyday Checking");
        var category = await ledger.AddCategoryAsync("Groceries", kind: "expense");
        var budgetCategory = await ledger.AddCategoryAsync("Utilities", kind: "expense");
        var security = await ledger.AddSecurityAsync("Index ETF A", ticker: "ETFA");
        var tag = Guid.NewGuid();
        var otherTag = Guid.NewGuid();
        var reminder = Guid.NewGuid();
        await using var db = Db.NewDbContext();
        db.Tags.Add(new TagRow { Id = tag, LedgerId = ledger.LedgerId, Name = "trip" });
        db.Tags.Add(new TagRow { Id = otherTag, LedgerId = ledger.LedgerId, Name = "gift" });
        db.RecurringTransactions.Add(new RecurringTransactionRow
        {
            Id = reminder, LedgerId = ledger.LedgerId, SourceAccountId = account.Id,
            StartDate = new DateOnly(2026, 1, 1), NextDueDate = new DateOnly(2026, 3, 1),
            Rrule = "FREQ=MONTHLY;BYMONTHDAY=1", Origin = "manual", IsActive = true,
        });
        db.BudgetTargets.Add(new BudgetTargetRow
        {
            Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, CategoryId = budgetCategory.Id,
            TargetMonth = new DateOnly(2026, 3, 1), Amount = 100m, CurrencyCode = "USD",
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow,
        });
        await db.SaveChangesAsync();
        return new Seeded(ledger, account.Id, category.Id, security, tag, otherTag, reminder, budgetCategory.Id);
    }

    /// <summary>The edits a user's writes would be, counted by hand: the writers of these tables
    /// bump through their own entry methods, which are the entity lanes' work.</summary>
    private async Task EditAsync(Seeded s, bool tagsToo = true)
    {
        await using var db = Db.NewDbContext();
        for (var i = 0; i < Edits; i++)
        {
            await db.Accounts.Where(a => a.Id == s.Account || a.Id == s.Category)
                .ExecuteUpdateAsync(x => x.SetProperty(a => a.Version, a => a.Version + 1));
            await db.Securities.Where(r => r.Id == s.Security)
                .ExecuteUpdateAsync(x => x.SetProperty(r => r.Version, r => r.Version + 1));
            await db.RecurringTransactions.Where(r => r.Id == s.Reminder)
                .ExecuteUpdateAsync(x => x.SetProperty(r => r.Version, r => r.Version + 1));
            await db.BudgetTargets.Where(r => r.LedgerId == s.Ledger.LedgerId)
                .ExecuteUpdateAsync(x => x.SetProperty(r => r.Version, r => r.Version + 1));
            if (tagsToo)
                await db.Tags.Where(r => r.Id == s.Tag || r.Id == s.OtherTag)
                    .ExecuteUpdateAsync(x => x.SetProperty(r => r.Version, r => r.Version + 1));
        }
    }

    private async Task<(HttpClient Client, ApiFactory Factory, Guid SnapshotId)> CaptureAsync(Seeded s)
    {
        var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await s.Ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        var create = await client.PostAsJsonAsync(
            $"/api/ledgers/{s.Ledger.LedgerId}/snapshots", new CreateSnapshotRequest("before the edits"));
        Assert.Equal(HttpStatusCode.OK, create.StatusCode);
        var snapshot = (await create.Content.ReadFromJsonAsync<CreateSnapshotResponse>())!.Snapshot!;
        return (client, factory, snapshot.Id);
    }

    [Fact]
    public async Task A_restore_puts_every_row_of_every_versioned_table_above_the_versions_it_held_before()
    {
        var s = await SeedAsync();
        var (client, factory, snapshotId) = await CaptureAsync(s);
        await using var _ = factory;
        using var __ = client;

        await EditAsync(s);
        long accountBefore, categoryBefore, securityBefore, reminderBefore, tagBefore, otherTagBefore, budgetBefore;
        await using (var db = Db.NewDbContext())
        {
            accountBefore = await db.Accounts.Where(a => a.Id == s.Account).Select(a => a.Version).SingleAsync();
            categoryBefore = await db.Accounts.Where(a => a.Id == s.Category).Select(a => a.Version).SingleAsync();
            securityBefore = await db.Securities.Where(r => r.Id == s.Security).Select(r => r.Version).SingleAsync();
            reminderBefore = await db.RecurringTransactions.Where(r => r.Id == s.Reminder).Select(r => r.Version).SingleAsync();
            tagBefore = await db.Tags.Where(r => r.Id == s.Tag).Select(r => r.Version).SingleAsync();
            otherTagBefore = await db.Tags.Where(r => r.Id == s.OtherTag).Select(r => r.Version).SingleAsync();
            budgetBefore = await db.BudgetTargets.Where(r => r.LedgerId == s.Ledger.LedgerId).Select(r => r.Version).SingleAsync();
        }
        Assert.All(new[] { accountBefore, categoryBefore, securityBefore, reminderBefore, tagBefore, budgetBefore },
            v => Assert.Equal(1 + Edits, v));

        var restore = await client.PostAsync(
            $"/api/ledgers/{s.Ledger.LedgerId}/snapshots/{snapshotId}/restore", content: null);
        Assert.Equal(HttpStatusCode.NoContent, restore.StatusCode);

        await using var after = Db.NewDbContext();
        // Each table's restored rows are above the highest version the table held before (a
        // table's floor is its own maximum, an account's and a category's being one table).
        var accountFloor = Math.Max(accountBefore, categoryBefore);
        Assert.True(await after.Accounts.Where(a => a.Id == s.Account).Select(a => a.Version).SingleAsync() > accountFloor);
        Assert.True(await after.Accounts.Where(a => a.Id == s.Category).Select(a => a.Version).SingleAsync() > accountFloor);
        Assert.True(await after.Securities.Where(r => r.Id == s.Security).Select(r => r.Version).SingleAsync() > securityBefore);
        Assert.True(await after.RecurringTransactions.Where(r => r.Id == s.Reminder).Select(r => r.Version).SingleAsync() > reminderBefore);
        Assert.True(await after.Tags.Where(r => r.Id == s.Tag).Select(r => r.Version).SingleAsync() > Math.Max(tagBefore, otherTagBefore));
        Assert.True(await after.BudgetTargets.Where(r => r.LedgerId == s.Ledger.LedgerId).Select(r => r.Version).SingleAsync() > budgetBefore);
    }

    [Fact]
    public async Task A_row_deleted_after_the_capture_comes_back_above_the_highest_version_the_table_still_holds()
    {
        var s = await SeedAsync();
        var (client, factory, snapshotId) = await CaptureAsync(s);
        await using var _ = factory;
        using var __ = client;

        await EditAsync(s);
        long survivor;
        await using (var db = Db.NewDbContext())
        {
            // The tag that goes has no live version to measure; the one that stays sets the floor.
            await db.Tags.Where(r => r.Id == s.Tag).ExecuteDeleteAsync();
            survivor = await db.Tags.Where(r => r.Id == s.OtherTag).Select(r => r.Version).SingleAsync();
        }

        var restore = await client.PostAsync(
            $"/api/ledgers/{s.Ledger.LedgerId}/snapshots/{snapshotId}/restore", content: null);
        Assert.Equal(HttpStatusCode.NoContent, restore.StatusCode);

        await using var after = Db.NewDbContext();
        Assert.True(await after.Tags.Where(r => r.Id == s.Tag).Select(r => r.Version).SingleAsync() > survivor,
            "a tag brought back by the restore must be above the highest version a live tag held");
    }
}
