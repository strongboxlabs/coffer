namespace Coffer.Api.Tests.Unit.Db;

/// <summary>
/// The explicit allow-list of writers and routes the entity edit-version build has not yet
/// classified (ADR-0126): <c>tests/Api.Tests/Unit/Db/EntityVersionPending.txt</c>, one entry per
/// line (<c>key</c>, optionally <c># note</c>), for the two catalogs
/// (<see cref="EntityVersionWriterCatalogTests"/>, <c>EntityVersionRouteCatalogTests</c>).
/// </summary>
/// <remarks>
/// <para>An entry is a promise, not a classification: the writer it names is not yet versioned.
/// A catalog test passes a pending entry only while it is listed in the file, prints the whole
/// list on every run, and fails a pending entry that is also classified (it must be removed
/// from the file when its lane classifies it) or that no longer exists. A new writer that is in
/// neither the catalog nor the file fails.</para>
/// <para>The file must be EMPTY at the end of the build: the lane that classifies the last entry
/// sets <see cref="MustBeEmpty"/> to true, which turns the list into a failing test.</para>
/// </remarks>
internal static class EntityVersionPending
{
    /// <summary>True from the end of the build: a pending entry then fails the catalogs.</summary>
    public const bool MustBeEmpty = true;

    public static string FilePath => Path.Combine(
        BalanceGuardCatalogTests.RepoRoot(), "tests", "Api.Tests", "Unit", "Db", "EntityVersionPending.txt");

    /// <summary>The entries (the key before any <c>#</c> note), in file order.</summary>
    public static IReadOnlyList<string> Read() =>
        File.ReadAllLines(FilePath)
            .Select(l => l.Split('#')[0].Trim())
            .Where(l => l.Length > 0)
            .ToList();
}
