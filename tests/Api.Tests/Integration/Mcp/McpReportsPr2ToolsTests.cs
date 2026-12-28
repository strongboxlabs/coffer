using System.ComponentModel;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using ModelContextProtocol.Server;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Errors;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Integration.Reporting;

namespace Coffer.Api.Tests.Integration.Mcp;

/// <summary>
/// The MCP tools ADR-0118 changes and adds: the tools that took one brokerage take several
/// (<c>accountIds</c>, the old <c>accountId</c> still read), realized gains by tax treatment
/// with each sale, investment income by category, Returns for a group of brokerages, the
/// loan schedule, and what the net-worth tools' descriptions tell a model.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class McpReportsPr2ToolsTests : DatabaseTest
{
    public McpReportsPr2ToolsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string NotBrokerages = "accountIds must name the ledger's investment accounts.";

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private static DateTime Noon(int y, int m, int d) => new(y, m, d, 12, 0, 0, DateTimeKind.Utc);

    /// <summary>A result as JSON, without the instant it was computed at.</summary>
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

    private InvestmentReportingRepository Investments(Guid userId) =>
        new(Db.NewAppDbContextAsUser(userId), TimeProvider.System);

    // ---- holdings_snapshot, allocation ----

    [Fact]
    public async Task Holdings_snapshot_takes_several_brokerages_and_says_how_each_row_was_priced()
    {
        var h = await HoldingsReportSeed.CreateAsync(Db);
        var id = h.Ledger.LedgerId;
        var repo = Investments(h.Ledger.UserId);

        var whole = await InvestmentTools.HoldingsSnapshot(repo, id);
        var both = await InvestmentTools.HoldingsSnapshot(repo, id, accountIds: [h.Brokerage.Id, h.Retirement.Id]);
        // A list of every brokerage is the whole ledger, in its reporting currency.
        Assert.Equal(Comparable(whole), Comparable(both));
        // The old accountId is folded into the list.
        Assert.Equal(
            Comparable(whole),
            Comparable(await InvestmentTools.HoldingsSnapshot(repo, id, accountId: h.Brokerage.Id, accountIds: [h.Retirement.Id])));

        var brokerage = await InvestmentTools.HoldingsSnapshot(repo, id, accountIds: [h.Brokerage.Id]);
        Assert.Equal(Comparable(await InvestmentTools.HoldingsSnapshot(repo, id, accountId: h.Brokerage.Id)), Comparable(brokerage));
        Assert.Equal(
            new[] { h.UsTotal, h.LargeCap, h.International }.Order(),
            brokerage.Holdings.Select(r => r.SecurityId).Order());
        // Priced at feed closes, every row.
        Assert.All(whole.Holdings, r => Assert.Equal("close", r.PricedFrom));

        // A bank account is no brokerage: refused, never an empty portfolio.
        var refused = await Assert.ThrowsAsync<ReportRequestException>(
            () => InvestmentTools.HoldingsSnapshot(repo, id, accountIds: [h.Brokerage.Id, h.Bank.Id]));
        Assert.Equal(NotBrokerages, refused.Message);
    }

    [Fact]
    public async Task Allocation_takes_brokerages_and_keys_each_security_row_by_its_id()
    {
        var h = await HoldingsReportSeed.CreateAsync(Db);
        var id = h.Ledger.LedgerId;
        var repo = Investments(h.Ledger.UserId);

        var bySecurity = await InvestmentTools.Allocation(repo, id, dimension: "security", accountIds: [h.Retirement.Id]);

        Assert.Equal(new[] { h.UsTotal, h.BondIndex, h.MoneyMarket }.Order(), bySecurity.Buckets.Select(r => r.BucketId!.Value).Order());
        Assert.Equal(
            (await InvestmentTools.HoldingsSnapshot(repo, id, accountIds: [h.Retirement.Id])).TotalMarketValue,
            bySecurity.TotalMarketValue);
        // The Retirement Account holds no cash; the Brokerage's is not in its figures.
        Assert.Equal(0m, bySecurity.ExcludedBrokerageCash);

        var byAccount = await InvestmentTools.Allocation(repo, id, dimension: "account");
        Assert.Equal(new[] { h.Brokerage.Id, h.Retirement.Id }.Order(), byAccount.Buckets.Select(r => r.BucketId!.Value).Order());
        var byClass = await InvestmentTools.Allocation(repo, id);
        Assert.All(byClass.Buckets, r => Assert.Null(r.BucketId));

        var refused = await Assert.ThrowsAsync<ReportRequestException>(
            () => InvestmentTools.Allocation(repo, id, accountIds: [h.Retirement.HoldingsAccountId!.Value]));
        Assert.Equal(NotBrokerages, refused.Message);
    }

    /// <summary>A list longer than a report's is refused before anything is read.</summary>
    [Fact]
    public async Task More_account_ids_than_a_report_holds_are_refused()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var repo = Investments(ledger.UserId);
        Guid[] many = [.. Enumerable.Range(0, 1_001).Select(_ => Guid.NewGuid())];

        var refused = await Assert.ThrowsAsync<McpRefusalException>(
            () => InvestmentTools.HoldingsSnapshot(repo, ledger.LedgerId, accountIds: many));
        Assert.Equal("accountIds names at most 1000 accounts; it named 1001.", refused.Message);
        await Assert.ThrowsAsync<McpRefusalException>(
            () => InvestmentTools.RealizedGains(repo, ledger.LedgerId, accountIds: many));
    }

    // ---- realized_gains ----

    private sealed record GainsWorld(SyntheticLedger Ledger, AccountRow Bank, AccountRow Brokerage, AccountRow Retirement, Guid FundA, Guid FundB);

    /// <summary>A taxable Brokerage and a Retirement Account with no tax status, each with one
    /// sale this year, and a sale dated far ahead in the Brokerage.</summary>
    private async Task<GainsWorld> GainsWorldAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Everyday Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var retirement = await ledger.AddInvestmentAccountAsync("Retirement Account");
        await using (var ctx = Db.NewDbContext())
        {
            await ctx.Accounts.Where(a => a.Id == brokerage.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.TaxStatus, "taxable"));
        }
        var bh = brokerage.HoldingsAccountId!.Value;
        var rh = retirement.HoldingsAccountId!.Value;
        var fundA = await ledger.AddSecurityAsync("Fund A", "FNDA");
        var fundB = await ledger.AddSecurityAsync("Fund B", "FNDB");
        await ledger.AddHoldingAsync(bh, fundA, 0m, 0m);
        await ledger.AddHoldingAsync(bh, fundB, 0m, 0m);
        await ledger.AddHoldingAsync(rh, fundA, 0m, 0m);

        // Brokerage: Fund A held over a year, sold for a long-term gain.
        await ledger.AddInvestmentBuyAsync(brokerage.Id, bh, fundA, 10m, 100m, Noon(2025, 1, 10));
        await ledger.AddInvestmentSellAsync(brokerage.Id, bh, fundA, 10m, 120m, Noon(2026, 3, 12));
        // Retirement Account: Fund A held months, sold for a short-term loss.
        await ledger.AddInvestmentBuyAsync(retirement.Id, rh, fundA, 5m, 50m, Noon(2026, 2, 2));
        await ledger.AddInvestmentSellAsync(retirement.Id, rh, fundA, 5m, 40m, Noon(2026, 6, 15));
        // A sale that has not happened: dated after today.
        await ledger.AddInvestmentBuyAsync(brokerage.Id, bh, fundB, 2m, 100m, Noon(2026, 1, 5));
        await ledger.AddInvestmentSellAsync(brokerage.Id, bh, fundB, 2m, 300m, Noon(2030, 1, 2));
        await ledger.RecomputeHoldingsAsync();
        return new GainsWorld(ledger, bank, brokerage, retirement, fundA, fundB);
    }

    [Fact]
    public async Task Realized_gains_count_each_sale_under_its_brokerages_tax_treatment_with_its_lots()
    {
        var g = await GainsWorldAsync();
        var id = g.Ledger.LedgerId;
        var repo = Investments(g.Ledger.UserId);

        // Every sale but the one dated after today.
        var all = await InvestmentTools.RealizedGains(repo, id);
        Assert.Equal(150m, all.TotalRealizedGain);
        // The treatments among the row's sales, in the filter's order.
        Assert.Equal(["Taxable", "NotSet"], Assert.Single(all.Rows).TaxTreatments!);
        Assert.Null(all.Sales);

        // An account with no tax status is Not set, never taxable.
        var notSet = await InvestmentTools.RealizedGains(repo, id, taxTreatments: ["notSet"]);
        Assert.Equal((-50m, -50m, 0m), (notSet.TotalRealizedGain, notSet.TotalRealizedGainShortTerm, notSet.TotalRealizedGainLongTerm));
        Assert.Equal(["NotSet"], Assert.Single(notSet.Rows).TaxTreatments!);
        var taxable = await InvestmentTools.RealizedGains(repo, id, taxTreatments: ["Taxable", "taxDeferred"]);
        Assert.Equal((200m, 0m, 200m), (taxable.TotalRealizedGain, taxable.TotalRealizedGainShortTerm, taxable.TotalRealizedGainLongTerm));

        // Each sale, newest first, with its brokerage, treatment, term and lots.
        var sales = (await InvestmentTools.RealizedGains(repo, id, includeSales: true)).Sales!;
        Assert.Equal(
            [
                (new DateOnly(2026, 6, 15), g.Retirement.Id, "NotSet", "Short", -50m),
                (new DateOnly(2026, 3, 12), g.Brokerage.Id, "Taxable", "Long", 200m),
            ],
            sales.Select(s => (s.SoldOn, s.AccountId, s.TaxTreatment, s.Term, s.Figures.Gain!.Value)));
        Assert.Equal(
            [(new DateOnly(2026, 2, 2), 5m, 250m, "Short")],
            sales[0].Lots.Select(l => (l.AcquiredOn, l.Quantity, l.Cost!.Value, l.Term)));

        // accountIds, and the old accountId folded in.
        var retirement = await InvestmentTools.RealizedGains(repo, id, accountIds: [g.Retirement.Id]);
        Assert.Equal(-50m, retirement.TotalRealizedGain);
        Assert.Equal(Comparable(retirement), Comparable(await InvestmentTools.RealizedGains(repo, id, accountId: g.Retirement.Id)));

        var unknown = await Assert.ThrowsAsync<McpRefusalException>(
            () => InvestmentTools.RealizedGains(repo, id, taxTreatments: ["roth"]));
        Assert.Equal("Unknown taxTreatments 'roth'. Valid values: taxable, taxDeferred, taxFree, other, notSet.", unknown.Message);
        var bank = await Assert.ThrowsAsync<ReportRequestException>(
            () => InvestmentTools.RealizedGains(repo, id, accountIds: [g.Bank.Id]));
        Assert.Equal(NotBrokerages, bank.Message);
    }

    // ---- investment_income ----

    private async Task CashAsync(HttpClient client, Guid ledgerId, CreateInvestmentTransactionRequest request)
    {
        var response = await client.PostAsJsonAsync($"/api/ledgers/{ledgerId}/investment-transactions", request);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Investment_income_groups_by_the_category_each_payment_was_booked_to()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var retirement = await ledger.AddInvestmentAccountAsync("Retirement Account");
        var dividends = await ledger.AddCategoryAsync("Dividends", "income");
        var interest = await ledger.AddCategoryAsync("Interest", "income");
        var fund = await ledger.AddSecurityAsync("Fund A", "FNDA");
        await using (var factory = new ApiFactory(Db).WithoutDevAuth())
        using (var client = await HoldingsReportSeed.ClientAsync(factory, ledger))
        {
            await CashAsync(client, ledger.LedgerId, new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = brokerage.Id, Action = "dividend_cash", SecurityId = fund, Amount = 30m,
                CategoryAccountId = dividends.Id, PostedAt = Noon(2026, 3, 31),
            });
            await CashAsync(client, ledger.LedgerId, new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = retirement.Id, Action = "dividend_cash", SecurityId = fund, Amount = 20m,
                CategoryAccountId = dividends.Id, PostedAt = Noon(2026, 6, 30),
            });
            await CashAsync(client, ledger.LedgerId, new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = brokerage.Id, Action = "misc", Amount = 5m,
                CategoryAccountId = interest.Id, PostedAt = Noon(2026, 4, 15),
            });
        }
        var repo = Investments(ledger.UserId);

        var byCategory = await InvestmentTools.InvestmentIncome(repo, ledger.LedgerId, groupBy: "category");
        Assert.Equal(
            [(dividends.Id, "Dividends", 50m), (interest.Id, "Interest", 5m)],
            byCategory.Rows.Select(r => (r.GroupId!.Value, r.GroupName, r.Amount!.Value)));
        Assert.Equal(55m, byCategory.Total);

        var retirementOnly = await InvestmentTools.InvestmentIncome(
            repo, ledger.LedgerId, groupBy: "category", accountIds: [retirement.Id]);
        Assert.Equal([(dividends.Id, 20m)], retirementOnly.Rows.Select(r => (r.GroupId!.Value, r.Amount!.Value)));
        Assert.Equal(
            Comparable(retirementOnly),
            Comparable(await InvestmentTools.InvestmentIncome(repo, ledger.LedgerId, accountId: retirement.Id, groupBy: "category")));

        // A payment with no security is "(no security)".
        var bySecurity = await InvestmentTools.InvestmentIncome(repo, ledger.LedgerId);
        Assert.Equal([("Fund A", 50m), ("(no security)", 5m)], bySecurity.Rows.Select(r => (r.GroupName, r.Amount!.Value)));
    }

    // ---- returns, returns_cost_estimate, returns_series ----

    private sealed record ReturnsWorld(SyntheticLedger Ledger, AccountRow Bank, AccountRow A, AccountRow B);

    private async Task<ReturnsWorld> ReturnsWorldAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Everyday Checking");
        var a = await ledger.AddInvestmentAccountAsync("Brokerage");
        var b = await ledger.AddInvestmentAccountAsync("Retirement Account");
        var fund = await ledger.AddSecurityAsync("Fund A", "FNDA");
        await ledger.AddTransactionPairAsync(a.Id, bank.Id, 5_000m, Noon(2026, 1, 5));
        await ledger.AddTransactionPairAsync(b.Id, bank.Id, 3_000m, Noon(2026, 1, 5));
        await ledger.AddInvestmentBuyAsync(a.Id, a.HoldingsAccountId!.Value, fund, 40m, 100m, Noon(2026, 1, 6));
        await ledger.AddInvestmentBuyAsync(b.Id, b.HoldingsAccountId!.Value, fund, 20m, 100m, Noon(2026, 1, 6));
        // Money moved from one brokerage to the other: a flow for each alone, none for the two.
        await ledger.AddTransactionPairAsync(b.Id, a.Id, 500m, Noon(2026, 3, 2));
        await ledger.AddSecurityPriceAsync(fund, 110m, Noon(2026, 5, 1));
        return new ReturnsWorld(ledger, bank, a, b);
    }

    [Fact]
    public async Task The_returns_tools_take_a_group_of_brokerages_as_the_report_does()
    {
        var w = await ReturnsWorldAsync();
        var id = w.Ledger.LedgerId;
        var repo = Investments(w.Ledger.UserId);

        var group = await InvestmentTools.Returns(repo, id, accountIds: [w.A.Id, w.B.Id]);
        Assert.Equal("accounts", group.Scope);
        Assert.Null(group.Accounts);
        Assert.Equal(
            Comparable(await repo.ReturnsAsync(id, [w.A.Id, w.B.Id], null, null, today: null)),
            Comparable(group));
        // The money moved between the two is inside the group: only the bank's came in.
        Assert.Equal(8_000m, group.NetContributions);
        Assert.Equal("account", (await InvestmentTools.Returns(repo, id, accountIds: [w.A.Id])).Scope);
        Assert.Equal("account", (await InvestmentTools.Returns(repo, id, accountId: w.A.Id)).Scope);
        Assert.Equal("ledger", (await InvestmentTools.Returns(repo, id)).Scope);

        Assert.Equal("accounts", (await InvestmentTools.ReturnsCostEstimateTool(repo, id, accountIds: [w.A.Id, w.B.Id])).Scope);
        Assert.Equal("account", (await InvestmentTools.ReturnsCostEstimateTool(repo, id, accountId: w.B.Id)).Scope);

        var series = await InvestmentTools.ReturnsSeries(repo, id, accountIds: [w.A.Id, w.B.Id], showEachAccount: true);
        Assert.Equal(["accounts", "account", "account"], series.Series.Select(s => s.Scope));
        Assert.Equal([w.A.Id, w.B.Id], series.Series[0].AccountIds!);
        Assert.Equal("accounts", series.Summary!.Scope);
        Assert.Equal(series.Series[0].Points[^1].Gain, series.Summary.Gain);
        // Without showEachAccount, the group's line alone.
        Assert.Single((await InvestmentTools.ReturnsSeries(repo, id, accountIds: [w.A.Id, w.B.Id])).Series);
        // The old includeAccounts still adds each brokerage's line beside the ledger's.
        Assert.Equal(
            [("ledger", (Guid?)null), ("account", w.A.Id), ("account", w.B.Id)],
            (await InvestmentTools.ReturnsSeries(repo, id, includeAccounts: true)).Series.Select(s => (s.Scope, s.AccountId)));

        foreach (var refused in new Func<Task>[]
                 {
                     () => InvestmentTools.Returns(repo, id, accountIds: [w.Bank.Id]),
                     () => InvestmentTools.ReturnsCostEstimateTool(repo, id, accountIds: [w.A.Id, w.Bank.Id]),
                     () => InvestmentTools.ReturnsSeries(repo, id, accountIds: [w.A.HoldingsAccountId!.Value]),
                 })
            Assert.Equal(NotBrokerages, (await Assert.ThrowsAsync<ReportRequestException>(refused)).Message);
    }

    // ---- holdings_performance ----

    [Fact]
    public async Task The_holdings_performance_tool_answers_what_the_report_does_for_the_same_settings()
    {
        var w = await ReturnsWorldAsync();
        var id = w.Ledger.LedgerId;
        var repo = Investments(w.Ledger.UserId);
        var fund = (await InvestmentTools.HoldingsPerformance(repo, id)).Holdings.Single().SecurityId;

        // The whole ledger, then a group, one account, and the security asked for.
        var ledger = await InvestmentTools.HoldingsPerformance(repo, id);
        Assert.Equal("ledger", ledger.Scope);
        Assert.Equal(
            Comparable(await repo.HoldingsPerformanceAsync(id, null, null, null, null, ReportTimeBucket.Month, today: null)),
            Comparable(ledger));
        var group = await InvestmentTools.HoldingsPerformance(
            repo, id, interval: "quarter", accountIds: [w.A.Id, w.B.Id], securityIds: [fund]);
        Assert.Equal("accounts", group.Scope);
        Assert.Equal("quarter", group.Interval);
        Assert.Equal(
            Comparable(await repo.HoldingsPerformanceAsync(
                id, [w.A.Id, w.B.Id], [fund], null, null, ReportTimeBucket.Quarter, today: null)),
            Comparable(group));
        Assert.Equal("account", (await InvestmentTools.HoldingsPerformance(repo, id, accountIds: [w.A.Id])).Scope);
        // A security with no activity is no row; the ledger's one holding is the fund.
        var none = await InvestmentTools.HoldingsPerformance(repo, id, securityIds: [Guid.NewGuid()]);
        Assert.Empty(none.Holdings);

        // A benchmark the ledger does not hold is answered, not refused, as the report does.
        var answered = await InvestmentTools.HoldingsPerformance(repo, id, benchmark: "VT");
        Assert.Equal("benchmark_not_in_ledger", answered.Benchmark!.UnavailableReason);

        foreach (var refused in new Func<Task>[]
                 {
                     () => InvestmentTools.HoldingsPerformance(repo, id, accountIds: [w.Bank.Id]),
                     () => InvestmentTools.HoldingsPerformance(repo, id, accountIds: [w.A.Id, w.Bank.Id]),
                     () => InvestmentTools.HoldingsPerformance(repo, id, accountIds: [w.A.HoldingsAccountId!.Value]),
                 })
            Assert.Equal(NotBrokerages, (await Assert.ThrowsAsync<ReportRequestException>(refused)).Message);
        await Assert.ThrowsAsync<McpRefusalException>(() => InvestmentTools.HoldingsPerformance(repo, id, interval: "day"));
        var badSymbol = await Assert.ThrowsAsync<McpRefusalException>(
            () => InvestmentTools.HoldingsPerformance(repo, id, benchmark: "not a symbol!"));
        Assert.Contains(BusinessError.Codes.BenchmarkSymbolInvalid, badSymbol.Message, StringComparison.Ordinal);
    }

    /// <summary>ADR-0127: showInactive defaults to true; false hides an inactive security, as the report does.</summary>
    [Fact]
    public async Task The_holdings_performance_tool_hides_inactive_securities_only_when_asked_to()
    {
        var w = await ReturnsWorldAsync();
        var id = w.Ledger.LedgerId;
        var repo = Investments(w.Ledger.UserId);
        var fund = (await InvestmentTools.HoldingsPerformance(repo, id)).Holdings.Single().SecurityId;

        // Nothing is inactive: false answers exactly what the default does.
        Assert.Equal(
            Comparable(await InvestmentTools.HoldingsPerformance(repo, id)),
            Comparable(await InvestmentTools.HoldingsPerformance(repo, id, showInactive: false)));

        await w.Ledger.SetSecurityActiveAsync(fund, isActive: false);
        Assert.Equal(fund, Assert.Single((await InvestmentTools.HoldingsPerformance(repo, id)).Holdings).SecurityId);
        Assert.Equal(fund, Assert.Single((await InvestmentTools.HoldingsPerformance(repo, id, showInactive: true)).Holdings).SecurityId);
        var hidden = await InvestmentTools.HoldingsPerformance(repo, id, showInactive: false);
        Assert.Empty(hidden.Holdings);
        Assert.Empty(hidden.Series.Holdings);
        // The combined line is the holdings shown: with none, it has no figure, and the answer
        // says how many securities it hid.
        Assert.Null(hidden.Combined.TimeWeightedCumulative);
        Assert.All(hidden.Series.Combined.Values, v => Assert.Null(v));
        Assert.Equal(1, hidden.HiddenInactive);
    }

    [Fact]
    public void The_holdings_performance_description_says_what_a_model_needs_to_read_the_answer()
    {
        var text = ToolDescription(typeof(InvestmentTools), "holdings_performance");
        foreach (var phrase in new[]
                 {
                     "HOLDINGS ONLY", "NET OF FEES", "PAY DATE", "sold in full", "unattributed", "returns_series",
                     "EVERY holding's", "rate_unavailable", "benchmark_not_in_ledger", "600", "'month' | 'quarter' | 'year'", "showInactive",
                 })
            Assert.Contains(phrase, text, StringComparison.Ordinal);
    }

    // ---- loan_schedule ----

    private async Task<Guid> LoanAsync(SyntheticLedger ledger, string name, decimal owed, bool withTerms = true)
    {
        var loan = await ledger.AddAccountAsync(name, "loan", openingBalance: -owed);
        if (!withTerms) return loan.Id;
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

    [Fact]
    public async Task Loan_schedule_is_the_reports_schedule_of_the_loan_named_or_the_first()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Everyday Checking");
        var mortgage = await LoanAsync(ledger, "Home Mortgage", 212_430.55m);
        var car = await LoanAsync(ledger, "Car Loan", 9_000m, withTerms: false);
        await using var db = Db.NewAppDbContextAsUser(ledger.UserId);
        var repo = new LoanScheduleRepository(db, TimeProvider.System);

        var named = await LoanTools.LoanSchedule(repo, ledger.LedgerId, mortgage);
        Assert.Equal(
            Comparable(await repo.ScheduleAsync(new LoanScheduleSpec(ledger.LedgerId, mortgage), today: null)),
            Comparable(named));
        Assert.Equal((LoanScheduleStates.Ok, "Home Mortgage"), (named.State, named.LoanName));
        // Every payment still to come, not a page of them.
        Assert.Equal(named.PaymentsLeft, named.Rows.Count);
        Assert.True(named.Rows.Count > 100);
        Assert.Equal(0m, named.Rows[^1].BalanceAfter);

        // No loan named: the first by name, here one with no terms yet.
        var first = await LoanTools.LoanSchedule(repo, ledger.LedgerId);
        Assert.Equal((LoanScheduleStates.NoTerms, car), (first.State, first.LoanAccountId!.Value));
        Assert.Equal(["Car Loan", "Home Mortgage"], first.Loans.Select(l => l.Name));

        var refused = await Assert.ThrowsAsync<ReportRequestException>(
            () => LoanTools.LoanSchedule(repo, ledger.LedgerId, bank.Id));
        Assert.Equal("loanAccountId is not a loan account of this ledger.", refused.Message);
    }

    // ---- over the wire ----

    private static int _rpcId;

    private static HttpRequestMessage ToolCall(string tool, object arguments) =>
        new(HttpMethod.Post, "/mcp")
        {
            Content = JsonContent.Create(new
            {
                jsonrpc = "2.0",
                id = Interlocked.Increment(ref _rpcId),
                method = "tools/call",
                @params = new { name = tool, arguments },
            }),
        };

    private static JsonElement McpResult(string body)
    {
        var json = body.Split('\n').FirstOrDefault(l => l.StartsWith("data:", StringComparison.Ordinal)) is { } data
            ? data["data:".Length..]
            : body;
        return JsonDocument.Parse(json).RootElement.GetProperty("result").Clone();
    }

    private async Task<HttpClient> McpClientAsync(ApiFactory factory, Guid userId)
    {
        var (token, hash) = McpTokenService.Generate();
        await new McpTokensRepository(Db.NewServiceFactory(), TimeProvider.System)
            .IssueAsync(userId, "reports-pr2", hash, McpScopes.Read, expiresAt: null);

        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("text/event-stream"));
        using var init = await client.PostAsJsonAsync("/mcp", new
        {
            jsonrpc = "2.0",
            id = Interlocked.Increment(ref _rpcId),
            method = "initialize",
            @params = new
            {
                protocolVersion = "2024-11-05",
                capabilities = new { },
                clientInfo = new { name = "coffer-tests", version = "1.0" },
            },
        });
        init.EnsureSuccessStatusCode();
        client.DefaultRequestHeaders.Add("Mcp-Session-Id", init.Headers.GetValues("Mcp-Session-Id").Single());
        using var initialized = await client.PostAsJsonAsync("/mcp", new { jsonrpc = "2.0", method = "notifications/initialized" });
        initialized.EnsureSuccessStatusCode();
        return client;
    }

    private static async Task<JsonElement> CallAsync(HttpClient client, string tool, object arguments)
    {
        using var response = await client.SendAsync(ToolCall(tool, arguments));
        return McpResult(await response.Content.ReadAsStringAsync());
    }

    private static bool IsError(JsonElement result) =>
        result.TryGetProperty("isError", out var isError) && isError.GetBoolean();

    /// <summary>
    /// A report's own refusal (an account that is not a brokerage, an account that is not a
    /// loan) reaches a connected app as an error result in its words, so the model can tell
    /// what to fix; and the new tool is served.
    /// </summary>
    [Fact]
    public async Task A_reports_refusal_reaches_the_client_in_its_words_and_the_loan_tool_is_served()
    {
        var g = await GainsWorldAsync();
        var loan = await LoanAsync(g.Ledger, "Home Mortgage", 212_430.55m);
        await using var factory = new ApiFactory(Db).WithMcpEnabled().WithoutDevAuth();
        using var client = await McpClientAsync(factory, g.Ledger.UserId);
        var id = g.Ledger.LedgerId;

        var schedule = await CallAsync(client, "loan_schedule", new { ledgerId = id, loanAccountId = loan });
        Assert.False(IsError(schedule), schedule.ToString());
        var sales = await CallAsync(client, "realized_gains",
            new { ledgerId = id, accountIds = new[] { g.Brokerage.Id }, taxTreatments = new[] { "taxable" }, includeSales = true });
        Assert.False(IsError(sales), sales.ToString());

        foreach (var (tool, args, text) in new (string, object, string)[]
                 {
                     ("realized_gains", new { ledgerId = id, accountIds = new[] { g.Bank.Id } }, NotBrokerages),
                     ("holdings_snapshot", new { ledgerId = id, accountId = g.Bank.Id }, NotBrokerages),
                     ("returns_series", new { ledgerId = id, accountIds = new[] { g.Brokerage.Id, g.Bank.Id } }, NotBrokerages),
                     ("holdings_performance", new { ledgerId = id, accountIds = new[] { g.Brokerage.Id, g.Bank.Id } }, NotBrokerages),
                     ("loan_schedule", new { ledgerId = id, loanAccountId = g.Bank.Id }, "loanAccountId is not a loan account of this ledger."),
                 })
        {
            var result = await CallAsync(client, tool, args);
            Assert.True(IsError(result), $"{tool} answered: {result}");
            Assert.Equal(text, result.GetProperty("content")[0].GetProperty("text").GetString());
        }
    }

    // ---- what the descriptions tell a model ----

    private static string ToolDescription(Type tools, string name) =>
        tools.GetMethods(BindingFlags.Public | BindingFlags.Static)
            .Single(m => m.GetCustomAttribute<McpServerToolAttribute>()?.Name == name)
            .GetCustomAttribute<DescriptionAttribute>()!.Description;

    [Fact]
    public void The_net_worth_tools_name_the_new_fields_and_the_account_left_out()
    {
        var netWorth = ToolDescription(typeof(AccountsTools), "net_worth");
        Assert.Contains("countsInNetWorth", netWorth, StringComparison.Ordinal);
        var history = ToolDescription(typeof(AccountsTools), "net_worth_history");
        foreach (var field in new[] { "assets", "liabilities", "change", "previous", "excludedAccounts", "countsInNetWorth" })
            Assert.Contains(field, history, StringComparison.Ordinal);
        Assert.Contains("countsInNetWorth", ToolDescription(typeof(AccountsTools), "list_accounts"), StringComparison.Ordinal);
    }

    [Fact]
    public void The_saved_report_tools_name_every_kind()
    {
        string[] kinds =
        [
            "income-and-expenses", "transactions", "returns", "net-worth", "balances", "portfolio", "allocation",
            "gains", "investment-income", "holdings-performance", "loan-schedule",
        ];
        var list = ToolDescription(typeof(SavedReportTools), "list_saved_reports");
        var run = ToolDescription(typeof(SavedReportTools), "run_saved_report");
        foreach (var kind in kinds)
        {
            Assert.Contains($"'{kind}'", list, StringComparison.Ordinal);
            Assert.Contains($"'{kind}'", run, StringComparison.Ordinal);
        }
        // The results each kind's run carries.
        foreach (var field in new[] { "netWorth", "balances", "portfolio", "allocation", "gains", "investmentIncome", "holdingsPerformance", "loanSchedule" })
            Assert.Contains($" {field} ", run, StringComparison.Ordinal);
    }
}
