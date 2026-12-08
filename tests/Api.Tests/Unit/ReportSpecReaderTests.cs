using System.Text.Json;

using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Primitives;

using Coffer.Api.Contracts;
using Coffer.Api.Endpoints;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// <see cref="ReportsEndpoints.ReadSpec(Guid, JsonElement, out ReportSpec?)"/> and its
/// query-string twin: the one reader of a report spec (ADR-0104 D5, the one default set). A stored
/// spec and a request fill an absent key with the same default set the SPA fills in, so a
/// saved report asks one question wherever it runs; an explicit key wins; a list reads
/// from a JSON array or a repeated key alike; a legacy <c>tagId</c> reads as a list of one;
/// a list and the text are bounded.
/// </summary>
public sealed class ReportSpecReaderTests
{
    private static readonly Guid LedgerId = Guid.NewGuid();
    private static readonly Guid TagA = Guid.Parse("00000000-0000-0000-0000-00000000000a");
    private static readonly Guid TagB = Guid.Parse("00000000-0000-0000-0000-00000000000b");

    private static ReportSpec Stored(string json)
    {
        using var doc = JsonDocument.Parse(json);
        Assert.Null(ReportsEndpoints.ReadSpec(LedgerId, doc.RootElement, out var spec));
        return spec!;
    }

    private static string? StoredProblem(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return ReportsEndpoints.ReadSpec(LedgerId, doc.RootElement, out _);
    }

    private static QueryCollection Query(params (string Key, string[] Values)[] pairs) =>
        new(pairs.ToDictionary(p => p.Key, p => new StringValues(p.Values)));

    [Fact]
    public void A_sparse_stored_spec_reads_with_the_one_default_set()
    {
        // The defaults the server used to fill (Static, no bucket, unaligned) answered a
        // different question from the SPA's for the same stored row.
        var spec = Stored("""{"view":"chart"}""");

        Assert.Equal(LedgerId, spec.LedgerId);
        Assert.Equal(ReportMeasure.Spending, spec.Measure);
        Assert.Equal(ReportGroupBy.Category, spec.GroupBy);
        Assert.Equal(ReportTimeBucket.Month, spec.TimeBucket);
        Assert.Equal(ReportDateMode.Sliding, spec.DateMode);
        Assert.Equal(12, spec.WindowCount);
        Assert.Equal(ReportWindowUnit.Month, spec.WindowUnit);
        Assert.True(spec.WindowAlignToPeriod);
        Assert.False(spec.WindowComplete);
        Assert.False(spec.Rollup);
        Assert.Null(spec.TopN);
        Assert.Equal(ReportDateBasis.Posted, spec.DateBasis);
        Assert.Null(spec.Compare);
        // No filter.
        Assert.Null(spec.AccountIds);
        Assert.Null(spec.CategoryIds);
        Assert.Null(spec.Payees);
        Assert.False(spec.NoPayee);
        Assert.Null(spec.TagIds);
        Assert.False(spec.Untagged);
        Assert.Null(spec.MinAmount);
        Assert.Null(spec.MaxAmount);
        Assert.Null(spec.Text);
        Assert.Null(spec.Cleared);
    }

    [Fact]
    public void An_empty_query_reads_as_the_same_defaults_as_an_empty_stored_spec()
    {
        Assert.Null(ReportsEndpoints.ReadSpec(LedgerId, Query(), out var fromQuery));
        var fromStored = Stored("{}");

        Assert.Equal(
            (fromStored.Measure, fromStored.GroupBy, fromStored.TimeBucket, fromStored.DateMode, fromStored.WindowCount,
                fromStored.WindowUnit, fromStored.WindowAlignToPeriod, fromStored.DateBasis),
            (fromQuery!.Measure, fromQuery.GroupBy, fromQuery.TimeBucket, fromQuery.DateMode, fromQuery.WindowCount,
                fromQuery.WindowUnit, fromQuery.WindowAlignToPeriod, fromQuery.DateBasis));
    }

    [Fact]
    public void Explicit_keys_win_over_the_defaults()
    {
        var spec = Stored("""
            {"measure":"Net","groupBy":"Payee","bucket":"None","dateMode":"Static",
             "from":"2026-01-01T00:00:00Z","to":"2026-02-01T00:00:00Z",
             "windowAlign":false,"rollup":true,"topN":5,"dateBasis":"Tax","compare":"PreviousYear"}
            """);

        Assert.Equal(ReportMeasure.Net, spec.Measure);
        Assert.Equal(ReportGroupBy.Payee, spec.GroupBy);
        Assert.Equal(ReportTimeBucket.None, spec.TimeBucket);
        Assert.Equal(ReportDateMode.Static, spec.DateMode);
        // A fixed range gets no window count: the default is a sliding window's.
        Assert.Null(spec.WindowCount);
        Assert.Equal(new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), spec.FromUtc);
        Assert.Equal(new DateTime(2026, 2, 1, 0, 0, 0, DateTimeKind.Utc), spec.ToUtc);
        Assert.False(spec.WindowAlignToPeriod);
        Assert.True(spec.Rollup);
        Assert.Equal(5, spec.TopN);
        Assert.Equal(ReportDateBasis.Tax, spec.DateBasis);
        Assert.Equal(ReportCompare.PreviousYear, spec.Compare);
    }

    [Fact]
    public void A_null_reads_as_absent()
    {
        var spec = Stored("""{"bucket":null,"windowCount":null,"tagIds":null,"text":null}""");

        Assert.Equal(ReportTimeBucket.Month, spec.TimeBucket);
        Assert.Equal(12, spec.WindowCount);
        Assert.Null(spec.TagIds);
        Assert.Null(spec.Text);
    }

    [Fact]
    public void Every_filter_reads_from_a_stored_array_and_from_a_repeated_key_alike()
    {
        var accountA = Guid.NewGuid();
        var accountB = Guid.NewGuid();
        var category = Guid.NewGuid();
        var stored = Stored($$"""
            {"accountIds":["{{accountA}}","{{accountB}}"],"categoryIds":["{{category}}"],
             "payees":["Payee A","(no payee)"],"noPayee":true,"tagIds":["{{TagA}}"],"untagged":true,
             "minAmount":10.5,"maxAmount":250,"text":"  Corner  ","cleared":"NotCleared",
             "windowComplete":true}
            """);
        Assert.Null(ReportsEndpoints.ReadSpec(LedgerId, Query(
            ("accountIds", [accountA.ToString(), accountB.ToString()]),
            ("categoryIds", [category.ToString()]),
            ("payees", ["Payee A", "(no payee)"]),
            ("noPayee", ["true"]),
            ("tagIds", [TagA.ToString()]),
            ("untagged", ["true"]),
            ("minAmount", ["10.5"]),
            ("maxAmount", ["250"]),
            ("text", ["  Corner  "]),
            ("cleared", ["NotCleared"]),
            ("windowComplete", ["true"])), out var queried));

        foreach (var spec in new[] { stored, queried! })
        {
            Assert.Equal([accountA, accountB], spec.AccountIds);
            Assert.Equal([category], spec.CategoryIds);
            // A payee typed as "(no payee)" is a name like any other; the transactions with
            // no payee are the flag.
            Assert.Equal(["Payee A", "(no payee)"], spec.Payees);
            Assert.True(spec.NoPayee);
            Assert.Equal([TagA], spec.TagIds);
            Assert.True(spec.Untagged);
            Assert.Equal(10.5m, spec.MinAmount);
            Assert.Equal(250m, spec.MaxAmount);
            Assert.Equal("Corner", spec.Text);
            Assert.Equal(ReportCleared.NotCleared, spec.Cleared);
            Assert.True(spec.WindowComplete);
        }
    }

    [Fact]
    public void A_legacy_tag_id_reads_as_a_list_of_one_and_joins_a_list_beside_it()
    {
        Assert.Equal([TagA], Stored($$"""{"tagId":"{{TagA}}"}""").TagIds);
        Assert.Null(ReportsEndpoints.ReadSpec(LedgerId, Query(("tagId", [TagA.ToString()])), out var queried));
        Assert.Equal([TagA], queried!.TagIds);

        Assert.Equal([TagB, TagA], Stored($$"""{"tagIds":["{{TagB}}"],"tagId":"{{TagA}}"}""").TagIds);
        // Named twice, counted once.
        Assert.Equal([TagA], Stored($$"""{"tagIds":["{{TagA}}"],"tagId":"{{TagA}}"}""").TagIds);
    }

    [Fact]
    public void A_flag_in_a_url_is_on_when_present_and_off_only_when_it_says_false()
    {
        Assert.Null(ReportsEndpoints.ReadSpec(LedgerId, Query(("rollup", [""]), ("windowAlign", ["false"])), out var spec));

        Assert.True(spec!.Rollup);
        Assert.False(spec.WindowAlignToPeriod);
    }

    [Fact]
    public void A_stored_spec_has_complete_periods_only_on_a_sliding_window_aligned_to_its_periods()
    {
        // A fixed range picked after "Last month" keeps the flag in the SPA's search, and a
        // save stores it. The app never sends it for such a range, so the stored spec reads
        // without it too, or the same saved report would run in the app and fail elsewhere.
        Assert.False(Stored("""{"dateMode":"Static","from":"2026-01-01T00:00:00Z","windowComplete":true,"windowAlign":true}""").WindowComplete);
        Assert.False(Stored("""{"windowAlign":false,"windowComplete":true}""").WindowComplete);
        Assert.True(Stored("""{"windowCount":1,"windowComplete":true}""").WindowComplete);

        // A request asks what it sends: the flag on a fixed range is still read, for the
        // window to refuse.
        Assert.Null(ReportsEndpoints.ReadSpec(LedgerId, Query(("dateMode", ["Static"]), ("windowComplete", ["true"])), out var queried));
        Assert.True(queried!.WindowComplete);
    }

    [Fact]
    public void A_list_reads_each_value_once_however_often_it_is_named()
    {
        var spec = Stored($$"""{"tagIds":[{{string.Join(",", Enumerable.Repeat($"\"{TagA}\"", ReportsEndpoints.MaxSpecListLength - 1))}},"{{TagB}}"]}""");

        Assert.Equal([TagA, TagB], spec.TagIds);
    }

    [Fact]
    public void A_list_as_long_as_the_cap_and_text_as_long_as_its_cap_are_read()
    {
        var ids = Enumerable.Range(0, ReportsEndpoints.MaxSpecListLength).Select(_ => Guid.NewGuid()).ToList();
        var spec = Stored(JsonSerializer.Serialize(new
        {
            accountIds = ids,
            payees = ids.Select(id => $"Payee {id}"),
            text = new string('t', ReportsEndpoints.MaxSpecTextLength),
        }));

        Assert.Equal(ids, spec.AccountIds);
        Assert.Equal(ReportsEndpoints.MaxSpecListLength, spec.Payees!.Count);
        Assert.Equal(ReportsEndpoints.MaxSpecTextLength, spec.Text!.Length);
    }

    [Theory]
    [InlineData("accountIds", "accountIds must be at most 1000 GUIDs.")]
    [InlineData("categoryIds", "categoryIds must be at most 1000 GUIDs.")]
    [InlineData("tagIds", "tagIds must be at most 1000 GUIDs.")]
    [InlineData("payees", "payees must be at most 1000 names.")]
    public void A_list_longer_than_the_cap_is_refused_on_both_paths(string key, string message)
    {
        // Counted as given, before any is dropped as a repeat: the cap bounds the reading.
        var values = Enumerable.Repeat(TagA.ToString(), ReportsEndpoints.MaxSpecListLength + 1).ToArray();

        Assert.Equal(message, StoredProblem(JsonSerializer.Serialize(new Dictionary<string, string[]> { [key] = values })));
        Assert.Equal(message, ReportsEndpoints.ReadSpec(LedgerId, Query((key, values)), out _));
    }

    [Fact]
    public void Text_longer_than_its_cap_is_refused_on_both_paths()
    {
        var text = new string('t', ReportsEndpoints.MaxSpecTextLength + 1);

        Assert.Equal("text must be at most 500 characters.", StoredProblem(JsonSerializer.Serialize(new { text })));
        Assert.Equal("text must be at most 500 characters.", ReportsEndpoints.ReadSpec(LedgerId, Query(("text", [text])), out _));
        // Measured once trimmed, as it is kept.
        Assert.Null(StoredProblem(JsonSerializer.Serialize(new { text = $"  {new string('t', ReportsEndpoints.MaxSpecTextLength)}  " })));
    }

    [Theory]
    [InlineData("""{"measure":"Sideways"}""", "measure must be Spending, Income or Net.")]
    [InlineData("""{"measure":"1"}""", "measure must be Spending, Income or Net.")]
    [InlineData("""{"measure":["Spending","Income"]}""", "measure must be given once.")]
    [InlineData("""{"bucket":"Fortnight"}""", "bucket must be None, Day, Month, Quarter or Year.")]
    [InlineData("""{"dateBasis":"Settled"}""", "dateBasis must be Posted or Tax.")]
    [InlineData("""{"compare":"Yesterday"}""", "compare must be PreviousPeriod or PreviousYear.")]
    [InlineData("""{"cleared":"Maybe"}""", "cleared must be Cleared or NotCleared.")]
    [InlineData("""{"minAmount":-1}""", "minAmount must be a number, 0 or more.")]
    [InlineData("""{"accountIds":["first"]}""", "accountIds must be GUIDs.")]
    [InlineData("""{"tagIds":[{"id":"x"}]}""", "tagIds must be GUIDs.")]
    [InlineData("""{"tagId":"first"}""", "tagId must be a GUID.")]
    [InlineData("""{"windowCount":"lots"}""", "windowCount must be a whole number.")]
    [InlineData("""{"from":"whenever"}""", "from must be an ISO-8601 instant.")]
    [InlineData("""[]""", "A report spec must be a JSON object.")]
    public void A_value_it_cannot_read_is_refused_with_a_message_rather_than_defaulted(string json, string message)
    {
        Assert.Equal(message, StoredProblem(json));
    }
}
