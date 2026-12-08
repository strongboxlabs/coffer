namespace Coffer.Api.Db.Entities;

/// <summary>
/// Keyless result of the privileged rewrites of an id inside <c>saved_reports.spec</c>
/// that a merge runs: <c>saved_reports_repoint_tag(ledger, from, to)</c> (migration 263,
/// on <c>tagIds</c> since 306) and <c>saved_reports_repoint_category(ledger, from, to)</c>
/// (migration 306, on <c>categoryIds</c>). Both return this shape.
/// </summary>
/// <remarks>
/// <see cref="Repointed"/> counts every report changed, other members' private ones
/// included; <see cref="RepointedVisible"/> only those the caller can see. Only the
/// second may reach a response: the first would reveal that another member keeps
/// private reports on the tag or category.
/// </remarks>
public sealed class SavedReportsRepointTagRow
{
    public int Repointed { get; init; }
    public int RepointedVisible { get; init; }
}
