using Coffer.Api.Contracts;
using Coffer.Api.Mcp;

namespace Coffer.Api.Tests.Unit.Mcp;

/// <summary>
/// <see cref="McpArgs.ParseEnum{TEnum}"/> is the fail-loud guard for MCP string
/// enum params (ADR-0063 §D4): an unrecognized value must ERROR with the valid
/// list, never silently coerce to a default (which would return a different
/// report than the model asked for).
/// </summary>
public sealed class McpArgsTests
{
    [Theory]
    [InlineData("spending", ReportMeasure.Spending)]
    [InlineData("Income", ReportMeasure.Income)]
    [InlineData("NET", ReportMeasure.Net)]
    public void ParseEnum_parses_known_values_case_insensitively(string value, ReportMeasure expected) =>
        Assert.Equal(expected, McpArgs.ParseEnum<ReportMeasure>(value, "measure"));

    [Fact]
    public void ParseEnum_throws_listing_valid_values_on_unknown()
    {
        var ex = Assert.Throws<McpRefusalException>(
            () => McpArgs.ParseEnum<ReportMeasure>("savings", "measure"));

        // The message must name the bad value, the param, and the valid options so
        // the model can retry — not silently return spending.
        Assert.Contains("savings", ex.Message);
        Assert.Contains("measure", ex.Message);
        Assert.Contains("spending", ex.Message);
        Assert.Contains("income", ex.Message);
        Assert.Contains("net", ex.Message);
    }

    [Fact]
    public void ParseEnum_rejects_out_of_range_numeric()
    {
        // Enum.TryParse accepts numeric strings and would produce an undefined
        // member; the IsDefined guard must reject it.
        Assert.Throws<McpRefusalException>(
            () => McpArgs.ParseEnum<ReportMeasure>("99", "measure"));
    }

    [Fact]
    public void ParseEnum_rejects_empty()
    {
        Assert.Throws<McpRefusalException>(
            () => McpArgs.ParseEnum<ReportMeasure>("", "measure"));
    }

    [Theory]
    // Enum.TryParse reads a defined number as its member and ORs names joined by commas
    // into one: "1" would be income, and "spending,income" income too.
    [InlineData("1")]
    [InlineData("0")]
    [InlineData("spending,income")]
    [InlineData("Spending, Net")]
    public void ParseEnum_accepts_only_a_name(string value)
    {
        var ex = Assert.Throws<McpRefusalException>(() => McpArgs.ParseEnum<ReportMeasure>(value, "measure"));
        Assert.Contains($"'{value}'", ex.Message);
    }

    [Fact]
    public void ParseEnum_lists_the_values_as_the_descriptions_spell_them()
    {
        var ex = Assert.Throws<McpRefusalException>(() => McpArgs.ParseEnum<ReportGroupBy>("kind", "groupBy"));

        Assert.EndsWith("Valid values: category, account, payee, tag, categoryKind.", ex.Message);
        // Any case still parses.
        Assert.Equal(ReportGroupBy.CategoryKind, McpArgs.ParseEnum<ReportGroupBy>("CATEGORYKIND", "groupBy"));
        Assert.Equal(ReportGroupBy.CategoryKind, McpArgs.ParseEnum<ReportGroupBy>(" categoryKind ", "groupBy"));
    }

    [Theory]
    [InlineData("day")]
    [InlineData("none")]
    public void A_parameter_that_answers_some_members_refuses_the_rest_and_lists_only_its_own(string value)
    {
        var ex = Assert.Throws<McpRefusalException>(
            () => McpArgs.ParseEnum(value, "interval", McpArgs.SeriesIntervals));

        Assert.EndsWith("Valid values: month, quarter, year.", ex.Message);
        Assert.Equal(ReportTimeBucket.Quarter, McpArgs.ParseEnum("Quarter", "interval", McpArgs.SeriesIntervals));
    }
}
