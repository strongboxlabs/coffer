using System.Globalization;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db;

/// <summary>
/// The entities, besides a transaction, that carry an edit version (ADR-0126, migration 317).
/// A category is an <c>accounts</c> row, so <see cref="Accounts"/> and <see cref="Categories"/>
/// share one column and differ only in the words and the codes a refusal uses.
/// </summary>
public enum VersionedEntity
{
    Accounts,
    Categories,
    Securities,
    Reminders,
    Tags,
    BudgetTargets,
}

/// <summary>The wire names of <see cref="VersionedEntity"/>: the <c>entity</c> extension of a
/// refusal, and the front of its code (<c>categories-version-conflict</c>).</summary>
public static class VersionedEntityNames
{
    /// <summary>The wire token: accounts, categories, securities, reminders, tags, budget-targets.</summary>
    public static string Wire(this VersionedEntity entity) => entity switch
    {
        VersionedEntity.Accounts => "accounts",
        VersionedEntity.Categories => "categories",
        VersionedEntity.Securities => "securities",
        VersionedEntity.Reminders => "reminders",
        VersionedEntity.Tags => "tags",
        VersionedEntity.BudgetTargets => "budget-targets",
        _ => throw new ArgumentOutOfRangeException(nameof(entity)),
    };

    /// <summary>The noun a refusal's words use.</summary>
    public static string Noun(this VersionedEntity entity) => entity switch
    {
        VersionedEntity.Accounts => "account",
        VersionedEntity.Categories => "category",
        VersionedEntity.Securities => "security",
        VersionedEntity.Reminders => "reminder",
        VersionedEntity.Tags => "tag",
        VersionedEntity.BudgetTargets => "budget target",
        _ => throw new ArgumentOutOfRangeException(nameof(entity)),
    };

    /// <summary>409: <c>&lt;entity&gt;-version-conflict</c>.</summary>
    public static string ConflictCode(this VersionedEntity entity) => $"{entity.Wire()}-version-conflict";

    /// <summary>422: <c>&lt;entity&gt;-version-required</c>.</summary>
    public static string RequiredCode(this VersionedEntity entity) => $"{entity.Wire()}-version-required";

    /// <summary>422: <c>&lt;entity&gt;-version-invalid</c>.</summary>
    public static string InvalidCode(this VersionedEntity entity) => $"{entity.Wire()}-version-invalid";

    /// <summary>The entity named by its wire token, or null.</summary>
    public static VersionedEntity? FromWire(string? wire) =>
        Enum.GetValues<VersionedEntity>().Cast<VersionedEntity?>()
            .FirstOrDefault(e => string.Equals(e!.Value.Wire(), wire, StringComparison.Ordinal));
}

/// <summary>
/// A write that named the version of an account, category, security, reminder, tag or budget
/// cell that another write has since moved on: nothing was written. Answered as a 409
/// <c>&lt;entity&gt;-version-conflict</c> with the current version and the entity as the editor
/// loads it (<c>EntityVersionConflictExceptionHandler</c>), and in the same words over MCP.
/// </summary>
/// <param name="entity">Which entity.</param>
/// <param name="entityId">The row's id; a budget cell's category id.</param>
/// <param name="currentVersion">The stored version; 0 for a budget cell that has no row.</param>
/// <param name="month">A budget cell's month (first of the month); null for every other entity.</param>
public sealed class EntityVersionConflictException(
    VersionedEntity entity, Guid entityId, long currentVersion, DateOnly? month = null)
    : InvalidOperationException(DetailFor(entity))
{
    /// <summary>The words every refusal of <paramref name="entity"/> reads.</summary>
    public static string DetailFor(VersionedEntity entity) =>
        $"This {entity.Noun()} was changed by another edit since it was read. Nothing was changed. "
        + "Reload it and apply the edit again.";

    public VersionedEntity Entity { get; } = entity;

    public Guid EntityId { get; } = entityId;

    public long CurrentVersion { get; } = currentVersion;

    public DateOnly? Month { get; } = month;
}

/// <summary>
/// A bulk write over several cells that named versions at least one of which is stale: the
/// whole batch was refused and nothing was written. Answered as a 409 <c>bulk-version-conflict</c>
/// with <c>entity</c>, <c>staleCount</c> and <c>staleKeys</c> (the first
/// <see cref="ListLimit"/>, in key order).
/// </summary>
public sealed class BulkEntityVersionConflictException(
    VersionedEntity entity, IReadOnlyList<string> staleKeys, int staleCount)
    : InvalidOperationException(DetailFor(entity))
{
    /// <summary>How many stale keys a refusal names.</summary>
    public const int ListLimit = 50;

    /// <summary>The words every refusal of <paramref name="entity"/> reads.</summary>
    public static string DetailFor(VersionedEntity entity) =>
        $"Some of the selected {entity.Wire().Replace('-', ' ')} were changed by another edit since they were read. "
        + "Nothing was changed. Reload them and apply the edit again.";

    public VersionedEntity Entity { get; } = entity;

    public IReadOnlyList<string> StaleKeys { get; } = staleKeys;

    public int StaleCount { get; } = staleCount;
}

/// <summary>
/// A budget cell's key in a <c>versions</c> map: <c>&lt;categoryId&gt;:&lt;yyyy-MM&gt;</c>.
/// </summary>
public static class BudgetCellKey
{
    public static string Format(Guid categoryId, DateOnly month) =>
        $"{categoryId:D}:{month.ToString("yyyy-MM", CultureInfo.InvariantCulture)}";

    /// <summary>Parses a key; the month is the first day of the month.</summary>
    public static bool TryParse(string? key, out Guid categoryId, out DateOnly month)
    {
        categoryId = Guid.Empty;
        month = default;
        if (key is null) return false;
        var colon = key.IndexOf(':', StringComparison.Ordinal);
        if (colon <= 0) return false;
        if (!Guid.TryParse(key.AsSpan(0, colon), out categoryId)) return false;
        if (!DateOnly.TryParseExact(key[(colon + 1)..] + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out month)) return false;
        return true;
    }
}

/// <summary>
/// The version check of the entities migration 317 gave one (ADR-0126), made by a repository
/// entry method under the ledger write lock (<c>BeginLedgerWriteAsync</c>, the first statement of
/// the transaction), exactly as <see cref="TransactionVersions"/> does for a header. The stamp
/// is <see cref="EditStamp"/>: <see cref="EditStamp.System"/> neither checks nor bumps,
/// <see cref="EditStamp.User"/> bumps and, when it names a version, checks it first.
/// </summary>
/// <remarks>
/// <para>Bump rule: every write that changes a field an editor loads and can send back bumps,
/// once, in the save that writes it, whoever makes it (a person, or a background writer such as
/// a reminder's auto-post, a feed sync moving the last-sync stamp the sync-from editor shows, a
/// merge rewriting a reminder's template, which bumps the series the reminder editor holds). A
/// system writer that changes nothing an editor shows (the import-provider memory, a security's
/// quote-currency stamp) neither checks nor bumps; the price writes that deliberately do not
/// bump, pending the owner's decision, are named in ADR-0126 D10. A no-op bumps nothing. Bump with <c>row.BumpVersion()</c> on a tracked
/// row, or <c>SetProperty(r =&gt; r.Version, r =&gt; r.Version + 1)</c> on a set-based write.</para>
/// <para>The by-id helpers do not refuse a row that is not in the ledger: the caller's own
/// not-found branch answers it, as for a header. A budget cell is the exception: no row is
/// version 0, "must not exist".</para>
/// </remarks>
internal static class EntityVersions
{
    /// <summary>Refuse a write whose <paramref name="expected"/> version is not
    /// <paramref name="currentVersion"/>. No refusal when none is named.</summary>
    public static void RefuseStale(
        VersionedEntity entity, Guid entityId, long currentVersion, long? expected, DateOnly? month = null)
    {
        if (expected is { } named && named != currentVersion)
            throw new EntityVersionConflictException(entity, entityId, currentVersion, month);
    }

    /// <summary><see cref="RefuseStale(VersionedEntity, Guid, long, long?, DateOnly?)"/> for a
    /// loaded account or category row.</summary>
    public static void RefuseStale(AccountRow row, VersionedEntity entity, long? expected)
    {
        ArgumentNullException.ThrowIfNull(row);
        RefuseStale(entity, row.Id, row.Version, expected);
    }

    /// <summary>For a loaded security.</summary>
    internal static void RefuseStale(SecurityRow row, long? expected)
    {
        ArgumentNullException.ThrowIfNull(row);
        RefuseStale(VersionedEntity.Securities, row.Id, row.Version, expected);
    }

    /// <summary>For a loaded reminder series.</summary>
    internal static void RefuseStale(RecurringTransactionRow row, long? expected)
    {
        ArgumentNullException.ThrowIfNull(row);
        RefuseStale(VersionedEntity.Reminders, row.Id, row.Version, expected);
    }

    /// <summary>For a loaded tag.</summary>
    internal static void RefuseStale(TagRow row, long? expected)
    {
        ArgumentNullException.ThrowIfNull(row);
        RefuseStale(VersionedEntity.Tags, row.Id, row.Version, expected);
    }

    /// <summary>For a loaded budget cell.</summary>
    public static void RefuseStale(BudgetTargetRow row, long? expected)
    {
        ArgumentNullException.ThrowIfNull(row);
        RefuseStale(VersionedEntity.BudgetTargets, row.CategoryId, row.Version, expected, row.TargetMonth);
    }

    /// <summary>By id: an account or a category (<paramref name="entity"/> says which).</summary>
    public static async Task RefuseStaleAccountAsync(
        AppDbContext db, Guid ledgerId, Guid accountId, VersionedEntity entity, long? expected,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (expected is not { } named) return;
        var stored = await db.Accounts.AsNoTracking()
            .Where(a => a.Id == accountId && a.LedgerId == ledgerId)
            .Select(a => (long?)a.Version).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (stored is { } current) RefuseStale(entity, accountId, current, named);
    }

    /// <summary>By id: a security.</summary>
    public static async Task RefuseStaleSecurityAsync(
        AppDbContext db, Guid ledgerId, Guid securityId, long? expected, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (expected is not { } named) return;
        var stored = await db.Securities.AsNoTracking()
            .Where(s => s.Id == securityId && s.LedgerId == ledgerId)
            .Select(s => (long?)s.Version).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (stored is { } current) RefuseStale(VersionedEntity.Securities, securityId, current, named);
    }

    /// <summary>By id: a reminder series.</summary>
    public static async Task RefuseStaleReminderAsync(
        AppDbContext db, Guid ledgerId, Guid reminderId, long? expected, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (expected is not { } named) return;
        var stored = await db.RecurringTransactions.AsNoTracking()
            .Where(r => r.Id == reminderId && r.LedgerId == ledgerId)
            .Select(r => (long?)r.Version).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (stored is { } current) RefuseStale(VersionedEntity.Reminders, reminderId, current, named);
    }

    /// <summary>By id: a tag.</summary>
    public static async Task RefuseStaleTagAsync(
        AppDbContext db, Guid ledgerId, Guid tagId, long? expected, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (expected is not { } named) return;
        var stored = await db.Tags.AsNoTracking()
            .Where(t => t.Id == tagId && t.LedgerId == ledgerId)
            .Select(t => (long?)t.Version).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (stored is { } current) RefuseStale(VersionedEntity.Tags, tagId, current, named);
    }

    /// <summary>
    /// A budget cell, by (category, month). The cell with no row is version 0: a client that
    /// names 0 asserts it does not exist (a first set), and is refused once another write has
    /// made it; a client that names a version of a cell that has since been deleted is refused
    /// with current version 0.
    /// </summary>
    public static async Task RefuseStaleBudgetCellAsync(
        AppDbContext db, Guid ledgerId, Guid categoryId, DateOnly month, long? expected,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (expected is not { } named) return;
        var stored = await db.BudgetTargets.AsNoTracking()
            .Where(t => t.LedgerId == ledgerId && t.CategoryId == categoryId && t.TargetMonth == month)
            .Select(t => (long?)t.Version).FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        RefuseStale(VersionedEntity.BudgetTargets, categoryId, stored ?? 0, named, month);
    }

    /// <summary>
    /// A bulk budget write's check, under the lock: every cell the write touches is read once,
    /// and the whole batch is refused when any cell's version is not the one named (a cell with
    /// no key is read as 0, so a cell another write has since created is stale). Nothing is
    /// written. <see cref="BulkEntityVersionConflictException"/> names the first
    /// <see cref="BulkEntityVersionConflictException.ListLimit"/> stale keys.
    /// </summary>
    /// <param name="cells">The (category, month) cells the write touches.</param>
    /// <param name="versions">The client's map, keyed by <see cref="BudgetCellKey"/>; null checks nothing.</param>
    public static async Task RefuseAnyStaleBudgetCellsAsync(
        AppDbContext db, Guid ledgerId, IReadOnlyCollection<(Guid CategoryId, DateOnly Month)> cells,
        IReadOnlyDictionary<string, long>? versions, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(cells);
        if (versions is null) return;
        var categoryIds = cells.Select(c => c.CategoryId).Distinct().ToArray();
        var stored = await db.BudgetTargets.AsNoTracking()
            .Where(t => t.LedgerId == ledgerId && categoryIds.Contains(t.CategoryId))
            .Select(t => new { t.CategoryId, t.TargetMonth, t.Version })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var current = stored.ToDictionary(t => BudgetCellKey.Format(t.CategoryId, t.TargetMonth), t => t.Version,
            StringComparer.Ordinal);
        var stale = cells
            .Select(c => BudgetCellKey.Format(c.CategoryId, c.Month))
            .Distinct(StringComparer.Ordinal)
            .Where(key => (versions.TryGetValue(key, out var named) ? named : 0L) != (current.TryGetValue(key, out var v) ? v : 0L))
            .Order(StringComparer.Ordinal)
            .ToList();
        if (stale.Count > 0)
            throw new BulkEntityVersionConflictException(
                VersionedEntity.BudgetTargets,
                stale.Take(BulkEntityVersionConflictException.ListLimit).ToList(), stale.Count);
    }
}

/// <summary>
/// The MCP tools' optional <c>versions</c> argument for the entities (ADR-0126), as
/// <c>McpWriteTools.VersionStamp</c> reads it for transactions: parallel to the ids the tool
/// names, null or empty meaning unconditional (the write still bumps).
/// </summary>
public static class McpEntityVersions
{
    /// <summary>The description every tool's <c>versions</c> parameter carries.</summary>
    public const string ParameterDescription =
        "Optional row versions the caller read (ADR-0126), parallel to the id list: versions[i] is the " +
        "version of the i-th id, as the read tools return it. A row whose current version differs is " +
        "refused and nothing is written. Omit to write unconditionally.";

    /// <summary>
    /// The version each id was read at, or null when none were passed. A length that is not the
    /// ids' is refused (<see cref="Coffer.Api.Mcp.McpRefusalException"/>).
    /// </summary>
    public static IReadOnlyDictionary<Guid, long>? ByIdOrNull(IReadOnlyList<Guid> ids, long[]? versions, string noun)
    {
        ArgumentNullException.ThrowIfNull(ids);
        if (versions is null || versions.Length == 0) return null;
        if (versions.Length != ids.Count)
            throw new Coffer.Api.Mcp.McpRefusalException(
                $"versions must have one entry per {noun} id ({ids.Count}); got {versions.Length}.");
        var named = new Dictionary<Guid, long>();
        for (var i = 0; i < ids.Count; i++) named[ids[i]] = versions[i];
        return named;
    }

    /// <summary>The stamp of a single-row tool call: the first version, when one was passed.</summary>
    public static EditStamp Stamp(long[]? versions, string noun)
    {
        if (versions is null || versions.Length == 0) return EditStamp.User();
        if (versions.Length != 1)
            throw new Coffer.Api.Mcp.McpRefusalException(
                $"versions must have one entry per {noun} id (1); got {versions.Length}.");
        return EditStamp.User(versions[0]);
    }
}
