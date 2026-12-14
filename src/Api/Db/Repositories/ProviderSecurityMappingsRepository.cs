using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// Repository for <c>provider_security_mappings</c> (ADR-0031 Phase 3a/c).
/// Read path: orchestrator looks up the security_id for a classifier-
/// detected (provider_key, provider_security_id) on every brokerage row
/// during sync. Write path: the investment editor's save endpoint
/// records a new mapping the first time a user confirms a ticker (Phase 3d).
/// </summary>
public sealed class ProviderSecurityMappingsRepository
{
    private readonly AppDbContext _db;
    private readonly TimeProvider _clock;

    public ProviderSecurityMappingsRepository(AppDbContext db, TimeProvider clock)
    {
        _db = db;
        _clock = clock;
    }

    /// <summary>
    /// Resolve a provider's security identifier to a Coffer
    /// <see cref="SecurityRow"/> id within one ledger. Returns
    /// <c>null</c> when the user hasn't mapped this ticker yet.
    /// </summary>
    public async Task<Guid?> TryResolveSecurityIdAsync(
        Guid ledgerId,
        string providerKey,
        string providerSecurityId,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(providerKey)
            || string.IsNullOrWhiteSpace(providerSecurityId))
            return null;

        return await _db.ProviderSecurityMappings
            .AsNoTracking()
            .Where(m => m.LedgerId == ledgerId
                        && m.ProviderKey == providerKey
                        && m.ProviderSecurityId == providerSecurityId)
            .Select(m => (Guid?)m.SecurityId)
            .FirstOrDefaultAsync(cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// The security each of <paramref name="providerSecurityIds"/> is already mapped to
    /// in one ledger under one provider key. Ids with no mapping are absent from the
    /// result.
    /// </summary>
    public async Task<IReadOnlyDictionary<string, Guid>> ResolveManyAsync(
        Guid ledgerId,
        string providerKey,
        IReadOnlyCollection<string> providerSecurityIds,
        CancellationToken cancellationToken = default)
    {
        if (providerSecurityIds.Count == 0)
            return new Dictionary<string, Guid>(StringComparer.Ordinal);

        var rows = await _db.ProviderSecurityMappings
            .AsNoTracking()
            .Where(m => m.LedgerId == ledgerId
                        && m.ProviderKey == providerKey
                        && providerSecurityIds.Contains(m.ProviderSecurityId))
            .Select(m => new { m.ProviderSecurityId, m.SecurityId })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        return rows.ToDictionary(r => r.ProviderSecurityId, r => r.SecurityId, StringComparer.Ordinal);
    }

    /// <summary>Why a bulk upsert wrote nothing.</summary>
    public enum UpsertManyResult
    {
        Applied,
        /// <summary>A provider security id was empty or blank.</summary>
        EmptyProviderSecurityId,
        /// <summary>A security id is not a security of this ledger (unknown, or another
        /// ledger's).</summary>
        SecurityNotInLedger,
    }

    /// <summary>
    /// Upsert several (ledger, provider_key, provider_security_id) → security_id
    /// mappings as ONE unit: every entry is validated first, and only if all pass are
    /// they written, in a single save. A refused entry writes nothing, so a caller that
    /// goes on to run an import never half-applies a user's choices. Idempotent like
    /// <see cref="UpsertAsync"/>; a repeated provider security id keeps its last entry.
    /// </summary>
    public async Task<UpsertManyResult> UpsertManyAsync(
        Guid ledgerId,
        string providerKey,
        IReadOnlyList<(string ProviderSecurityId, Guid SecurityId)> mappings,
        Guid? createdByUserId,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(providerKey);
        ArgumentNullException.ThrowIfNull(mappings);
        if (mappings.Count == 0) return UpsertManyResult.Applied;

        if (mappings.Any(m => string.IsNullOrWhiteSpace(m.ProviderSecurityId)))
            return UpsertManyResult.EmptyProviderSecurityId;

        var wanted = new Dictionary<string, Guid>(StringComparer.Ordinal);
        foreach (var (providerSecurityId, securityId) in mappings)
            wanted[providerSecurityId] = securityId;

        var securityIds = wanted.Values.Distinct().ToList();
        var inLedger = await _db.Securities
            .AsNoTracking()
            .Where(s => s.LedgerId == ledgerId && securityIds.Contains(s.Id))
            .Select(s => s.Id)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        if (inLedger.Count != securityIds.Count)
            return UpsertManyResult.SecurityNotInLedger;

        var ids = wanted.Keys.ToList();
        var existing = await _db.ProviderSecurityMappings
            .Where(m => m.LedgerId == ledgerId
                        && m.ProviderKey == providerKey
                        && ids.Contains(m.ProviderSecurityId))
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        var existingById = existing.ToDictionary(m => m.ProviderSecurityId, StringComparer.Ordinal);

        var now = _clock.GetUtcNow().UtcDateTime;
        foreach (var (providerSecurityId, securityId) in wanted)
        {
            if (existingById.TryGetValue(providerSecurityId, out var row))
            {
                if (row.SecurityId != securityId) row.SecurityId = securityId;
                continue;
            }
            _db.ProviderSecurityMappings.Add(new ProviderSecurityMappingRow
            {
                Id = Guid.NewGuid(),
                LedgerId = ledgerId,
                ProviderKey = providerKey,
                ProviderSecurityId = providerSecurityId,
                SecurityId = securityId,
                CreatedAt = now,
                CreatedByUserId = createdByUserId,
            });
        }
        await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return UpsertManyResult.Applied;
    }

    /// <summary>
    /// Upsert a (ledger, provider_key, provider_security_id) →
    /// security_id mapping. Idempotent — re-linking the same ticker
    /// to a different security overwrites; same security is a no-op.
    /// Used by the investment editor's save endpoint when the user
    /// resolves a classifier-detected ticker for the first time
    /// (Phase 3d).
    /// </summary>
    /// <remarks>
    /// Per ADR-0038 every header in the ledger that carries this
    /// ticker as its <c>ingest_security_ticker_hint</c> resolves to
    /// the new <paramref name="securityId"/> on its next read —
    /// <c>resolved_transactions</c> performs the join. No backfill
    /// is performed here.
    /// </remarks>
    public async Task UpsertAsync(
        Guid ledgerId,
        string providerKey,
        string providerSecurityId,
        Guid securityId,
        Guid? createdByUserId,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(providerKey);
        ArgumentException.ThrowIfNullOrWhiteSpace(providerSecurityId);

        var existing = await _db.ProviderSecurityMappings
            .Where(m => m.LedgerId == ledgerId
                        && m.ProviderKey == providerKey
                        && m.ProviderSecurityId == providerSecurityId)
            .FirstOrDefaultAsync(cancellationToken)
            .ConfigureAwait(false);

        if (existing is not null)
        {
            // No-op when mapping already matches; otherwise rewrite
            // the security_id (user re-linked the ticker).
            if (existing.SecurityId != securityId)
            {
                existing.SecurityId = securityId;
                await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            }
            return;
        }

        _db.ProviderSecurityMappings.Add(new ProviderSecurityMappingRow
        {
            Id = Guid.NewGuid(),
            LedgerId = ledgerId,
            ProviderKey = providerKey,
            ProviderSecurityId = providerSecurityId,
            SecurityId = securityId,
            CreatedAt = _clock.GetUtcNow().UtcDateTime,
            CreatedByUserId = createdByUserId,
        });
        await _db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }
}
