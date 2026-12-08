using System.Net;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /api/ledgers/{id}/reports/net-worth-history</c> (FU-008; the Net worth report,
/// ADR-0118).
/// </summary>
/// <remarks>
/// <para>The first of the three surfaces <see cref="Coffer.Api.Db.Repositories.AccountsReportingRepository"/>
/// and its investment counterpart were missing. The repository has been there
/// since migration 172 and only the MCP server could reach it, which is why
/// the report catalog lists no net worth: a card that 404s blames the reader's
/// ledger.</para>
///
/// <para>These are about the PARSING and the refusals as much as the figures. The
/// request is read by the one spec reader (the range keys and <c>bucket</c>), so a
/// saved Net worth report and a request read alike; a range needs a start, where
/// <c>/summary</c>'s may be open. The figures are <c>NetWorthReportTests</c>'.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class NetWorthHistoryEndpointTests : DatabaseTest
{
    public NetWorthHistoryEndpointTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(Guid ledgerId, string query) =>
        $"/api/ledgers/{ledgerId}/reports/net-worth-history?{query}";

    private const string Window = "dateMode=Static&from=2026-01-01T00:00:00Z&to=2026-04-01T00:00:00Z";

    [Fact]
    public async Task It_returns_a_point_per_period_with_the_opening_balance_carried()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        // Untouched on purpose: a net-worth series has to value an account
        // from its opening balance when no posting has ever moved it, which is
        // the same property UntouchedAccountTests pins one layer down.
        await ledger.AddBankAccountAsync("Savings", openingBalance: 2_500m);

        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, $"{Window}&bucket=Month"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var points = body.RootElement.GetProperty("points");
        // The end is exclusive: January, February and March, nothing of April.
        Assert.Equal(3, points.GetArrayLength());
        foreach (var p in points.EnumerateArray())
            Assert.Equal(2_500m, p.GetProperty("netWorth").GetDecimal());
    }

    [Fact]
    public async Task A_daily_bucket_is_a_point_per_day()
    {
        // Day had no arm in the period walker and fell through to months under a
        // daily label, so it was refused. The Net worth report offers Day (ADR-0118):
        // a point at the end of each day, bounded only by the point cap.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Static&from=2026-03-01T00:00:00Z&to=2026-03-04T00:00:00Z&bucket=Day"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("day", body.RootElement.GetProperty("interval").GetString());
        Assert.Equal(
            ["2026-03-01", "2026-03-02", "2026-03-03"],
            body.RootElement.GetProperty("points").EnumerateArray()
                .Select(p => p.GetProperty("asOf").GetDateTime().ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture))
                .ToArray());
    }

    [Theory]
    [InlineData("dateMode=Static&to=2026-04-01T00:00:00Z")]       // no from
    [InlineData("dateMode=Static")]                               // no range at all
    public async Task A_range_needs_a_start(string query)
    {
        // /summary treats an absent window as "everything", which is a real
        // report. A net-worth SERIES has a point at the end of each period from its
        // start, and would have to invent one.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, query));
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("Net worth needs a range with a start.", await response.Content.ReadAsStringAsync(),
            StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_open_end_runs_to_today()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Static&from=2026-01-01T00:00:00Z&bucket=Month&today=2026-03-10"));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var last = body.RootElement.GetProperty("points").EnumerateArray().Last();
        Assert.Equal(new DateTime(2026, 3, 10), last.GetProperty("asOf").GetDateTime().Date);
    }

    [Fact]
    public async Task A_range_past_the_point_cap_is_a_400_and_not_a_500()
    {
        // The repository throws for its own good reasons; an unhandled throw
        // here would present a caller's over-wide range as a server fault.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        // Past the cap before today: a range's end after today ends at today (ADR-0118 D5).
        var response = await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Static&from=1900-01-01T00:00:00Z&to=2050-01-01T00:00:00Z&bucket=Month"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Theory]
    [InlineData("Fortnightly", "bucket must be None, Day, Month, Quarter or Year.")]
    [InlineData("None", "bucket must be Day, Month, Quarter or Year.")]
    public async Task A_bad_bucket_names_what_is_accepted(string bucket, string message)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, $"{Window}&bucket={bucket}"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(message, await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_bad_today_is_refused()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, $"{Window}&today=2026-13-01"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("today must be a yyyy-MM-dd date.", await response.Content.ReadAsStringAsync(),
            StringComparison.Ordinal);
    }
}
