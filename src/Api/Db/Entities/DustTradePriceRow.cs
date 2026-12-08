namespace Coffer.Api.Db.Entities;

/// <summary>
/// Keyless result of <c>fn_dust_trade_price_days(ledger)</c> (migration 314): a
/// trade-source price stored on a day whose executions exist and are ALL too small to
/// price it (ADR-0084 D7).
/// </summary>
/// <remarks>
/// <c>fn_trade_price_check</c> cannot return these (it reads the days the rule prices, and
/// none is priced here), and the unbacked-price advisory does not list them (a trade stands
/// behind the day), so the consistency check reads them from here and its repair removes
/// them. Only <c>trade</c>-source rows: a manual, fetch, import or simplefin price is never
/// returned.
/// </remarks>
internal sealed class DustTradePriceRow
{
    public Guid SecurityId { get; init; }
    public DateOnly PriceDate { get; init; }

    /// <summary>The stored price, at the column's 4dp.</summary>
    public decimal StoredPrice { get; init; }

    /// <summary>The account of the day's last execution, to name in the finding. Not a
    /// link: the finding points at the security.</summary>
    public Guid? AccountId { get; init; }
}
