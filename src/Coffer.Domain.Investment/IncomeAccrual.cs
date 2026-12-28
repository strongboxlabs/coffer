namespace Coffer.Domain.Investment;

/// <summary>
/// Where income or a fee paid to a holding is counted in its time-weighted chain: spread over
/// the interval it accrued across, by the shares held and the calendar days they were held
/// (ADR-0131). Income is measured against the capital that earned it, not the capital held on
/// the day it was paid.
/// </summary>
/// <remarks>
/// <para>Pure arithmetic over a slice's share history (a security in one account): no clock, no
/// database, no rates, and no size threshold. An interval with no share-days (the slice held
/// nothing overnight in it) returns no pieces, and the caller counts the payment as ADR-0130
/// does, at the slice's last sale in full or on its pay date.</para>
/// <para>Calendar dates, in a fixed order. A date's quantity is what the slice held at the end
/// of it, after every event of the date whatever time of day each carries, and it is in force
/// from that date to the next date with an event (the days it was held overnight). A buy and a
/// sale on one date therefore leave no days. A segment's piece is counted at the first event
/// instant of the date that ends it, where the chain's base is the value held through the
/// segment; when the slice has an event on the pay date before the payment (a sale earlier the
/// same day), that event ends the last segment, so the capital that earned the payment is
/// measured before it left. Otherwise the last segment's piece is counted at the pay instant.</para>
/// <para>Whole minor units. Each piece is rounded to the report currency's places by the largest
/// remainder, so the pieces sum to the payment exactly, none is negative, and the result does not
/// depend on the order anything was read in.</para>
/// </remarks>
public static class IncomeAccrual
{
    /// <summary>
    /// Whether a security's payments are earned by the shares held on a record date, shortly
    /// before they are paid, so that the base they are measured against is the one on the pay
    /// date: equity, multi-asset, real-asset and alternative funds, and stocks. A money market
    /// fund, a bond (fund) and a CD accrue day by day, whatever else its class says. A security
    /// with no class and no vehicle accrues: spreading a payment errs by at most one period's
    /// yield, while measuring it against the wrong date's capital errs without bound.
    /// </summary>
    public static bool PaidOnRecordDate(string? assetClass, string? vehicleType)
    {
        if (vehicleType is "money_market" or "bond" or "cd") return false;
        return assetClass is "equity" or "multi_asset" or "real_assets" or "alternative" || vehicleType is "stock";
    }

    /// <summary>One slice's quantity after the events of an instant.</summary>
    public readonly record struct Change(DateTime Instant, decimal Quantity);

    /// <summary>The part of a payment counted at one instant.</summary>
    public readonly record struct Piece(DateTime Instant, decimal Amount);

    /// <summary>
    /// Splits <paramref name="amount"/>, paid at <paramref name="pay"/>, by share-days over the
    /// interval that starts on <paramref name="intervalStart"/>'s date.
    /// </summary>
    /// <param name="amount">The payment, never negative, in the report currency.</param>
    /// <param name="pay">The instant it was paid.</param>
    /// <param name="intervalStart">The instant the interval begins: the slice's previous payment
    /// of the same kind, or the window's start when there was none inside the window. Its date
    /// is the first day counted.</param>
    /// <param name="opening">What the slice held before its first change.</param>
    /// <param name="changes">The slice's quantity after each instant it changed at, in any
    /// order, every change of the slice (the ones outside the interval place the opening
    /// quantity).</param>
    /// <param name="places">The report currency's minor-unit places; the pieces are multiples of
    /// one unit in the last place.</param>
    /// <returns>The pieces in time order, summing to <paramref name="amount"/>; none when the
    /// payment is zero, falls on or before the interval's start, or no share-day weighs.</returns>
    public static IReadOnlyList<Piece> ByShareDays(
        decimal amount, DateTime pay, DateTime intervalStart, decimal opening, IReadOnlyList<Change> changes, int places)
    {
        ArgumentNullException.ThrowIfNull(changes);
        ArgumentOutOfRangeException.ThrowIfNegative(places);
        var startDate = DateOnly.FromDateTime(intervalStart);
        var payDate = DateOnly.FromDateTime(pay);
        if (amount <= 0m || payDate <= startDate) return [];

        // End-of-date quantity and the first instant of each date, in date order.
        var days = new SortedDictionary<DateOnly, (DateTime First, decimal Quantity)>();
        foreach (var change in changes.OrderBy(c => c.Instant))
        {
            var date = DateOnly.FromDateTime(change.Instant);
            days[date] = days.TryGetValue(date, out var seen)
                ? (seen.First, change.Quantity)
                : (change.Instant, change.Quantity);
        }

        decimal QuantityOnEndOf(DateOnly date)
        {
            var held = opening;
            foreach (var (d, day) in days)
            {
                if (d > date) break;
                held = day.Quantity;
            }
            return held;
        }

        // Segments run between edges: the start date, each later date the slice changed on up to
        // the pay date (a change on the pay date counts only when it is before the payment), and
        // the pay date itself.
        var edges = new List<DateOnly> { startDate };
        var landing = new Dictionary<DateOnly, DateTime>();
        foreach (var (date, day) in days)
        {
            if (date <= startDate || date > payDate) continue;
            if (date == payDate && day.First > pay) continue;
            edges.Add(date);
            landing[date] = day.First;
        }
        if (edges[^1] != payDate)
        {
            edges.Add(payDate);
            landing[payDate] = pay;
        }

        var segments = new List<(DateTime Counted, decimal Quantity, int Days)>(edges.Count - 1);
        for (var i = 0; i < edges.Count - 1; i++)
            segments.Add((landing[edges[i + 1]], QuantityOnEndOf(edges[i]), edges[i + 1].DayNumber - edges[i].DayNumber));

        // Weights are shares x days, normalised by the largest quantity first so the products
        // stay inside the decimal range at any share count the ledger allows.
        var largest = segments.Max(s => s.Quantity);
        if (largest <= 0m) return [];
        var weights = segments.Select(s => s.Quantity > 0m ? (s.Quantity / largest) * s.Days : 0m).ToList();
        var total = weights.Sum();
        if (total <= 0m) return [];

        // Whole units by the largest remainder: round every piece down to the place, then give
        // the units left over to the pieces with the biggest remainders, earlier first on a tie.
        var unit = new decimal(1, 0, 0, false, (byte)places);
        var exact = weights.Select(w => amount * w / total).ToList();
        var parts = exact.Select(x => decimal.Floor(x / unit) * unit).ToList();
        var order = Enumerable.Range(0, segments.Count)
            .Where(i => weights[i] > 0m)
            .OrderByDescending(i => exact[i] - parts[i])
            .ThenBy(i => i)
            .ToList();
        var extra = (int)Math.Round((amount - parts.Sum()) / unit, MidpointRounding.AwayFromZero);
        for (var k = 0; k < extra && k < order.Count; k++) parts[order[k]] += unit;
        parts[order.Max()] += amount - parts.Sum();

        var pieces = new List<Piece>(segments.Count);
        for (var i = 0; i < segments.Count; i++)
            if (parts[i] > 0m) pieces.Add(new Piece(segments[i].Counted, parts[i]));
        return pieces;
    }
}
