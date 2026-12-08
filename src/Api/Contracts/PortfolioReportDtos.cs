using System.Text.Json.Serialization;

namespace Coffer.Api.Contracts;

// The Portfolio report and the Asset allocation report's holdings drill (ADR-0118): what
// was held on a day, valued through the as-of feeders every holdings figure reads. Every
// total, subtotal and percent is the server's; a drill's total is computed by the code that
// computed the figure it opens, in the same read (ADR-0117 D2).

/// <summary>A portfolio row's, group's or total's figures.</summary>
/// <param name="Value">The market value (a cash row: the balance).</param>
/// <param name="CostBasis">FIFO cost basis; null on a cash row.</param>
/// <param name="UnrealizedGain">Value less cost basis; null on a cash row.</param>
/// <param name="GainPercent">Unrealized gain over cost basis, × 100, at one decimal; null
/// with no cost basis.</param>
/// <param name="PercentOfPortfolio">The figure's share of the total value, cash included,
/// read from the converted figures, × 100 at one decimal.</param>
public sealed record PortfolioFigures(
    decimal? Value,
    decimal? CostBasis,
    decimal? UnrealizedGain,
    decimal? GainPercent,
    decimal? PercentOfPortfolio);

/// <summary>One portfolio row: a security (in every chosen brokerage, or in one under the
/// Account grouping), or one brokerage's cash.</summary>
/// <param name="Kind"><c>security</c> or <c>cash</c>.</param>
/// <param name="Name">The security's name; "Cash" on a cash row.</param>
/// <param name="AccountId">The brokerage: on a cash row, and on every row of the Account
/// grouping; null on a security row of the Security grouping.</param>
/// <param name="Quantity">Split-adjusted at the instant; null on cash.</param>
/// <param name="Price">Value over quantity at 6 places; null on cash.</param>
/// <param name="PricedFrom">Where the price came from: <c>close</c> (a quote-feed close),
/// <c>trade</c> (the last trade's price) or <c>cost</c> (no price: valued at cost basis); a
/// row across accounts takes the weakest. Null on cash.</param>
/// <param name="CurrencyCode">The currency of the figures: the result's, or under the
/// Account grouping the brokerage's own.</param>
public sealed record PortfolioRow(
    string Kind,
    Guid? SecurityId,
    string? Ticker,
    string Name,
    Guid? AccountId,
    string? AccountName,
    decimal? Quantity,
    decimal? Price,
    string? PricedFrom,
    PortfolioFigures Figures,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>A group of portfolio rows: the one group of the Security grouping, or one
/// brokerage of the Account grouping.</summary>
/// <param name="GroupId">The brokerage (Account grouping); null for the Security grouping's
/// one group.</param>
/// <param name="Rows">Securities by value, largest first, then id; then the cash rows
/// (non-zero only) by brokerage name.</param>
/// <param name="Subtotal">The brokerage's figures, in its own currency (Account grouping
/// only); its percent is its share of the converted total.</param>
public sealed record PortfolioGroup(
    Guid? GroupId,
    string? GroupName,
    IReadOnlyList<PortfolioRow> Rows,
    PortfolioFigures? Subtotal,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>The Portfolio report: what the chosen brokerages held at the end of one day.</summary>
/// <param name="AsOf">The resolved day.</param>
/// <param name="AsOfUtc">The instant valued: the end of that day as the register counts it.</param>
/// <param name="Grouping"><c>Security</c> or <c>Account</c>.</param>
/// <param name="CurrencyCode">The reporting currency, or the one chosen brokerage's.</param>
/// <param name="Total">Value includes cash; cost basis, gain and gain percent are the
/// securities' only.</param>
public sealed record PortfolioResult(
    DateOnly AsOf,
    DateTime AsOfUtc,
    string Grouping,
    string CurrencyCode,
    IReadOnlyList<PortfolioGroup> Groups,
    PortfolioFigures Total,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>One open lot of a portfolio row.</summary>
/// <param name="Cost">In the result's currency: a lot of a position in another currency
/// converted at its acquisition date. A position's lots add to its cost basis exactly: each
/// lot is rounded at the currency's places and the position's last lot takes the rest.</param>
/// <param name="Value">The position's value apportioned by quantity, rounded at the
/// currency's places, the position's last lot taking the rest, so a position's lots add to
/// its value exactly.</param>
/// <param name="Term"><c>Long</c> when the report's instant is more than a year after the
/// acquisition, else <c>Short</c>.</param>
public sealed record PortfolioLot(
    Guid AccountId,
    string AccountName,
    DateOnly AcquiredOn,
    decimal Quantity,
    decimal? Cost,
    decimal? Value,
    decimal? UnrealizedGain,
    string Term);

/// <summary>A lots drill's total: EQUALS the clicked row's shares, cost basis and value.</summary>
public sealed record PortfolioLotTotal(
    decimal Quantity,
    decimal? Cost,
    decimal? Value,
    decimal? UnrealizedGain);

/// <summary>The open lots of one portfolio row on the report's day.</summary>
/// <param name="AccountId">The brokerage the row is in (Account grouping); null for every
/// chosen brokerage.</param>
/// <param name="Lots">Oldest first, then account name.</param>
public sealed record PortfolioLotsResult(
    DateOnly AsOf,
    Guid SecurityId,
    string? Ticker,
    string Name,
    Guid? AccountId,
    decimal Quantity,
    IReadOnlyList<PortfolioLot> Lots,
    PortfolioLotTotal Total,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>One holding of an allocation row.</summary>
/// <param name="AccountId">The brokerage, under the Account grouping only.</param>
/// <param name="Value">The part of the position in this row.</param>
/// <param name="Share">The fraction of the position in this row: 1, or a look-through
/// sleeve's weight.</param>
/// <param name="PercentOfBucket">The holding's share of the row, × 100 at one decimal.</param>
public sealed record AllocationHolding(
    Guid SecurityId,
    string? Ticker,
    string Name,
    Guid? AccountId,
    string? AccountName,
    decimal? Value,
    decimal? Share,
    decimal? PercentOfBucket,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>The holdings an allocation row is made of.</summary>
/// <param name="Bucket">The row's label (asset class, region, vehicle), or null when the row
/// was named by its id.</param>
/// <param name="BucketId">The row's security or brokerage, or null.</param>
/// <param name="Holdings">Value, largest first, then id.</param>
/// <param name="Total">EQUALS the row's market value: the same contributions, summed in the
/// same order, in the same read.</param>
public sealed record AllocationHoldingsResult(
    string? Bucket,
    Guid? BucketId,
    DateOnly AsOf,
    IReadOnlyList<AllocationHolding> Holdings,
    decimal? Total,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);

// A security's holdings by account (the security page's Held in panel): the portfolio
// report's read for one security, each brokerage's position in its own currency with its
// open lots, and the total in the reporting currency, which EQUALS the security detail's
// quantity, cost basis and market value (the same read).

/// <summary>One open lot of a position, in its brokerage's currency.</summary>
/// <param name="UnitCost">Cost per share at the lot's own cost, unrounded past 6 places.</param>
/// <param name="Cost">The lot's cost at the currency's places; the position's last lot takes
/// the rest, so a position's lots add to its cost basis exactly.</param>
/// <param name="Value">The position's value apportioned by quantity, the last lot taking the
/// rest; null when the position has no value.</param>
/// <param name="Term"><c>Long</c> when the instant is more than a year after the acquisition,
/// else <c>Short</c>.</param>
public sealed record SecurityHoldingLot(
    DateOnly AcquiredOn,
    decimal Quantity,
    decimal UnitCost,
    decimal Cost,
    decimal? Value,
    decimal? UnrealizedGain,
    string Term);

/// <summary>A brokerage's position in one security today, in the brokerage's own currency.</summary>
public sealed record SecurityHolding(
    Guid AccountId,
    string AccountName,
    string CurrencyCode,
    decimal Quantity,
    decimal CostBasis,
    decimal? Value,
    decimal? UnrealizedGain,
    IReadOnlyList<SecurityHoldingLot> Lots,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>Where a security is held today.</summary>
/// <param name="Accounts">The brokerages holding it, by name then id.</param>
/// <param name="TotalCostBasis">In <paramref name="CurrencyCode"/> (the reporting currency);
/// null when a rate is missing, named in <paramref name="RateUnavailable"/>.</param>
public sealed record SecurityHoldingsDto(
    IReadOnlyList<SecurityHolding> Accounts,
    decimal TotalQuantity,
    decimal? TotalCostBasis,
    decimal? TotalValue,
    decimal? TotalUnrealizedGain,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<RateUnavailable>? RateUnavailable = null);
