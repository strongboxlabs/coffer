namespace Coffer.Api.Db.Entities;

/// <summary>
/// Keyless result of <c>saved_reports_hand_over(ledger, member, removed_by)</c>
/// (migration 306): what a member's removal did to their saved reports on the ledger.
/// </summary>
/// <remarks>
/// The member's shared reports passed to <see cref="HeirUserId"/>, <see cref="Renamed"/>
/// of them under a new name because the heir already used theirs; <see cref="Deleted"/>
/// private reports and <see cref="Unpinned"/> pins of theirs went.
/// </remarks>
public sealed class SavedReportsHandOverRow
{
    public Guid HeirUserId { get; init; }
    public int HandedOver { get; init; }
    public int Renamed { get; init; }
    public int Deleted { get; init; }
    public int Unpinned { get; init; }
}
