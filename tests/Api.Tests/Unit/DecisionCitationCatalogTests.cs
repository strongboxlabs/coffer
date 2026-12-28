using System.ComponentModel;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// A decision cited in code names the record it lives in: "ADR-0108 D7", never a bare
/// decision number, and never a number from a list kept outside the repository, in code
/// or in the docs (<see cref="Every_numbered_decision_names_its_ADR"/>). A section cited in
/// code names its document too: "ADR-0030 §2", never a spec kept outside the repository
/// (<see cref="Every_section_citation_names_its_document"/>).
/// </summary>
/// <remarks>
/// <para>Every ADR numbers its own decisions from one, so a bare number names no record: the
/// reader cannot tell which ADR it means, and a number from a list kept outside the
/// repository cannot be looked up at all. A citation is accepted when the run of decision
/// numbers it sits in starts with an ADR reference (<c>ADR-0063 §D7/D8</c>,
/// <c>ADR-0108 D11 Step A, D15</c>, <c>ADR-0068/0081 D2</c>), across a wrapped comment line
/// too. Where no ADR records a rule, the comment states the rule instead of citing it.</para>
///
/// <para>Scanned: every source, test, migration and script file under <c>src</c>,
/// <c>tests</c> and <c>db</c>, comments and strings alike, since test labels cite
/// decisions too. Not scanned for a bare number: <c>docs/decisions</c>, where an ADR
/// refers to its own list. Not a citation: a .NET format specifier (<c>{n:D12}</c>,
/// <c>ToString("D2")</c>) and a QIF date line (<c>D01/05/2024</c>); a number followed by a slash is
/// checked as part of its run, at the run's last number.</para>
///
/// <para>The rule is data, not code: <c>decision-citation-rules.json</c>, beside this file,
/// holds the regular expressions, the roots, extensions and skipped directories, the allow-lists
/// with their reasons, the fail-closed floors and the probes. A pre-commit script reads the same
/// file and applies the same algorithm in seconds, so a branch that never runs the .NET tests
/// still meets the rule before CI does. Both sides prove every probe on every run, and
/// <see cref="The_pre_commit_script_applies_the_same_rule"/> compares their findings on one
/// tree. Change the rule in the file, never in a reader.</para>
/// </remarks>
public sealed class DecisionCitationCatalogTests
{
    private const string RulesFileName = "decision-citation-rules.json";

    private static readonly JsonDocument RuleDocument = LoadRules();

    private static JsonElement Json => RuleDocument.RootElement;

    private static readonly Regex PartToken = new(@"<<([A-Za-z]+)>>", RegexOptions.Compiled);

    private static readonly Dictionary<string, string> Parts = Json.GetProperty("parts").EnumerateObject()
        .ToDictionary(p => p.Name, p => p.Value.GetString()!, StringComparer.Ordinal);

    private static readonly Regex Citation = Compile("Citation");

    // A format specifier: inside an interpolation hole after its colon, or ToString's argument.
    private static readonly Regex FormatSpecifierBefore = Compile("FormatSpecifierBefore");

    // A wrapped comment line reads as one line: the break and the next line's comment marker.
    private static readonly Regex CommentWrap = Compile("CommentWrap");

    // The citations already in the run before this one, back to its first, with their
    // separators: in "ADR-0108 D11 Step A, Step M, D15", everything after the ADR reference.
    private static readonly Regex RunBefore = Compile("RunBefore");

    private static readonly Regex AdrReferenceBefore = Compile("AdrReferenceBefore");

    private static readonly string[] Roots = Strings(Json.GetProperty("scope").GetProperty("roots"));

    private static readonly HashSet<string> Extensions = new(
        Strings(Json.GetProperty("scope").GetProperty("extensions")), StringComparer.OrdinalIgnoreCase);

    private static readonly HashSet<string> SkippedDirectories = new(
        Strings(Json.GetProperty("scope").GetProperty("skippedDirectories")), StringComparer.OrdinalIgnoreCase);

    /// <summary>Lines that may keep a bare decision number, by file and a fragment of the line
    /// (the text before the number), each with its reason.</summary>
    private static readonly Dictionary<(string File, string Fragment), string> Allowed = AllowList("allowed");

    // The word "decision" or "resolution" (as in "build resolution") and a number, with an
    // optional letter, on one line or across a wrapped comment line: a list kept outside the
    // repository numbers its decisions and resolutions that way, and nothing here can look
    // one up. An ADR reference before it does not make it a citation, since most ADRs number
    // nothing and an outside number after an ADR names no decision anyone can find; the few
    // ADRs that keep a numbered list are allowed by line.
    private static readonly Regex NumberedDecision = Compile("NumberedDecision");

    private static readonly string[] NumberedDecisionRoots = Strings(Json.GetProperty("scope").GetProperty("numberedRoots"));

    private static readonly HashSet<string> NumberedDecisionExtensions = BuildNumberedExtensions();

    /// <summary>References to an ADR's own numbered list, the one kind of numbered decision
    /// a reader can look up, by file and a fragment of the line, each with its reason.</summary>
    private static readonly Dictionary<(string File, string Fragment), string> AllowedNumbered = AllowList("allowedNumbered");

    // A spec and a section number, in any case, three ways: the word (or a file name ending
    // in it, with or without ".md") and the number after it, on one line or across a wrapped
    // comment line; the number written into a name, its parts joined by underscores; and
    // the marked section first, then "of the" and up to three words ending in the word. A
    // spec named only by that word names no document a reader of the repository can open;
    // a section citation names its document instead (ADR-0030 §2,
    // engineering-standards §4.2.2). A letter before the word makes it part of a type name
    // (ReportSpec), not a citation.
    private static readonly Regex SpecSection = Compile("SpecSection");

    private static readonly List<Probe> Probes = Json.GetProperty("probes").EnumerateArray()
        .Select(p => new Probe(
            p.GetProperty("rule").GetString()!, p.GetProperty("text").GetString()!, p.GetProperty("flagged").GetBoolean()))
        .ToList();

    private sealed record Probe(string Rule, string Text, bool Flagged);

    /// <summary>What one scan found: the files it read, the violations (each "path:line: token",
    /// a line break and the trimmed line), the allow-list entries it met, and the citations that
    /// name their ADR.</summary>
    private sealed class ScanResult
    {
        public List<string> Files { get; init; } = [];
        public List<string> Violations { get; } = [];
        public HashSet<(string, string)> AllowedSeen { get; } = [];
        public int Cited { get; set; }
    }

    [Fact]
    public void Every_decision_citation_names_its_ADR()
    {
        var repo = RepoRoot();
        var result = ScanCitations(repo);
        var files = result.Files;
        var floor = Json.GetProperty("failClosed").GetProperty("citation");

        // Fail closed: a wrong root or an over-eager exclusion would scan nothing and pass.
        Assert.True(files.Count > floor.GetProperty("minFiles").GetInt32(),
            $"Scanned only {files.Count} files under {string.Join(", ", Roots)}.");
        AssertContainsFiles(files, floor);

        // Fail closed: a matcher that stopped seeing citations would find no bare one either.
        Assert.True(result.Cited > floor.GetProperty("minCited").GetInt32(),
            $"Found only {result.Cited} citations that name their ADR; the matcher is not seeing them.");
        Assert.True(result.Violations.Count == 0,
            Message("citation") + "\n" + string.Join("\n", result.Violations));

        var stale = Allowed.Keys.Where(k => !result.AllowedSeen.Contains(k)).Select(k => $"{k.File}: {k.Fragment}").ToList();
        Assert.True(stale.Count == 0,
            Message("staleCitation") + "\n" + string.Join("\n", stale));
    }

    /// <summary>
    /// A decision cited by the word and a number names the ADR it lives in, in code and in
    /// the docs alike.
    /// </summary>
    /// <remarks>
    /// The numbering of a list kept outside the repository cannot be looked up, and an
    /// ADR's own numbering means nothing outside it, whatever ADR reference stands before
    /// it. Accepted: only a reference to the numbered list of one of the few ADRs that keep
    /// one (<see cref="AllowedNumbered"/>). Scanned: the source, test, migration, script,
    /// Markdown and workflow files under <c>src</c>, <c>tests</c>, <c>db</c>,
    /// <c>scripts</c>, <c>docs</c> and <c>.github</c>, and the same kinds at the root.
    /// </remarks>
    [MaintainerFact]
    public void Every_numbered_decision_names_its_ADR()
    {
        var repo = RepoRoot();
        var result = ScanNumbered(repo);
        var files = result.Files;
        var floor = Json.GetProperty("failClosed").GetProperty("numbered");

        // Fail closed: a wrong root or extension would scan nothing and pass.
        Assert.True(files.Count > floor.GetProperty("minFiles").GetInt32(), $"Scanned only {files.Count} files.");
        AssertContainsFiles(files, floor);
        AssertContainsExactFiles(files, repo, floor);

        Assert.True(result.Violations.Count == 0,
            Message("numbered") + "\n" + string.Join("\n", result.Violations));

        // Fail closed, and the matcher's positive control: every allowed line is still seen.
        var stale = AllowedNumbered.Keys.Where(k => !result.AllowedSeen.Contains(k)).Select(k => $"{k.File}: {k.Fragment}").ToList();
        Assert.True(stale.Count == 0,
            Message("staleNumbered") + "\n" + string.Join("\n", stale));
    }

    /// <summary>
    /// A section citation names the document it lives in: an ADR or a standards document
    /// with its section, never "spec" and a number.
    /// </summary>
    /// <remarks>
    /// A design spec kept outside the repository cannot be opened by a reader of the code,
    /// so its section numbers point nowhere. Where an ADR records the rule, cite the ADR;
    /// otherwise state the rule in the comment. Scanned: the same files as
    /// <see cref="Every_numbered_decision_names_its_ADR"/> (source, test, migration, script,
    /// Markdown and workflow files under <c>src</c>, <c>tests</c>, <c>db</c>,
    /// <c>scripts</c>, <c>docs</c> and <c>.github</c>, and the same kinds at the root),
    /// comments, strings and names alike.
    /// </remarks>
    [MaintainerFact]
    public void Every_section_citation_names_its_document()
    {
        var repo = RepoRoot();
        var result = ScanSpec(repo);
        var files = result.Files;
        var floor = Json.GetProperty("failClosed").GetProperty("spec");

        // Fail closed: a wrong root or an over-eager exclusion would scan nothing and pass.
        Assert.True(files.Count > floor.GetProperty("minFiles").GetInt32(), $"Scanned only {files.Count} files.");
        AssertContainsFiles(files, floor);
        AssertContainsExactFiles(files, repo, floor);

        Assert.True(result.Violations.Count == 0,
            Message("spec") + "\n" + string.Join("\n", result.Violations));
    }

    /// <summary>The numbered-decision matcher on the rule file's probes, so this file carries
    /// none. An ADR reference before the number does not excuse it, a wrapped comment line does
    /// not hide it, and a numbered resolution is caught as a numbered decision is.</summary>
    [Theory]
    [MemberData(nameof(NumberedDecisionProbes))]
    public void The_numbered_decision_matcher_flags_every_number(string text, bool flagged)
    {
        Assert.Equal(flagged, NumberedDecision.IsMatch(text));
    }

    /// <summary>The section matcher on the rule file's probes, so this file carries none. A
    /// wrapped comment line, a name, the spec's file name, capitals, a plural or the number
    /// written first do not hide a citation; a section that names its document, a type whose
    /// name ends in Spec, and a word with no number are not citations.</summary>
    [Theory]
    [MemberData(nameof(SpecSectionProbes))]
    public void The_section_matcher_flags_every_spec_number(string text, bool flagged)
    {
        Assert.Equal(flagged, SpecSection.IsMatch(text));
    }

    /// <summary>The whole bare-number rule on the rule file's probes: a number is flagged when
    /// it is neither a format specifier nor part of a run that starts with an ADR reference.
    /// A parenthesis breaks a run, a wrapped comment line does not.</summary>
    [Theory]
    [MemberData(nameof(CitationProbes))]
    public void The_citation_rule_flags_every_bare_number(string text, bool flagged)
    {
        Assert.Equal(flagged, BareCitationIn(text));
    }

    public static IEnumerable<object[]> NumberedDecisionProbes => ProbesOf("numberedDecision");

    public static IEnumerable<object[]> SpecSectionProbes => ProbesOf("specSection");

    public static IEnumerable<object[]> CitationProbes => ProbesOf("citation");

    /// <summary>A rule with probes that only ever agree with it proves nothing: each of the
    /// three keeps at least one probe it flags and one it lets through.</summary>
    [Fact]
    public void Every_rule_has_a_probe_it_flags_and_one_it_passes()
    {
        foreach (var rule in new[] { "citation", "numberedDecision", "specSection" })
        {
            var own = Probes.Where(p => p.Rule == rule).ToList();
            Assert.Contains(own, p => p.Flagged);
            Assert.Contains(own, p => !p.Flagged);
        }
        Assert.All(Probes, p => Assert.Contains(p.Rule, new[] { "citation", "numberedDecision", "specSection" }));
    }

    /// <summary>Every regular expression in the rule file compiles, and none uses a construct
    /// .NET and JavaScript read differently, since the pre-commit script compiles the same text
    /// as a JavaScript pattern. The list of such constructs carries an example each, so it
    /// proves it still sees them.</summary>
    [Fact]
    public void The_rule_file_regexes_compile_and_stay_portable()
    {
        var forbidden = Json.GetProperty("forbidden").EnumerateArray()
            .Select(f => (Pattern: new Regex(f.GetProperty("pattern").GetString()!),
                Example: f.GetProperty("example").GetString()!,
                Reason: f.GetProperty("reason").GetString()!))
            .ToList();
        Assert.NotEmpty(forbidden);
        foreach (var f in forbidden)
        {
            Assert.True(f.Pattern.IsMatch(f.Example), $"The check for {f.Reason} no longer sees its own example '{f.Example}'.");
        }

        var sources = new List<(string Name, string Source, bool IgnoreCase)>();
        foreach (var r in Json.GetProperty("regex").EnumerateObject())
        {
            sources.Add((r.Name, Resolve(r.Value.GetProperty("pattern").GetString()!), r.Value.GetProperty("ignoreCase").GetBoolean()));
        }
        foreach (var p in Parts)
        {
            sources.Add((p.Key, Resolve(p.Value), false));
        }
        Assert.True(sources.Count >= 10, $"Only {sources.Count} patterns in the rule file.");

        foreach (var (name, source, ignoreCase) in sources)
        {
            var compiled = Record.Exception(() => new Regex(
                source, ignoreCase ? RegexOptions.IgnoreCase | RegexOptions.CultureInvariant : RegexOptions.None));
            Assert.True(compiled is null, $"{name} does not compile: {compiled?.Message}");
            foreach (var f in forbidden)
            {
                Assert.False(f.Pattern.IsMatch(source), $"{name} uses {f.Reason}.");
            }
        }
    }

    /// <summary>The pre-commit script and this test apply one rule. Both read one rule file and
    /// both prove its probes, but a reader can still drift in the walk, the files it takes or
    /// the way it cuts a line, so this feeds one tree to both: every probe written as a source
    /// file, a migration, a doc and a root file. What the script reports is what these scans
    /// report, file by file and line by line. Needs Node: where it is missing the test fails
    /// when CI is set and is skipped on a developer machine.</summary>
    [MaintainerFact]
    public void The_pre_commit_script_applies_the_same_rule()
    {
        var repo = RepoRoot();
        var script = Path.Combine(repo, "scripts", "maintainer", "check-citations.mjs");
        Assert.True(File.Exists(script), $"The pre-commit script is missing: {script}");

        var dir = Path.Combine(Path.GetTempPath(), "coffer-citation-sync-" + Guid.NewGuid().ToString("N"));
        try
        {
            foreach (var r in Roots.Concat(NumberedDecisionRoots).Distinct())
            {
                Directory.CreateDirectory(Path.Combine(dir, r));
            }
            for (var i = 0; i < Probes.Count; i++)
            {
                File.WriteAllText(Path.Combine(dir, "src", $"probe{i}.ts"), Probes[i].Text);
                File.WriteAllText(Path.Combine(dir, "db", $"probe{i}.sql"), Probes[i].Text);
                File.WriteAllText(Path.Combine(dir, "docs", $"probe{i}.md"), Probes[i].Text);
                File.WriteAllText(Path.Combine(dir, $"probe{i}.md"), Probes[i].Text);
            }
            // A file the rule must not read: a skipped directory, and an extension it does not scan.
            Directory.CreateDirectory(Path.Combine(dir, "src", "node_modules"));
            // Built from pieces, so this file carries no citation of its own.
            var offending = string.Concat("decision ", "D", "5", " and spec ", "2.6");
            File.WriteAllText(Path.Combine(dir, "src", "node_modules", "skipped.ts"), offending);
            File.WriteAllText(Path.Combine(dir, "src", "data.json"), offending);

            var expected = ScanCitations(dir).Violations
                .Concat(ScanNumbered(dir).Violations)
                .Concat(ScanSpec(dir).Violations)
                .Select(v => v.Split('\n')[0])
                .Order(StringComparer.Ordinal)
                .ToList();
            Assert.NotEmpty(expected);

            var info = new ProcessStartInfo("node")
            {
                WorkingDirectory = repo,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8,
            };
            info.ArgumentList.Add(script);
            info.ArgumentList.Add("--dir");
            info.ArgumentList.Add(dir);

            Process process;
            try
            {
                process = Process.Start(info) ?? throw new InvalidOperationException("node did not start");
            }
            catch (Win32Exception)
            {
                // No Node here. Where the comparison is meant to run (CI), a missing Node is a
                // failure, not a pass that compared nothing; on a machine without Node it is skipped.
                if (RunsInCi())
                {
                    Assert.Fail("node is not on PATH; the citation script and the .NET rule were not compared.");
                }
                return;
            }
            using (process)
            {
                var stdout = process.StandardOutput.ReadToEndAsync();
                var stderr = process.StandardError.ReadToEndAsync();
                if (!process.WaitForExit(TimeSpan.FromMinutes(2)))
                {
                    process.Kill(entireProcessTree: true);
                    Assert.Fail("The pre-commit script did not finish in two minutes.");
                }
                var output = stdout.GetAwaiter().GetResult();
                var error = stderr.GetAwaiter().GetResult();

                Assert.True(process.ExitCode == 1, $"Exit code {process.ExitCode}, expected 1 (offenders found).\n{output}\n{error}");
                var reported = output.Split('\n')
                    .Select(l => l.TrimEnd('\r'))
                    .Where(l => Regex.IsMatch(l, @"^\S+:[0-9]+: "))
                    .Order(StringComparer.Ordinal)
                    .ToList();
                Assert.Equal(expected, reported);
            }
        }
        finally
        {
            Directory.Delete(dir, recursive: true);
        }
    }

    private static bool RunsInCi() =>
        !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("CI"))
        || !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("GITHUB_ACTIONS"));

    private static IEnumerable<object[]> ProbesOf(string rule) =>
        Probes.Where(p => p.Rule == rule).Select(p => new object[] { p.Text, p.Flagged });

    /// <summary>Whether a text holds a bare decision number: a match of the rule that is
    /// neither a format specifier nor part of a run that starts with an ADR reference.</summary>
    private static bool BareCitationIn(string text) =>
        Citation.Matches(text).Any(m => !IsFormatSpecifier(text, m.Index) && !NamesItsAdr(text, m.Index));

    private static ScanResult ScanCitations(string repo)
    {
        var result = new ScanResult
        {
            Files = Roots.SelectMany(r => SourceFiles(repo, Path.Combine(repo, r))).ToList(),
        };
        foreach (var file in result.Files)
        {
            var relative = Path.GetRelativePath(repo, file).Replace('\\', '/');
            var text = File.ReadAllText(file);
            foreach (Match m in Citation.Matches(text))
            {
                if (IsFormatSpecifier(text, m.Index)) continue;
                if (NamesItsAdr(text, m.Index))
                {
                    result.Cited++;
                    continue;
                }

                var lineStart = text.LastIndexOf('\n', Math.Max(0, m.Index - 1)) + 1;
                var lineEnd = text.IndexOf('\n', m.Index);
                var line = text[lineStart..(lineEnd < 0 ? text.Length : lineEnd)].Trim();
                var allowed = Allowed.Keys.FirstOrDefault(k =>
                    k.File == relative && line.Contains(k.Fragment, StringComparison.Ordinal));
                if (allowed != default)
                {
                    result.AllowedSeen.Add(allowed);
                    continue;
                }
                var lineNo = text.AsSpan(0, m.Index).Count('\n') + 1;
                result.Violations.Add($"{relative}:{lineNo}: {m.Value}\n    {line}");
            }
        }
        return result;
    }

    private static ScanResult ScanNumbered(string repo)
    {
        var result = new ScanResult { Files = NumberedFiles(repo) };
        foreach (var file in result.Files)
        {
            var relative = Path.GetRelativePath(repo, file).Replace('\\', '/');
            var text = File.ReadAllText(file);
            foreach (Match m in NumberedDecision.Matches(text))
            {
                var lineStart = text.LastIndexOf('\n', Math.Max(0, m.Index - 1)) + 1;
                var lineEnd = text.IndexOf('\n', m.Index);
                var line = text[lineStart..(lineEnd < 0 ? text.Length : lineEnd)].Trim();
                var allowed = AllowedNumbered.Keys.FirstOrDefault(k =>
                    k.File == relative && line.Contains(k.Fragment, StringComparison.Ordinal));
                if (allowed != default)
                {
                    result.AllowedSeen.Add(allowed);
                    continue;
                }
                var lineNo = text.AsSpan(0, m.Index).Count('\n') + 1;
                result.Violations.Add($"{relative}:{lineNo}: {CommentWrap.Replace(m.Value, " ")}\n    {line}");
            }
        }
        return result;
    }

    private static ScanResult ScanSpec(string repo)
    {
        var result = new ScanResult { Files = NumberedFiles(repo) };
        foreach (var file in result.Files)
        {
            var relative = Path.GetRelativePath(repo, file).Replace('\\', '/');
            var text = File.ReadAllText(file);
            foreach (Match m in SpecSection.Matches(text))
            {
                var lineStart = text.LastIndexOf('\n', Math.Max(0, m.Index - 1)) + 1;
                var lineEnd = text.IndexOf('\n', m.Index);
                var line = text[lineStart..(lineEnd < 0 ? text.Length : lineEnd)].Trim();
                var lineNo = text.AsSpan(0, m.Index).Count('\n') + 1;
                result.Violations.Add($"{relative}:{lineNo}: {CommentWrap.Replace(m.Value, " ")}\n    {line}");
            }
        }
        return result;
    }

    /// <summary>The files the numbered-decision and section rules read: the numbered roots, and
    /// the same kinds of file at the repository root.</summary>
    private static List<string> NumberedFiles(string repo) =>
        NumberedDecisionRoots
            .SelectMany(r => SourceFiles(repo, Path.Combine(repo, r), NumberedDecisionExtensions))
            .Concat(Directory.EnumerateFiles(repo, "*", SearchOption.TopDirectoryOnly)
                .Where(f => NumberedDecisionExtensions.Contains(Path.GetExtension(f)))
                .Select(f => f.Replace('\\', '/')))
            .ToList();

    private static void AssertContainsFiles(List<string> files, JsonElement floor)
    {
        foreach (var suffix in Strings(floor.GetProperty("mustContainSuffix")))
        {
            Assert.Contains(files, f => f.EndsWith(suffix, StringComparison.Ordinal));
        }
    }

    private static void AssertContainsExactFiles(List<string> files, string repo, JsonElement floor)
    {
        foreach (var exact in Strings(floor.GetProperty("mustContainExact")))
        {
            Assert.Contains(Path.Combine(repo, exact).Replace('\\', '/'), files);
        }
    }

    // A .NET format specifier is not a citation.
    private static bool IsFormatSpecifier(string text, int index)
    {
        var lineStart = text.LastIndexOf('\n', Math.Max(0, index - 1)) + 1;
        return FormatSpecifierBefore.IsMatch(text[lineStart..index]);
    }

    /// <summary>The citation's run starts with an ADR reference, read across a wrapped comment.</summary>
    private static bool NamesItsAdr(string text, int index)
    {
        var start = Math.Max(0, index - 200);
        var before = CommentWrap.Replace(text[start..index], " ");
        var run = RunBefore.Match(before);
        var head = run.Success ? before[..run.Index] : before;
        return AdrReferenceBefore.IsMatch(head);
    }

    private static IEnumerable<string> SourceFiles(string repo, string root, HashSet<string>? extensions = null) =>
        Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories)
            .Where(f => (extensions ?? Extensions).Contains(Path.GetExtension(f)))
            .Where(f => !Path.GetRelativePath(repo, f).Replace('\\', '/').Split('/')
                .Any(SkippedDirectories.Contains))
            .Select(f => f.Replace('\\', '/'));

    private static string Message(string name) => Json.GetProperty("messages").GetProperty(name).GetString()!;

    private static string[] Strings(JsonElement array) => array.EnumerateArray().Select(e => e.GetString()!).ToArray();

    private static HashSet<string> BuildNumberedExtensions()
    {
        var set = new HashSet<string>(Extensions, StringComparer.OrdinalIgnoreCase);
        foreach (var extra in Strings(Json.GetProperty("scope").GetProperty("numberedExtraExtensions")))
        {
            set.Add(extra);
        }
        return set;
    }

    private static Dictionary<(string File, string Fragment), string> AllowList(string name) =>
        Json.GetProperty(name).EnumerateArray().ToDictionary(
            e => (e.GetProperty("file").GetString()!, e.GetProperty("fragment").GetString()!),
            e => e.GetProperty("reason").GetString()!);

    /// <summary>A rule's pattern with each <c>&lt;&lt;Name&gt;&gt;</c> replaced by that part's text.</summary>
    private static string Resolve(string pattern)
    {
        for (var depth = 0; PartToken.IsMatch(pattern); depth++)
        {
            if (depth >= 10) throw new InvalidOperationException("A part of the rule file refers to itself.");
            pattern = PartToken.Replace(pattern, m => Parts[m.Groups[1].Value]);
        }
        return pattern;
    }

    private static Regex Compile(string name)
    {
        var rule = Json.GetProperty("regex").GetProperty(name);
        var options = RegexOptions.Compiled;
        if (rule.GetProperty("ignoreCase").GetBoolean())
        {
            options |= RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
        }
        return new Regex(Resolve(rule.GetProperty("pattern").GetString()!), options);
    }

    private static JsonDocument LoadRules() =>
        JsonDocument.Parse(File.ReadAllText(Path.Combine(RepoRoot(), "tests", "Api.Tests", "Unit", RulesFileName)));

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
