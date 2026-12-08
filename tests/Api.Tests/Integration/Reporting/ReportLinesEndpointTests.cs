using System.Net;
using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

using Coffer.Api.Endpoints;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>GET /api/ledgers/{id}/reports/lines</c> and <c>/reports/lines.csv</c> over HTTP: the
/// query string a drill and the Transactions report send, the JSON they read, the file
/// the export writes, and every value the endpoint refuses.
/// </summary>
/// <remarks>Over <see cref="ReportLinesWorld"/>; every query names its dates and says
/// <c>dateMode=Static</c>, since an absent mode is a sliding twelve months.</remarks>
[Collection(ApiCollection.Name)]
public sealed class ReportLinesEndpointTests : DatabaseTest
{
    public ReportLinesEndpointTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Window = "dateMode=Static&from=2026-03-01T00:00:00Z&to=2026-05-01T00:00:00Z";

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static async Task<JsonElement> JsonAsync(HttpClient client, string url)
    {
        var response = await client.GetAsync(url);
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{(int)response.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement.Clone();
    }

    [Fact]
    public async Task A_drill_answers_with_the_figure_the_summary_drew_for_the_same_query()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, w.Ledger);
        var question = $"measure=Spending&groupBy=Category&bucket=Month&rollup=true&{Window}";

        var summary = await JsonAsync(client, $"/api/ledgers/{w.Ledger.LedgerId}/reports/summary?{question}");
        var figure = summary.GetProperty("rows").EnumerateArray()
            .Single(r => r.GetProperty("groupId").GetString() == w.CategoryA.Id.ToString()
                         && r.GetProperty("period").GetString() == "2026-04")
            .GetProperty("amount").GetDecimal();

        var lines = await JsonAsync(client,
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/lines?{question}&drillGroupId={w.CategoryA.Id}&drillPeriod=2026-04&today=2026-11-25");

        Assert.Equal(12.34m, figure);
        Assert.Equal(figure, lines.GetProperty("total").GetDecimal());
        Assert.Equal("USD", lines.GetProperty("currencyCode").GetString());
        Assert.Equal(1, lines.GetProperty("count").GetInt32());
        Assert.Equal("2026-04-01T00:00:00Z", lines.GetProperty("fromUtc").GetString());
        Assert.Equal(JsonValueKind.Null, lines.GetProperty("moneyIn").ValueKind);
    }

    [Fact]
    public async Task A_drill_and_the_transactions_report_read_a_sliding_window_on_the_callers_today()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, w.Ledger);
        // The month to date on the caller's day, compared with the period before. The day is
        // far from the server's own, so a read that dropped it would read another window.
        const string Sliding = "dateMode=Sliding&windowCount=1&windowUnit=Month&windowAlign=true&today=2026-03-12";
        var question = $"measure=Spending&groupBy=Category&bucket=Month&compare=PreviousPeriod&{Sliding}";
        var reports = $"/api/ledgers/{w.Ledger.LedgerId}/reports";

        var summary = await JsonAsync(client, $"{reports}/summary?{question}");
        var window = (summary.GetProperty("fromUtc").GetString(), summary.GetProperty("toUtc").GetString());
        Assert.Equal(("2026-03-01T00:00:00Z", "2026-03-13T00:00:00Z"), window);

        // The Total: Account A's spend, the split's two lines and the posting between two
        // categories, over the summary's own window.
        var total = await JsonAsync(client, $"{reports}/lines?{question}");
        Assert.Equal(summary.GetProperty("total").GetDecimal(), total.GetProperty("total").GetDecimal());
        Assert.Equal(window, (total.GetProperty("fromUtc").GetString(), total.GetProperty("toUtc").GetString()));
        Assert.Equal(4, total.GetProperty("count").GetInt32());

        var cell = await JsonAsync(client, $"{reports}/lines?{question}&drillGroupId={w.CategoryB.Id}&drillPeriod=2026-03");
        Assert.Equal(
            summary.GetProperty("rows").EnumerateArray()
                .Single(r => r.GetProperty("groupId").GetString() == w.CategoryB.Id.ToString()
                             && r.GetProperty("period").GetString() == "2026-03")
                .GetProperty("amount").GetDecimal(),
            cell.GetProperty("total").GetDecimal());

        var previous = summary.GetProperty("previous");
        var earlier = await JsonAsync(client, $"{reports}/lines?{question}&drillWindow=previous");
        Assert.Equal(previous.GetProperty("total").GetDecimal(), earlier.GetProperty("total").GetDecimal());
        Assert.Equal(
            (previous.GetProperty("fromUtc").GetString(), previous.GetProperty("toUtc").GetString()),
            (earlier.GetProperty("fromUtc").GetString(), earlier.GetProperty("toUtc").GetString()));

        // The Transactions report: Account A's spend, the split's two lines and the transfer's two.
        var listed = await JsonAsync(client, $"{reports}/lines?kind=transactions&{Sliding}");
        Assert.Equal(window, (listed.GetProperty("fromUtc").GetString(), listed.GetProperty("toUtc").GetString()));
        Assert.Equal(5, listed.GetProperty("count").GetInt32());

        // And their files, a header and a row per line.
        Assert.Equal(1 + 4, Rows(await CsvAsync(client, $"{reports}/lines.csv?{question}", "transactions.csv")).Count);
        Assert.Equal(1 + 5, Rows(await CsvAsync(client, $"{reports}/lines.csv?kind=transactions&{Sliding}", "transactions.csv")).Count);
    }

    [Fact]
    public async Task The_wire_carries_every_field_a_line_and_a_page_name()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, w.Ledger);

        var page = await JsonAsync(client,
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/lines?kind=transactions&{Window}&kinds=Transfer&sortBy=Amount&sortDir=asc");

        Assert.Equal(
            ["lines", "count", "total", "currencyCode", "moneyIn", "moneyOut", "net", "fromUtc", "toUtc", "offset", "limit", "hasMore"],
            page.EnumerateObject().Select(p => p.Name));
        Assert.Equal((2, 0, 100, false), (page.GetProperty("count").GetInt32(), page.GetProperty("offset").GetInt32(),
            page.GetProperty("limit").GetInt32(), page.GetProperty("hasMore").GetBoolean()));
        Assert.Equal(0m, page.GetProperty("net").GetDecimal());

        var line = page.GetProperty("lines")[0];
        Assert.Equal(
        [
            "headerId", "legId", "postedAt", "transactedAt", "taxDate", "accountId", "accountName",
            "counterpartyAccountId", "counterpartyAccountName", "payee", "memo", "transactionMemo", "tags", "status",
            "isPending", "isSplit", "kind", "amount", "currencyCode", "convertedAmount",
        ], line.EnumerateObject().Select(p => p.Name));
        Assert.Equal(-500.00m, line.GetProperty("amount").GetDecimal());
        Assert.Equal("Transfer", line.GetProperty("kind").GetString());
        Assert.Equal("2026-03-12", line.GetProperty("taxDate").GetString());
        Assert.Equal(JsonValueKind.Null, line.GetProperty("transactedAt").ValueKind);
        Assert.Equal("uncleared", line.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Repeated_filter_keys_and_a_summarys_own_sort_reach_the_lines()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, w.Ledger);

        // A drill from a table sorted by total: the sort only orders the table's rows.
        var drilled = await JsonAsync(client,
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/lines?measure=Spending&groupBy=Payee&bucket=None&{Window}"
            + $"&accountIds={w.AccountA.Id}&accountIds={w.AccountC.Id}&sortBy=Total&sortDir=desc&drillNoPayee=true");
        Assert.Equal(-15.00m, drilled.GetProperty("total").GetDecimal());

        var listed = await JsonAsync(client,
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/lines?kind=transactions&{Window}&kinds=Expense&kinds=Income"
            + $"&payees=Payee%20A&payees=Payee%20D&offset=1&limit=1");
        Assert.Equal((3, 1, true), (listed.GetProperty("count").GetInt32(),
            listed.GetProperty("lines").GetArrayLength(), listed.GetProperty("hasMore").GetBoolean()));
    }

    public static TheoryData<string> Refused() =>
    [
        "kind=returns",
        "kind=transactions&drillRest=true",
        "kind=transactions&drillPeriod=2026-03",
        "limit=0",
        "limit=101",
        "limit=1&limit=2",
        "offset=-1",
        "sortBy=Category",
        "sortDir=up",
        "kinds=Adjustment",
        "drillGroupId=not-a-guid",
        "drillKind=Transfer",
        "drillWindow=later",
        "drillNoPayee=true&drillRest=true",
        "today=25-11-2026",
        "measure=Both",
        // Valid on the wire, but no figure of the summary: the repository refuses them.
        "drillRest=true",
        "drillPeriod=2026-03",
        "drillWindow=previous",
        "drillUntagged=true",
    ];

    [Theory]
    [MemberData(nameof(Refused))]
    public async Task A_value_it_cannot_read_or_a_figure_the_summary_has_not_is_a_400_with_a_reason(string query)
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, w.Ledger);

        foreach (var route in new[] { "lines", "lines.csv" })
        {
            // The export has no pages, so it reads no offset or limit.
            if (route == "lines.csv" && (query.StartsWith("limit", StringComparison.Ordinal) || query.StartsWith("offset", StringComparison.Ordinal)))
                continue;
            var response = await client.GetAsync(
                $"/api/ledgers/{w.Ledger.LedgerId}/reports/{route}?groupBy=Category&bucket=None&{Window}&{query}");
            var body = await response.Content.ReadAsStringAsync();
            Assert.True(response.StatusCode == HttpStatusCode.BadRequest, $"{route}?{query}: {(int)response.StatusCode} {body}");
            Assert.False(string.IsNullOrWhiteSpace(JsonDocument.Parse(body).RootElement.GetProperty("error").GetString()));
        }
    }

    [Fact]
    public async Task Another_ledgers_lines_are_not_readable()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var stranger = await SyntheticLedger.CreateAsync(Db);
        // The real cookie path: a development login would stand in for any user.
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await ClientAsync(factory, stranger);

        var response = await client.GetAsync($"/api/ledgers/{w.Ledger.LedgerId}/reports/lines?kind=transactions&{Window}");

        Assert.NotEqual(HttpStatusCode.OK, response.StatusCode);
        Assert.DoesNotContain("Payee A", await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    // ---- the export -----------------------------------------------------------------------

    private static readonly string[] Header =
    [
        "Posted date", "Tax date (entered)", "Tax date (used)", "Account", "Payee", "Category", "Memo", "Tags",
        "Status", "Amount", "Currency", "Amount (USD)",
    ];

    /// <summary>The file's bytes, after checking it is a UTF-8 CSV download named as asked.</summary>
    private static async Task<byte[]> CsvAsync(HttpClient client, string url, string expectedFileName)
    {
        var response = await client.GetAsync(url);
        Assert.True(response.StatusCode == HttpStatusCode.OK,
            $"{(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        Assert.Equal("text/csv", response.Content.Headers.ContentType!.MediaType);
        Assert.Equal("utf-8", response.Content.Headers.ContentType.CharSet);
        var disposition = response.Content.Headers.ContentDisposition!;
        Assert.Equal("attachment", disposition.DispositionType);
        Assert.Equal(expectedFileName, (disposition.FileNameStar ?? disposition.FileName)!.Trim('"'));
        return await response.Content.ReadAsByteArrayAsync();
    }

    /// <summary>The rows of a CSV with no quoted line breaks, split into cells (no quoted commas either).</summary>
    private static List<string[]> Rows(byte[] file) =>
        Encoding.UTF8.GetString(file, 3, file.Length - 3)
            .Split("\r\n", StringSplitOptions.RemoveEmptyEntries)
            .Select(r => r.Split(','))
            .ToList();

    [Fact]
    public async Task The_export_is_every_line_with_a_bom_a_header_and_the_registers_memo_and_tags()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var parent = await ledger.AddCategoryAsync("Category P");
        var child = await ledger.AddCategoryAsync("Category Q", parentId: parent.Id);

        // A split of 120 lines: more than one page, every one of them in the file.
        var split = Enumerable.Range(1, 120).Select(i => (category.Id, -(decimal)i)).ToList();
        await ledger.AddMultiSplitAsync(bank.Id, split, ReportLinesWorld.On(3, 3), payee: "Payee S");
        // One line someone wrote a formula into, with two tags and a memo on the bank's side.
        var formula = await ledger.AddTransactionPairAsync(child.Id, bank.Id, 12.50m, ReportLinesWorld.On(3, 9), payee: "=SUM(A1:A9)");
        await ledger.AddLegTagAsync(formula.ToTxnId, "Tag B");
        await ledger.AddLegTagAsync(formula.ToTxnId, "Tag A");
        await ledger.SetSideMemoAsync(formula.ToTxnId, bank.Id, "@cmd memo", originatingAccountId: bank.Id);
        await ledger.EditHeaderAsync(formula.ToTxnId, transactedAt: new DateTime(2026, 2, 27, 0, 0, 0, DateTimeKind.Utc));

        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);
        var file = await CsvAsync(client,
            $"/api/ledgers/{ledger.LedgerId}/reports/lines.csv?kind=transactions&{Window}&filename=Spending%20by%20month%202026-Q1",
            "Spending by month 2026-Q1.csv");

        Assert.Equal(new byte[] { 0xEF, 0xBB, 0xBF }, file[..3]);
        var rows = Rows(file);
        Assert.Equal(Header, rows[0]);
        Assert.Equal(122, rows.Count);

        // Newest first: the formula line, its formula and memo defused, its tags joined.
        Assert.Equal(
            ["2026-03-09", "2026-02-27", "2026-02-27", "Account A", "'=SUM(A1:A9)", "Category P/Category Q", "'@cmd memo",
                "Tag A; Tag B", "Uncleared", "-12.50", "USD", "-12.50"],
            rows[1]);
        // A negative amount stays a number; no tax date entered leaves its cell empty.
        Assert.Equal(["2026-03-03", "", "2026-03-03", "Account A", "Payee S", "Category A", "", "", "Uncleared", "-1.00", "USD", "-1.00"], rows[2]);
        Assert.Equal("-120.00", rows[^1][9]);
    }

    [Fact]
    public async Task A_drills_export_is_its_lines_in_the_reports_sign_under_a_default_name()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, w.Ledger);

        var file = await CsvAsync(client,
            $"/api/ledgers/{w.Ledger.LedgerId}/reports/lines.csv?measure=Spending&groupBy=Category&bucket=None&{Window}"
            + $"&drillGroupId={w.CategoryB.Id}&filename=%20%3A%2F%20",
            "transactions.csv");

        var rows = Rows(file);
        Assert.Equal(Header, rows[0]);
        // The split's line, the posting against Income A (no status: no real account paid
        // it), and the spend in EUR with the dollars counted: expenses positive, as the
        // figure counts them.
        Assert.Equal(
            [("30.00", "EUR", "37.50", "Uncleared"), ("40.00", "USD", "40.00", "Uncleared"), ("80.00", "USD", "80.00", "")],
            rows.Skip(1).Select(r => (r[9], r[10], r[11], r[8])).OrderBy(r => r.Item1, StringComparer.Ordinal));
        Assert.Contains(rows, r => r[3] == "Income A" && r[5] == "Category B");
    }

    [Fact]
    public async Task A_tag_reports_total_names_the_tag_each_line_is_counted_under_and_its_file_has_a_column_for_it()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        var shared = await w.AddSharedTagsAsync();
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, w.Ledger);
        var reports = $"/api/ledgers/{w.Ledger.LedgerId}/reports";
        var question = $"measure=Spending&groupBy=Tag&bucket=None&{Window}";

        var total = await JsonAsync(client, $"{reports}/lines?{question}");
        var lines = total.GetProperty("lines").EnumerateArray().ToList();
        Assert.Equal(lines.Count, total.GetProperty("count").GetInt32());
        var twice = lines.Where(l => l.GetProperty("headerId").GetGuid() == shared.HeaderId).ToList();
        Assert.Equal(
            [(w.TagB, "Tag B"), (shared.TagC, "Tag C")],
            twice.Select(l => (l.GetProperty("countedTag").GetProperty("id").GetGuid(),
                l.GetProperty("countedTag").GetProperty("name").GetString())));
        Assert.Equal(["id", "name"], twice[0].GetProperty("countedTag").EnumerateObject().Select(p => p.Name));
        // A line of the untagged group names no tag: the key is left out.
        Assert.Contains(lines, l => !l.TryGetProperty("countedTag", out _) && l.GetProperty("tags").GetArrayLength() == 0);

        // One tag's own figure counts a posting once: no line names a tag.
        var tagB = await JsonAsync(client, $"{reports}/lines?{question}&drillGroupId={w.TagB}");
        Assert.All(tagB.GetProperty("lines").EnumerateArray(), l => Assert.False(l.TryGetProperty("countedTag", out _)));

        // The Total's file names the tag after the tags; one tag's file has no such column.
        var file = Rows(await CsvAsync(client, $"{reports}/lines.csv?{question}", "transactions.csv"));
        Assert.Equal([.. Header[..8], "Counted under tag", .. Header[8..]], file[0]);
        Assert.Equal(lines.Count, file.Count - 1);
        Assert.Equal(
            [("Tag B; Tag C", "Tag B"), ("Tag B; Tag C", "Tag C")],
            file.Where(r => r[0] == "2026-03-16").Select(r => (r[7], r[8])));
        var tagFile = Rows(await CsvAsync(client, $"{reports}/lines.csv?{question}&drillGroupId={w.TagB}", "transactions.csv"));
        Assert.Equal(Header, tagFile[0]);
    }

    /// <summary>
    /// A buy's line on the brokerage has the brokerage's own holdings account on its other
    /// side. The brokerage's register leaves that account out, so the line names no other
    /// side, on the wire and in the file's Category column; it is still a transfer, listed
    /// and counted in money out.
    /// </summary>
    [Fact]
    public async Task A_line_against_the_brokerages_own_holdings_account_names_no_other_side()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var security = await ledger.AddSecurityAsync("Security A");
        await ledger.AddTransactionPairAsync(brokerage.Id, bank.Id, 300.00m, ReportLinesWorld.On(3, 14), payee: "Payee T");
        await ledger.AddInvestmentBuyAsync(
            brokerage.Id, brokerage.HoldingsAccountId!.Value, security, 4m, 50m, ReportLinesWorld.On(3, 15));

        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);
        var reports = $"/api/ledgers/{ledger.LedgerId}/reports";

        var page = await JsonAsync(client, $"{reports}/lines?kind=transactions&{Window}&sortBy=Date&sortDir=desc");
        Assert.Equal(3, page.GetProperty("count").GetInt32());
        var buy = page.GetProperty("lines")[0];
        Assert.Equal((brokerage.Id.ToString(), -200.00m),
            (buy.GetProperty("accountId").GetString(), buy.GetProperty("amount").GetDecimal()));
        Assert.Equal(JsonValueKind.Null, buy.GetProperty("counterpartyAccountId").ValueKind);
        Assert.Equal(JsonValueKind.Null, buy.GetProperty("counterpartyAccountName").ValueKind);
        Assert.Equal("Transfer", buy.GetProperty("kind").GetString());
        Assert.Equal(-500.00m, page.GetProperty("moneyOut").GetDecimal());
        // Only the transfer kind lists it, as before.
        Assert.Equal(3, (await JsonAsync(client, $"{reports}/lines?kind=transactions&{Window}&kinds=Transfer"))
            .GetProperty("count").GetInt32());

        var rows = Rows(await CsvAsync(client, $"{reports}/lines.csv?kind=transactions&{Window}", "transactions.csv"));
        Assert.Equal(1 + 3, rows.Count);
        var buyRow = Assert.Single(rows, r => r[3] == "Brokerage A" && r[9] == "-200.00");
        Assert.Equal("", buyRow[5]);
        Assert.Single(rows, r => r[3] == "Brokerage A" && r[9] == "300.00" && r[5] == "Account A");
    }

    [Fact]
    public async Task The_export_is_byte_for_byte_the_files_format()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        // A payee with a quote and a comma, a memo and a tag on the bank's side.
        var spend = await ledger.AddTransactionPairAsync(category.Id, bank.Id, 12.50m, ReportLinesWorld.On(3, 9), payee: "Payee \"A\", B");
        await ledger.AddLegTagAsync(spend.ToTxnId, "Tag A");
        await ledger.SetSideMemoAsync(spend.ToTxnId, bank.Id, "Memo one", originatingAccountId: bank.Id);
        // A refund whose payee starts as a formula would.
        await ledger.AddTransactionPairAsync(bank.Id, category.Id, 3.25m, ReportLinesWorld.On(3, 3), payee: "-Payee B");

        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);
        var file = await CsvAsync(client,
            $"/api/ledgers/{ledger.LedgerId}/reports/lines.csv?kind=transactions&{Window}", "transactions.csv");

        var expected =
            "﻿"
            + "Posted date,Tax date (entered),Tax date (used),Account,Payee,Category,Memo,Tags,Status,Amount,Currency,Amount (USD)\r\n"
            + "2026-03-09,,2026-03-09,Account A,\"Payee \"\"A\"\", B\",Category A,Memo one,Tag A,Uncleared,-12.50,USD,-12.50\r\n"
            + "2026-03-03,,2026-03-03,Account A,'-Payee B,Category A,,,Uncleared,3.25,USD,3.25\r\n";
        Assert.Equal(Encoding.UTF8.GetBytes(expected), file);
    }

    [Fact]
    public async Task The_export_ends_its_snapshot_before_the_client_has_read_the_file()
    {
        // A file larger than the test host holds for a client that is not reading: a split
        // of many lines, each with a long payee.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var lines = Enumerable.Range(1, 300).Select(i => (category.Id, -(decimal)i)).ToList();
        await ledger.AddMultiSplitAsync(bank.Id, lines, ReportLinesWorld.On(3, 3), payee: "Payee " + new string('S', 1_000));

        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);
        using var response = await client.GetAsync(
            $"/api/ledgers/{ledger.LedgerId}/reports/lines.csv?kind=transactions&{Window}",
            HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        // Not one byte of the body read yet, and no session on the database holds a
        // transaction: the lines were read and the snapshot ended before the file was sent.
        await WaitUntilNoTransactionIsOpenAsync();

        var file = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(1 + 300, Rows(file).Count);
    }

    /// <summary>
    /// An export is held in memory up to its cap: here a test gate's 1 MiB, a seam of the code
    /// that no configuration reaches. A larger one is refused with a 422, before any byte of
    /// the file and with its snapshot ended; the same export under the server's own cap is the
    /// whole file.
    /// </summary>
    [Fact]
    public async Task An_export_larger_than_its_cap_is_a_422_before_any_byte_of_the_file()
    {
        // A file of more than 1 MiB.
        var ledger = await LongPayeesAsync(4_000);
        var url = ExportUrl(ledger);

        var gate = new ReportExportMemoryGate(ReportExportMemoryGate.MaxSlots, 1024 * 1024);
        await using (var capped = WithGate(gate))
        {
            using var client = await ClientAsync(capped, ledger);
            using var response = await client.GetAsync(url);
            var body = await response.Content.ReadAsStringAsync();
            Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"{(int)response.StatusCode}: {body[..Math.Min(200, body.Length)]}");
            Assert.Equal("application/problem+json", response.Content.Headers.ContentType!.MediaType);
            Assert.Null(response.Content.Headers.ContentDisposition);
            var problem = JsonDocument.Parse(body).RootElement;
            Assert.Equal("report-export-too-large", problem.GetProperty("code").GetString());
            // The detail names the server's own cap, whatever a test's gate holds.
            Assert.Equal("This export is larger than 64 MB. Narrow the range or the filters and export again.",
                problem.GetProperty("detail").GetString());
            Assert.DoesNotContain("Posted date", body, StringComparison.Ordinal);
            Assert.DoesNotContain("Payee SSS", body, StringComparison.Ordinal);
            await WaitUntilNoTransactionIsOpenAsync();
        }

        await using var factory = new ApiFactory(Db);
        using var whole = await ClientAsync(factory, ledger);
        var file = await CsvAsync(whole, url, "transactions.csv");
        Assert.True(file.Length > 1024 * 1024, $"the file is {file.Length} bytes, not more than the 1 MiB cap");
        Assert.Equal(1 + 300, Rows(file).Count);
    }

    /// <summary>A host whose export gate is <paramref name="gate"/>, put in its place in code.</summary>
    private ApiFactory WithGate(ReportExportMemoryGate gate) =>
        new ApiFactory(Db).WithServices(s =>
        {
            s.RemoveAll<ReportExportMemoryGate>();
            s.AddSingleton(gate);
        });

    /// <summary>Waits until no export holds a slot, or fails after a bound: a download's slot
    /// is set free when its response has completed, which the client can see a moment later
    /// than its last byte.</summary>
    private static async Task UntilEverySlotIsFreeAsync(ReportExportMemoryGate gate)
    {
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (gate.Held != 0)
        {
            if (DateTime.UtcNow > deadline) Assert.Fail($"export slots still held: {gate.Held}");
            await Task.Delay(20);
        }
    }

    /// <summary>
    /// While every slot is held, the next export is refused at once with a 422 that says how
    /// many the server holds, its own gate's count, and to try again; a slot set free lets the
    /// next one through. Here a gate of three, put in place in code.
    /// </summary>
    [Fact]
    public async Task While_every_slot_is_held_the_next_export_is_refused_and_can_be_retried()
    {
        var ledger = await LongPayeesAsync(10);
        var gate = new ReportExportMemoryGate(slots: 3, ReportLinesCsv.MaxExportBytes);
        await using var factory = WithGate(gate);
        using var client = await ClientAsync(factory, ledger);

        var held = Enumerable.Range(0, gate.Slots).Select(_ => gate.TryEnter()).ToList();
        try
        {
            Assert.All(held, slot => Assert.NotNull(slot));
            using (var response = await client.GetAsync(ExportUrl(ledger)))
            {
                var body = await response.Content.ReadAsStringAsync();
                Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"{(int)response.StatusCode}: {body[..Math.Min(200, body.Length)]}");
                Assert.Null(response.Content.Headers.ContentDisposition);
                var problem = JsonDocument.Parse(body).RootElement;
                Assert.Equal("report-export-busy", problem.GetProperty("code").GetString());
                Assert.Equal(
                    "Other exports are being prepared or downloaded, and the server holds 3 at a time in memory. "
                    + "Try again in a moment.",
                    problem.GetProperty("detail").GetString());
            }
            Assert.Equal(3, gate.Held);

            // One set free, the next export goes through.
            held[0]!.Dispose();
            Assert.Equal(1 + 300, Rows(await CsvAsync(client, ExportUrl(ledger), "transactions.csv")).Count);
        }
        finally
        {
            foreach (var slot in held) slot?.Dispose();
        }
    }

    /// <summary>
    /// An export holds its slot while its file waits to be read, since the file is held until
    /// the download ends, and sets it free once the download has completed.
    /// </summary>
    [Fact]
    public async Task An_export_holds_its_slot_until_its_download_has_completed()
    {
        // A file larger than the test host holds for a client that is not reading.
        var ledger = await LongPayeesAsync(1_000);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);
        var gate = factory.Services.GetRequiredService<ReportExportMemoryGate>();

        using var response = await client.GetAsync(ExportUrl(ledger), HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        // Not one byte read: the file is still held, and so is its slot.
        Assert.Equal(1, gate.Held);

        var file = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(1 + 300, Rows(file).Count);
        await UntilEverySlotIsFreeAsync(gate);
    }

    /// <summary>A download the client gives up part way sets its slot free.</summary>
    [Fact]
    public async Task A_download_the_client_abandons_sets_its_slot_free()
    {
        var ledger = await LongPayeesAsync(1_000);
        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);
        var gate = factory.Services.GetRequiredService<ReportExportMemoryGate>();

        var response = await client.GetAsync(ExportUrl(ledger), HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(1, gate.Held);
        // A few bytes read, then the download is dropped.
        await using (var body = await response.Content.ReadAsStreamAsync())
            Assert.True(await body.ReadAsync(new byte[16]) > 0);
        response.Dispose();

        await UntilEverySlotIsFreeAsync(gate);
    }

    /// <summary>
    /// An export refused, as too large or for a question it cannot answer, sets its slot
    /// free: through a gate of one slot, each refusal is followed by an answer, never a busy.
    /// </summary>
    [Fact]
    public async Task A_refused_export_sets_its_slot_free()
    {
        var w = await ReportLinesWorld.SeedAsync(Db);
        // One slot, and a cap the header alone fills.
        var gate = new ReportExportMemoryGate(slots: 1, maxExportBytes: 100);
        await using var factory = WithGate(gate);
        using var client = await ClientAsync(factory, w.Ledger);
        var reports = $"/api/ledgers/{w.Ledger.LedgerId}/reports";

        async Task<string> RefusalAsync(string query, HttpStatusCode status)
        {
            using var response = await client.GetAsync($"{reports}/lines.csv?{query}");
            var body = await response.Content.ReadAsStringAsync();
            Assert.True(response.StatusCode == status, $"{query}: {(int)response.StatusCode} {body}");
            await UntilEverySlotIsFreeAsync(gate);
            return body;
        }

        for (var i = 0; i < 2; i++)
        {
            // Too large.
            Assert.Contains("report-export-too-large",
                await RefusalAsync($"kind=transactions&{Window}", HttpStatusCode.UnprocessableEntity), StringComparison.Ordinal);
            // A value it cannot read.
            await RefusalAsync($"kind=transactions&{Window}&sortDir=up", HttpStatusCode.BadRequest);
            // A figure the summary has not: the repository refuses it, once the slot is taken.
            await RefusalAsync($"groupBy=Category&bucket=None&{Window}&drillRest=true", HttpStatusCode.BadRequest);
        }
    }

    /// <summary>
    /// The export is held in memory, never in a file: while the client has not read a byte,
    /// no file has appeared in the temp directory a framework buffer spills to.
    /// </summary>
    [Fact]
    public async Task The_export_writes_no_file_to_the_temp_directory()
    {
        // A file far larger than the 32 KiB a framework write buffer holds in memory.
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var lines = Enumerable.Range(1, 300).Select(i => (category.Id, -(decimal)i)).ToList();
        await ledger.AddMultiSplitAsync(bank.Id, lines, ReportLinesWorld.On(3, 3), payee: "Payee " + new string('S', 1_000));

        // Where ASP.NET Core's buffers write their temporary files: ASPNETCORE_TEMP, else the
        // system's temp directory, each named ASPNETCORE_<guid>.tmp.
        var temp = Environment.GetEnvironmentVariable("ASPNETCORE_TEMP") is { Length: > 0 } set ? set : Path.GetTempPath();
        static HashSet<string> Buffered(string directory) =>
            [.. Directory.EnumerateFiles(directory, "ASPNETCORE_*.tmp")];
        var before = Buffered(temp);

        await using var factory = new ApiFactory(Db);
        using var client = await ClientAsync(factory, ledger);
        using var response = await client.GetAsync(
            $"/api/ledgers/{ledger.LedgerId}/reports/lines.csv?kind=transactions&{Window}",
            HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        // Not one byte read: a buffer that had spilled to disk would hold its file open now.
        var appeared = Buffered(temp).Except(before).ToList();
        Assert.True(appeared.Count == 0, $"the export wrote {string.Join(", ", appeared)}");

        var file = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(1 + 300, Rows(file).Count);
    }

    /// <summary>
    /// A ledger whose Transactions CSV over <see cref="Window"/> is the header and 300 lines
    /// of one split, each with a payee of <paramref name="payeeLength"/> characters: a file of
    /// about 300 times that many bytes.
    /// </summary>
    private async Task<SyntheticLedger> LongPayeesAsync(int payeeLength)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Account A");
        var category = await ledger.AddCategoryAsync("Category A");
        var lines = Enumerable.Range(1, 300).Select(i => (category.Id, -(decimal)i)).ToList();
        await ledger.AddMultiSplitAsync(bank.Id, lines, ReportLinesWorld.On(3, 3), payee: "Payee " + new string('S', payeeLength));
        return ledger;
    }

    private static string ExportUrl(SyntheticLedger ledger) =>
        $"/api/ledgers/{ledger.LedgerId}/reports/lines.csv?kind=transactions&{Window}";

    /// <summary>
    /// The cap is a constant of the code (ADR-0117 D7), not a setting: a value where a setting
    /// of it would be read, as an operator would give one, changes nothing.
    /// </summary>
    [Fact]
    public async Task The_cap_is_no_setting_and_a_configured_value_changes_nothing()
    {
        // A file of more than 1 MiB.
        var ledger = await LongPayeesAsync(4_000);

        await using var factory = new ApiFactory(Db).WithConfig("Api:Reports:MaxExportMb", "1");
        using var client = await ClientAsync(factory, ledger);
        var file = await CsvAsync(client, ExportUrl(ledger), "transactions.csv");

        Assert.True(file.Length > 1024 * 1024, $"the file is {file.Length} bytes, not more than 1 MB");
        Assert.Equal(1 + 300, Rows(file).Count);
    }

    /// <summary>
    /// The file is handed to the server a chunk at a time, each written once the last has
    /// been taken, so a slow download never has the server hold a second whole copy of it.
    /// </summary>
    [Fact]
    public async Task The_export_is_handed_to_the_server_in_chunks_never_in_one_write_of_the_whole_file()
    {
        // A file several times larger than a chunk.
        var ledger = await LongPayeesAsync(1_000);
        var writes = new BodyWrites();

        await using var factory = new ApiFactory(Db).WithServices(s => s.AddSingleton<IStartupFilter>(writes));
        using var client = await ClientAsync(factory, ledger);
        using var response = await client.GetAsync(ExportUrl(ledger));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var file = await response.Content.ReadAsByteArrayAsync();

        // The same file, and the length it is announced with.
        Assert.Equal(1 + 300, Rows(file).Count);
        Assert.Equal(file.Length, response.Content.Headers.ContentLength);
        var sizes = writes.Sizes.ToArray();
        Assert.Equal(file.Length, sizes.Sum());
        Assert.True(sizes.Max() <= BodyWrites.Chunk,
            $"the {file.Length}-byte file was written in {sizes.Length} writes, the largest {sizes.Max()} bytes");
    }

    /// <summary>Records the size of every write the body of a <c>lines.csv</c> response gets.</summary>
    private sealed class BodyWrites : IStartupFilter
    {
        /// <summary>The most one write may carry: the 64 KiB a framework stream copy reads at a time.</summary>
        internal const int Chunk = 64 * 1024;

        internal System.Collections.Concurrent.ConcurrentQueue<int> Sizes { get; } = new();

        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (context, inner) =>
            {
                if (context.Request.Path.Value?.EndsWith("/lines.csv", StringComparison.Ordinal) == true)
                    context.Response.Body = new Recording(context.Response.Body, Sizes);
                await inner();
            });
            next(app);
        };

        private sealed class Recording(Stream body, System.Collections.Concurrent.ConcurrentQueue<int> sizes) : Stream
        {
            public override bool CanRead => false;
            public override bool CanSeek => false;
            public override bool CanWrite => true;
            public override long Length => throw new NotSupportedException();
            public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
            public override void Flush() => body.Flush();
            public override Task FlushAsync(CancellationToken cancellationToken) => body.FlushAsync(cancellationToken);
            public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
            public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
            public override void SetLength(long value) => throw new NotSupportedException();

            public override void Write(byte[] buffer, int offset, int count)
            {
                sizes.Enqueue(count);
                body.Write(buffer, offset, count);
            }

            public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
            {
                sizes.Enqueue(count);
                return body.WriteAsync(buffer, offset, count, cancellationToken);
            }

            public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
            {
                sizes.Enqueue(buffer.Length);
                return body.WriteAsync(buffer, cancellationToken);
            }
        }
    }

    /// <summary>Polls Postgres's own record of its sessions until none on this database but
    /// the poll's own is inside a transaction, or fails after a bound.</summary>
    private async Task WaitUntilNoTransactionIsOpenAsync()
    {
        var unpooled = new Npgsql.NpgsqlConnectionStringBuilder(Db.SuperuserConnectionString) { Pooling = false };
        await using var connection = new Npgsql.NpgsqlConnection(unpooled.ConnectionString);
        await connection.OpenAsync();
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (true)
        {
            await using var command = new Npgsql.NpgsqlCommand(
                "SELECT count(*) FROM pg_stat_activity "
                + "WHERE datname = current_database() AND pid <> pg_backend_pid() AND xact_start IS NOT NULL",
                connection);
            if ((long)(await command.ExecuteScalarAsync())! == 0) return;
            if (DateTime.UtcNow > deadline) Assert.Fail("a session still holds a transaction while the file waits to be read");
            await Task.Delay(50);
        }
    }
}
