using System.Globalization;
using System.Text;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Domain.Money;

namespace Coffer.Api.Endpoints;

/// <summary>
/// A report's lines as a CSV file (<c>GET /reports/lines.csv</c>): one row per line, the
/// columns below, written as the lines are read.
/// </summary>
/// <remarks>
/// <para>RFC 4180: comma-separated, CRLF line ends, a cell quoted when it holds a comma, a
/// quote or a line break, its quotes doubled. UTF-8 with a byte-order mark, which is what
/// makes a spreadsheet read the file as UTF-8 rather than the machine's code page.</para>
/// <para>A text cell that a spreadsheet would read as a formula (one starting with
/// <c>=</c>, <c>+</c>, <c>-</c>, <c>@</c>, a tab or a carriage return) is written with a
/// leading <c>'</c>, so opening the file never runs what someone typed as a payee or a memo.
/// Amounts are numbers this writes itself, in the invariant culture, so a negative amount
/// stays a number.</para>
/// <para>Dates are <c>yyyy-MM-dd</c>. An amount is written at its currency's places, and a
/// converted one as the line carries it: up to the four places each line's conversion is
/// rounded to on its own, so where a rate has more places the column can differ from the
/// figure in the fourth place (<see cref="ReportLine.ConvertedAmount"/>).</para>
/// <para>The lines of a Tag report's Total or Other list a posting once for each tag the
/// figure counts it under, so their file has a column naming that tag after the tags'.</para>
/// </remarks>
internal static class ReportLinesCsv
{
    internal const string ContentType = "text/csv; charset=utf-8";

    /// <summary>The name a file gets when the caller names none it can use.</summary>
    internal const string DefaultFileName = "transactions.csv";

    /// <summary>The longest name kept, before its <c>.csv</c>.</summary>
    internal const int MaxFileNameLength = 120;

    /// <summary>
    /// The largest file an export holds: 64 MiB (ADR-0117 D7). A constant of the code, not a
    /// setting, derived from the API container's default memory limit (<c>mem_limit</c> in
    /// docker-compose, 1 GiB), within which the GC keeps the managed heap to three quarters,
    /// 768 MiB. An export at the cap holds its 64 MiB buffer until its download ends, and
    /// <see cref="PeakExportBytes"/> while the buffer grows the last time. The file is sent
    /// from the buffer 64 KiB at a time, so the server holds no second copy of it, only the
    /// chunk in flight. <see cref="ReportExportMemoryGate"/> holds as many such exports at
    /// once as half the heap takes at that peak: four under the default limit. The cap does
    /// not follow <c>COFFER_API_MEM_LIMIT</c>; how many are held at once does.
    /// </summary>
    /// <remarks>It must stay <see cref="BufferFirstBytes"/> doubled a whole number of times,
    /// or the buffer's array outgrows it.</remarks>
    internal const long MaxExportBytes = 64L * 1024 * 1024;

    /// <summary>
    /// What an export at the cap holds at its peak: 96 MiB, one and a half times the cap. The
    /// buffer starts at <see cref="BufferFirstBytes"/> and doubles each time it grows, so it
    /// grows the last time from 32 MiB to exactly the cap, and holds the old array and the
    /// new one together while it copies.
    /// </summary>
    internal const long PeakExportBytes = MaxExportBytes / 2 * 3;

    /// <summary>
    /// The buffer's first array: 64 KiB, larger than any one write to it
    /// (<see cref="WriterBufferChars"/>), so each time it grows it doubles, never jumping to
    /// the size one write asks for. <see cref="MaxExportBytes"/> is this doubled ten times,
    /// so the buffer's last growth lands on the cap. A first array smaller than a write, as
    /// a stream's default is, makes the doubling start from whatever the first writes come
    /// to, and lets the array grow to nearly twice the cap.
    /// </summary>
    internal const int BufferFirstBytes = 64 * 1024;

    /// <summary>The characters the writer holds before it writes them to the buffer: at most
    /// three bytes each in UTF-8, so no write is larger than about 3 KiB.</summary>
    internal const int WriterBufferChars = 1024;

    /// <summary>The refusal of a file larger than <see cref="MaxExportBytes"/>.</summary>
    internal const string TooLargeDetail =
        "This export is larger than 64 MB. Narrow the range or the filters and export again.";

    private static readonly byte[] Utf8Bom = [0xEF, 0xBB, 0xBF];

    /// <summary>What a spreadsheet reads as the start of a formula.</summary>
    private static readonly char[] FormulaStarts = ['=', '+', '-', '@', '\t', '\r'];

    /// <summary>What a file name cannot hold on the systems a download lands on.</summary>
    private static readonly char[] NotInFileNames = ['/', '\\', ':', '*', '?', '"', '<', '>', '|'];

    /// <summary>The header of the column naming the tag a line is counted under.</summary>
    internal const string CountedTagHeader = "Counted under tag";

    /// <summary>The header row; the last column names the reporting currency.</summary>
    /// <param name="byCountedTag">The lines of a Tag report's Total or Other
    /// (<see cref="ReportLinesExport.ByCountedTag"/>), which name the tag each is counted
    /// under after the tags.</param>
    internal static IReadOnlyList<string> Header(string reportingCurrency, bool byCountedTag = false) =>
    [
        "Posted date", "Tax date (entered)", "Tax date (used)", "Account", "Payee", "Category", "Memo", "Tags",
        .. byCountedTag ? (string[])[CountedTagHeader] : [],
        "Status", "Amount", "Currency", $"Amount ({reportingCurrency})",
    ];

    /// <summary>One line's cells, in the header's order.</summary>
    internal static IReadOnlyList<string> Cells(ReportLine line, string reportingCurrency, bool byCountedTag = false)
    {
        ArgumentNullException.ThrowIfNull(line);
        return
        [
            Day(HeaderDates.UtcDay(line.PostedAt)),
            line.TransactedAt is { } entered ? Day(entered) : string.Empty,
            Day(line.TaxDate),
            Text(line.AccountName),
            Text(line.Payee),
            Text(line.CounterpartyAccountName),
            Text(line.Memo),
            Text(string.Join("; ", line.Tags)),
            // The untagged group's lines are counted under no tag.
            .. byCountedTag ? (string[])[Text(line.CountedTag?.Name)] : [],
            Text(StatusOf(line)),
            Amount(line.Amount, line.CurrencyCode),
            Text(line.CurrencyCode),
            line.ConvertedAmount is { } converted ? Amount(converted, reportingCurrency) : string.Empty,
        ];
    }

    /// <summary>One row: the cells, each quoted where it must be, and a CRLF.</summary>
    internal static string Row(IEnumerable<string> cells) => string.Join(',', cells.Select(Quoted)) + "\r\n";

    /// <summary>
    /// Writes <paramref name="export"/>'s lines to <paramref name="body"/>: the byte-order
    /// mark, the header and a row per line, each written as it is read.
    /// </summary>
    internal static async Task WriteAsync(Stream body, ReportLinesExport export, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(body);
        ArgumentNullException.ThrowIfNull(export);
        await body.WriteAsync(Utf8Bom, cancellationToken).ConfigureAwait(false);
        var writer = new StreamWriter(
            body, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false), WriterBufferChars, leaveOpen: true);
        await using (writer.ConfigureAwait(false))
        {
            await writer.WriteAsync(Row(Header(export.CurrencyCode, export.ByCountedTag))).ConfigureAwait(false);
            await foreach (var line in export.Lines.WithCancellation(cancellationToken).ConfigureAwait(false))
                await writer.WriteAsync(Row(Cells(line, export.CurrencyCode, export.ByCountedTag))).ConfigureAwait(false);
            await writer.FlushAsync(cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>
    /// The whole file of <paramref name="export"/> (<see cref="WriteAsync"/>), held in memory
    /// and never on disk; or null when it would be larger than <paramref name="cap"/> bytes.
    /// </summary>
    /// <remarks>Nothing past the cap is held: the write that would cross it is refused before
    /// any of it is kept, and no line past it is asked for or built. Leaving the read early
    /// does not end the query early: the driver still reads and discards the query's
    /// remaining rows before the snapshot and its connection are released, at the database's
    /// pace, never the client's.</remarks>
    internal static async Task<MemoryStream?> BufferAsync(
        ReportLinesExport export, long cap, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(export);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(cap);
        var buffer = new CappedBuffer(cap);
        try
        {
            await WriteAsync(buffer, export, cancellationToken).ConfigureAwait(false);
            return buffer;
        }
        catch (CappedBuffer.FullException)
        {
            return null;
        }
    }

    /// <summary>
    /// A stream in memory that refuses a write that would take it past its cap, before
    /// keeping any of that write. Its array starts at <see cref="BufferFirstBytes"/>, so a cap
    /// that is that doubled a whole number of times is where its last growth lands.
    /// </summary>
    private sealed class CappedBuffer(long cap) : MemoryStream(BufferFirstBytes)
    {
        public override void Write(byte[] buffer, int offset, int count)
        {
            Admit(count);
            base.Write(buffer, offset, count);
        }

        public override void Write(ReadOnlySpan<byte> buffer)
        {
            Admit(buffer.Length);
            base.Write(buffer);
        }

        public override void WriteByte(byte value)
        {
            Admit(1);
            base.WriteByte(value);
        }

        // MemoryStream's asynchronous writes run through Write, so they are capped too.

        private void Admit(int count)
        {
            if (Position + count > cap) throw new FullException();
        }

        /// <summary>A write would have taken the buffer past its cap.</summary>
        internal sealed class FullException() : IOException("The file is larger than its cap.");
    }

    /// <summary>
    /// The file's name from what the caller asked for: characters a file name cannot hold
    /// and control characters become spaces, runs of space one, leading and trailing
    /// spaces and dots go, the length is capped, and it ends in <c>.csv</c>. Nothing usable
    /// left is <see cref="DefaultFileName"/>.
    /// </summary>
    internal static string FileName(string? requested)
    {
        if (string.IsNullOrWhiteSpace(requested)) return DefaultFileName;

        var cleaned = new StringBuilder(requested.Length);
        foreach (var c in requested.Normalize(NormalizationForm.FormC))
        {
            var blank = char.IsControl(c) || char.IsWhiteSpace(c) || Array.IndexOf(NotInFileNames, c) >= 0;
            if (!blank) cleaned.Append(c);
            else if (cleaned.Length > 0 && cleaned[^1] != ' ') cleaned.Append(' ');
        }

        var name = cleaned.ToString().Trim();
        if (name.EndsWith(".csv", StringComparison.OrdinalIgnoreCase)) name = name[..^4];
        name = name.Trim().Trim('.').Trim();
        if (name.Length > MaxFileNameLength)
        {
            // Never cut a character in two.
            var cut = char.IsLowSurrogate(name[MaxFileNameLength]) ? MaxFileNameLength - 1 : MaxFileNameLength;
            name = name[..cut].TrimEnd().TrimEnd('.').TrimEnd();
        }
        return name.Length == 0 ? DefaultFileName : name + ".csv";
    }

    /// <summary>A text cell, with a formula's start defused.</summary>
    internal static string Text(string? value) =>
        string.IsNullOrEmpty(value) ? string.Empty
        : Array.IndexOf(FormulaStarts, value[0]) >= 0 ? "'" + value
        : value;

    /// <summary>A cell as it is written: quoted when it holds a comma, a quote or a line break.</summary>
    private static string Quoted(string cell) =>
        cell.AsSpan().IndexOfAny(",\"\r\n") >= 0 ? "\"" + cell.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"" : cell;

    private static string Day(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>An amount at least at <paramref name="currency"/>'s places and at most at a
    /// converted figure's four, no thousands separators.</summary>
    private static string Amount(decimal value, string currency)
    {
        var places = CurrencyMinorUnits.PlacesOf(currency);
        var optional = Math.Max(0, ConvertedTotal.DestinationScale - places);
        var format = places + optional == 0 ? "0" : "0." + new string('0', places) + new string('#', optional);
        return value.ToString(format, CultureInfo.InvariantCulture);
    }

    /// <summary>The status as the register's words: pending first, as the register marks a
    /// pending row whatever its status; none for a posting between two categories.</summary>
    private static string StatusOf(ReportLine line) =>
        line.IsPending ? "Pending"
        : line.Status switch
        {
            "cleared" => "Cleared",
            "reconciling" => "Reconciling",
            "uncleared" => "Uncleared",
            _ => string.Empty,
        };
}
