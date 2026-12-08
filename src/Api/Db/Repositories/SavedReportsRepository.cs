using System.Text.Json;

using Microsoft.EntityFrameworkCore;

using Npgsql;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// Memorized reports (ADR-0104 D3, migration 244).
/// </summary>
/// <remarks>
/// <para>Row-level security does the visibility work, not this class. The
/// policy on <c>saved_reports</c> already restricts reads to rows you own or
/// the ledger shares, and writes to rows you own, so a query here that
/// "forgot" an owner check still cannot return or modify someone else's
/// private report. The explicit owner check in <see cref="UpdateAsync"/> and
/// <see cref="DeleteAsync"/> is there to turn a silent no-op into a 404, not
/// to provide the guarantee.</para>
/// <para>Each report names its owner (<see cref="SavedReportDto.OwnerName"/>). RLS shows
/// a request only its own <c>users</c> row, so another member's name is read through
/// <see cref="UsersRepository.DisplayNamesAsync"/>, on the service role, for the owners of
/// the reports RLS already let this context read: members of the ledger, whose names the
/// members list shows any member anyway. Constructed without one, as the Demo's examples
/// step does on a service context that sees every row, names are read through the
/// context itself.</para>
/// <para>Public because MCP's saved-report tools take it (a public tool method cannot take
/// an internal type); RLS is their boundary as it is the app's.</para>
/// </remarks>
public sealed class SavedReportsRepository
{
    /// <summary>The unique key one owner's report names are held to (migration 244).</summary>
    private const string OwnerNameKey = "uq_saved_reports_owner_name";

    private readonly AppDbContext _db;
    private readonly TimeProvider _clock;
    private readonly UsersRepository? _users;

    public SavedReportsRepository(AppDbContext db, TimeProvider clock, UsersRepository? users = null)
    {
        _db = db;
        _clock = clock;
        _users = users;
    }

    /// <summary>Every report the acting user can see in this ledger.</summary>
    public async Task<IReadOnlyList<SavedReportDto>> ListAsync(
        Guid ledgerId,
        CancellationToken cancellationToken = default)
    {
        var rows = await _db.SavedReports.AsNoTracking()
            .Where(r => r.LedgerId == ledgerId)
            .OrderBy(r => r.Name)
            .ThenBy(r => r.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var names = await OwnerNamesAsync(rows.Select(r => r.OwnerUserId), cancellationToken).ConfigureAwait(false);
        return rows.Select(r => ToDto(r, names)).ToList();
    }

    public async Task<SavedReportDto?> GetAsync(
        Guid ledgerId,
        Guid reportId,
        CancellationToken cancellationToken = default)
    {
        var row = await _db.SavedReports.AsNoTracking()
            .Where(r => r.LedgerId == ledgerId && r.Id == reportId)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
        if (row is null) return null;
        return ToDto(row, await OwnerNamesAsync([row.OwnerUserId], cancellationToken).ConfigureAwait(false));
    }

    /// <summary>
    /// Save a new report. <paramref name="description"/> is the text to store, or null
    /// for none.
    /// </summary>
    /// <exception cref="SavedReportNameTakenException">The owner already has a report of
    /// that name in this ledger.</exception>
    public async Task<SavedReportDto> CreateAsync(
        Guid ledgerId,
        Guid ownerUserId,
        string name,
        string specJson,
        string visibility,
        string? description = null,
        CancellationToken cancellationToken = default)
    {
        var now = _clock.GetUtcNow().UtcDateTime;
        var row = new SavedReportRow
        {
            Id = Guid.NewGuid(),
            LedgerId = ledgerId,
            OwnerUserId = ownerUserId,
            Name = name,
            Spec = specJson,
            Visibility = visibility,
            Description = description,
            CreatedAt = now,
            UpdatedAt = now,
        };
        _db.SavedReports.Add(row);
        await SaveAsync(row, cancellationToken).ConfigureAwait(false);
        return ToDto(row, await OwnerNamesAsync([ownerUserId], cancellationToken).ConfigureAwait(false));
    }

    /// <summary>
    /// Patch the fields that were supplied. Returns null when there is no such
    /// report the acting user may write — which, because of the policy's
    /// WITH CHECK, includes a ledger-shared report belonging to someone else.
    /// </summary>
    /// <param name="description">Null leaves the description alone; an empty string
    /// clears it; anything else is the text to store.</param>
    /// <exception cref="SavedReportNameTakenException">The new name is one the owner
    /// already uses in this ledger.</exception>
    public async Task<SavedReportDto?> UpdateAsync(
        Guid ledgerId,
        Guid reportId,
        Guid actingUserId,
        string? name,
        string? specJson,
        string? visibility,
        string? description = null,
        CancellationToken cancellationToken = default)
    {
        var row = await _db.SavedReports
            .FirstOrDefaultAsync(
                r => r.LedgerId == ledgerId && r.Id == reportId && r.OwnerUserId == actingUserId,
                cancellationToken).ConfigureAwait(false);
        if (row is null) return null;

        if (name is not null) row.Name = name;
        if (specJson is not null) row.Spec = specJson;
        if (visibility is not null) row.Visibility = visibility;
        if (description is not null) row.Description = description.Length == 0 ? null : description;
        row.UpdatedAt = _clock.GetUtcNow().UtcDateTime;

        await SaveAsync(row, cancellationToken).ConfigureAwait(false);
        return ToDto(row, await OwnerNamesAsync([row.OwnerUserId], cancellationToken).ConfigureAwait(false));
    }

    /// <summary>
    /// Writes <paramref name="row"/>, turning the one refusal a caller can cause by what
    /// it names — a name its owner already uses — into <see cref="SavedReportNameTakenException"/>.
    /// </summary>
    /// <remarks>
    /// <para>Checked first, as a tag's name is (<see cref="TagsRepository.PatchAsync"/>): a
    /// name in use is the caller's mistake, and a save the database refuses is logged by EF
    /// as an error, with its stack, before any catch can answer it. The check is the
    /// unique key's own condition, the same owner's report of exactly that name in the
    /// ledger, other than this one.</para>
    /// <para>The unique key stays the backstop for a save of the same name between the check
    /// and this write. Matched on the constraint, not on SQLSTATE 23505 alone, so a duplicate
    /// on any other key still surfaces as the fault it is. The row is detached so nothing
    /// later saved on this context retries it.</para>
    /// </remarks>
    private async Task SaveAsync(SavedReportRow row, CancellationToken cancellationToken)
    {
        var taken = await _db.SavedReports.AsNoTracking()
            .AnyAsync(r => r.LedgerId == row.LedgerId && r.OwnerUserId == row.OwnerUserId
                           && r.Name == row.Name && r.Id != row.Id, cancellationToken)
            .ConfigureAwait(false);
        if (taken)
        {
            _db.Entry(row).State = EntityState.Detached;
            throw new SavedReportNameTakenException(row.Name);
        }

        try
        {
            await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: OwnerNameKey,
        })
        {
            _db.Entry(row).State = EntityState.Detached;
            throw new SavedReportNameTakenException(row.Name);
        }
    }

    /// <summary>The display names of these owners, by id.</summary>
    private async Task<IReadOnlyDictionary<Guid, string>> OwnerNamesAsync(
        IEnumerable<Guid> owners, CancellationToken cancellationToken)
    {
        var ids = owners.Distinct().ToList();
        if (ids.Count == 0) return new Dictionary<Guid, string>();
        if (_users is not null)
            return await _users.DisplayNamesAsync(ids, cancellationToken).ConfigureAwait(false);
        return await _db.Users.AsNoTracking()
            .Where(u => ids.Contains(u.Id))
            .ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// The stored spec is parsed on the way out. A row whose spec the server
    /// cannot read is a 500 its owner can delete — the database CHECK only
    /// guarantees the column holds a JSON object, not that the object is a
    /// ReportSpec, and that is the deliberate cost of storing the spec whole
    /// (migration 244).
    /// </summary>
    /// <remarks>An owner whose name could not be read fails loudly: the foreign key keeps
    /// every owner's row, so a missing name means a context that cannot see it, a
    /// construction mistake that a blank name would hide.</remarks>
    private static SavedReportDto ToDto(SavedReportRow r, IReadOnlyDictionary<Guid, string> names) => new(
        r.Id, r.Name, JsonDocument.Parse(r.Spec).RootElement,
        r.Visibility, r.OwnerUserId, r.CreatedAt, r.UpdatedAt,
        r.Description,
        names.TryGetValue(r.OwnerUserId, out var ownerName)
            ? ownerName
            : throw new InvalidOperationException(
                $"The owner of saved report {r.Id} has no display name this context can read; "
                + "construct the repository with a UsersRepository to name other members."));

    public async Task<bool> DeleteAsync(
        Guid ledgerId,
        Guid reportId,
        Guid actingUserId,
        CancellationToken cancellationToken = default)
    {
        var removed = await _db.SavedReports
            .Where(r => r.LedgerId == ledgerId && r.Id == reportId && r.OwnerUserId == actingUserId)
            .ExecuteDeleteAsync(cancellationToken).ConfigureAwait(false);
        return removed > 0;
    }
}
