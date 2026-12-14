using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

using Npgsql;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Accounts;

/// <summary>
/// FU-108: a category write that reads the tree (a reparent's cycle walk, a merge's descendant
/// check and its budget-target clash count, a delete's emptiness test, a create under a parent)
/// takes the ledger write lock first, so two of them take turns and the second reads what the
/// first committed. Each test runs real concurrent requests or transactions, over many rounds,
/// and holds the end state to the one thing a lost race breaks: the category tree is acyclic
/// and no row points at a parent that is gone.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class CategoryTreeConcurrencyTests : DatabaseTest
{
    public CategoryTreeConcurrencyTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const int Rounds = 12;

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(SyntheticLedger ledger, string tail) => $"/api/ledgers/{ledger.LedgerId}/{tail}";

    /// <summary>The tree as stored: it must have no loop and no dangling parent.</summary>
    private async Task AssertValidTreeAsync(SyntheticLedger ledger)
    {
        await using var db = Db.NewDbContext();
        var parents = await db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledger.LedgerId && a.AccountType == "category")
            .ToDictionaryAsync(a => a.Id, a => a.ParentId);
        foreach (var (id, parent) in parents)
        {
            if (parent is { } p) Assert.True(parents.ContainsKey(p), $"{id} points at a parent that is gone");
            var seen = new HashSet<Guid> { id };
            for (var cursor = parent; cursor is { } c; cursor = parents[c])
                Assert.True(seen.Add(c), $"the category tree has a loop through {c}");
        }
    }

    private async Task<long> VersionAsync(Guid id)
    {
        await using var db = Db.NewDbContext();
        return await db.Accounts.AsNoTracking().Where(a => a.Id == id).Select(a => a.Version).SingleAsync();
    }

    private const string Month = "2026-04";

    /// <summary>A stored budget target, as a person's earlier set left it.</summary>
    private async Task SeedTargetAsync(SyntheticLedger ledger, Guid categoryId)
    {
        await using var db = Db.NewDbContext();
        db.BudgetTargets.Add(new Coffer.Api.Db.Entities.BudgetTargetRow
        {
            Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, CategoryId = categoryId,
            TargetMonth = new DateOnly(2026, 4, 1), Amount = 25m, CurrencyCode = "USD",
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow,
        });
        await db.SaveChangesAsync();
    }

    /// <summary>The budget rule of ADR-0099 D1a: no month has a target on a category and on one of its
    /// descendants. The tree must still be valid (no loop, no dangling parent) as well.</summary>
    private async Task AssertNoTargetOnANodeAndItsDescendantAsync(SyntheticLedger ledger)
    {
        await AssertValidTreeAsync(ledger);
        await using var db = Db.NewDbContext();
        var parents = await db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledger.LedgerId && a.AccountType == "category")
            .ToDictionaryAsync(a => a.Id, a => a.ParentId);
        var targets = await db.BudgetTargets.AsNoTracking().Where(t => t.LedgerId == ledger.LedgerId)
            .Select(t => new { t.CategoryId, t.TargetMonth }).ToListAsync();
        var held = targets.Select(t => (t.CategoryId, t.TargetMonth)).ToHashSet();
        foreach (var (category, month) in held)
            for (var cursor = parents.GetValueOrDefault(category); cursor is { } c; cursor = parents.GetValueOrDefault(c))
                Assert.False(held.Contains((c, month)),
                    $"{category} and its ancestor {c} both hold a target for {month:yyyy-MM}");
    }

    private static HttpResponseMessage[] AssertNoServerError(params HttpResponseMessage[] responses)
    {
        Assert.All(responses, r => Assert.True((int)r.StatusCode < 500, $"unexpected {(int)r.StatusCode}"));
        return responses;
    }

    /// <summary>
    /// A reparent and a set of a budget cell, racing: a category moved under (or over) one that holds a
    /// target for the month, while a target is set on the other side. Whichever takes the lock first, the
    /// second reads what it committed and is refused, so the month never ends with a target on a category and
    /// on its descendant. Both orientations (the set on the new descendant, on the new ancestor) are run.
    /// </summary>
    [Fact]
    public async Task A_reparent_and_a_budget_cell_set_never_leave_a_target_on_a_node_and_its_descendant()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        for (var round = 0; round < Rounds; round++)
        {
            var held = await ledger.AddCategoryAsync($"held-{round}");
            var other = await ledger.AddCategoryAsync($"other-{round}");
            await SeedTargetAsync(ledger, held.Id);

            var gate = new TaskCompletionSource();
            Func<Task<HttpResponseMessage>> move, set;
            if (round % 2 == 0)
            {
                // `other` moves under `held`, which holds the month; the set lands on `other`.
                move = async () => { await gate.Task; return await client.PatchAsJsonAsync(
                    Url(ledger, $"categories/{other.Id}/parent"), new { parentId = held.Id, version = 1 }); };
                set = async () => { await gate.Task; return await client.PutAsJsonAsync(
                    Url(ledger, "budget/targets"), new SetBudgetTargetRequest(other.Id, Month, 10m, 0)); };
            }
            else
            {
                // `held` moves under `other`; the set lands on `other`, its new ancestor.
                move = async () => { await gate.Task; return await client.PatchAsJsonAsync(
                    Url(ledger, $"categories/{held.Id}/parent"), new { parentId = other.Id, version = 1 }); };
                set = async () => { await gate.Task; return await client.PutAsJsonAsync(
                    Url(ledger, "budget/targets"), new SetBudgetTargetRequest(other.Id, Month, 10m, 0)); };
            }
            var moveTask = move();
            var setTask = set();
            gate.SetResult();
            var responses = AssertNoServerError(await moveTask, await setTask);

            // Each is valid alone, so the one that takes the lock second is refused by what the
            // first committed: exactly one succeeds. Two refusals would pass the invariant below
            // for an unrelated reason (a bad body, a stale version), so they fail here.
            Assert.True(responses.Count(r => r.IsSuccessStatusCode) == 1,
                $"round {round}: expected exactly one success, got {string.Join(", ", responses.Select(r => (int)r.StatusCode))}");
            await AssertNoTargetOnANodeAndItsDescendantAsync(ledger);
        }
    }

    /// <summary>
    /// A merge and a set of a budget cell, racing: the merge moves the folded category's children under
    /// the survivor, which holds a target for the month, while a target is set on one of those children.
    /// The second to take the lock reads what the first committed, so the month never ends with a target on
    /// the survivor and on its new descendant.
    /// </summary>
    [Fact]
    public async Task A_merge_and_a_budget_cell_set_never_leave_a_target_on_a_node_and_its_descendant()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        for (var round = 0; round < Rounds * 4; round++)
        {
            var folded = await ledger.AddCategoryAsync($"folded-{round}");
            var child = await ledger.AddCategoryAsync($"child-{round}", parentId: folded.Id);
            var survivor = await ledger.AddCategoryAsync($"survivor-{round}");
            await SeedTargetAsync(ledger, survivor.Id);

            var gate = new TaskCompletionSource();
            async Task<HttpResponseMessage> Merge()
            {
                await gate.Task;
                return await client.PostAsJsonAsync(Url(ledger, $"categories/{folded.Id}/merge"),
                    new { targetId = survivor.Id, version = 1 });
            }
            async Task<HttpResponseMessage> Set()
            {
                await gate.Task;
                return await client.PutAsJsonAsync(Url(ledger, "budget/targets"),
                    new SetBudgetTargetRequest(child.Id, Month, 10m, 0));
            }
            var mergeTask = Merge();
            var setTask = Set();
            gate.SetResult();
            // Both can succeed: a merge that runs after the set folds the child's target into the
            // survivor's, which wins (ADR-0099), so the month still holds one target on the path.
            var (merge, set) = (await mergeTask, await setTask);
            AssertNoServerError(merge, set);

            // The merge succeeds whichever side took the lock first. The set either landed before
            // it (and the merge dropped the child's target in favour of the survivor's) or was
            // refused after it (the child sits under a survivor that holds the month). Either
            // way the survivor's target is kept and the child holds none: a state a lost race
            // cannot produce, and one both refusals could not either.
            Assert.True(merge.IsSuccessStatusCode, $"round {round}: merge answered {(int)merge.StatusCode}");
            Assert.True(set.IsSuccessStatusCode || (int)set.StatusCode == 422,
                $"round {round}: set answered {(int)set.StatusCode}");
            await AssertNoTargetOnANodeAndItsDescendantAsync(ledger);
            await using var db = Db.NewDbContext();
            var held = await db.BudgetTargets.AsNoTracking()
                .Where(t => t.LedgerId == ledger.LedgerId && (t.CategoryId == survivor.Id || t.CategoryId == child.Id))
                .Select(t => t.CategoryId).ToListAsync();
            Assert.Equal([survivor.Id], held);
        }
    }

    /// <summary>
    /// The lock order of FU-108 for a merge against a budget set, held in place instead of left to
    /// timing: the set is stopped between its ancestor check and its insert, holding the ledger
    /// lock, and a merge that would reparent the category the set is writing on is started. It
    /// must wait for the set, not run past it: without the merge's lock it finishes first and the
    /// set then writes a target on a category already moved under a survivor that holds the month.
    /// Once the set commits, the merge runs and drops the child's target.
    /// </summary>
    [Fact]
    public async Task A_merge_started_while_a_budget_set_is_before_its_write_waits_for_it_and_drops_the_childs_target()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var folded = await ledger.AddCategoryAsync("folded");
        var child = await ledger.AddCategoryAsync("child", parentId: folded.Id);
        var survivor = await ledger.AddCategoryAsync("survivor");
        await SeedTargetAsync(ledger, survivor.Id);

        Task<AccountsRepository.MergeCategoryOutcome>? merging = null;
        var waited = false;
        await using var mergeDb = Db.NewRequestDbContextAsUser(ledger.UserId);
        await mergeDb.Database.OpenConnectionAsync();
        var pid = ((NpgsqlConnection)mergeDb.Database.GetDbConnection()).ProcessID;
        var hold = new BeforeFirstCommand(
            sql => sql.Contains("INSERT INTO", StringComparison.Ordinal) && sql.Contains("budget_targets", StringComparison.Ordinal),
            async () =>
            {
                merging = Task.Run(() => new AccountsRepository(mergeDb, new LegDerivedRecomputeService(mergeDb), TimeProvider.System)
                    .MergeCategoryAsync(ledger.LedgerId, folded.Id, survivor.Id, dryRun: false));
                await WaitForLockWaiterOrDoneAsync(merging, pid);
                waited = !merging.IsCompleted;
            });

        BudgetTargetsRepository.SetOutcome set;
        try
        {
            await using var setDb = Db.NewRequestDbContextAsUser(ledger.UserId, hold);
            set = await new BudgetTargetsRepository(setDb, TimeProvider.System)
                .SetAsync(ledger.LedgerId, child.Id, new DateOnly(2026, 4, 1), 10m);
        }
        finally
        {
            if (merging is not null)
                try { await merging; } catch (Exception) { /* asserted below, or superseded */ }
        }

        Assert.True(hold.Fired, "the merge was never started while the set was before its write, so nothing was contended");
        Assert.True(waited, "the merge ran to completion while the set held the ledger lock: it does not take the lock first");
        Assert.Equal(BudgetTargetsRepository.SetResult.Ok, set.Result);
        var merged = await merging!;
        Assert.Equal(AccountsRepository.MergeCategoryResult.Ok, merged.Result);
        Assert.Equal(1, merged.BudgetTargetsDropped);
        await AssertNoTargetOnANodeAndItsDescendantAsync(ledger);
        await using var db = Db.NewDbContext();
        Assert.Equal([survivor.Id], await db.BudgetTargets.AsNoTracking()
            .Where(t => t.LedgerId == ledger.LedgerId).Select(t => t.CategoryId).ToListAsync());
    }

    /// <summary>Wait until the session of <paramref name="pid"/> waits on a lock, or the task ends.</summary>
    private async Task WaitForLockWaiterOrDoneAsync(Task running, int pid)
    {
        await using var probe = new NpgsqlConnection(Db.SuperuserConnectionString);
        await probe.OpenAsync();
        for (var i = 0; i < 400 && !running.IsCompleted; i++)
        {
            await using var cmd = new NpgsqlCommand(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid = @pid", probe);
            cmd.Parameters.AddWithValue("pid", pid);
            if ((long)(await cmd.ExecuteScalarAsync())! >= 1) return;
            await Task.Delay(25);
        }
    }

    /// <summary>Runs <c>action</c> once, just before the first command whose text
    /// <paramref name="matches"/> accepts is sent.</summary>
    private sealed class BeforeFirstCommand(Func<string, bool> matches, Func<Task> action) : DbCommandInterceptor
    {
        private int _fired;

        public bool Fired => Volatile.Read(ref _fired) == 1;

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            await MaybeAsync(command);
            return result;
        }

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            await MaybeAsync(command);
            return result;
        }

        private async Task MaybeAsync(DbCommand command)
        {
            if (matches(command.CommandText) && Interlocked.Exchange(ref _fired, 1) == 0) await action();
        }
    }

    [Fact]
    public async Task Two_reparents_that_would_close_a_loop_between_them_never_both_succeed()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var bothSucceeded = 0;
        for (var round = 0; round < Rounds; round++)
        {
            // Two top-level categories, each with a child: moving x under y's child while y moves
            // under x's child would close a loop of four.
            var x = await ledger.AddCategoryAsync($"x-{round}");
            var xChild = await ledger.AddCategoryAsync($"x-child-{round}", parentId: x.Id);
            var y = await ledger.AddCategoryAsync($"y-{round}");
            var yChild = await ledger.AddCategoryAsync($"y-child-{round}", parentId: y.Id);

            var gate = new TaskCompletionSource();
            async Task<HttpResponseMessage> Move(Guid id, Guid parent)
            {
                await gate.Task;
                return await client.PatchAsJsonAsync(Url(ledger, $"categories/{id}/parent"),
                    new { parentId = parent, version = 1 });
            }
            var first = Move(x.Id, yChild.Id);
            var second = Move(y.Id, xChild.Id);
            gate.SetResult();
            var responses = await Task.WhenAll(first, second);

            Assert.All(responses, r => Assert.True(
                r.StatusCode is HttpStatusCode.NoContent or HttpStatusCode.UnprocessableEntity,
                $"unexpected {(int)r.StatusCode}"));
            if (responses.All(r => r.StatusCode == HttpStatusCode.NoContent)) bothSucceeded++;
            await AssertValidTreeAsync(ledger);
        }
        Assert.Equal(0, bothSucceeded);
    }

    [Fact]
    public async Task A_merge_and_a_reparent_that_would_close_a_loop_between_them_leave_a_valid_tree()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);

        for (var round = 0; round < Rounds; round++)
        {
            // a has a child c; b is top level. Merging a into b moves c under b, and moving b under
            // c would then loop. Run against each other, either order must end acyclic.
            var a = await ledger.AddCategoryAsync($"a-{round}");
            var c = await ledger.AddCategoryAsync($"c-{round}", parentId: a.Id);
            var b = await ledger.AddCategoryAsync($"b-{round}");

            // Two request contexts, no versions named: the lock alone has to order them.
            await using var mergeDb = Db.NewRequestDbContextAsUser(ledger.UserId);
            await using var moveDb = Db.NewRequestDbContextAsUser(ledger.UserId);
            var merge = new AccountsRepository(mergeDb, new LegDerivedRecomputeService(mergeDb), TimeProvider.System);
            var move = new AccountsRepository(moveDb, new LegDerivedRecomputeService(moveDb), TimeProvider.System);

            var gate = new TaskCompletionSource();
            var mergeTask = Task.Run(async () =>
            {
                await gate.Task;
                return await merge.MergeCategoryAsync(ledger.LedgerId, a.Id, b.Id, dryRun: false);
            });
            var moveTask = Task.Run(async () =>
            {
                await gate.Task;
                return await move.ReparentCategoryAsync(ledger.LedgerId, b.Id, c.Id, dryRun: false);
            });
            gate.SetResult();
            var (merged, moved) = (await mergeTask, await moveTask);

            // Both orders are valid; what must not happen is a tree both writes agreed to. Each is
            // valid alone and refused by the other's result, so exactly one of them succeeds.
            var mergeOk = merged.Result == AccountsRepository.MergeCategoryResult.Ok;
            var moveOk = moved == AccountsRepository.ReparentCategoryResult.Ok;
            Assert.True(mergeOk != moveOk, $"round {round}: merge {merged.Result}, move {moved}: expected exactly one to succeed");
            await AssertValidTreeAsync(ledger);
        }
    }

    [Fact]
    public async Task A_create_under_a_parent_and_a_delete_of_that_parent_take_turns()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var created = 0;
        var deleted = 0;
        for (var round = 0; round < Rounds; round++)
        {
            var parent = await ledger.AddCategoryAsync($"parent-{round}");
            var gate = new TaskCompletionSource();
            async Task<HttpResponseMessage> Create()
            {
                await gate.Task;
                return await client.PostAsJsonAsync(Url(ledger, "accounts"),
                    new { name = $"child-{round}", accountType = "category", categoryKind = "expense", parentId = parent.Id });
            }
            async Task<HttpResponseMessage> Delete()
            {
                await gate.Task;
                var request = new HttpRequestMessage(HttpMethod.Delete, Url(ledger, $"categories/{parent.Id}"));
                request.Headers.TryAddWithoutValidation("If-Match", "\"1\"");
                return await client.SendAsync(request);
            }
            var createTask = Create();
            var deleteTask = Delete();
            gate.SetResult();
            var (create, delete) = (await createTask, await deleteTask);

            // Exactly one of them wins: the child exists under a parent that exists, or the parent
            // is gone and the child was refused. Never a child under a vanished parent, never a 500.
            Assert.True((int)create.StatusCode < 500, await create.Content.ReadAsStringAsync());
            Assert.True((int)delete.StatusCode < 500, await delete.Content.ReadAsStringAsync());
            var childMade = create.IsSuccessStatusCode;
            var parentGone = delete.StatusCode == HttpStatusCode.NoContent;
            Assert.False(childMade && parentGone, "a child was made under a parent that was deleted");
            if (childMade) created++;
            if (parentGone) deleted++;
            await AssertValidTreeAsync(ledger);
        }
        Assert.Equal(Rounds, created + deleted);
    }

    [Fact]
    public async Task A_wide_and_deep_tree_merges_and_moves_under_load_without_a_loop()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        // A chain 15 deep and a parent with 40 children: the shapes a long-lived ledger holds.
        var chain = new List<Guid>();
        Guid? parent = null;
        for (var i = 0; i < 15; i++)
        {
            var row = await ledger.AddCategoryAsync($"deep-{i}", parentId: parent);
            chain.Add(row.Id);
            parent = row.Id;
        }
        var wide = await ledger.AddCategoryAsync("wide");
        for (var i = 0; i < 40; i++) await ledger.AddCategoryAsync($"wide-{i}", parentId: wide.Id);
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        using var client = await ClientAsync(factory, ledger);

        var gate = new TaskCompletionSource();
        async Task<HttpResponseMessage> Merge(Guid source, Guid target)
        {
            await gate.Task;
            return await client.PostAsJsonAsync(Url(ledger, $"categories/{source}/merge"),
                new { targetId = target, version = 1 });
        }
        async Task<HttpResponseMessage> Move(Guid id, Guid? to)
        {
            await gate.Task;
            return await client.PatchAsJsonAsync(Url(ledger, $"categories/{id}/parent"), new { parentId = to, version = 1 });
        }
        var tasks = new[]
        {
            Merge(wide.Id, chain[14]),
            Move(chain[0], chain[14]),
            Move(chain[7], null),
            Move(chain[14], wide.Id),
        };
        gate.SetResult();
        var responses = await Task.WhenAll(tasks);

        Assert.All(responses, r => Assert.True((int)r.StatusCode < 500, $"unexpected {(int)r.StatusCode}"));
        await AssertValidTreeAsync(ledger);
        Assert.Contains(responses, r => r.IsSuccessStatusCode);
        // Only the move of chain[0] writes that row (the merge touches the wide parent, its children and the
        // survivor): its version is the one it began with, plus one if that move won.
        Assert.Equal(responses[1].IsSuccessStatusCode ? 2L : 1L, await VersionAsync(chain[0]));
    }
}
