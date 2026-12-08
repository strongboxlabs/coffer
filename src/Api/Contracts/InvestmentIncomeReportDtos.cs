using System.Text.Json.Serialization;

namespace Coffer.Api.Contracts;

// The Investment income report's lines (ADR-0118): GET /reports/investment-income/lines
// and its file, GET /reports/investment-income/lines.csv. The report itself answers in the
// summary's own shape (ReportSummaryDto), so the app draws it with the aggregation's table
// and chart.

/// <summary>One income payment behind a figure of the Investment income report: the
/// category-side leg of a posting booked to an income category, facing a brokerage.</summary>
/// <param name="PostedOn">The payment's date, <c>yyyy-MM-dd</c>.</param>
/// <param name="AccountId">The brokerage the payment faced (the leg's counterparty); null
/// when it faced none.</param>
/// <param name="CategoryId">The income category the payment was booked to.</param>
/// <param name="CategoryPath">The category's names from its top-level category down.</param>
/// <param name="SecurityId">The security that paid it; null for a payment with none.</param>
/// <param name="Action">The investment action, as stored (<c>dividend_cash</c>,
/// <c>dividend_reinvest</c>, <c>divx</c>, <c>misc</c>, …); null when it has none.</param>
/// <param name="Amount">A positive magnitude, in <paramref name="CurrencyCode"/>: the
/// payment's own currency.</param>
/// <param name="ConvertedAmount">The amount in the figure's currency, at the payment's
/// date's rate, rounded at four places; null when that rate is missing.</param>
public sealed record InvestmentIncomeLine(
    Guid HeaderId,
    Guid LegId,
    DateOnly PostedOn,
    Guid? AccountId,
    string? AccountName,
    Guid CategoryId,
    IReadOnlyList<string> CategoryPath,
    Guid? SecurityId,
    string? Ticker,
    string? SecurityName,
    string? Action,
    decimal Amount,
    string CurrencyCode,
    decimal? ConvertedAmount);

/// <summary>One page of the payments behind one figure of the Investment income report,
/// newest first.</summary>
/// <param name="Total">EQUALS the clicked figure: taken from the report computed in the same
/// read, never summed again from the lines.</param>
/// <param name="CurrencyCode">The figure's currency: a brokerage's own on a row of the
/// Account grouping, else the report's.</param>
/// <param name="FromUtc">The report's resolved window's start.</param>
/// <param name="ToUtc">Its exclusive end: never after the register's Scheduled boundary.</param>
public sealed record InvestmentIncomeLinesResult(
    IReadOnlyList<InvestmentIncomeLine> Lines,
    int Count,
    decimal? Total,
    string CurrencyCode,
    DateTime? FromUtc,
    DateTime? ToUtc,
    int Offset,
    int Limit,
    bool HasMore,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<RateUnavailable>? RateUnavailable = null);

/// <summary>The figure an income lines drill names: a group by id, the group of payments
/// with no security (or no brokerage), or neither for the Total row; and a period, or none
/// for the whole range.</summary>
public sealed record IncomeDrill(Guid? GroupId, bool NoGroup, string? Period);

/// <summary>Every payment behind a figure, for its file: the figure's currency, which the
/// file's last column converts into, and the lines, newest first.</summary>
public sealed record InvestmentIncomeLinesExport(
    string CurrencyCode,
    IReadOnlyList<InvestmentIncomeLine> Lines);
