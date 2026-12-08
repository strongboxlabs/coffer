using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The Transactions report (<c>GET /reports/lines?kind=transactions</c>): real accounts'
/// lines, one for each account a transaction touches, narrowed by kind and the report's
/// filters, in a total order, paged, with money in, money out and net converted.
/// </summary>
/// <remarks>
/// Over <see cref="ReportLinesWorld"/> plus a spend on an adjustment category from Account A
/// on 20 March ("Payee F"). In March and April that is eleven lines: the posting between two
/// categories has no real account's leg and is no line, and the transfer is two.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class ReportLinesTransactionsTests : DatabaseTest
{
    public ReportLinesTransactionsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private ReportingRepository Repo() => new(Db.NewDbContext(), TimeProvider.System);

    private async Task<(ReportLinesWorld World, AccountRow Adjustment)> SeedAsync()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var adjustment = await w.Ledger.AddCategoryAsync("Adjustment A", "adjustment");
        await w.Ledger.AddTransactionPairAsync(adjustment.Id, w.AccountA.Id, 5.00m, ReportLinesWorld.On(3, 20), payee: "Payee F");
        return (w, adjustment);
    }

    private static ReportSpec Spec(ReportLinesWorld w, Func<ReportSpec, ReportSpec>? filtered = null)
    {
        var spec = new ReportSpec { LedgerId = w.Ledger.LedgerId, FromUtc = ReportLinesWorld.From, ToUtc = ReportLinesWorld.To };
        return filtered is null ? spec : filtered(spec);
    }

    private async Task<ReportLinesResult> ListAsync(
        ReportSpec spec, IReadOnlyList<ReportLineKind>? kinds = null, ReportLinesSort sortBy = ReportLinesSort.Date,
        bool descending = true, int offset = 0, int limit = ReportLinesQuery.MaxLimit) =>
        await Repo().LinesAsync(new ReportLinesQuery
        {
            Spec = spec, Kinds = kinds, SortBy = sortBy, Descending = descending, Offset = offset, Limit = limit,
        }, today: null);

    [Fact]
    public async Task Every_real_accounts_line_is_listed_and_a_transfer_once_for_each_account()
    {
        var (w, _) = await SeedAsync();

        var result = await ListAsync(Spec(w));

        Assert.Equal(11, result.Count);
        Assert.Null(result.Total);
        Assert.Equal("USD", result.CurrencyCode);
        Assert.DoesNotContain(result.Lines, l => l.Payee == "Payee C");
        var transfer = result.Lines.Where(l => l.HeaderId == w.TransferHeaderId).OrderBy(l => l.Amount).ToList();
        Assert.Equal(2, transfer.Count);
        Assert.All(transfer, l => Assert.Equal("Transfer", l.Kind));
        Assert.Equal(
            [(w.AccountA.Id, -500.00m, (Guid?)w.AccountB.Id), (w.AccountB.Id, 500.00m, w.AccountA.Id)],
            transfer.Select(l => (l.AccountId, l.Amount, l.CounterpartyAccountId)));
        Assert.Equal(2, transfer.Select(l => l.LegId).Distinct().Count());
    }

    [Fact]
    public async Task A_line_is_its_own_accounts_with_that_registers_memo_tags_and_status()
    {
        var (w, _) = await SeedAsync();
        await using (var db = Db.NewDbContext())
        {
            var leg = await db.TxnLegs.Where(l => l.AccountId == w.AccountA.Id && l.Amount == -10.00m).Select(l => l.Id).SingleAsync();
            db.TxnLegRecon.Add(new TxnLegReconRow
            {
                LegId = leg, LedgerId = w.Ledger.LedgerId, Status = "cleared", ClearedAt = ReportLinesWorld.From,
            });
            await db.SaveChangesAsync();
        }

        var lines = (await ListAsync(Spec(w))).Lines;

        var first = Assert.Single(lines, l => l.Payee == "Payee A");
        Assert.Equal((w.AccountA.Id, "Account A", -10.00m, "USD"), (first.AccountId, first.AccountName, first.Amount, first.CurrencyCode));
        Assert.Equal((w.CategoryA.Id, "Category A"), (first.CounterpartyAccountId!.Value, first.CounterpartyAccountName));
        Assert.Equal("Memo one", first.Memo);
        Assert.Equal(["Tag A"], first.Tags);
        Assert.Equal(("cleared", false, false, "Expense"), (first.Status, first.IsPending, first.IsSplit, first.Kind));

        var euro = Assert.Single(lines, l => l.AccountId == w.AccountC.Id);
        Assert.Equal((-30.00m, "EUR", -37.50m), (euro.Amount, euro.CurrencyCode, euro.ConvertedAmount));
        Assert.All(lines.Where(l => l.HeaderId == w.SplitHeaderId), l => Assert.True(l.IsSplit));
        Assert.Equal("Adjustment", Assert.Single(lines, l => l.Payee == "Payee F").Kind);
        Assert.Equal("Income", Assert.Single(lines, l => l.Amount == 1_000.00m).Kind);
    }

    [Fact]
    public async Task Kinds_keep_what_the_line_paid_and_adjustment_lines_only_without_any()
    {
        var (w, _) = await SeedAsync();

        var expense = await ListAsync(Spec(w), [ReportLineKind.Expense]);
        Assert.Equal(6, expense.Count);
        Assert.All(expense.Lines, l => Assert.Equal("Expense", l.Kind));

        var income = await ListAsync(Spec(w), [ReportLineKind.Income]);
        Assert.Equal([25.00m, 1_000.00m], income.Lines.Select(l => l.Amount).Order());

        var transfer = await ListAsync(Spec(w), [ReportLineKind.Transfer]);
        Assert.Equal([w.TransferHeaderId, w.TransferHeaderId], transfer.Lines.Select(l => l.HeaderId));

        // All three named is not all lines: an adjustment is none of them.
        var three = await ListAsync(Spec(w), [ReportLineKind.Expense, ReportLineKind.Income, ReportLineKind.Transfer]);
        Assert.Equal(10, three.Count);
        Assert.DoesNotContain(three.Lines, l => l.Kind == "Adjustment");
        Assert.Equal(11, (await ListAsync(Spec(w))).Count);
    }

    [Fact]
    public async Task Money_in_money_out_and_net_are_every_lines_converted_not_one_pages()
    {
        var (w, _) = await SeedAsync();

        var page = await ListAsync(Spec(w), limit: 2);

        Assert.Equal(2, page.Lines.Count);
        // In: the transfer's inflow, the refund and both incomes. Out: the spends, the split's
        // two lines, the transfer's outflow, the spend in EUR converted, and the adjustment.
        Assert.Equal(1_540.00m, page.MoneyIn);
        Assert.Equal(-624.84m, page.MoneyOut);
        Assert.Equal(915.16m, page.Net);
        Assert.Null(page.RateUnavailable);
    }

    [Fact]
    public async Task A_missing_rate_withholds_the_side_it_is_on_and_the_net_and_names_itself()
    {
        var (w, _) = await SeedAsync();
        await using (var db = Db.NewDbContext())
        {
            await db.FxRates.Where(r => r.LedgerId == w.Ledger.LedgerId).ExecuteDeleteAsync();
            await db.FxPairCoverage.Where(c => c.LedgerId == w.Ledger.LedgerId).ExecuteDeleteAsync();
        }

        var result = await ListAsync(Spec(w));

        Assert.Equal(1_540.00m, result.MoneyIn);
        Assert.Null(result.MoneyOut);
        Assert.Null(result.Net);
        Assert.Equal([new RateUnavailable("EUR", "USD", new DateOnly(2026, 4, 7))], result.RateUnavailable);
        Assert.Null(Assert.Single(result.Lines, l => l.CurrencyCode == "EUR").ConvertedAmount);
    }

    [Fact]
    public async Task Pages_carry_the_whole_count_and_say_whether_more_follow_and_together_are_the_list()
    {
        var (w, _) = await SeedAsync();

        var whole = await ListAsync(Spec(w));
        var pages = new List<ReportLinesResult>();
        for (var offset = 0; offset < 11; offset += 4) pages.Add(await ListAsync(Spec(w), offset: offset, limit: 4));

        Assert.All(pages, p => Assert.Equal(11, p.Count));
        Assert.Equal([true, true, false], pages.Select(p => p.HasMore));
        Assert.Equal([4, 4, 3], pages.Select(p => p.Lines.Count));
        Assert.Equal(whole.Lines.Select(l => l.LegId), pages.SelectMany(p => p.Lines).Select(l => l.LegId));
        Assert.False(whole.HasMore);
        Assert.Empty((await ListAsync(Spec(w), offset: 11)).Lines);
    }

    [Fact]
    public async Task Each_sort_orders_the_lines_and_ties_break_the_same_way_every_time()
    {
        var (w, _) = await SeedAsync();

        var newest = (await ListAsync(Spec(w))).Lines;
        Assert.Equal(new DateTime(2026, 4, 22, 12, 0, 0, DateTimeKind.Utc), newest[0].PostedAt);
        Assert.True(newest.Zip(newest.Skip(1)).All(p => p.First.PostedAt >= p.Second.PostedAt));
        var oldest = (await ListAsync(Spec(w), descending: false)).Lines;
        Assert.Equal(newest.Select(l => l.PostedAt).Reverse(), oldest.Select(l => l.PostedAt));

        // A transaction's lines keep the order they were entered in, whichever way the dates run.
        Assert.Equal([-20.00m, -40.00m], newest.Where(l => l.HeaderId == w.SplitHeaderId).Select(l => l.Amount));
        Assert.Equal([-20.00m, -40.00m], oldest.Where(l => l.HeaderId == w.SplitHeaderId).Select(l => l.Amount));

        var largest = (await ListAsync(Spec(w), sortBy: ReportLinesSort.Amount)).Lines;
        Assert.Equal(1_000.00m, largest[0].Amount);
        Assert.Equal(-500.00m, largest[^1].Amount);
        Assert.Equal(-500.00m, (await ListAsync(Spec(w), sortBy: ReportLinesSort.Amount, descending: false)).Lines[0].Amount);

        var byPayee = (await ListAsync(Spec(w), sortBy: ReportLinesSort.Payee, descending: false)).Lines;
        var named = byPayee.Select(l => l.Payee).Where(p => p is not null && p.StartsWith("Payee", StringComparison.Ordinal)).ToList();
        Assert.Equal(named.Order(StringComparer.Ordinal), named);
        // Within one payee, newest first.
        Assert.Equal([12.34m, 20.00m, 40.00m], byPayee.Where(l => l.Payee == "Payee B").Select(l => -l.Amount));
        // No payee sorts after every payee going up, and before them going down.
        Assert.Null(byPayee[^1].Payee);
        Assert.Null((await ListAsync(Spec(w), sortBy: ReportLinesSort.Payee)).Lines[0].Payee);

        // The same question twice is the same list.
        Assert.Equal(byPayee.Select(l => l.LegId),
            (await ListAsync(Spec(w), sortBy: ReportLinesSort.Payee, descending: false)).Lines.Select(l => l.LegId));
    }

    [Fact]
    public async Task The_reports_filters_read_each_line_from_its_own_accounts_side()
    {
        var (w, _) = await SeedAsync();

        // The account a line is on.
        var onA = await ListAsync(Spec(w, s => With(s, accountIds: [w.AccountA.Id])));
        Assert.Equal(6, onA.Count);
        Assert.All(onA.Lines, l => Assert.Equal(w.AccountA.Id, l.AccountId));

        // The category on a line's other side, with its subtree (A, A1 and A2).
        var underA = await ListAsync(Spec(w, s => With(s, categoryIds: [w.CategoryA.Id])));
        Assert.Equal([-20.00m, -12.34m, -10.00m, 25.00m], underA.Lines.Select(l => l.Amount).Order());

        // Tags in play on the line's own leg.
        var tagged = await ListAsync(Spec(w, s => With(s, tagIds: [w.TagA])));
        Assert.Equal([-12.34m, -10.00m], tagged.Lines.Select(l => l.Amount).Order());
        // The other eight: the split's Category A1 line carries Tag B.
        Assert.Equal(8, (await ListAsync(Spec(w, s => With(s, untagged: true)))).Count);

        // Text over the payee, and over the account on the other side of a transfer.
        Assert.Equal(2, (await ListAsync(Spec(w, s => With(s, text: "payee t")))).Count);
        Assert.Equal(
            [w.TransferHeaderId],
            (await ListAsync(Spec(w, s => With(s, accountIds: [w.AccountA.Id], text: "account b")))).Lines.Select(l => l.HeaderId));

        // The line's own amount, whatever its sign.
        Assert.Equal(
            [-500.00m, 500.00m, 1_000.00m],
            (await ListAsync(Spec(w, s => With(s, minAmount: 500m)))).Lines.Select(l => l.Amount).Order());

        // No payee, and a payee typed as "(no payee)", apart.
        Assert.Equal(15.00m, Assert.Single((await ListAsync(Spec(w, s => With(s, noPayee: true)))).Lines).Amount);
        Assert.Equal(-30.00m, Assert.Single((await ListAsync(Spec(w, s => With(s, payees: ["(no payee)"])))).Lines).Amount);
    }

    [Fact]
    public async Task Cleared_reads_each_lines_own_leg_and_pending_is_not_cleared()
    {
        var (w, _) = await SeedAsync();
        TxnLegRow spend, euro, cents, transferOut, transferIn;
        await using (var db = Db.NewDbContext())
        {
            async Task<TxnLegRow> LegAsync(Guid accountId, decimal amount) =>
                await db.TxnLegs.AsNoTracking().SingleAsync(l => l.AccountId == accountId && l.Amount == amount);
            spend = await LegAsync(w.AccountA.Id, -10.00m);
            euro = await LegAsync(w.AccountC.Id, -30.00m);
            cents = await LegAsync(w.AccountB.Id, -12.34m);
            transferOut = await LegAsync(w.AccountA.Id, -500.00m);
            transferIn = await LegAsync(w.AccountB.Id, 500.00m);

            // Account A has cleared its spend and its side of the transfer, which Account B
            // has not; Account C is reconciling; Account B's spend with cents is cleared but
            // still pending at the bank.
            db.TxnLegRecon.AddRange(
                Recon(w, spend.Id, "cleared"),
                Recon(w, transferOut.Id, "cleared"),
                Recon(w, euro.Id, "reconciling"),
                Recon(w, cents.Id, "cleared"));
            await db.SaveChangesAsync();
            await db.TxnHeaders.Where(h => h.Id == cents.HeaderId)
                .ExecuteUpdateAsync(s => s.SetProperty(h => h.IsPending, true));
        }

        var cleared = await ListAsync(Spec(w, s => With(s, cleared: ReportCleared.Cleared)));
        var notCleared = await ListAsync(Spec(w, s => With(s, cleared: ReportCleared.NotCleared)));

        // Only the two legs cleared and settled; the transfer's other side is Account B's own.
        Assert.Equal(new[] { spend.Id, transferOut.Id }.Order(), cleared.Lines.Select(l => l.LegId).Order());
        Assert.Equal((0m, -510.00m), (cleared.MoneyIn, cleared.MoneyOut));
        // Everything else: reconciling, pending and uncleared, the transfer's inflow among them.
        Assert.Equal(9, notCleared.Count);
        Assert.Contains(notCleared.Lines, l => l.LegId == transferIn.Id);
        Assert.Contains(notCleared.Lines, l => l.LegId == cents.Id && l.IsPending);
        Assert.Contains(notCleared.Lines, l => l.LegId == euro.Id && l.Status == "reconciling");
        Assert.DoesNotContain(notCleared.Lines, l => l.LegId == spend.Id || l.LegId == transferOut.Id);
        // Every line is a real account's leg, so each is one or the other.
        Assert.Equal((await ListAsync(Spec(w))).Count, cleared.Count + notCleared.Count);
    }

    private static TxnLegReconRow Recon(ReportLinesWorld w, Guid legId, string status) => new()
    {
        LegId = legId,
        LedgerId = w.Ledger.LedgerId,
        Status = status,
        ClearedAt = status == "cleared" ? ReportLinesWorld.From : null,
    };

    [Fact]
    public async Task A_brokerages_holdings_account_has_no_line_and_a_buy_is_one_transfer_line()
    {
        var (w, _) = await SeedAsync();
        var before = await ListAsync(Spec(w));
        var brokerage = await w.Ledger.AddInvestmentAccountAsync("Brokerage A");
        var security = await w.Ledger.AddSecurityAsync("Security A");
        // Funded from Account A, then a buy, whose other leg is on the hidden holdings account.
        var funding = await w.Ledger.AddTransactionPairAsync(brokerage.Id, w.AccountA.Id, 300.00m, ReportLinesWorld.On(3, 14), payee: "Payee T");
        await w.Ledger.AddInvestmentBuyAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, security, 4m, 50m, ReportLinesWorld.On(3, 15));

        var result = await ListAsync(Spec(w));

        Assert.DoesNotContain(result.Lines, l => l.AccountId == brokerage.HoldingsAccountId);
        // The funding pair is a line on each account, the buy one line on the brokerage.
        Assert.Equal(before.Count + 3, result.Count);
        var onBrokerage = result.Lines.Where(l => l.AccountId == brokerage.Id).OrderBy(l => l.Amount).ToList();
        Assert.Equal([-200.00m, 300.00m], onBrokerage.Select(l => l.Amount));
        Assert.All(onBrokerage, l => Assert.Equal("Transfer", l.Kind));
        // The buy's other side is the brokerage's own holdings account, which its register
        // does not name: neither does the line. The funding names the account it came from.
        Assert.Equal(((Guid?)null, (string?)null), (onBrokerage[0].CounterpartyAccountId, onBrokerage[0].CounterpartyAccountName));
        Assert.Equal(w.AccountA.Id, onBrokerage[1].CounterpartyAccountId);
        // Money in gains the funding only; money out the funding and the buy.
        Assert.Equal(before.MoneyIn + 300.00m, result.MoneyIn);
        Assert.Equal(before.MoneyOut - 300.00m - 200.00m, result.MoneyOut);
        // As transfers: the world's transfer, the funding pair and the buy.
        var transfers = await ListAsync(Spec(w), [ReportLineKind.Transfer]);
        Assert.Equal(5, transfers.Count);
        var fundingHeader = await w.Ledger.ResolveHeaderIdAsync(funding.ToTxnId);
        Assert.Equal(2, transfers.Lines.Count(l => l.HeaderId == fundingHeader));
    }

    [Fact]
    public async Task On_the_tax_date_basis_a_line_counts_on_its_implied_tax_date()
    {
        var (w, _) = await SeedAsync();
        await w.Ledger.EditHeaderAsync(w.TransferHeaderId, transactedAt: new DateTime(2026, 5, 2, 0, 0, 0, DateTimeKind.Utc));

        var posted = await ListAsync(Spec(w, s => With(s, dateBasis: ReportDateBasis.Posted)));
        var tax = await ListAsync(Spec(w, s => With(s, dateBasis: ReportDateBasis.Tax)));

        Assert.Equal(11, posted.Count);
        Assert.Equal(9, tax.Count);
        Assert.DoesNotContain(tax.Lines, l => l.HeaderId == w.TransferHeaderId);
        var line = posted.Lines.First(l => l.HeaderId == w.TransferHeaderId);
        Assert.Equal((new DateOnly(2026, 5, 2), new DateOnly(2026, 5, 2)), (line.TransactedAt!.Value, line.TaxDate));
    }

    [Fact]
    public async Task A_comparison_is_inert_so_all_time_lists_every_line_rather_than_refusing()
    {
        var (w, _) = await SeedAsync();
        var allTime = new ReportSpec { LedgerId = w.Ledger.LedgerId, Compare = ReportCompare.PreviousPeriod };

        var result = await ListAsync(allTime);

        // March and April's eleven, and January and February's four.
        Assert.Equal(15, result.Count);
        Assert.Null(result.FromUtc);
        Assert.Null(result.ToUtc);
    }

    private static ReportSpec With(
        ReportSpec spec, IReadOnlyList<Guid>? accountIds = null, IReadOnlyList<Guid>? categoryIds = null,
        IReadOnlyList<string>? payees = null, bool noPayee = false, IReadOnlyList<Guid>? tagIds = null,
        bool untagged = false, decimal? minAmount = null, string? text = null,
        ReportDateBasis dateBasis = ReportDateBasis.Posted, ReportCleared? cleared = null) => new()
    {
        LedgerId = spec.LedgerId,
        FromUtc = spec.FromUtc,
        ToUtc = spec.ToUtc,
        AccountIds = accountIds,
        CategoryIds = categoryIds,
        Payees = payees,
        NoPayee = noPayee,
        TagIds = tagIds,
        Untagged = untagged,
        MinAmount = minAmount,
        Text = text,
        DateBasis = dateBasis,
        Cleared = cleared,
    };
}
