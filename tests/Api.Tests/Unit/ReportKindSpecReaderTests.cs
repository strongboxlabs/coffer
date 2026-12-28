using System.Text.Json;

using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Primitives;

using Coffer.Api.Contracts;
using Coffer.Api.Endpoints;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// <see cref="ReportKindSpecReader"/>: each report kind's own keys (ADR-0118), read after the
/// one spec reader from the same values, so a request and a stored spec read alike. An absent
/// key takes the kind's one default; a value the kind does not offer is refused, never
/// defaulted; a scalar given twice is refused; Returns reads its legacy keys.
/// </summary>
public sealed class ReportKindSpecReaderTests
{
    private static readonly Guid LedgerId = Guid.NewGuid();
    private static readonly Guid AccountA = Guid.Parse("00000000-0000-0000-0000-0000000000a1");
    private static readonly Guid AccountB = Guid.Parse("00000000-0000-0000-0000-0000000000b2");
    private static readonly Guid SecurityA = Guid.Parse("00000000-0000-0000-0000-0000000000c3");
    private static readonly Guid SecurityB = Guid.Parse("00000000-0000-0000-0000-0000000000d4");

    private delegate string? Reader<T>(ReportSpec core, Func<string, IReadOnlyList<string?>> values, out T? spec);

    private static QueryCollection Query(params (string Key, string[] Values)[] pairs) =>
        new(pairs.ToDictionary(p => p.Key, p => new StringValues(p.Values)));

    /// <summary>The kind's reading of a stored spec, after the one reader's.</summary>
    private static string? FromStored<T>(Reader<T> read, string json, out T? spec)
    {
        spec = default;
        using var doc = JsonDocument.Parse(json);
        if (ReportsEndpoints.ReadSpec(LedgerId, doc.RootElement, out var core) is { } problem) return problem;
        return read(core!, ReportsEndpoints.StoredValues(doc.RootElement), out spec);
    }

    /// <summary>The kind's reading of a request, after the one reader's.</summary>
    private static string? FromQuery<T>(Reader<T> read, QueryCollection q, out T? spec)
    {
        spec = default;
        if (ReportsEndpoints.ReadSpec(LedgerId, q, out var core) is { } problem) return problem;
        return read(core!, name => q[name], out spec);
    }

    private static T Stored<T>(Reader<T> read, string json)
    {
        Assert.Null(FromStored(read, json, out var spec));
        return spec!;
    }

    private static T Queried<T>(Reader<T> read, params (string Key, string[] Values)[] pairs)
    {
        Assert.Null(FromQuery(read, Query(pairs), out var spec));
        return spec!;
    }

    // ---- Net worth ------------------------------------------------------------------

    [Fact]
    public void Net_worth_defaults_to_the_one_default_range_by_month_over_every_account()
    {
        foreach (var spec in new[] { Stored<NetWorthSpec>(ReportKindSpecReader.ReadNetWorth, """{"kind":"net-worth"}"""),
                                     Queried<NetWorthSpec>(ReportKindSpecReader.ReadNetWorth) })
        {
            Assert.Equal(LedgerId, spec.Window.LedgerId);
            Assert.Equal(ReportTimeBucket.Month, spec.Window.TimeBucket);
            Assert.Equal(ReportDateMode.Sliding, spec.Window.DateMode);
            Assert.Equal(12, spec.Window.WindowCount);
            Assert.Equal(ReportWindowUnit.Month, spec.Window.WindowUnit);
            Assert.True(spec.Window.WindowAlignToPeriod);
            Assert.Null(spec.AccountIds);
        }
    }

    [Theory]
    [InlineData("Day", ReportTimeBucket.Day)]
    [InlineData("quarter", ReportTimeBucket.Quarter)]
    [InlineData("Year", ReportTimeBucket.Year)]
    public void Net_worth_reads_its_period_and_accounts(string bucket, ReportTimeBucket expected)
    {
        var spec = Stored<NetWorthSpec>(ReportKindSpecReader.ReadNetWorth,
            $$"""{"kind":"net-worth","bucket":"{{bucket}}","accountIds":["{{AccountA}}","{{AccountB}}"]}""");

        Assert.Equal(expected, spec.Window.TimeBucket);
        Assert.Equal([AccountA, AccountB], spec.AccountIds);
    }

    [Fact]
    public void Net_worth_refuses_no_period_and_a_range_with_no_start()
    {
        Assert.Equal("bucket must be Day, Month, Quarter or Year.",
            FromStored<NetWorthSpec>(ReportKindSpecReader.ReadNetWorth, """{"kind":"net-worth","bucket":"None"}""", out _));
        Assert.Equal("from must be given: Net worth needs a range with a start.",
            FromStored<NetWorthSpec>(ReportKindSpecReader.ReadNetWorth,
                """{"kind":"net-worth","dateMode":"Static","to":"2026-02-01T00:00:00Z"}""", out _));
        // A fixed range with a start reads.
        var fixedRange = Stored<NetWorthSpec>(ReportKindSpecReader.ReadNetWorth,
            """{"kind":"net-worth","dateMode":"Static","from":"2026-01-01T00:00:00Z"}""");
        Assert.Equal(new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), fixedRange.Window.FromUtc);
    }

    // ---- As of ----------------------------------------------------------------------

    [Theory]
    [InlineData("Today", ReportAsOfPreset.Today)]
    [InlineData("endoflastmonth", ReportAsOfPreset.EndOfLastMonth)]
    [InlineData("EndOfLastQuarter", ReportAsOfPreset.EndOfLastQuarter)]
    [InlineData("ENDOFLASTYEAR", ReportAsOfPreset.EndOfLastYear)]
    public void As_of_reads_a_preset_by_its_name_in_any_case(string raw, ReportAsOfPreset expected)
    {
        var spec = Queried<BalancesSpec>(ReportKindSpecReader.ReadBalances, ("asOf", [raw]));

        Assert.Equal(new ReportAsOf(expected, null), spec.AsOf);
    }

    [Fact]
    public void As_of_reads_a_day_as_fixed_and_defaults_to_today()
    {
        Assert.Equal(new ReportAsOf(null, new DateOnly(2026, 10, 31)),
            Stored<BalancesSpec>(ReportKindSpecReader.ReadBalances, """{"kind":"balances","asOf":"2026-10-31"}""").AsOf);
        Assert.Equal(ReportAsOf.Today, Stored<BalancesSpec>(ReportKindSpecReader.ReadBalances, """{"kind":"balances"}""").AsOf);
        Assert.Equal(ReportAsOf.Today, Stored<BalancesSpec>(ReportKindSpecReader.ReadBalances, """{"kind":"balances","asOf":null}""").AsOf);
    }

    [Theory]
    [InlineData("Yesterday")]
    [InlineData("1")]
    [InlineData("2026-13-01")]
    [InlineData("2026-10-31T00:00:00Z")]
    [InlineData("31/10/2026")]
    public void As_of_refuses_anything_but_a_preset_or_a_day(string raw)
    {
        const string message = "asOf must be Today, EndOfLastMonth, EndOfLastQuarter, EndOfLastYear or a yyyy-MM-dd date.";
        Assert.Equal(message, FromQuery<BalancesSpec>(ReportKindSpecReader.ReadBalances, Query(("asOf", [raw])), out _));
        Assert.Equal(message, FromQuery<PortfolioSpec>(ReportKindSpecReader.ReadPortfolio, Query(("asOf", [raw])), out _));
        Assert.Equal(message, FromQuery<AllocationSpec>(ReportKindSpecReader.ReadAllocation, Query(("asOf", [raw])), out _));
    }

    [Theory]
    [InlineData("2026-03-15", ReportAsOfPreset.Today, "2026-03-15")]
    [InlineData("2026-03-15", ReportAsOfPreset.EndOfLastMonth, "2026-02-28")]
    [InlineData("2026-01-01", ReportAsOfPreset.EndOfLastMonth, "2025-12-31")]
    [InlineData("2026-05-20", ReportAsOfPreset.EndOfLastQuarter, "2026-03-31")]
    [InlineData("2026-01-15", ReportAsOfPreset.EndOfLastQuarter, "2025-12-31")]
    [InlineData("2026-12-31", ReportAsOfPreset.EndOfLastQuarter, "2026-09-30")]
    [InlineData("2026-07-01", ReportAsOfPreset.EndOfLastQuarter, "2026-06-30")]
    [InlineData("2026-11-28", ReportAsOfPreset.EndOfLastYear, "2025-12-31")]
    public void A_preset_resolves_by_the_calendar(string today, ReportAsOfPreset preset, string expected)
    {
        Assert.Equal(DateOnly.Parse(expected, System.Globalization.CultureInfo.InvariantCulture),
            new ReportAsOf(preset, null).Resolve(DateOnly.Parse(today, System.Globalization.CultureInfo.InvariantCulture)));
    }

    [Fact]
    public void A_fixed_day_resolves_to_itself_up_to_today_and_is_refused_after_it()
    {
        var today = new DateOnly(2026, 11, 28);

        Assert.Equal(today, new ReportAsOf(null, today).Resolve(today));
        Assert.Equal(new DateOnly(2026, 10, 31), new ReportAsOf(null, new DateOnly(2026, 10, 31)).Resolve(today));
        var refused = Assert.Throws<ReportRequestException>(() => new ReportAsOf(null, today.AddDays(1)).Resolve(today));
        Assert.Equal("asOf must be today or earlier.", refused.Message);
    }

    // ---- Groupings ------------------------------------------------------------------

    [Fact]
    public void Each_as_of_kind_has_its_default_grouping()
    {
        Assert.Equal(ReportGrouping.Type, Stored<BalancesSpec>(ReportKindSpecReader.ReadBalances, "{}").Grouping);
        Assert.Equal(ReportGrouping.Security, Stored<PortfolioSpec>(ReportKindSpecReader.ReadPortfolio, "{}").Grouping);
        Assert.Equal(ReportGrouping.AssetClass, Stored<AllocationSpec>(ReportKindSpecReader.ReadAllocation, "{}").Grouping);
    }

    [Theory]
    [InlineData("folder", ReportGrouping.Folder)]
    [InlineData("Type", ReportGrouping.Type)]
    public void Balances_group_by_type_or_folder(string raw, ReportGrouping expected) =>
        Assert.Equal(expected, Queried<BalancesSpec>(ReportKindSpecReader.ReadBalances, ("grouping", [raw])).Grouping);

    [Theory]
    [InlineData("Account", ReportGrouping.Account)]
    [InlineData("security", ReportGrouping.Security)]
    public void Portfolio_groups_by_security_or_account(string raw, ReportGrouping expected) =>
        Assert.Equal(expected, Queried<PortfolioSpec>(ReportKindSpecReader.ReadPortfolio, ("grouping", [raw])).Grouping);

    [Theory]
    [InlineData("AssetClass", ReportGrouping.AssetClass)]
    [InlineData("region", ReportGrouping.Region)]
    [InlineData("Vehicle", ReportGrouping.Vehicle)]
    [InlineData("Security", ReportGrouping.Security)]
    [InlineData("Account", ReportGrouping.Account)]
    public void Allocation_groups_by_its_five_dimensions(string raw, ReportGrouping expected) =>
        Assert.Equal(expected, Queried<AllocationSpec>(ReportKindSpecReader.ReadAllocation, ("grouping", [raw])).Grouping);

    [Theory]
    [InlineData("balances", "Security", "grouping must be Type or Folder.")]
    [InlineData("balances", "Sideways", "grouping must be Type or Folder.")]
    [InlineData("portfolio", "Type", "grouping must be Security or Account.")]
    [InlineData("allocation", "Folder", "grouping must be AssetClass, Region, Vehicle, Security or Account.")]
    [InlineData("allocation", "2", "grouping must be AssetClass, Region, Vehicle, Security or Account.")]
    [InlineData("gains", "Category", "grouping must be Security, Account or TaxTreatment.")]
    [InlineData("investment-income", "TaxTreatment", "grouping must be Category, Security or Account.")]
    public void A_grouping_the_kind_does_not_offer_is_refused(string kind, string raw, string message)
    {
        var json = JsonSerializer.Serialize(new { kind, grouping = raw });
        Assert.Equal(message, kind switch
        {
            "balances" => FromStored<BalancesSpec>(ReportKindSpecReader.ReadBalances, json, out _),
            "portfolio" => FromStored<PortfolioSpec>(ReportKindSpecReader.ReadPortfolio, json, out _),
            "allocation" => FromStored<AllocationSpec>(ReportKindSpecReader.ReadAllocation, json, out _),
            "gains" => FromStored<GainsSpec>(ReportKindSpecReader.ReadGains, json, out _),
            _ => FromStored<IncomeSpec>(ReportKindSpecReader.ReadIncome, json, out _),
        });
    }

    [Theory]
    [InlineData("asOf", "Today", "EndOfLastYear")]
    [InlineData("grouping", "Type", "Folder")]
    public void A_scalar_key_given_twice_is_refused(string key, string first, string second) =>
        Assert.Equal($"{key} must be given once.",
            FromQuery<BalancesSpec>(ReportKindSpecReader.ReadBalances, Query((key, [first, second])), out _));

    // ---- Filters --------------------------------------------------------------------

    [Fact]
    public void Portfolio_reads_its_accounts_and_securities_from_an_array_and_a_repeated_key_alike()
    {
        var stored = Stored<PortfolioSpec>(ReportKindSpecReader.ReadPortfolio,
            $$"""{"kind":"portfolio","accountIds":["{{AccountA}}"],"securityIds":["{{SecurityA}}","{{SecurityB}}","{{SecurityA}}"],"asOf":"EndOfLastMonth"}""");
        var queried = Queried<PortfolioSpec>(ReportKindSpecReader.ReadPortfolio,
            ("accountIds", [AccountA.ToString()]),
            ("securityIds", [SecurityA.ToString(), SecurityB.ToString(), SecurityA.ToString()]),
            ("asOf", ["EndOfLastMonth"]));

        foreach (var spec in new[] { stored, queried })
        {
            Assert.Equal(LedgerId, spec.LedgerId);
            Assert.Equal([AccountA], spec.AccountIds);
            // Each once, in order.
            Assert.Equal([SecurityA, SecurityB], spec.SecurityIds);
            Assert.Equal(new ReportAsOf(ReportAsOfPreset.EndOfLastMonth, null), spec.AsOf);
            Assert.Equal(ReportGrouping.Security, spec.Grouping);
        }
        Assert.Null(Stored<PortfolioSpec>(ReportKindSpecReader.ReadPortfolio, "{}").SecurityIds);
    }

    [Fact]
    public void Security_ids_must_be_guids_and_within_the_cap()
    {
        Assert.Equal("securityIds must be GUIDs.",
            FromStored<PortfolioSpec>(ReportKindSpecReader.ReadPortfolio, """{"securityIds":["first"]}""", out _));
        var values = Enumerable.Repeat(SecurityA.ToString(), ReportsEndpoints.MaxSpecListLength + 1).ToArray();
        Assert.Equal("securityIds must be at most 1000 GUIDs.",
            FromQuery<GainsSpec>(ReportKindSpecReader.ReadGains, Query(("securityIds", values)), out _));
    }

    [Fact]
    public void Tax_treatments_read_by_name_in_any_case_each_once()
    {
        var spec = Stored<GainsSpec>(ReportKindSpecReader.ReadGains,
            """{"kind":"gains","taxTreatments":["taxable","NotSet","Taxable","TaxFree"]}""");

        Assert.Equal([ReportTaxTreatment.Taxable, ReportTaxTreatment.NotSet, ReportTaxTreatment.TaxFree], spec.TaxTreatments);
        Assert.Null(Stored<GainsSpec>(ReportKindSpecReader.ReadGains, "{}").TaxTreatments);
    }

    [Theory]
    [InlineData("Exempt")]
    [InlineData("0")]
    [InlineData("Taxable,TaxFree")]
    public void A_tax_treatment_that_is_not_one_is_refused(string raw) =>
        Assert.Equal("taxTreatments must be Taxable, TaxDeferred, TaxFree, Other or NotSet.",
            FromQuery<GainsSpec>(ReportKindSpecReader.ReadGains, Query(("taxTreatments", [raw])), out _));

    // ---- Capital gains and investment income ----------------------------------------

    [Fact]
    public void Gains_and_income_default_to_no_period_and_their_grouping()
    {
        // The core reads an absent bucket as Month; these two kinds' own default is None.
        var gains = Stored<GainsSpec>(ReportKindSpecReader.ReadGains, """{"kind":"gains"}""");
        Assert.Equal(ReportTimeBucket.None, gains.Bucket);
        Assert.Equal(ReportGrouping.Security, gains.Grouping);
        Assert.Equal(ReportDateMode.Sliding, gains.Window.DateMode);
        Assert.Null(gains.AccountIds);
        Assert.Null(gains.SecurityIds);

        var income = Queried<IncomeSpec>(ReportKindSpecReader.ReadIncome);
        Assert.Equal(ReportTimeBucket.None, income.Bucket);
        Assert.Equal(ReportGrouping.Category, income.Grouping);
        Assert.Null(income.AccountIds);
        Assert.Null(income.SecurityIds);
    }

    [Theory]
    [InlineData("None", ReportTimeBucket.None)]
    [InlineData("Month", ReportTimeBucket.Month)]
    [InlineData("quarter", ReportTimeBucket.Quarter)]
    [InlineData("Year", ReportTimeBucket.Year)]
    public void Gains_and_income_read_a_named_period(string raw, ReportTimeBucket expected)
    {
        Assert.Equal(expected, Queried<GainsSpec>(ReportKindSpecReader.ReadGains, ("bucket", [raw])).Bucket);
        Assert.Equal(expected, Stored<IncomeSpec>(ReportKindSpecReader.ReadIncome,
            JsonSerializer.Serialize(new { kind = "investment-income", bucket = raw })).Bucket);
    }

    [Fact]
    public void Gains_and_income_refuse_a_day_period()
    {
        Assert.Equal("bucket must be None, Month, Quarter or Year.",
            FromQuery<GainsSpec>(ReportKindSpecReader.ReadGains, Query(("bucket", ["Day"])), out _));
        Assert.Equal("bucket must be None, Month, Quarter or Year.",
            FromStored<IncomeSpec>(ReportKindSpecReader.ReadIncome, """{"bucket":"Day"}""", out _));
    }

    [Fact]
    public void Gains_read_every_key_from_a_stored_spec_and_a_request_alike()
    {
        var stored = Stored<GainsSpec>(ReportKindSpecReader.ReadGains, $$"""
            {"kind":"gains","grouping":"TaxTreatment","bucket":"Quarter","dateMode":"Static",
             "from":"2026-01-01T00:00:00Z","to":"2027-01-01T00:00:00Z",
             "accountIds":["{{AccountA}}"],"securityIds":["{{SecurityB}}"],"taxTreatments":["TaxDeferred"]}
            """);
        var queried = Queried<GainsSpec>(ReportKindSpecReader.ReadGains,
            ("grouping", ["TaxTreatment"]), ("bucket", ["Quarter"]), ("dateMode", ["Static"]),
            ("from", ["2026-01-01T00:00:00Z"]), ("to", ["2027-01-01T00:00:00Z"]),
            ("accountIds", [AccountA.ToString()]), ("securityIds", [SecurityB.ToString()]),
            ("taxTreatments", ["TaxDeferred"]));

        foreach (var spec in new[] { stored, queried })
        {
            Assert.Equal(ReportGrouping.TaxTreatment, spec.Grouping);
            Assert.Equal(ReportTimeBucket.Quarter, spec.Bucket);
            Assert.Equal(ReportDateMode.Static, spec.Window.DateMode);
            Assert.Equal(new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), spec.Window.FromUtc);
            Assert.Equal(new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), spec.Window.ToUtc);
            Assert.Equal([AccountA], spec.AccountIds);
            Assert.Equal([SecurityB], spec.SecurityIds);
            Assert.Equal([ReportTaxTreatment.TaxDeferred], spec.TaxTreatments);
        }
    }

    [Fact]
    public void Keys_a_kind_does_not_read_are_inert()
    {
        // The aggregation's placeholders and another kind's keys change nothing.
        var spec = Stored<AllocationSpec>(ReportKindSpecReader.ReadAllocation, $$"""
            {"kind":"allocation","measure":"Spending","groupBy":"Category","bucket":"Month","dateMode":"Sliding",
             "taxTreatments":["Exempt"],"loanAccountId":"not a guid","showEachAccount":"maybe","view":"chart"}
            """);

        Assert.Equal(new AllocationSpec(LedgerId, ReportAsOf.Today, ReportGrouping.AssetClass, null), spec);
    }

    // ---- Loan schedule --------------------------------------------------------------

    [Fact]
    public void A_loan_schedule_reads_its_loan_or_none()
    {
        Assert.Equal(new LoanScheduleSpec(LedgerId, null), Stored<LoanScheduleSpec>(ReportKindSpecReader.ReadLoanSchedule, """{"kind":"loan-schedule"}"""));
        Assert.Equal(new LoanScheduleSpec(LedgerId, AccountA),
            Queried<LoanScheduleSpec>(ReportKindSpecReader.ReadLoanSchedule, ("loanAccountId", [AccountA.ToString()])));
        Assert.Equal("loanAccountId must be a GUID.",
            FromStored<LoanScheduleSpec>(ReportKindSpecReader.ReadLoanSchedule, """{"loanAccountId":"the mortgage"}""", out _));
        Assert.Equal("loanAccountId must be given once.",
            FromQuery<LoanScheduleSpec>(ReportKindSpecReader.ReadLoanSchedule,
                Query(("loanAccountId", [AccountA.ToString(), AccountB.ToString()])), out _));
    }

    // ---- Holdings performance -------------------------------------------------------

    [Fact]
    public void Holdings_performance_defaults_to_since_inception_by_month_over_every_holding()
    {
        foreach (var spec in new[]
                 {
                     Stored<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance, """{"kind":"holdings-performance"}"""),
                     Queried<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance),
                 })
        {
            Assert.Equal(ReportTimeBucket.Month, spec.Interval);
            Assert.Equal(ReportTimeBucket.Month, spec.Window.TimeBucket);
            Assert.Equal(ReportDateMode.Static, spec.Window.DateMode);
            Assert.Null(spec.Window.FromUtc);
            Assert.Null(spec.Window.ToUtc);
            Assert.Null(spec.AccountIds);
            Assert.Null(spec.SecurityIds);
            Assert.Null(spec.Benchmark);
        }
    }

    [Fact]
    public void Holdings_performance_reads_every_key_from_a_stored_spec_and_a_request_alike()
    {
        var stored = Stored<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance, $$"""
            {"kind":"holdings-performance","bucket":"Quarter","dateMode":"Static",
             "from":"2026-01-01T00:00:00Z","to":"2027-01-01T00:00:00Z",
             "accountIds":["{{AccountA}}"],"securityIds":["{{SecurityA}}","{{SecurityB}}"],"benchmark":"VT"}
            """);
        var queried = Queried<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance,
            ("interval", ["Quarter"]), ("dateMode", ["Static"]),
            ("from", ["2026-01-01T00:00:00Z"]), ("to", ["2027-01-01T00:00:00Z"]),
            ("accountIds", [AccountA.ToString()]), ("securityIds", [SecurityA.ToString(), SecurityB.ToString()]),
            ("benchmark", ["VT"]));

        foreach (var spec in new[] { stored, queried })
        {
            Assert.Equal(ReportTimeBucket.Quarter, spec.Interval);
            Assert.Equal(ReportTimeBucket.Quarter, spec.Window.TimeBucket);
            Assert.Equal(new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), spec.Window.FromUtc);
            Assert.Equal(new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), spec.Window.ToUtc);
            Assert.Equal([AccountA], spec.AccountIds);
            Assert.Equal([SecurityA, SecurityB], spec.SecurityIds);
            Assert.Equal("VT", spec.Benchmark);
        }
    }

    [Theory]
    [InlineData("Month", ReportTimeBucket.Month)]
    [InlineData("quarter", ReportTimeBucket.Quarter)]
    [InlineData("YEAR", ReportTimeBucket.Year)]
    public void Holdings_performance_reads_a_named_interval_and_a_stored_bucket_of_the_same_names(
        string raw, ReportTimeBucket expected)
    {
        Assert.Equal(expected, Queried<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, ("interval", [raw])).Interval);
        Assert.Equal(expected, Stored<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, JsonSerializer.Serialize(new { interval = raw })).Interval);
        Assert.Equal(expected, Stored<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, JsonSerializer.Serialize(new { bucket = raw })).Interval);
    }

    [Fact]
    public void Holdings_performance_refuses_a_day_or_unknown_interval_and_a_key_given_twice()
    {
        Assert.Equal("interval must be Month, Quarter or Year.",
            FromQuery<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance, Query(("interval", ["Day"])), out _));
        Assert.Equal("interval must be Month, Quarter or Year.",
            FromStored<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance, """{"interval":"weekly"}""", out _));
        foreach (var key in new[] { "interval", "benchmark" })
            Assert.Equal($"{key} must be given once.",
                FromQuery<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance,
                    Query((key, ["Month", "Year"])), out _));
        Assert.Equal("securityIds must be GUIDs.",
            FromQuery<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance,
                Query(("securityIds", ["not a guid"])), out _));
    }

    /// <summary>ADR-0127: absent shows inactive securities; only false hides them; a stored
    /// boolean, a stored word and a query value read alike.</summary>
    [Fact]
    public void Holdings_performance_shows_inactive_securities_unless_show_inactive_is_false()
    {
        Assert.True(Queried<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance).ShowInactive);
        Assert.True(Stored<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, """{"kind":"holdings-performance"}""").ShowInactive);
        Assert.True(Stored<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, """{"showInactive":null}""").ShowInactive);
        Assert.True(Queried<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, ("showInactive", ["true"])).ShowInactive);
        Assert.False(Queried<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, ("showInactive", ["false"])).ShowInactive);
        // An empty value reads as absent (shown), as the benchmark key reads empty.
        Assert.True(Queried<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, ("showInactive", [""])).ShowInactive);
        Assert.False(Stored<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, """{"showInactive":"false"}""").ShowInactive);
        Assert.False(Stored<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, """{"showInactive":false}""").ShowInactive);
        Assert.True(Stored<HoldingsPerformanceSpec>(
            ReportKindSpecReader.ReadHoldingsPerformance, """{"showInactive":true}""").ShowInactive);
    }

    [Fact]
    public void Holdings_performance_refuses_show_inactive_given_twice_or_not_a_boolean()
    {
        Assert.Equal("showInactive must be given once.",
            FromQuery<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance,
                Query(("showInactive", ["false", "true"])), out _));
        Assert.Equal("showInactive must be given once.",
            FromStored<HoldingsPerformanceSpec>(
                ReportKindSpecReader.ReadHoldingsPerformance, """{"showInactive":[false,true]}""", out _));
        foreach (var raw in new[] { "maybe", "0", "1", "no", "False", "FALSE", "True", " false " })
            Assert.Equal("showInactive must be true or false.",
                FromQuery<HoldingsPerformanceSpec>(ReportKindSpecReader.ReadHoldingsPerformance,
                    Query(("showInactive", [raw])), out _));
        Assert.Equal("showInactive must be true or false.",
            FromStored<HoldingsPerformanceSpec>(
                ReportKindSpecReader.ReadHoldingsPerformance, """{"showInactive":3}""", out _));
    }

    // ---- Returns --------------------------------------------------------------------

    private sealed record ReturnsAccounts(IReadOnlyList<Guid>? AccountIds, bool ShowEachAccount);

    private static string? ReadReturns(ReportSpec core, Func<string, IReadOnlyList<string?>> values, out ReturnsAccounts? read)
    {
        read = null;
        if (ReportKindSpecReader.ReadReturnsAccounts(core, values, out var ids, out var each) is { } problem) return problem;
        read = new ReturnsAccounts(ids, each);
        return null;
    }

    [Fact]
    public void Returns_with_no_accounts_is_every_brokerage_with_no_line_each()
    {
        var stored = Stored<ReturnsAccounts>(ReadReturns, """{"kind":"returns"}""");
        var queried = Queried<ReturnsAccounts>(ReadReturns);

        foreach (var read in new[] { stored, queried })
        {
            Assert.Null(read.AccountIds);
            Assert.False(read.ShowEachAccount);
        }
    }

    [Fact]
    public void Returns_reads_its_accounts_and_the_show_each_account_flag()
    {
        var stored = Stored<ReturnsAccounts>(ReadReturns,
            $$"""{"kind":"returns","accountIds":["{{AccountA}}","{{AccountB}}"],"showEachAccount":true}""");
        var queried = Queried<ReturnsAccounts>(ReadReturns,
            ("accountIds", [AccountA.ToString(), AccountB.ToString()]), ("showEachAccount", [""]));

        foreach (var read in new[] { stored, queried })
        {
            Assert.Equal([AccountA, AccountB], read.AccountIds);
            Assert.True(read.ShowEachAccount);
        }
        Assert.False(Stored<ReturnsAccounts>(ReadReturns, """{"showEachAccount":false}""").ShowEachAccount);
        Assert.False(Queried<ReturnsAccounts>(ReadReturns, ("showEachAccount", ["false"])).ShowEachAccount);
    }

    [Fact]
    public void A_legacy_account_id_reads_as_a_list_of_one_unless_account_ids_are_given()
    {
        Assert.Equal([AccountA], Stored<ReturnsAccounts>(ReadReturns, $$"""{"kind":"returns","accountId":"{{AccountA}}"}""").AccountIds);
        Assert.Equal([AccountA], Queried<ReturnsAccounts>(ReadReturns, ("accountId", [AccountA.ToString()])).AccountIds);
        Assert.Equal([AccountB], Stored<ReturnsAccounts>(ReadReturns,
            $$"""{"kind":"returns","accountIds":["{{AccountB}}"],"accountId":"{{AccountA}}"}""").AccountIds);
        Assert.Null(Stored<ReturnsAccounts>(ReadReturns, """{"kind":"returns","accountId":null}""").AccountIds);
    }

    [Theory]
    // A legacy includeAccounts reads as showEachAccount when no account was named...
    [InlineData("""{"includeAccounts":true}""", true)]
    [InlineData("""{"includeAccounts":false}""", false)]
    [InlineData("""{"includeAccounts":"FALSE"}""", false)]
    // ...never beside one account: its line stands alone...
    [InlineData("""{"includeAccounts":true,"accountId":"00000000-0000-0000-0000-0000000000a1"}""", false)]
    // ...and showEachAccount, when given, wins.
    [InlineData("""{"includeAccounts":true,"showEachAccount":false}""", false)]
    [InlineData("""{"includeAccounts":false,"showEachAccount":true}""", true)]
    public void A_legacy_include_accounts_reads_as_show_each_account(string json, bool expected) =>
        Assert.Equal(expected, Stored<ReturnsAccounts>(ReadReturns, json).ShowEachAccount);

    [Fact]
    public void A_legacy_include_accounts_in_a_request_reads_as_show_each_account()
    {
        Assert.True(Queried<ReturnsAccounts>(ReadReturns, ("includeAccounts", ["true"])).ShowEachAccount);
        Assert.False(Queried<ReturnsAccounts>(ReadReturns, ("includeAccounts", ["false"])).ShowEachAccount);
        Assert.False(Queried<ReturnsAccounts>(ReadReturns,
            ("includeAccounts", ["true"]), ("accountId", [AccountA.ToString()])).ShowEachAccount);
    }

    [Theory]
    [InlineData("showEachAccount")]
    [InlineData("accountId")]
    [InlineData("includeAccounts")]
    public void A_returns_scalar_given_twice_is_refused(string key) =>
        Assert.Equal($"{key} must be given once.",
            FromQuery<ReturnsAccounts>(ReadReturns, Query((key, [AccountA.ToString(), AccountB.ToString()])), out _));

    [Fact]
    public void A_legacy_account_id_that_is_not_a_guid_is_refused() =>
        Assert.Equal("accountId must be a GUID.",
            FromStored<ReturnsAccounts>(ReadReturns, """{"kind":"returns","accountId":"Brokerage"}""", out _));
}
