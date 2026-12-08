using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Domain.Investment;
using Coffer.Domain.Money;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// A transfer of shares in the shapes a transfer must handle, at every boundary magnitude
/// (engineering standards 5.2.1, <see cref="TransferShapes"/>): 1, 11 or 99 lots of
/// three-place counts at twelve-place prices, the exact cover, and the many-lot and
/// exact-cover shapes in a 0- and a 3-place currency, with a reinvestment the same day whose
/// lot is open right after them, seen from both registers. What the editor reads (the leg
/// read, the lot preview) and what the register shows are the exact count stored, as text
/// a JavaScript number reads exactly; the preview's lots and basis are what the save
/// stored; an untouched save from either register changes nothing (ADR-0119 D14). Every
/// ledger here is synthetic.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class TransferSharesBoundaryTests : DatabaseTest
{
    public TransferSharesBoundaryTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateTime FirstLot = new(2015, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime MovedOn = new(2026, 5, 15, 0, 0, 0, DateTimeKind.Utc);
    private const decimal ReinvestShares = 1.234m;

    private sealed record Rig(SyntheticLedger Ledger, HttpClient Client, ApiFactory Factory,
        Guid Source, Guid SourceHoldings, Guid Dest, Guid DestHoldings, Guid Security, Guid Transfer) : IAsyncDisposable
    {
        public string Api => $"/api/ledgers/{Ledger.LedgerId}";

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    /// <summary>The source's lots seeded oldest first, a week apart; the same day's
    /// reinvestment; then the transfer of every share of those lots, through the API.</summary>
    private async Task<Rig> RigAsync(TransferShapes.Shape shape)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source", currencyCode: shape.Currency);
        var dest = await ledger.AddInvestmentAccountAsync("Dest", currencyCode: shape.Currency);
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var dividends = await ledger.AddCategoryAsync("Dividends", kind: "income");
        var sourceHoldings = source.HoldingsAccountId!.Value;

        await ledger.AddHoldingAsync(sourceHoldings, security, quantity: 0m, costBasis: 0m);
        for (var i = 0; i < shape.Lots.Count; i++)
        {
            var (quantity, price) = shape.Lots[i];
            await ledger.AddInvestmentBuyAsync(source.Id, sourceHoldings, security, quantity, price, FirstLot.AddDays(7 * i));
        }
        await ledger.RecomputeHoldingsAsync();

        var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");

        async Task<Guid> PostAsync(CreateInvestmentTransactionRequest req)
        {
            var resp = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions", req);
            Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
        }

        // At the transfer's own instant: a transfer stands after every other event there,
        // so the reinvestment's lot is open when it leaves, the lot after its own.
        await PostAsync(new()
        {
            BrokerageAccountId = source.Id, Action = "dividend_reinvest", SecurityId = security,
            Shares = ReinvestShares, Price = shape.Lots[^1].UnitPrice, CategoryAccountId = dividends.Id, PostedAt = MovedOn,
        });
        var transfer = await PostAsync(new()
        {
            BrokerageAccountId = source.Id, Action = "transfer_shares", SecurityId = security, Shares = shape.Shares,
            TransferAccountId = dest.Id, PostedAt = MovedOn,
        });
        return new Rig(ledger, client, factory, source.Id, sourceHoldings, dest.Id, dest.HoldingsAccountId!.Value,
            security, transfer);
    }

    /// <summary>A figure as the reply's text: the decimal it names, which a double reads
    /// back as the same decimal (at most 15 significant digits), so the SPA's arithmetic
    /// starts from the figure stored.</summary>
    private static decimal Exact(JsonElement e)
    {
        var raw = e.GetRawText();
        var value = decimal.Parse(raw, CultureInfo.InvariantCulture);
        Assert.True(value == (decimal)double.Parse(raw, CultureInfo.InvariantCulture),
            $"{raw} is not read exactly by a JavaScript number");
        return value;
    }

    /// <summary>The transfer's holdings legs on one side: shares and amount.</summary>
    private async Task<List<(decimal Quantity, decimal Amount, decimal UnitPrice)>> SlicesAsync(Rig rig, Guid holdings)
    {
        await using var db = Db.NewDbContext();
        return (await db.TxnLegs.AsNoTracking()
                .Where(l => l.HeaderId == rig.Transfer && l.AccountId == holdings)
                .Select(l => new { Quantity = l.Quantity!.Value, l.Amount, UnitPrice = l.UnitPrice!.Value })
                .ToListAsync())
            .Select(l => (l.Quantity, l.Amount, l.UnitPrice))
            .ToList();
    }

    /// <summary>
    /// One rig per shape serves all three questions: building it (up to ninety-nine lots, the
    /// reinvestment and the transfer, through a booted host) is most of what a case costs,
    /// and the first two only read. The third saves the transfer untouched and shows nothing
    /// changed, so it runs last.
    /// </summary>
    [Theory]
    [MemberData(nameof(TransferShapes.Shapes), MemberType = typeof(TransferShapes))]
    public async Task A_saved_transfer_reads_exactly_in_the_preview_both_registers_and_an_untouched_save(TransferShapes.Shape shape)
    {
        await using var rig = await RigAsync(shape);
        await The_preview_of_a_saved_transfer_is_exactly_its_lots_and_the_basis_it_carried(rig, shape);
        await Both_registers_and_the_editor_read_the_exact_count_moved(rig, shape);
        await An_untouched_save_from_either_register_changes_nothing(rig, shape);
    }

    private async Task The_preview_of_a_saved_transfer_is_exactly_its_lots_and_the_basis_it_carried(Rig rig, TransferShapes.Shape shape)
    {
        // The editor's question for the saved transfer: the lots at its place, itself left out.
        var resp = await rig.Client.GetAsync(
            $"{rig.Api}/accounts/{rig.Source}/securities/{rig.Security}/lots"
            + $"?detail=true&transfer=true&as_of={Uri.EscapeDataString(MovedOn.ToString("O"))}&exclude_header_id={rig.Transfer}");
        var body = await resp.Content.ReadAsStringAsync();
        Assert.True(resp.StatusCode == HttpStatusCode.OK, body);
        using var doc = JsonDocument.Parse(body);
        Assert.False(doc.RootElement.GetProperty("mayDiffer").GetBoolean());
        var lots = doc.RootElement.GetProperty("lots").EnumerateArray()
            .Select(l => (Quantity: Exact(l.GetProperty("quantity")), UnitCost: Exact(l.GetProperty("unitCost"))))
            .ToList();

        // The shape's lots, oldest first, then the reinvestment's.
        Assert.Equal(shape.Lots.Count + 1, lots.Count);
        Assert.Equal(shape.Lots.Select(l => l.Quantity), lots.Take(shape.Lots.Count).Select(l => l.Quantity));
        Assert.Equal(ReinvestShares, lots[^1].Quantity);

        // The walk the preview runs: exactly the shape's lots cover the shares, no more and
        // no fewer, and nothing is short.
        var remaining = shape.Shares;
        var taken = 0;
        decimal basis = 0m;
        foreach (var lot in lots)
        {
            if (remaining <= 0m) break;
            var take = Math.Min(remaining, lot.Quantity);
            basis += CurrencyMinorUnits.RoundAwayFromZero(take * lot.UnitCost, shape.Currency);
            remaining -= take;
            taken++;
        }
        Assert.Equal(shape.Lots.Count, taken);
        Assert.Equal(0m, remaining);

        // What the preview shows carried is what the save carried, on both sides.
        var sourceSlices = await SlicesAsync(rig, rig.SourceHoldings);
        var destSlices = await SlicesAsync(rig, rig.DestHoldings);
        Assert.Equal(shape.Lots.Count, sourceSlices.Count);
        Assert.Equal(shape.Lots.Count, destSlices.Count);
        Assert.Equal(basis, -sourceSlices.Sum(s => s.Amount));
        Assert.Equal(basis, destSlices.Sum(s => s.Amount));
    }

    private async Task Both_registers_and_the_editor_read_the_exact_count_moved(Rig rig, TransferShapes.Shape shape)
    {
        var slices = await SlicesAsync(rig, rig.DestHoldings);
        var average = shape.Lots.Count == 1
            ? slices[0].UnitPrice
            : Math.Round(slices.Sum(s => s.Quantity * s.UnitPrice) / shape.Shares,
                InvestmentEventProjector.UnitPriceScale, MidpointRounding.AwayFromZero);

        foreach (var (register, sign) in new[] { (rig.Source, -1m), (rig.Dest, 1m) })
        {
            var resp = await rig.Client.GetAsync($"{rig.Api}/transactions?account_id={register}&limit=500");
            var body = await resp.Content.ReadAsStringAsync();
            Assert.True(resp.StatusCode == HttpStatusCode.OK, body);
            using var doc = JsonDocument.Parse(body);
            var row = doc.RootElement.GetProperty("entries").EnumerateArray()
                .Select(e => e.GetProperty("txn"))
                .Single(t => t.GetProperty("headerId").GetGuid() == rig.Transfer);
            Assert.Equal(sign * shape.Shares, Exact(row.GetProperty("quantity")));
            Assert.Equal(average, row.GetProperty("unitPrice").GetDecimal());
        }

        // The leg read the editor opens the transfer from: its arriving slices add up to
        // the count, each sent as text a JavaScript number reads exactly.
        var legs = await rig.Client.GetFromJsonAsync<JsonElement>($"{rig.Api}/transactions/{rig.Transfer}/legs");
        var arriving = legs.EnumerateArray()
            .Where(l => l.GetProperty("quantity").ValueKind == JsonValueKind.Number)
            .Select(l => Exact(l.GetProperty("quantity")))
            .Where(q => q > 0m)
            .ToList();
        Assert.Equal(shape.Lots.Count, arriving.Count);
        Assert.Equal(shape.Shares, arriving.Sum());
    }

    private async Task An_untouched_save_from_either_register_changes_nothing(Rig rig, TransferShapes.Shape shape)
    {
        var before = await StateAsync(rig);

        foreach (var register in new[] { rig.Source, rig.Dest })
        {
            // The body the editor sends for the transfer as it opened (validation.ts
            // draftToPatchRequest): the source to the destination, the exact count.
            var resp = await rig.Client.PatchAsJsonAsync(
                $"{rig.Api}/investment-transactions/{rig.Transfer}?account_id={register}",
                new Dictionary<string, object?>
                {
                    ["brokerageAccountId"] = rig.Source,
                    ["postedAt"] = MovedOn,
                    ["transactedAt"] = null,
                    ["action"] = "transfer_shares",
                    ["payee"] = null,
                    ["checkNumber"] = null,
                    ["securityId"] = rig.Security,
                    ["shares"] = shape.Shares,
                    ["price"] = null,
                    ["amount"] = null,
                    ["categoryAccountId"] = null,
                    ["transferAccountId"] = rig.Dest,
                    ["feeAccountId"] = null,
                    ["feeAmount"] = null,
                });
            Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());
            Assert.Equal(before, await StateAsync(rig));
        }
    }

    /// <summary>Everything a re-plan would change: the transfer's legs, every lot, every
    /// holding and every running balance of the ledger.</summary>
    private async Task<List<string>> StateAsync(Rig rig)
    {
        await using var db = Db.NewDbContext();
        var ledgerId = rig.Ledger.LedgerId;
        var legs = await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == rig.Transfer)
            .Select(l => new { l.Id, l.AccountId, l.PostingIndex, l.Amount, l.Quantity, l.UnitPrice, l.CarriedAcquiredAt, l.CarriedUnitCost })
            .ToListAsync();
        var lots = await db.Lots.AsNoTracking().Where(l => l.LedgerId == ledgerId)
            .Select(l => new { l.Id, l.LegId, l.HoldingId, l.Quantity, l.UnitCost, l.AcquiredAt, l.IsClosed })
            .ToListAsync();
        var holdings = await db.Holdings.AsNoTracking().Where(h => h.LedgerId == ledgerId)
            .Select(h => new { h.AccountId, h.SecurityId, h.Quantity, h.CostBasis })
            .ToListAsync();
        var running = await db.TxnHeaderAccountBalances.AsNoTracking().Where(b => b.LedgerId == ledgerId)
            .Select(b => new { b.HeaderId, b.AccountId, b.BalanceAfter, b.NetAmount })
            .ToListAsync();
        return
        [
            .. legs.Select(l => $"leg {l}").Order(StringComparer.Ordinal),
            .. lots.Select(l => $"lot {l}").Order(StringComparer.Ordinal),
            .. holdings.Select(h => $"holding {h}").Order(StringComparer.Ordinal),
            .. running.Select(b => $"running {b}").Order(StringComparer.Ordinal),
        ];
    }
}
