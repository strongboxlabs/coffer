using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Errors;
using Coffer.Api.Mcp;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Integration.MarketSeries;
using Coffer.Api.Tests.Support;
using Coffer.Domain.Money;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// Shares moved between brokerages in different currencies convert each lot's basis at the
/// derived rate for its own acquisition day (ADR-0114 D13, ADR-0065): rounded once at the
/// destination's places, with the destination lot's unit cost that figure over its
/// quantity, and the move still realizes no gain. A lot with no rate refuses the whole
/// move with <c>rate-unavailable</c>, naming each missing stored leg and its day.
/// </summary>
/// <remarks>
/// Every trade, move and edit goes through the API on synthetic ledgers, and every rate is
/// typed through <c>POST /fx-rates</c>, the hand-entry path, so no stored rate is one the
/// API could not have written. A hand-entered day extends its pair's coverage to that day
/// (ADR-0114 D9), so each lot's day is covered by the latest rate typed.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class InKindTransferCurrencyTests : DatabaseTest
{
    public InKindTransferCurrencyTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private readonly MarketDataFake _fake = new(TimeProvider.System);

    private static DateOnly Today => DateOnly.FromDateTime(TimeProvider.System.GetUtcNow().UtcDateTime);

    // Every day is before the server's UTC today, so each reads its own day's rate.
    private static DateOnly FirstLotDay => Today.AddDays(-60);
    private static DateOnly SecondLotDay => Today.AddDays(-40);
    private static DateOnly EarlierMoveDay => Today.AddDays(-30);
    private static DateOnly MoveDay => Today.AddDays(-10);

    private const decimal FirstLotRate = 1.1m;
    private const decimal SecondLotRate = 1.25m;
    private const decimal EarlierMoveRate = 1.4m;

    private static DateTime At(DateOnly day) => day.ToDateTime(new TimeOnly(12, 0), DateTimeKind.Utc);

    private static string Iso(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private sealed class World : IAsyncDisposable
    {
        public required SyntheticLedger Ledger { get; init; }
        public required ApiFactory Factory { get; init; }
        public required HttpClient Client { get; init; }
        public required Guid Security { get; init; }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private async Task<World> WorldAsync(string reporting)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db, currencyCode: reporting);
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var factory = _fake.Install(new ApiFactory(Db).WithoutDevAuth());
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return new World { Ledger = ledger, Factory = factory, Client = client, Security = security };
    }

    private static async Task TypeRateAsync(World w, string from, string to, DateOnly day, decimal rate)
    {
        var response = await w.Client.PostAsJsonAsync(
            $"/api/ledgers/{w.Ledger.LedgerId}/fx-rates",
            new { fromCurrency = from, toCurrency = to, date = Iso(day), rate });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
    }

    /// <summary>The source's two lots' days at their own rates into the destination's
    /// currency, and a rate on the earlier move's day that no lot may read.</summary>
    private static async Task TypeLotRatesAsync(World w)
    {
        await TypeRateAsync(w, "EUR", "USD", FirstLotDay, FirstLotRate);
        await TypeRateAsync(w, "EUR", "USD", SecondLotDay, SecondLotRate);
        await TypeRateAsync(w, "EUR", "USD", EarlierMoveDay, EarlierMoveRate);
    }

    private static async Task<HttpResponseMessage> PostAsync(World w, CreateInvestmentTransactionRequest request) =>
        await w.Client.PostAsJsonAsync($"/api/ledgers/{w.Ledger.LedgerId}/investment-transactions", request);

    private static async Task<Guid> CreatedAsync(World w, CreateInvestmentTransactionRequest request)
    {
        var response = await PostAsync(w, request);
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
    }

    private static Task<Guid> BuyAsync(World w, AccountRow brokerage, decimal shares, decimal amount, DateOnly day) =>
        CreatedAsync(w, new()
        {
            BrokerageAccountId = brokerage.Id, Action = "buy", SecurityId = w.Security,
            Shares = shares, Price = amount / shares, Amount = amount, PostedAt = At(day),
        });

    private static CreateInvestmentTransactionRequest Move(World w, AccountRow from, AccountRow to, decimal shares, DateOnly day) =>
        new()
        {
            BrokerageAccountId = from.Id, Action = "transfer_shares", SecurityId = w.Security,
            Shares = shares, TransferAccountId = to.Id, PostedAt = At(day),
        };

    /// <summary>The figures of a test at one <see cref="Boundary.Position"/> (engineering
    /// standards 5.2.1): a count of the tests' shares is that many of one typical share at
    /// this magnitude (a seven-place fraction at the large one), and an amount scales with
    /// it, rounded at the brokerage currency's two places.</summary>
    private sealed record Units(Boundary.Position P)
    {
        private decimal U => P.Quantity / Boundary.Typical.Quantity;

        public decimal S(decimal k) => k * U;

        public decimal Money(decimal typical, string currency = "EUR") =>
            CurrencyMinorUnits.RoundAwayFromZero(typical * U, currency);

        /// <summary>A lot's per-share cost as a move carries it: the amount over the
        /// shares at the column's twelve places.</summary>
        public static decimal UnitCost(decimal amount, decimal shares) =>
            Math.Round(amount / shares, Boundary.QuantityScale, MidpointRounding.AwayFromZero);

        /// <summary>The basis a move takes from a lot of <paramref name="k"/> of the tests'
        /// shares bought for the amount named <paramref name="typical"/>: its shares at its
        /// carried cost, rounded at the source's places.</summary>
        public decimal Basis(decimal k, decimal typical) =>
            CurrencyMinorUnits.RoundAwayFromZero(S(k) * UnitCost(Money(typical), S(k)), "EUR");

        /// <summary>Each of <see cref="TwoLotsAsync"/>'s lots' basis at its own day's rate,
        /// rounded once at the destination's two places, half away from zero: its shares at
        /// its carried cost, converted unrounded.</summary>
        public decimal[] ConvertedLots =>
        [
            Math.Round(S(3m) * UnitCost(Money(100m), S(3m)) * FirstLotRate, 2, MidpointRounding.AwayFromZero),
            Math.Round(S(2m) * UnitCost(Money(50.01m), S(2m)) * SecondLotRate, 2, MidpointRounding.AwayFromZero),
        ];
    }

    /// <summary>Two lots in a brokerage in the source currency: three shares for a whole
    /// basis that does not divide by three, then two shares, on two days with different
    /// rates.</summary>
    private static async Task TwoLotsAsync(World w, AccountRow brokerage, Units u)
    {
        await BuyAsync(w, brokerage, u.S(3m), u.Money(100m), FirstLotDay);
        await BuyAsync(w, brokerage, u.S(2m), u.Money(50.01m), SecondLotDay);
    }

    private async Task<IReadOnlyList<TxnLegRow>> HoldingsLegsAsync(Guid holdingsAccountId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnLegs.AsNoTracking()
            .Where(l => l.AccountId == holdingsAccountId
                        && db.TxnHeaders.Any(h => h.Id == l.HeaderId && h.Action == "transfer_shares"))
            .OrderBy(l => l.Amount)
            .ToListAsync();
    }

    private async Task<IReadOnlyList<LotRow>> OpenLotsAsync(Guid holdingsAccountId, Guid security)
    {
        await using var db = Db.NewDbContext();
        return await db.Lots.AsNoTracking()
            .Where(l => !l.IsClosed && db.Holdings.Any(h =>
                h.Id == l.HoldingId && h.AccountId == holdingsAccountId && h.SecurityId == security))
            .OrderBy(l => l.AcquiredAt)
            .ToListAsync();
    }

    /// <summary>The destination's two moved legs are the two converted lots, and its lots
    /// keep their days with each unit cost the converted basis over its quantity.</summary>
    private async Task AssertConvertedAsync(World w, AccountRow dest, Units u)
    {
        var converted = u.ConvertedLots;
        var destHoldings = dest.HoldingsAccountId!.Value;
        var legs = await HoldingsLegsAsync(destHoldings);
        Assert.Equal(converted.Order(), legs.Select(l => l.Amount));
        if (u.P == Boundary.Typical)
            // The first lot's converted basis falls a hair under a whole 110 and the second
            // lot's lands past a cent by a fraction, each rounded once.
            Assert.Equal([110.00m, 62.51m], converted);

        var lots = await OpenLotsAsync(destHoldings, w.Security);
        Assert.Equal(2, lots.Count);
        Assert.Equal(At(FirstLotDay), lots[0].AcquiredAt);
        Assert.Equal(u.S(3m), lots[0].Quantity);
        Assert.Equal(Math.Round(converted[0] / u.S(3m), 10), Math.Round(lots[0].UnitCost, 10));
        Assert.Equal(At(SecondLotDay), lots[1].AcquiredAt);
        Assert.Equal(u.S(2m), lots[1].Quantity);
        Assert.Equal(Math.Round(converted[1] / u.S(2m), 10), Math.Round(lots[1].UnitCost, 10));

        await using var db = Db.NewDbContext();
        var holding = await db.Holdings.AsNoTracking()
            .SingleAsync(h => h.AccountId == destHoldings && h.SecurityId == w.Security);
        Assert.Equal(u.S(5m), holding.Quantity);
        Assert.Equal(converted.Sum(), holding.CostBasis);
    }

    private async Task AssertNoRealizedGainAsync(World w)
    {
        var realized = await new InvestmentReportingRepository(Db.NewDbContext(), TimeProvider.System)
            .RealizedGainsAsync(w.Ledger.LedgerId, null, null, null, null);
        Assert.Empty(realized.Rows);
    }

    /// <summary>A sale of <paramref name="k"/> of the tests' shares in
    /// <paramref name="brokerage"/>'s currency for the amount named
    /// <paramref name="typical"/>, or a buy for a positive <paramref name="k"/>.</summary>
    private static CreateInvestmentTransactionRequest Trade(World w, AccountRow brokerage, Units u, decimal k,
        decimal typical, DateOnly day)
    {
        var amount = u.Money(typical, brokerage.CurrencyCode);
        return new()
        {
            BrokerageAccountId = brokerage.Id, Action = k < 0m ? "sell" : "buy", SecurityId = w.Security,
            Shares = u.S(k), Price = amount / u.S(Math.Abs(k)), Amount = amount, PostedAt = At(day),
        };
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Each_lot_converts_at_its_own_acquisition_days_rate_with_no_realized_gain(Boundary.Position p)
    {
        var u = new Units(p);
        await using var w = await WorldAsync("USD");
        var source = await w.Ledger.AddInvestmentAccountAsync("Brokerage A", currencyCode: "EUR");
        var dest = await w.Ledger.AddInvestmentAccountAsync("Brokerage B", currencyCode: "USD");
        await TypeLotRatesAsync(w);
        await TwoLotsAsync(w, source, u);

        await CreatedAsync(w, Move(w, source, dest, u.S(5m), MoveDay));

        await AssertConvertedAsync(w, dest, u);
        // The source gives up each lot's own basis, in its own currency.
        var sourceLegs = await HoldingsLegsAsync(source.HoldingsAccountId!.Value);
        Assert.Equal(new[] { -u.Basis(3m, 100m), -u.Basis(2m, 50.01m) }, sourceLegs.Select(l => l.Amount));
        if (p == Boundary.Typical) Assert.Equal(new[] { -100m, -50.01m }, sourceLegs.Select(l => l.Amount));
        await AssertNoRealizedGainAsync(w);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_lot_that_came_in_by_an_earlier_move_converts_at_its_acquisition_day_not_the_moves(Boundary.Position p)
    {
        var u = new Units(p);
        await using var w = await WorldAsync("USD");
        var first = await w.Ledger.AddInvestmentAccountAsync("Brokerage A", currencyCode: "EUR");
        var second = await w.Ledger.AddInvestmentAccountAsync("Brokerage B", currencyCode: "EUR");
        var dest = await w.Ledger.AddInvestmentAccountAsync("Brokerage C", currencyCode: "USD");
        await TypeLotRatesAsync(w);
        await BuyAsync(w, first, u.S(3m), u.Money(100m), FirstLotDay);

        // In one currency, on a day that has a rate of its own: the lot keeps its day.
        await CreatedAsync(w, Move(w, first, second, u.S(3m), EarlierMoveDay));
        await CreatedAsync(w, Move(w, second, dest, u.S(3m), MoveDay));

        var legs = await HoldingsLegsAsync(dest.HoldingsAccountId!.Value);
        Assert.Equal(u.ConvertedLots[0], Assert.Single(legs).Amount);
        var lot = Assert.Single(await OpenLotsAsync(dest.HoldingsAccountId!.Value, w.Security));
        Assert.Equal(At(FirstLotDay), lot.AcquiredAt);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_edit_of_the_move_and_a_conversion_of_a_sell_and_buy_store_the_same_figures(Boundary.Position p)
    {
        var u = new Units(p);
        // The edit: a move of the first lot only, widened to both lots.
        await using (var w = await WorldAsync("USD"))
        {
            var source = await w.Ledger.AddInvestmentAccountAsync("Brokerage A", currencyCode: "EUR");
            var dest = await w.Ledger.AddInvestmentAccountAsync("Brokerage B", currencyCode: "USD");
            await TypeLotRatesAsync(w);
            await TwoLotsAsync(w, source, u);
            var moveId = await CreatedAsync(w, Move(w, source, dest, u.S(3m), MoveDay));

            var patch = await w.Client.SendAsync(new HttpRequestMessage(
                HttpMethod.Patch, $"/api/ledgers/{w.Ledger.LedgerId}/investment-transactions/{moveId}")
            {
                Content = JsonContent.Create(new PatchInvestmentTransactionRequest
                {
                    BrokerageAccountId = source.Id, Action = "transfer_shares", SecurityId = w.Security,
                    Shares = u.S(5m), TransferAccountId = dest.Id, PostedAt = At(MoveDay),
                }),
            });
            Assert.True(patch.IsSuccessStatusCode, await patch.Content.ReadAsStringAsync());

            await AssertConvertedAsync(w, dest, u);
            await AssertNoRealizedGainAsync(w);
        }

        // The conversion, through the MCP tool: a sell in the source and a buy in the
        // destination of the same shares on one day.
        await using (var w = await WorldAsync("USD"))
        {
            var source = await w.Ledger.AddInvestmentAccountAsync("Brokerage A", currencyCode: "EUR");
            var dest = await w.Ledger.AddInvestmentAccountAsync("Brokerage B", currencyCode: "USD");
            await TypeLotRatesAsync(w);
            await TwoLotsAsync(w, source, u);
            var sell = await CreatedAsync(w, Trade(w, source, u, -5m, 200m, MoveDay));
            var buy = await CreatedAsync(w, Trade(w, dest, u, 5m, 250m, MoveDay));

            // A conversion moves shares within one currency (ADR-0065 D4 amended): the fake
            // pair's cash could not be carried across, so a pair across currencies is refused,
            // and an in-kind move between them is entered as the transfer above.
            await using var db = Db.NewRequestDbContextAsUser(w.Ledger.UserId);
            var result = await McpWriteTools.ConvertInKindTransfer(
                McpTestGuard.Writable(), new InvestmentTransactionsRepository(db, TimeProvider.System), w.Ledger.LedgerId, sell, [buy]);
            Assert.Equal(InKindConversionRefusals.CurrencyDiffers, result.Refusal);
            await using var check = Db.NewDbContext();
            Assert.False(await check.TxnHeaders.AsNoTracking()
                .AnyAsync(h => h.LedgerId == w.Ledger.LedgerId && h.Action == "transfer_shares"));
        }
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_lot_with_no_rate_refuses_the_whole_move_naming_each_missing_stored_leg(Boundary.Position p)
    {
        // A cross through the reporting currency, so each lot reads two stored legs. The
        // source currency's leg is typed for the first lot's day only; the destination
        // currency's leg not at all.
        var u = new Units(p);
        await using var w = await WorldAsync("USD");
        var source = await w.Ledger.AddInvestmentAccountAsync("Brokerage A", currencyCode: "EUR");
        var dest = await w.Ledger.AddInvestmentAccountAsync("Brokerage B", currencyCode: "GBP");
        await TypeRateAsync(w, "EUR", "USD", FirstLotDay, FirstLotRate);
        await TwoLotsAsync(w, source, u);

        var response = await PostAsync(w, Move(w, source, dest, u.S(5m), MoveDay));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(BusinessError.Codes.RateUnavailable, doc.RootElement.GetProperty("code").GetString());
        var missing = doc.RootElement.GetProperty("rateUnavailable").EnumerateArray()
            .Select(e => (
                e.GetProperty("fromCurrency").GetString(),
                e.GetProperty("toCurrency").GetString(),
                e.GetProperty("date").GetString()))
            .ToList();
        Assert.Equal(
            new (string?, string?, string?)[]
            {
                ("GBP", "USD", Iso(FirstLotDay)),
                ("EUR", "USD", Iso(SecondLotDay)),
                ("GBP", "USD", Iso(SecondLotDay)),
            },
            missing);

        // Nothing was written: no move, and the source still holds both lots.
        await using (var db = Db.NewDbContext())
        {
            Assert.False(await db.TxnHeaders.AsNoTracking()
                .AnyAsync(h => h.LedgerId == w.Ledger.LedgerId && h.Action == "transfer_shares"));
        }
        Assert.Equal(2, (await OpenLotsAsync(source.HoldingsAccountId!.Value, w.Security)).Count);

        // The MCP conversion of the same move as a sell and a buy says so in its result.
        var sell = await CreatedAsync(w, Trade(w, source, u, -5m, 200m, MoveDay));
        var buy = await CreatedAsync(w, Trade(w, dest, u, 5m, 250m, MoveDay));
        // A conversion across currencies is refused before any rate is asked (ADR-0065 D4
        // amended).
        await using var mcpDb = Db.NewRequestDbContextAsUser(w.Ledger.UserId);
        var result = await McpWriteTools.ConvertInKindTransfer(
            McpTestGuard.Writable(), new InvestmentTransactionsRepository(mcpDb, TimeProvider.System), w.Ledger.LedgerId, sell, [buy]);
        Assert.False(result.Ok);
        Assert.Equal(InKindConversionRefusals.CurrencyDiffers, result.Refusal);
    }

    // The anchor: in one currency nothing converts, so no rate is needed and each lot's
    // basis and unit cost carry unchanged.
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_move_in_one_currency_with_no_rates_stored_carries_the_basis_unchanged(Boundary.Position p)
    {
        var u = new Units(p);
        await using var w = await WorldAsync("USD");
        var source = await w.Ledger.AddInvestmentAccountAsync("Brokerage A", currencyCode: "EUR");
        var dest = await w.Ledger.AddInvestmentAccountAsync("Brokerage B", currencyCode: "EUR");
        await TwoLotsAsync(w, source, u);
        var sourceLots = await OpenLotsAsync(source.HoldingsAccountId!.Value, w.Security);

        await CreatedAsync(w, Move(w, source, dest, u.S(5m), MoveDay));

        var legs = await HoldingsLegsAsync(dest.HoldingsAccountId!.Value);
        Assert.Equal(new[] { u.Basis(2m, 50.01m), u.Basis(3m, 100m) }, legs.Select(l => l.Amount));
        if (p == Boundary.Typical) Assert.Equal(new[] { 50.01m, 100m }, legs.Select(l => l.Amount));
        var lots = await OpenLotsAsync(dest.HoldingsAccountId!.Value, w.Security);
        Assert.Equal(sourceLots.Select(l => (l.AcquiredAt, l.Quantity, l.UnitCost)),
            lots.Select(l => (l.AcquiredAt, l.Quantity, l.UnitCost)));
        await AssertNoRealizedGainAsync(w);
    }

    // ---- A later transfer a write must re-plan, whose lot has no rate (ADR-0119 D13) ----

    /// <summary>A move of three shares across currencies that holds the first lot, whose day
    /// alone has a rate: anything that makes it take the second lot, whose day has none,
    /// leaves a re-plan its save cannot make.</summary>
    private sealed record LaterMove(World W, AccountRow Source, AccountRow Dest, Guid FirstLotBuy, Guid Move);

    private async Task<LaterMove> LaterMoveAsync(World w, Units u)
    {
        var source = await w.Ledger.AddInvestmentAccountAsync("Brokerage A", currencyCode: "EUR");
        var dest = await w.Ledger.AddInvestmentAccountAsync("Brokerage B", currencyCode: "USD");
        await TypeRateAsync(w, "EUR", "USD", FirstLotDay, FirstLotRate);
        var firstLot = await BuyAsync(w, source, u.S(3m), u.Money(100m), FirstLotDay);
        await BuyAsync(w, source, u.S(5m), u.Money(50m), SecondLotDay);
        var move = await CreatedAsync(w, Move(w, source, dest, u.S(3m), MoveDay));
        return new LaterMove(w, source, dest, firstLot, move);
    }

    /// <summary>The move's legs as they are stored, to show a refused write left them.</summary>
    private async Task<List<(Guid Account, decimal Amount, decimal? Quantity)>> MoveLegsAsync(Guid move)
    {
        await using var db = Db.NewDbContext();
        return (await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == move)
                .Select(l => new { l.AccountId, l.Amount, l.Quantity }).ToListAsync())
            .Select(l => (l.AccountId, l.Amount, l.Quantity))
            .OrderBy(l => l.AccountId).ThenBy(l => l.Amount).ToList();
    }

    private static async Task AssertRateUnavailableAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, body);
        using var doc = JsonDocument.Parse(body);
        Assert.Equal(BusinessError.Codes.RateUnavailable, doc.RootElement.GetProperty("code").GetString());
        Assert.Contains(doc.RootElement.GetProperty("rateUnavailable").EnumerateArray(),
            e => e.GetProperty("date").GetString() == Iso(SecondLotDay));
    }

    /// <summary>A writer with no rate answer of its own (a delete, an undo) is refused with
    /// the same code, the missing rates, and the later transfer that needs them (ADR-0119
    /// D13), never the guard's 500.</summary>
    private static async Task AssertRateUnavailableForAsync(HttpResponseMessage response, Guid transfer)
    {
        var body = await response.Content.ReadAsStringAsync();
        await AssertRateUnavailableAsync(response);
        using var doc = JsonDocument.Parse(body);
        Assert.Equal(transfer, doc.RootElement.GetProperty("transferHeaderId").GetGuid());
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_sale_before_a_later_move_whose_re_plan_has_no_rate_is_refused_with_that_reason_and_nothing_is_saved(Boundary.Position p)
    {
        var u = new Units(p);
        await using var w = await WorldAsync("USD");
        var m = await LaterMoveAsync(w, u);
        var legsBefore = await MoveLegsAsync(m.Move);

        // A sale of one share before the move leaves it two of the first lot and one of the
        // second, whose day has no rate: the sale is refused with the move's reason.
        var response = await PostAsync(w, new()
        {
            BrokerageAccountId = m.Source.Id, Action = "sell", SecurityId = w.Security,
            Shares = -u.S(1m), Price = u.Money(40m) / u.S(1m), Amount = u.Money(40m), PostedAt = At(EarlierMoveDay),
        });
        await AssertRateUnavailableAsync(response);

        await using var db = Db.NewDbContext();
        Assert.False(await db.TxnHeaders.AsNoTracking().AnyAsync(h => h.LedgerId == w.Ledger.LedgerId && h.Action == "sell"));
        Assert.Equal(legsBefore, await MoveLegsAsync(m.Move));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_edit_that_moves_a_sale_before_a_later_move_whose_re_plan_has_no_rate_is_refused_with_that_reason(Boundary.Position p)
    {
        var u = new Units(p);
        await using var w = await WorldAsync("USD");
        var m = await LaterMoveAsync(w, u);
        // After the move, the sale takes from the second lot and changes nothing it holds.
        var sale = await CreatedAsync(w, new()
        {
            BrokerageAccountId = m.Source.Id, Action = "sell", SecurityId = w.Security,
            Shares = -u.S(1m), Price = u.Money(40m) / u.S(1m), Amount = u.Money(40m), PostedAt = At(Today.AddDays(-5)),
        });
        var legsBefore = await MoveLegsAsync(m.Move);

        var response = await w.Client.PatchAsJsonAsync(
            $"/api/ledgers/{w.Ledger.LedgerId}/investment-transactions/{sale}?account_id={m.Source.Id}",
            new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = m.Source.Id, Action = "sell", SecurityId = w.Security,
                Shares = -u.S(1m), Price = u.Money(40m) / u.S(1m), Amount = u.Money(40m), PostedAt = At(EarlierMoveDay),
            });
        await AssertRateUnavailableAsync(response);

        await using var db = Db.NewDbContext();
        Assert.Equal(At(Today.AddDays(-5)), await db.TxnHeaders.AsNoTracking().Where(h => h.Id == sale).Select(h => h.PostedAt).SingleAsync());
        Assert.Equal(legsBefore, await MoveLegsAsync(m.Move));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_delete_whose_later_moves_re_plan_has_no_rate_is_refused_and_nothing_is_saved(Boundary.Position p)
    {
        var u = new Units(p);
        await using var w = await WorldAsync("USD");
        var m = await LaterMoveAsync(w, u);
        var legsBefore = await MoveLegsAsync(m.Move);

        // Without the first lot the move takes the second, whose day has no rate. A delete
        // is refused whole, naming the rate and the move.
        var response = await w.Client.DeleteAsync($"/api/ledgers/{w.Ledger.LedgerId}/investment-transactions/{m.FirstLotBuy}");
        await AssertRateUnavailableForAsync(response, m.Move);

        await using var db = Db.NewDbContext();
        Assert.True(await db.TxnHeaders.AsNoTracking().AnyAsync(h => h.Id == m.FirstLotBuy && !h.IsHidden));
        Assert.Equal(legsBefore, await MoveLegsAsync(m.Move));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_undo_whose_later_moves_re_plan_has_no_rate_is_refused_and_the_conversion_stays(Boundary.Position p)
    {
        var u = new Units(p);
        await using var w = await WorldAsync("USD");
        var first = await w.Ledger.AddInvestmentAccountAsync("Brokerage A", currencyCode: "EUR");
        var second = await w.Ledger.AddInvestmentAccountAsync("Brokerage B", currencyCode: "EUR");
        var third = await w.Ledger.AddInvestmentAccountAsync("Brokerage C", currencyCode: "USD");
        await TypeRateAsync(w, "EUR", "USD", FirstLotDay, FirstLotRate);
        await BuyAsync(w, first, u.S(3m), u.Money(100m), FirstLotDay);
        // A sale, its cash moved across, and a buy of the same shares on one day: converted,
        // the second brokerage holds the first lot, whose day has a rate.
        var sell = await CreatedAsync(w, new()
        {
            BrokerageAccountId = first.Id, Action = "sell", SecurityId = w.Security,
            Shares = -u.S(3m), Price = u.Money(150m) / u.S(3m), Amount = u.Money(150m), PostedAt = At(SecondLotDay),
        });
        await CreatedAsync(w, new()
        {
            BrokerageAccountId = first.Id, Action = "transfer", TransferAccountId = second.Id,
            Amount = -u.Money(150m), PostedAt = At(SecondLotDay),
        });
        var buy = await BuyAsync(w, second, u.S(3m), u.Money(150m), SecondLotDay);
        var converted = await InKindConvert.ConvertAsync(Db, w.Ledger, sell, buy);
        Assert.True(converted.Ok, converted.RefusalDetail);

        // A later move into the third brokerage's currency takes that lot.
        var move = await CreatedAsync(w, Move(w, second, third, u.S(3m), MoveDay));
        var legsBefore = await MoveLegsAsync(move);

        // Undone, the buy is the second brokerage's lot again, bought on a day with no rate:
        // the move cannot be re-planned onto it, so the undo is refused whole.
        var response = await w.Client.DeleteAsync(
            $"/api/ledgers/{w.Ledger.LedgerId}/investment-transactions/{converted.TransferHeaderId}");
        await AssertRateUnavailableForAsync(response, move);

        await using var db = Db.NewDbContext();
        Assert.True(await db.InKindConversions.AsNoTracking().AnyAsync(c => c.TransferHeaderId == converted.TransferHeaderId));
        Assert.True(await db.TxnHeaders.AsNoTracking().Where(h => h.Id == sell || h.Id == buy).AllAsync(h => h.IsHidden));
        Assert.Equal(legsBefore, await MoveLegsAsync(move));
    }
}
