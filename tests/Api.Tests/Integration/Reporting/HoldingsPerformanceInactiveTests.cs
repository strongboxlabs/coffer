using System.Net;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsPerformanceSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// The Holdings performance report's "Show inactive securities" filter (ADR-0127): a server-side
/// filter on the roster, shown by default. With <c>showInactive=false</c> a security whose
/// <c>IsActive</c> flag is false is removed before anything is computed, so the rows, every
/// series, the combined line and the unattributed figures agree, and its income and fees leave
/// with it.
/// </summary>
/// <remarks>Synthetic data only. The common stock is ten shares bought at 100 on 2024-01-10 and
/// priced 110 from 2024-03-01, read to the end of March; the inactive security holds each position
/// of the boundary matrix (<see cref="Boundary.Positions"/>, engineering standards 5.2.1).</remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsPerformanceInactiveTests : DatabaseTest
{
    public HoldingsPerformanceInactiveTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    public static TheoryData<Boundary.Position> Positions => Boundary.Positions;

    private static readonly DateTime EndOfMarch = Utc(2024, 4, 1);
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    /// <summary>A result as text with its time of computing dropped, so two reads of one thing compare.</summary>
    private static string Comparable(HoldingsPerformanceResult r) =>
        JsonSerializer.Serialize(r with { ComputedAt = default }, Web);

    private sealed record World(SyntheticLedger Ledger, AccountRow Brokerage, Guid Active, Guid Inactive);

    /// <summary>
    /// A brokerage holding the common stock (active) and a second security (inactive) that is
    /// bought on January 10 and, when <paramref name="sold"/>, sold in full on February 15, else
    /// priced at the position's sell price from March 1. The inactive security pays 12 on
    /// February 20 and has a fee of 3 posted against it on February 25; the common stock pays 5;
    /// 7 of interest belongs to no security.
    /// </summary>
    private async Task<World> WorldAsync(Boundary.Position position, bool sold, bool inactive = true)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var active = await ledger.AddSecurityAsync("Active Stock", "ACT");
        var other = await ledger.AddSecurityAsync("Inactive Stock", "INA", shareDecimals: Boundary.QuantityScale);
        var holdings = brokerage.HoldingsAccountId!.Value;
        await ledger.AddInvestmentBuyAsync(brokerage.Id, holdings, active, 10m, 100m, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(active, 110m, Utc(2024, 3, 1));
        await ledger.AddBoundaryPositionAsync(brokerage.Id, holdings, other, position, Utc(2024, 1, 10));
        if (sold)
            await ledger.AddInvestmentSellAsync(
                brokerage.Id, holdings, other, position.Quantity, position.SellPrice, Utc(2024, 2, 15));
        else
            await ledger.AddSecurityPriceAsync(other, position.SellPrice, Utc(2024, 3, 1));
        await ledger.RecomputeHoldingsAsync();

        var dividends = await ledger.AddCategoryAsync("Dividends", "income");
        var interest = await ledger.AddCategoryAsync("Interest", "income");
        var fees = await ledger.AddCategoryAsync("Fees", "expense");
        await ledger.AddInvestmentDividendAsync(brokerage.Id, other, dividends.Id, 12m, Utc(2024, 2, 20));
        await ledger.AddInvestmentDividendAsync(brokerage.Id, active, dividends.Id, 5m, Utc(2024, 2, 18));
        await AddFeeAsync(ledger, brokerage.Id, other, fees.Id, 3m, Utc(2024, 2, 25));
        await AddInterestAsync(ledger, brokerage.Id, interest.Id, 7m, Utc(2024, 2, 22));
        if (inactive) await ledger.SetSecurityActiveAsync(other, isActive: false);
        return new World(ledger, brokerage, active, other);
    }

    private static readonly Boundary.Position Simple = new("simple", 10m, 100m, 110m, 1000m, 1100m);

    /// <summary>
    /// Hidden, an inactive security is in no row, no series line, no combined figure and no
    /// unattributed figure: the answer is the one a request for the active security alone gives,
    /// to the last digit, and the unattributed income and fees are the ones that belong to no
    /// security (its own income and fee are not among them).
    /// </summary>
    private async Task AssertHidesAsync(Boundary.Position position, bool sold)
    {
        var w = await WorldAsync(position, sold);

        var shown = await RunAsync(Db, w.Ledger, null, EndOfMarch);
        var hidden = await RunAsync(Db, w.Ledger, null, EndOfMarch, showInactive: false);
        var activeOnly = await RunAsync(Db, w.Ledger, null, EndOfMarch, securityIds: [w.Active]);

        Assert.Equal(
            new[] { w.Active, w.Inactive }.Order(), shown.Holdings.Select(h => h.SecurityId).Order());
        Assert.Equal(9m, shown.Holdings.Single(h => h.SecurityId == w.Inactive).Income);   // 12 less the fee of 3
        Assert.Equal(7m, shown.Unattributed.Income);
        Assert.Equal(0m, shown.Unattributed.Fees);

        var row = Assert.Single(hidden.Holdings);
        Assert.Equal(w.Active, row.SecurityId);
        Assert.Equal(5m, row.Income);
        Assert.Equal(w.Active, Assert.Single(hidden.Series.Holdings).SecurityId);
        Assert.Equal(7m, hidden.Unattributed.Income);
        Assert.Equal(0m, hidden.Unattributed.Fees);
        Assert.Equal(Comparable(activeOnly), Comparable(hidden));
        AssertConsistent(shown);
        AssertConsistent(hidden);
    }

    [Theory]
    [MemberData(nameof(Positions))]
    public Task Hiding_removes_an_inactive_security_that_is_still_held_from_every_figure(Boundary.Position position) =>
        AssertHidesAsync(position, sold: false);

    [Theory]
    [MemberData(nameof(Positions))]
    public Task Hiding_removes_an_inactive_security_sold_in_the_window_from_every_figure(Boundary.Position position) =>
        AssertHidesAsync(position, sold: true);

    /// <summary>
    /// The default is shown, and the flag is read only when asked to hide: a ledger with nothing
    /// inactive answers the same either way, and flipping a security inactive changes nothing
    /// until the filter is on.
    /// </summary>
    [Fact]
    public async Task The_default_is_shown_and_an_inactive_flag_alone_changes_nothing()
    {
        var w = await WorldAsync(Simple, sold: false, inactive: false);

        var before = await RunAsync(Db, w.Ledger, null, EndOfMarch);
        var beforeHidden = await RunAsync(Db, w.Ledger, null, EndOfMarch, showInactive: false);
        await w.Ledger.SetSecurityActiveAsync(w.Inactive, isActive: false);
        var after = await RunAsync(Db, w.Ledger, null, EndOfMarch);
        var afterShown = await RunAsync(Db, w.Ledger, null, EndOfMarch, showInactive: true);

        Assert.Equal(2, before.Holdings.Count);
        Assert.Equal(Comparable(before), Comparable(beforeHidden));
        Assert.Equal(Comparable(before), Comparable(after));
        Assert.Equal(Comparable(before), Comparable(afterShown));
    }

    /// <summary>
    /// A since-inception window starts at the first share movement of the holdings the request
    /// names, hidden or not (ADR-0127 D13), so hiding the earliest holding does not move it and
    /// what names no security (interest dated between the two first movements) reads the same
    /// either way.
    /// </summary>
    [Fact]
    public async Task Hiding_does_not_move_a_since_inception_start_or_the_unattributed_figures()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var active = await ledger.AddSecurityAsync("Active Stock", "ACT");
        var early = await ledger.AddSecurityAsync("Early Stock", "ERL");
        var holdings = brokerage.HoldingsAccountId!.Value;
        await ledger.AddInvestmentBuyAsync(brokerage.Id, holdings, early, 5m, 100m, Utc(2024, 1, 2));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, holdings, active, 10m, 100m, Utc(2024, 1, 10));
        await ledger.AddSecurityPriceAsync(active, 110m, Utc(2024, 3, 1));
        await ledger.AddSecurityPriceAsync(early, 200m, Utc(2024, 3, 1));
        var interest = await ledger.AddCategoryAsync("Interest", "income");
        var fees = await ledger.AddCategoryAsync("Fees", "expense");
        await AddInterestAsync(ledger, brokerage.Id, interest.Id, 7m, Utc(2024, 1, 5));
        await AddFeeAsync(ledger, brokerage.Id, null, fees.Id, 2m, Utc(2024, 1, 6));
        await ledger.SetSecurityActiveAsync(early, isActive: false);

        var shown = await RunAsync(Db, ledger, null, EndOfMarch);
        var hidden = await RunAsync(Db, ledger, null, EndOfMarch, showInactive: false);

        Assert.Equal(Utc(2024, 1, 2), shown.From);
        Assert.Equal(shown.From, hidden.From);
        Assert.Equal(7m, shown.Unattributed.Income);
        Assert.Equal(2m, shown.Unattributed.Fees);
        Assert.Equal(shown.Unattributed.Income, hidden.Unattributed.Income);
        Assert.Equal(shown.Unattributed.Fees, hidden.Unattributed.Fees);
        Assert.Equal(active, Assert.Single(hidden.Holdings).SecurityId);
        AssertConsistent(hidden);
    }

    /// <summary>
    /// A security picked by id that is inactive is hidden too (the filter is on the roster, the
    /// picks narrow it further); with every pick hidden the report is empty, not refused, and
    /// what belongs to no security is still beside it.
    /// </summary>
    [Fact]
    public async Task A_picked_inactive_security_is_hidden_and_an_empty_roster_is_an_empty_report()
    {
        var w = await WorldAsync(Simple, sold: false);

        var both = await RunAsync(Db, w.Ledger, null, EndOfMarch, securityIds: [w.Active, w.Inactive], showInactive: false);
        var onlyInactive = await RunAsync(
            Db, w.Ledger, Utc(2024, 1, 1), EndOfMarch, securityIds: [w.Inactive], showInactive: false);
        // Since inception, the window is the one the pick names: the unattributed figures read
        // as they do with the box ticked.
        var onlyInactiveSince = await RunAsync(
            Db, w.Ledger, null, EndOfMarch, securityIds: [w.Inactive], showInactive: false);
        var pickedAndShown = await RunAsync(Db, w.Ledger, null, EndOfMarch, securityIds: [w.Inactive]);

        Assert.Equal(w.Active, Assert.Single(both.Holdings).SecurityId);
        Assert.Empty(onlyInactive.Holdings);
        Assert.Empty(onlyInactive.Series.Holdings);
        Assert.Equal(7m, onlyInactive.Unattributed.Income);
        Assert.Equal(1, onlyInactive.HiddenInactive);
        Assert.Empty(onlyInactiveSince.Holdings);
        Assert.Equal(pickedAndShown.From, onlyInactiveSince.From);
        Assert.Equal(pickedAndShown.Unattributed.Income, onlyInactiveSince.Unattributed.Income);
        Assert.Equal(7m, onlyInactiveSince.Unattributed.Income);
        Assert.Null(pickedAndShown.HiddenInactive);
        AssertConsistent(onlyInactiveSince);
        Assert.Equal(w.Inactive, Assert.Single(pickedAndShown.Holdings).SecurityId);
        AssertConsistent(onlyInactive);
    }

    /// <summary>With every security inactive and hidden the report is empty and whole.</summary>
    [Fact]
    public async Task With_every_security_inactive_hiding_leaves_an_empty_whole_report()
    {
        var w = await WorldAsync(Simple, sold: false);
        await w.Ledger.SetSecurityActiveAsync(w.Active, isActive: false);

        var hidden = await RunAsync(Db, w.Ledger, Utc(2024, 1, 1), EndOfMarch, showInactive: false);
        var shown = await RunAsync(Db, w.Ledger, Utc(2024, 1, 1), EndOfMarch);
        var hiddenSince = await RunAsync(Db, w.Ledger, null, EndOfMarch, showInactive: false);
        var shownSince = await RunAsync(Db, w.Ledger, null, EndOfMarch);

        Assert.Empty(hidden.Holdings);
        Assert.Empty(hidden.Series.Holdings);
        Assert.Null(hidden.Combined.TimeWeightedCumulative);
        Assert.Equal(7m, hidden.Unattributed.Income);
        Assert.Equal(2, hidden.HiddenInactive);
        Assert.Equal(2, shown.Holdings.Count);
        Assert.Null(shown.HiddenInactive);
        AssertConsistent(hidden);

        // Since inception, with nothing shown, the window and what names no security are the
        // ones the ticked box gives.
        Assert.Empty(hiddenSince.Holdings);
        Assert.Equal(shownSince.From, hiddenSince.From);
        Assert.Equal(shownSince.Unattributed.Income, hiddenSince.Unattributed.Income);
        Assert.Equal(7m, hiddenSince.Unattributed.Income);
        AssertConsistent(hiddenSince);
    }

    /// <summary>
    /// An empty answer names hidden securities only when it hid some that had share movements by
    /// the window's end: a window that is empty for an ordinary reason (the only security is
    /// bought after it) says nothing about the filter.
    /// </summary>
    [Fact]
    public async Task An_empty_window_that_hid_nothing_with_movements_does_not_blame_the_filter()
    {
        var w = await WorldAsync(Simple, sold: false);
        var late = await w.Ledger.AddSecurityAsync("Late Stock", "LTE");
        await w.Ledger.AddInvestmentBuyAsync(
            w.Brokerage.Id, w.Brokerage.HoldingsAccountId!.Value, late, 1m, 100m, Utc(2024, 3, 10));

        // Before every purchase, with the box unticked: the active stock and the inactive one
        // are both bought after this window ends.
        var before = await RunAsync(Db, w.Ledger, Utc(2023, 11, 1), Utc(2023, 12, 1), showInactive: false);
        var after = await RunAsync(Db, w.Ledger, Utc(2024, 1, 1), EndOfMarch, securityIds: [late], showInactive: false);

        Assert.Empty(before.Holdings);
        Assert.Null(before.HiddenInactive);
        Assert.NotEmpty(after.Holdings);
        Assert.Null(after.HiddenInactive);
    }

    // ----- over HTTP -------------------------------------------------------------------------

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/holdings-performance?{query}";

    /// <summary>
    /// <c>showInactive=false</c> over HTTP hides the inactive security; <c>true</c> and no key
    /// show it and answer alike; given twice, or not a boolean, is a 400 naming the key.
    /// </summary>
    [Fact]
    public async Task The_endpoint_reads_the_key_and_refuses_it_given_twice_or_not_a_boolean()
    {
        var w = await WorldAsync(Simple, sold: false);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, w.Ledger);
        var id = w.Ledger.LedgerId;
        const string Day = "today=2024-04-15";

        async Task<JsonElement> GetAsync(string query)
        {
            var response = await client.GetAsync(Url(id, query));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        }

        var absent = await GetAsync(Day);
        var shown = await GetAsync($"{Day}&showInactive=true");
        var hidden = await GetAsync($"{Day}&showInactive=false");

        Assert.Equal(2, absent.GetProperty("holdings").GetArrayLength());
        Assert.Equal(absent.GetProperty("holdings").GetRawText(), shown.GetProperty("holdings").GetRawText());
        Assert.Equal(absent.GetProperty("series").GetRawText(), shown.GetProperty("series").GetRawText());
        var row = Assert.Single(hidden.GetProperty("holdings").EnumerateArray().ToList());
        Assert.Equal(w.Active, row.GetProperty("securityId").GetGuid());
        Assert.Equal(1, hidden.GetProperty("series").GetProperty("holdings").GetArrayLength());

        foreach (var (query, message) in new[]
                 {
                     ("showInactive=false&showInactive=true", "showInactive must be given once."),
                     ("showInactive=maybe", "showInactive must be true or false."),
                     ("showInactive=1", "showInactive must be true or false."),
                 })
        {
            var response = await client.GetAsync(Url(id, $"{Day}&{query}"));
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
            Assert.Equal(message, body.GetProperty("error").GetString());
        }
    }
}
