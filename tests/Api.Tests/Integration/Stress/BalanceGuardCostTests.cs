using System.Diagnostics;
using System.Globalization;
using System.Net.Http.Json;
using System.Text;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit.Abstractions;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Guard;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Stress;

/// <summary>
/// What the balance guard costs each class of writer (ADR-0119), on the stress seed at its
/// default volume, at four times its bank volume, and at that with a long-lived ledger's
/// accounts and history added. On demand, in the Stress lane, never in the build.
/// </summary>
/// <remarks>
/// <para>Each write goes through the route the app uses, with the guard at the scope its
/// declaration asks for: a stress ledger is exempt from the suite's whole-ledger backstop
/// (<c>BalanceGuardBackstop.AtOwnScope</c>). A single-row edit compares the cells its rows occupy; a bulk write
/// every day of the accounts it touches, which on a busy account is its whole history. Each
/// figure is warmed once and is the median of three runs, each run changing what it writes
/// so no run is a no-op, and the plans of the guard's two scope reads on the busiest account
/// are printed from <c>EXPLAIN (ANALYZE, BUFFERS)</c> as <c>coffer_app</c>.</para>
/// <para><b>No timing assertion</b>; the figures are the output. Every statement runs under
/// the API's command timeout, so a read the app would abandon fails here. Synthetic ledgers
/// only, on the fixture's database.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class BalanceGuardCostTests : DatabaseTest
{
    private const string StatementTimeout = "30s";
    private const int Runs = 3;

    private readonly ITestOutputHelper _output;

    public BalanceGuardCostTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
        _output = output;
    }

    [Theory]
    [InlineData("1x-default")]
    [InlineData("4x-default")]
    [InlineData("4x-long-lived")]
    public async Task Each_writer_class_prints_what_its_guard_costs(string shape)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var scale = shape == "1x-default"
            ? StressLedger.Scale.Default
            : StressLedger.Scale.Default with { BankTxns = StressLedger.Scale.Default.BankTxns * 4 };
        var seeded = await StressLedger.SeedLedgerAsync(Db, ledger, scale);
        if (shape == "4x-long-lived")
        {
            var longLived = Stopwatch.StartNew();
            await LongLivedAccounts.AddAsync(ledger);
            await LongLivedLedger.AddAsync(Db, ledger);
            _output.WriteLine(string.Create(CultureInfo.InvariantCulture,
                $"balance-guard-cost {shape}: long-lived history added in {longLived.Elapsed.TotalSeconds:F1}s"));
        }
        var id = ledger.LedgerId;
        var bank = StressLedger.BankId(id, 1);

        Guid busiest, bankRow, trade;
        List<Guid> bulkRows;
        int headers;
        await using (var db = Db.NewDbContext())
        {
            busiest = await db.TxnLegs.AsNoTracking().Where(l => l.LedgerId == id)
                .GroupBy(l => l.AccountId).OrderByDescending(g => g.Count()).Select(g => g.Key).FirstAsync();
            var live = db.TxnHeaders.AsNoTracking().Where(h => h.LedgerId == id && !h.IsHidden && h.IsMergedInto == null
                && !h.IsRecurringTemplate && h.Action == null);
            bankRow = await live.Where(h => db.TxnLegs.Count(l => l.HeaderId == h.Id) == 2
                    && db.TxnLegs.Any(l => l.HeaderId == h.Id && l.AccountId == bank))
                .OrderByDescending(h => h.PostedAt).Select(h => h.Id).FirstAsync();
            bulkRows = await live.Where(h => db.TxnLegs.Any(l => l.HeaderId == h.Id && l.AccountId == bank))
                .OrderByDescending(h => h.PostedAt).Select(h => h.Id).Take(50).ToListAsync();
            trade = await db.TxnHeaders.AsNoTracking()
                .Where(h => h.LedgerId == id && h.Action == "buy" && !h.IsHidden && h.IsMergedInto == null && !h.IsRecurringTemplate
                    && db.TxnLegs.Any(l => l.HeaderId == h.Id && l.AccountId == seeded.BrokerageId))
                .OrderByDescending(h => h.PostedAt).Select(h => h.Id).FirstAsync();
            headers = await db.TxnHeaders.AsNoTracking().CountAsync(h => h.LedgerId == id);
        }
        Assert.Equal(50, bulkRows.Count);
        _output.WriteLine(string.Create(CultureInfo.InvariantCulture,
            $"balance-guard-cost {shape}: seed {seeded.Elapsed.TotalSeconds:F1}s ({headers:N0} headers)"));

        var appConnection = new NpgsqlConnectionStringBuilder(Db.AppConnectionString)
        {
            Options = $"-c statement_timeout={StatementTimeout}",
        }.ConnectionString;
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithConfig("Api:ConnectionString", appConnection);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={await ledger.IssueSessionCookieAsync()}");
        client.Timeout = TimeSpan.FromMinutes(5);
        var url = $"/api/ledgers/{id}/transactions";
        var inv = $"/api/ledgers/{id}/investment-transactions";

        // The stress seed runs this ledger's guards at the scope they declare, as the app
        // does (BalanceGuardBackstop.AtOwnScope).
        Assert.True(BalanceGuardBackstop.AtOwnScope.ContainsKey(id), "the stress ledger's guards would compare the whole ledger");
        var figures = new List<string>();
        {
            var n = 0;
            async Task TimeAsync(string name, Func<int, Task<HttpResponseMessage>> write)
            {
                var times = new List<double>();
                for (var i = 0; i <= Runs; i++)
                {
                    var watch = Stopwatch.StartNew();
                    using var response = await write(++n);
                    watch.Stop();
                    var body = await response.Content.ReadAsStringAsync();
                    Assert.True(response.IsSuccessStatusCode, $"{name}: {(int)response.StatusCode} {body[..Math.Min(body.Length, 400)]}");
                    if (i > 0) times.Add(watch.Elapsed.TotalMilliseconds);
                }
                times.Sort();
                var figure = string.Create(CultureInfo.InvariantCulture, $"{name} {times[times.Count / 2]:F0} ms");
                figures.Add(figure);
                _output.WriteLine($"balance-guard-cost {shape}: {figure}");
            }

            await TimeAsync("bank-edit (cells)", i => client.PatchAsJsonAsync($"{url}/{bankRow}", new { payee = $"cost-{i}" }));
            await TimeAsync("recon-status (cells)", i => client.PutAsJsonAsync($"{url}/{bankRow}/recon-status",
                new SetReconStatusRequest { Status = i % 2 == 0 ? "uncleared" : "cleared", AccountId = bank }));
            // An investment edit is wholesale: the trade as it stands, with a new memo.
            DateTime tradePostedAt;
            Coffer.Api.Db.Entities.TxnLegRow tradeHoldings;
            await using (var db = Db.NewDbContext())
            {
                tradePostedAt = (await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == trade)).PostedAt;
                tradeHoldings = await db.TxnLegs.AsNoTracking().SingleAsync(l => l.HeaderId == trade && l.SecurityId != null && l.Quantity != null);
            }
            await TimeAsync("investment-edit (cells)", i => client.PatchAsJsonAsync($"{inv}/{trade}", new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = seeded.BrokerageId, Action = "buy", SecurityId = tradeHoldings.SecurityId,
                Shares = tradeHoldings.Quantity, Price = tradeHoldings.UnitPrice, Amount = tradeHoldings.Amount,
                PostedAt = tradePostedAt, Memo = $"cost-{i}",
            }));
            await TimeAsync("bulk-recon-status 50 (whole account)", i => client.PostAsJsonAsync($"{url}/bulk-recon-status", new
            {
                selection = new { kind = "explicit", accountId = bank, headerIds = bulkRows },
                status = i % 2 == 0 ? "uncleared" : "cleared",
                accountId = bank,
            }));
            await TimeAsync("create (inserts)", i => client.PostAsJsonAsync(url, new CreateTransactionRequest
            {
                PostedAt = new DateTime(2026, 6, 10, 0, 0, 0, DateTimeKind.Utc),
                Payee = $"cost-create-{i}",
                SourceAccountId = bank,
                Postings = [new TransactionPosting { CounterpartyAccountId = StressLedger.CategoryId(id, 1), Amount = -1m - i }],
            }));
            // A large file import: one save of every row, under the guard's Inserts and the
            // touch interceptor, which must stay linear in the rows it saves.
            var importAccount = await ledger.AddBankAccountAsync("cost-import");
            var import = Stopwatch.StartNew();
            using (var content = new MultipartFormDataContent())
            {
                var body = new ByteArrayContent(Encoding.UTF8.GetBytes(Statement(ImportRows)));
                body.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");
                content.Add(body, "file", "statement.qfx");
                content.Add(new StringContent(importAccount.Id.ToString()), "accountId");
                content.Add(new StringContent("999999999:cost"), "providerAccountId");
                using var imported = await client.PostAsync($"/api/ledgers/{id}/ingest/ofx/import", content);
                var text = await imported.Content.ReadAsStringAsync();
                Assert.True(imported.IsSuccessStatusCode, $"import: {(int)imported.StatusCode} {text[..Math.Min(text.Length, 400)]}");
            }
            figures.Add(string.Create(CultureInfo.InvariantCulture,
                $"file-import {ImportRows} rows (inserts) {import.Elapsed.TotalMilliseconds:F0} ms (once)"));
        }
        _output.WriteLine($"balance-guard-cost {shape}: {string.Join("; ", figures)} (median of {Runs}, warm)");

        // The plans of the guard's two scope reads on the busiest account: every day of it
        // (a bulk writer's scope), and one day of it (a single-row writer's).
        await using (var db = Db.NewRequestDbContextAsUser(ledger.UserId))
        {
            var day = await db.TxnLegs.AsNoTracking().Where(l => l.AccountId == busiest)
                .Join(db.TxnHeaders, l => l.HeaderId, h => h.Id, (l, h) => h.PostedAt)
                .OrderByDescending(p => p).FirstAsync();
            foreach (var (name, sql) in new[]
                     {
                         ("whole account", PlanText(db, id, busiest, null)),
                         ("one day", PlanText(db, id, busiest, DateOnly.FromDateTime(day))),
                     })
                _output.WriteLine($"balance-guard-cost {shape} plan, {name}:\n{await ExplainAsync(appConnection, ledger.UserId, sql)}");
        }
    }

    /// <summary>The SQL the guard's reader sends for one account's legs, on every day
    /// (<c>FrameReader.AccountsAsync</c>) or one (<c>AccountDaysAsync</c>), with each
    /// parameter written in as the literal it was bound to.</summary>
    private static string PlanText(Coffer.Api.Db.AppDbContext db, Guid ledgerId, Guid accountId, DateOnly? day)
    {
        Guid[] accounts = [accountId];
        var text = FrameReader.Query(db, ledgerId, l => accounts.Contains(l.AccountId),
                day is { } d ? FrameReader.OnDays([d]) : h => true)
            .ToQueryString();
        var lines = text.Split('\n');
        var sql = string.Join('\n', lines.Where(l => !l.StartsWith("-- @", StringComparison.Ordinal)));
        foreach (var line in lines.Where(l => l.StartsWith("-- @", StringComparison.Ordinal)))
        {
            var m = System.Text.RegularExpressions.Regex.Match(line, @"^-- (@\w+)=(?:'(.*)'|(\{.*\}))(?: \(DbType = \w+\))?\s*$");
            Assert.True(m.Success, $"A parameter line the plan cannot read: {line}");
            // An array of ids prints as { 'a', 'b' }: an ARRAY of uuids.
            var literal = m.Groups[3].Success
                ? "ARRAY[" + string.Join(", ", System.Text.RegularExpressions.Regex.Matches(m.Groups[3].Value, "'([^']*)'").Select(x => $"'{x.Groups[1].Value}'::uuid")) + "]"
                : $"'{m.Groups[2].Value}'";
            sql = System.Text.RegularExpressions.Regex.Replace(sql, $@"{System.Text.RegularExpressions.Regex.Escape(m.Groups[1].Value)}\b", literal);
        }
        return sql;
    }

    private const int ImportRows = 2000;

    /// <summary>An OFX bank statement of <paramref name="rows"/> debits, one a day back from
    /// mid-2026, each with its own FITID.</summary>
    private static string Statement(int rows)
    {
        var lines = new StringBuilder();
        var day = new DateTime(2026, 6, 1, 0, 0, 0, DateTimeKind.Utc);
        for (var i = 0; i < rows; i++)
            lines.Append(CultureInfo.InvariantCulture,
                $"<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>{day.AddDays(-(i % 700)):yyyyMMdd}\n<TRNAMT>-{1 + i % 97}.{i % 100:D2}\n<FITID>COST-{i:D6}\n<NAME>PAYEE {i % 50}\n</STMTTRN>\n");
        return "OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\nENCODING:USASCII\n\n<OFX>\n<SIGNONMSGSRSV1>\n<SONRS>\n"
            + "<STATUS><CODE>0<SEVERITY>INFO</STATUS>\n<DTSERVER>20260601120000\n<LANGUAGE>ENG\n</SONRS>\n</SIGNONMSGSRSV1>\n"
            + "<BANKMSGSRSV1>\n<STMTTRNRS>\n<TRNUID>0\n<STATUS><CODE>0<SEVERITY>INFO</STATUS>\n<STMTRS>\n<CURDEF>USD\n"
            + "<BANKACCTFROM>\n<BANKID>999999999\n<ACCTID>cost\n<ACCTTYPE>CHECKING\n</BANKACCTFROM>\n<BANKTRANLIST>\n"
            + "<DTSTART>20240701\n<DTEND>20260601\n" + lines + "</BANKTRANLIST>\n</STMTRS>\n</STMTTRNRS>\n</BANKMSGSRSV1>\n</OFX>\n";
    }

    /// <summary>The plan, run as <c>coffer_app</c> for <paramref name="userId"/>, under the
    /// row-level security the app's own reads run under.</summary>
    private static async Task<string> ExplainAsync(string connectionString, Guid userId, string sql)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using (var user = new NpgsqlCommand("SELECT set_config('app.user_id', @u, false)", connection))
        {
            user.Parameters.AddWithValue("u", userId.ToString());
            await user.ExecuteScalarAsync();
        }
        await using var command = new NpgsqlCommand("EXPLAIN (ANALYZE, BUFFERS) " + sql, connection);
        await using var reader = await command.ExecuteReaderAsync();
        var text = new StringBuilder();
        while (await reader.ReadAsync()) text.AppendLine(reader.GetString(0));
        return text.ToString();
    }
}
