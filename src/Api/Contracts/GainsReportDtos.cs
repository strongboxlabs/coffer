using System.Text.Json.Serialization;

namespace Coffer.Api.Contracts;

// The Capital gains report (ADR-0118): GET /reports/gains and its sales drill,
// GET /reports/gains/sales. Every money figure is in the record's CurrencyCode; a figure
// that needs a missing rate is null and RateUnavailable names each missing pair and day
// (ADR-0114 D7, D9). An enum-like field is a string holding the name, as ReportRow.Kind.

/// <summary>One set of realized-gain figures: what sales brought in, the cost of the lots
/// they consumed, the gain split by holding period, and the whole gain.</summary>
/// <param name="ShortTerm">The gain on lots held a year or less.</param>
/// <param name="LongTerm">The gain on lots held more than a year. A sale that consumed
/// lots on both sides of the line counts in both.</param>
public sealed record GainsFigures(
    decimal? Proceeds,
    decimal? Cost,
    decimal? ShortTerm,
    decimal? LongTerm,
    decimal? Gain);

/// <summary>One group's figures over the whole window.</summary>
/// <param name="GroupId">The security's id (Security grouping) or the brokerage's (Account
/// grouping); null under Tax treatment.</param>
/// <param name="GroupKey">Tax treatment grouping: <c>Taxable</c>, <c>TaxDeferred</c>,
/// <c>TaxFree</c>, <c>Other</c> or <c>NotSet</c>; null otherwise.</param>
/// <param name="GroupName">The security's or brokerage's name, or the treatment's words.</param>
/// <param name="CurrencyCode">Account grouping: the brokerage's own currency; otherwise
/// the result's.</param>
public sealed record GainsGroupTotal(
    Guid? GroupId,
    string? GroupKey,
    string GroupName,
    string? Ticker,
    GainsFigures Figures,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>One group's figures in one period of a bucketed report: one row per period
/// and group that has sales.</summary>
/// <param name="Period">The period's label, as <c>ReportRow.Period</c> (<c>2026-05</c>,
/// <c>2026-Q2</c>, <c>2026</c>).</param>
public sealed record GainsRow(
    string Period,
    Guid? GroupId,
    string? GroupKey,
    string GroupName,
    string? Ticker,
    GainsFigures Figures,
    string CurrencyCode,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>Every group's figures in one period of a bucketed report.</summary>
public sealed record GainsPeriodTotal(
    string Period,
    GainsFigures Figures,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>The Capital gains report.</summary>
/// <param name="Rows">Per period and group; empty when the report is not bucketed.</param>
/// <param name="GroupTotals">Per group over the window: Security and Account by gain,
/// largest first, then id; Tax treatment in the order Taxable, TaxDeferred, TaxFree,
/// Other, NotSet.</param>
/// <param name="PeriodTotals">Bucketed only: every period of the window.</param>
/// <param name="FromUtc">The resolved window's start.</param>
/// <param name="ToUtc">The resolved window's end, exclusive.</param>
public sealed record GainsResult(
    IReadOnlyList<GainsRow> Rows,
    IReadOnlyList<GainsGroupTotal> GroupTotals,
    IReadOnlyList<GainsPeriodTotal> PeriodTotals,
    GainsFigures Total,
    string CurrencyCode,
    DateTime? FromUtc,
    DateTime? ToUtc,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>One lot a sale consumed (<c>realized_gain_lots</c>).</summary>
/// <param name="Cost">The lot's cost, converted at its acquisition date; a sale's lots'
/// costs add to the sale's cost.</param>
/// <param name="Term"><c>Short</c> or <c>Long</c>: long when held more than a year.</param>
public sealed record GainSaleLot(
    DateOnly AcquiredOn,
    decimal Quantity,
    decimal? Cost,
    string Term);

/// <summary>One sale (a <c>realized_gains</c> row), under its brokerage's tax treatment.</summary>
/// <param name="AccountId">The brokerage, not its holdings sibling.</param>
/// <param name="TaxTreatment">The brokerage's: <c>Taxable</c>, <c>TaxDeferred</c>,
/// <c>TaxFree</c>, <c>Other</c>, or <c>NotSet</c> when it has none (never Taxable by
/// default; ADR-0066).</param>
/// <param name="Term"><c>Short</c>, <c>Long</c>, or <c>Mixed</c> for a sale whose lots
/// straddle the one-year line.</param>
/// <param name="Lots">The lots it consumed, oldest first.</param>
public sealed record GainSale(
    Guid SellLegId,
    Guid HeaderId,
    DateOnly SoldOn,
    Guid AccountId,
    string AccountName,
    Guid SecurityId,
    string? Ticker,
    string SecurityName,
    string TaxTreatment,
    decimal Quantity,
    GainsFigures Figures,
    string Term,
    string CurrencyCode,
    IReadOnlyList<GainSaleLot> Lots,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>One page of the sales behind one figure of the Capital gains report, newest
/// first, as an income figure's lines are paged.</summary>
/// <param name="Sales">This page's sales. A sale in another currency than the figure's is
/// converted and rounded on its own; the oldest sale behind the figure takes what the others
/// leave of each figure, so every sale behind it adds up to <paramref name="Total"/>
/// exactly.</param>
/// <param name="Total">Equals the clicked group's figures: every sale behind it, not this
/// page's, summed in the same read.</param>
/// <param name="Count">Every sale behind the figure.</param>
/// <param name="HasMore">Sales follow this page.</param>
public sealed record GainSalesResult(
    IReadOnlyList<GainSale> Sales,
    GainsFigures Total,
    string CurrencyCode,
    int Count,
    int Offset,
    int Limit,
    bool HasMore,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>The figure a sales drill names: a group (by id, or by tax treatment) and a
/// period; all null is every sale of the report (its Total row).</summary>
public sealed record GainsDrill(Guid? GroupId, ReportTaxTreatment? GroupKey, string? Period);
