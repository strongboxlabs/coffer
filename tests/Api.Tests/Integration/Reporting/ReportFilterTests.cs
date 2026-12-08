using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The summary's filters (ADR-0117 D4): accounts, categories with their subtrees, payees
/// and no payee, tags and untagged, amount, text and cleared status. Within one filter the
/// values match any of them; across filters all must hold. With none set, every posting
/// counts as before, which budget progress and the home Cash flow rely on.
/// </summary>
/// <remarks>
/// One month of spending whose amounts are powers of two times ten, so every subset sums
/// to a figure no other subset reaches: a total names exactly the postings a filter kept.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class ReportFilterTests : DatabaseTest
{
    public ReportFilterTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime From = new(2026, 3, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime To = new(2026, 4, 1, 0, 0, 0, DateTimeKind.Utc);
    private static DateTime On(int day) => new(2026, 3, day, 12, 0, 0, DateTimeKind.Utc);

    /// <summary>The month's postings, smallest first, each twice the one before:
    /// <list type="number">
    ///   <item>Category A, from Account A, Payee A, Tag A, cleared, a memo of digits and a word;</item>
    ///   <item>Category A1 (under A), from Account A, Payee B, Tag B, reconciling;</item>
    ///   <item>Category B, from Account B, no payee, untagged, cleared but pending, a memo with a
    ///   percent sign after the same leading digits;</item>
    ///   <item>Category B, from Account A, the payee "(no payee)" typed as a name, untagged, uncleared;</item>
    ///   <item>Category B, from Account C (closed), Payee A, untagged, cleared, a check number;</item>
    ///   <item>Category B, paired with Income A (a posting between two categories), Payee C, untagged.</item>
    /// </list>
    /// Plus a hidden posting and an income posting, neither of which a spending report counts.</summary>
    private sealed record World(
        SyntheticLedger Ledger, AccountRow AccountA, AccountRow AccountB, AccountRow AccountC,
        AccountRow CategoryA, AccountRow CategoryA1, AccountRow CategoryB, AccountRow IncomeA, Guid TagA, Guid TagB);

    private async Task<World> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var accountA = await ledger.AddBankAccountAsync("Account A");
        var accountB = await ledger.AddBankAccountAsync("Account B");
        var accountC = await ledger.AddBankAccountAsync("Account C");
        var categoryA = await ledger.AddCategoryAsync("Category A");
        var categoryA1 = await ledger.AddCategoryAsync("Category A1", parentId: categoryA.Id);
        var categoryB = await ledger.AddCategoryAsync("Category B");
        var incomeA = await ledger.AddCategoryAsync("Income A", "income");

        var p10 = await ledger.AddTransactionPairAsync(categoryA.Id, accountA.Id, 10m, On(2), payee: "Payee A");
        var p20 = await ledger.AddTransactionPairAsync(categoryA1.Id, accountA.Id, 20m, On(3), payee: "Payee B");
        var p40 = await ledger.AddTransactionPairAsync(categoryB.Id, accountB.Id, 40m, On(4), payee: null!);
        await ledger.AddTransactionPairAsync(categoryB.Id, accountA.Id, 80m, On(5), payee: "(no payee)");
        var p160 = await ledger.AddTransactionPairAsync(categoryB.Id, accountC.Id, 160m, On(6), payee: "Payee A");
        await ledger.AddTransactionPairAsync(categoryB.Id, incomeA.Id, 320m, On(7), payee: "Payee C");
        var hidden = await ledger.AddTransactionPairAsync(categoryB.Id, accountA.Id, 640m, On(8), payee: "Payee A");
        await ledger.HideTransactionAsync(hidden.ToTxnId);
        await ledger.AddTransactionPairAsync(accountA.Id, incomeA.Id, 1_280m, On(9), payee: "Payee D");

        var tagA = await ledger.AddLegTagAsync(p10.ToTxnId, "Tag A");
        var tagB = await ledger.AddLegTagAsync(p20.ToTxnId, "Tag B");
        await ledger.SetSideMemoAsync(p10.ToTxnId, accountA.Id, "500 units", originatingAccountId: accountA.Id);
        await ledger.SetSideMemoAsync(p40.ToTxnId, accountB.Id, "Corner 50% off", originatingAccountId: accountB.Id);
        await ledger.SetCheckNumberAsync(p160.ToTxnId, "1001");
        await ledger.SetIsActiveAsync(accountC.Id, false);

        // Reconciliation is per leg, on the real account's side (ADR-0082).
        await using (var db = Db.NewDbContext())
        {
            db.TxnLegRecon.AddRange(
                Recon(ledger, p10.ToTxnId, "cleared"),
                Recon(ledger, p20.ToTxnId, "reconciling"),
                Recon(ledger, p40.ToTxnId, "cleared"),
                Recon(ledger, p160.ToTxnId, "cleared"));
            await db.SaveChangesAsync();
            // A feed row the bank has not settled yet: pending whatever its status.
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE txn_headers SET is_pending = TRUE WHERE id = (SELECT header_id FROM txn_legs WHERE id = {p40.ToTxnId});");
        }

        return new World(ledger, accountA, accountB, accountC, categoryA, categoryA1, categoryB, incomeA, tagA, tagB);
    }

    private static TxnLegReconRow Recon(SyntheticLedger ledger, Guid legId, string status) => new()
    {
        LegId = legId,
        LedgerId = ledger.LedgerId,
        Status = status,
        ClearedAt = status == "cleared" ? From : null,
    };

    private ReportingRepository Repo() => new(Db.NewDbContext(), TimeProvider.System);

    /// <summary>The month's spending total with <paramref name="filtered"/>'s filters.</summary>
    private async Task<decimal?> TotalAsync(World w, Func<ReportSpec, ReportSpec> filtered)
    {
        var spec = filtered(new ReportSpec
        {
            LedgerId = w.Ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            GroupBy = ReportGroupBy.Category,
            FromUtc = From,
            ToUtc = To,
        });
        return (await Repo().SummarizeAsync(spec)).Total;
    }

    /// <summary>A spec with the same question and the given filters.</summary>
    private static ReportSpec With(
        ReportSpec spec,
        IReadOnlyList<Guid>? accountIds = null, IReadOnlyList<Guid>? categoryIds = null,
        IReadOnlyList<string>? payees = null, bool noPayee = false, IReadOnlyList<Guid>? tagIds = null,
        bool untagged = false, decimal? minAmount = null, decimal? maxAmount = null, string? text = null,
        ReportCleared? cleared = null) => new()
    {
        LedgerId = spec.LedgerId,
        Measure = spec.Measure,
        GroupBy = spec.GroupBy,
        TimeBucket = spec.TimeBucket,
        FromUtc = spec.FromUtc,
        ToUtc = spec.ToUtc,
        AccountIds = accountIds,
        CategoryIds = categoryIds,
        Payees = payees,
        NoPayee = noPayee,
        TagIds = tagIds,
        Untagged = untagged,
        MinAmount = minAmount,
        MaxAmount = maxAmount,
        Text = text,
        Cleared = cleared,
    };

    [Fact]
    public async Task With_no_filter_every_counted_posting_is_in_the_total()
    {
        var w = await SeedAsync();

        // The hidden posting and the income are not spending; everything else is.
        Assert.Equal(630m, await TotalAsync(w, s => s));
    }

    [Fact]
    public async Task Accounts_match_the_account_that_paid_any_of_them_closed_ones_included()
    {
        var w = await SeedAsync();

        Assert.Equal(110m, await TotalAsync(w, s => With(s, accountIds: [w.AccountA.Id])));
        Assert.Equal(150m, await TotalAsync(w, s => With(s, accountIds: [w.AccountA.Id, w.AccountB.Id])));
        // Closed: an aggregate never asks whether an account is active (ADR-0085).
        Assert.Equal(160m, await TotalAsync(w, s => With(s, accountIds: [w.AccountC.Id])));
    }

    [Fact]
    public async Task Categories_match_their_subtrees_any_of_them()
    {
        var w = await SeedAsync();

        Assert.Equal(30m, await TotalAsync(w, s => With(s, categoryIds: [w.CategoryA.Id])));
        Assert.Equal(20m, await TotalAsync(w, s => With(s, categoryIds: [w.CategoryA1.Id])));
        Assert.Equal(620m, await TotalAsync(w, s => With(s, categoryIds: [w.CategoryA1.Id, w.CategoryB.Id])));
    }

    [Fact]
    public async Task Payees_match_exactly_and_no_payee_is_not_the_name_no_payee()
    {
        var w = await SeedAsync();

        Assert.Equal(170m, await TotalAsync(w, s => With(s, payees: ["Payee A"])));
        // Exact and case-sensitive, as a report by payee keys its rows.
        Assert.Equal(0m, await TotalAsync(w, s => With(s, payees: ["payee a"])));
        Assert.Equal(40m, await TotalAsync(w, s => With(s, noPayee: true)));
        Assert.Equal(80m, await TotalAsync(w, s => With(s, payees: ["(no payee)"])));
        Assert.Equal(210m, await TotalAsync(w, s => With(s, payees: ["Payee A"], noPayee: true)));
        Assert.Equal(190m, await TotalAsync(w, s => With(s, payees: ["Payee A", "Payee B"])));
    }

    [Fact]
    public async Task Tags_match_any_of_them_and_untagged_matches_postings_with_none()
    {
        var w = await SeedAsync();

        Assert.Equal(10m, await TotalAsync(w, s => With(s, tagIds: [w.TagA])));
        Assert.Equal(30m, await TotalAsync(w, s => With(s, tagIds: [w.TagA, w.TagB])));
        Assert.Equal(600m, await TotalAsync(w, s => With(s, untagged: true)));
        Assert.Equal(610m, await TotalAsync(w, s => With(s, tagIds: [w.TagA], untagged: true)));
    }

    [Fact]
    public async Task Amount_bounds_the_size_of_the_counted_amount_inclusively()
    {
        var w = await SeedAsync();

        Assert.Equal(600m, await TotalAsync(w, s => With(s, minAmount: 40m)));
        Assert.Equal(70m, await TotalAsync(w, s => With(s, maxAmount: 40m)));
        Assert.Equal(140m, await TotalAsync(w, s => With(s, minAmount: 20m, maxAmount: 80m)));
        // One minor unit past a bound leaves the posting on it out: the one on Category A1 goes.
        Assert.Equal(120m, await TotalAsync(w, s => With(s, minAmount: 20.01m, maxAmount: 80m)));
        Assert.Equal(60m, await TotalAsync(w, s => With(s, minAmount: 20m, maxAmount: 79.99m)));
    }

    [Fact]
    public async Task Amount_compares_a_refund_by_its_size()
    {
        // A refund posts to the expense category with the opposite sign, and spending
        // counts it as a negative. Its size is what the filter compares.
        var w = await SeedAsync();
        await w.Ledger.AddTransactionPairAsync(w.AccountA.Id, w.CategoryA.Id, 25m, On(10), payee: "Payee A");

        Assert.Equal(-25m + 40m + 80m, await TotalAsync(w, s => With(s, minAmount: 25m, maxAmount: 80m)));
    }

    [Fact]
    public async Task Text_matches_payee_memo_check_number_category_and_tag_names_case_insensitively()
    {
        var w = await SeedAsync();

        Assert.Equal(20m, await TotalAsync(w, s => With(s, text: "payee b")));
        // A % in the text is a percent sign, not a wildcard: the memo that only starts with
        // the same digits does not match.
        Assert.Equal(40m, await TotalAsync(w, s => With(s, text: "50%")));
        Assert.Equal(160m, await TotalAsync(w, s => With(s, text: "1001")));
        Assert.Equal(20m, await TotalAsync(w, s => With(s, text: "a1")));
        Assert.Equal(10m, await TotalAsync(w, s => With(s, text: "TAG A")));
        Assert.Equal(10m, await TotalAsync(w, s => With(s, text: "500 units")));
        // The name typed as "(no payee)" contains "payee" too.
        Assert.Equal(20m + 10m + 80m + 160m + 320m, await TotalAsync(w, s => With(s, text: "payee")));
        Assert.Equal(0m, await TotalAsync(w, s => With(s, text: "nowhere")));
    }

    [Fact]
    public async Task Cleared_reads_the_paying_accounts_status_and_pending_is_not_cleared()
    {
        var w = await SeedAsync();

        var cleared = await TotalAsync(w, s => With(s, cleared: ReportCleared.Cleared));
        var notCleared = await TotalAsync(w, s => With(s, cleared: ReportCleared.NotCleared));

        // The posting on Category A and Account C's are cleared; Account B's is cleared but
        // pending.
        Assert.Equal(170m, cleared);
        // The reconciling, the pending and the uncleared postings.
        Assert.Equal(140m, notCleared);
        // The posting between two categories has no account that paid: it is in
        // neither, so the two come to the whole less it.
        Assert.Equal(await TotalAsync(w, s => s) - 320m, cleared + notCleared);
    }

    [Fact]
    public async Task Filters_must_all_hold()
    {
        var w = await SeedAsync();

        Assert.Equal(80m, await TotalAsync(w, s => With(s, accountIds: [w.AccountA.Id], untagged: true)));
        Assert.Equal(80m, await TotalAsync(w, s => With(s, accountIds: [w.AccountA.Id], categoryIds: [w.CategoryB.Id])));
        Assert.Equal(480m, await TotalAsync(w, s => With(s, text: "payee", minAmount: 100m)));
        Assert.Equal(160m, await TotalAsync(w, s => With(s, payees: ["Payee A"], cleared: ReportCleared.Cleared, minAmount: 100m)));
    }

    [Fact]
    public async Task Filters_shape_every_grouping_not_just_the_total()
    {
        // A filter narrows the postings before they are grouped, so each row is the
        // filtered one: by account, Account A's row under a Category B filter is its one
        // untagged posting there.
        var w = await SeedAsync();

        var result = await Repo().SummarizeAsync(new ReportSpec
        {
            LedgerId = w.Ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            GroupBy = ReportGroupBy.Account,
            FromUtc = From,
            ToUtc = To,
            CategoryIds = [w.CategoryB.Id],
            Untagged = true,
        });

        var rows = result.Rows.ToDictionary(r => r.GroupId!.Value, r => r.Amount);
        Assert.Equal(
            new Dictionary<Guid, decimal?>
            {
                [w.AccountA.Id] = 80m, [w.AccountB.Id] = 40m, [w.AccountC.Id] = 160m, [w.IncomeA.Id] = 320m,
            },
            rows);
    }

    [Fact]
    public async Task The_endpoint_reads_repeated_keys_as_lists()
    {
        var w = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        var cookie = await w.Ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        var body = await client.GetFromJsonAsync<JsonElement>(
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/summary?measure=Spending&groupBy=Category&bucket=None"
            + "&dateMode=Static&from=2026-03-01T00:00:00Z&to=2026-04-01T00:00:00Z"
            + $"&accountIds={w.AccountA.Id}&accountIds={w.AccountB.Id}"
            + $"&tagIds={w.TagA}&untagged=true&payees={Uri.EscapeDataString("Payee A")}&noPayee=true");

        // Accounts A or B, tagged A or untagged, Payee A or no payee: the posting on
        // Category A and Account B's.
        Assert.Equal(50m, body.GetProperty("total").GetDecimal());
    }

    [Fact]
    public async Task Budget_progress_and_cash_flow_set_no_filter_and_count_every_posting()
    {
        // Every new spec field defaults to no filter. Budget progress builds its specs
        // directly and the home Cash flow sends none of the new keys, so both count the
        // postings each filter would drop: no payee, pending, untagged, a closed account,
        // a posting between two categories.
        var w = await SeedAsync();

        var budget = await new BudgetProgressRepository(Repo(), Db.NewDbContext(), TimeProvider.System)
            .GetAsync(w.Ledger.LedgerId, From, windowMonths: 1, today: new DateOnly(2026, 3, 31));
        var actual = budget.Rows.ToDictionary(r => r.CategoryId, r => r.Actual);
        Assert.Equal(30m, actual[w.CategoryA.Id]);
        Assert.Equal(20m, actual[w.CategoryA1.Id]);
        Assert.Equal(600m, actual[w.CategoryB.Id]);

        await using var factory = new ApiFactory(Db);
        var cookie = await w.Ledger.IssueSessionCookieAsync();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        var cashFlow = await client.GetFromJsonAsync<ReportSummaryDto>(
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/summary?measure=Net&groupBy=CategoryKind&bucket=Month"
            + "&dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true&today=2026-03-31");
        var march = cashFlow!.Rows.Where(r => r.Period == "2026-03").ToDictionary(r => r.GroupName, r => r.Amount);
        // Income: what was received plus what the between-categories posting took from
        // Income A; spending, as a cost: all of it.
        Assert.Equal(new Dictionary<string, decimal?> { ["income"] = 1_600m, ["expense"] = -630m }, march);
    }
}
