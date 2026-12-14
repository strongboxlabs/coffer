using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Errors;

/// <summary>The <c>current</c> of a securities refusal (ADR-0126): the security as its detail
/// view loads it, null when it is gone.</summary>
public sealed class SecurityConflictReader(SecuritiesRepository securities) : IEntityConflictReader
{
    public VersionedEntity Entity => VersionedEntity.Securities;

    public async Task<object?> ReadCurrentAsync(
        Guid ledgerId, Guid entityId, DateOnly? month, CancellationToken cancellationToken) =>
        await securities.ReadCurrentAsync(ledgerId, entityId, cancellationToken).ConfigureAwait(false);
}
