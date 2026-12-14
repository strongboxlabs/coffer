using System.Net;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /api/ledgers/{id}/reports/returns-series</c> (ADR-0104 D6): the parsing, the
/// refusals, the sliding window and the wire shape. The figures are the engine's, pinned in
/// <c>ReturnsSeriesTests</c>.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ReturnsSeriesEndpointTests : DatabaseTest
{
    public ReturnsSeriesEndpointTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static string Url(Guid ledgerId, string query = "") =>
        $"/api/ledgers/{ledgerId}/reports/returns-series{(query.Length == 0 ? "" : "?" + query)}";

    private async Task<(SyntheticLedger Ledger, Guid BrokerageId)> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var security = await ledger.AddSecurityAsync("Growth", "GRW");
        await ledger.AddTransactionPairAsync(brokerage.Id, bank.Id, 10_000m, Utc(2024, 2, 14));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, brokerage.HoldingsAccountId!.Value, security, 100m, 50m, Utc(2024, 2, 14));
        await ledger.AddSecurityPriceAsync(security, 55m, Utc(2024, 3, 15));
        await ledger.AddSecurityPriceAsync(security, 60m, Utc(2024, 11, 15));
        return (ledger, brokerage.Id);
    }

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
    }

    [Fact]
    public async Task It_answers_since_inception_in_camel_case_with_no_parameters()
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId, "today=2024-12-15")));

        Assert.Equal("month", body.GetProperty("interval").GetString());
        Assert.True(body.TryGetProperty("from", out var from));
        Assert.Equal(2024, from.GetDateTime().Year);
        Assert.Equal(2, from.GetDateTime().Month);
        Assert.True(body.TryGetProperty("to", out _));
        Assert.True(body.TryGetProperty("computedAt", out _));
        Assert.True(body.TryGetProperty("engineVersion", out _));

        var series = Assert.Single(body.GetProperty("series").EnumerateArray().ToList());
        Assert.Equal("ledger", series.GetProperty("scope").GetString());
        Assert.False(series.TryGetProperty("mixedCurrency", out _));   // ADR-0114 D7: the marker is gone
        Assert.True(series.TryGetProperty("currencyCode", out _));

        var points = series.GetProperty("points").EnumerateArray().ToList();
        Assert.Equal(11, points.Count);   // February to December 2024
        var last = points[^1];
        foreach (var name in new[]
                 {
                     "periodEnd", "index", "indexUnavailableReason", "periodReturn",
                     "periodReturnUnavailableReason", "coveredDays", "gain", "gainUnavailableReason",
                     "mwrTrailingYear", "mwrUnavailableReason",
                 })
            Assert.True(last.TryGetProperty(name, out _), $"missing {name}");
        // The year ending here opened before the February funding: no money-weighted
        // figure, and the reason says why.
        Assert.Equal(JsonValueKind.Null, last.GetProperty("mwrTrailingYear").ValueKind);
        Assert.Equal("under_a_year_covered", last.GetProperty("mwrUnavailableReason").GetString());
        Assert.Equal(JsonValueKind.Number, last.GetProperty("index").ValueKind);
    }

    [Fact]
    public async Task Interval_accountId_and_include_accounts_are_honoured()
    {
        var (ledger, brokerageId) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var quarterly = await BodyAsync(await client.GetAsync(
            Url(ledger.LedgerId, "interval=Quarter&includeAccounts=true&today=2024-12-15")));
        Assert.Equal("quarter", quarterly.GetProperty("interval").GetString());
        var lines = quarterly.GetProperty("series").EnumerateArray().ToList();
        Assert.Equal(2, lines.Count);
        Assert.Equal(brokerageId, lines[1].GetProperty("accountId").GetGuid());

        var one = await BodyAsync(await client.GetAsync(
            Url(ledger.LedgerId, $"accountId={brokerageId}&today=2024-12-15")));
        var only = Assert.Single(one.GetProperty("series").EnumerateArray().ToList());
        Assert.Equal("account", only.GetProperty("scope").GetString());
    }

    [Fact]
    public async Task A_sliding_window_resolves_against_the_callers_day()
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Sliding&windowCount=3&windowUnit=Month&windowAlign=true&today=2024-12-15")));

        Assert.Equal(Utc(2024, 10, 1), body.GetProperty("from").GetDateTime().ToUniversalTime());
        var points = Assert.Single(body.GetProperty("series").EnumerateArray().ToList())
            .GetProperty("points").EnumerateArray().ToList();
        // October and November whole, December up to the caller's today.
        Assert.Equal(3, points.Count);
        Assert.Equal(2024, points[^1].GetProperty("periodEnd").GetDateTime().Year);
        Assert.Equal(15, points[^1].GetProperty("periodEnd").GetDateTime().Day);
    }

    [Fact]
    public async Task With_no_today_a_sliding_window_ends_where_the_registers_scheduled_begins()
    {
        // No day sent: the register's fallback, the server's UTC date, through the same
        // boundary as a caller's day (ADR-0104 D5). The window then ends at the end of that
        // day, and its last point is the last instant of it, whatever the time the request
        // ran; the clock's instant would end it mid-day.
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Sliding&windowCount=1&windowUnit=Month&windowAlign=true")));

        var last = Assert.Single(body.GetProperty("series").EnumerateArray().ToList())
            .GetProperty("points").EnumerateArray().Last()
            .GetProperty("periodEnd").GetDateTime().ToUniversalTime();
        Assert.Equal(TimeSpan.FromDays(1) - TimeSpan.FromTicks(TimeSpan.TicksPerMicrosecond), last.TimeOfDay);
    }

    [Fact]
    public async Task An_explicit_window_bounds_the_series()
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            "from=2024-03-01T00:00:00Z&to=2024-06-30T23:59:59Z&today=2024-12-15")));

        var points = Assert.Single(body.GetProperty("series").EnumerateArray().ToList())
            .GetProperty("points").EnumerateArray().ToList();
        Assert.Equal(4, points.Count);

        // `to` is exclusive, as on /summary and /returns: a range ending as 2025 opens has
        // March to December, the last on December 31st, and no point in 2025.
        var toYearEnd = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            "from=2024-03-01T00:00:00Z&to=2025-01-01T00:00:00Z&today=2025-06-15")));
        var ends = Assert.Single(toYearEnd.GetProperty("series").EnumerateArray().ToList())
            .GetProperty("points").EnumerateArray()
            .Select(p => p.GetProperty("periodEnd").GetDateTime().ToUniversalTime())
            .ToList();
        Assert.Equal(10, ends.Count);
        Assert.Equal(new DateTime(2024, 12, 31, 23, 59, 59, DateTimeKind.Utc).AddTicks(9_999_990), ends[^1]);
    }

    /// <summary>
    /// A range that opens after the caller's today values nothing (ADR-0118 D2): a 200 with
    /// the combined line and no point on it, no line per account, and no summary, as a Net
    /// worth range after today has no points and a Capital gains or Investment income one no
    /// sale or payment. With no end named it is the same, not the reversed window from today
    /// to its start. An id that is not a brokerage is still refused.
    /// Mutation caught: the range's start valued as its one point (the rule before), a
    /// start-only range read as reversed (today's one point), or the summary computed over it.
    /// </summary>
    [Fact]
    public async Task A_range_wholly_after_today_has_no_points_and_no_summary()
    {
        var (ledger, brokerageId) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        foreach (var range in new[]
                 {
                     "dateMode=Static&from=2025-03-01T00:00:00Z&to=2025-09-01T00:00:00Z",
                     "dateMode=Static&from=2025-03-01T00:00:00Z",
                 })
        {
            var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
                range + "&showEachAccount=true&today=2024-12-15")));
            var line = Assert.Single(Lines(body));
            Assert.Equal("ledger", line.GetProperty("scope").GetString());
            Assert.Empty(line.GetProperty("points").EnumerateArray());
            Assert.Equal(JsonValueKind.Null, body.GetProperty("summary").ValueKind);

            var one = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
                $"{range}&accountIds={brokerageId}&today=2024-12-15")));
            var only = Assert.Single(Lines(one));
            Assert.Equal(("account", brokerageId), (only.GetProperty("scope").GetString(), only.GetProperty("accountId").GetGuid()));
            Assert.Empty(only.GetProperty("points").EnumerateArray());
            Assert.Equal(JsonValueKind.Null, one.GetProperty("summary").ValueKind);

            var refused = await client.GetAsync(Url(ledger.LedgerId, $"{range}&accountIds={Guid.NewGuid()}&today=2024-12-15"));
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        // The control: the same range read on a day inside it ends at that day.
        var inside = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Static&from=2025-03-01T00:00:00Z&to=2025-09-01T00:00:00Z&today=2025-05-15")));
        Assert.Equal(3, Assert.Single(Lines(inside)).GetProperty("points").GetArrayLength());
        Assert.Equal(JsonValueKind.Object, inside.GetProperty("summary").ValueKind);
    }

    [Theory]
    [InlineData("interval=Day")]               // refused by the engine, not answered in months
    [InlineData("interval=None")]
    [InlineData("interval=Fortnightly")]
    [InlineData("accountId=not-a-guid")]
    [InlineData("from=not-a-date")]
    [InlineData("to=not-a-date")]
    [InlineData("today=15-12-2024")]
    [InlineData("dateMode=Rolling")]
    [InlineData("windowUnit=Fortnight")]
    [InlineData("windowCount=three")]
    [InlineData("dateMode=Sliding&windowCount=0")]
    [InlineData("from=1990-01-01T00:00:00Z&to=2050-01-01T00:00:00Z&interval=Month&today=2050-01-01")]
    public async Task A_bad_request_is_a_400_and_not_an_answer_to_another_question(string query)
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, query));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("error", await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_accountId_that_is_not_one_of_the_ledgers_brokerages_is_a_400_and_not_an_empty_series()
    {
        // The scalar report refuses the same ids (ReturnsEndpointTests), so the two agree:
        // unknown, another ledger's, a bank account and a holdings sibling are refused,
        // and the ledger's own brokerage answers (the positive control).
        var (ledger, brokerageId) = await SeedAsync();
        var bank = await ledger.AddBankAccountAsync("Checking");
        var sibling = (await Db.NewDbContext().Accounts.FindAsync(brokerageId))!.HoldingsAccountId!.Value;
        var (_, otherBrokerage) = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, ledger);

        var own = await client.GetAsync(Url(ledger.LedgerId, $"accountId={brokerageId}&today=2024-12-15"));
        Assert.Equal(HttpStatusCode.OK, own.StatusCode);

        // The legacy accountId reads as a list of one, so it is refused as accountIds is.
        foreach (var key in new[] { "accountId", "accountIds" })
        {
            foreach (var id in new[] { Guid.NewGuid(), bank.Id, sibling, otherBrokerage })
            {
                var response = await client.GetAsync(Url(ledger.LedgerId, $"{key}={id}&today=2024-12-15"));
                Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
                var text = await response.Content.ReadAsStringAsync();
                Assert.Equal(
                    "accountIds must name the ledger's investment accounts.",
                    JsonDocument.Parse(text).RootElement.GetProperty("error").GetString());
                Assert.DoesNotContain(otherBrokerage.ToString(), text, StringComparison.OrdinalIgnoreCase);
            }
        }
    }

    /// <summary>Two brokerages of one ledger, each funded and holding the security.</summary>
    private async Task<(SyntheticLedger Ledger, Guid AId, Guid BId)> SeedTwoAsync()
    {
        var (ledger, a) = await SeedAsync();
        var bank = await ledger.AddBankAccountAsync("Savings");
        var b = await ledger.AddInvestmentAccountAsync("Brokerage B");
        await ledger.AddTransactionPairAsync(b.Id, bank.Id, 4_000m, Utc(2024, 4, 10));
        await ledger.AddTransactionPairAsync(b.Id, a, 1_000m, Utc(2024, 6, 10));
        return (ledger, a, b.Id);
    }

    private static List<JsonElement> Lines(JsonElement body) => body.GetProperty("series").EnumerateArray().ToList();

    [Fact]
    public async Task Several_accountIds_draw_the_combined_line_then_each_account_when_asked()
    {
        var (ledger, a, b) = await SeedTwoAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            $"accountIds={b}&accountIds={a}&showEachAccount=true&today=2024-12-15")));

        var lines = Lines(body);
        Assert.Equal(3, lines.Count);
        Assert.Equal("accounts", lines[0].GetProperty("scope").GetString());
        Assert.Equal(JsonValueKind.Null, lines[0].GetProperty("accountId").ValueKind);
        Assert.Equal([b, a], lines[0].GetProperty("accountIds").EnumerateArray().Select(e => e.GetGuid()));
        Assert.Equal("USD", lines[0].GetProperty("currencyCode").GetString());
        Assert.Equal([a, b], lines.Skip(1).Select(l => l.GetProperty("accountId").GetGuid()));
        Assert.All(lines.Skip(1), l =>
        {
            Assert.Equal("account", l.GetProperty("scope").GetString());
            Assert.Equal(JsonValueKind.Null, l.GetProperty("accountIds").ValueKind);
        });

        var summary = body.GetProperty("summary");
        Assert.Equal("accounts", summary.GetProperty("scope").GetString());
        foreach (var name in new[]
                 {
                     "startDate", "endDate", "startValue", "endValue", "netContributions", "contributionsIn",
                     "contributionsOut", "gain", "moneyWeightedReturn", "timeWeightedReturn", "timeWeightedCumulative", "currencyCode",
                 })
            Assert.True(summary.TryGetProperty(name, out _), $"summary is missing {name}");
        // The payment from A to B is inside the group: only the bank's money came in.
        Assert.Equal(10_000m + 4_000m, summary.GetProperty("contributionsIn").GetDecimal());
        Assert.Equal(0m, summary.GetProperty("contributionsOut").GetDecimal());

        // Without showEachAccount (absent is off) the combined line stands alone.
        var alone = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            $"accountIds={a}&accountIds={b}&today=2024-12-15")));
        Assert.Equal("accounts", Assert.Single(Lines(alone)).GetProperty("scope").GetString());
    }

    [Theory]
    // The keys accountIds and showEachAccount replace are still read (an open tab from before
    // the release): accountId as a list of one, includeAccounts as showEachAccount, but only
    // with no accountId, whose line always stood alone. The new keys win over the old.
    [InlineData("accountId={a}", new[] { "account" })]
    [InlineData("accountId={a}&includeAccounts=true", new[] { "account" })]
    [InlineData("includeAccounts=true", new[] { "ledger", "account", "account" })]
    [InlineData("includeAccounts=false", new[] { "ledger" })]
    [InlineData("showEachAccount=false&includeAccounts=true", new[] { "ledger" })]
    [InlineData("showEachAccount=true", new[] { "ledger", "account", "account" })]
    [InlineData("accountIds={b}&accountId={a}", new[] { "account" })]
    [InlineData("accountIds={a}&accountIds={b}&includeAccounts=true", new[] { "accounts", "account", "account" })]
    public async Task The_legacy_keys_read_as_before(string query, string[] scopes)
    {
        var (ledger, a, b) = await SeedTwoAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            query.Replace("{a}", a.ToString(), StringComparison.Ordinal)
                 .Replace("{b}", b.ToString(), StringComparison.Ordinal) + "&today=2024-12-15")));

        var lines = Lines(body);
        Assert.Equal(scopes, lines.Select(l => l.GetProperty("scope").GetString()));
        if (query.StartsWith("accountIds={b}&accountId", StringComparison.Ordinal))
            Assert.Equal(b, lines[0].GetProperty("accountId").GetGuid());
        else if (scopes is ["account"])
            Assert.Equal(a, lines[0].GetProperty("accountId").GetGuid());
    }

    [Theory]
    [InlineData("accountIds=not-a-guid", "accountIds must be GUIDs.")]
    [InlineData("showEachAccount=true&showEachAccount=false", "showEachAccount must be given once.")]
    [InlineData("accountId=x&accountId=y", "accountId must be given once.")]
    public async Task The_account_keys_are_read_by_the_one_readers_rules(string query, string error)
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, query + "&today=2024-12-15"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(error, JsonDocument.Parse(await response.Content.ReadAsStringAsync())
            .RootElement.GetProperty("error").GetString());
    }

    /// <summary>
    /// The summary rides in the series response and is what <c>/reports/returns</c> answers
    /// for the same scope and window: since inception to the caller's today, for the ledger
    /// and for one account, figure for figure on the wire.
    /// </summary>
    [Fact]
    public async Task The_summary_is_what_the_returns_endpoint_answers_for_the_same_scope_and_window()
    {
        var (ledger, a, _) = await SeedTwoAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        foreach (var (seriesQuery, scalarQuery) in new[]
                 {
                     ("today=2024-12-15", "today=2024-12-15"),
                     ($"accountIds={a}&today=2024-12-15", $"accountId={a}&today=2024-12-15"),
                 })
        {
            var summary = (await BodyAsync(await client.GetAsync(Url(ledger.LedgerId, seriesQuery))))
                .GetProperty("summary");
            var scalar = await BodyAsync(await client.GetAsync(
                $"/api/ledgers/{ledger.LedgerId}/reports/returns?{scalarQuery}"));

            foreach (var name in new[]
                     {
                         "scope", "startDate", "endDate", "startValue", "endValue", "netContributions",
                         "contributionsIn", "contributionsOut", "contributionsBySource", "gain",
                         "moneyWeightedReturn", "moneyWeightedUnavailableReason", "timeWeightedReturn",
                         "timeWeightedCumulative", "timeWeightedUnavailableReason", "timeWeightedCoveredYears", "timeWeightedCoveredDays",
                         "accounts", "currencyCode", "rateUnavailable",
                     })
                Assert.Equal(scalar.GetProperty(name).GetRawText(), summary.GetProperty(name).GetRawText());
        }
    }

    [Theory]
    // A value by its number, names joined by a comma, a key given twice: each refused by
    // the one reader's rules (ADR-0104 D5), naming the key, never read as some value.
    [InlineData("interval=2", "interval must be Month, Quarter or Year.")]
    [InlineData("dateMode=Static,Sliding", "dateMode must be Static or Sliding.")]
    [InlineData("windowUnit=Month&windowUnit=Year", "windowUnit must be given once.")]
    [InlineData("dateMode=Sliding&dateMode=Static", "dateMode must be given once.")]
    [InlineData("interval=Month&interval=Year", "interval must be given once.")]
    [InlineData("includeAccounts=true&includeAccounts=false", "includeAccounts must be given once.")]
    public async Task A_parameter_is_read_by_the_one_readers_rules(string query, string error)
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, query + "&today=2024-12-15"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal(error, body.GetProperty("error").GetString());
    }

    [Fact]
    public async Task A_sliding_window_that_does_not_say_is_aligned_to_its_periods_and_twelve_long()
    {
        // As the Returns view and run_saved_report read the same keys: windowAlign absent is
        // aligned, and windowCount absent is the one default set's twelve.
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var aligned = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Sliding&windowCount=3&windowUnit=Month&today=2024-12-15")));
        var unsaid = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Sliding&today=2024-12-15")));
        var said = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId,
            "dateMode=Sliding&windowCount=12&windowUnit=Month&windowAlign=true&today=2024-12-15")));

        Assert.Equal(Utc(2024, 10, 1), aligned.GetProperty("from").GetDateTime().ToUniversalTime());
        Assert.Equal(said.GetProperty("from").GetDateTime(), unsaid.GetProperty("from").GetDateTime());
        Assert.Equal(said.GetProperty("to").GetDateTime(), unsaid.GetProperty("to").GetDateTime());
    }

    [Fact]
    public async Task With_every_key_absent_it_answers_as_it_did()
    {
        // The Returns report's own defaults where they differ from the aggregation's: since
        // inception rather than twelve months, by month, the ledger's series alone.
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId)));

        Assert.Equal("month", body.GetProperty("interval").GetString());
        var from = body.GetProperty("from").GetDateTime();
        Assert.Equal((2024, 2), (from.Year, from.Month));
        var series = Assert.Single(body.GetProperty("series").EnumerateArray().ToList());
        Assert.Equal("ledger", series.GetProperty("scope").GetString());
    }

    [Fact]
    public async Task A_daily_interval_names_what_is_accepted()
    {
        var (ledger, _) = await SeedAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var response = await client.GetAsync(Url(ledger.LedgerId, "interval=Day"));

        Assert.Contains("month, quarter or year", await response.Content.ReadAsStringAsync(),
            StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_ledger_with_no_investments_is_a_200_with_no_index()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);

        var body = await BodyAsync(await client.GetAsync(Url(ledger.LedgerId, "today=2024-12-15")));

        var series = Assert.Single(body.GetProperty("series").EnumerateArray().ToList());
        foreach (var point in series.GetProperty("points").EnumerateArray())
        {
            Assert.Equal(JsonValueKind.Null, point.GetProperty("index").ValueKind);
            Assert.Equal(JsonValueKind.String, point.GetProperty("indexUnavailableReason").ValueKind);
        }
    }

    [Fact]
    public async Task Another_ledgers_series_is_not_readable()
    {
        var (alice, _) = await SeedAsync();
        var (bob, bobBrokerage) = await SeedAsync();
        // The session cookie is the identity here; dev auth would stand in for a user
        // who can read every ledger.
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, alice);

        // Positive control: the caller's own ledger answers with a series.
        var own = await BodyAsync(await client.GetAsync(Url(alice.LedgerId, "includeAccounts=true&today=2024-12-15")));
        Assert.NotEmpty(own.GetProperty("series").EnumerateArray());

        var cross = await client.GetAsync(Url(bob.LedgerId, "includeAccounts=true&today=2024-12-15"));

        // Empty, not an error and not bob's data: RLS shows no brokerage, so the ledger
        // line carries no index and no account line exists.
        var text = await cross.Content.ReadAsStringAsync();
        Assert.DoesNotContain(bobBrokerage.ToString(), text, StringComparison.OrdinalIgnoreCase);
        if (cross.StatusCode == HttpStatusCode.OK)
        {
            var line = Assert.Single(JsonDocument.Parse(text).RootElement.GetProperty("series").EnumerateArray().ToList());
            foreach (var point in line.GetProperty("points").EnumerateArray())
                Assert.Equal(JsonValueKind.Null, point.GetProperty("index").ValueKind);
        }
    }
}
