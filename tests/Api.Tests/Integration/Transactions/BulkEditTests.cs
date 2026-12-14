using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// FU-027: the five bulk edits (<c>bulk-set-payee</c>, <c>-memo</c>, <c>-date</c>,
/// <c>-tags</c>, <c>-category</c>) write each selected row through the single-row path,
/// all or nothing. An explicit selection that names a row that cannot take the edit is
/// refused whole; a select-all leaves such rows out and counts them by reason.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BulkEditTests : DatabaseTest
{
    public BulkEditTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private sealed record Rig(
        SyntheticLedger Ledger, HttpClient Client, ApiFactory Factory,
        Guid Bank, Guid Savings, Guid Groceries, Guid Dining,
        Guid A, Guid B, Guid Split, Guid Transfer) : IAsyncDisposable
    {
        public string Url(string route) => $"/api/ledgers/{Ledger.LedgerId}/transactions/{route}";

        public object Explicit(params Guid[] headers) =>
            new { kind = "explicit", accountId = Bank, headerIds = headers };

        public object All() =>
            new { kind = "all", accountId = Bank, selectedAt = DateTime.UtcNow.AddMinutes(1) };

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private async Task<Rig> RigAsync(decimal amount = -10m)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var savings = await ledger.AddBankAccountAsync("savings");
        var groceries = await ledger.AddCategoryAsync("groceries");
        var dining = await ledger.AddCategoryAsync("dining");
        var day = new DateTime(2026, 1, 10, 12, 0, 0, DateTimeKind.Utc);
        await ledger.AddTransactionPairAsync(bank.Id, groceries.Id, amount, day, payee: "merchant-a");
        await ledger.AddTransactionPairAsync(bank.Id, groceries.Id, amount, day.AddDays(1), payee: "merchant-b");
        await ledger.AddMultiSplitAsync(
            bank.Id, [(groceries.Id, -5m), (dining.Id, -6m)], day.AddDays(2), payee: "merchant-split");
        await ledger.AddTransactionPairAsync(bank.Id, savings.Id, -20m, day.AddDays(3), payee: "move");

        await using var db = Db.NewDbContext();
        var ids = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == ledger.LedgerId)
            .OrderBy(h => h.PostedAt)
            .Select(h => h.Id)
            .ToListAsync();

        var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return new Rig(ledger, client, factory, bank.Id, savings.Id, groceries.Id, dining.Id,
            ids[0], ids[1], ids[2], ids[3]);
    }

    private async Task<TxnHeaderSnapshot> SnapshotAsync(Guid header)
    {
        await using var db = Db.NewDbContext();
        var h = await db.TxnHeaders.AsNoTracking().SingleAsync(x => x.Id == header);
        var legs = await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == header)
            .OrderBy(l => l.PostingIndex).ThenBy(l => l.AccountId)
            .Select(l => new LegSnapshot(l.AccountId, l.Amount, l.LegMemo))
            .ToListAsync();
        var legIds = await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == header).Select(l => l.Id).ToListAsync();
        var tagIds = await db.TxnHeaderTags.AsNoTracking().Where(t => t.HeaderId == header).Select(t => t.TagId)
            .Concat(db.TxnLegTags.AsNoTracking().Where(t => legIds.Contains(t.LegId)).Select(t => t.TagId))
            .Distinct().ToListAsync();
        var tags = await db.Tags.AsNoTracking().Where(t => tagIds.Contains(t.Id)).Select(t => t.Name).OrderBy(n => n).ToListAsync();
        return new TxnHeaderSnapshot(h.Payee, h.Memo, h.PostedAt, legs, tags);
    }

    private sealed record LegSnapshot(Guid AccountId, decimal Amount, string? LegMemo);

    private sealed record TxnHeaderSnapshot(
        string? Payee, string? Memo, DateTime PostedAt, IReadOnlyList<LegSnapshot> Legs, IReadOnlyList<string> Tags)
    {
        /// <summary>The memo this account's side reads: its own, else the transaction's.</summary>
        public string? MemoOf(Guid account) => Legs.First(l => l.AccountId == account).LegMemo ?? Memo;

        public bool SameAs(TxnHeaderSnapshot o) =>
            Payee == o.Payee && Memo == o.Memo && PostedAt == o.PostedAt
            && Legs.SequenceEqual(o.Legs) && Tags.SequenceEqual(o.Tags);
    }

    private static async Task<string?> CodeOfAsync(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();

    private static async Task<BulkEditResponse> ResultOfAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<BulkEditResponse>())!;
    }

    // ---- Payee ----------------------------------------------------------------------------

    [Fact]
    public async Task A_payee_is_set_on_every_selected_row_and_a_row_already_holding_it_is_counted_apart()
    {
        await using var rig = await RigAsync();
        var untouched = await SnapshotAsync(rig.Transfer);
        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-payee"),
            new { selection = rig.Explicit(rig.A, rig.B), payee = "merchant-b" });

        var result = await ResultOfAsync(response);
        Assert.Equal(1, result.Changed);
        Assert.Equal(1, result.Unchanged);
        Assert.Equal(0, result.Excluded);
        Assert.Equal("merchant-b", (await SnapshotAsync(rig.A)).Payee);
        Assert.True(untouched.SameAs(await SnapshotAsync(rig.Transfer)));
    }

    [Fact]
    public async Task A_body_that_names_no_payee_changes_nothing()
    {
        await using var rig = await RigAsync();
        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-payee"), new { selection = rig.Explicit(rig.A) });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("transaction-patch-empty", await CodeOfAsync(response));
        Assert.Equal("merchant-a", (await SnapshotAsync(rig.A)).Payee);
    }

    // ---- Memo and tags --------------------------------------------------------------------

    [Fact]
    public async Task A_memo_is_set_on_the_register_side_of_each_selected_row_and_a_blank_clears_it()
    {
        await using var rig = await RigAsync();
        var set = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-memo"),
            new { selection = rig.Explicit(rig.A, rig.Split), memo = "bulk memo" });

        Assert.Equal(2, (await ResultOfAsync(set)).Changed);
        foreach (var header in new[] { rig.A, rig.Split })
        {
            Assert.Equal("bulk memo", (await SnapshotAsync(header)).MemoOf(rig.Bank));
        }

        var clear = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-memo"),
            new { selection = rig.Explicit(rig.A), memo = "" });
        Assert.Equal(1, (await ResultOfAsync(clear)).Changed);
        Assert.Null((await SnapshotAsync(rig.A)).MemoOf(rig.Bank));
        Assert.Equal("bulk memo", (await SnapshotAsync(rig.Split)).MemoOf(rig.Bank));
    }

    [Fact]
    public async Task Tags_replace_the_selected_rows_tags_and_an_empty_list_clears_them()
    {
        await using var rig = await RigAsync();
        var set = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-tags"),
            new { selection = rig.Explicit(rig.A, rig.B), tags = new[] { "Tag One", "Tag Two" } });

        Assert.Equal(2, (await ResultOfAsync(set)).Changed);
        Assert.Equal(new[] { "Tag One", "Tag Two" }, (await SnapshotAsync(rig.A)).Tags);
        Assert.Equal(new[] { "Tag One", "Tag Two" }, (await SnapshotAsync(rig.B)).Tags);

        var clear = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-tags"),
            new { selection = rig.Explicit(rig.A), tags = Array.Empty<string>() });
        Assert.Equal(1, (await ResultOfAsync(clear)).Changed);
        Assert.Empty((await SnapshotAsync(rig.A)).Tags);
        Assert.Equal(2, (await SnapshotAsync(rig.B)).Tags.Count);
    }

    // ---- Date -----------------------------------------------------------------------------

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_date_moves_the_selected_rows_and_leaves_every_amount_and_balance_as_it_was(Boundary.Position p)
    {
        await using var rig = await RigAsync(amount: -p.Basis);
        var before = await SnapshotAsync(rig.A);
        decimal BankBalance()
        {
            using var db = Db.NewDbContext();
            return db.TxnLegs.AsNoTracking().Where(l => l.AccountId == rig.Bank).Sum(l => l.Amount);
        }
        var total = BankBalance();

        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-date"),
            new { selection = rig.Explicit(rig.A, rig.B), date = "2026-02-15" });

        Assert.Equal(2, (await ResultOfAsync(response)).Changed);
        var after = await SnapshotAsync(rig.A);
        Assert.Equal(new DateOnly(2026, 2, 15), DateOnly.FromDateTime(after.PostedAt));
        Assert.Equal(before.Legs, after.Legs.Select(l => l with { }).ToList());
        Assert.Equal(-p.Basis, after.Legs.First(l => l.AccountId == rig.Bank).Amount);
        Assert.Equal(total, BankBalance());
        await using var db = Db.NewDbContext();
        var balances = await db.TxnHeaderAccountBalances.AsNoTracking()
            .Where(b => b.AccountId == rig.Bank)
            .ToListAsync();
        Assert.Equal(total, balances.Sum(b => b.NetAmount));
        // The two moved rows now come last, so the register's closing balance is the full sum.
        Assert.Contains(balances, b => b.BalanceAfter == total);
    }

    [Fact]
    public async Task An_explicit_null_date_is_refused()
    {
        await using var rig = await RigAsync();
        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-date"),
            new { selection = rig.Explicit(rig.A), date = (string?)null });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("transaction-date-null", await CodeOfAsync(response));
    }

    // ---- Category -------------------------------------------------------------------------

    [Fact]
    public async Task A_category_is_set_on_every_selected_bank_row()
    {
        await using var rig = await RigAsync();
        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-category"),
            new { selection = rig.Explicit(rig.A, rig.B), categoryId = rig.Dining });

        Assert.Equal(2, (await ResultOfAsync(response)).Changed);
        foreach (var header in new[] { rig.A, rig.B })
        {
            var legs = (await SnapshotAsync(header)).Legs;
            Assert.Contains(legs, l => l.AccountId == rig.Dining);
            Assert.DoesNotContain(legs, l => l.AccountId == rig.Groceries);
        }
    }

    [Fact]
    public async Task A_category_target_that_is_not_in_the_ledger_is_refused_and_nothing_changes()
    {
        await using var rig = await RigAsync();
        var before = await SnapshotAsync(rig.A);
        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-category"),
            new { selection = rig.Explicit(rig.A), categoryId = Guid.NewGuid() });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("account-not-in-ledger", await CodeOfAsync(response));
        Assert.True(before.SameAs(await SnapshotAsync(rig.A)));
    }

    // ---- Refusal ---------------------------------------------------------------------------

    [Fact]
    public async Task An_explicit_category_selection_naming_a_split_or_a_transfer_is_refused_whole_and_writes_nothing()
    {
        await using var rig = await RigAsync();
        var a = await SnapshotAsync(rig.A);
        var split = await SnapshotAsync(rig.Split);
        var transfer = await SnapshotAsync(rig.Transfer);

        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-category"),
            new { selection = rig.Explicit(rig.A, rig.Split, rig.Transfer), categoryId = rig.Dining });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("bulk-edit-refused", body.GetProperty("code").GetString());
        var rows = body.GetProperty("rows").EnumerateArray()
            .ToDictionary(r => r.GetProperty("headerId").GetGuid(), r => r.GetProperty("reason").GetString());
        Assert.Equal(2, rows.Count);
        Assert.Equal("split", rows[rig.Split]);
        Assert.Equal("transfer", rows[rig.Transfer]);
        Assert.Contains("merchant-split", body.GetProperty("detail").GetString());
        Assert.True(a.SameAs(await SnapshotAsync(rig.A)));
        Assert.True(split.SameAs(await SnapshotAsync(rig.Split)));
        Assert.True(transfer.SameAs(await SnapshotAsync(rig.Transfer)));
    }

    [Fact]
    public async Task A_select_all_category_edit_leaves_out_splits_and_transfers_and_counts_them_by_reason()
    {
        await using var rig = await RigAsync();
        var split = await SnapshotAsync(rig.Split);
        var transfer = await SnapshotAsync(rig.Transfer);

        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-category"),
            new { selection = rig.All(), categoryId = rig.Dining });

        var result = await ResultOfAsync(response);
        Assert.Equal(2, result.Changed);
        Assert.Equal(2, result.Excluded);
        Assert.Equal(
            new[] { ("split", 1), ("transfer", 1) },
            result.ExcludedBy.Select(e => (e.Reason, e.Count)).OrderBy(e => e.Reason).ToArray());
        Assert.True(split.SameAs(await SnapshotAsync(rig.Split)));
        Assert.True(transfer.SameAs(await SnapshotAsync(rig.Transfer)));
        Assert.Contains((await SnapshotAsync(rig.A)).Legs, l => l.AccountId == rig.Dining);
    }

    [Fact]
    public async Task A_selection_that_names_no_row_of_the_account_changes_nothing()
    {
        await using var rig = await RigAsync();
        var before = await SnapshotAsync(rig.A);
        var response = await rig.Client.PostAsJsonAsync(rig.Url("bulk-set-memo"),
            new { selection = rig.Explicit(Guid.NewGuid()), memo = "x" });

        Assert.False(response.IsSuccessStatusCode && (await ResultOfAsync(response)).Changed > 0);
        Assert.True(before.SameAs(await SnapshotAsync(rig.A)));
    }

    // ---- Equivalence with one edit at a time ------------------------------------------------

    private const int EquivalenceRows = 300;
    private const int TwinTransfers = 30;

    private sealed record Twin(SyntheticLedger Ledger, Guid Bank, Guid Target, string Cookie);

    /// <summary>A ledger of bank rows on distinct days across three categories, the same shape
    /// on every call. The amounts are equal so the running balances do not depend on how rows
    /// that share an instant are ordered.</summary>
    private async Task<Twin> TwinAsync(decimal amount)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("twin-checking");
        var categories = new[]
        {
            await ledger.AddCategoryAsync("twin-cat-1"),
            await ledger.AddCategoryAsync("twin-cat-2"),
            await ledger.AddCategoryAsync("twin-cat-3"),
        };
        var target = await ledger.AddCategoryAsync("twin-cat-target");
        var first = new DateTime(2020, 1, 1, 12, 0, 0, DateTimeKind.Utc);
        for (var i = 0; i < EquivalenceRows; i++)
            await ledger.AddTransactionPairAsync(
                bank.Id, categories[i % categories.Length].Id, amount, first.AddDays(i), payee: $"twin-payee-{i}");
        // A second account, so a date edit that leaves its stored balances stale shows: it holds
        // rows of its own and the transfers from the first, which a select-all moves.
        var savings = await ledger.AddBankAccountAsync("twin-savings");
        for (var i = 0; i < TwinTransfers; i++)
        {
            await ledger.AddTransactionPairAsync(
                bank.Id, savings.Id, amount, first.AddDays(i * 10).AddHours(1), payee: $"twin-move-{i}");
            await ledger.AddTransactionPairAsync(
                savings.Id, categories[0].Id, -3m, first.AddDays(i * 10 + 5), payee: $"twin-own-{i}");
        }
        await ledger.RecomputeAllNotesAsync();
        return new Twin(ledger, bank.Id, target.Id, await ledger.IssueSessionCookieAsync());
    }

    /// <summary>Everything a bulk edit leaves derived, by account name and in register order:
    /// each stored running balance, and each leg's account and amount.</summary>
    private async Task<(List<string> Balances, List<string> Legs)> DerivedStateAsync(Twin twin)
    {
        await using var db = Db.NewDbContext();
        var balances = await (
                from b in db.TxnHeaderAccountBalances.AsNoTracking()
                join h in db.TxnHeaders.AsNoTracking() on b.HeaderId equals h.Id
                join a in db.Accounts.AsNoTracking() on b.AccountId equals a.Id
                where b.LedgerId == twin.Ledger.LedgerId
                select new { a.Name, h.PostedAt, b.BalanceAfter, b.NetAmount })
            .ToListAsync();
        var legs = await (
                from l in db.TxnLegs.AsNoTracking()
                join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                join a in db.Accounts.AsNoTracking() on l.AccountId equals a.Id
                where l.LedgerId == twin.Ledger.LedgerId
                select new { a.Name, h.Payee, h.PostedAt, l.Amount })
            .ToListAsync();
        return (
            [.. balances.OrderBy(b => b.Name, StringComparer.Ordinal).ThenBy(b => b.PostedAt).ThenBy(b => b.BalanceAfter)
                .Select(b => $"{b.Name}|{b.PostedAt:O}|{b.BalanceAfter}|{b.NetAmount}")],
            [.. legs.OrderBy(l => l.Payee, StringComparer.Ordinal).ThenBy(l => l.Name, StringComparer.Ordinal)
                .Select(l => $"{l.Payee}|{l.Name}|{l.PostedAt:O}|{l.Amount}")]);
    }

    /// <summary>The headers the select-all of the bank register takes: its categorised rows and,
    /// when <paramref name="withTransfers"/>, its transfers to the second account.</summary>
    private async Task<List<Guid>> HeadersOfAsync(Twin twin, bool withTransfers)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == twin.Ledger.LedgerId
                && (h.Payee!.StartsWith("twin-payee-") || (withTransfers && h.Payee!.StartsWith("twin-move-"))))
            .OrderBy(h => h.PostedAt).Select(h => h.Id).ToListAsync();
    }

    private static object AllOf(Twin twin) =>
        new { kind = "all", accountId = twin.Bank, selectedAt = DateTime.UtcNow.AddMinutes(1) };

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_select_all_date_edit_leaves_what_the_same_edits_one_row_at_a_time_leave(Boundary.Position p)
    {
        var bulk = await TwinAsync(-p.Basis);
        var single = await TwinAsync(-p.Basis);

        using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        // Past the seeded rows, so every row moves; the day is also not one a row is on.
        var day = new DateTime(2026, 6, 15, 0, 0, 0, DateTimeKind.Utc);

        client.DefaultRequestHeaders.Remove("Cookie");
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={bulk.Cookie}");
        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{bulk.Ledger.LedgerId}/transactions/bulk-set-date",
            new { selection = AllOf(bulk), date = "2026-06-15" });
        Assert.Equal(EquivalenceRows + TwinTransfers, (await ResultOfAsync(response)).Changed);

        client.DefaultRequestHeaders.Remove("Cookie");
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={single.Cookie}");
        foreach (var header in await HeadersOfAsync(single, withTransfers: true))
        {
            var one = await client.PatchAsJsonAsync(
                $"/api/ledgers/{single.Ledger.LedgerId}/transactions/{header}",
                new PatchTransactionRequest { PostedAt = day });
            Assert.True(one.IsSuccessStatusCode, $"{(int)one.StatusCode}");
        }

        var expected = await DerivedStateAsync(single);
        var actual = await DerivedStateAsync(bulk);
        Assert.Equal((EquivalenceRows + TwinTransfers * 2) * 2, actual.Balances.Count);
        Assert.Equal(expected.Balances, actual.Balances);
        Assert.Equal(expected.Legs, actual.Legs);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_select_all_category_edit_leaves_what_the_same_edits_one_row_at_a_time_leave(Boundary.Position p)
    {
        var bulk = await TwinAsync(-p.Basis);
        var single = await TwinAsync(-p.Basis);

        using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={bulk.Cookie}");
        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{bulk.Ledger.LedgerId}/transactions/bulk-set-category",
            new { selection = AllOf(bulk), categoryId = bulk.Target });
        Assert.Equal(EquivalenceRows, (await ResultOfAsync(response)).Changed);

        // The category's name is the same in both ledgers, so the target of the single edits is
        // the single ledger's own category of that name.
        foreach (var header in await HeadersOfAsync(single, withTransfers: false))
        {
            await using var db = Db.NewServiceFactory().Create();
            var outcome = await new Coffer.Api.Db.Repositories.TransactionsRepository(db, TimeProvider.System)
                .RecategorizeAsync(single.Ledger.LedgerId, header, single.Target, dryRun: false);
            Assert.Equal(Coffer.Api.Db.Repositories.TransactionsRepository.RecategorizeResult.Ok, outcome.Result);
        }

        var expected = await DerivedStateAsync(single);
        var actual = await DerivedStateAsync(bulk);
        Assert.Equal((EquivalenceRows + TwinTransfers * 2) * 2, actual.Balances.Count);
        Assert.Equal(expected.Balances, actual.Balances);
        Assert.Equal(expected.Legs, actual.Legs);
    }
}
