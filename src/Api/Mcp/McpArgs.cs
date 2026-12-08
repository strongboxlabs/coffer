using System.Text.Json;

using Coffer.Api.Contracts;

namespace Coffer.Api.Mcp;

/// <summary>
/// Argument parsing shared by the MCP tools. A string enum param FAILS LOUD on an
/// unrecognized value — the thrown <see cref="McpRefusalException"/> reaches the caller
/// as a tool error carrying its message, which the model corrects from — instead of
/// silently coercing it to a default. A silent default returns a <i>different</i> report
/// than the model asked for, which it then narrates as the answer: the numbers
/// stay authoritative (ADR-0063 §D4) but the framing is silently wrong, with no
/// signal. The error message lists the valid values so the model can retry.
/// </summary>
/// <remarks>
/// What a call accepts is exactly what its parameter's description lists:
/// <c>McpEnumDescriptionCatalogTests</c> reads every call here from the tools' source and
/// fails when a description leaves out a value the call accepts, so a value added to an
/// enum, or a narrower set a tool answers, cannot drift from what the model is told.
/// </remarks>
internal static class McpArgs
{
    /// <summary>
    /// Parse <paramref name="value"/> into <typeparamref name="TEnum"/>, or throw with
    /// the allowed values. Only a NAME passes, in any case: a number, which
    /// <c>Enum.TryParse</c> reads as whatever member has that value ("1" as income), and
    /// names joined by commas, which it ORs into one member, are refused, as the
    /// app's report reader refuses them (<c>ReportsEndpoints.TryName</c>).
    /// </summary>
    public static TEnum ParseEnum<TEnum>(string value, string paramName)
        where TEnum : struct, Enum =>
        ParseEnum(value, paramName, Enum.GetValues<TEnum>());

    /// <summary>
    /// <see cref="ParseEnum{TEnum}(string, string)"/> for a parameter that answers only
    /// some of <typeparamref name="TEnum"/>'s members: any other is refused here, with
    /// the ones it answers, rather than coerced or refused later with a message that
    /// lists values the tool would also refuse.
    /// </summary>
    /// <param name="accepted">The members the parameter answers, in the order the error
    /// lists them.</param>
    public static TEnum ParseEnum<TEnum>(string value, string paramName, IReadOnlyList<TEnum> accepted)
        where TEnum : struct, Enum
    {
        ArgumentNullException.ThrowIfNull(accepted);
        var trimmed = value?.Trim();
        foreach (var member in accepted)
            if (string.Equals(member.ToString(), trimmed, StringComparison.OrdinalIgnoreCase))
                return member;

        throw new McpRefusalException(
            $"Unknown {paramName} '{value}'. Valid values: "
            + string.Join(", ", accepted.Select(Spelled))
            + ".");
    }

    /// <summary>A member as the tools' descriptions spell it: camel case
    /// (<c>categoryKind</c>, <c>previousPeriod</c>).</summary>
    public static string Spelled<TEnum>(TEnum member) where TEnum : struct, Enum =>
        JsonNamingPolicy.CamelCase.ConvertName(member.ToString());

    /// <summary>
    /// The intervals a series of points answers (net worth history, the returns series):
    /// none is not an interval, and a point a day is refused by both. Parsed against this,
    /// a caller asking for either is told the three it can have, rather than handed months
    /// for "none".
    /// </summary>
    public static readonly IReadOnlyList<ReportTimeBucket> SeriesIntervals =
        [ReportTimeBucket.Month, ReportTimeBucket.Quarter, ReportTimeBucket.Year];
}
