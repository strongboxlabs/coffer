using System.Numerics;
using System.Runtime.CompilerServices;
using System.Text;

using Microsoft.AspNetCore.Http;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Endpoints;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// The CSV a report's lines are exported as (<see cref="ReportLinesCsv"/>), and the lines
/// request's own keys (<see cref="ReportLinesEndpoints.ReadQuery"/>): what a spreadsheet
/// reads, what it must never run, and the name the file is saved under.
/// </summary>
public sealed class ReportLinesCsvTests
{
    private static ReportLine Line(
        string? payee = "Payee A", string? memo = null, IReadOnlyList<string>? tags = null, string? status = "cleared",
        bool isPending = false, decimal amount = -12.50m, string currency = "USD", decimal? converted = -12.50m,
        string? category = "Category A") => new(
        Guid.NewGuid(), Guid.NewGuid(), new DateTime(2026, 3, 9, 23, 30, 0, DateTimeKind.Utc), null,
        new DateOnly(2026, 3, 9), Guid.NewGuid(), "Account A", Guid.NewGuid(), category, payee, memo, null,
        tags ?? [], status, isPending, false, "Expense", amount, currency, converted);

    [Theory]
    [InlineData("=SUM(A1)", "'=SUM(A1)")]
    [InlineData("+1 555", "'+1 555")]
    [InlineData("-cmd", "'-cmd")]
    [InlineData("@user", "'@user")]
    [InlineData("\tlead", "'\tlead")]
    [InlineData("Corner Market", "Corner Market")]
    [InlineData("a=b", "a=b")]
    public void A_text_cell_a_spreadsheet_would_run_is_defused(string text, string cell) =>
        Assert.Equal(cell, ReportLinesCsv.Text(text));

    [Fact]
    public void A_cell_with_a_comma_a_quote_or_a_line_break_is_quoted_and_its_quotes_doubled()
    {
        var row = ReportLinesCsv.Row(["plain", "a,b", "say \"hi\"", "two\nlines", ""]);

        Assert.Equal("plain,\"a,b\",\"say \"\"hi\"\"\",\"two\nlines\",\r\n", row);
    }

    [Fact]
    public void A_negative_amount_stays_a_number_and_text_beside_it_is_defused()
    {
        var cells = ReportLinesCsv.Cells(Line(payee: "-refund", memo: "=1+1", tags: ["Tag B", "=bad"]), "USD");

        Assert.Equal(
            ["2026-03-09", "", "2026-03-09", "Account A", "'-refund", "Category A", "'=1+1", "Tag B; =bad", "Cleared",
                "-12.50", "USD", "-12.50"],
            cells);
    }

    [Fact]
    public void An_amount_keeps_its_currencys_places_and_a_converted_one_up_to_four()
    {
        Assert.Equal("1200", ReportLinesCsv.Cells(Line(amount: 1200m, currency: "JPY", converted: 8.0004m), "USD")[9]);
        Assert.Equal("8.0004", ReportLinesCsv.Cells(Line(amount: 1200m, currency: "JPY", converted: 8.0004m), "USD")[11]);
        Assert.Equal("1.250", ReportLinesCsv.Cells(Line(amount: 1.25m, currency: "BHD"), "USD")[9]);
        Assert.Equal("1234567.80", ReportLinesCsv.Cells(Line(amount: 1_234_567.8m), "USD")[9]);
        // A missing rate leaves the converted cell empty, never a zero.
        Assert.Equal("", ReportLinesCsv.Cells(Line(converted: null), "USD")[11]);
    }

    [Fact]
    public void Status_reads_as_the_register_words_pending_first_and_none_between_two_categories()
    {
        Assert.Equal("Pending", ReportLinesCsv.Cells(Line(status: "cleared", isPending: true), "USD")[8]);
        Assert.Equal("Reconciling", ReportLinesCsv.Cells(Line(status: "reconciling"), "USD")[8]);
        Assert.Equal("Uncleared", ReportLinesCsv.Cells(Line(status: "uncleared"), "USD")[8]);
        Assert.Equal("", ReportLinesCsv.Cells(Line(status: null), "USD")[8]);
    }

    [Fact]
    public void The_posted_date_is_the_utc_day()
    {
        // 23:30 UTC on 9 March is 9 March, whatever the server's own zone.
        Assert.Equal("2026-03-09", ReportLinesCsv.Cells(Line(), "USD")[0]);
    }

    [Theory]
    [InlineData("Monthly spending 2026-Q1", "Monthly spending 2026-Q1.csv")]
    [InlineData("Monthly spending 2026-Q1.csv", "Monthly spending 2026-Q1.csv")]
    [InlineData("Monthly spending 2026-Q1.CSV", "Monthly spending 2026-Q1.csv")]
    [InlineData("a/b\\c:d*e?f\"g<h>i|j", "a b c d e f g h i j.csv")]
    [InlineData("  ..hidden..  ", "hidden.csv")]
    [InlineData("line\r\nbreak\ttab", "line break tab.csv")]
    [InlineData("Café report", "Café report.csv")]
    [InlineData("", "transactions.csv")]
    [InlineData(null, "transactions.csv")]
    [InlineData(" /:* ", "transactions.csv")]
    [InlineData(".csv", "transactions.csv")]
    public void A_file_name_keeps_what_a_file_can_hold_and_ends_in_csv(string? requested, string expected) =>
        Assert.Equal(expected, ReportLinesCsv.FileName(requested));

    [Fact]
    public void A_long_file_name_is_cut_without_splitting_a_character()
    {
        var name = ReportLinesCsv.FileName(new string('a', ReportLinesCsv.MaxFileNameLength - 1) + "😀tail");

        Assert.Equal(new string('a', ReportLinesCsv.MaxFileNameLength - 1) + ".csv", name);
        Assert.Equal(
            ReportLinesCsv.MaxFileNameLength + 4,
            ReportLinesCsv.FileName(new string('b', 500)).Length);
    }

    [Fact]
    public void The_header_names_the_reporting_currency()
    {
        Assert.Equal("Amount (EUR)", ReportLinesCsv.Header("EUR")[^1]);
        Assert.Equal(12, ReportLinesCsv.Header("EUR").Count);
    }

    [Fact]
    public void The_lines_of_a_tag_reports_total_name_the_tag_each_is_counted_under_after_the_tags()
    {
        var header = ReportLinesCsv.Header("USD", byCountedTag: true);
        Assert.Equal(["Tags", "Counted under tag", "Status"], header.Skip(7).Take(3));
        Assert.Equal(13, header.Count);

        var tagged = Line(tags: ["Tag A", "Tag B"]) with { CountedTag = new ReportCountedTag(Guid.NewGuid(), "Tag B") };
        Assert.Equal(["Tag A; Tag B", "Tag B", "Cleared"], ReportLinesCsv.Cells(tagged, "USD", byCountedTag: true).Skip(7).Take(3));
        // A line of the untagged group is counted under none, and a tag's name is text like any.
        Assert.Equal("", ReportLinesCsv.Cells(Line(), "USD", byCountedTag: true)[8]);
        var formula = Line() with { CountedTag = new ReportCountedTag(Guid.NewGuid(), "=Tag") };
        Assert.Equal("'=Tag", ReportLinesCsv.Cells(formula, "USD", byCountedTag: true)[8]);
        // Every other file is as it was.
        Assert.Equal(12, ReportLinesCsv.Cells(tagged, "USD").Count);
    }

    // ---- the buffer ------------------------------------------------------------------------

    /// <summary>An export of <paramref name="count"/> lines that counts how many were read.</summary>
    private static ReportLinesExport Export(int count, StrongBox<int> read)
    {
        async IAsyncEnumerable<ReportLine> Lines()
        {
            for (var i = 0; i < count; i++)
            {
                await Task.Yield();
                read.Value++;
                yield return Line(payee: $"Payee {i}", memo: "Memo A", tags: ["Tag A"]);
            }
        }
        return new ReportLinesExport("USD", byCountedTag: false, Lines(), snapshot: null);
    }

    [Fact]
    public async Task The_file_is_held_whole_up_to_its_cap_and_a_byte_more_is_refused()
    {
        // The file as it is written, with no cap.
        using var unbounded = new MemoryStream();
        await ReportLinesCsv.WriteAsync(unbounded, Export(200, new StrongBox<int>()), CancellationToken.None);
        var bytes = unbounded.ToArray();

        // A cap of exactly its size holds it whole, byte for byte.
        var held = await ReportLinesCsv.BufferAsync(Export(200, new StrongBox<int>()), bytes.Length, CancellationToken.None);
        Assert.NotNull(held);
        Assert.Equal(bytes, held.ToArray());

        // One byte less refuses it.
        Assert.Null(await ReportLinesCsv.BufferAsync(Export(200, new StrongBox<int>()), bytes.Length - 1, CancellationToken.None));
    }

    [Fact]
    public async Task A_file_over_its_cap_builds_no_line_past_the_cap()
    {
        var read = new StrongBox<int>();
        Assert.Null(await ReportLinesCsv.BufferAsync(Export(1_000, read), 2_000, CancellationToken.None));
        // Each line is under 100 bytes, so a few dozen fill the cap; no line past them is asked for.
        Assert.True(read.Value is > 0 and < 100, $"{read.Value} of 1000 lines were read for a 2000-byte cap");
    }

    /// <summary>
    /// The buffer's array grows onto its cap and never past it, whatever the text: a file just
    /// under the cap whose first lines are two bytes a character, which makes the writer's
    /// first flush larger than a kilobyte, is held in an array no larger than the cap.
    /// </summary>
    [Fact]
    public async Task The_buffer_grows_onto_its_cap_and_never_past_it()
    {
        const long cap = 1024 * 1024;
        var wide = new string('ж', 60);

        ReportLinesExport Of(int plain)
        {
            async IAsyncEnumerable<ReportLine> Lines()
            {
                for (var i = 0; i < 20; i++)
                {
                    await Task.Yield();
                    yield return Line(payee: wide, memo: wide);
                }
                for (var i = 0; i < plain; i++)
                {
                    await Task.Yield();
                    yield return Line(memo: new string('m', 200));
                }
            }
            return new ReportLinesExport("USD", byCountedTag: false, Lines(), snapshot: null);
        }

        async Task<long> SizeOf(int plain)
        {
            using var unbounded = new MemoryStream();
            await ReportLinesCsv.WriteAsync(unbounded, Of(plain), CancellationToken.None);
            return unbounded.Length;
        }

        // Every plain row is the same size, so the file just under the cap is a sum.
        var none = await SizeOf(0);
        var row = await SizeOf(1) - none;
        var plain = (int)((cap - none) / row);

        using var file = await ReportLinesCsv.BufferAsync(Of(plain), cap, CancellationToken.None);
        Assert.NotNull(file);
        Assert.True(file.Length > cap - row && file.Length <= cap, $"the file is {file.Length} bytes, not just under the {cap}-byte cap");
        Assert.True(file.Capacity <= cap, $"a {file.Length}-byte file is held in a {file.Capacity}-byte array, past its {cap}-byte cap");
    }

    /// <summary>
    /// What makes the buffer's last growth land on the server's cap: no write is larger than
    /// the buffer's first array, so each growth doubles it, and the cap is that array doubled
    /// a whole number of times. Its peak is then one and a half times the cap.
    /// </summary>
    [Fact]
    public void The_cap_is_the_buffers_first_array_doubled_a_whole_number_of_times()
    {
        var largestWrite = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false).GetMaxByteCount(ReportLinesCsv.WriterBufferChars);
        Assert.True(largestWrite < ReportLinesCsv.BufferFirstBytes,
            $"a write of up to {largestWrite} bytes is larger than the buffer's {ReportLinesCsv.BufferFirstBytes}-byte first array");
        Assert.Equal(0, ReportLinesCsv.MaxExportBytes % ReportLinesCsv.BufferFirstBytes);
        Assert.True(BitOperations.IsPow2(ReportLinesCsv.MaxExportBytes / ReportLinesCsv.BufferFirstBytes),
            $"{ReportLinesCsv.MaxExportBytes} is not {ReportLinesCsv.BufferFirstBytes} doubled a whole number of times");
        Assert.Equal(ReportLinesCsv.MaxExportBytes / 2 * 3, ReportLinesCsv.PeakExportBytes);
    }

    [Fact]
    public void The_cap_is_64_MiB_and_its_refusal_names_it()
    {
        Assert.Equal(64 * 1024 * 1024, ReportLinesCsv.MaxExportBytes);
        Assert.Equal(
            "This export is larger than 64 MB. Narrow the range or the filters and export again.",
            ReportLinesCsv.TooLargeDetail);
        Assert.Contains($" {ReportLinesCsv.MaxExportBytes / (1024 * 1024)} MB.", ReportLinesCsv.TooLargeDetail, StringComparison.Ordinal);
    }

    // ---- the request -----------------------------------------------------------------------

    private static (string? Problem, ReportLinesQuery? Query) Read(string query, bool paged = true)
    {
        var parsed = new QueryCollection(Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(query));
        var problem = ReportLinesEndpoints.ReadQuery(Guid.NewGuid(), parsed, paged, out var lines, out _);
        return (problem, lines);
    }

    [Fact]
    public void No_kind_is_a_drill_of_the_total_and_each_selector_names_its_group()
    {
        var (problem, total) = Read("groupBy=Payee");
        Assert.Null(problem);
        Assert.Equal(ReportDrillBy.Total, total!.Drill!.By);
        Assert.Equal((ReportLinesSort.Date, true, 0, 100), (total.SortBy, total.Descending, total.Offset, total.Limit));

        Assert.Equal(ReportDrillBy.NoPayee, Read("drillNoPayee=true").Query!.Drill!.By);
        Assert.Equal(ReportDrillBy.Total, Read("drillNoPayee=false").Query!.Drill!.By);
        Assert.Equal("Payee A", Read("drillPayee=Payee%20A").Query!.Drill!.Payee);
        Assert.Equal(ReportCategoryKind.Income, Read("drillKind=income").Query!.Drill!.Kind);
        var previous = Read("drillRest=true&drillWindow=previous&drillPeriod=2026-05").Query!.Drill!;
        Assert.Equal((ReportDrillBy.Rest, true, "2026-05"), (previous.By, previous.Previous, previous.Period));
    }

    [Fact]
    public void The_transactions_kind_reads_its_kinds_and_sort_and_an_export_ignores_paging()
    {
        var (problem, listed) = Read("kind=Transactions&kinds=Transfer&kinds=expense&kinds=Transfer&sortBy=payee&sortDir=ASC");

        Assert.Null(problem);
        Assert.Null(listed!.Drill);
        Assert.Equal([ReportLineKind.Transfer, ReportLineKind.Expense], listed.Kinds);
        Assert.Equal((ReportLinesSort.Payee, false), (listed.SortBy, listed.Descending));
        Assert.Null(Read("kind=transactions&limit=500&offset=-3", paged: false).Problem);
        // The summary's own sorts order its rows in the browser; a list keeps its default.
        Assert.Equal(ReportLinesSort.Date, Read("sortBy=Change").Query!.SortBy);
    }
}
