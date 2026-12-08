using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// A summary compared with the window before it (ADR-0104 D4 and D5): the previous window's
/// total and each group's figure there, read through the same aggregation and filters as
/// the window itself, and the change between them.
/// </summary>
/// <remarks>
/// <para><see cref="Coffer.Api.Tests.Unit.ReportSpecPreviousWindowTests"/> proves where the
/// previous window lies; these prove the summary reads it. Groups are matched across the
/// two windows by key, so a group with money in only one of them is still one group: new
/// in this window, or here at zero with its previous figure.</para>
/// <para>Where a test is about which postings a window holds, they sit half an hour inside
/// or outside its bounds and their amounts are powers of two, so a total names the
/// postings it holds.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class ReportComparisonTests : DatabaseTest
{
    public ReportComparisonTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime September = new(2026, 9, 15, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime October = new(2026, 10, 15, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime OctoberStart = new(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime NovemberStart = new(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc);

    private static DateTime Utc(string day) =>
        DateOnly.Parse(day, CultureInfo.InvariantCulture).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);

    private static DateTime At(string day, int hour, int minute) => Utc(day).AddHours(hour).AddMinutes(minute);

    private ReportingRepository Reporting() => new(Db.NewDbContext(), TimeProvider.System);

    /// <summary>October, compared as asked, by month.</summary>
    private Task<ReportResult> OctoberAsync(
        Guid ledgerId, ReportGroupBy groupBy = ReportGroupBy.Category, bool rollup = false, int? topN = null,
        ReportCompare compare = ReportCompare.PreviousPeriod) =>
        Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = ledgerId,
            Measure = ReportMeasure.Spending,
            TimeBucket = ReportTimeBucket.Month,
            GroupBy = groupBy,
            FromUtc = OctoberStart,
            ToUtc = NovemberStart,
            Rollup = rollup,
            TopN = topN,
            Compare = compare,
        });

    private static ReportGroupTotal Group(ReportResult result, AccountRow category) =>
        Assert.Single(result.GroupTotals!, g => g.GroupId == category.Id);

    private sealed record FourCategories(
        SyntheticLedger Ledger, AccountRow First, AccountRow Second, AccountRow Gone, AccountRow Arrived);

    /// <summary>
    /// September and October each hold one spend on Category A (more in October) and on
    /// Category B (the same in both). Category C had money only in September, Category D only
    /// in October.
    /// </summary>
    private async Task<FourCategories> SeedFourAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var first = await ledger.AddCategoryAsync("Category A");
        var second = await ledger.AddCategoryAsync("Category B");
        var gone = await ledger.AddCategoryAsync("Category C");
        var arrived = await ledger.AddCategoryAsync("Category D");
        await ledger.AddTransactionPairAsync(first.Id, bank.Id, 100m, September);
        await ledger.AddTransactionPairAsync(second.Id, bank.Id, 50m, September);
        await ledger.AddTransactionPairAsync(gone.Id, bank.Id, 30m, September);
        await ledger.AddTransactionPairAsync(first.Id, bank.Id, 150m, October);
        await ledger.AddTransactionPairAsync(second.Id, bank.Id, 50m, October);
        await ledger.AddTransactionPairAsync(arrived.Id, bank.Id, 20m, October);
        return new FourCategories(ledger, first, second, gone, arrived);
    }

    [Fact]
    public async Task Each_group_carries_its_previous_figure_and_the_change()
    {
        var seed = await SeedFourAsync();

        var result = await OctoberAsync(seed.Ledger.LedgerId);

        // The whole month before, and its total on the same footing as the total.
        var previous = Assert.IsType<ReportPrevious>(result.Previous);
        Assert.Equal((Utc("2026-09-01"), Utc("2026-10-01")), (previous.FromUtc, previous.ToUtc));
        Assert.Equal(220m, result.Total);
        Assert.Equal(180m, previous.Total);
        Assert.Equal(40m, previous.Change);
        // The change as a share of the previous total, to one decimal.
        Assert.Equal(22.2m, previous.ChangePercent);
        Assert.Null(previous.RateUnavailable);

        var first = Group(result, seed.First);
        Assert.Equal((150m, 100m, 50m, 50.0m, false), (first.Amount, first.Previous, first.Change, first.ChangePercent, first.IsNew));
        var second = Group(result, seed.Second);
        Assert.Equal((50m, 50m, 0m, 0m, false), (second.Amount, second.Previous, second.Change, second.ChangePercent, second.IsNew));

        // Nothing before: new, with no percentage of nothing.
        var arrived = Group(result, seed.Arrived);
        Assert.Equal((20m, 0m, 20m, (decimal?)null, true), (arrived.Amount, arrived.Previous, arrived.Change, arrived.ChangePercent, arrived.IsNew));

        // Money only before: a group at zero with its previous figure, and no rows.
        var gone = Group(result, seed.Gone);
        Assert.Equal((0m, 30m, -30m, -100m, false), (gone.Amount, gone.Previous, gone.Change, gone.ChangePercent, gone.IsNew));
        Assert.Equal(["Category C"], gone.GroupPath);
        Assert.DoesNotContain(result.Rows, r => r.GroupId == seed.Gone.Id);

        // Ranked on this window, so the group with nothing in it comes last.
        Assert.Equal(
            [seed.First.Id, seed.Second.Id, seed.Arrived.Id, seed.Gone.Id],
            result.GroupTotals!.Select(g => g.GroupId!.Value).ToArray());
    }

    [Fact]
    public async Task A_change_from_a_negative_figure_is_a_percentage_of_its_size()
    {
        // September was a refund on Category A, October a smaller spend: a rise, counted as a
        // percentage of the size of the figure it rose from, so positive, not negative.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        await ledger.AddTransactionPairAsync(bank.Id, category.Id, 20m, September);
        await ledger.AddTransactionPairAsync(category.Id, bank.Id, 10m, October);

        var result = await OctoberAsync(ledger.LedgerId);

        var group = Group(result, category);
        Assert.Equal((10m, -20m, 30m, 150.0m), (group.Amount, group.Previous, group.Change, group.ChangePercent));
        Assert.Equal((-20m, 30m, 150.0m), (result.Previous!.Total, result.Previous.Change, result.Previous.ChangePercent));
    }

    [Fact]
    public async Task Without_a_comparison_no_previous_figure_is_set()
    {
        var seed = await SeedFourAsync();

        var result = await Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = seed.Ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            TimeBucket = ReportTimeBucket.Month,
            FromUtc = OctoberStart,
            ToUtc = NovemberStart,
            TopN = 1,
        });

        Assert.Null(result.Previous);
        Assert.All(result.GroupTotals!, g => Assert.Equal(
            ((decimal?)null, (decimal?)null, (decimal?)null, false), (g.Previous, g.Change, g.ChangePercent, g.IsNew)));
        Assert.DoesNotContain(result.GroupTotals!, g => g.GroupId == seed.Gone.Id);
        var rest = Assert.IsType<ReportRest>(result.Rest);
        Assert.Equal(((decimal?)null, (decimal?)null, (decimal?)null), (rest.Previous, rest.Change, rest.ChangePercent));
    }

    [Fact]
    public async Task Under_rollup_a_parents_previous_figure_is_its_subtrees()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var parent = await ledger.AddCategoryAsync("Category A");
        var kept = await ledger.AddCategoryAsync("Category A1", parentId: parent.Id);
        var gone = await ledger.AddCategoryAsync("Category A2", parentId: parent.Id);
        // September: a spend on the parent itself, on A1 and on A2. October: one on A1 only.
        await ledger.AddTransactionPairAsync(parent.Id, bank.Id, 10m, September);
        await ledger.AddTransactionPairAsync(kept.Id, bank.Id, 40m, September);
        await ledger.AddTransactionPairAsync(gone.Id, bank.Id, 5m, September);
        await ledger.AddTransactionPairAsync(kept.Id, bank.Id, 60m, October);

        var result = await OctoberAsync(ledger.LedgerId, rollup: true);

        var rolled = Group(result, parent);
        Assert.Equal((60m, 55m, 5m, 9.1m), (rolled.Amount, rolled.Previous, rolled.Change, rolled.ChangePercent));
        var child = Group(result, kept);
        Assert.Equal((60m, 40m, 20m, 50.0m), (child.Amount, child.Previous, child.Change, child.ChangePercent));
        var previousOnly = Group(result, gone);
        Assert.Equal((0m, 5m, -5m, -100m), (previousOnly.Amount, previousOnly.Previous, previousOnly.Change, previousOnly.ChangePercent));
        Assert.Equal(["Category A", "Category A2"], previousOnly.GroupPath);
        // The total is the postings', not the subtotals'.
        Assert.Equal(55m, result.Previous!.Total);
    }

    [Fact]
    public async Task With_a_cut_the_rest_holds_the_previous_money_of_every_group_it_does_not_keep()
    {
        var seed = await SeedFourAsync();

        // Keeping Category A: the rest is B and D in October, and B and C in September.
        var result = await OctoberAsync(seed.Ledger.LedgerId, topN: 1);

        var rest = Assert.IsType<ReportRest>(result.Rest);
        Assert.Equal((2, 70m), (rest.Count, rest.Total));
        Assert.Equal((80m, -10m, -12.5m), (rest.Previous, rest.Change, rest.ChangePercent));
        // The kept group's previous figure and the rest's make the previous total.
        Assert.Equal(result.Previous!.Total, Group(result, seed.First).Previous + rest.Previous);

        // C had money only in September and the cut folds it: its money is the rest's, and
        // it is no group total of its own, so no figure counts it twice.
        Assert.DoesNotContain(result.GroupTotals!, g => g.GroupId == seed.Gone.Id);

        // A cut wider than every group keeps C too: it ranks after every group with money
        // this month, and the cut has room. Its September money is its own, beside the
        // groups it is listed with, and nothing is in the rest.
        var wide = await OctoberAsync(seed.Ledger.LedgerId, topN: 10);
        var wideRest = Assert.IsType<ReportRest>(wide.Rest);
        Assert.Equal((0, 0m, 0m, 0m, (decimal?)null), (wideRest.Count, wideRest.Total, wideRest.Previous, wideRest.Change, wideRest.ChangePercent));
        Assert.DoesNotContain(wide.Rows, r => r.GroupId == seed.Gone.Id);
        var gone = Group(wide, seed.Gone);
        Assert.Equal((0m, 30m, true), (gone.Amount, gone.Previous, gone.PreviousOnly));
        Assert.Equal(wide.Previous!.Total, wide.GroupTotals!.Sum(g => g.Previous) + wideRest.Previous);
    }

    [Theory]
    // Three groups have money in October: a cut of three keeps them and folds C.
    [InlineData(3, false)]
    // A cut of four has room for C, which ranks after all three.
    [InlineData(4, true)]
    public async Task A_group_with_money_only_before_is_kept_when_the_cut_has_room_after_every_group_with_money_now(
        int topN, bool kept)
    {
        var seed = await SeedFourAsync();

        var result = await OctoberAsync(seed.Ledger.LedgerId, topN: topN);

        var rest = Assert.IsType<ReportRest>(result.Rest);
        Assert.Equal(0, rest.Count);
        Assert.Equal(kept ? 0m : 30m, rest.Previous);
        Assert.Equal(kept, result.GroupTotals!.Any(g => g.GroupId == seed.Gone.Id));
        // Every group listed, and the rest, make the previous total either way.
        Assert.Equal(result.Previous!.Total, result.GroupTotals!.Sum(g => g.Previous) + rest.Previous);
        // Only the group with no money now is marked so; one listed with money is not.
        Assert.All(result.GroupTotals!, g => Assert.Equal(g.GroupId == seed.Gone.Id, g.PreviousOnly));
    }

    [Fact]
    public async Task Without_a_cut_a_group_with_money_only_before_is_marked_and_listed()
    {
        var seed = await SeedFourAsync();

        var result = await OctoberAsync(seed.Ledger.LedgerId);

        Assert.True(Group(result, seed.Gone).PreviousOnly);
        Assert.False(Group(result, seed.Arrived).PreviousOnly);
        Assert.False(Group(result, seed.First).PreviousOnly);
    }

    [Fact]
    public async Task Under_rollup_the_cut_drawn_on_this_window_decides_what_is_in_the_rest_of_the_previous_one()
    {
        // Category P with children P1 and P2, and Category Q. October: a spend on P itself,
        // a large one on P1, and one each on P2 and Q. September: one on P itself, on P2 and
        // on Q, and nothing on P1.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var parent = await ledger.AddCategoryAsync("Category P");
        var big = await ledger.AddCategoryAsync("Category P1", parentId: parent.Id);
        var small = await ledger.AddCategoryAsync("Category P2", parentId: parent.Id);
        var other = await ledger.AddCategoryAsync("Category Q");
        await ledger.AddTransactionPairAsync(parent.Id, bank.Id, 5m, October);
        await ledger.AddTransactionPairAsync(big.Id, bank.Id, 100m, October);
        await ledger.AddTransactionPairAsync(small.Id, bank.Id, 10m, October);
        await ledger.AddTransactionPairAsync(other.Id, bank.Id, 30m, October);
        await ledger.AddTransactionPairAsync(parent.Id, bank.Id, 3m, September);
        await ledger.AddTransactionPairAsync(small.Id, bank.Id, 20m, September);
        await ledger.AddTransactionPairAsync(other.Id, bank.Id, 40m, September);

        // Two kept: P (its subtree) and P1. P1 lies below P, so P draws only its own
        // postings, and P2 is in the rest with Q. September has no P1, but the cut is
        // October's: P2's September money is the rest's there too, not drawn by P.
        var result = await OctoberAsync(ledger.LedgerId, rollup: true, topN: 2);

        var rest = Assert.IsType<ReportRest>(result.Rest);
        Assert.Equal((2, 40m, 60m), (rest.Count, rest.Total, rest.Previous));
        Assert.Equal(23m, Group(result, parent).Previous);
        var keptChild = Group(result, big);
        Assert.Equal((100m, 0m, true), (keptChild.Amount, keptChild.Previous, keptChild.IsNew));
        // What October draws for P (its own postings) and P1, with the rest, is September's total.
        Assert.Equal(63m, result.Previous!.Total);
        Assert.Equal(result.Previous.Total, 3m + keptChild.Previous + rest.Previous);

        // One kept: P, drawn whole, holds P2 in both months; only Q is the rest.
        var one = await OctoberAsync(ledger.LedgerId, rollup: true, topN: 1);
        var oneRest = Assert.IsType<ReportRest>(one.Rest);
        Assert.Equal((1, 30m, 40m), (oneRest.Count, oneRest.Total, oneRest.Previous));
        Assert.Equal(one.Previous!.Total, Group(one, parent).Previous + oneRest.Previous);
    }

    private async Task<SyntheticLedger> SeedPowersAsync(IEnumerable<(DateTime At, decimal Amount)> postings)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        foreach (var (at, amount) in postings)
            await ledger.AddTransactionPairAsync(category.Id, bank.Id, amount, at);
        return ledger;
    }

    [Theory]
    // Quarter to date on 25 November against 1 July to 25 August.
    [InlineData(ReportWindowUnit.Quarter, "2026-11-25", "2026-07-01", "2026-08-26", 512 + 1024, 64 + 128)]
    // Month to date on 30 March against all of February, which has no 29th or 30th.
    [InlineData(ReportWindowUnit.Month, "2026-03-30", "2026-02-01", "2026-03-01", 4 + 8, 1 + 2)]
    // Month to date on 25 November against 1 to 25 October.
    [InlineData(ReportWindowUnit.Month, "2026-11-25", "2026-10-01", "2026-10-26", 1024, 512)]
    public async Task A_to_date_window_is_compared_with_the_same_span_before_it(
        ReportWindowUnit unit, string today, string previousFrom, string previousTo, int current, int previous)
    {
        var ledger = await SeedPowersAsync(
        [
            (At("2026-02-01", 0, 30), 1m),
            (At("2026-02-28", 23, 30), 2m),
            (At("2026-03-01", 0, 30), 4m),
            (At("2026-03-30", 12, 0), 8m),
            (At("2026-03-31", 0, 30), 16m),
            (At("2026-06-30", 23, 30), 32m),
            (At("2026-07-01", 0, 30), 64m),
            (At("2026-08-25", 23, 30), 128m),
            (At("2026-08-26", 0, 30), 256m),
            (At("2026-10-01", 0, 30), 512m),
            (At("2026-11-25", 12, 0), 1024m),
        ]);

        var result = await Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            TimeBucket = ReportTimeBucket.Month,
            DateMode = ReportDateMode.Sliding,
            WindowCount = 1,
            WindowUnit = unit,
            WindowAlignToPeriod = true,
            Compare = ReportCompare.PreviousPeriod,
        }, DateOnly.Parse(today, CultureInfo.InvariantCulture));

        var compared = Assert.IsType<ReportPrevious>(result.Previous);
        Assert.Equal((Utc(previousFrom), Utc(previousTo)), (compared.FromUtc, compared.ToUtc));
        Assert.Equal(((decimal)current, (decimal)previous), (result.Total!.Value, compared.Total!.Value));
    }

    [Theory]
    // 29 February 2028 against 28 February 2027, not 27 February nor 1 March.
    [InlineData("2028-02-29", "2028-03-01", null, 16, 2)]
    // Through 28 February 2028, a day before the leap day, against through 28 February 2027.
    [InlineData("2028-01-01", null, "2028-02-28", 64 + 8, 32 + 1 + 2)]
    // Through 29 February 2028 against the same, 2027 having no 29th.
    [InlineData("2028-01-01", null, "2028-02-29", 64 + 8 + 16, 32 + 1 + 2)]
    public async Task The_previous_year_of_a_window_through_29_february_ends_on_28_february(
        string from, string? to, string? yearToDate, int current, int previous)
    {
        var ledger = await SeedPowersAsync(
        [
            (At("2027-02-27", 12, 0), 1m),
            (At("2027-02-28", 12, 0), 2m),
            (At("2027-03-01", 0, 30), 4m),
            (At("2028-02-28", 12, 0), 8m),
            (At("2028-02-29", 12, 0), 16m),
            (At("2027-01-01", 0, 30), 32m),
            (At("2028-01-01", 0, 30), 64m),
        ]);

        // A fixed day, or a year to date run on the day named.
        var spec = yearToDate is null
            ? new ReportSpec
            {
                LedgerId = ledger.LedgerId, TimeBucket = ReportTimeBucket.Day,
                FromUtc = Utc(from), ToUtc = Utc(to!), Compare = ReportCompare.PreviousYear,
            }
            : new ReportSpec
            {
                LedgerId = ledger.LedgerId, TimeBucket = ReportTimeBucket.Month, DateMode = ReportDateMode.Sliding,
                WindowCount = 1, WindowUnit = ReportWindowUnit.Year, WindowAlignToPeriod = true,
                Compare = ReportCompare.PreviousYear,
            };

        var result = await Reporting().SummarizeAsync(
            spec, yearToDate is null ? null : DateOnly.Parse(yearToDate, CultureInfo.InvariantCulture));

        Assert.Equal(Utc(from), result.FromUtc);
        Assert.Equal(((decimal)current, (decimal)previous), (result.Total!.Value, result.Previous!.Total!.Value));
        Assert.Equal(Utc("2027-03-01"), result.Previous.ToUtc);
    }

    [Theory]
    [InlineData("compare=PreviousPeriod")]
    [InlineData("compare=PreviousYear")]
    [InlineData("compare=PreviousPeriod&to=2026-06-01T00:00:00Z")]
    public async Task A_range_with_no_start_cannot_be_compared(string query)
    {
        // All time, or a fixed range open at its start: there is no window before it.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, "measure=Spending&groupBy=Category&bucket=Month&dateMode=Static&" + query));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("Compare needs a range with a start.", body.GetProperty("error").GetString());
    }

    [Fact]
    public async Task A_range_open_at_its_end_is_counted_to_date_beside_the_window_before_it()
    {
        // From 1 November with no end, compared on 25 November: 1 to 25 November against the
        // 25 days before. A row dated 1 December is scheduled; the window before has no
        // counterpart for it, so neither window holds it.
        var ledger = await SeedPowersAsync(
        [
            (At("2026-10-20", 12, 0), 1m),
            (At("2026-11-10", 12, 0), 2m),
            (At("2026-12-01", 12, 0), 4m),
        ]);
        var today = new DateOnly(2026, 11, 25);
        ReportSpec Spec(ReportCompare? compare) => new()
        {
            LedgerId = ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            TimeBucket = ReportTimeBucket.Month,
            FromUtc = Utc("2026-11-01"),
            Compare = compare,
        };

        var compared = await Reporting().SummarizeAsync(Spec(ReportCompare.PreviousPeriod), today);

        // The result says where the window it counted ends.
        Assert.Equal((Utc("2026-11-01"), Utc("2026-11-26")), (compared.FromUtc!.Value, compared.ToUtc!.Value));
        Assert.Equal(2m, compared.Total);
        Assert.Equal((Utc("2026-10-07"), Utc("2026-11-01")), (compared.Previous!.FromUtc, compared.Previous.ToUtc));
        Assert.Equal((1m, 1m), (compared.Previous.Total!.Value, compared.Previous.Change!.Value));

        // A drill into the total lists what the total counted.
        var drilled = await Reporting().LinesAsync(
            new ReportLinesQuery { Spec = Spec(ReportCompare.PreviousPeriod), Drill = new ReportDrill() }, today);
        Assert.Equal((2m, 1, Utc("2026-11-26")), (drilled.Total!.Value, drilled.Count, drilled.ToUtc!.Value));

        // Not compared, the range stays open and counts the scheduled row, as it always has.
        var plain = await Reporting().SummarizeAsync(Spec(null), today);
        Assert.Equal((6m, (DateTime?)null), (plain.Total!.Value, plain.ToUtc));
    }

    [Fact]
    public async Task A_previous_figure_that_rounds_to_nothing_is_new_and_takes_no_percentage()
    {
        // A USD ledger. September: euros spent on Category A and refunded three days later,
        // converted at two days' rates, leave a residue under a cent. October: dollars on
        // Category A and Category B. Shown at the dollar's two places the residue is nothing,
        // so nothing is a percentage of it: not the group's, Other's or the total's.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var home = await ledger.AddBankAccountAsync("Account A");
        var abroad = await ledger.AddBankAccountAsync("Account B", currencyCode: "EUR");
        var first = await ledger.AddCategoryAsync("Category A");
        var second = await ledger.AddCategoryAsync("Category B");
        await ledger.AddTransactionPairAsync(first.Id, abroad.Id, 10m, At("2026-09-10", 12, 0));
        await ledger.AddTransactionPairAsync(abroad.Id, first.Id, 10m, At("2026-09-13", 12, 0));
        await ledger.AddTransactionPairAsync(first.Id, home.Id, 120m, October);
        await ledger.AddTransactionPairAsync(second.Id, home.Id, 200m, October);
        await BenchmarkSeed.SeedRatesAsync(
            Db, ledger, "EUR", "USD", new DateOnly(2026, 9, 1), new DateOnly(2026, 10, 31), new DateOnly(2026, 10, 31),
            day => day < new DateOnly(2026, 9, 13) ? 1.0801m : 1.0800m);

        var result = await OctoberAsync(ledger.LedgerId);

        var group = Group(result, first);
        Assert.Equal((0.001m, 120m, true, (decimal?)null), (group.Previous!.Value, group.Change!.Value, group.IsNew, group.ChangePercent));
        var previous = Assert.IsType<ReportPrevious>(result.Previous);
        Assert.Equal((0.001m, 320m, true, (decimal?)null), (previous.Total!.Value, previous.Change!.Value, previous.IsNew, previous.ChangePercent));

        // Category A folded into Other: Other is new too.
        var cut = await OctoberAsync(ledger.LedgerId, topN: 1);
        var rest = Assert.IsType<ReportRest>(cut.Rest);
        Assert.Equal((120m, 0.001m, true, (decimal?)null), (rest.Total!.Value, rest.Previous!.Value, rest.IsNew, rest.ChangePercent));

        // A previous figure of one minor unit is something to take a percentage of.
        await ledger.AddTransactionPairAsync(second.Id, home.Id, 0.01m, September);
        var cent = Group(await OctoberAsync(ledger.LedgerId), second);
        Assert.Equal((0.01m, false), (cent.Previous!.Value, cent.IsNew));
        Assert.NotNull(cent.ChangePercent);
    }

    private sealed record TwoCurrencies(SyntheticLedger Ledger, AccountRow Home, AccountRow Abroad, AccountRow First, AccountRow Second);

    private static readonly DateTime January = new(2026, 1, 15, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime February = new(2026, 2, 15, 12, 0, 0, DateTimeKind.Utc);

    /// <summary>
    /// A USD ledger. January: Account A (USD) and Account B (EUR) each spend on Category A.
    /// February: Account A spends on Category B, and Account B on Category A again.
    /// </summary>
    private async Task<TwoCurrencies> SeedTwoCurrenciesAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var home = await ledger.AddBankAccountAsync("Account A");
        var abroad = await ledger.AddBankAccountAsync("Account B", currencyCode: "EUR");
        var first = await ledger.AddCategoryAsync("Category A");
        var second = await ledger.AddCategoryAsync("Category B");
        await ledger.AddTransactionPairAsync(first.Id, home.Id, 100m, January);
        await ledger.AddTransactionPairAsync(first.Id, abroad.Id, 10m, January);
        await ledger.AddTransactionPairAsync(second.Id, home.Id, 50m, February);
        await ledger.AddTransactionPairAsync(first.Id, abroad.Id, 20m, February);
        return new TwoCurrencies(ledger, home, abroad, first, second);
    }

    /// <summary>February, compared with January.</summary>
    private Task<ReportResult> FebruaryAsync(Guid ledgerId, ReportGroupBy groupBy) =>
        Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = ledgerId,
            Measure = ReportMeasure.Spending,
            TimeBucket = ReportTimeBucket.Month,
            GroupBy = groupBy,
            FromUtc = Utc("2026-02-01"),
            ToUtc = Utc("2026-03-01"),
            Compare = ReportCompare.PreviousPeriod,
        });

    [Fact]
    public async Task By_account_the_previous_figure_and_the_change_stay_in_the_accounts_currency()
    {
        var seed = await SeedTwoCurrenciesAsync();
        // EUR at one rate every day of both months.
        await BenchmarkSeed.SeedRatesAsync(
            Db, seed.Ledger, "EUR", "USD", new DateOnly(2026, 1, 1), new DateOnly(2026, 2, 28), new DateOnly(2026, 2, 28), _ => 1.5m);

        var result = await FebruaryAsync(seed.Ledger.LedgerId, ReportGroupBy.Account);

        var abroad = Assert.Single(result.GroupTotals!, g => g.GroupId == seed.Abroad.Id);
        Assert.Equal(("EUR", 20m, 10m, 10m, 100.0m), (abroad.CurrencyCode, abroad.Amount, abroad.Previous, abroad.Change, abroad.ChangePercent));
        var home = Assert.Single(result.GroupTotals!, g => g.GroupId == seed.Home.Id);
        Assert.Equal(("USD", 50m, 100m, -50m, -50.0m), (home.CurrencyCode, home.Amount, home.Previous, home.Change, home.ChangePercent));

        // The totals combine accounts: each month's euro spend converted, plus its dollars.
        Assert.Equal(80m, result.Total);
        Assert.Equal((115m, -35m, -30.4m), (result.Previous!.Total, result.Previous.Change, result.Previous.ChangePercent));
    }

    [Fact]
    public async Task A_rate_missing_only_in_the_previous_window_withholds_only_the_previous_figures_that_need_it()
    {
        var seed = await SeedTwoCurrenciesAsync();
        // Rates for February only: January's euros cannot be converted.
        await BenchmarkSeed.SeedRatesAsync(
            Db, seed.Ledger, "EUR", "USD", new DateOnly(2026, 2, 1), new DateOnly(2026, 2, 28), new DateOnly(2026, 2, 28), _ => 1.5m);
        var why = new RateUnavailable("EUR", "USD", DateOnly.FromDateTime(January));

        var byCategory = await FebruaryAsync(seed.Ledger.LedgerId, ReportGroupBy.Category);

        // February converts: Category A's euros at February's rate, beside Category B's dollars.
        Assert.Equal(80m, byCategory.Total);
        var previous = Assert.IsType<ReportPrevious>(byCategory.Previous);
        Assert.Equal(((decimal?)null, (decimal?)null, (decimal?)null), (previous.Total, previous.Change, previous.ChangePercent));
        Assert.Equal([why], previous.RateUnavailable);
        // Category A's January needs the rate; Category B had nothing in January, so needs none.
        var first = Group(byCategory, seed.First);
        Assert.Equal((30m, (decimal?)null, (decimal?)null, (decimal?)null, false), (first.Amount, first.Previous, first.Change, first.ChangePercent, first.IsNew));
        // The group names the rate its previous figure needed; its February figure needed none.
        Assert.Equal([why], first.PreviousRateUnavailable);
        Assert.Null(first.RateUnavailable);
        var second = Group(byCategory, seed.Second);
        Assert.Equal((50m, 0m, 50m, true), (second.Amount, second.Previous, second.Change, second.IsNew));
        Assert.Null(second.PreviousRateUnavailable);

        // Folded into the rest, the group's previous money takes its missing rate with it.
        var cut = await Reporting().SummarizeAsync(new ReportSpec
        {
            LedgerId = seed.Ledger.LedgerId,
            Measure = ReportMeasure.Spending,
            TimeBucket = ReportTimeBucket.Month,
            FromUtc = Utc("2026-02-01"),
            ToUtc = Utc("2026-03-01"),
            Compare = ReportCompare.PreviousPeriod,
            TopN = 1,
        });
        var rest = Assert.IsType<ReportRest>(cut.Rest);
        Assert.Equal((30m, (decimal?)null), (rest.Total, rest.Previous));
        Assert.Equal([why], rest.PreviousRateUnavailable);
        Assert.Null(rest.RateUnavailable);
        Assert.Null(Group(cut, seed.Second).PreviousRateUnavailable);

        // By account each figure is the account's own, which needs no rate.
        var byAccount = await FebruaryAsync(seed.Ledger.LedgerId, ReportGroupBy.Account);
        var abroad = Assert.Single(byAccount.GroupTotals!, g => g.GroupId == seed.Abroad.Id);
        Assert.Equal((20m, 10m, 10m), (abroad.Amount, abroad.Previous, abroad.Change));
        Assert.Null(abroad.PreviousRateUnavailable);
        Assert.Null(byAccount.Previous!.Total);
        Assert.Equal([why], byAccount.Previous.RateUnavailable);
    }

    [Fact]
    public async Task A_group_new_in_this_window_is_new_even_when_its_figure_needs_a_missing_rate()
    {
        // Euros spent on Category A in February only, and no rate at all.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var abroad = await ledger.AddBankAccountAsync("Account B", currencyCode: "EUR");
        var category = await ledger.AddCategoryAsync("Category A");
        await ledger.AddTransactionPairAsync(category.Id, abroad.Id, 10m, February);

        var result = await FebruaryAsync(ledger.LedgerId, ReportGroupBy.Category);

        var group = Group(result, category);
        Assert.Equal(((decimal?)null, 0m, (decimal?)null, (decimal?)null, true), (group.Amount, group.Previous, group.Change, group.ChangePercent, group.IsNew));
        Assert.Equal((0m, (decimal?)null, (decimal?)null), (result.Previous!.Total, result.Previous.Change, result.Previous.ChangePercent));
    }

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(Guid ledgerId, string query) => $"/api/ledgers/{ledgerId}/reports/summary?{query}";

    private static string[] PropertyNames(JsonElement element) => [.. element.EnumerateObject().Select(p => p.Name)];

    [Fact]
    public async Task The_endpoint_compares_when_asked_and_says_null_when_not()
    {
        var seed = await SeedFourAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, seed.Ledger);
        const string october = "measure=Spending&groupBy=Category&bucket=Month&dateMode=Static"
                               + "&from=2026-10-01T00:00:00Z&to=2026-11-01T00:00:00Z";

        var compared = await client.GetFromJsonAsync<JsonElement>(Url(seed.Ledger.LedgerId, october + "&compare=PreviousPeriod"));

        var previous = compared.GetProperty("previous");
        Assert.Equal(["fromUtc", "toUtc", "total", "change", "changePercent"], PropertyNames(previous));
        Assert.Equal(180m, previous.GetProperty("total").GetDecimal());
        var groups = compared.GetProperty("groupTotals").EnumerateArray()
            .ToDictionary(g => g.GetProperty("groupId").GetGuid());
        // isNew is on the wire only where it is true.
        Assert.True(groups[seed.Arrived.Id].GetProperty("isNew").GetBoolean());
        Assert.False(groups[seed.First.Id].TryGetProperty("isNew", out _));
        Assert.Equal(JsonValueKind.Null, groups[seed.Arrived.Id].GetProperty("changePercent").ValueKind);
        Assert.Equal(30m, groups[seed.Gone.Id].GetProperty("previous").GetDecimal());
        // So is previousOnly, and a previous figure's missing rates only where one is missing.
        Assert.True(groups[seed.Gone.Id].GetProperty("previousOnly").GetBoolean());
        Assert.False(groups[seed.First.Id].TryGetProperty("previousOnly", out _));
        Assert.All(groups.Values, g => Assert.False(g.TryGetProperty("previousRateUnavailable", out _)));

        // Off, the result still says so: previous is null, and so is every group's.
        var plain = await client.GetFromJsonAsync<JsonElement>(Url(seed.Ledger.LedgerId, october));
        Assert.Equal(JsonValueKind.Null, plain.GetProperty("previous").ValueKind);
        Assert.All(plain.GetProperty("groupTotals").EnumerateArray(), g =>
        {
            Assert.Equal(JsonValueKind.Null, g.GetProperty("previous").ValueKind);
            Assert.Equal(JsonValueKind.Null, g.GetProperty("change").ValueKind);
        });
    }
}
