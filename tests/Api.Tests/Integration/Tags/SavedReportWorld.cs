using System.Text.Json;

using Npgsql;

using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Tags;

/// <summary>
/// Two ledgers of saved reports filtering on tags: the fixture every test of a tag
/// merge's saved-report repoint shares, called directly or through the merge.
/// </summary>
/// <remarks>
/// <para>In A: the owner, an editor, a viewer, and members X (viewer) and Y (owner) with
/// private and shared reports whose <c>tagIds</c> name tag S: alone, beside another tag,
/// beside the target T (which the merge must then list once), in upper case, and as the
/// legacy scalar <c>tagId</c> an SPA older than lists still saves (folded into
/// <c>tagIds</c> when rewritten); the editor's own private one. Beside them, reports on
/// another tag, already on T, with no tags, a null list, a non-uuid, a number, a uuid with
/// a suffix, and a legacy <c>tagId</c> that is no uuid. In B: a report whose list names
/// A's S, and one on B's own tag. A user with no grant at all.</para>
/// <para>Stored specs hold <c>tagIds</c> since migration 306, which rewrote every stored
/// <c>tagId</c>; the world is written after the migrations ran, as a save writes today.</para>
/// </remarks>
internal sealed record SavedReportWorld(
    SyntheticLedger A, SyntheticLedger B,
    Guid Editor, Guid Viewer, Guid X, Guid Y, Guid Stranger,
    Guid S, Guid T, Guid Other, Guid TagOfB,
    IReadOnlyList<Guid> OnS, Guid EditorsOwnOnS, IReadOnlyList<Guid> SharedOnS,
    IReadOnlyList<Guid> UntouchedInA, IReadOnlyList<Guid> InB,
    IReadOnlyDictionary<Guid, Guid> OwnerOf,
    IReadOnlyDictionary<Guid, IReadOnlyList<Guid>> TagsAfterMerge)
{
    /// <summary>Every report was seeded with this created and updated stamp.</summary>
    public static readonly DateTime Stamp = new(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc);

    public static async Task<SavedReportWorld> BuildAsync(TestDatabase database)
    {
        var a = await SyntheticLedger.CreateAsync(database);
        var b = await SyntheticLedger.CreateAsync(database);
        var editor = await a.AddMemberAsync("editor");
        var viewer = await a.AddMemberAsync("viewer");
        var x = await a.AddMemberAsync("viewer");
        var y = await a.AddMemberAsync("owner");
        var stranger = await AddUserWithoutGrantsAsync(database);

        var s = await a.AddBareTagAsync("Tag S");
        var t = await a.AddBareTagAsync("Tag T");
        var other = await a.AddBareTagAsync("Tag O");
        var tagOfB = await b.AddBareTagAsync("Tag S");

        var owners = new Dictionary<Guid, Guid>();
        async Task<Guid> Report(SyntheticLedger ledger, Guid owner, string visibility, string spec)
        {
            var id = await ReportAsync(database, ledger, owner, visibility, spec);
            owners[id] = owner;
            return id;
        }

        var after = new Dictionary<Guid, IReadOnlyList<Guid>>();
        async Task<Guid> ReportOnS(Guid owner, string visibility, string spec, params Guid[] tagsAfter)
        {
            var id = await Report(a, owner, visibility, spec);
            after[id] = tagsAfter;
            return id;
        }

        var onS = new List<Guid>
        {
            await ReportOnS(x, "private", Spec(List(s)), t),
            await ReportOnS(x, "ledger", Spec(List(s)), t),
            await ReportOnS(y, "private", Spec(List(s)), t),
            // Beside another tag: the other stays, in its place.
            await ReportOnS(y, "ledger", Spec(List(s, other)), t, other),
            // The same uuid in upper case: the parser accepts either case.
            await ReportOnS(y, "private", Spec($"[\"{s.ToString().ToUpperInvariant()}\"]"), t),
            // Beside the target: listed once, where it first appeared.
            await ReportOnS(y, "private", Spec(List(t, s)), t),
            // The legacy scalar of an older SPA's save: folded into the list.
            await ReportOnS(y, "ledger", Legacy(Tag(s)), t),
        };
        var editorsOwn = await ReportOnS(editor, "private", Spec(List(s)), t);
        onS.Add(editorsOwn);
        var shared = new[] { onS[1], onS[3], onS[6] };

        var untouched = new List<Guid>
        {
            await Report(a, x, "ledger", Spec(List(other))),
            await Report(a, y, "private", Spec(List(t))),
            await Report(a, x, "private", """{"groupBy": "category"}"""),
            await Report(a, y, "ledger", Spec("null")),
            await Report(a, x, "private", Spec("[\"not-a-uuid\"]")),
            await Report(a, y, "private", Spec("[42]")),
            await Report(a, editor, "ledger", Spec($"[\"{s}-0\"]")),
            await Report(a, x, "private", Legacy("\"not-a-uuid\"")),
        };
        var inB = new List<Guid>
        {
            // A's tag id, in another ledger: never reached by a merge in A.
            await Report(b, b.UserId, "private", Spec(List(s))),
            await Report(b, b.UserId, "ledger", Spec(List(tagOfB))),
        };

        return new SavedReportWorld(a, b, editor, viewer, x, y, stranger, s, t, other, tagOfB,
            onS, editorsOwn, shared, untouched, inB, owners, after);
    }

    private static string Spec(string tagIdsJson) =>
        $$"""{"tagIds": {{tagIdsJson}}, "groupBy": "category", "from": "2026-01-01"}""";

    private static string Legacy(string tagIdJson) =>
        $$"""{"tagId": {{tagIdJson}}, "groupBy": "category", "from": "2026-01-01"}""";

    private static string List(params Guid[] ids) => $"[{string.Join(", ", ids.Select(Tag))}]";

    private static string Tag(Guid id) => $"\"{id}\"";

    private static async Task<Guid> AddUserWithoutGrantsAsync(TestDatabase database)
    {
        var id = Guid.NewGuid();
        await using var db = database.NewServiceDbContext();
        db.Users.Add(new UserRow
        {
            Id = id,
            DisplayName = $"stranger-{id:N}",
            Username = $"stranger-{id:N}",
            CreatedBy = "integration-test",
        });
        await db.SaveChangesAsync();
        return id;
    }

    private static async Task<Guid> ReportAsync(
        TestDatabase database, SyntheticLedger ledger, Guid owner, string visibility, string spec)
    {
        var id = Guid.NewGuid();
        await using var connection = database.OpenServiceConnection();
        await using var command = new NpgsqlCommand("""
            INSERT INTO saved_reports (id, ledger_id, owner_user_id, name, spec, visibility, created_at, updated_at)
            VALUES (@id, @ledger, @owner, @name, @spec::jsonb, @visibility, @stamp, @stamp)
            """, connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("ledger", ledger.LedgerId);
        command.Parameters.AddWithValue("owner", owner);
        command.Parameters.AddWithValue("name", $"Report {id:N}");
        command.Parameters.AddWithValue("spec", spec);
        command.Parameters.AddWithValue("visibility", visibility);
        command.Parameters.AddWithValue("stamp", Stamp);
        await command.ExecuteNonQueryAsync();
        return id;
    }

    /// <summary>
    /// One saved report as stored: its tag list and legacy tag apart from the rest of its
    /// spec.
    /// </summary>
    public sealed record Report(
        Guid LedgerId, Guid Owner, string Name, string Visibility,
        string? Spec, string? TagIds, string? TagId, string SpecWithoutTags, DateTime CreatedAt, DateTime UpdatedAt);

    /// <summary>
    /// Every saved report of the world's two ledgers, keyed by id — a refusal must leave
    /// all of them. Other tests write saved reports on the same database, so the read
    /// stops at these two; B's reports, one of which names A's tag, are what would catch
    /// a repoint that ignores its ledger.
    /// </summary>
    public async Task<Dictionary<Guid, Report>> ReportsAsync(TestDatabase database)
    {
        await using var connection = database.OpenServiceConnection();
        await using var command = new NpgsqlCommand("""
            SELECT id, ledger_id, owner_user_id, name, visibility, spec::text,
                   (spec -> 'tagIds')::text, (spec -> 'tagId')::text,
                   (spec - 'tagIds' - 'tagId')::text, created_at, updated_at
              FROM saved_reports
             WHERE ledger_id IN (@a, @b)
            """, connection);
        command.Parameters.AddWithValue("a", A.LedgerId);
        command.Parameters.AddWithValue("b", B.LedgerId);
        await using var reader = await command.ExecuteReaderAsync();
        var result = new Dictionary<Guid, Report>();
        while (await reader.ReadAsync())
        {
            result[reader.GetGuid(0)] = new Report(
                reader.GetGuid(1), reader.GetGuid(2), reader.GetString(3), reader.GetString(4),
                reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.IsDBNull(7) ? null : reader.GetString(7),
                reader.GetString(8), reader.GetDateTime(9), reader.GetDateTime(10));
        }
        return result;
    }

    /// <summary>The tags a stored list names, as the strings it holds.</summary>
    public static IReadOnlyList<string> ListOf(string? tagIdsJson)
    {
        if (tagIdsJson is null) return [];
        using var json = JsonDocument.Parse(tagIdsJson);
        return [.. json.RootElement.EnumerateArray().Select(e => e.GetString()!)];
    }

    /// <summary>
    /// The repoint left exactly what it should: every report on S lists the tags it should
    /// after the merge, each once, in the lower-case "D" form for T, with no legacy
    /// <c>tagId</c> left and nothing else about it changed; every other report of both
    /// ledgers is as it was; nothing was added, removed or stamped as edited.
    /// </summary>
    public void AssertRepointedOnly(Dictionary<Guid, Report> before, Dictionary<Guid, Report> after)
    {
        foreach (var id in OnS)
        {
            Assert.Equal(TagsAfterMerge[id].Select(g => g.ToString()), ListOf(after[id].TagIds));
            Assert.Null(after[id].TagId);
            Assert.Equal(
                before[id] with { Spec = null, TagIds = null, TagId = null },
                after[id] with { Spec = null, TagIds = null, TagId = null });
        }
        foreach (var id in UntouchedInA.Concat(InB))
            Assert.Equal(before[id], after[id]);
        Assert.Equal(before.Keys.Order(), after.Keys.Order());
        Assert.All(after.Values, r => Assert.Equal(Stamp, r.UpdatedAt));
    }
}
