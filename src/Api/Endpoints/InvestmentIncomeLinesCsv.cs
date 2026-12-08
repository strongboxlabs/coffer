using System.Globalization;
using System.Text;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Domain.Money;

namespace Coffer.Api.Endpoints;

/// <summary>
/// The payments behind an Investment income figure as a CSV file
/// (<c>GET /reports/investment-income/lines.csv</c>): one row per payment, newest first.
/// </summary>
/// <remarks>
/// <para>Written as <see cref="ReportLinesCsv"/> writes a report's lines (ADR-0117 D7):
/// RFC 4180, CRLF, UTF-8 with a byte-order mark, a text cell a spreadsheet would read as a
/// formula written with a leading <c>'</c>, invariant numbers, <c>yyyy-MM-dd</c> dates, held
/// whole in memory up to a cap and never on disk.</para>
/// <para>Columns: Date, Account, Security, Ticker, Kind, Category, Amount, Currency, and the
/// amount in the figure's currency. Kind is the panel's word for the action (a reinvested
/// dividend is "Reinvested dividend"); the category is its path, names joined by "/" as the
/// report lines' file joins one.</para>
/// </remarks>
internal static class InvestmentIncomeLinesCsv
{
    private const string PathSeparator = "/";

    private static readonly byte[] Utf8Bom = [0xEF, 0xBB, 0xBF];

    /// <summary>The income actions the report's panel names in its own words; any other
    /// action is named as the register names it (<see cref="InvestmentActionWords"/>).</summary>
    private static readonly IReadOnlyDictionary<string, string> IncomeWords = new Dictionary<string, string>
    {
        ["dividend_cash"] = "Dividend",
        ["dividend_reinvest"] = "Reinvested dividend",
        ["divx"] = "Dividend, transferred out",
        ["misc"] = "Miscellaneous income",
    };

    /// <summary>The header row; the last column names the figure's currency.</summary>
    internal static IReadOnlyList<string> Header(string figureCurrency) =>
    [
        "Date", "Account", "Security", "Ticker", "Kind", "Category", "Amount", "Currency",
        $"Amount ({figureCurrency})",
    ];

    /// <summary>One payment's cells, in the header's order.</summary>
    internal static IReadOnlyList<string> Cells(InvestmentIncomeLine line, string figureCurrency)
    {
        ArgumentNullException.ThrowIfNull(line);
        return
        [
            line.PostedOn.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            ReportLinesCsv.Text(line.AccountName),
            ReportLinesCsv.Text(line.SecurityName),
            ReportLinesCsv.Text(line.Ticker),
            ReportLinesCsv.Text(KindOf(line.Action)),
            ReportLinesCsv.Text(string.Join(PathSeparator, line.CategoryPath)),
            Amount(line.Amount, line.CurrencyCode),
            ReportLinesCsv.Text(line.CurrencyCode),
            line.ConvertedAmount is { } converted ? Amount(converted, figureCurrency) : string.Empty,
        ];
    }

    /// <summary>An action's word in the file: the panel's for an income action, the
    /// register's otherwise, the stored value when neither names it.</summary>
    internal static string? KindOf(string? action) =>
        action is null ? null
        : IncomeWords.TryGetValue(action, out var word) ? word
        : InvestmentActionWords.Words.TryGetValue(action, out var registerWord) ? registerWord
        : action;

    /// <summary>
    /// The whole file, held in memory; or null when it would be larger than
    /// <paramref name="cap"/> bytes. A row that would cross the cap is refused before any of
    /// it is kept.
    /// </summary>
    internal static async Task<MemoryStream?> BufferAsync(
        InvestmentIncomeLinesExport export, long cap, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(export);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(cap);
        var encoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
        var buffer = new MemoryStream(ReportLinesCsv.BufferFirstBytes);

        async Task<bool> WriteAsync(byte[] bytes)
        {
            if (buffer.Position + bytes.Length > cap) return false;
            await buffer.WriteAsync(bytes, cancellationToken).ConfigureAwait(false);
            return true;
        }

        if (!await WriteAsync(Utf8Bom).ConfigureAwait(false)
            || !await WriteAsync(encoding.GetBytes(ReportLinesCsv.Row(Header(export.CurrencyCode)))).ConfigureAwait(false))
        {
            await buffer.DisposeAsync().ConfigureAwait(false);
            return null;
        }
        foreach (var line in export.Lines)
        {
            if (await WriteAsync(encoding.GetBytes(ReportLinesCsv.Row(Cells(line, export.CurrencyCode)))).ConfigureAwait(false))
                continue;
            await buffer.DisposeAsync().ConfigureAwait(false);
            return null;
        }
        return buffer;
    }

    /// <summary>An amount at least at <paramref name="currency"/>'s places and at most at a
    /// converted figure's four, no thousands separators.</summary>
    private static string Amount(decimal value, string currency)
    {
        var places = CurrencyMinorUnits.PlacesOf(currency);
        var optional = Math.Max(0, ConvertedTotal.DestinationScale - places);
        var format = places + optional == 0 ? "0" : "0." + new string('0', places) + new string('#', optional);
        return value.ToString(format, CultureInfo.InvariantCulture);
    }
}
