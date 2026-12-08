using System.Collections;
using System.ComponentModel;
using System.Reflection;
using System.Text.RegularExpressions;

using ModelContextProtocol.Server;

using Coffer.Api.Mcp;

namespace Coffer.Api.Tests.Unit.Mcp;

/// <summary>
/// Every value an MCP tool parses from a string parameter is named in that parameter's
/// description, so what the model is told it can ask for is everything the tool answers.
/// </summary>
/// <remarks>
/// <para>A description written by hand drifts from the enum behind it: a value added to the
/// enum (a daily bucket, a grouping by tag) is answered by the parser and never offered to
/// the model, which then cannot ask the question. So the catalog is read from the SOURCE:
/// every <c>McpArgs.ParseEnum</c> call in <c>src/Api/Mcp</c>, the tool it sits in (the
/// nearest <c>[McpServerTool]</c> above it), the parameter it names and the values it
/// accepts (the whole enum, or the list it is handed), and each value must appear quoted in
/// the parameter's <see cref="DescriptionAttribute"/>, as <c>'categoryKind'</c>, in any
/// case.</para>
/// <para>A call outside a tool, a parameter name that is not the tool's, a description
/// missing, or an accepted list in a form this cannot read fails the test rather than being
/// skipped, so the catalog cannot shrink without saying so.</para>
/// </remarks>
public sealed class McpEnumDescriptionCatalogTests
{
    private static readonly Regex ToolMark = new(
        @"\[McpServerTool\(Name\s*=\s*""(?<name>\w+)""", RegexOptions.Compiled);

    private static readonly Regex ParseCall = new(
        @"McpArgs\s*\.\s*ParseEnum<(?<enum>\w+)>\(\s*[^,()]+?\s*,\s*""(?<param>\w+)""\s*(?:,\s*(?<accepted>[\w.]+)\s*)?\)",
        RegexOptions.Compiled);

    [Fact]
    public void Every_value_a_tool_parses_is_named_in_its_parameters_description()
    {
        var api = typeof(McpArgs).Assembly;
        var tools = api.GetTypes()
            .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Static))
            .Select(m => (Method: m, Tool: m.GetCustomAttribute<McpServerToolAttribute>()))
            .Where(x => x.Tool?.Name is not null)
            .ToDictionary(x => x.Tool!.Name!, x => x.Method, StringComparer.Ordinal);

        var root = Path.Combine(RepoRoot(), "src", "Api", "Mcp");
        var found = new List<(string Tool, string Parameter)>();
        var problems = new List<string>();
        foreach (var file in Directory.GetFiles(root, "*.cs"))
        {
            var code = File.ReadAllText(file);
            var marks = ToolMark.Matches(code).Select(m => (m.Index, Name: m.Groups["name"].Value)).ToList();
            foreach (Match call in ParseCall.Matches(code))
            {
                var where = $"{Path.GetFileName(file)}: {call.Value}";
                var owner = marks.LastOrDefault(t => t.Index < call.Index);
                if (owner.Name is null || !tools.TryGetValue(owner.Name, out var method))
                {
                    problems.Add($"{where} is in no tool this can find; parse a tool's parameter inside the tool.");
                    continue;
                }

                var parameterName = call.Groups["param"].Value;
                var parameter = method.GetParameters().SingleOrDefault(p => p.Name == parameterName);
                if (parameter is null)
                {
                    problems.Add($"{where}: {owner.Name} has no parameter named {parameterName}.");
                    continue;
                }
                var description = parameter.GetCustomAttribute<DescriptionAttribute>()?.Description;
                if (string.IsNullOrWhiteSpace(description))
                {
                    problems.Add($"{where}: {owner.Name}.{parameterName} has no description.");
                    continue;
                }

                var enumType = api.GetTypes().SingleOrDefault(t => t.IsEnum && t.Name == call.Groups["enum"].Value);
                if (enumType is null)
                {
                    problems.Add($"{where}: no enum named {call.Groups["enum"].Value} in the API.");
                    continue;
                }
                var accepted = call.Groups["accepted"].Success
                    ? Accepted(call.Groups["accepted"].Value, method.DeclaringType!, api)
                    : Enum.GetValues(enumType).Cast<object>().ToList();
                if (accepted is null)
                {
                    problems.Add($"{where}: cannot read the accepted list {call.Groups["accepted"].Value}.");
                    continue;
                }

                found.Add((owner.Name, parameterName));
                foreach (var value in accepted)
                {
                    var spelled = $"'{value}'";
                    if (!description.Contains(spelled, StringComparison.OrdinalIgnoreCase))
                        problems.Add($"{owner.Name}.{parameterName} accepts {spelled} but its description does not name it: \"{description}\"");
                }
            }
        }

        // Fail closed on the scan itself: one anchor per form it reads, so a pattern that
        // stopped matching cannot pass on a smaller catalog.
        Assert.Contains(("transaction_summary", "groupBy"), found);      // the whole enum
        Assert.Contains(("transaction_summary", "timeBucket"), found);
        Assert.Contains(("list_transactions", "kinds"), found);          // inside a lambda
        Assert.Contains(("net_worth_history", "interval"), found);       // a shared accepted list
        Assert.Contains(("investment_income", "timeBucket"), found);     // the tool class's own list
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    /// <summary>The members a call is handed: a static field, on the tool's own class when it
    /// is bare, else on the type it names (<c>McpArgs.SeriesIntervals</c>).</summary>
    private static List<object>? Accepted(string expression, Type tool, Assembly api)
    {
        var dot = expression.LastIndexOf('.');
        var owner = dot < 0 ? tool : api.GetTypes().SingleOrDefault(t => t.Name == expression[..dot]);
        var field = owner?.GetField(
            dot < 0 ? expression : expression[(dot + 1)..],
            BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static);
        return field?.GetValue(null) is IEnumerable values ? values.Cast<object>().ToList() : null;
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Dockerfile"))
                && Directory.Exists(Path.Combine(dir.FullName, "src", "Api")))
            {
                return dir.FullName;
            }
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException(
            $"Could not find the repository root walking up from {AppContext.BaseDirectory}.");
    }
}
