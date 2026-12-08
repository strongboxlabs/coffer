using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The transactions behind a report's figure (<c>GET /reports/lines</c> without a kind):
/// the drill's total is the figure, from the code that computed the cell, and its lines are
/// the postings that figure counted, so they make up the figure.
/// </summary>
/// <remarks>
/// <para>The matrix drills every figure a summary shows (every cell, every row's total,
/// every period's total, the total, Other and its periods, and with a comparison every
/// Previous figure) for every grouping, by no period, by month and by day, flat and rolled
/// up, uncut and cut so that Other holds something, with and without a comparison, over
/// <see cref="ReportLinesWorld"/>, which holds splits, a posting between two categories, a
/// transfer, a refund, a foreign-currency posting, tagged and untagged postings, a
/// transaction with no payee and one whose payee is typed "(no payee)", plus a posting
/// carrying two tags in each window and two lines at a rate finer than four places.</para>
/// <para>An account's figure is in its own currency, so its lines add up to it in it. Every
/// other figure is in the reporting currency, and its lines' converted amounts, each rounded
/// on its own, come to it within the rounding of each (ADR-0114 D15). A Tag report's Total
/// and Other list a posting once for each tag they count it under.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class ReportLinesDrillTests : DatabaseTest
{
    public ReportLinesDrillTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private ReportingRepository Repo() => new(Db.NewDbContext(), TimeProvider.System);

    private static ReportSpec Spec(
        ReportLinesWorld w, ReportGroupBy groupBy, ReportMeasure measure = ReportMeasure.Spending,
        ReportTimeBucket bucket = ReportTimeBucket.None, bool rollup = false, int? topN = null,
        ReportCompare? compare = null) => new()
    {
        LedgerId = w.Ledger.LedgerId,
        Measure = measure,
        GroupBy = groupBy,
        TimeBucket = bucket,
        FromUtc = ReportLinesWorld.From,
        ToUtc = ReportLinesWorld.To,
        Rollup = rollup,
        TopN = topN,
        Compare = compare,
    };

    /// <summary>A cut that leaves something in Other for the grouping, and under rollup by
    /// category keeps a child below a kept parent, whose own postings are then drawn apart.</summary>
    private static int CutFor(ReportGroupBy groupBy) => groupBy switch
    {
        ReportGroupBy.Category or ReportGroupBy.Payee => 3,
        ReportGroupBy.CategoryKind => 1,
        _ => 2,
    };

    public static TheoryData<ReportGroupBy> Groupings() => new(Enum.GetValues<ReportGroupBy>());

    [Theory]
    [MemberData(nameof(Groupings))]
    public async Task Every_figure_drills_to_its_own_figure_and_its_lines_add_up_to_it(ReportGroupBy groupBy)
    {
        var w = await SeedMatrixAsync();

        var drills = 0;
        foreach (var bucket in new[] { ReportTimeBucket.None, ReportTimeBucket.Month, ReportTimeBucket.Day })
        foreach (var rollup in new[] { false, true })
        foreach (var topN in new int?[] { null, CutFor(groupBy) })
        foreach (var compare in new ReportCompare?[] { null, ReportCompare.PreviousPeriod })
        {
            var spec = Spec(w, groupBy, ReportMeasure.Spending, bucket, rollup, topN, compare);
            drills += await AssertEveryFigureDrillsAsync(spec, $"{groupBy} {bucket} rollup={rollup} top={topN} compare={compare}");
        }
        Output.WriteLine($"{drills} figures drilled");
    }

    [Theory]
    [MemberData(nameof(Groupings))]
    public async Task Under_net_every_figure_drills_to_its_own_figure_in_the_reports_sign(ReportGroupBy groupBy)
    {
        var w = await SeedMatrixAsync();

        // Net counts income and expense, each in its own sign: the matrix again, by month.
        foreach (var rollup in new[] { false, true })
        foreach (var topN in new int?[] { null, CutFor(groupBy) })
        foreach (var compare in new ReportCompare?[] { null, ReportCompare.PreviousYear })
        {
            var spec = Spec(w, groupBy, ReportMeasure.Net, ReportTimeBucket.Month, rollup, topN, compare);
            await AssertEveryFigureDrillsAsync(spec, $"{groupBy} Net rollup={rollup} top={topN} compare={compare}");
        }
    }

    /// <summary>Half a unit in the fourth place: the most a conversion rounded to a converted
    /// figure's four places moves it.</summary>
    private const decimal HalfUnit = 0.00005m;

    /// <summary>The world, with a posting carrying two tags in each window and two lines
    /// converted at a rate finer than a converted figure's four places.</summary>
    private async Task<ReportLinesWorld> SeedMatrixAsync()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await w.AddSharedTagsAsync();
        await w.AddAFineRateAsync(Db);
        return w;
    }

    /// <summary>Drills every figure of <paramref name="spec"/>'s summary and holds each drill
    /// to it; returns how many it drilled.</summary>
    private async Task<int> AssertEveryFigureDrillsAsync(ReportSpec spec, string context)
    {
        var summary = await Repo().SummaryAsync(spec, today: null);
        var figures = FiguresOf(summary, spec).ToList();
        Assert.NotEmpty(figures);
        foreach (var (drill, figure, currency) in figures)
        {
            var label = $"{context}: {Describe(drill)}";
            var result = await Repo().LinesAsync(new ReportLinesQuery { Spec = spec, Drill = drill }, today: null);

            Assert.True(result.Total == figure, $"{label}: drill total {result.Total} is not the figure {figure}");
            Assert.True(result.CurrencyCode == currency, $"{label}: currency {result.CurrencyCode}, the figure's is {currency}");
            Assert.True(result.Count == result.Lines.Count && !result.HasMore, $"{label}: {result.Count} lines on one page");
            Assert.Null(result.MoneyIn);

            // The lines are the postings the figure counted. An account's own figure is their
            // own amounts' sum. Any other is in the reporting currency, where each line that
            // converts is rounded on its own and the figure once (ADR-0114 D15), so their
            // converted amounts come to it within half a unit in the fourth place for each
            // of those lines and one for the figure: exactly, when none converts.
            if (figure is { } amount && currency != summary.CurrencyCode)
            {
                var sum = result.Lines.Sum(l => l.Amount);
                Assert.True(sum == amount, $"{label}: lines add up to {sum}, the figure is {amount}");
            }
            else if (figure is { } converted)
            {
                var sum = result.Lines.Sum(l => l.ConvertedAmount
                    ?? throw new InvalidOperationException($"{label}: a line with no converted amount"));
                var converting = result.Lines.Count(l => l.CurrencyCode != summary.CurrencyCode);
                var bound = (converting + 1) * HalfUnit;
                Assert.True(Math.Abs(sum - converted) <= bound,
                    $"{label}: lines add up to {sum}, the figure is {converted}, more than {bound} apart");
            }

            // Every line is in the window the figure covers, and of a kind the measure counts.
            Assert.All(result.Lines, l =>
            {
                var day = l.TaxDate;
                Assert.True(result.FromUtc is not { } f || l.PostedAt >= f, $"{label}: {day} before the window");
                Assert.True(result.ToUtc is not { } t || l.PostedAt < t, $"{label}: {day} after the window");
                Assert.True(spec.Measure == ReportMeasure.Net ? l.Kind is "Expense" or "Income" : l.Kind == "Expense",
                    $"{label}: a line of kind {l.Kind}");
            });
        }
        return figures.Count;
    }

    /// <summary>
    /// Every figure the summary shows, as the drill that names it, with the figure and its
    /// currency: the total, each period's (those with money and the first without), each
    /// group's whole-range total and each of its cells, Other and its periods, and with a
    /// comparison each Previous figure.
    /// </summary>
    private static IEnumerable<(ReportDrill Drill, decimal? Figure, string Currency)> FiguresOf(
        ReportSummaryDto summary, ReportSpec spec)
    {
        var reporting = summary.CurrencyCode;
        yield return (new ReportDrill(), summary.Total, reporting);

        var zeroSeen = false;
        foreach (var period in summary.PeriodTotals)
        {
            if (period.Amount == 0m)
            {
                if (zeroSeen) continue;
                zeroSeen = true;
            }
            yield return (new ReportDrill { Period = period.Period }, period.Amount, reporting);
        }

        foreach (var group in summary.GroupTotals)
        {
            yield return (Naming(spec, group.GroupId, group.GroupName, group.NoPayee, period: null),
                group.Amount, group.CurrencyCode!);
            if (summary.Previous is not null)
                yield return (Naming(spec, group.GroupId, group.GroupName, group.NoPayee, period: null, previous: true),
                    group.Previous, group.CurrencyCode!);
        }

        // A rolled-up parent's own postings, drawn apart under a cut, are no figure the app
        // shows or drills: it leaves those rows out.
        foreach (var row in summary.Rows.Where(r => r.Period is not null && !r.IsDirect))
        {
            var drill = Naming(spec, row.GroupId, row.GroupName, row.NoPayee, row.Period);
            yield return (drill, row.Amount, row.CurrencyCode!);
        }

        if (summary.Rest is { } rest)
        {
            yield return (new ReportDrill { By = ReportDrillBy.Rest }, rest.Total, reporting);
            foreach (var period in rest.ByPeriod ?? [])
                if (period.Amount != 0m)
                    yield return (new ReportDrill { By = ReportDrillBy.Rest, Period = period.Period }, period.Amount, reporting);
            if (summary.Previous is not null)
                yield return (new ReportDrill { By = ReportDrillBy.Rest, Previous = true }, rest.Previous, reporting);
        }

        if (summary.Previous is { } previous)
            yield return (new ReportDrill { Previous = true }, previous.Total, reporting);
    }

    /// <summary>The drill that names a summary's group, as the SPA names it.</summary>
    private static ReportDrill Naming(
        ReportSpec spec, Guid? groupId, string groupName, bool noPayee, string? period,
        bool previous = false) => spec.GroupBy switch
    {
        ReportGroupBy.Payee when noPayee => new() { By = ReportDrillBy.NoPayee, Period = period, Previous = previous },
        ReportGroupBy.Payee => new() { By = ReportDrillBy.Payee, Payee = groupName, Period = period, Previous = previous },
        ReportGroupBy.Tag when groupId is null => new() { By = ReportDrillBy.Untagged, Period = period, Previous = previous },
        ReportGroupBy.CategoryKind => new()
        {
            By = ReportDrillBy.Kind, Kind = Enum.Parse<ReportCategoryKind>(groupName, ignoreCase: true),
            Period = period, Previous = previous,
        },
        _ => new() { By = ReportDrillBy.Group, GroupId = groupId, Period = period, Previous = previous },
    };

    private static string Describe(ReportDrill d) =>
        $"{d.By} {d.GroupId?.ToString() ?? d.Payee ?? d.Kind?.ToString() ?? ""}"
        + $" period={d.Period ?? "all"}{(d.Previous ? " previous" : "")}";

    // ---- what a drill lists ---------------------------------------------------------------

    private async Task<ReportLinesResult> DrillAsync(ReportSpec spec, ReportDrill drill) =>
        await Repo().LinesAsync(new ReportLinesQuery { Spec = spec, Drill = drill }, today: null);

    [Fact]
    public async Task A_posting_between_two_categories_is_listed_with_the_other_category_as_its_account()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        var result = await DrillAsync(
            Spec(w, ReportGroupBy.Category),
            new ReportDrill { By = ReportDrillBy.Group, GroupId = w.CategoryB.Id });

        // Category B: the split's line, the posting against Income A, the spend in EUR.
        Assert.Equal(157.50m, result.Total);
        var between = Assert.Single(result.Lines, l => l.Payee == "Payee C");
        Assert.Equal((w.IncomeA.Id, "Income A"), (between.AccountId, between.AccountName));
        Assert.Equal((w.CategoryB.Id, "Category B"), (between.CounterpartyAccountId!.Value, between.CounterpartyAccountName));
        // No real account paid it, so no reconciliation status is its.
        Assert.Null(between.Status);
        Assert.Equal((80.00m, "USD", 80.00m), (between.Amount, between.CurrencyCode, between.ConvertedAmount));
        Assert.Equal("Expense", between.Kind);
    }

    [Fact]
    public async Task A_splits_lines_are_listed_apart_each_marked_split_and_presented_from_the_account_that_paid()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        var result = await DrillAsync(
            Spec(w, ReportGroupBy.Account),
            new ReportDrill { By = ReportDrillBy.Group, GroupId = w.AccountB.Id });

        var split = result.Lines.Where(l => l.HeaderId == w.SplitHeaderId).OrderBy(l => l.Amount).ToList();
        Assert.Equal([20.00m, 40.00m], split.Select(l => l.Amount));
        Assert.All(split, l => Assert.True(l.IsSplit));
        Assert.All(split, l => Assert.Equal(w.AccountB.Id, l.AccountId));
        Assert.Equal(["Category A/Category A1", "Category B"], split.Select(l => l.CounterpartyAccountName));
        // Each line its own leg on the account that paid, as that register keys it.
        Assert.Equal(2, split.Select(l => l.LegId).Distinct().Count());
        // The tag is the line's own, as the account's register shows it.
        Assert.Equal(["Tag B"], split[0].Tags);
        Assert.Empty(split[1].Tags);
        Assert.Equal("uncleared", split[0].Status);
        Assert.Equal(12.34m, Assert.Single(result.Lines, l => !l.IsSplit).Amount);
    }

    [Fact]
    public async Task A_line_shows_the_memo_tags_and_status_of_the_paying_accounts_register_and_both_tax_dates()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        // Account A has cleared its side; a category's leg is never reconciled.
        await using (var db = Db.NewDbContext())
        {
            var leg = await db.TxnLegs.Where(l => l.AccountId == w.AccountA.Id && l.Amount == -10.00m)
                .Select(l => l.Id).SingleAsync();
            db.TxnLegRecon.Add(new Coffer.Api.Db.Entities.TxnLegReconRow
            {
                LegId = leg, LedgerId = w.Ledger.LedgerId, Status = "cleared", ClearedAt = ReportLinesWorld.From,
            });
            await db.SaveChangesAsync();
        }

        var result = await DrillAsync(
            Spec(w, ReportGroupBy.Payee),
            new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee A" });

        var line = Assert.Single(result.Lines);
        Assert.Equal("Memo one", line.Memo);
        Assert.Equal(["Tag A"], line.Tags);
        Assert.Equal("cleared", line.Status);
        Assert.Equal((w.AccountA.Id, "Account A"), (line.AccountId, line.AccountName));
        // No tax date was entered: the posted day is the one used.
        Assert.Null(line.TransactedAt);
        Assert.Equal(new DateOnly(2026, 3, 2), line.TaxDate);
    }

    [Fact]
    public async Task A_refund_is_negative_and_a_foreign_line_shows_what_the_report_counted()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        var refund = Assert.Single((await DrillAsync(
            Spec(w, ReportGroupBy.Category),
            new ReportDrill { By = ReportDrillBy.Group, GroupId = w.CategoryC.Id })).Lines);
        Assert.Equal((-15.00m, -15.00m), (refund.Amount, refund.ConvertedAmount));

        var foreign = Assert.Single((await DrillAsync(
            Spec(w, ReportGroupBy.Payee),
            new ReportDrill { By = ReportDrillBy.Payee, Payee = "(no payee)" })).Lines);
        Assert.Equal((30.00m, "EUR", 37.50m), (foreign.Amount, foreign.CurrencyCode, foreign.ConvertedAmount));
    }

    [Fact]
    public async Task No_payee_and_a_payee_typed_as_no_payee_are_two_drills()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var spec = Spec(w, ReportGroupBy.Payee);

        var none = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.NoPayee });
        var typed = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Payee, Payee = "(no payee)" });

        Assert.Equal(-15.00m, none.Total);
        Assert.Null(Assert.Single(none.Lines).Payee);
        Assert.Equal(37.50m, typed.Total);
        Assert.Equal("(no payee)", Assert.Single(typed.Lines).Payee);
    }

    [Fact]
    public async Task Under_rollup_a_category_lists_its_subtree_of_the_measures_kinds()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var groupA = new ReportDrill { By = ReportDrillBy.Group, GroupId = w.CategoryA.Id };

        // Spending: A and A1, never the income category under A.
        var spending = await DrillAsync(Spec(w, ReportGroupBy.Category, rollup: true), groupA);
        Assert.Equal(42.34m, spending.Total);
        Assert.Equal(3, spending.Count);
        Assert.DoesNotContain(spending.Lines, l => l.CounterpartyAccountId == w.CategoryA2.Id);

        // Net counts it, in the report's sign: income up, costs down.
        var net = await DrillAsync(Spec(w, ReportGroupBy.Category, ReportMeasure.Net, rollup: true), groupA);
        Assert.Equal(-17.34m, net.Total);
        Assert.Equal(25.00m, Assert.Single(net.Lines, l => l.CounterpartyAccountId == w.CategoryA2.Id).Amount);
    }

    [Fact]
    public async Task Other_lists_exactly_what_the_cut_left_undrawn_in_each_window()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        // By account, cut to two: Income A (the posting between two categories) and Account B
        // are drawn; Account A and Account C are Other.
        var spec = Spec(w, ReportGroupBy.Account, topN: 2, compare: ReportCompare.PreviousPeriod);

        var other = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Rest });
        Assert.Equal(32.50m, other.Total);
        Assert.Equal(
            new[] { w.AccountA.Id, w.AccountA.Id, w.AccountC.Id }.Order(),
            other.Lines.Select(l => l.AccountId).Order());

        // The previous window by the same cut: Account A's spend and Account C's, in EUR.
        var earlier = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Rest, Previous = true });
        Assert.Equal(17.00m, earlier.Total);
        Assert.Equal(new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), earlier.FromUtc);
        Assert.Equal(ReportLinesWorld.From, earlier.ToUtc);
        Assert.Equal(new[] { w.AccountA.Id, w.AccountC.Id }.Order(), earlier.Lines.Select(l => l.AccountId).Order());
    }

    [Fact]
    public async Task A_tag_reports_total_and_other_list_a_posting_once_for_each_tag_they_count_it_under()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var shared = await w.AddSharedTagsAsync();
        // Cut to two: "(untagged)" and Tag A are drawn, Tag B and Tag C are Other.
        var spec = Spec(w, ReportGroupBy.Tag, topN: 2, compare: ReportCompare.PreviousPeriod);
        var summary = await Repo().SummaryAsync(spec, today: null);

        // The Total counts the March spend under Tag B and under Tag C: two lines, each
        // naming its tag, in the tags' order.
        var total = await DrillAsync(spec, new ReportDrill());
        Assert.Equal(summary.Total, total.Total);
        Assert.Equal(total.Total, total.Lines.Sum(l => l.ConvertedAmount));
        Assert.Equal(total.Lines.Count, total.Count);
        Assert.Equal(
            [("Tag B", w.TagB), ("Tag C", shared.TagC)],
            total.Lines.Where(l => l.HeaderId == shared.HeaderId).Select(l => (l.CountedTag!.Name, l.CountedTag.Id)));
        // Every tagged line names a tag it carries; an untagged one names none.
        Assert.All(total.Lines, l => Assert.Equal(l.Tags.Count == 0, l.CountedTag is null));
        Assert.All(total.Lines.Where(l => l.CountedTag is not null), l => Assert.Contains(l.CountedTag!.Name, l.Tags));

        // Other holds both of its tags, so it lists it twice too, and nothing under Tag A.
        var other = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Rest });
        Assert.Equal(summary.Rest!.Total, other.Total);
        Assert.Equal(other.Total, other.Lines.Sum(l => l.ConvertedAmount));
        Assert.Equal(other.Lines.Count, other.Count);
        Assert.Equal(
            ["Tag B", "Tag C"],
            other.Lines.Where(l => l.HeaderId == shared.HeaderId).Select(l => l.CountedTag!.Name));
        Assert.DoesNotContain(other.Lines, l => l.CountedTag is { } t && t.Id == w.TagA);

        // February's carries Tag A, which the cut draws, and Tag B, which it folds: the
        // previous Total lists it under both, the previous Other under Tag B only.
        var earlierTotal = await DrillAsync(spec, new ReportDrill { Previous = true });
        Assert.Equal(summary.Previous!.Total, earlierTotal.Total);
        Assert.Equal(earlierTotal.Total, earlierTotal.Lines.Sum(l => l.ConvertedAmount));
        Assert.Equal(
            ["Tag A", "Tag B"],
            earlierTotal.Lines.Where(l => l.HeaderId == shared.EarlierHeaderId).Select(l => l.CountedTag!.Name));
        var earlierOther = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Rest, Previous = true });
        Assert.Equal(summary.Rest.Previous, earlierOther.Total);
        Assert.Equal(earlierOther.Total, earlierOther.Lines.Sum(l => l.ConvertedAmount));
        Assert.Equal(
            "Tag B", Assert.Single(earlierOther.Lines, l => l.HeaderId == shared.EarlierHeaderId).CountedTag!.Name);

        // One tag's own figure counts the posting once, and lists it once, naming no tag.
        var tagC = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Group, GroupId = shared.TagC });
        Assert.Null(Assert.Single(tagC.Lines, l => l.HeaderId == shared.HeaderId).CountedTag);
        // Nor does any other grouping's Total.
        var byCategory = await DrillAsync(Spec(w, ReportGroupBy.Category), new ReportDrill());
        Assert.Single(byCategory.Lines, l => l.HeaderId == shared.HeaderId);
        Assert.All(byCategory.Lines, l => Assert.Null(l.CountedTag));
    }

    [Fact]
    public async Task A_posting_listed_under_two_tags_pages_as_two_lines()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var shared = await w.AddSharedTagsAsync();
        var spec = Spec(w, ReportGroupBy.Tag);
        var whole = await DrillAsync(spec, new ReportDrill());

        // A page that ends between the posting's two lines.
        var first = whole.Lines.ToList().FindIndex(l => l.HeaderId == shared.HeaderId);
        Assert.True(first >= 0, "the posting is listed");
        var query = new ReportLinesQuery { Spec = spec, Drill = new ReportDrill(), Limit = first + 1 };
        var page1 = await Repo().LinesAsync(query, today: null);
        var page2 = await Repo().LinesAsync(new ReportLinesQuery
        {
            Spec = spec, Drill = new ReportDrill(), Offset = first + 1, Limit = ReportLinesQuery.MaxLimit,
        }, today: null);

        Assert.Equal((shared.HeaderId, "Tag B"), (page1.Lines[^1].HeaderId, page1.Lines[^1].CountedTag?.Name));
        Assert.Equal((shared.HeaderId, "Tag C"), (page2.Lines[0].HeaderId, page2.Lines[0].CountedTag?.Name));
        Assert.Equal((whole.Count, whole.Count), (page1.Count, page2.Count));
        Assert.True(page1.HasMore);
        Assert.False(page2.HasMore);
        // The pages together are the list, each line once.
        Assert.Equal(
            whole.Lines.Select(l => (l.LegId, l.CountedTag?.Id)),
            page1.Lines.Concat(page2.Lines).Select(l => (l.LegId, l.CountedTag?.Id)));
        Assert.Equal(whole.Count, whole.Lines.Select(l => (l.LegId, l.CountedTag?.Id)).Distinct().Count());
    }

    [Fact]
    public async Task Each_line_converts_on_its_own_so_its_amount_can_differ_from_the_figure_in_the_fourth_place()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await w.AddAFineRateAsync(Db);

        var result = await DrillAsync(
            Spec(w, ReportGroupBy.Payee), new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee H" });

        // The figure converts the day's sum and rounds it once; each line converts its own
        // amount and rounds that, so the two lines come to one unit more in the fourth place.
        Assert.Equal(ConvertedTotal.Round(2.00m * ReportLinesWorld.PoundRate), result.Total);
        Assert.Equal(2, result.Count);
        Assert.All(result.Lines, l => Assert.Equal(ConvertedTotal.Round(1.00m * ReportLinesWorld.PoundRate), l.ConvertedAmount));
        Assert.Equal(0.0001m, result.Lines.Sum(l => l.ConvertedAmount!.Value) - result.Total!.Value);
    }

    [Fact]
    public async Task A_period_is_cut_to_the_window_and_a_previous_only_group_has_nothing_now()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var spec = Spec(w, ReportGroupBy.Payee, bucket: ReportTimeBucket.Month, compare: ReportCompare.PreviousPeriod);

        var april = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee B", Period = "2026-04" });
        Assert.Equal(12.34m, april.Total);
        Assert.Equal((new DateTime(2026, 4, 1, 0, 0, 0, DateTimeKind.Utc), ReportLinesWorld.To), (april.FromUtc, april.ToUtc));

        // Payee E spent only in February: nothing now, its one spend before.
        var now = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee E" });
        Assert.Equal((0m, 0), (now.Total, now.Count));
        var before = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee E", Previous = true });
        Assert.Equal(3.00m, before.Total);
        Assert.Equal("Payee E", Assert.Single(before.Lines).Payee);
    }

    [Fact]
    public async Task On_the_tax_date_basis_a_line_says_the_date_entered_and_counts_on_it()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        // Payee A's March spending, entered with a tax date in April.
        var headerId = Assert.Single((await DrillAsync(Spec(w, ReportGroupBy.Payee),
            new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee A" })).Lines).HeaderId;
        await w.Ledger.EditHeaderAsync(headerId, transactedAt: ReportLinesWorld.On(4, 30));

        var spec = new ReportSpec
        {
            LedgerId = w.Ledger.LedgerId, GroupBy = ReportGroupBy.Payee, TimeBucket = ReportTimeBucket.Month,
            FromUtc = ReportLinesWorld.From, ToUtc = ReportLinesWorld.To, DateBasis = ReportDateBasis.Tax,
        };
        var april = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee A", Period = "2026-04" });

        var line = Assert.Single(april.Lines);
        Assert.Equal(10.00m, april.Total);
        Assert.Equal((new DateOnly(2026, 4, 30), new DateOnly(2026, 4, 30)), (line.TransactedAt!.Value, line.TaxDate));
        Assert.Equal(new DateTime(2026, 3, 2, 12, 0, 0, DateTimeKind.Utc), line.PostedAt);
        var march = await DrillAsync(spec, new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee A", Period = "2026-03" });
        Assert.Equal((0m, 0), (march.Total, march.Count));
    }

    [Fact]
    public async Task Filters_narrow_the_drill_as_they_narrow_the_figure()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var spec = new ReportSpec
        {
            LedgerId = w.Ledger.LedgerId, GroupBy = ReportGroupBy.Category,
            FromUtc = ReportLinesWorld.From, ToUtc = ReportLinesWorld.To,
            AccountIds = [w.AccountB.Id], Text = "payee b",
        };

        var summary = await Repo().SummaryAsync(spec, today: null);
        var result = await DrillAsync(spec, new ReportDrill());

        Assert.Equal(summary.Total, result.Total);
        Assert.Equal(72.34m, result.Total);
        Assert.All(result.Lines, l => Assert.Equal(w.AccountB.Id, l.AccountId));
    }

    [Fact]
    public async Task A_missing_rate_withholds_the_figure_and_names_the_rate_while_the_lines_still_list()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        // The ledger has no EUR rate at all.
        await using (var db = Db.NewDbContext())
        {
            await db.FxRates.Where(r => r.LedgerId == w.Ledger.LedgerId).ExecuteDeleteAsync();
            await db.FxPairCoverage.Where(c => c.LedgerId == w.Ledger.LedgerId).ExecuteDeleteAsync();
        }

        var result = await DrillAsync(
            Spec(w, ReportGroupBy.Category),
            new ReportDrill { By = ReportDrillBy.Group, GroupId = w.CategoryB.Id });

        Assert.Null(result.Total);
        Assert.Equal([new RateUnavailable("EUR", "USD", new DateOnly(2026, 4, 7))], result.RateUnavailable);
        var foreign = Assert.Single(result.Lines, l => l.CurrencyCode == "EUR");
        Assert.Equal((30.00m, (decimal?)null), (foreign.Amount, foreign.ConvertedAmount));
        Assert.Equal(3, result.Count);
    }

    // ---- what a drill refuses ----------------------------------------------------------------

    public static TheoryData<ReportGroupBy, string> Refusals() => new()
    {
        { ReportGroupBy.Payee, "group" },
        { ReportGroupBy.Category, "payee" },
        { ReportGroupBy.Category, "untagged" },
        { ReportGroupBy.Category, "kind" },
        { ReportGroupBy.Category, "rest" },
        { ReportGroupBy.Category, "period" },
        { ReportGroupBy.Category, "previous" },
    };

    [Theory]
    [MemberData(nameof(Refusals))]
    public async Task A_drill_that_names_no_figure_of_its_summary_is_refused(ReportGroupBy groupBy, string what)
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var drill = what switch
        {
            "group" => new ReportDrill { By = ReportDrillBy.Group, GroupId = w.CategoryA.Id },
            "payee" => new ReportDrill { By = ReportDrillBy.Payee, Payee = "Payee A" },
            "untagged" => new ReportDrill { By = ReportDrillBy.Untagged },
            "kind" => new ReportDrill { By = ReportDrillBy.Kind, Kind = ReportCategoryKind.Expense },
            "rest" => new ReportDrill { By = ReportDrillBy.Rest },
            "period" => new ReportDrill { Period = "2026-03" },
            _ => new ReportDrill { Previous = true },
        };

        await Assert.ThrowsAsync<ReportRequestException>(() => DrillAsync(Spec(w, groupBy), drill));
    }

    [Theory]
    [InlineData(ReportTimeBucket.Month, "2026-3")]
    [InlineData(ReportTimeBucket.Month, "2026-Q1")]
    [InlineData(ReportTimeBucket.Quarter, "2026-Q5")]
    [InlineData(ReportTimeBucket.Day, "2026-02-30")]
    [InlineData(ReportTimeBucket.Year, "26")]
    public async Task A_period_not_spelled_as_the_summary_labels_it_is_refused(ReportTimeBucket bucket, string label)
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        var refused = await Assert.ThrowsAsync<ReportRequestException>(() =>
            DrillAsync(Spec(w, ReportGroupBy.Category, bucket: bucket), new ReportDrill { Period = label }));
        Assert.Contains(label, refused.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(ReportTimeBucket.Quarter, "2026-Q2", 34.84, "2026-04-01", "2026-05-01")]
    [InlineData(ReportTimeBucket.Year, "2026", 184.84, "2026-03-01", "2026-05-01")]
    [InlineData(ReportTimeBucket.Day, "2026-03-05", 60.00, "2026-03-05", "2026-03-06")]
    public async Task Each_period_spelling_drills_its_own_cell_cut_to_the_window(
        ReportTimeBucket bucket, string label, double total, string from, string to)
    {
        var w = await ReportLinesWorld.SeedAsync(Db);

        var result = await DrillAsync(Spec(w, ReportGroupBy.Category, bucket: bucket), new ReportDrill { Period = label });

        // The quarter and the year reach past the window; the cell holds only what is inside it.
        Assert.Equal((decimal)total, result.Total);
        Assert.Equal(Midnight(from), result.FromUtc);
        Assert.Equal(Midnight(to), result.ToUtc);
        Assert.Equal(result.Total, result.Lines.Sum(l => l.ConvertedAmount));
    }

    private static DateTime Midnight(string day) =>
        DateOnly.ParseExact(day, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)
            .ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
}
