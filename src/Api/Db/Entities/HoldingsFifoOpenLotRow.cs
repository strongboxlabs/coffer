namespace Coffer.Api.Db.Entities;

/// <summary>
/// One open lot as the pure FIFO walk derives it AS OF an instant, optionally
/// without one transaction, or where a transfer of shares or a sale stands
/// (<c>holdings_fifo_open_lots</c>, migrations 256, 309, 312 and 313).
/// </summary>
/// <remarks>
/// Not the <c>lots</c> table, which FIFO drains IN PLACE — that only ever knows
/// today, so a lot preview read from it shows "no open lots" for a years-old sale on
/// a since-closed account. This is the position the sale actually met. Keyed by the acquiring leg: a derived lot has no row id.
/// </remarks>
internal sealed class HoldingsFifoOpenLotRow
{
    /// <summary>The lot's place in the order a disposal consumes lots (migration 309):
    /// purchase instant, then arrival. The planner and the preview take lots in this
    /// order.</summary>
    public long Ord { get; init; }
    public Guid LegId { get; init; }
    public DateTime AcquiredAt { get; init; }
    public decimal Quantity { get; init; }

    /// <summary>The walk's own cost per share (migration 313), unrounded unless it carries
    /// more than 28 significant digits, the most a <see cref="decimal"/> holds: the cost a
    /// sale's preview prices the lot at.</summary>
    public decimal UnitCost { get; init; }

    /// <summary>That cost at the 12 places a moved lot's is stored at
    /// (<c>carried_unit_cost</c>, NUMERIC(25,12)): the cost a planner of a transfer of
    /// shares moves the lot at, so the basis it carries is that cost times the shares.</summary>
    public decimal LotUnitCost { get; init; }
}
