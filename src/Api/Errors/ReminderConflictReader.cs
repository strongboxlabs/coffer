using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Errors;

/// <summary>The <c>current</c> of a reminders refusal (ADR-0126): the series as its detail view
/// loads it, null when it is gone.</summary>
public sealed class ReminderConflictReader(RemindersRepository reminders) : IEntityConflictReader
{
    public VersionedEntity Entity => VersionedEntity.Reminders;

    public async Task<object?> ReadCurrentAsync(
        Guid ledgerId, Guid entityId, DateOnly? month, CancellationToken cancellationToken) =>
        await reminders.GetDetailAsync(ledgerId, entityId, occurrenceDate: null, cancellationToken)
            .ConfigureAwait(false);
}
