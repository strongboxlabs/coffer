using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;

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
/// <c>list_saved_reports</c> and <c>run_saved_report</c>: the saved reports a bearer can see,
/// described in their cards' words, and each run the way the app runs it, by its kind.
/// </summary>
/// <remarks>
/// Over <see cref="ReportLinesWorld"/>. Account C is in EUR, so an amount bound prints as a
/// bare number.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class McpSavedReportToolsTests : DatabaseTest
{
    public McpSavedReportToolsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string MarchAndApril = """ "dateMode":"Static","from":"2026-03-01T00:00:00Z","to":"2026-05-01T00:00:00Z" """;

    private async Task<Guid> SaveAsync(
        SyntheticLedger ledger, Guid ownerId, string name, string spec, string visibility = "private",
        string? description = null)
    {
        await using var db = Db.NewAppDbContextAsUser(ownerId);
        return (await new SavedReportsRepository(db, TimeProvider.System)
            .CreateAsync(ledger.LedgerId, ownerId, name, spec, visibility, description)).Id;
    }

    [Fact]
    public async Task Lists_what_the_caller_can_see_with_its_kind_whose_it_is_and_its_cards_words()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var owner = w.Ledger.UserId;
        var member = await w.Ledger.AddMemberAsync("editor");
        await SaveAsync(w.Ledger, owner, "Card spending",
            $$"""{"bucket":"Quarter","windowCount":1,"windowUnit":"Year","accountIds":["{{w.AccountA.Id}}","{{w.AccountB.Id}}"]}""",
            description: "For the quarterly review");
        await SaveAsync(w.Ledger, owner, "Transfers",
            "{" + """ "kind":"transactions","kinds":["Transfer"], """ + MarchAndApril + "}", "ledger");
        await SaveAsync(w.Ledger, owner, "Growth", """{"kind":"returns"}""", "ledger");
        await SaveAsync(w.Ledger, member, "Member private", "{}");
        await SaveAsync(w.Ledger, member, "Member shared",
            $$"""{"measure":"Income","groupBy":"Payee","tagIds":["{{w.TagA}}"],"minAmount":100}""", "ledger");

        await using (var asOwner = new SavedReportToolsCaller(Db, owner))
        {
            var listed = await asOwner.ListAsync(w.Ledger.LedgerId);

            // Another member's private report is never listed; the rest by name.
            Assert.Equal(["Card spending", "Growth", "Member shared", "Transfers"], listed.Select(r => r.Name));
            Assert.Equal(
                new McpSavedReport(listed[0].Id, "Card spending", "For the quarterly review", "income-and-expenses",
                    Shared: false, Mine: true,
                    "Expenses · from Account A or Account B · by category · quarterly · year to date"),
                listed[0]);
            Assert.Equal(("returns", true, true, "Returns · monthly · since inception"),
                (listed[1].Kind, listed[1].Shared, listed[1].Mine, listed[1].Subtitle));
            // The ledger holds EUR beside USD, so the bound is the bare number, as the card prints it.
            Assert.Equal(("income-and-expenses", true, false, "Income · tagged Tag A · amount 100 or more · by payee · monthly · last 12 months"),
                (listed[2].Kind, listed[2].Shared, listed[2].Mine, listed[2].Subtitle));
            Assert.Equal(("transactions", true, true, "Transfers · 2026-03-01 → 2026-04-30"),
                (listed[3].Kind, listed[3].Shared, listed[3].Mine, listed[3].Subtitle));
            Assert.All(listed.Skip(1), r => Assert.Null(r.Description));
        }

        await using var asMember = new SavedReportToolsCaller(Db, member);
        var theirs = await asMember.ListAsync(w.Ledger.LedgerId);
        Assert.Equal(["Growth", "Member private", "Member shared", "Transfers"], theirs.Select(r => r.Name));
        Assert.Equal([false, true, true, false], theirs.Select(r => r.Mine));
    }

    /// <summary>A subcategory in a filter is named by its whole path, joined with "/" as the
    /// Reports page's card joins it, in the list and in a run.</summary>
    [Fact]
    public async Task A_category_filter_names_the_category_by_its_path_as_the_card_does()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var owner = w.Ledger.UserId;
        var id = await SaveAsync(w.Ledger, owner, "Report A", $$"""{"categoryIds":["{{w.CategoryA1.Id}}"]}""");

        await using var caller = new SavedReportToolsCaller(Db, owner);
        var listed = Assert.Single(await caller.ListAsync(w.Ledger.LedgerId));

        Assert.Equal("Expenses · in Category A/Category A1 · by category · monthly · last 12 months", listed.Subtitle);
        Assert.Equal(listed.Subtitle, (await caller.RunAsync(w.Ledger.LedgerId, id)).Subtitle);
    }

    [Fact]
    public async Task An_income_and_expenses_report_runs_with_the_one_default_set_as_the_summary_tool_answers_it()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var owner = w.Ledger.UserId;
        var fixedRange = await SaveAsync(w.Ledger, owner, "Spring", "{" + MarchAndApril + "}");
        var sparse = await SaveAsync(w.Ledger, owner, "Everything else default", "{}");
        var clock = new TestClock(new DateTimeOffset(2026, 4, 22, 9, 0, 0, TimeSpan.Zero));

        await using var caller = new SavedReportToolsCaller(Db, owner, clock);
        var spring = await caller.RunAsync(w.Ledger.LedgerId, fixedRange);

        Assert.Equal(("income-and-expenses", "Expenses · by category · monthly · 2026-03-01 → 2026-04-30"), (spring.Kind, spring.Subtitle));
        Assert.Null(spring.Lines);
        Assert.Null(spring.Returns);
        var summary = Assert.IsType<ReportSummaryDto>(spring.Summary);
        // Spending, by category, by month: the defaults the stored spec does not name.
        Assert.Equal(184.84m, summary.Total);
        Assert.Equal(["2026-03", "2026-04"], summary.PeriodTotals.Select(p => p.Period));
        var asked = await ReportingTools.TransactionSummary(
            new ReportingRepository(Db.NewAppDbContextAsUser(owner), clock), w.Ledger.LedgerId,
            fromUtc: ReportLinesWorld.From, toUtc: ReportLinesWorld.To);
        Assert.Equal(
            asked.GroupTotals.Select(g => (g.GroupId, g.Amount)),
            summary.GroupTotals.Select(g => (g.GroupId, g.Amount)));

        // Nothing stored: the last 12 months, aligned, ending where the register's Scheduled
        // begins on the server's UTC date.
        var everything = await caller.RunAsync(w.Ledger.LedgerId, sparse);
        Assert.Equal(new DateTime(2025, 5, 1, 0, 0, 0, DateTimeKind.Utc), everything.Summary!.FromUtc);
        Assert.Equal(new DateTime(2026, 4, 23, 0, 0, 0, DateTimeKind.Utc), everything.Summary.ToUtc);
        Assert.Equal(12, everything.Summary.PeriodTotals.Count);
    }

    [Fact]
    public async Task A_transactions_report_runs_its_first_page_in_its_own_order_and_kinds()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var owner = w.Ledger.UserId;
        var byAmount = await SaveAsync(w.Ledger, owner, "Money moved",
            "{" + """ "kind":"transactions","kinds":["Transfer","Income"],"sortBy":"Amount","sortDir":"asc", """ + MarchAndApril + "}");
        // An aggregation's sort carried over is the list's default order, as the app reads it.
        var byDefault = await SaveAsync(w.Ledger, owner, "Everything moved",
            "{" + """ "kind":"transactions","sortBy":"Total", """ + MarchAndApril + "}");

        await using var caller = new SavedReportToolsCaller(Db, owner);
        var moved = await caller.RunAsync(w.Ledger.LedgerId, byAmount);

        Assert.Equal(("transactions", "Income and transfers · 2026-03-01 → 2026-04-30"), (moved.Kind, moved.Subtitle));
        Assert.Null(moved.Summary);
        var lines = Assert.IsType<ReportLinesResult>(moved.Lines);
        Assert.Equal([-500.00m, 25.00m, 500.00m, 1_000.00m], lines.Lines.Select(l => l.Amount));
        Assert.Equal((4, 0, ReportLinesQuery.MaxLimit, false), (lines.Count, lines.Offset, lines.Limit, lines.HasMore));
        Assert.Equal((1_525.00m, -500.00m, 1_025.00m), (lines.MoneyIn!.Value, lines.MoneyOut!.Value, lines.Net!.Value));

        var every = (await caller.RunAsync(w.Ledger.LedgerId, byDefault)).Lines!;
        Assert.Equal(10, every.Count);
        // Newest first: the 22 April line, then the 20 April one.
        Assert.Equal([-12.34m, 25.00m], every.Lines.Take(2).Select(l => l.Amount));
    }

    [Fact]
    public async Task A_returns_report_runs_as_the_app_runs_it()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var fund = await ledger.AddSecurityAsync("Fund A", "FNDA");
        var at = new DateTime(2026, 2, 2, 12, 0, 0, DateTimeKind.Utc);
        await ledger.AddTransactionPairAsync(brokerage.Id, bank.Id, 5_000m, at);
        await ledger.AddInvestmentBuyAsync(brokerage.Id, brokerage.HoldingsAccountId!.Value, fund, 10m, 100m, at);
        await ledger.AddSecurityPriceAsync(fund, 110m, at.AddDays(10));
        var ledgerWide = await SaveAsync(ledger, ledger.UserId, "Growth", """{"kind":"returns","view":"chart","showEachAccount":true}""");
        var oneAccount = await SaveAsync(ledger, ledger.UserId, "Brokerage growth",
            $$"""{"kind":"returns","accountId":"{{brokerage.Id}}","benchmark":"VT"}""");

        await using var caller = new SavedReportToolsCaller(Db, ledger.UserId);
        var growth = await caller.RunAsync(ledger.LedgerId, ledgerWide);

        Assert.Equal(("returns", "Returns · monthly · since inception"), (growth.Kind, growth.Subtitle));
        var series = Assert.IsType<ReturnsSeriesResult>(growth.Returns);
        // Since inception, by month (the app's defaults), each brokerage beside the ledger
        // (the spec's showEachAccount).
        Assert.Equal("month", series.Interval);
        Assert.Equal([null, brokerage.Id], series.Series.Select(s => s.AccountId));
        Assert.Contains(series.Series[0].Points, p => p.Index is not null);
        Assert.Null(growth.Summary);

        // One brokerage alone; a benchmark the ledger does not hold is answered with its
        // reason, as the app shows a saved pick, rather than refused.
        var account = (await caller.RunAsync(ledger.LedgerId, oneAccount)).Returns!;
        Assert.Equal(brokerage.Id, Assert.Single(account.Series).AccountId);
        Assert.Equal(ReturnsSeriesReasons.BenchmarkNotInLedger, account.Benchmark?.UnavailableReason);

        // A sliding window ends where the register's Scheduled begins on the server's UTC
        // date: its last point is the last instant of 22 April, not the clock's mid-morning.
        var thisMonth = await SaveAsync(ledger, ledger.UserId, "This month",
            """{"kind":"returns","dateMode":"Sliding","windowCount":1,"windowUnit":"Month"}""");
        var clock = new TestClock(new DateTimeOffset(2026, 4, 22, 9, 0, 0, TimeSpan.Zero));
        await using var pinned = new SavedReportToolsCaller(Db, ledger.UserId, clock);
        var month = await pinned.RunAsync(ledger.LedgerId, thisMonth);
        Assert.Equal("Returns · monthly · month to date", month.Subtitle);
        Assert.Equal(new DateTime(2026, 4, 1, 0, 0, 0, DateTimeKind.Utc), month.Returns!.From);
        Assert.Equal(ScheduledBoundary.LastCountedInstant(new DateOnly(2026, 4, 22)), month.Returns.To);
    }

    /// <summary>
    /// A Returns range that opens after the server's today values nothing (ADR-0118 D2), over
    /// <c>run_saved_report</c> and <c>returns_series</c> alike: the combined line with no point
    /// and no summary, with an end named or none. Mutation caught: the range's start valued as
    /// its one point, or a start-only range read as the reversed window from today.
    /// </summary>
    [Fact]
    public async Task A_returns_range_wholly_after_the_servers_today_has_no_points_and_no_summary()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var fund = await ledger.AddSecurityAsync("Fund A", "FNDA");
        var at = new DateTime(2026, 2, 2, 12, 0, 0, DateTimeKind.Utc);
        await ledger.AddTransactionPairAsync(brokerage.Id, bank.Id, 5_000m, at);
        await ledger.AddInvestmentBuyAsync(brokerage.Id, brokerage.HoldingsAccountId!.Value, fund, 10m, 100m, at);
        await ledger.AddSecurityPriceAsync(fund, 110m, at.AddDays(10));
        var bounded = await SaveAsync(ledger, ledger.UserId, "Summer",
            """{"kind":"returns","dateMode":"Static","from":"2026-06-01T00:00:00Z","to":"2026-09-01T00:00:00Z","showEachAccount":true}""");
        var open = await SaveAsync(ledger, ledger.UserId, "From summer",
            """{"kind":"returns","dateMode":"Static","from":"2026-06-01T00:00:00Z"}""");
        var clock = new TestClock(new DateTimeOffset(2026, 4, 22, 9, 0, 0, TimeSpan.Zero));

        await using var caller = new SavedReportToolsCaller(Db, ledger.UserId, clock);
        foreach (var id in new[] { bounded, open })
        {
            var run = Assert.IsType<ReturnsSeriesResult>((await caller.RunAsync(ledger.LedgerId, id)).Returns);
            Assert.Empty(Assert.Single(run.Series).Points);
            Assert.Null(run.Summary);
        }

        await using var db = Db.NewDbContext();
        var repo = new InvestmentReportingRepository(db, clock);
        foreach (DateTime? to in new DateTime?[] { new DateTime(2026, 9, 1, 0, 0, 0, DateTimeKind.Utc), null })
        {
            var series = await InvestmentTools.ReturnsSeries(
                repo, ledger.LedgerId, fromUtc: new DateTime(2026, 6, 1, 0, 0, 0, DateTimeKind.Utc), toUtc: to,
                showEachAccount: true);
            Assert.Empty(Assert.Single(series.Series).Points);
            Assert.Null(series.Summary);
        }

        // The control: a range holding the server's today ends there, with its summary.
        var held = await InvestmentTools.ReturnsSeries(
            repo, ledger.LedgerId, fromUtc: new DateTime(2026, 3, 1, 0, 0, 0, DateTimeKind.Utc),
            toUtc: new DateTime(2026, 9, 1, 0, 0, 0, DateTimeKind.Utc));
        Assert.Equal(
            ScheduledBoundary.LastCountedInstant(new DateOnly(2026, 4, 22)),
            Assert.Single(held.Series).Points[^1].PeriodEnd);
        Assert.NotNull(held.Summary);
    }

    [Fact]
    public async Task A_report_the_caller_cannot_see_or_whose_settings_cannot_be_read_is_refused()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var owner = w.Ledger.UserId;
        var unreadable = await SaveAsync(w.Ledger, owner, "Broken", """{"measure":"Savings"}""");
        // Settings that cannot be read in the other two kinds: an order the list does not
        // have, and an account that is no id.
        await SaveAsync(w.Ledger, owner, "Broken list", """{"kind":"transactions","sortDir":"sideways"}""");
        await SaveAsync(w.Ledger, owner, "Broken returns", """{"kind":"returns","accountId":"not-a-guid"}""");

        await using var caller = new SavedReportToolsCaller(Db, owner);

        var missing = await Assert.ThrowsAsync<McpRefusalException>(() => caller.RunAsync(w.Ledger.LedgerId, Guid.NewGuid()));
        Assert.Contains("list_saved_reports", missing.Message);
        var broken = await Assert.ThrowsAsync<McpRefusalException>(() => caller.RunAsync(w.Ledger.LedgerId, unreadable));
        Assert.Contains("'Broken'", broken.Message);
        Assert.Contains("measure must be Spending, Income or Net.", broken.Message);

        // Listed all the same, so they can be found and fixed, each as the kind it is stored
        // as, with nothing to say what it asks.
        var listed = await caller.ListAsync(w.Ledger.LedgerId);
        Assert.Equal(
            [("Broken", "income-and-expenses", (string?)null), ("Broken list", "transactions", null), ("Broken returns", "returns", null)],
            listed.Select(r => (r.Name, r.Kind, r.Subtitle)));
    }

    /// <summary>
    /// A Transactions report longer than a page is read whole by calling again from the
    /// offset, in the report's own order: every line once, the two sides of a transfer that
    /// straddle the page's end included, by date and by payee.
    /// </summary>
    [Fact]
    public async Task A_transactions_report_pages_from_an_offset_in_its_own_order()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var accountA = await ledger.AddBankAccountAsync("Account A");
        var accountB = await ledger.AddBankAccountAsync("Account B");
        var category = await ledger.AddCategoryAsync("Category A");
        var day = new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc);
        // Five lines before a transfer and ninety-nine after it: newest first, or by payee,
        // the transfer's two sides are lines 100 and 101.
        for (var i = 0; i < 5; i++)
            await ledger.AddTransactionPairAsync(accountA.Id, category.Id, -1m, day.AddDays(i), payee: $"Payee Z {i}");
        await ledger.AddTransactionPairAsync(accountA.Id, accountB.Id, -2m, day.AddDays(5), payee: "Payee T");
        for (var i = 0; i < 99; i++)
            await ledger.AddTransactionPairAsync(accountA.Id, category.Id, -1m, day.AddDays(6 + i), payee: $"Payee A {i:00}");
        const string Range = """ "dateMode":"Static","from":"2026-01-01T00:00:00Z","to":"2027-01-01T00:00:00Z" """;
        var byDate = await SaveAsync(ledger, ledger.UserId, "Newest first", "{" + """ "kind":"transactions", """ + Range + "}");
        var byPayee = await SaveAsync(ledger, ledger.UserId, "By payee",
            "{" + """ "kind":"transactions","sortBy":"Payee","sortDir":"asc", """ + Range + "}");
        var summary = await SaveAsync(ledger, ledger.UserId, "Summary", "{" + Range + "}");

        await using var caller = new SavedReportToolsCaller(Db, ledger.UserId);
        foreach (var report in new[] { byDate, byPayee })
        {
            var first = (await caller.RunAsync(ledger.LedgerId, report)).Lines!;
            var rest = (await caller.RunAsync(ledger.LedgerId, report, offset: first.Lines.Count)).Lines!;

            Assert.Equal((0, ReportLinesQuery.MaxLimit, true, 100), (first.Offset, first.Limit, first.HasMore, first.Lines.Count));
            Assert.Equal((100, false, 6), (rest.Offset, rest.HasMore, rest.Lines.Count));
            Assert.Equal((106, 106), (first.Count, rest.Count));
            // The transfer's two sides end one page and begin the next.
            Assert.Equal("Payee T", first.Lines[^1].Payee);
            Assert.Equal("Payee T", rest.Lines[0].Payee);

            // The pages are one read of the whole report, in its order.
            var whole = await WholeAsync(ledger, report);
            Assert.Equal(whole, first.Lines.Concat(rest.Lines).Select(l => l.LegId));
            Assert.Equal(106, whole.Distinct().Count());
        }

        // A count below zero, and an offset on a report that has no lines to skip, are refused.
        await Assert.ThrowsAsync<McpRefusalException>(() => caller.RunAsync(ledger.LedgerId, byDate, offset: -1));
        var notAList = await Assert.ThrowsAsync<McpRefusalException>(() => caller.RunAsync(ledger.LedgerId, summary, offset: 100));
        Assert.Contains("'transactions'", notAList.Message);
        Assert.NotNull((await caller.RunAsync(ledger.LedgerId, summary)).Summary);
    }

    // ---- The seven kinds of ADR-0118 and Returns for a group ----

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    /// <summary>A result as JSON, without the instant it was computed at, which two reads of
    /// the same figures never share.</summary>
    private static string Comparable<T>(T value)
    {
        var node = JsonSerializer.SerializeToNode(value, Web);
        static void Strip(JsonNode? n)
        {
            if (n is JsonObject o)
            {
                o.Remove("computedAt");
                foreach (var (_, child) in o.ToList()) Strip(child);
            }
            else if (n is JsonArray a)
            {
                foreach (var child in a) Strip(child);
            }
        }
        Strip(node);
        return node!.ToJsonString();
    }

    /// <summary>What the app's endpoint answers, read as its type, with no <c>today</c>: the
    /// server's UTC date, as MCP gets it.</summary>
    private static async Task<T> EndpointAsync<T>(HttpClient client, Guid ledgerId, string route)
    {
        var response = await client.GetAsync($"/api/ledgers/{ledgerId}/reports/{route}");
        Assert.True(response.StatusCode == System.Net.HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<T>(Web))!;
    }

    private sealed record KindsWorld(HoldingsReportSeed Holdings, Guid Club, Guid Loan, Guid OtherLoan);

    /// <summary>
    /// A synthetic portfolio (two brokerages, five securities), with a sale this year in the
    /// taxable Brokerage, a dividend booked to an income category, a bank account left out of
    /// net worth, and two loans with terms.
    /// </summary>
    private async Task<KindsWorld> KindsWorldAsync()
    {
        var h = await HoldingsReportSeed.CreateAsync(Db);
        var ledger = h.Ledger;
        var bh = h.Brokerage.HoldingsAccountId!.Value;
        await using (var ctx = Db.NewDbContext())
        {
            await ctx.Accounts.Where(a => a.Id == h.Brokerage.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.TaxStatus, "taxable"));
        }

        // A sale: 100 of the Brokerage's 300 International Index, bought 2022-04-04.
        await ledger.AddHoldingAsync(bh, h.International, 0m, 0m);
        await ledger.AddInvestmentSellAsync(h.Brokerage.Id, bh, h.International, 100m, 30.70m, HoldingsReportSeed.Utc(2026, 8, 21));
        await ledger.RecomputeHoldingsAsync();

        // A dividend, through the investment entry form.
        var dividends = await ledger.AddCategoryAsync("Dividends", "income");
        await using (var factory = new ApiFactory(Db).WithoutDevAuth())
        using (var client = await HoldingsReportSeed.ClientAsync(factory, ledger))
        {
            var posted = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions",
                new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = h.Brokerage.Id, Action = "dividend_cash", SecurityId = h.UsTotal,
                    Amount = 62.10m, CategoryAccountId = dividends.Id,
                    PostedAt = new DateTime(2026, 3, 31, 12, 0, 0, DateTimeKind.Utc),
                });
            Assert.True(posted.IsSuccessStatusCode, await posted.Content.ReadAsStringAsync());
        }

        // Club Treasury is left out of net worth.
        var club = await ledger.AddBankAccountAsync("Club Treasury", openingBalance: 1_180m);
        await using (var ctx = Db.NewDbContext())
        {
            await ctx.Accounts.Where(a => a.Id == club.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.CountsInNetWorth, false));
        }

        var loan = await LoanAsync(ledger, "Home Mortgage", 212_430.55m);
        var car = await LoanAsync(ledger, "Car Loan", 9_000m);
        return new KindsWorld(h, club.Id, loan, car);
    }

    /// <summary>A loan account owing <paramref name="owed"/>, with monthly terms.</summary>
    private async Task<Guid> LoanAsync(SyntheticLedger ledger, string name, decimal owed)
    {
        var loan = await ledger.AddAccountAsync(name, "loan", openingBalance: -owed);
        var interest = await ledger.AddCategoryAsync($"{name} Interest");
        await using var db = Db.NewDbContext();
        db.LoanTerms.Add(new LoanTermsRow
        {
            AccountId = loan.Id, LedgerId = ledger.LedgerId,
            OriginalPrincipal = 240_007m, AnnualInterestRate = 5.25m, Points = 0m,
            PaymentCount = 360, PaymentsPerYear = 12, FirstPaymentDate = new DateOnly(2022, 9, 1),
            EscrowAmount = 412.00m, InterestAccountId = interest.Id, EscrowAccountId = interest.Id,
            PaymentIsComputed = true,
        });
        await db.SaveChangesAsync();
        return loan.Id;
    }

    /// <summary>
    /// Each kind of ADR-0118, and Returns for a group, runs EXACTLY as the app's endpoint
    /// answers the same settings: one question wherever it runs (ADR-0104 D3). Each stored
    /// spec is sent to its endpoint as the request the app sends for it, with no date, which
    /// is the server's UTC date, as MCP's.
    /// </summary>
    [Fact]
    public async Task Every_new_kind_runs_exactly_as_its_endpoint_answers_the_same_settings()
    {
        var w = await KindsWorldAsync();
        var h = w.Holdings;
        var ledger = h.Ledger;
        const string Ytd = """ "dateMode":"Sliding","windowCount":1,"windowUnit":"Year","windowAlign":true """;
        const string YtdQuery = "dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true";

        var netWorth = await SaveAsync(ledger, ledger.UserId, "Net worth", "{" + """ "kind":"net-worth","bucket":"Quarter", """ + Ytd + "}");
        var balances = await SaveAsync(ledger, ledger.UserId, "Balances",
            """{"kind":"balances","asOf":"EndOfLastMonth","grouping":"Type"}""");
        var portfolio = await SaveAsync(ledger, ledger.UserId, "Portfolio",
            $$"""{"kind":"portfolio","grouping":"Account","accountIds":["{{h.Brokerage.Id}}"]}""");
        var allocation = await SaveAsync(ledger, ledger.UserId, "Allocation", """{"kind":"allocation","grouping":"Security"}""");
        var gains = await SaveAsync(ledger, ledger.UserId, "Gains", "{" + """ "kind":"gains","grouping":"TaxTreatment", """ + Ytd + "}");
        var income = await SaveAsync(ledger, ledger.UserId, "Income",
            "{" + """ "kind":"investment-income","grouping":"Category","bucket":"Quarter", """ + Ytd + "}");
        var loan = await SaveAsync(ledger, ledger.UserId, "Car", $$"""{"kind":"loan-schedule","loanAccountId":"{{w.OtherLoan}}"}""");
        var firstLoan = await SaveAsync(ledger, ledger.UserId, "First loan", """{"kind":"loan-schedule"}""");
        var returns = await SaveAsync(ledger, ledger.UserId, "Both brokerages",
            $$"""{"kind":"returns","accountIds":["{{h.Brokerage.Id}}","{{h.Retirement.Id}}"],"showEachAccount":true}""");
        var holdingsPerformance = await SaveAsync(ledger, ledger.UserId, "Holdings",
            $$"""{"kind":"holdings-performance","bucket":"Quarter","accountIds":["{{h.Brokerage.Id}}","{{h.Retirement.Id}}"],"securityIds":["{{h.UsTotal}}"]}""");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await HoldingsReportSeed.ClientAsync(factory, ledger);
        await using var caller = new SavedReportToolsCaller(Db, ledger.UserId);
        var id = ledger.LedgerId;

        var nw = await caller.RunAsync(id, netWorth);
        Assert.Equal("net-worth", nw.Kind);
        Assert.Equal(
            Comparable(await EndpointAsync<NetWorthHistory>(client, id, $"net-worth-history?bucket=Quarter&{YtdQuery}")),
            Comparable(Assert.IsType<NetWorthHistory>(nw.NetWorth)));
        // The account left out of net worth is named, as the report's note names it.
        Assert.Equal(w.Club, Assert.Single(nw.NetWorth!.ExcludedAccounts!).AccountId);
        Assert.Null(nw.Summary);

        var bal = await caller.RunAsync(id, balances);
        Assert.Equal(
            Comparable(await EndpointAsync<BalancesResult>(client, id, "balances?asOf=EndOfLastMonth&grouping=Type")),
            Comparable(Assert.IsType<BalancesResult>(bal.Balances)));
        // A preset resolves on the server's UTC date, and the subtitle names the day.
        var lastMonthEnd = new ReportAsOf(ReportAsOfPreset.EndOfLastMonth, null)
            .Resolve(ScheduledBoundary.Today(null, TimeProvider.System));
        Assert.Equal(lastMonthEnd, bal.Balances!.AsOf);
        Assert.Equal(
            $"Account balances · by type · as of end of last month ({lastMonthEnd.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)})",
            bal.Subtitle);

        var port = await caller.RunAsync(id, portfolio);
        Assert.Equal(
            Comparable(await EndpointAsync<PortfolioResult>(client, id, $"portfolio?grouping=Account&accountIds={h.Brokerage.Id}")),
            Comparable(Assert.IsType<PortfolioResult>(port.Portfolio)));
        Assert.Equal("Portfolio · Brokerage · by account · as of today", port.Subtitle);

        var alloc = await caller.RunAsync(id, allocation);
        Assert.Equal(
            Comparable(await EndpointAsync<AllocationResult>(client, id, "allocation?grouping=Security")),
            Comparable(Assert.IsType<AllocationResult>(alloc.Allocation)));

        var gain = await caller.RunAsync(id, gains);
        Assert.Equal(
            Comparable(await EndpointAsync<GainsResult>(client, id, $"gains?grouping=TaxTreatment&{YtdQuery}")),
            Comparable(Assert.IsType<GainsResult>(gain.Gains)));
        Assert.Equal("Taxable", Assert.Single(gain.Gains!.GroupTotals).GroupKey);

        var inc = await caller.RunAsync(id, income);
        Assert.Equal(
            Comparable(await EndpointAsync<ReportSummaryDto>(client, id, $"investment-income?grouping=Category&bucket=Quarter&{YtdQuery}")),
            Comparable(Assert.IsType<ReportSummaryDto>(inc.InvestmentIncome)));
        Assert.Equal(62.10m, inc.InvestmentIncome!.Total);

        var car = await caller.RunAsync(id, loan);
        Assert.Equal(
            Comparable(await EndpointAsync<LoanScheduleResult>(client, id, $"loan-schedule?loanAccountId={w.OtherLoan}")),
            Comparable(Assert.IsType<LoanScheduleResult>(car.LoanSchedule)));
        Assert.Equal(("Car Loan", "Loan schedule · Car Loan"), (car.LoanSchedule!.LoanName, car.Subtitle));
        // No loan named: the ledger's first loan account by name, as the report opens.
        var first = await caller.RunAsync(id, firstLoan);
        Assert.Equal(
            Comparable(await EndpointAsync<LoanScheduleResult>(client, id, "loan-schedule")),
            Comparable(first.LoanSchedule));
        Assert.Equal(("Car Loan", "Loan schedule"), (first.LoanSchedule!.LoanName, first.Subtitle));

        var group = await caller.RunAsync(id, returns);
        Assert.Equal(
            Comparable(await EndpointAsync<ReturnsSeriesResult>(client, id,
                $"returns-series?accountIds={h.Brokerage.Id}&accountIds={h.Retirement.Id}&showEachAccount=true")),
            Comparable(Assert.IsType<ReturnsSeriesResult>(group.Returns)));
        // One line for the two together, then each one's own; the range's summary beside them.
        Assert.Equal(["accounts", "account", "account"], group.Returns!.Series.Select(s => s.Scope));
        Assert.Equal([h.Brokerage.Id, h.Retirement.Id], group.Returns.Series[0].AccountIds!);
        Assert.Equal("accounts", group.Returns.Summary!.Scope);
        Assert.Equal("Returns · Brokerage and Retirement Account · monthly · since inception", group.Subtitle);

        var performance = await caller.RunAsync(id, holdingsPerformance);
        Assert.Equal("holdings-performance", performance.Kind);
        Assert.Equal(
            Comparable(await EndpointAsync<HoldingsPerformanceResult>(client, id,
                $"holdings-performance?interval=Quarter&accountIds={h.Brokerage.Id}&accountIds={h.Retirement.Id}&securityIds={h.UsTotal}")),
            Comparable(Assert.IsType<HoldingsPerformanceResult>(performance.HoldingsPerformance)));
        // The one security asked for, as a group's holding; no other kind's answer rides along.
        Assert.Equal("accounts", performance.HoldingsPerformance!.Scope);
        Assert.Equal(h.UsTotal, Assert.Single(performance.HoldingsPerformance.Holdings).SecurityId);
        Assert.Null(performance.Returns);
        Assert.Null(performance.Summary);
        Assert.Equal(
            "Holdings performance · Brokerage and Retirement Account · US Total Market Index · quarterly · since inception",
            performance.Subtitle);

        // ADR-0127: a saved showInactive=false hides an inactive security exactly as the endpoint
        // does for the same key, and the card says so; the report saved without it still shows it.
        await ledger.SetSecurityActiveAsync(h.UsTotal, isActive: false);
        var hiding = await SaveAsync(ledger, ledger.UserId, "Holdings, active only",
            $$"""{"kind":"holdings-performance","bucket":"Quarter","accountIds":["{{h.Brokerage.Id}}","{{h.Retirement.Id}}"],"securityIds":["{{h.UsTotal}}"],"showInactive":false}""");
        var hidden = await caller.RunAsync(id, hiding);
        Assert.Equal(
            Comparable(await EndpointAsync<HoldingsPerformanceResult>(client, id,
                $"holdings-performance?interval=Quarter&accountIds={h.Brokerage.Id}&accountIds={h.Retirement.Id}&securityIds={h.UsTotal}&showInactive=false")),
            Comparable(Assert.IsType<HoldingsPerformanceResult>(hidden.HoldingsPerformance)));
        Assert.Empty(hidden.HoldingsPerformance!.Holdings);
        Assert.Equal(
            "Holdings performance · Brokerage and Retirement Account · US Total Market Index · quarterly · since inception · inactive securities hidden",
            hidden.Subtitle);
        var shown = await caller.RunAsync(id, holdingsPerformance);
        Assert.Equal(h.UsTotal, Assert.Single(shown.HoldingsPerformance!.Holdings).SecurityId);
    }

    /// <summary>
    /// The list names what each new kind asks in its card's words: the accounts a Returns
    /// report follows, the securities a report filters on, an As of preset with its day, and a
    /// loan by name.
    /// </summary>
    [Fact]
    public async Task The_list_names_each_kinds_accounts_securities_as_of_and_loan_as_its_card_does()
    {
        var w = await KindsWorldAsync();
        var h = w.Holdings;
        var ledger = h.Ledger;
        await SaveAsync(ledger, ledger.UserId, "A returns",
            $$"""{"kind":"returns","accountIds":["{{h.Retirement.Id}}"]}""");
        await SaveAsync(ledger, ledger.UserId, "B portfolio",
            $$"""{"kind":"portfolio","securityIds":["{{h.UsTotal}}","{{h.BondIndex}}"],"asOf":"EndOfLastYear"}""");
        await SaveAsync(ledger, ledger.UserId, "C gains",
            $$"""{"kind":"gains","taxTreatments":["NotSet","Taxable"],"securityIds":["{{h.International}}"]}""");
        await SaveAsync(ledger, ledger.UserId, "D loan", $$"""{"kind":"loan-schedule","loanAccountId":"{{w.Loan}}"}""");
        await SaveAsync(ledger, ledger.UserId, "E balances", """{"kind":"balances","asOf":"2026-10-31"}""");
        await SaveAsync(ledger, ledger.UserId, "F holdings",
            $$"""{"kind":"holdings-performance","accountIds":["{{h.Retirement.Id}}"],"securityIds":["{{h.International}}"],"benchmark":"VT"}""");

        await using var caller = new SavedReportToolsCaller(Db, ledger.UserId);
        var listed = await caller.ListAsync(ledger.LedgerId);

        var lastYear = ScheduledBoundary.Today(null, TimeProvider.System).Year - 1;
        Assert.Equal(
            [
                ("returns", "Returns · Retirement Account · monthly · since inception"),
                ("portfolio", $"Portfolio · US Total Market Index and Bond Index · by security · as of end of last year ({lastYear}-12-31)"),
                ("gains", "Capital gains · taxable or unset accounts · International Index · by security · last 12 months"),
                ("loan-schedule", "Loan schedule · Home Mortgage"),
                ("balances", "Account balances · by type · as of 2026-10-31"),
                ("holdings-performance", "Holdings performance · Retirement Account · International Index · monthly · since inception · vs VT"),
            ],
            listed.Select(r => (r.Kind, r.Subtitle!)));
    }

    /// <summary>A saved report whose settings name an account that is no longer one of the
    /// ledger's brokerages is refused in words that say which report, not run as an empty
    /// one.</summary>
    [Fact]
    public async Task A_saved_report_naming_an_account_that_is_not_a_brokerage_is_refused_by_name()
    {
        var w = await KindsWorldAsync();
        var h = w.Holdings;
        var report = await SaveAsync(h.Ledger, h.Ledger.UserId, "Bank portfolio",
            $$"""{"kind":"portfolio","accountIds":["{{h.Bank.Id}}"]}""");

        await using var caller = new SavedReportToolsCaller(Db, h.Ledger.UserId);
        var refused = await Assert.ThrowsAsync<McpRefusalException>(() => caller.RunAsync(h.Ledger.LedgerId, report));

        Assert.Equal(
            "The saved report 'Bank portfolio' cannot be run: accountIds must name the ledger's investment accounts.",
            refused.Message);
    }

    /// <summary>Every line of a saved Transactions report, read once, in its order: the leg
    /// each line is.</summary>
    private async Task<List<Guid>> WholeAsync(SyntheticLedger ledger, Guid reportId)
    {
        await using var db = Db.NewAppDbContextAsUser(ledger.UserId);
        var report = await new SavedReportsRepository(db, TimeProvider.System).GetAsync(ledger.LedgerId, reportId);
        Assert.Null(SavedReportQuestion.Read(ledger.LedgerId, report!.Spec, out var question));
        var lines = await new ReportingRepository(db, TimeProvider.System).LinesAsync(
            new ReportLinesQuery
            {
                Spec = question!.Spec, Kinds = question.Kinds, SortBy = question.SortBy,
                Descending = question.Descending, Offset = 0, Limit = 1_000,
            },
            today: null);
        return [.. lines.Lines.Select(l => l.LegId)];
    }
}
