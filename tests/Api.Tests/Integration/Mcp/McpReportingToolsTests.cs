using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Integration.Reporting;
using Coffer.Api.Tests.Support;

namespace Coffer.Api.Tests.Integration.Mcp;

/// <summary>
/// <c>transaction_summary</c> and <c>list_transactions</c> take the app's report settings:
/// sliding and complete ranges, the tax-date basis, a comparison and every filter, each
/// reaching the answer.
/// </summary>
/// <remarks>
/// <para>Over <see cref="ReportLinesWorld"/>. March and April's spending
/// (<c>MarchAndApril</c>) is the spend on Category A, the split's two lines on A1 and B, the
/// posting between Category B and Income A, the refund on C (less), the spend in EUR on B,
/// converted, and the later spend on A1. Its real accounts' lines in those months are ten:
/// the two category lines of the split, both sides of the transfer, and one line each for
/// the others.</para>
/// <para>The tools run as the ledger's owner under RLS, the posture a bearer runs under.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class McpReportingToolsTests : DatabaseTest
{
    public McpReportingToolsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const decimal MarchAndApril = 184.84m;

    private ReportingRepository Repo(ReportLinesWorld w, TimeProvider? clock = null) =>
        new(Db.NewAppDbContextAsUser(w.Ledger.UserId), clock ?? TimeProvider.System);

    /// <summary>The summary's total over March and April with the given settings.</summary>
    private async Task<decimal?> SpendingAsync(
        ReportLinesWorld w,
        Guid[]? accountIds = null, Guid[]? categoryIds = null, string[]? payees = null, bool noPayee = false,
        Guid[]? tagIds = null, Guid? tagId = null, bool untagged = false, decimal? minAmount = null,
        string? text = null, string? cleared = null, string dateBasis = "posted") =>
        (await ReportingTools.TransactionSummary(
            Repo(w), w.Ledger.LedgerId, timeBucket: "none",
            fromUtc: ReportLinesWorld.From, toUtc: ReportLinesWorld.To,
            accountIds: accountIds, categoryIds: categoryIds, payees: payees, noPayee: noPayee,
            tagIds: tagIds, tagId: tagId, untagged: untagged, minAmount: minAmount, text: text,
            cleared: cleared, dateBasis: dateBasis)).Total;

    // ---- transaction_summary ----

    [Fact]
    public async Task A_sliding_window_ends_where_the_registers_scheduled_begins_on_the_servers_utc_date()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        // Mid-morning on 22 April: the spend on A1 posted at noon that day is later than the
        // clock and still counted, as the register counts a row dated today.
        var clock = new TestClock(new DateTimeOffset(2026, 4, 22, 9, 0, 0, TimeSpan.Zero));

        var result = await ReportingTools.TransactionSummary(
            Repo(w, clock), w.Ledger.LedgerId, timeBucket: "none", dateMode: "sliding", windowCount: 3);

        Assert.Equal(new DateTime(2026, 2, 1, 0, 0, 0, DateTimeKind.Utc), result.FromUtc);
        Assert.Equal(new DateTime(2026, 4, 23, 0, 0, 0, DateTimeKind.Utc), result.ToUtc);
        // February's spend on C and its spend in EUR, converted, with March and April.
        Assert.Equal(MarchAndApril + 13.00m, result.Total);
    }

    [Fact]
    public async Task A_complete_period_ends_where_the_current_one_starts()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var clock = new TestClock(new DateTimeOffset(2026, 4, 22, 9, 0, 0, TimeSpan.Zero));

        var lastMonth = await ReportingTools.TransactionSummary(
            Repo(w, clock), w.Ledger.LedgerId, timeBucket: "none",
            dateMode: "sliding", windowCount: 1, windowUnit: "month", windowComplete: true);

        Assert.Equal(
            (new DateTime(2026, 3, 1, 0, 0, 0, DateTimeKind.Utc), new DateTime(2026, 4, 1, 0, 0, 0, DateTimeKind.Utc)),
            (lastMonth.FromUtc!.Value, lastMonth.ToUtc!.Value));
        Assert.Equal(150.00m, lastMonth.Total);

        // A rolling window, to the day: 22 March to the end of 22 April.
        var rolling = await ReportingTools.TransactionSummary(
            Repo(w, clock), w.Ledger.LedgerId, timeBucket: "none",
            dateMode: "sliding", windowCount: 1, windowAlign: false);
        Assert.Equal(new DateTime(2026, 3, 23, 0, 0, 0, DateTimeKind.Utc), rolling.FromUtc);
        Assert.Equal(-15.00m + 37.50m + 12.34m, rolling.Total);
    }

    [Fact]
    public async Task Every_filter_reaches_the_summary_as_the_app_reads_it()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        Assert.Equal(MarchAndApril, await SpendingAsync(w));
        // Paid from Account B: the split and the April posting.
        Assert.Equal(72.34m, await SpendingAsync(w, accountIds: [w.AccountB.Id]));
        // Category A with its subcategories (A2, an income category, is no spending).
        Assert.Equal(42.34m, await SpendingAsync(w, categoryIds: [w.CategoryA.Id]));
        Assert.Equal(72.34m, await SpendingAsync(w, payees: ["Payee B"]));
        Assert.Equal(-15.00m, await SpendingAsync(w, noPayee: true));
        Assert.Equal(72.34m - 15.00m, await SpendingAsync(w, payees: ["Payee B"], noPayee: true));
        Assert.Equal(22.34m, await SpendingAsync(w, tagIds: [w.TagA]));
        // The legacy single tag is the same filter, and joins a list rather than replacing it.
        Assert.Equal(22.34m, await SpendingAsync(w, tagId: w.TagA));
        Assert.Equal(42.34m, await SpendingAsync(w, tagIds: [w.TagB], tagId: w.TagA));
        Assert.Equal(MarchAndApril - 42.34m, await SpendingAsync(w, untagged: true));
        Assert.Equal(10.00m, await SpendingAsync(w, text: "memo ONE"));
        // At least the bound in the posting's own currency: the split's line on B, the
        // posting between two categories, and the spend in EUR, counted converted.
        Assert.Equal(157.50m, await SpendingAsync(w, minAmount: 30m));
        // Nothing is reconciled, and the posting between two categories has no status.
        Assert.Equal(MarchAndApril - 80.00m, await SpendingAsync(w, cleared: "notCleared"));
        Assert.Equal(0m, await SpendingAsync(w, cleared: "cleared"));
    }

    [Fact]
    public async Task The_tax_date_basis_dates_each_posting_on_its_tax_date()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var posting = await PostingBetweenCategoriesAsync(w);
        await w.Ledger.EditHeaderAsync(posting, transactedAt: new DateTime(2026, 2, 27, 0, 0, 0, DateTimeKind.Utc));

        Assert.Equal(MarchAndApril, await SpendingAsync(w));
        Assert.Equal(MarchAndApril - 80.00m, await SpendingAsync(w, dateBasis: "tax"));
    }

    [Fact]
    public async Task A_comparison_carries_the_previous_window_and_each_groups_change()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        var result = await ReportingTools.TransactionSummary(
            Repo(w), w.Ledger.LedgerId, timeBucket: "none",
            fromUtc: ReportLinesWorld.From, toUtc: ReportLinesWorld.To, compare: "previousPeriod");

        // March and April against January and February's three spends.
        var previous = Assert.IsType<ReportPrevious>(result.Previous);
        Assert.Equal(new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), previous.FromUtc);
        Assert.Equal(20.00m, previous.Total);
        Assert.Equal(MarchAndApril - 20.00m, previous.Change);
        var categoryA = Assert.Single(result.GroupTotals, g => g.GroupId == w.CategoryA.Id);
        Assert.Equal((10.00m, 7.00m, 3.00m), (categoryA.Amount!.Value, categoryA.Previous!.Value, categoryA.Change!.Value));

        // A range with no start has nothing to compare with.
        var allTime = await Assert.ThrowsAsync<ReportRequestException>(() => ReportingTools.TransactionSummary(
            Repo(w), w.Ledger.LedgerId, compare: "previousYear"));
        Assert.Equal("Compare needs a range with a start.", allTime.Message);
    }

    [Fact]
    public async Task A_day_is_a_period_for_every_grouping_and_every_grouping_is_answered()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        var byTag = await ReportingTools.TransactionSummary(
            Repo(w), w.Ledger.LedgerId, timeBucket: "day", groupBy: "tag",
            fromUtc: ReportLinesWorld.From, toUtc: ReportLinesWorld.To);
        Assert.Contains(byTag.Rows, r => r.GroupId == w.TagA && r.Period == "2026-03-02" && r.Amount == 10.00m);
        Assert.Contains(byTag.Rows, r => r.GroupId is null && r.GroupName == "(untagged)");

        var byKind = await ReportingTools.TransactionSummary(
            Repo(w), w.Ledger.LedgerId, measure: "net", timeBucket: "none", groupBy: "categoryKind",
            fromUtc: ReportLinesWorld.From, toUtc: ReportLinesWorld.To);
        Assert.Equal(["Expense", "Income"], byKind.GroupTotals.Select(g => g.Kind ?? "").Order());
    }

    [Fact]
    public async Task A_setting_the_range_does_not_use_is_refused_rather_than_ignored()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var ledger = w.Ledger.LedgerId;

        await Assert.ThrowsAsync<McpRefusalException>(
            () => ReportingTools.TransactionSummary(Repo(w), ledger, windowCount: 3));
        await Assert.ThrowsAsync<McpRefusalException>(
            () => ReportingTools.TransactionSummary(Repo(w), ledger, windowAlign: false));
        await Assert.ThrowsAsync<McpRefusalException>(
            () => ReportingTools.TransactionSummary(Repo(w), ledger, dateMode: "sliding", fromUtc: ReportLinesWorld.From));
        await Assert.ThrowsAsync<McpRefusalException>(
            () => ReportingTools.TransactionSummary(Repo(w), ledger, minAmount: -1m));
        // Complete periods on a fixed range, or on a rolling window.
        await Assert.ThrowsAsync<ReportRequestException>(
            () => ReportingTools.TransactionSummary(Repo(w), ledger, windowComplete: true));
        await Assert.ThrowsAsync<ReportRequestException>(
            () => ReportingTools.TransactionSummary(Repo(w), ledger, dateMode: "sliding", windowAlign: false, windowComplete: true));
        var unknown = await Assert.ThrowsAsync<McpRefusalException>(
            () => ReportingTools.TransactionSummary(Repo(w), ledger, timeBucket: "week"));
        Assert.Contains("day", unknown.Message);
    }

    // ---- list_transactions ----

    private async Task<TransactionLinesResult> LinesAsync(
        ReportLinesWorld w,
        Guid? accountId = null, Guid[]? accountIds = null, Guid[]? categoryIds = null, string[]? payees = null,
        bool noPayee = false, Guid? tagId = null, Guid[]? tagIds = null, bool untagged = false, string? text = null,
        string? cleared = null, string[]? kinds = null, string dateBasis = "posted", string? payee = null) =>
        await ReportingTools.ListTransactions(
            Repo(w), w.Ledger.LedgerId, accountId: accountId, payee: payee,
            fromUtc: ReportLinesWorld.From, toUtc: ReportLinesWorld.To,
            accountIds: accountIds, categoryIds: categoryIds, payees: payees, noPayee: noPayee,
            tagId: tagId, tagIds: tagIds, untagged: untagged, text: text, cleared: cleared, kinds: kinds,
            dateBasis: dateBasis);

    private static decimal[] Amounts(TransactionLinesResult result) => [.. result.Lines.Select(l => l.Amount).Order()];

    [Fact]
    public async Task The_report_filters_read_each_line_from_its_own_side()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        Assert.Equal(10, (await LinesAsync(w)).Lines.Count);
        // Each line's own account: the split's two lines, Account B's side of the transfer
        // and the April posting.
        Assert.Equal([-40.00m, -20.00m, -12.34m, 500.00m], Amounts(await LinesAsync(w, accountIds: [w.AccountB.Id])));
        // The category on the other side, with its subcategories, A2 (income) among them.
        Assert.Equal([-20.00m, -12.34m, -10.00m, 25.00m], Amounts(await LinesAsync(w, categoryIds: [w.CategoryA.Id])));
        Assert.Equal([-20.00m, -12.34m, -10.00m],
            Amounts(await LinesAsync(w, categoryIds: [w.CategoryA.Id], kinds: ["expense"])));
        Assert.Equal([-500.00m, 500.00m], Amounts(await LinesAsync(w, kinds: ["transfer"])));
        Assert.Equal([25.00m, 1_000.00m], Amounts(await LinesAsync(w, kinds: ["income"])));
        Assert.Equal([25.00m, 1_000.00m], Amounts(await LinesAsync(w, payees: ["Payee D"])));
        // No payee, and a payee typed as "(no payee)", apart.
        Assert.Equal([15.00m], Amounts(await LinesAsync(w, noPayee: true)));
        Assert.Equal([-30.00m], Amounts(await LinesAsync(w, payees: ["(no payee)"])));
        Assert.Equal([-12.34m, -10.00m], Amounts(await LinesAsync(w, tagIds: [w.TagA])));
        Assert.Equal([-20.00m, -12.34m, -10.00m], Amounts(await LinesAsync(w, tagIds: [w.TagA, w.TagB])));
        Assert.Equal(7, (await LinesAsync(w, untagged: true)).Lines.Count);
    }

    /// <summary>
    /// The legacy tagId and payee are added to tagIds and payees, as the one spec reader and
    /// transaction_summary add a legacy tagId: a line matches any of them. Alone, each reads
    /// as a list of one.
    /// </summary>
    [Fact]
    public async Task A_legacy_tag_or_payee_is_added_to_its_list()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        Assert.Equal(Amounts(await LinesAsync(w, tagIds: [w.TagA])), Amounts(await LinesAsync(w, tagId: w.TagA)));
        Assert.Equal(Amounts(await LinesAsync(w, payees: ["Payee D"])), Amounts(await LinesAsync(w, payee: "Payee D")));

        // Any of them, not both: the union is more lines than either alone.
        var tagUnion = Amounts(await LinesAsync(w, tagIds: [w.TagA, w.TagB]));
        Assert.Equal([-20.00m, -12.34m, -10.00m], tagUnion);
        Assert.Equal(tagUnion, Amounts(await LinesAsync(w, tagId: w.TagA, tagIds: [w.TagB])));
        Assert.Equal(tagUnion, Amounts(await LinesAsync(w, tagId: w.TagB, tagIds: [w.TagA])));

        var payeeUnion = Amounts(await LinesAsync(w, payees: ["Payee D", "Payee B"]));
        Assert.True(payeeUnion.Length > Amounts(await LinesAsync(w, payees: ["Payee D"])).Length
                    && payeeUnion.Length > Amounts(await LinesAsync(w, payees: ["Payee B"])).Length,
            "the two payees' lines do not differ, so the union proves nothing");
        Assert.Equal(payeeUnion, Amounts(await LinesAsync(w, payee: "Payee D", payees: ["Payee B"])));
        Assert.Equal(payeeUnion, Amounts(await LinesAsync(w, payee: "Payee B", payees: ["Payee D"])));

        // Given in both forms, one value is still one.
        Assert.Equal(Amounts(await LinesAsync(w, tagIds: [w.TagA])), Amounts(await LinesAsync(w, tagId: w.TagA, tagIds: [w.TagA])));
        Assert.Equal(Amounts(await LinesAsync(w, payees: ["Payee D"])),
            Amounts(await LinesAsync(w, payee: "Payee D", payees: ["Payee D"])));
    }

    [Fact]
    public async Task Text_matches_what_the_registers_search_matches_as_written()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        Assert.Equal([-500.00m, 500.00m], Amounts(await LinesAsync(w, text: "payee t")));
        Assert.Equal([-10.00m], Amounts(await LinesAsync(w, text: "MEMO one")));
        // The account on the line's other side: Account A's side of the transfer.
        Assert.Equal([-500.00m], Amounts(await LinesAsync(w, text: "Account B")));
        // A tag in play, by its name.
        Assert.Equal([-20.00m], Amounts(await LinesAsync(w, text: "tag b")));
        // A wildcard is a character, not a pattern: nothing here has an underscore.
        Assert.Empty((await LinesAsync(w, text: "_")).Lines);
    }

    [Fact]
    public async Task Cleared_reads_the_real_accounts_leg_and_kinds_the_category_on_a_categorys_register()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await using (var db = Db.NewDbContext())
        {
            // Account A's side of its spend on Category A.
            var leg = await db.TxnLegs
                .Where(l => l.AccountId == w.AccountA.Id && l.Amount == -10.00m).Select(l => l.Id).SingleAsync();
            db.TxnLegRecon.Add(new TxnLegReconRow
            {
                LegId = leg, LedgerId = w.Ledger.LedgerId, Status = "cleared", ClearedAt = ReportLinesWorld.From,
            });
            await db.SaveChangesAsync();
        }

        Assert.Equal([-10.00m], Amounts(await LinesAsync(w, cleared: "cleared")));
        Assert.Equal(9, (await LinesAsync(w, cleared: "notCleared")).Lines.Count);

        // Category A's register: its line is the category's leg, paid by Account A, whose
        // status it reads; and its kind is the category's own.
        Assert.Equal([10.00m], Amounts(await LinesAsync(w, accountId: w.CategoryA.Id, cleared: "cleared")));
        Assert.Empty((await LinesAsync(w, accountId: w.CategoryA.Id, cleared: "notCleared")).Lines);
        Assert.Equal([10.00m], Amounts(await LinesAsync(w, accountId: w.CategoryA.Id, kinds: ["expense"])));
        Assert.Empty((await LinesAsync(w, accountId: w.CategoryA.Id, kinds: ["transfer"])).Lines);
    }

    /// <summary>
    /// A category's leg is never reconciled. On a category's register each line carries the
    /// status of the real account that paid it, which is what <c>cleared</c> reads there, as
    /// the budget's list does; a posting between two categories has no such account and
    /// carries none. A real account's line carries its own.
    /// </summary>
    [Fact]
    public async Task A_categorys_line_carries_the_status_of_the_account_that_paid_it_and_one_between_two_categories_none()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await using (var db = Db.NewDbContext())
        {
            // Account A's side of its spend on Category A.
            var leg = await db.TxnLegs
                .Where(l => l.AccountId == w.AccountA.Id && l.Amount == -10.00m).Select(l => l.Id).SingleAsync();
            db.TxnLegRecon.Add(new TxnLegReconRow
            {
                LegId = leg, LedgerId = w.Ledger.LedgerId, Status = "cleared", ClearedAt = ReportLinesWorld.From,
            });
            await db.SaveChangesAsync();
        }

        static (decimal, string?)[] Statuses(TransactionLinesResult result) =>
            [.. result.Lines.OrderBy(l => l.Amount).Select(l => (l.Amount, l.Status))];

        // Paid by Account A, whose leg is cleared, and listed among the cleared.
        Assert.Equal([(10.00m, (string?)"cleared")], Statuses(await LinesAsync(w, accountId: w.CategoryA.Id)));
        Assert.Equal([10.00m], Amounts(await LinesAsync(w, accountId: w.CategoryA.Id, cleared: "cleared")));
        // The split's line and the spend in EUR are paid by uncleared accounts; the posting
        // between Category B and Income A is paid by none, on either category's register.
        Assert.Equal(
            [(30.00m, (string?)"uncleared"), (40.00m, "uncleared"), (80.00m, null)],
            Statuses(await LinesAsync(w, accountId: w.CategoryB.Id)));
        Assert.Equal(
            [(-1_000.00m, (string?)"uncleared"), (-80.00m, null)],
            Statuses(await LinesAsync(w, accountId: w.IncomeA.Id)));

        // A real account's line: its own leg's.
        var ledgerWide = await LinesAsync(w);
        Assert.Equal("cleared", Assert.Single(ledgerWide.Lines, l => l.Amount == -10.00m).Status);
        Assert.All(ledgerWide.Lines.Where(l => l.Amount != -10.00m), l => Assert.Equal("uncleared", l.Status));
    }

    /// <summary>
    /// A buy's line on a brokerage has the brokerage's own holdings account on its other side.
    /// The brokerage's register leaves that account out, as the Transactions report's line
    /// does, so this line names no other side either, on the brokerage's register and across
    /// the ledger. Its funding still names the account it came from.
    /// </summary>
    [Fact]
    public async Task A_brokerages_line_against_its_own_holdings_account_names_no_other_side()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var brokerage = await w.Ledger.AddInvestmentAccountAsync("Brokerage A");
        var security = await w.Ledger.AddSecurityAsync("Security A");
        await w.Ledger.AddTransactionPairAsync(
            brokerage.Id, w.AccountA.Id, 300.00m, ReportLinesWorld.On(3, 14), payee: "Payee F");
        await w.Ledger.AddInvestmentBuyAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, security, 4m, 50m, ReportLinesWorld.On(3, 15));

        foreach (var listed in new[]
                 {
                     await LinesAsync(w, accountId: brokerage.Id),
                     await LinesAsync(w, accountIds: [brokerage.Id]),
                 })
        {
            var onBrokerage = listed.Lines.OrderBy(l => l.Amount).ToList();
            Assert.Equal([-200.00m, 300.00m], onBrokerage.Select(l => l.Amount));
            Assert.Equal(((Guid?)null, (string?)null),
                (onBrokerage[0].CounterpartyAccountId, onBrokerage[0].CounterpartyAccountName));
            Assert.Equal((w.AccountA.Id, "Account A"),
                (onBrokerage[1].CounterpartyAccountId!.Value, onBrokerage[1].CounterpartyAccountName));
        }
    }

    [Fact]
    public async Task Each_line_carries_its_tax_dates_and_the_tax_basis_windows_on_them()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await w.Ledger.EditHeaderAsync(w.TransferHeaderId, transactedAt: new DateTime(2026, 5, 2, 0, 0, 0, DateTimeKind.Utc));

        var posted = await LinesAsync(w);
        var transfer = posted.Lines.First(l => l.HeaderId == w.TransferHeaderId);
        Assert.Equal((new DateOnly(2026, 5, 2), new DateOnly(2026, 5, 2)), (transfer.TransactedAt!.Value, transfer.TaxDate));
        var plain = posted.Lines.First(l => l.Amount == -10.00m);
        Assert.Null(plain.TransactedAt);
        Assert.Equal(new DateOnly(2026, 3, 2), plain.TaxDate);

        var tax = await LinesAsync(w, dateBasis: "tax");
        Assert.Equal(8, tax.Lines.Count);
        Assert.DoesNotContain(tax.Lines, l => l.HeaderId == w.TransferHeaderId);
    }

    /// <summary>The header of the posting between Category B and Income A.</summary>
    private async Task<Guid> PostingBetweenCategoriesAsync(ReportLinesWorld w)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnLegs
            .Where(l => l.AccountId == w.IncomeA.Id && l.Amount == -80.00m).Select(l => l.HeaderId).SingleAsync();
    }
}
