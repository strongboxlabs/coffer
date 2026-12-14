using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Errors;

/// <summary>The account as the account editor loads it, for an accounts version refusal (ADR-0126).</summary>
public sealed class AccountConflictReader(AccountsRepository accounts) : IEntityConflictReader
{
    public VersionedEntity Entity => VersionedEntity.Accounts;

    public async Task<object?> ReadCurrentAsync(
        Guid ledgerId, Guid entityId, DateOnly? month, CancellationToken cancellationToken) =>
        await accounts.GetDetailAsync(ledgerId, entityId, cancellationToken).ConfigureAwait(false);
}

/// <summary>The category as the category tree loads it, for a categories version refusal (ADR-0126).</summary>
public sealed class CategoryConflictReader(AccountsRepository accounts) : IEntityConflictReader
{
    public VersionedEntity Entity => VersionedEntity.Categories;

    public async Task<object?> ReadCurrentAsync(
        Guid ledgerId, Guid entityId, DateOnly? month, CancellationToken cancellationToken)
    {
        var all = await accounts.ListCategoriesWithUsageAsync(ledgerId, includeInactive: true, cancellationToken)
            .ConfigureAwait(false);
        return all.FirstOrDefault(c => c.Id == entityId);
    }
}

/// <summary>The tag as the tag list loads it, for a tags version refusal (ADR-0126).</summary>
public sealed class TagConflictReader(TagsRepository tags) : IEntityConflictReader
{
    public VersionedEntity Entity => VersionedEntity.Tags;

    public async Task<object?> ReadCurrentAsync(
        Guid ledgerId, Guid entityId, DateOnly? month, CancellationToken cancellationToken)
    {
        var all = await tags.ListWithUsageAsync(ledgerId, cancellationToken).ConfigureAwait(false);
        return all.FirstOrDefault(t => t.Id == entityId);
    }
}
