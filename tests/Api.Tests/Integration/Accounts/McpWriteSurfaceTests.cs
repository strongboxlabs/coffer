using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Accounts;

/// <summary>
/// ADR-0068 MCP write surface (slice A) — the net-new category cleanup repos behind
/// <c>merge_category</c> / <c>delete_category</c> (AccountsRepository), plus the
/// fill-nulls/overwrite logic of the <c>set_security_classification</c> tool. Repo-
/// level integration tests over a bootstrapped synthetic ledger; the service-role
/// context is fine because every method is explicitly ledger-scoped.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class McpWriteSurfaceTests : DatabaseTest
{
    public McpWriteSurfaceTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    /// <summary>
    /// The context a repository under test writes through, wired as production wires
    /// it: a tracked save's derived state (balances, holdings, the stored memo-and-tags
    /// presentation) is written by the save interceptors, which a bare context lacks.
    /// </summary>
    private AppDbContext Writer() => Db.NewServiceFactory().Create();

    /// <summary>
    /// <see cref="Writer"/> as the request context runs it for <paramref name="userId"/>:
    /// the app role with that member's user on the connection, plus the save interceptors
    /// production registers. A write that checks the caller's grant (a tag merge repointing
    /// saved reports) needs the user; the interceptors keep the context production-shaped.
    /// </summary>
    private AppDbContext WriterAs(Guid userId) => Db.NewRequestDbContextAsUser(userId);

    // A guard that permits writes (kill-switch on + write scope), so these tests
    // exercise the real write path; the guard itself is proved in McpWriteGuardTests.
    private static readonly McpWriteGuard Guard = McpTestGuard.Writable();

    private static DateTime Utc(int day) => new(2026, 1, day, 0, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task Merge_moves_transactions_reparents_children_and_deactivates_source()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var source = await ledger.AddCategoryAsync("Groceries (old)", "expense");
        var target = await ledger.AddCategoryAsync("Groceries", "expense");
        var child = await ledger.AddCategoryAsync("Snacks", "expense", parentId: source.Id);
        await ledger.AddTransactionPairAsync(bank.Id, source.Id, -50m, Utc(5));
        await ledger.AddTransactionPairAsync(bank.Id, source.Id, -20m, Utc(6));

        // As a member: a merge repoints saved reports, which checks the caller's grant.
        await using var db = WriterAs(ledger.UserId);
        var outcome = await new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System)
            .MergeCategoryAsync(ledger.LedgerId, source.Id, target.Id, dryRun: false);

        Assert.Equal(AccountsRepository.MergeCategoryResult.Ok, outcome.Result);
        Assert.Equal(2, outcome.TransactionsMoved);
        Assert.Equal(1, outcome.ChildrenReparented);

        await using var read = Db.NewDbContext();
        // Every referencing leg moved to the target; none remain on the source.
        Assert.Equal(0, await read.TxnLegs
            .CountAsync(l => l.LedgerId == ledger.LedgerId && l.AccountId == source.Id));
        Assert.Equal(2, await read.TxnLegs
            .CountAsync(l => l.LedgerId == ledger.LedgerId && l.AccountId == target.Id));
        // Child category reparented to the target.
        var childRow = await read.Accounts.AsNoTracking().FirstAsync(a => a.Id == child.Id);
        Assert.Equal(target.Id, childRow.ParentId);
        // Source deactivated (reversible) — NOT deleted.
        var srcRow = await read.Accounts.AsNoTracking().FirstAsync(a => a.Id == source.Id);
        Assert.False(srcRow.IsActive);
    }

    [Fact]
    public async Task Merge_dryRun_reports_counts_without_writing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var source = await ledger.AddCategoryAsync("A", "expense");
        var target = await ledger.AddCategoryAsync("B", "expense");
        await ledger.AddTransactionPairAsync(bank.Id, source.Id, -10m, Utc(7));

        await using var db = Writer();
        var outcome = await new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System)
            .MergeCategoryAsync(ledger.LedgerId, source.Id, target.Id, dryRun: true);

        Assert.Equal(AccountsRepository.MergeCategoryResult.Ok, outcome.Result);
        Assert.Equal(1, outcome.TransactionsMoved);

        await using var read = Db.NewDbContext();
        // Untouched: leg still on the source, source still active.
        Assert.Equal(1, await read.TxnLegs
            .CountAsync(l => l.LedgerId == ledger.LedgerId && l.AccountId == source.Id));
        Assert.True((await read.Accounts.AsNoTracking().FirstAsync(a => a.Id == source.Id)).IsActive);
    }

    [Fact]
    public async Task Merge_allows_a_kind_change_but_still_guards_non_category_and_self()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var expense = await ledger.AddCategoryAsync("Exp", "expense");
        var income = await ledger.AddCategoryAsync("Inc", "income");

        await using var db = WriterAs(ledger.UserId);
        var repo = new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System);

        // A DIFFERENT KIND IS NOW ALLOWED (ADR-0017). This arm asserted
        // KindMismatch, and the rule it pinned had the guards inverted: the
        // cross-kind merge was refused while flipping a category's kind in place
        // — the same reclassification, applied silently to the whole history with
        // no counts and no way back — was unguarded. With the flip now refused,
        // the merge is the only route and must stay open.
        Assert.Equal(AccountsRepository.MergeCategoryResult.Ok,
            (await repo.MergeCategoryAsync(ledger.LedgerId, expense.Id, income.Id, false)).Result);

        // The other two guards are untouched and still hold: they are about what
        // a category IS, not about how it is classified.
        Assert.Equal(AccountsRepository.MergeCategoryResult.NotCategory,
            (await repo.MergeCategoryAsync(ledger.LedgerId, bank.Id, income.Id, false)).Result);
        Assert.Equal(AccountsRepository.MergeCategoryResult.SameCategory,
            (await repo.MergeCategoryAsync(ledger.LedgerId, income.Id, income.Id, false)).Result);
    }

    [Fact]
    public async Task Merge_recomputes_posting_counts_on_co_occurring_split_header()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var source = await ledger.AddCategoryAsync("Source", "expense");
        var target = await ledger.AddCategoryAsync("Target", "expense");
        // One split header touching BOTH categories: posting 0 → source, posting 1 → target.
        var (_, headerId) = await ledger.AddMultiSplitAsync(
            bank.Id, new[] { (source.Id, 30m), (target.Id, 20m) }, Utc(9));

        await using var db = WriterAs(ledger.UserId);
        await new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System)
            .MergeCategoryAsync(ledger.LedgerId, source.Id, target.Id, dryRun: false);

        await using var read = Db.NewDbContext();
        // After the merge BOTH postings touch the target, so its legs' denormalized
        // account_postings_on_header must be recomputed to 2 (== header_total): the
        // target now ORIGINATES the header. A stale 1 would prove the posting-count
        // recompute (ADR-0036) was skipped — the gap a balance-only recompute leaves.
        var targetLegs = await read.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId && l.AccountId == target.Id)
            .ToListAsync();
        Assert.Equal(2, targetLegs.Count);
        Assert.All(targetLegs, l => Assert.Equal(2, l.AccountPostingsOnHeader));
        Assert.All(targetLegs, l => Assert.Equal(2, l.HeaderTotalPostings));
    }

    [Fact]
    public async Task Delete_removes_empty_category_but_guards_in_use()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var empty = await ledger.AddCategoryAsync("Empty", "expense");
        var used = await ledger.AddCategoryAsync("Used", "expense");
        await ledger.AddTransactionPairAsync(bank.Id, used.Id, -5m, Utc(8));

        await using var db = Writer();
        var repo = new AccountsRepository(db, new LegDerivedRecomputeService(db), TimeProvider.System);

        var inUse = await repo.DeleteCategoryAsync(ledger.LedgerId, used.Id, dryRun: false);
        Assert.Equal(AccountsRepository.DeleteCategoryResult.InUse, inUse.Result);
        Assert.Equal(1, inUse.TransactionCount);

        var ok = await repo.DeleteCategoryAsync(ledger.LedgerId, empty.Id, dryRun: false);
        Assert.Equal(AccountsRepository.DeleteCategoryResult.Ok, ok.Result);

        await using var read = Db.NewDbContext();
        Assert.False(await read.Accounts.AnyAsync(a => a.Id == empty.Id));   // gone
        Assert.True(await read.Accounts.AnyAsync(a => a.Id == used.Id));     // preserved
    }

    [Fact]
    public async Task SetSecurityClassification_fills_nulls_then_overwrite_corrects()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FUND", assetClass: null);   // unclassified

        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);

        // Fill an empty field.
        var r1 = await McpWriteTools.SetSecurityClassification(
            Guard, repo, ledger.LedgerId, secId, assetClass: "equity");
        Assert.True(r1.Ok);

        // overwrite=false must NOT clobber an already-set value.
        var r2 = await McpWriteTools.SetSecurityClassification(
            Guard, repo, ledger.LedgerId, secId, assetClass: "fixed_income", overwrite: false);
        Assert.True(r2.Ok);
        await using (var read = Db.NewDbContext())
            Assert.Equal("equity",
                (await new SecuritiesRepository(read, TimeProvider.System).GetByIdAsync(ledger.LedgerId, secId, today: null))!.AssetClass);

        // overwrite=true is the deliberate correction.
        var r3 = await McpWriteTools.SetSecurityClassification(
            Guard, repo, ledger.LedgerId, secId, assetClass: "real_assets", overwrite: true);
        Assert.True(r3.Ok);
        await using (var read = Db.NewDbContext())
            Assert.Equal("real_assets",
                (await new SecuritiesRepository(read, TimeProvider.System).GetByIdAsync(ledger.LedgerId, secId, today: null))!.AssetClass);
    }

    [Fact]
    public async Task SetSecurityClassification_dryRun_previews_without_writing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Other Fund", "FND2", assetClass: null);

        await using var db = Writer();
        var result = await McpWriteTools.SetSecurityClassification(
            Guard, new SecuritiesRepository(db, TimeProvider.System), ledger.LedgerId, secId,
            assetClass: "equity", dryRun: true);
        Assert.True(result.Ok);
        Assert.Contains("asset=equity", result.After);

        await using var read = Db.NewDbContext();
        Assert.Null((await new SecuritiesRepository(read, TimeProvider.System).GetByIdAsync(ledger.LedgerId, secId, today: null))!.AssetClass);
    }

    [Fact]
    public async Task SetTransactionCategory_recategorizes_a_simple_transaction()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var source = await ledger.AddCategoryAsync("Dining", "expense");
        var target = await ledger.AddCategoryAsync("Groceries", "expense");
        var (fromLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, source.Id, -25m, Utc(10));
        var headerId = await ledger.ResolveHeaderIdAsync(fromLeg);

        await using var db = Writer();
        var outcome = await new TransactionsRepository(db, TimeProvider.System)
            .RecategorizeAsync(ledger.LedgerId, headerId, target.Id, dryRun: false);

        Assert.Equal(TransactionsRepository.RecategorizeResult.Ok, outcome.Result);
        Assert.Equal("Dining", outcome.BeforeCategory);
        Assert.Equal("Groceries", outcome.AfterCategory);

        await using var read = Db.NewDbContext();
        Assert.Equal(0, await read.TxnLegs
            .CountAsync(l => l.HeaderId == headerId && l.AccountId == source.Id));
        Assert.Equal(1, await read.TxnLegs
            .CountAsync(l => l.HeaderId == headerId && l.AccountId == target.Id));
    }

    [Fact]
    public async Task SetTransactionCategory_dryRun_previews_without_writing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var source = await ledger.AddCategoryAsync("Dining", "expense");
        var target = await ledger.AddCategoryAsync("Groceries", "expense");
        var (fromLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, source.Id, -25m, Utc(13));
        var headerId = await ledger.ResolveHeaderIdAsync(fromLeg);

        await using var db = Writer();
        var outcome = await new TransactionsRepository(db, TimeProvider.System)
            .RecategorizeAsync(ledger.LedgerId, headerId, target.Id, dryRun: true);
        Assert.Equal(TransactionsRepository.RecategorizeResult.Ok, outcome.Result);

        await using var read = Db.NewDbContext();
        Assert.Equal(1, await read.TxnLegs
            .CountAsync(l => l.HeaderId == headerId && l.AccountId == source.Id));  // unchanged
    }

    [Fact]
    public async Task SetTransactionCategory_rejects_split_and_transfer()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var savings = await ledger.AddBankAccountAsync("savings");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var cat2 = await ledger.AddCategoryAsync("Bills", "expense");

        // Transfer: both legs are non-category → no category leg to move.
        var (xferLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, savings.Id, -100m, Utc(11));
        var xferHeader = await ledger.ResolveHeaderIdAsync(xferLeg);
        // Split: two postings → ambiguous which to recategorize.
        var (_, splitHeader) = await ledger.AddMultiSplitAsync(
            bank.Id, new[] { (cat.Id, 10m), (cat2.Id, 20m) }, Utc(12));

        await using var db = Writer();
        var repo = new TransactionsRepository(db, TimeProvider.System);

        Assert.Equal(TransactionsRepository.RecategorizeResult.NoCategoryLeg,
            (await repo.RecategorizeAsync(ledger.LedgerId, xferHeader, cat.Id, false)).Result);
        Assert.Equal(TransactionsRepository.RecategorizeResult.IsSplit,
            (await repo.RecategorizeAsync(ledger.LedgerId, splitHeader, cat.Id, false)).Result);
    }

    // --- Split-posting recategorize (ADR-0068 slice E): repoint the fromCategory
    //     posting(s) of one or many SPLITS to a new category, leaving the rest;
    //     bank-shape only; best-effort bulk with a reject list. ---

    [Fact]
    public async Task SetSplitPostingCategory_repoints_the_fromCategory_posting_and_leaves_the_rest()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("Groceries", "expense");
        var target = await ledger.AddCategoryAsync("Household", "expense");
        var dining = await ledger.AddCategoryAsync("Dining", "expense");
        // Split: posting 0 → Groceries, posting 1 → Household.
        var (_, headerId) = await ledger.AddMultiSplitAsync(
            bank.Id, new[] { (groceries.Id, 30m), (target.Id, 20m) }, Utc(9));

        await using var db = Writer();
        var outcome = await new TransactionsRepository(db, TimeProvider.System).RecategorizeSplitPostingsAsync(
            ledger.LedgerId, headerId, groceries.Id, dining.Id, dryRun: false);

        Assert.Equal(TransactionsRepository.SplitPostingRecategorizeResult.Ok, outcome.Result);
        Assert.Equal(1, outcome.Moved);
        Assert.Equal("Groceries", outcome.FromCategory);
        Assert.Equal("Dining", outcome.ToCategory);

        await using var read = Db.NewDbContext();
        var catNames = await (
            from l in read.TxnLegs
            join a in read.Accounts on l.AccountId equals a.Id
            where l.HeaderId == headerId && a.AccountType == "category"
            select a.Name).ToListAsync();
        // The Groceries posting is now Dining; the Household posting is untouched.
        Assert.Equal(2, catNames.Count);
        Assert.Contains("Dining", catNames);
        Assert.Contains("Household", catNames);
        Assert.DoesNotContain("Groceries", catNames);
    }

    [Fact]
    public async Task SetSplitPostingCategory_leaves_the_other_postings_in_their_original_order()
    {
        // Recategorizing rebuilds the FULL posting set and hands it to PatchAsync,
        // which renumbers posting_index from array position. So the order of the
        // list this repository builds IS the user's split order — and a leg read with
        // no ORDER BY is not ordered by Postgres. Built that way, recategorizing one
        // line of a long paycheck split could silently reshuffle every other line of
        // it, in the register and in the editor.
        //
        // HONEST LIMIT: whether this test FAILS without an ORDER BY depends on the
        // heap order a seq scan happens to return, so it is a regression guard on the
        // invariant rather than a proof of the failure. The two sequential calls make a
        // permutation likelier (each rewrites every leg, moving rows in the heap),
        // but the assertion is the point: the arrangement the user made survives.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var alpha = await ledger.AddCategoryAsync("Alpha", "expense");
        var bravo = await ledger.AddCategoryAsync("Bravo", "expense");
        var charlie = await ledger.AddCategoryAsync("Charlie", "expense");
        var delta = await ledger.AddCategoryAsync("Delta", "expense");
        var echo = await ledger.AddCategoryAsync("Echo", "expense");
        var midway = await ledger.AddCategoryAsync("Midway", "expense");
        var arrived = await ledger.AddCategoryAsync("Arrived", "expense");

        var (_, headerId) = await ledger.AddMultiSplitAsync(
            bank.Id,
            new[] { (alpha.Id, 10m), (bravo.Id, 20m), (charlie.Id, 30m), (delta.Id, 40m), (echo.Id, 50m) },
            Utc(9));

        // Move the MIDDLE posting twice, so every leg gets rewritten both times.
        await using (var db = Db.NewDbContext())
        {
            Assert.Equal(
                TransactionsRepository.SplitPostingRecategorizeResult.Ok,
                (await new TransactionsRepository(db, TimeProvider.System).RecategorizeSplitPostingsAsync(
                    ledger.LedgerId, headerId, charlie.Id, midway.Id, dryRun: false)).Result);
        }
        await using (var db = Db.NewDbContext())
        {
            Assert.Equal(
                TransactionsRepository.SplitPostingRecategorizeResult.Ok,
                (await new TransactionsRepository(db, TimeProvider.System).RecategorizeSplitPostingsAsync(
                    ledger.LedgerId, headerId, midway.Id, arrived.Id, dryRun: false)).Result);
        }

        await using var read = Db.NewDbContext();
        var ordered = await (
            from l in read.TxnLegs
            join a in read.Accounts on l.AccountId equals a.Id
            where l.HeaderId == headerId && a.AccountType == "category"
            orderby l.PostingIndex
            select a.Name).ToListAsync();

        // Only the third posting changed category; positions 1, 2, 4 and 5 are where
        // the user left them.
        Assert.Equal(new[] { "Alpha", "Bravo", "Arrived", "Delta", "Echo" }, ordered);

        // And the amounts still line up with their postings — a permutation that
        // happened to preserve the category sequence would still be caught here.
        // The category leg carries the negation of the seeded (source-side) amount.
        var amounts = await (
            from l in read.TxnLegs
            join a in read.Accounts on l.AccountId equals a.Id
            where l.HeaderId == headerId && a.AccountType == "category"
            orderby l.PostingIndex
            select l.Amount).ToListAsync();
        Assert.Equal(new[] { -10m, -20m, -30m, -40m, -50m }, amounts);
    }

    [Fact]
    public async Task SetSplitPostingCategory_moves_every_fromCategory_posting_in_a_header()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("Groceries", "expense");
        var target = await ledger.AddCategoryAsync("Household", "expense");
        var dining = await ledger.AddCategoryAsync("Dining", "expense");
        // TWO postings on Groceries + one on Household. A re-home moves both.
        var (_, headerId) = await ledger.AddMultiSplitAsync(
            bank.Id, new[] { (groceries.Id, 10m), (groceries.Id, 20m), (target.Id, 5m) }, Utc(9));

        await using var db = Writer();
        var outcome = await new TransactionsRepository(db, TimeProvider.System).RecategorizeSplitPostingsAsync(
            ledger.LedgerId, headerId, groceries.Id, dining.Id, dryRun: false);

        Assert.Equal(TransactionsRepository.SplitPostingRecategorizeResult.Ok, outcome.Result);
        Assert.Equal(2, outcome.Moved);   // both Groceries postings

        await using var read = Db.NewDbContext();
        var catNames = await (
            from l in read.TxnLegs
            join a in read.Accounts on l.AccountId equals a.Id
            where l.HeaderId == headerId && a.AccountType == "category"
            select a.Name).ToListAsync();
        Assert.DoesNotContain("Groceries", catNames);
        Assert.Equal(2, catNames.Count(n => n == "Dining"));   // both re-homed to Dining
        Assert.Contains("Household", catNames);
    }

    [Fact]
    public async Task SetSplitPostingCategory_rejects_a_non_split_and_an_investment()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("Groceries", "expense");
        var dining = await ledger.AddCategoryAsync("Dining", "expense");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var sec = await ledger.AddSecurityAsync("Growth", "GRW");

        var (simpleLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, groceries.Id, -40m, Utc(9));
        var simpleHeader = await ledger.ResolveHeaderIdAsync(simpleLeg);
        var buyLeg = await ledger.AddInvestmentBuyAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, sec, 10m, 5m, Utc(10));
        var buyHeader = await ledger.ResolveHeaderIdAsync(buyLeg);

        await using var db = Writer();
        var repo = new TransactionsRepository(db, TimeProvider.System);

        // Single-posting bank txn → NotSplit (set_transaction_category handles those).
        Assert.Equal(TransactionsRepository.SplitPostingRecategorizeResult.NotSplit,
            (await repo.RecategorizeSplitPostingsAsync(
                ledger.LedgerId, simpleHeader, groceries.Id, dining.Id, false)).Result);
        // Investment header (action set) → HeaderNotBankShape; never reshaped.
        Assert.Equal(TransactionsRepository.SplitPostingRecategorizeResult.HeaderNotBankShape,
            (await repo.RecategorizeSplitPostingsAsync(
                ledger.LedgerId, buyHeader, groceries.Id, dining.Id, false)).Result);
    }

    [Fact]
    public async Task SetSplitPostingCategory_tool_bulk_previews_then_persists_with_rejects()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var groceries = await ledger.AddCategoryAsync("Groceries", "expense");
        var target = await ledger.AddCategoryAsync("Household", "expense");
        var dining = await ledger.AddCategoryAsync("Dining", "expense");
        // Two splits each with a Groceries posting + one simple (non-split) txn.
        var (_, split1) = await ledger.AddMultiSplitAsync(
            bank.Id, new[] { (groceries.Id, 30m), (target.Id, 20m) }, Utc(9));
        var (_, split2) = await ledger.AddMultiSplitAsync(
            bank.Id, new[] { (groceries.Id, 15m), (target.Id, 5m) }, Utc(10));
        var (simpleLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, groceries.Id, -40m, Utc(11));
        var simpleHeader = await ledger.ResolveHeaderIdAsync(simpleLeg);
        var ids = new[] { split1, split2, simpleHeader };

        // dryRun: moves 2 (one Groceries posting per split), simple rejected, nothing written.
        await using (var db = Db.NewDbContext())
        {
            var preview = await McpWriteTools.SetSplitPostingCategory(
                Guard, new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId, ids,
                groceries.Id, dining.Id, dryRun: true);
            Assert.True(preview.Ok);
            Assert.Equal(2, preview.Moved);
            Assert.Equal("Dining", preview.Category);
            Assert.Contains(preview.Rejects, r => r.HeaderId == simpleHeader && r.Reason == "not-a-split");
        }
        await using (var read = Db.NewDbContext())
            Assert.True(await read.TxnLegs.AnyAsync(l => l.HeaderId == split1 && l.AccountId == groceries.Id));

        // Real write.
        await using (var db = Db.NewDbContext())
        {
            var result = await McpWriteTools.SetSplitPostingCategory(
                Guard, new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId, ids,
                groceries.Id, dining.Id, dryRun: false);
            Assert.True(result.Ok);
            Assert.Equal(2, result.Moved);
            Assert.Single(result.Rejects);
        }
        await using (var read = Db.NewDbContext())
        {
            Assert.False(await read.TxnLegs.AnyAsync(l =>
                (l.HeaderId == split1 || l.HeaderId == split2) && l.AccountId == groceries.Id));
            Assert.Equal(2, await read.TxnLegs.CountAsync(l =>
                (l.HeaderId == split1 || l.HeaderId == split2) && l.AccountId == dining.Id));
        }
    }

    // --- Bulk recategorize (PR A): the tool takes many ids, best-effort, and returns a
    // structured reject list; batch-level failure only for a bad target / empty list. ---

    [Fact]
    public async Task BulkSetTransactionCategory_recategorizes_simple_ones_and_lists_rejects()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var savings = await ledger.AddBankAccountAsync("savings");
        var source = await ledger.AddCategoryAsync("Dining", "expense");
        var other = await ledger.AddCategoryAsync("Bills", "expense");
        var target = await ledger.AddCategoryAsync("Groceries", "expense");

        var (s1, _) = await ledger.AddTransactionPairAsync(bank.Id, source.Id, -25m, Utc(10));
        var (s2, _) = await ledger.AddTransactionPairAsync(bank.Id, source.Id, -12m, Utc(11));
        var (xfer, _) = await ledger.AddTransactionPairAsync(bank.Id, savings.Id, -100m, Utc(12)); // transfer
        var (_, split) = await ledger.AddMultiSplitAsync(
            bank.Id, new[] { (source.Id, 10m), (other.Id, 20m) }, Utc(13));                        // split
        var h1 = await ledger.ResolveHeaderIdAsync(s1);
        var h2 = await ledger.ResolveHeaderIdAsync(s2);
        var xferH = await ledger.ResolveHeaderIdAsync(xfer);

        await using var db = Writer();
        var result = await McpWriteTools.SetTransactionCategory(
            Guard, new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId,
            new[] { h1, h2, xferH, split }, target.Id, dryRun: false);

        Assert.True(result.Ok);
        Assert.Equal(2, result.Recategorized);
        Assert.Equal("Groceries", result.Category);
        Assert.Equal(2, result.Rejects.Count);
        Assert.Contains(result.Rejects, r => r.HeaderId == xferH && r.Reason == "transfer");
        Assert.Contains(result.Rejects, r => r.HeaderId == split && r.Reason == "split");

        await using var read = Db.NewDbContext();
        // The two simple txns' category legs moved to the target; the split's stayed put.
        Assert.Equal(2, await read.TxnLegs
            .CountAsync(l => l.LedgerId == ledger.LedgerId && l.AccountId == target.Id));
    }

    [Fact]
    public async Task BulkSetTransactionCategory_rejects_whole_call_when_target_is_not_a_category()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var source = await ledger.AddCategoryAsync("Dining", "expense");
        var (s1, _) = await ledger.AddTransactionPairAsync(bank.Id, source.Id, -25m, Utc(14));
        var h1 = await ledger.ResolveHeaderIdAsync(s1);

        await using var db = Writer();
        // Target is a bank account, not a category → batch-level reject, nothing written.
        var result = await McpWriteTools.SetTransactionCategory(
            Guard, new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId, new[] { h1 }, bank.Id, dryRun: false);

        Assert.False(result.Ok);
        Assert.Equal("target-category-not-in-ledger", result.Error);

        await using var read = Db.NewDbContext();
        Assert.Equal(1, await read.TxnLegs
            .CountAsync(l => l.HeaderId == h1 && l.AccountId == source.Id)); // untouched
    }

    [Fact]
    public async Task BulkSetTransactionCategory_dryRun_previews_without_writing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var source = await ledger.AddCategoryAsync("Dining", "expense");
        var target = await ledger.AddCategoryAsync("Groceries", "expense");
        var (s1, _) = await ledger.AddTransactionPairAsync(bank.Id, source.Id, -25m, Utc(16));
        var h1 = await ledger.ResolveHeaderIdAsync(s1);

        await using var db = Writer();
        var result = await McpWriteTools.SetTransactionCategory(
            Guard, new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId, new[] { h1 }, target.Id, dryRun: true);

        Assert.True(result.Ok);
        Assert.True(result.DryRun);
        Assert.Equal(1, result.Recategorized);

        await using var read = Db.NewDbContext();
        Assert.Equal(1, await read.TxnLegs
            .CountAsync(l => l.HeaderId == h1 && l.AccountId == source.Id)); // unchanged
    }

    // --- Tag lifecycle (PR A) ---

    [Fact]
    public async Task RenameTag_renames_in_place_and_rejects_a_name_clash()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var work = await ledger.AddBareTagAsync("work");
        await ledger.AddBareTagAsync("personal");

        await using var db = Writer();
        var repo = new TagsRepository(db);

        Assert.True((await McpWriteTools.RenameTag(Guard, repo, ledger.LedgerId, work, newName: "job")).Ok);
        // Renaming onto an existing name is refused (merge_tags is the tool for that).
        Assert.False((await McpWriteTools.RenameTag(Guard, repo, ledger.LedgerId, work, newName: "personal")).Ok);

        await using var read = Db.NewDbContext();
        Assert.True(await read.Tags.AnyAsync(t => t.Id == work && t.Name == "job"));
        Assert.True(await read.Tags.AnyAsync(t => t.Name == "personal" && t.LedgerId == ledger.LedgerId));
    }

    [Fact]
    public async Task CreateTag_makes_an_unattached_tag_and_refuses_what_the_endpoint_refuses()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await ledger.AddBareTagAsync("work");

        await using var db = Writer();
        var repo = new TagsRepository(db);

        // A preview validates and writes nothing.
        var preview = await McpWriteTools.CreateTag(Guard, repo, ledger.LedgerId, "  trip  ", "#3B82F6", dryRun: true);
        Assert.True(preview.Ok);
        await using (var before = Db.NewDbContext())
            Assert.False(await before.Tags.AnyAsync(t => t.LedgerId == ledger.LedgerId && t.Name == "trip"));

        // The name is trimmed and the colour lower-cased, as the endpoint does.
        var made = await McpWriteTools.CreateTag(Guard, repo, ledger.LedgerId, "  trip  ", "#3B82F6");
        Assert.True(made.Ok);
        Assert.NotEqual(Guid.Empty, made.Id);

        await using (var read = Db.NewDbContext())
            Assert.True(await read.Tags.AnyAsync(t =>
                t.Id == made.Id && t.LedgerId == ledger.LedgerId && t.Name == "trip" && t.Color == "#3b82f6"));

        // One name per ledger ignoring case, by the tool and by its preview.
        Assert.False((await McpWriteTools.CreateTag(Guard, repo, ledger.LedgerId, "WORK")).Ok);
        Assert.False((await McpWriteTools.CreateTag(Guard, repo, ledger.LedgerId, "work", dryRun: true)).Ok);
        // Empty, over-long and badly coloured are refused without writing.
        Assert.False((await McpWriteTools.CreateTag(Guard, repo, ledger.LedgerId, "   ")).Ok);
        Assert.False((await McpWriteTools.CreateTag(Guard, repo, ledger.LedgerId, new string('x', 65))).Ok);
        Assert.False((await McpWriteTools.CreateTag(Guard, repo, ledger.LedgerId, "ok", "blue")).Ok);

        await using var after = Db.NewDbContext();
        Assert.Equal(2, await after.Tags.CountAsync(t => t.LedgerId == ledger.LedgerId));
    }

    [Fact]
    public async Task MergeTags_repoints_assignments_and_deletes_source()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var (leg1, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -10m, Utc(17));
        var (leg2, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -20m, Utc(18));
        await ledger.SetSideTagsAsync(leg1, bank.Id, ["reimburse"], bank.Id);      // source, on the first
        await ledger.SetSideTagsAsync(leg2, bank.Id, ["reimbursable"], bank.Id);   // target, on the second
        var reimburse = await TagIdAsync(ledger, "reimburse");
        var reimbursable = await TagIdAsync(ledger, "reimbursable");

        // As the request context runs it: the merging member's user on the connection,
        // which the saved-report repoint checks for an owner or editor grant.
        await using var db = WriterAs(ledger.UserId);
        var result = await McpWriteTools.MergeTags(
            Guard, new TagsRepository(db), ledger.LedgerId, reimburse, reimbursable);
        Assert.True(result.Ok);

        await using var read = Db.NewDbContext();
        Assert.False(await read.Tags.AnyAsync(t => t.Id == reimburse));                         // source gone
        Assert.True(await read.TxnLegTags.AnyAsync(x => x.LegId == leg1 && x.TagId == reimbursable)); // repointed
    }

    private async Task<Guid> TagIdAsync(SyntheticLedger ledger, string name)
    {
        await using var db = Db.NewDbContext();
        return await db.Tags.Where(t => t.LedgerId == ledger.LedgerId && t.Name == name).Select(t => t.Id).SingleAsync();
    }

    [Fact]
    public async Task DeleteTag_removes_the_tag_and_cascades_its_assignments()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -10m, Utc(19));
        await ledger.SetSideTagsAsync(leg, bank.Id, ["temp"], bank.Id);
        var temp = await TagIdAsync(ledger, "temp");

        await using var db = Writer();
        Assert.True((await McpWriteTools.DeleteTag(Guard, new TagsRepository(db), ledger.LedgerId, temp)).Ok);

        await using var read = Db.NewDbContext();
        Assert.False(await read.Tags.AnyAsync(t => t.Id == temp));          // gone
        Assert.False(await read.TxnLegTags.AnyAsync(x => x.TagId == temp)); // assignment cascaded
    }

    [Fact]
    public async Task CleanupUnusedTags_removes_only_zero_use_tags()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -10m, Utc(20));
        await ledger.SetSideTagsAsync(leg, bank.Id, ["used"], bank.Id);
        var used = await TagIdAsync(ledger, "used");
        await ledger.AddBareTagAsync("orphan-a");
        await ledger.AddBareTagAsync("orphan-b");

        await using var db = Writer();
        var result = await McpWriteTools.CleanupUnusedTags(Guard, new TagsRepository(db), ledger.LedgerId);
        Assert.True(result.Ok);
        Assert.Contains("removed 2", result.After);

        await using var read = Db.NewDbContext();
        Assert.Equal(1, await read.Tags.CountAsync(t => t.LedgerId == ledger.LedgerId)); // only 'used' remains
        Assert.True(await read.Tags.AnyAsync(t => t.Id == used));
    }

    // --- Manual prices (PR A) ---

    [Fact]
    public async Task Price_add_update_delete_round_trips_and_marks_manual()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");

        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);

        var add = await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(15), close: 100m, currency: "usd");
        Assert.True(add.Ok);
        var priceId = add.Id;

        var upd = await McpWriteTools.UpdatePrice(Guard, repo, ledger.LedgerId, secId, priceId, close: 105m);
        Assert.True(upd.Ok);
        await using (var read = Db.NewDbContext())
        {
            var row = await read.SecurityPrices.FirstAsync(p => p.Id == priceId);
            Assert.Equal(105m, row.Price);
            Assert.Equal("USD", row.CurrencyCode);
            Assert.Equal(PriceSource.Manual, row.Source);   // a hand-entered/edited price owns its day
        }

        Assert.True((await McpWriteTools.DeletePrice(Guard, repo, ledger.LedgerId, secId, priceId)).Ok);
        await using (var read = Db.NewDbContext())
            Assert.False(await read.SecurityPrices.AnyAsync(p => p.Id == priceId));
    }

    [Fact]
    public async Task Add_price_without_a_currency_takes_the_latest_prices_currency()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);
        Assert.True((await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(10), close: 50m, currency: "CHF")).Ok);

        var preview = await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(15), close: 51m, dryRun: true);
        var add = await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(15), close: 51m);

        Assert.True(preview.Ok);
        Assert.Contains("CHF", preview.After);
        Assert.True(add.Ok);
        Assert.Contains("CHF", add.After);
        await using var read = Db.NewDbContext();
        Assert.Equal("CHF", (await read.SecurityPrices.FirstAsync(p => p.Id == add.Id)).CurrencyCode);
    }

    [Fact]
    public async Task Add_price_without_a_currency_is_refused_when_none_can_be_inferred()
    {
        // No price yet and no account holds it: nothing says what currency the figure is in.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);

        var preview = await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(15), close: 51m, dryRun: true);
        var add = await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(15), close: 51m);
        var invalid = await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(15), close: 51m, currency: "EURO");

        Assert.False(preview.Ok);
        Assert.Equal("security-price-currency-required", preview.Error);
        Assert.False(add.Ok);
        Assert.Equal("security-price-currency-required", add.Error);
        Assert.False(invalid.Ok);
        Assert.Equal("security-price-currency-invalid", invalid.Error);
        await using var read = Db.NewDbContext();
        Assert.False(await read.SecurityPrices.AnyAsync(p => p.SecurityId == secId));
    }

    [Fact]
    public async Task Price_history_gives_the_id_and_currency_the_price_tools_take()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        await ledger.AddSecurityPriceAsync(secId, 12.5m, Utc(10), PriceSource.Fetch, "EUR");

        await using var db = Writer();
        var point = Assert.Single(await new InvestmentReportingRepository(db, TimeProvider.System)
            .PriceHistoryAsync(ledger.LedgerId, secId, null, null));
        var repo = new SecuritiesRepository(db, TimeProvider.System);

        Assert.Equal("EUR", point.CurrencyCode);
        Assert.True((await McpWriteTools.UpdatePrice(Guard, repo, ledger.LedgerId, secId, point.Id, close: 13m)).Ok);
    }

    [Fact]
    public async Task Update_price_changes_the_currency_and_clears_high_low_and_volume()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);
        var priceId = (await McpWriteTools.AddPrice(
            Guard, repo, ledger.LedgerId, secId, Utc(15), close: 100m, currency: "USD",
            high: 110m, low: 90m, volume: 5000)).Id;

        var upd = await McpWriteTools.UpdatePrice(
            Guard, repo, ledger.LedgerId, secId, priceId, currency: "gbp", clear: ["high", "volume"]);

        Assert.True(upd.Ok, upd.Error);
        await using var read = Db.NewDbContext();
        var row = await read.SecurityPrices.FirstAsync(p => p.Id == priceId);
        Assert.Equal("GBP", row.CurrencyCode);
        Assert.Null(row.High);
        Assert.Null(row.Volume);
        Assert.Equal(90m, row.Low);          // not named in clear: left alone
        Assert.Equal(100m, row.Price);
    }

    [Fact]
    public async Task Update_price_refuses_a_bad_currency_a_bad_clear_and_a_value_that_is_also_cleared()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);
        var priceId = (await McpWriteTools.AddPrice(
            Guard, repo, ledger.LedgerId, secId, Utc(15), close: 100m, currency: "USD", high: 110m)).Id;

        Assert.Equal("security-price-currency-invalid",
            (await McpWriteTools.UpdatePrice(Guard, repo, ledger.LedgerId, secId, priceId, currency: "EURO")).Error);
        Assert.Equal("clear-field-invalid",
            (await McpWriteTools.UpdatePrice(Guard, repo, ledger.LedgerId, secId, priceId, clear: ["close"])).Error);
        Assert.Equal("clear-conflicts-with-value",
            (await McpWriteTools.UpdatePrice(Guard, repo, ledger.LedgerId, secId, priceId, high: 120m, clear: ["high"])).Error);
        Assert.Equal("HighLowInvalid",
            (await McpWriteTools.UpdatePrice(Guard, repo, ledger.LedgerId, secId, priceId, low: 130m)).Error);

        await using var read = Db.NewDbContext();
        var row = await read.SecurityPrices.FirstAsync(p => p.Id == priceId);
        Assert.Equal(("USD", 110m, (decimal?)null), (row.CurrencyCode, row.High, row.Low));
    }

    [Fact]
    public async Task Update_price_dry_run_runs_the_checks_and_shows_before_and_after_without_writing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);
        var first = (await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(10), close: 100m, currency: "USD")).Id;
        await McpWriteTools.AddPrice(Guard, repo, ledger.LedgerId, secId, Utc(11), close: 101m, currency: "USD");

        var preview = await McpWriteTools.UpdatePrice(
            Guard, repo, ledger.LedgerId, secId, first, close: 105m, dryRun: true);
        var collision = await McpWriteTools.UpdatePrice(
            Guard, repo, ledger.LedgerId, secId, first, date: Utc(11), dryRun: true);
        var missing = await McpWriteTools.UpdatePrice(
            Guard, repo, ledger.LedgerId, secId, Guid.NewGuid(), close: 105m, dryRun: true);

        Assert.True(preview.Ok);
        Assert.Contains("close=100", preview.Before);
        Assert.Contains("close=105", preview.After);
        Assert.False(collision.Ok);
        Assert.Equal("DateConflict", collision.Error);
        Assert.Equal("PriceNotInSecurity", missing.Error);
        await using var read = Db.NewDbContext();
        var row = await read.SecurityPrices.AsNoTracking().FirstAsync(p => p.Id == first);
        Assert.Equal(100m, row.Price);
        Assert.Equal(DateOnly.FromDateTime(Utc(10)), row.PriceDate);
    }

    [Fact]
    public async Task Delete_price_dry_run_shows_the_row_and_flags_a_price_a_trade_still_backs()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var secId = await ledger.AddSecurityAsync("Index Fund", "IDX");
        await ledger.AddInvestmentBuyAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, secId, 10m, 137.25m, Utc(15));
        await ledger.RecomputeTradePricesAsync();
        await ledger.AddSecurityPriceAsync(secId, 9m, Utc(3), PriceSource.Trade);   // no trade on the 3rd

        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);
        var points = await new InvestmentReportingRepository(db, TimeProvider.System)
            .PriceHistoryAsync(ledger.LedgerId, secId, null, null);
        var backed = points.Single(p => p.PriceDate == DateOnly.FromDateTime(Utc(15)));
        var orphan = points.Single(p => p.PriceDate == DateOnly.FromDateTime(Utc(3)));

        var backedPreview = await McpWriteTools.DeletePrice(Guard, repo, ledger.LedgerId, secId, backed.Id, dryRun: true);
        var orphanPreview = await McpWriteTools.DeletePrice(Guard, repo, ledger.LedgerId, secId, orphan.Id, dryRun: true);

        Assert.Contains("close=137.25", backedPreview.Before);
        Assert.Contains("trade-backed", backedPreview.Before);
        Assert.DoesNotContain("trade-backed", orphanPreview.Before);
        await using var read = Db.NewDbContext();
        Assert.Equal(2, await read.SecurityPrices.CountAsync(p => p.SecurityId == secId));   // nothing deleted

        var real = await McpWriteTools.DeletePrice(Guard, repo, ledger.LedgerId, secId, backed.Id);
        Assert.True(real.Ok);
        Assert.Contains("trade-backed", real.Before);   // said so on the real call too
        Assert.Equal("NotInSecurity",
            (await McpWriteTools.DeletePrice(Guard, repo, ledger.LedgerId, secId, backed.Id)).Error);
    }

    [Fact]
    public async Task Delete_prices_previews_by_default_then_deletes_exactly_what_it_listed()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        var other = await ledger.AddSecurityAsync("Other Fund", "OTH");
        for (var d = 1; d <= 6; d++)
            await ledger.AddSecurityPriceAsync(secId, 10m + d, Utc(d), d % 2 == 0 ? PriceSource.Fetch : PriceSource.Import);
        await ledger.AddSecurityPriceAsync(other, 50m, Utc(3));
        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);

        // Days 2..4 inclusive of the 2nd, exclusive of the 5th; fetch only → the 2nd and 4th.
        var preview = await McpWriteTools.DeletePrices(
            Guard, repo, ledger.LedgerId, secId, fromDate: Utc(2), toDate: Utc(5), source: "fetch");
        Assert.True(preview.Ok);
        Assert.True(preview.DryRun);
        Assert.Equal(2, preview.Matched);
        Assert.Equal(0, preview.Deleted);
        Assert.Equal([DateOnly.FromDateTime(Utc(2)), DateOnly.FromDateTime(Utc(4))],
            preview.Prices.Select(p => p.PriceDate).ToArray());
        await using (var read = Db.NewDbContext())
            Assert.Equal(6, await read.SecurityPrices.CountAsync(p => p.SecurityId == secId));

        var real = await McpWriteTools.DeletePrices(
            Guard, repo, ledger.LedgerId, secId, fromDate: Utc(2), toDate: Utc(5), source: "fetch", dryRun: false);
        Assert.True(real.Ok);
        Assert.Equal(2, real.Deleted);
        await using var after = Db.NewDbContext();
        Assert.Equal(4, await after.SecurityPrices.CountAsync(p => p.SecurityId == secId));
        Assert.Equal(1, await after.SecurityPrices.CountAsync(p => p.SecurityId == other));   // another security untouched
        Assert.Equal(1, await after.SecurityPrices.CountAsync(p => p.SecurityId == secId && p.PriceDate == DateOnly.FromDateTime(Utc(3))));
    }

    [Fact]
    public async Task Delete_prices_refuses_no_filter_a_bad_range_a_bad_source_and_a_foreign_security()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        await ledger.AddSecurityPriceAsync(secId, 10m, Utc(3));
        var elsewhere = await SyntheticLedger.CreateAsync(Db);
        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);

        Assert.Equal("filter-required",
            (await McpWriteTools.DeletePrices(Guard, repo, ledger.LedgerId, secId, dryRun: false)).Error);
        Assert.Equal("range-invalid",
            (await McpWriteTools.DeletePrices(Guard, repo, ledger.LedgerId, secId, fromDate: Utc(5), toDate: Utc(5), dryRun: false)).Error);
        Assert.Equal("price-source-invalid",
            (await McpWriteTools.DeletePrices(Guard, repo, ledger.LedgerId, secId, source: "yahoo", dryRun: false)).Error);
        Assert.Equal("security-not-in-ledger",
            (await McpWriteTools.DeletePrices(Guard, repo, elsewhere.LedgerId, secId, source: "import", dryRun: false)).Error);

        await using var read = Db.NewDbContext();
        Assert.Equal(1, await read.SecurityPrices.CountAsync(p => p.SecurityId == secId));
    }

    [Fact]
    public async Task Delete_prices_refuses_more_than_the_cap_and_deletes_nothing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Some Fund", "FND");
        await using (var seed = Db.NewDbContext())
        {
            var start = new DateOnly(2000, 1, 1);
            for (var i = 0; i < SecuritiesRepository.DeletePricesCap + 1; i++)
                seed.SecurityPrices.Add(new SecurityPriceRow
                {
                    Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, SecurityId = secId, Price = 1m,
                    CurrencyCode = "USD", PriceDate = start.AddDays(i), Source = PriceSource.Import,
                });
            await seed.SaveChangesAsync();
        }
        await using var db = Writer();
        var repo = new SecuritiesRepository(db, TimeProvider.System);

        var result = await McpWriteTools.DeletePrices(Guard, repo, ledger.LedgerId, secId, source: "import", dryRun: false);

        Assert.Equal("too-many-prices", result.Error);
        await using var read = Db.NewDbContext();
        Assert.Equal(SecuritiesRepository.DeletePricesCap + 1, await read.SecurityPrices.CountAsync(p => p.SecurityId == secId));
    }

    private static AccountsRepository AccountsRepo(AppDbContext db) =>
        new(db, new LegDerivedRecomputeService(db), TimeProvider.System);

    [Fact]
    public async Task CreateCategory_creates_a_category()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var db = Writer();
        var r = await McpWriteTools.CreateCategory(Guard, AccountsRepo(db), ledger.LedgerId, "Snacks", "expense");
        Assert.True(r.Ok);
        Assert.NotEqual(Guid.Empty, r.Id);

        await using var read = Db.NewDbContext();
        var acct = await read.Accounts.AsNoTracking().FirstOrDefaultAsync(a => a.Id == r.Id);
        Assert.NotNull(acct);
        Assert.Equal("Snacks", acct!.Name);
        Assert.Equal("category", acct.AccountType);
        Assert.Equal("expense", acct.CategoryKind);
    }

    [Fact]
    public async Task RenameCategory_renames()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var cat = await ledger.AddCategoryAsync("Old", "expense");
        await using var db = Writer();
        var r = await McpWriteTools.RenameCategory(Guard, AccountsRepo(db), ledger.LedgerId, cat.Id, "New");
        Assert.True(r.Ok);

        await using var read = Db.NewDbContext();
        Assert.Equal("New", (await read.Accounts.AsNoTracking().FirstAsync(a => a.Id == cat.Id)).Name);
    }

    [Fact]
    public async Task ReparentCategory_moves_then_blocks_a_cycle()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var parent = await ledger.AddCategoryAsync("Parent", "expense");
        var child = await ledger.AddCategoryAsync("Child", "expense");
        await using var db = Writer();
        var repo = AccountsRepo(db);

        var moved = await McpWriteTools.ReparentCategory(Guard, repo, ledger.LedgerId, child.Id, parent.Id);
        Assert.True(moved.Ok);
        await using (var read = Db.NewDbContext())
            Assert.Equal(parent.Id, (await read.Accounts.AsNoTracking().FirstAsync(a => a.Id == child.Id)).ParentId);

        // Moving the parent under its own (now) child would close a loop → rejected.
        var cycle = await McpWriteTools.ReparentCategory(Guard, repo, ledger.LedgerId, parent.Id, child.Id);
        Assert.False(cycle.Ok);
        Assert.Equal("WouldCycle", cycle.Error);
    }

    [Fact]
    public async Task UpdateSecurity_sets_ticker_and_name()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Old Name", ticker: null);
        await using var db = Writer();
        var r = await McpWriteTools.UpdateSecurity(
            Guard, new SecuritiesRepository(db, TimeProvider.System), ledger.LedgerId, secId, ticker: "NEWX", name: "New Name");
        Assert.True(r.Ok);

        await using var read = Db.NewDbContext();
        var sec = await new SecuritiesRepository(read, TimeProvider.System).GetByIdAsync(ledger.LedgerId, secId, today: null);
        Assert.Equal("NEWX", sec!.Ticker);
        Assert.Equal("New Name", sec.Name);
    }

    [Fact]
    public async Task SetSecurityComponents_sets_lookthrough_sleeves()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var secId = await ledger.AddSecurityAsync("Balanced Fund", "BAL", assetClass: "multi_asset");
        await using var db = Writer();
        var sleeves = new[]
        {
            new SecurityComponentDto("equity", "us", 60m),
            new SecurityComponentDto("fixed_income", null, 40m),
        };
        var r = await McpWriteTools.SetSecurityComponents(Guard, new SecuritiesRepository(db, TimeProvider.System), ledger.LedgerId, secId, sleeves);
        Assert.True(r.Ok);

        await using var read = Db.NewDbContext();
        var comps = await new SecuritiesRepository(read, TimeProvider.System).GetComponentsAsync(ledger.LedgerId, secId);
        Assert.Equal(2, comps!.Count);
        Assert.Contains(comps, c => c.AssetClass == "equity" && c.Region == "us" && c.Weight == 60m);
        Assert.Contains(comps, c => c.AssetClass == "fixed_income" && c.Weight == 40m);
    }

    [Fact]
    public async Task MergeSecurities_repoints_mappings_and_deactivates_source()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddSecurityAsync("Dup Fund", "DUP");
        var target = await ledger.AddSecurityAsync("Keeper Fund", "KEEP");
        await using (var seed = Db.NewDbContext())
        {
            seed.ProviderSecurityMappings.Add(new ProviderSecurityMappingRow
            {
                Id = Guid.NewGuid(), LedgerId = ledger.LedgerId,
                ProviderKey = "simplefin", ProviderSecurityId = "AAA", SecurityId = source,
                CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            });
            await seed.SaveChangesAsync();
        }

        // The merge repoints saved reports, which checks the caller's grant (migration 308).
        await using var db = WriterAs(ledger.UserId);
        var r = await McpWriteTools.MergeSecurities(Guard, new SecuritiesRepository(db, TimeProvider.System), ledger.LedgerId, source, target, dryRun: false);
        Assert.True(r.Ok);

        await using var read = Db.NewDbContext();
        // Source deactivated (reversible), not deleted.
        Assert.False((await read.Securities.AsNoTracking().FirstAsync(s => s.Id == source)).IsActive);
        Assert.True(await read.Securities.AsNoTracking().AnyAsync(s => s.Id == source));
        // Provider mapping repointed to the keeper; none left on the source.
        Assert.Equal(0, await read.ProviderSecurityMappings.CountAsync(m => m.SecurityId == source));
        Assert.Equal(1, await read.ProviderSecurityMappings
            .CountAsync(m => m.SecurityId == target && m.ProviderSecurityId == "AAA"));
    }

    // ---- set_transaction_tags (ADR-0081 D6 — the bulk exception) ----

    /// <summary>Every tag stored on the transaction, header or leg: a one-split's
    /// land on the writing side's leg.</summary>
    private static async Task<List<string>> TagNamesForHeader(AppDbContext db, Guid ledgerId, Guid headerId) =>
        (await (from p in db.TxnHeaderTags.AsNoTracking()
                where p.HeaderId == headerId && p.LedgerId == ledgerId
                join t in db.Tags.AsNoTracking() on p.TagId equals t.Id
                select t.Name).ToListAsync())
        .Concat(await (from l in db.TxnLegs.AsNoTracking()
                       where l.HeaderId == headerId
                       join p in db.TxnLegTags.AsNoTracking() on l.Id equals p.LegId
                       join t in db.Tags.AsNoTracking() on p.TagId equals t.Id
                       select t.Name).ToListAsync())
        .ToList();

    [Fact]
    public async Task SetTransactionTags_bulk_tags_many_headers_and_inserts_a_new_tag_once()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var (leg1, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -10m, Utc(3));
        var (leg2, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -20m, Utc(4));
        var h1 = await ledger.ResolveHeaderIdAsync(leg1);
        var h2 = await ledger.ResolveHeaderIdAsync(leg2);

        await using var db = Writer();
        var outcome = await new TransactionsRepository(db, TimeProvider.System)
            .SetTransactionTagsAsync(ledger.LedgerId, new[] { h1, h2 }, bank.Id, new[] { "reimbursable" }, dryRun: false);

        Assert.Equal(TransactionsRepository.SetTagsResult.Ok, outcome.Result);
        Assert.Equal(2, outcome.HeaderCount);

        await using var read = Db.NewDbContext();
        // Both transactions carry the tag, on the bank side of each one-split...
        Assert.Equal(2, await read.TxnLegTags.CountAsync(t => t.LedgerId == ledger.LedgerId));
        Assert.Equal(0, await read.TxnHeaderTags.CountAsync(t => t.LedgerId == ledger.LedgerId));
        // ...and the brand-new tag hit the dictionary EXACTLY once (resolve-once across
        // the batch — a per-header re-resolve would have inserted a duplicate row).
        Assert.Equal(1, await read.Tags
            .CountAsync(t => t.LedgerId == ledger.LedgerId && t.Name == "reimbursable"));
    }

    [Fact]
    public async Task SetTransactionTags_is_a_replace_set_and_empty_clears()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -10m, Utc(5));
        var h = await ledger.ResolveHeaderIdAsync(leg);

        await using (var db = Writer())
            await new TransactionsRepository(db, TimeProvider.System)
                .SetTransactionTagsAsync(ledger.LedgerId, new[] { h }, bank.Id, new[] { "a", "b" }, dryRun: false);

        // Replace: {a,b} -> {b,c}
        await using (var db = Writer())
            await new TransactionsRepository(db, TimeProvider.System)
                .SetTransactionTagsAsync(ledger.LedgerId, new[] { h }, bank.Id, new[] { "b", "c" }, dryRun: false);
        await using (var read = Db.NewDbContext())
            Assert.Equal(new[] { "b", "c" },
                (await TagNamesForHeader(read, ledger.LedgerId, h)).OrderBy(n => n).ToArray());

        // Clear: [] removes every pairing.
        await using (var db = Writer())
            await new TransactionsRepository(db, TimeProvider.System)
                .SetTransactionTagsAsync(ledger.LedgerId, new[] { h }, bank.Id, Array.Empty<string>(), dryRun: false);
        await using (var read = Db.NewDbContext())
            Assert.Empty(await TagNamesForHeader(read, ledger.LedgerId, h));
    }

    [Fact]
    public async Task SetTransactionTags_rejects_whole_batch_when_a_header_is_foreign()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -10m, Utc(6));
        var h = await ledger.ResolveHeaderIdAsync(leg);
        var foreign = Guid.NewGuid();

        await using var db = Writer();
        var outcome = await new TransactionsRepository(db, TimeProvider.System)
            .SetTransactionTagsAsync(ledger.LedgerId, new[] { h, foreign }, bank.Id, new[] { "x" }, dryRun: false);

        Assert.Equal(TransactionsRepository.SetTagsResult.HeadersNotInLedger, outcome.Result);
        Assert.Contains(foreign, outcome.UnknownHeaderIds);

        // All-or-nothing: the valid header was NOT tagged, no tag row created.
        await using var read = Db.NewDbContext();
        Assert.Empty(await TagNamesForHeader(read, ledger.LedgerId, h));
        Assert.Equal(0, await read.Tags.CountAsync(t => t.LedgerId == ledger.LedgerId && t.Name == "x"));
    }

    [Fact]
    public async Task SetTransactionTags_dryRun_reports_without_writing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -10m, Utc(7));
        var h = await ledger.ResolveHeaderIdAsync(leg);

        await using var db = Writer();
        var outcome = await new TransactionsRepository(db, TimeProvider.System)
            .SetTransactionTagsAsync(ledger.LedgerId, new[] { h }, bank.Id, new[] { "preview" }, dryRun: true);

        Assert.Equal(TransactionsRepository.SetTagsResult.Ok, outcome.Result);
        Assert.Equal(1, outcome.HeaderCount);
        Assert.Contains("preview", outcome.Tags);
        // The dry run says where the tags would land.
        Assert.Equal(new SetTransactionTagsPlacement(h, SetTransactionTagsContract.LandsOnSide, null),
            Assert.Single(outcome.Placements));

        await using var read = Db.NewDbContext();
        Assert.Empty(await TagNamesForHeader(read, ledger.LedgerId, h));   // nothing written
        Assert.Equal(0, await read.Tags.CountAsync(t => t.LedgerId == ledger.LedgerId && t.Name == "preview"));
    }

    [Fact]
    public async Task SetTransactionTags_tool_summarizes_ok_and_flags_unknown_and_empty()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("Dining", "expense");
        var (leg, _) = await ledger.AddTransactionPairAsync(bank.Id, cat.Id, -10m, Utc(8));
        var h = await ledger.ResolveHeaderIdAsync(leg);

        await using var db = Writer();
        var repo = new TransactionsRepository(db, TimeProvider.System);

        var ok = await McpWriteTools.SetTransactionTags(Guard, repo, ledger.LedgerId, new[] { h }, bank.Id, new[] { "x" });
        Assert.True(ok.Ok);
        Assert.Contains("tagged 1", ok.After);

        var bad = await McpWriteTools.SetTransactionTags(
            Guard, repo, ledger.LedgerId, new[] { Guid.NewGuid() }, bank.Id, new[] { "x" });
        Assert.False(bad.Ok);
        Assert.Contains("not-in-ledger", bad.Error);

        var empty = await McpWriteTools.SetTransactionTags(
            Guard, repo, ledger.LedgerId, Array.Empty<Guid>(), bank.Id, new[] { "x" });
        Assert.False(empty.Ok);
        Assert.Equal("no-transactions", empty.Error);

        var noAccount = await McpWriteTools.SetTransactionTags(
            Guard, repo, ledger.LedgerId, new[] { h }, Guid.Empty, new[] { "x" });
        Assert.False(noAccount.Ok);
        Assert.Equal("accountId-required", noAccount.Error);
    }

    [Fact]
    public async Task SetTransactionTags_refuses_the_whole_call_when_a_row_is_read_only_from_the_account()
    {
        // A split's line seen from its category is read-only there: that register
        // cannot edit its tags. One such row refuses the call, and nothing is tagged,
        // the one-split that could have been tagged included.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var dining = await ledger.AddCategoryAsync("Dining", "expense");
        var fuel = await ledger.AddCategoryAsync("Fuel", "expense");
        var (oneLeg, _) = await ledger.AddTransactionPairAsync(bank.Id, dining.Id, -10m, Utc(9));
        var one = await ledger.ResolveHeaderIdAsync(oneLeg);
        var split = await ledger.AddMultiSplitAsync(bank.Id, [(dining.Id, -5m), (fuel.Id, -7m)], Utc(9));
        var splitHeader = await ledger.ResolveHeaderIdAsync(split.OriginIds[0]);

        await using var db = WriterAs(ledger.UserId);
        var result = await McpWriteTools.SetTransactionTags(
            Guard, new TransactionsRepository(db, TimeProvider.System), ledger.LedgerId,
            new[] { one, splitHeader }, dining.Id, new[] { "x" });

        Assert.False(result.Ok);
        Assert.Contains(splitHeader.ToString(), result.Error);
        Assert.Contains(SetTransactionTagsContract.ReadOnlyRowReason, result.Error);
        Assert.Contains(result.Placements, p => p.TransactionId == splitHeader && p.Refused == SetTransactionTagsContract.ReadOnlyRowReason);
        await using var read = Db.NewDbContext();
        Assert.Empty(await TagNamesForHeader(read, ledger.LedgerId, one));
        Assert.Empty(await TagNamesForHeader(read, ledger.LedgerId, splitHeader));
    }

    [Fact]
    public async Task SetTransactionTags_dry_run_says_a_split_takes_the_tags_as_a_whole()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var dining = await ledger.AddCategoryAsync("Dining", "expense");
        var fuel = await ledger.AddCategoryAsync("Fuel", "expense");
        var split = await ledger.AddMultiSplitAsync(bank.Id, [(dining.Id, -5m), (fuel.Id, -7m)], Utc(10));
        var splitHeader = await ledger.ResolveHeaderIdAsync(split.OriginIds[0]);

        await using var db = WriterAs(ledger.UserId);
        var repo = new TransactionsRepository(db, TimeProvider.System);
        var preview = await McpWriteTools.SetTransactionTags(
            Guard, repo, ledger.LedgerId, new[] { splitHeader }, bank.Id, new[] { "trip" }, dryRun: true);

        Assert.True(preview.Ok);
        Assert.Equal(SetTransactionTagsContract.LandsOnTransaction, Assert.Single(preview.Placements).LandsOn);
        await using (var read = Db.NewDbContext())
            Assert.Empty(await TagNamesForHeader(read, ledger.LedgerId, splitHeader));

        var written = await McpWriteTools.SetTransactionTags(
            Guard, repo, ledger.LedgerId, new[] { splitHeader }, bank.Id, new[] { "trip" });
        Assert.True(written.Ok);
        await using var after = Db.NewDbContext();
        Assert.Equal(1, await after.TxnHeaderTags.CountAsync(t => t.HeaderId == splitHeader));
        Assert.Equal(0, await (from l in after.TxnLegs where l.HeaderId == splitHeader
                               join p in after.TxnLegTags on l.Id equals p.LegId select p).CountAsync());
    }
}
