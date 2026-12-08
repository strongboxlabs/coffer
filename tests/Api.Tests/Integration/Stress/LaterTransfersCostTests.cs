using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit.Abstractions;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Guard;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Stress;

/// <summary>
/// What the later transfers' step costs the writers that judge the most transfers
/// (ADR-0119 D13): a long-lived position with a chain of transfers back and forth between two
/// brokerages, where a write at the start of the history re-plans every transfer after it.
/// On demand, in the Stress lane, never in the build.
/// </summary>
/// <remarks>
/// <para>The shape is the step's worst case, not a typical ledger: every transfer sits after
/// the write's place, and each one's arrival changes the next one's source, so the step
/// re-plans the whole chain. The figures are the time each write holds the ledger's write
/// lock (the request's time, which the lock bounds), against the lock's wait of half the
/// command timeout, and how many transfers the write re-planned.</para>
/// <para>Each write goes through the route the app uses, with the guard at the scope its
/// declaration asks for (<c>BalanceGuardBackstop.AtOwnScope</c>), so neither the suite's
/// whole-ledger backstop nor its Transfer lots backstop runs. Every statement runs under the
/// API's command timeout. <b>No timing assertion</b>; the figures are the output, and the
/// Transfer lots finding is asserted healthy after each write, or the timing means nothing.
/// Synthetic ledgers only.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class LaterTransfersCostTests : DatabaseTest
{
    private const string StatementTimeout = "30s";

    /// <summary>Buys on the first brokerage, one a day; every tenth with a fee.</summary>
    private const int Buys = 1200;

    /// <summary>Transfers, one a month after the buys, alternating between the brokerages.</summary>
    private const int Transfers = 60;

    /// <summary>The earliest buys the bulk delete removes.</summary>
    private const int Deleted = 1000;

    private readonly ITestOutputHelper _output;

    public LaterTransfersCostTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
        _output = output;
    }

    private static readonly DateTime Start = new(2015, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task The_writers_that_re_plan_a_whole_chain_print_what_the_step_costs()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var id = ledger.LedgerId;
        BalanceGuardBackstop.AtOwnScope[id] = true;
        var a = await ledger.AddInvestmentAccountAsync("First");
        var b = await ledger.AddInvestmentAccountAsync("Second");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var other = await ledger.AddSecurityAsync("Index Fund Admiral", "IDXA");
        var fees = await ledger.AddCategoryAsync("Commissions", kind: "expense");

        var appConnection = new NpgsqlConnectionStringBuilder(Db.AppConnectionString)
        {
            Options = $"-c statement_timeout={StatementTimeout}",
        }.ConnectionString;
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithConfig("Api:ConnectionString", appConnection);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={await ledger.IssueSessionCookieAsync()}");
        client.Timeout = TimeSpan.FromMinutes(10);
        var inv = $"/api/ledgers/{id}/investment-transactions";

        async Task<Guid> PostAsync(CreateInvestmentTransactionRequest req)
        {
            using var resp = await client.PostAsJsonAsync(inv, req);
            var text = await resp.Content.ReadAsStringAsync();
            Assert.True(resp.StatusCode == HttpStatusCode.Created, $"{(int)resp.StatusCode}: {text[..Math.Min(text.Length, 400)]}");
            return (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
        }

        // The history, oldest first, so no create has a later transfer to re-plan.
        var seed = Stopwatch.StartNew();
        var buys = new List<Guid>(Buys);
        for (var i = 0; i < Buys; i++)
            buys.Add(await PostAsync(new()
            {
                BrokerageAccountId = a.Id, Action = "buy", SecurityId = security, Shares = 1m, Price = 10m + i % 50,
                PostedAt = Start.AddDays(i), FeeAccountId = i % 10 == 0 ? fees.Id : null, FeeAmount = i % 10 == 0 ? 1m : null,
            }));
        await PostAsync(new()
        {
            BrokerageAccountId = a.Id, Action = "buy", SecurityId = other, Shares = 5m, Price = 1m, PostedAt = Start.AddDays(-30),
        });
        var firstMove = Start.AddDays(Buys + 1);
        for (var k = 0; k < Transfers; k++)
        {
            // Out of the first brokerage on even months, back from the second on odd ones:
            // each move back takes what the move before it brought.
            var (from, to) = k % 2 == 0 ? (a.Id, b.Id) : (b.Id, a.Id);
            await PostAsync(new()
            {
                BrokerageAccountId = from, Action = "transfer_shares", SecurityId = security, Shares = 5m,
                TransferAccountId = to, PostedAt = firstMove.AddMonths(k),
            });
        }
        _output.WriteLine(string.Create(CultureInfo.InvariantCulture,
            $"later-transfers-cost: seed {seed.Elapsed.TotalSeconds:F1}s ({Buys} buys, {Transfers} transfers in one chain)"));
        await AssertHealthyAsync(id, "the seed");

        var figures = new List<string>();
        async Task TimeAsync(string name, Func<Task<HttpResponseMessage>> write)
        {
            var before = await ArrivalsAsync(id);
            var watch = Stopwatch.StartNew();
            using var response = await write();
            watch.Stop();
            var body = await response.Content.ReadAsStringAsync();
            Assert.True(response.IsSuccessStatusCode, $"{name}: {(int)response.StatusCode} {body[..Math.Min(body.Length, 400)]}");
            await AssertHealthyAsync(id, name);
            var after = await ArrivalsAsync(id);
            var replanned = before.Count(t => !after.TryGetValue(t.Key, out var now) || now != t.Value);
            var figure = string.Create(CultureInfo.InvariantCulture,
                $"{name}: {watch.Elapsed.TotalMilliseconds:F0} ms, {replanned} of {before.Count} transfers re-planned");
            figures.Add(figure);
            _output.WriteLine($"later-transfers-cost: {figure}");
        }

        // A buy back-dated before the whole history: the investment create's worst case.
        await TimeAsync("create a buy before the history", () => client.PostAsJsonAsync(inv, new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = a.Id, Action = "buy", SecurityId = security, Shares = 3m, Price = 1m, PostedAt = Start.AddDays(-1),
        }));
        await TimeAsync("trade-commission switch", () => client.PatchAsJsonAsync(
            $"/api/ledgers/{id}/accounts/{a.Id}/trade-commission", new PatchAccountTradeCommissionRequest { Enabled = true }));
        await TimeAsync("security merge", async () =>
        {
            // Through the repository, as the merge tool calls it; answered as the route would.
            await using var context = Db.NewRequestDbContextAsUser(ledger.UserId);
            var outcome = await new Coffer.Api.Db.Repositories.SecuritiesRepository(context, TimeProvider.System)
                .MergeSecuritiesAsync(id, other, security, dryRun: false);
            Assert.Equal(Coffer.Api.Db.Repositories.SecuritiesRepository.MergeSecuritiesResult.Ok, outcome.Result);
            return new HttpResponseMessage(HttpStatusCode.OK);
        });
        await TimeAsync($"bulk delete of the {Deleted} earliest buys", () => client.PostAsJsonAsync(
            $"/api/ledgers/{id}/transactions/bulk-delete",
            new BulkDeleteRequest { Selection = new SelectionRequest { Kind = "explicit", AccountId = a.Id, HeaderIds = [.. buys.Take(Deleted)] } }));

        _output.WriteLine($"later-transfers-cost: {string.Join("; ", figures)} (once each, warm; the lock's wait is half the command timeout)");
    }

    /// <summary>Each live transfer's arriving slices, as text: what a re-plan changes.</summary>
    private async Task<Dictionary<Guid, string>> ArrivalsAsync(Guid ledgerId)
    {
        await using var db = Db.NewDbContext();
        var legs = await (
                from l in db.TxnLegs.AsNoTracking()
                join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                where h.LedgerId == ledgerId && h.Action == "transfer_shares" && !h.IsHidden && h.IsMergedInto == null
                      && l.Quantity > 0m
                select new { h.Id, Quantity = l.Quantity!.Value, l.Amount, l.CarriedAcquiredAt })
            .ToListAsync();
        return legs.GroupBy(l => l.Id).ToDictionary(g => g.Key, g => string.Join("|", g
            .Select(l => string.Create(CultureInfo.InvariantCulture, $"{l.Quantity}@{l.Amount}@{l.CarriedAcquiredAt:O}"))
            .Order(StringComparer.Ordinal)));
    }

    private async Task AssertHealthyAsync(Guid ledgerId, string after)
    {
        var finding = await BalanceEffects.TransferLotsAsync(Db, ledgerId);
        Assert.True(finding.Healthy, $"Transfer lots is not healthy after {after}: {finding.Mismatches.Count} listed");
        Assert.Equal(Transfers, finding.Checked);
    }
}
