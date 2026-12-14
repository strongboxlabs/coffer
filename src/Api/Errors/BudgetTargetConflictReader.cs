using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Errors;

/// <summary>The <c>current</c> of a budget-target refusal (ADR-0126): the cell as its editor
/// loads it, null when the cell has no row.</summary>
public sealed class BudgetTargetConflictReader(BudgetTargetsRepository targets) : IEntityConflictReader
{
    public VersionedEntity Entity => VersionedEntity.BudgetTargets;

    public async Task<object?> ReadCurrentAsync(
        Guid ledgerId, Guid entityId, DateOnly? month, CancellationToken cancellationToken)
    {
        if (month is not { } cellMonth) return null;
        return await targets.ReadCellAsync(ledgerId, entityId, cellMonth, cancellationToken).ConfigureAwait(false);
    }
}
