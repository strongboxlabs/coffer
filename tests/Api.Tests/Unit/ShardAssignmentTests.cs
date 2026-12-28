using System.Globalization;
using System.Reflection;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// Every test class of this assembly has one line in <c>scripts/dotnet-shard-assignment.tsv</c>,
/// and every line names a test class that exists, so the shards stay balanced as classes come
/// and go. Fails closed in both directions, with the list.
/// </summary>
/// <remarks>
/// <para>Two topologies read the assignment. In the static shards, which run in parallel, the .NET
/// job costs what its slowest shard costs; the <c>rest</c> shard is the complement of the others
/// (<c>scripts/dotnet-shard-filters.sh</c>), so a class with no line still runs, in <c>rest</c>: a
/// missing line is never a coverage hole, only cost, but every class added since the last rebalance
/// lands on that one shard, which then runs alone for the job's last minutes. In the class queue
/// (<c>scripts/dotnet-queue.sh</c>, ADR-0128) the line supplies the class's seconds, which order the
/// queue longest first; a class with no line is unlisted and runs first. A line whose class is gone
/// is weight the packing still counts, and a stale order entry.</para>
/// <para>A class is named as the per-class timings name it (<c>scripts/test-class-timings.sh</c>):
/// a test's name less its arguments and its method, which is the full name of the type that holds
/// the test, a nested type's with a <c>+</c>. The test classes are the types xUnit discovers: public,
/// not abstract unless static, with a method carrying a <see cref="FactAttribute"/> (a theory's
/// attribute is one, as are the maintainer ones). Integration.Stress runs in no shard, by design,
/// and has no line.</para>
/// </remarks>
public sealed class ShardAssignmentTests
{
    private static readonly HashSet<string> Shards = new(StringComparer.Ordinal)
    {
        "trx_a", "trx_b", "trx_c", "feeds", "accounts", "backup", "ingest", "rest",
    };

    private const string StressNamespace = "Coffer.Api.Tests.Integration.Stress";

    private const string HowToFix =
        "To fix, run the maintainer's shard rebalance script with `--place-new` and commit the result. It lists "
        + "this assembly's test classes from a Release build, appends each class with no line to the shard with "
        + "the least seconds at a cost estimated from its source, and drops the lines of classes that are gone. "
        + "By hand: one line per class, `<shard>\\t<seconds>\\t<class>`, the shard one of "
        + "trx_a, trx_b, trx_c, feeds, accounts, backup, ingest, rest.";

    [Fact]
    public void Every_test_class_has_one_line_and_every_line_names_a_test_class()
    {
        var classes = TestClasses();
        var lines = ReadAssignment();

        // Fail closed: a scan that found nothing, or a file read short, would pass on nothing.
        Assert.True(classes.Count > 400, $"Found only {classes.Count} test classes in {typeof(ShardAssignmentTests).Assembly.GetName().Name}.");
        Assert.Contains(typeof(ShardAssignmentTests).FullName!, classes);
        Assert.True(lines.Count > 400, $"Read only {lines.Count} lines from the shard assignment.");

        var malformed = lines.Where(l => l.Problem is not null).Select(l => $"line {l.Number}: {l.Problem}").ToList();
        var assigned = lines.Where(l => l.Problem is null).ToList();
        var named = assigned.Select(l => l.Class).ToHashSet(StringComparer.Ordinal);
        // A class on a malformed line is reported there, not as missing: it may run nowhere.
        var mentioned = lines.Select(l => l.Class).ToHashSet(StringComparer.Ordinal);

        var missing = classes.Where(c => !mentioned.Contains(c)).ToList();
        var gone = named.Where(c => !classes.Contains(c)).Order(StringComparer.Ordinal).ToList();
        var twice = assigned.GroupBy(l => l.Class, StringComparer.Ordinal)
            .Where(g => g.Count() > 1)
            .Select(g => $"{g.Key} (lines {string.Join(", ", g.Select(l => l.Number))})")
            .Order(StringComparer.Ordinal)
            .ToList();

        var problems = new List<string>();
        if (missing.Count > 0)
            problems.Add($"{missing.Count} test class(es) have no line, so they run in `rest`, whatever they cost:\n  "
                         + string.Join("\n  ", missing));
        if (gone.Count > 0)
            problems.Add($"{gone.Count} line(s) name a class that is not a test class here (gone, renamed, or in "
                         + $"{StressNamespace}, which runs in no shard):\n  " + string.Join("\n  ", gone));
        if (twice.Count > 0)
            problems.Add("These classes have more than one line, and run in every shard they are given:\n  "
                         + string.Join("\n  ", twice));
        if (malformed.Count > 0)
            problems.Add("These lines are not `<shard>\\t<seconds>\\t<class>` with a known shard:\n  "
                         + string.Join("\n  ", malformed));

        Assert.True(problems.Count == 0,
            "scripts/dotnet-shard-assignment.tsv does not match this assembly's test classes.\n\n"
            + string.Join("\n\n", problems) + "\n\n" + HowToFix);
    }

    /// <summary>The test classes, as xUnit discovers them and the per-class timings name them,
    /// less the stress lane's.</summary>
    private static SortedSet<string> TestClasses()
    {
        const BindingFlags Methods = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static;
        var classes = typeof(ShardAssignmentTests).Assembly.GetExportedTypes()
            .Where(t => !t.IsAbstract || t.IsSealed)
            .Where(t => t.GetMethods(Methods).Any(m => m.IsDefined(typeof(FactAttribute), inherit: true)))
            .Where(t => t.Namespace is not { } ns
                        || (ns != StressNamespace && !ns.StartsWith(StressNamespace + ".", StringComparison.Ordinal)))
            .Select(t => t.FullName!);
        return new SortedSet<string>(classes, StringComparer.Ordinal);
    }

    private sealed record Line(int Number, string Class, string? Problem);

    /// <summary>The assignment's lines, blank lines and <c>#</c> comments left out as the
    /// filters leave them out, each with what is wrong with it, if anything.</summary>
    private static List<Line> ReadAssignment()
    {
        var path = Path.Combine(RepoRoot(), "scripts", "dotnet-shard-assignment.tsv");
        var lines = new List<Line>();
        var number = 0;
        foreach (var text in File.ReadAllLines(path))
        {
            number++;
            if (string.IsNullOrWhiteSpace(text) || text.StartsWith('#')) continue;
            var fields = text.Split('\t');
            string? problem = null;
            if (fields.Length != 3)
                problem = $"{fields.Length} tab-separated field(s), not 3: \"{text}\"";
            else if (!Shards.Contains(fields[0]))
                problem = $"unknown shard '{fields[0]}': no filter would run {fields[2]} (rest excludes every class it names)";
            else if (!double.TryParse(fields[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var seconds) || seconds < 0)
                problem = $"seconds '{fields[1]}' is not a non-negative number";
            else if (fields[2].Length == 0 || fields[2].Any(char.IsWhiteSpace))
                problem = $"class '{fields[2]}' is empty or holds white space";
            lines.Add(new Line(number, fields.Length == 3 ? fields[2] : text, problem));
        }
        return lines;
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Dockerfile"))
                && Directory.Exists(Path.Combine(dir.FullName, "src", "Api")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException($"Could not find the repository root walking up from {AppContext.BaseDirectory}.");
    }
}
