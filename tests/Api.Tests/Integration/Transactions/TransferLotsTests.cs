using System.Net;
using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Domain.Money;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// A lot moved in kind keeps its purchase date and its cost (ADR-0065 D2, migration
/// 309), a transfer of shares is planned from the lots its source held where it stands
/// (ADR-0065 D3), and the Transfer lots finding lists one that is not, and its repair
/// re-plans it. Every ledger here is synthetic.
/// </summary>
/// <remarks>
/// Every case runs at each <see cref="Boundary"/> magnitude (engineering standards 5.2.1).
/// A test names its counts in units of <see cref="Rig.U"/>: one share at
/// <see cref="Boundary.Typical"/>, a seven-place fraction at
/// <see cref="Boundary.LargeFractional"/>, where every lot's cost then carries twelve
/// places. A lot is named by its purchase date, and its cost is the one the buy stored
/// (<see cref="CostsAsync"/>); a figure built from costs is rounded where the server
/// rounds it: a transfer's basis per lot at the currency's places, a sale's cost once, a
/// holding's basis at the column's four.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class TransferLotsTests : DatabaseTest
{
    public TransferLotsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private sealed record Rig(SyntheticLedger Ledger, HttpClient Client, ApiFactory Factory,
        Guid Source, Guid SourceHoldings, Guid Dest, Guid DestHoldings, Guid Security, Boundary.Position P) : IAsyncDisposable
    {
        /// <summary>One of the tests' shares at this magnitude.</summary>
        public decimal U => P.Quantity / Boundary.Typical.Quantity;

        /// <summary><paramref name="k"/> of the tests' shares as stored.</summary>
        public decimal S(decimal k) => k * U;

        public async Task<Guid> PostAsync(CreateInvestmentTransactionRequest req)
        {
            var resp = await Client.PostAsJsonAsync($"/api/ledgers/{Ledger.LedgerId}/investment-transactions", req);
            Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
        }

        /// <summary>The price a test names as <paramref name="k"/>: that figure with twelve
        /// places more, so no buy's amount and no lot's cost is round.</summary>
        public static decimal Px(decimal k) => k + 0.123456789012m;

        /// <summary>A buy of <paramref name="shares"/> of the tests' shares at
        /// <see cref="Px"/>(<paramref name="price"/>).</summary>
        public Task<Guid> BuyAsync(Guid brokerage, decimal shares, decimal price, DateTime at) =>
            BuyAtAsync(brokerage, shares, Px(price), at);

        /// <summary>A buy at exactly <paramref name="price"/>, for a test that chooses it.</summary>
        public Task<Guid> BuyAtAsync(Guid brokerage, decimal shares, decimal price, DateTime at) =>
            PostAsync(new() { BrokerageAccountId = brokerage, Action = "buy", SecurityId = Security, Shares = S(shares), Price = price, PostedAt = at });

        /// <summary>A sale of <paramref name="shares"/> of the tests' shares at
        /// <see cref="Px"/>(<paramref name="price"/>).</summary>
        public Task<Guid> SellAsync(Guid brokerage, decimal shares, decimal price, DateTime at) =>
            PostAsync(new() { BrokerageAccountId = brokerage, Action = "sell", SecurityId = Security, Shares = -S(shares), Price = Px(price), PostedAt = at });

        public Task<Guid> MoveAsync(decimal shares, DateTime at) =>
            PostAsync(new() { BrokerageAccountId = Source, Action = "transfer_shares", SecurityId = Security, Shares = S(shares), TransferAccountId = Dest, PostedAt = at });

        /// <summary>The editor's lot preview for a transfer of shares leaving the source at
        /// <paramref name="at"/>, as the editor asks it: <paramref name="editing"/> is the
        /// transfer being edited, null for a new one.</summary>
        public async Task<OpenLotsDto> PreviewAsync(DateTime at, Guid? editing)
        {
            var url = $"/api/ledgers/{Ledger.LedgerId}/accounts/{Source}/securities/{Security}/lots"
                + $"?as_of={Uri.EscapeDataString(at.ToString("O"))}&transfer=true&detail=true"
                + (editing is { } id ? $"&exclude_header_id={id}" : "");
            var resp = await Client.GetAsync(url);
            Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<OpenLotsDto>())!;
        }

        /// <summary>The editor's lot preview for a sale on the source at
        /// <paramref name="at"/>: <paramref name="editing"/> is the sale being edited, null
        /// for a new one.</summary>
        public async Task<OpenLotsDto> SalePreviewAsync(DateTime at, Guid? editing)
        {
            var url = $"/api/ledgers/{Ledger.LedgerId}/accounts/{Source}/securities/{Security}/lots"
                + $"?as_of={Uri.EscapeDataString(at.ToString("O"))}&detail=true"
                + (editing is { } id ? $"&exclude_header_id={id}" : "");
            var resp = await Client.GetAsync(url);
            Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<OpenLotsDto>())!;
        }

        /// <summary>A move of shares from the source to the destination saved through the
        /// create writer with the header id given, as a request's context saves it: the one
        /// way to give a new transfer a known place among the transfers at its instant.</summary>
        public async Task<Guid> MoveWithIdAsync(TestDatabase db, Guid id, decimal shares, DateTime at)
        {
            await using var context = db.NewRequestDbContextAsUser(Ledger.UserId);
            var made = await new InvestmentTransactionsRepository(context, TimeProvider.System).CreateAsync(
                Ledger.LedgerId,
                new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = Source, Action = "transfer_shares", SecurityId = Security,
                    Shares = S(shares), TransferAccountId = Dest, PostedAt = at,
                },
                headerIdOverride: id);
            Assert.Null(made.Failure);
            return made.HeaderId;
        }

        /// <summary>The move <paramref name="move"/> edited through the endpoint to leave
        /// on <paramref name="at"/>, every other field as it was.</summary>
        public async Task RedateMoveAsync(Guid move, decimal shares, DateTime at)
        {
            var resp = await Client.PatchAsJsonAsync(
                $"/api/ledgers/{Ledger.LedgerId}/investment-transactions/{move}?account_id={Source}",
                new PatchInvestmentTransactionRequest
                {
                    BrokerageAccountId = Source, Action = "transfer_shares", SecurityId = Security,
                    Shares = S(shares), TransferAccountId = Dest, PostedAt = at,
                });
            Assert.True(resp.IsSuccessStatusCode, await resp.Content.ReadAsStringAsync());
        }

        public async Task DeleteAsync(Guid header)
        {
            var resp = await Client.DeleteAsync($"/api/ledgers/{Ledger.LedgerId}/investment-transactions/{header}");
            Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());
        }

        /// <summary><paramref name="header"/> re-dated to <paramref name="at"/> by a bare save
        /// under a fixture's guard, which re-plans no later transfer: the state a writer that
        /// skipped the step (every bulk writer before FU-114) left for the finding, which no
        /// writer of this release leaves (ADR-0119 D13).</summary>
        public async Task RedateWithoutReplanAsync(TestDatabase db, Guid header, DateTime at)
        {
            await using var context = db.NewServiceFactory().Create();
            var row = await context.TxnHeaders.SingleAsync(h => h.Id == header);
            row.PostedAt = at;
            await context.SaveUncheckedUnderGuardAsync(Ledger.LedgerId,
                "a row re-dated by a write that re-plans no later transfer, which leaves one out of step for the finding");
        }

        /// <summary>The investment row <paramref name="header"/> edited through the endpoint
        /// to <paramref name="body"/>, from the register of <paramref name="register"/>.</summary>
        public async Task PatchAsync(Guid header, Guid register, PatchInvestmentTransactionRequest body)
        {
            var resp = await Client.PatchAsJsonAsync(
                $"/api/ledgers/{Ledger.LedgerId}/investment-transactions/{header}?account_id={register}", body);
            Assert.True(resp.IsSuccessStatusCode, await resp.Content.ReadAsStringAsync());
        }

        /// <summary>The Transfer lots repair as the app asks it, through the endpoint.</summary>
        public async Task<ProjectionRepairResult> RepairTransferLotsAsync()
        {
            var resp = await Client.PostAsync(
                $"/api/ledgers/{Ledger.LedgerId}/balances/consistency/{ConsistencyProjections.TransferLots}/repair", content: null);
            Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<ProjectionRepairResult>())!;
        }

        /// <summary>A preview's taken lots in the tests' units, with their purchase dates.</summary>
        public List<(decimal Shares, DateTime AcquiredAt)> InUnits(
            IEnumerable<(decimal Quantity, DateTime AcquiredAt, decimal UnitCost)> taken) =>
            [.. taken.Select(t => (t.Quantity / U, t.AcquiredAt))];

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private async Task<Rig> RigAsync(Boundary.Position p)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return new Rig(ledger, client, factory, source.Id, source.HoldingsAccountId!.Value,
            dest.Id, dest.HoldingsAccountId!.Value, security, p);
    }

    /// <summary>The unit cost of the lot bought on each purchase date: one cost per date,
    /// wherever its shares have moved since.</summary>
    private async Task<Dictionary<DateTime, decimal>> CostsAsync(Rig rig)
    {
        await using var db = Db.NewDbContext();
        var lots = await db.Lots.AsNoTracking().Where(l => l.LedgerId == rig.Ledger.LedgerId)
            .Select(l => new { l.AcquiredAt, l.UnitCost })
            .ToListAsync();
        return lots.GroupBy(l => DateTime.SpecifyKind(l.AcquiredAt, DateTimeKind.Utc))
            .ToDictionary(g => g.Key, g => Assert.Single(g.Select(l => l.UnitCost).Distinct()));
    }

    /// <summary>Each lot bought on the source by purchase date: the amount it cost and the
    /// shares it bought, its exact cost per share being the one over the other.</summary>
    private async Task<Dictionary<DateTime, (decimal Amount, decimal Shares)>> BoughtAsync(Rig rig)
    {
        await using var db = Db.NewDbContext();
        var legs = await (
                from l in db.TxnLegs.AsNoTracking()
                join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                where l.AccountId == rig.SourceHoldings && l.Quantity > 0m && h.Action == "buy"
                select new { h.PostedAt, l.Amount, Quantity = l.Quantity!.Value })
            .ToListAsync();
        return legs.ToDictionary(l => DateTime.SpecifyKind(l.PostedAt, DateTimeKind.Utc), l => (l.Amount, l.Quantity));
    }

    /// <summary>A sale's cost basis of lots bought on the source: the EXACT cost of each
    /// take, its shares times the lot's amount over its shares (multiplied first, so a cost
    /// on half a minor unit is that half), summed and rounded once half away from zero.</summary>
    private static decimal SaleCost(Rig rig, Dictionary<DateTime, (decimal Amount, decimal Shares)> bought,
        params (decimal Shares, DateTime AcquiredAt)[] lots) =>
        CurrencyMinorUnits.RoundAwayFromZero(
            lots.Sum(l => rig.S(l.Shares) * bought[l.AcquiredAt].Amount / bought[l.AcquiredAt].Shares), "USD");

    /// <summary>
    /// The arriving legs' carried lots of one transfer: shares in the tests' units and
    /// purchase instant, ordered by purchase instant. Each carries the cost its lot was
    /// bought at, exactly, and shares that are a whole number of the tests' units.
    /// </summary>
    private async Task<List<(decimal Shares, DateTime AcquiredAt)>> CarriedAsync(Rig rig, Guid transferId)
    {
        var costs = await CostsAsync(rig);
        await using var db = Db.NewDbContext();
        var carried = (await db.TxnLegs.AsNoTracking()
                .Where(l => l.HeaderId == transferId && l.Quantity > 0m)
                .Select(l => new { Quantity = l.Quantity!.Value, l.CarriedAcquiredAt, l.CarriedUnitCost })
                .ToListAsync())
            .Select(l => (l.Quantity, AcquiredAt: DateTime.SpecifyKind(l.CarriedAcquiredAt!.Value, DateTimeKind.Utc), UnitCost: l.CarriedUnitCost!.Value))
            .ToList();
        foreach (var c in carried)
        {
            Assert.Equal(costs[c.AcquiredAt], c.UnitCost);
            Assert.Equal(rig.S(c.Quantity / rig.U), c.Quantity);
        }
        return [.. carried.Select(c => (c.Quantity / rig.U, c.AcquiredAt)).OrderBy(l => l.AcquiredAt).ThenBy(l => l.Item1)];
    }

    /// <summary>A transfer's basis of the lots given, in the tests' units: each lot's
    /// shares at its cost, rounded at the currency's places, summed.</summary>
    private static decimal CarriedBasis(Rig rig, Dictionary<DateTime, decimal> costs, params (decimal Shares, DateTime AcquiredAt)[] lots) =>
        lots.Sum(l => CurrencyMinorUnits.RoundAwayFromZero(rig.S(l.Shares) * costs[l.AcquiredAt], "USD"));

    /// <summary>A sale's cost basis of lots moved in kind: their shares at their carried
    /// costs (<see cref="CostsAsync"/>), whose products are exact, rounded once.</summary>
    private static decimal SaleCost(Rig rig, Dictionary<DateTime, decimal> costs, params (decimal Shares, DateTime AcquiredAt)[] lots) =>
        CurrencyMinorUnits.RoundAwayFromZero(lots.Sum(l => rig.S(l.Shares) * costs[l.AcquiredAt]), "USD");

    /// <summary>A holding's basis of the lots given, at the column's four places.</summary>
    private static decimal HoldingBasis(Rig rig, Dictionary<DateTime, decimal> costs, params (decimal Shares, DateTime AcquiredAt)[] lots) =>
        Math.Round(lots.Sum(l => rig.S(l.Shares) * costs[l.AcquiredAt]), 4, MidpointRounding.AwayFromZero);

    /// <summary>A holding's shares in the tests' units, and its basis.</summary>
    private async Task<(decimal Shares, decimal CostBasis)> HoldingAsync(Rig rig, Guid holdingsAccount)
    {
        await using var db = Db.NewDbContext();
        var h = await db.Holdings.AsNoTracking().SingleAsync(h => h.AccountId == holdingsAccount);
        return (h.Quantity / rig.U, h.CostBasis);
    }

    private LedgerConsistencyRepository Consistency(AppDbContext db) =>
        new(db, new RegisterRepository(db, TimeProvider.System), new HoldingsRecomputeService(db), TimeProvider.System);

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_moved_lot_is_sold_before_a_lot_bought_later_and_counts_its_holding_period_from_its_purchase(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        // The source buys in 2020; the destination buys its own lot in 2023, dearer; the
        // 2020 lot moves in kind in mid-2024; the destination sells ten shares a month later.
        await rig.BuyAsync(rig.Source, 10m, 100m, Utc(2020, 1, 1));
        await rig.BuyAsync(rig.Dest, 10m, 300m, Utc(2023, 1, 1));
        await rig.MoveAsync(10m, Utc(2024, 6, 1));
        await rig.SellAsync(rig.Dest, 10m, 400m, Utc(2024, 7, 1));
        var costs = await CostsAsync(rig);
        var proceeds = CurrencyMinorUnits.RoundAwayFromZero(rig.S(10m) * Rig.Px(400m), "USD");

        await using var db = Db.NewDbContext();
        var gain = await db.RealizedGains.AsNoTracking().SingleAsync(g => g.AccountId == rig.DestHoldings);
        // FIFO by purchase date: the 2020 lot goes first, though it arrived after the 2023
        // one, and the sale is long term, counted from 2020, not from the move.
        var cost = SaleCost(rig, costs, (10m, Utc(2020, 1, 1)));
        Assert.Equal(cost, gain.CostBasisSold);
        Assert.Equal(proceeds - cost, gain.RealizedGain);
        Assert.Equal(cost, gain.CostBasisSoldLt);
        Assert.Equal(proceeds - cost, gain.RealizedGainLt);
        // Ten shares at a twelve-place cost bought, and ten at a higher twelve-place price sold,
        // each basis rounded to cents.
        if (p == Boundary.Typical) Assert.Equal((1001.23m, 3000.00m), (gain.CostBasisSold, gain.RealizedGain));

        var open = await db.Lots.AsNoTracking()
            .Where(l => !l.IsClosed && db.Holdings.Any(h => h.Id == l.HoldingId && h.AccountId == rig.DestHoldings))
            .Select(l => new { l.Quantity, l.UnitCost, l.AcquiredAt })
            .SingleAsync();
        Assert.Equal((rig.S(10m), costs[Utc(2023, 1, 1)], Utc(2023, 1, 1)), (open.Quantity, open.UnitCost, open.AcquiredAt));
    }

    /// <summary>
    /// The shapes a transfer must handle (<see cref="TransferShapes"/>): a transfer of every share
    /// of 1, 11 or 99 three-place lots at twelve-place prices carries each lot at its own
    /// purchase date and cost, and a later sale at the destination takes them in that order.
    /// </summary>
    [Theory]
    [MemberData(nameof(TransferShapes.LotShapes), MemberType = typeof(TransferShapes))]
    public async Task A_transfer_of_a_real_shape_carries_each_lot_and_a_later_sale_takes_them_in_order(TransferShapes.Shape shape)
    {
        // The tests' unit is one share: the shape's counts are the counts stored.
        await using var rig = await RigAsync(Boundary.Typical);
        var first = Utc(2015, 1, 1);
        await rig.Ledger.AddHoldingAsync(rig.SourceHoldings, rig.Security, quantity: 0m, costBasis: 0m);
        for (var i = 0; i < shape.Lots.Count; i++)
        {
            var (quantity, price) = shape.Lots[i];
            await rig.Ledger.AddInvestmentBuyAsync(rig.Source, rig.SourceHoldings, rig.Security, quantity, price, first.AddDays(7 * i));
        }
        await rig.Ledger.RecomputeHoldingsAsync();
        var lots = shape.Lots.Select((l, i) => (l.Quantity, AcquiredAt: first.AddDays(7 * i))).ToArray();

        var move = await rig.MoveAsync(shape.Shares, Utc(2026, 5, 15));
        Assert.Equal(lots, await CarriedAsync(rig, move));
        var costs = await CostsAsync(rig);
        Assert.Equal((shape.Shares, HoldingBasis(rig, costs, lots)), await HoldingAsync(rig, rig.DestHoldings));
        Assert.Equal((0m, 0m), await HoldingAsync(rig, rig.SourceHoldings));

        // A sale at the destination of all but half the last lot takes every other lot whole,
        // oldest first, then half the last, its cost rounded once.
        var last = lots[^1];
        var sold = shape.Shares - last.Quantity / 2m;
        await rig.SellAsync(rig.Dest, sold, 40m, Utc(2026, 6, 1));
        await using (var db = Db.NewDbContext())
        {
            var gain = await db.RealizedGains.AsNoTracking().SingleAsync(g => g.AccountId == rig.DestHoldings);
            Assert.Equal(SaleCost(rig, costs, [.. lots[..^1], (last.Quantity / 2m, last.AcquiredAt)]), gain.CostBasisSold);
        }
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_basis_a_move_takes_from_the_source_is_the_basis_the_destination_holds(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        // Three shares for a round total: a unit cost that repeats. One share moves.
        await rig.BuyAtAsync(rig.Source, 3m, 33.333333m, Utc(2020, 1, 1));
        var move = await rig.MoveAsync(1m, Utc(2021, 1, 1));
        var costs = await CostsAsync(rig);

        Assert.Equal([(1m, Utc(2020, 1, 1))], await CarriedAsync(rig, move));
        if (p == Boundary.Typical) Assert.Equal(33.333333333333m, costs[Utc(2020, 1, 1)]);

        var source = await HoldingAsync(rig, rig.SourceHoldings);
        var dest = await HoldingAsync(rig, rig.DestHoldings);
        // The destination opens the lot at the source lot's own cost, not the leg's
        // amount over its shares, so nothing is made or lost by the move beyond the last
        // of the column's four places.
        Assert.Equal(HoldingBasis(rig, costs, (1m, Utc(2020, 1, 1))), dest.CostBasis);
        Assert.Equal(HoldingBasis(rig, costs, (2m, Utc(2020, 1, 1))), source.CostBasis);
        var whole = HoldingBasis(rig, costs, (3m, Utc(2020, 1, 1)));
        Assert.InRange(source.CostBasis + dest.CostBasis - whole, -0.0001m, 0.0001m);
        if (p == Boundary.Typical) Assert.Equal((33.3333m, 66.6667m, 100.0000m), (dest.CostBasis, source.CostBasis, whole));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_transfer_entered_before_a_later_one_takes_the_lots_held_on_its_own_date_and_re_plans_the_later_one(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        // The 2022 move is entered first and takes the 2019 lot.
        var later = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, later));

        // A 2020 move entered afterwards takes what the source held in 2020: half the 2019
        // lot. Planned from today's lots it would take the 2021 lot, bought after it.
        var earlier = await rig.MoveAsync(5m, Utc(2020, 1, 1));
        Assert.Equal([(5m, Utc(2019, 1, 1))], await CarriedAsync(rig, earlier));

        // The 2022 move now stands after lots the 2020 one moved first: the save re-planned
        // it onto what is left, rather than leaving it for the finding.
        Assert.Equal([(5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))], await CarriedAsync(rig, later));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);

        // No cash moved and no share count changed: the source holds the rest of the 2021
        // lot, the destination fifteen shares at the cost of what it holds.
        var costs = await CostsAsync(rig);
        Assert.Equal((15m, HoldingBasis(rig, costs, (10m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1)))),
            await HoldingAsync(rig, rig.DestHoldings));
        Assert.Equal((5m, HoldingBasis(rig, costs, (5m, Utc(2021, 1, 1)))), await HoldingAsync(rig, rig.SourceHoldings));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_finding_lists_a_transfer_left_out_of_step_and_its_repair_re_plans_it(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        // A 2020 sale takes half the 2019 lot; the 2022 move the other half and half the
        // 2021 lot.
        var sale = await rig.SellAsync(rig.Source, 5m, 30m, Utc(2020, 1, 1));
        var move = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))], await CarriedAsync(rig, move));
        var costs = await CostsAsync(rig);

        // The sale moved past the move by a write that re-plans nothing: the move should now
        // hold the whole 2019 lot. The finding lists it, and only it.
        await rig.RedateWithoutReplanAsync(Db, sale, Utc(2023, 1, 1));
        var before = await TransferLotsFindingAsync(rig);
        Assert.False(before.Healthy);
        var finding = Assert.Single(before.Mismatches);
        Assert.Equal(move, finding.HeaderId);
        Assert.Equal(rig.Source, finding.AccountId);
        Assert.Equal(CarriedBasis(rig, costs, (5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))), finding.Stored);
        Assert.Equal(CarriedBasis(rig, costs, (10m, Utc(2019, 1, 1))), finding.Expected);
        // Lots of 10 at two three-place prices: 5 of each carried is each half rounded to
        // cents and added; the expected figure is the whole 2019 lot's basis.
        if (p == Boundary.Typical) Assert.Equal((151.24m, 101.23m), (finding.Stored, finding.Expected));

        // Held to the whole ledger: no cash and no share count moves anywhere.
        var repaired = await BalanceEffects.AssertBalanceEffectAsync(rig.Ledger.LedgerId,
            Coffer.Api.Db.Guard.BalanceWriter.TransferReplan, rig.RepairTransferLotsAsync);
        Assert.True(repaired.ProjectionAfter().Healthy);
        Assert.True(repaired.After!.Healthy, string.Join("; ", repaired.After.Projections
            .Where(x => !x.Healthy).SelectMany(x => x.Mismatches.Select(m => $"{x.Projection} {m.Scope} {m.Field}"))));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, move));

        // The source keeps the 2021 lot less the five shares the 2023 sale took.
        Assert.Equal((10m, HoldingBasis(rig, costs, (10m, Utc(2019, 1, 1)))), await HoldingAsync(rig, rig.DestHoldings));
        Assert.Equal((5m, HoldingBasis(rig, costs, (5m, Utc(2021, 1, 1)))), await HoldingAsync(rig, rig.SourceHoldings));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_transfer_takes_its_lots_after_a_sale_at_the_same_instant(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        // A sale and a move at the same instant: the move sorts after every other event at
        // its instant, so the sale takes half the 2019 lot first, whichever was entered
        // first.
        var move = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, move));
        await rig.SellAsync(rig.Source, 5m, 30m, Utc(2022, 1, 1));

        // Entered before the sale, the move took the whole 2019 lot; the sale stands before
        // it, so its save re-planned the move onto what the sale left.
        Assert.Equal([(5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))], await CarriedAsync(rig, move));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);

        var costs = await BoughtAsync(rig);
        await using var check = Db.NewDbContext();
        var sale = await check.RealizedGains.AsNoTracking().SingleAsync(g => g.AccountId == rig.SourceHoldings);
        Assert.Equal(SaleCost(rig, costs, (5m, Utc(2019, 1, 1))), sale.CostBasisSold);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_back_dated_buy_re_plans_a_later_transfer_onto_the_lot_bought_first(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        var move = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, move));

        // A buy dated before the 2019 one is the lot a disposal takes first, so the move
        // now holds it; the 2019 lot stays at the source.
        await rig.BuyAsync(rig.Source, 10m, 5m, Utc(2018, 1, 1));
        Assert.Equal([(10m, Utc(2018, 1, 1))], await CarriedAsync(rig, move));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);

        var costs = await CostsAsync(rig);
        Assert.Equal((10m, HoldingBasis(rig, costs, (10m, Utc(2018, 1, 1)))), await HoldingAsync(rig, rig.DestHoldings));
        Assert.Equal((10m, HoldingBasis(rig, costs, (10m, Utc(2019, 1, 1)))), await HoldingAsync(rig, rig.SourceHoldings));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_edit_that_moves_a_sale_past_a_transfer_and_a_delete_of_one_before_it_re_plan_the_transfer(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        var sale = await rig.SellAsync(rig.Source, 5m, 30m, Utc(2020, 1, 1));
        var move = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))], await CarriedAsync(rig, move));

        // Re-dated past the move, the sale no longer stands before it: the edit's earlier
        // place, its old one, is where the move's lots changed from.
        await rig.PatchAsync(sale, rig.Source, new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Source, Action = "sell", SecurityId = rig.Security,
            Shares = -rig.S(5m), Price = Rig.Px(30m), PostedAt = Utc(2023, 1, 1),
        });
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, move));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);

        // A sale entered before the move and then deleted hands its lots back to it.
        var early = await rig.SellAsync(rig.Source, 4m, 30m, Utc(2021, 6, 1));
        Assert.Equal([(6m, Utc(2019, 1, 1)), (4m, Utc(2021, 1, 1))], await CarriedAsync(rig, move));
        await rig.DeleteAsync(early);
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, move));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_transfer_re_plans_a_later_transfer_out_of_its_destination_that_its_lots_arrive_before(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Dest, 10m, 50m, Utc(2020, 1, 1));
        // A 2023 move out of the destination takes its 2020 lot.
        var back = await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.Dest, Action = "transfer_shares", SecurityId = rig.Security,
            Shares = rig.S(5m), TransferAccountId = rig.Source, PostedAt = Utc(2023, 1, 1),
        });
        Assert.Equal([(5m, Utc(2020, 1, 1))], await CarriedAsync(rig, back));

        // A 2022 move into the destination brings the 2019 lot, which the 2023 move now
        // takes first: the arrival is the write's own place in the destination's walk.
        await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(5m, Utc(2019, 1, 1))], await CarriedAsync(rig, back));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_write_leaves_an_out_of_step_transfer_that_stands_before_it_as_it_is(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        var sale = await rig.SellAsync(rig.Source, 5m, 30m, Utc(2021, 6, 1));
        // A move whose id sorts first at its instant takes the sale's leftovers: half of each
        // lot. The sale moved past it by a write that re-plans nothing leaves it out of step.
        var first = await rig.MoveWithIdAsync(Db, First, 10m, Utc(2022, 1, 1));
        await rig.RedateWithoutReplanAsync(Db, sale, Utc(2024, 1, 1));
        Assert.Equal(first, Assert.Single((await TransferLotsFindingAsync(rig)).Mismatches).HeaderId);

        // A move at the same instant whose id sorts after it stands after it in the walk, and
        // a buy a year on stands after both: neither save judges the first move, so it is
        // left for the finding, and neither is refused for it. The walk takes the first
        // move's ten shares from the 2019 lot whatever its slices say, so the second move
        // holds half the 2021 lot.
        var last = await rig.MoveWithIdAsync(Db, Last, 5m, Utc(2022, 1, 1));
        await rig.BuyAsync(rig.Source, 1m, 30m, Utc(2023, 1, 1));
        Assert.Equal([(5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))], await CarriedAsync(rig, first));
        Assert.Equal([(5m, Utc(2021, 1, 1))], await CarriedAsync(rig, last));
        Assert.Equal(first, Assert.Single((await TransferLotsFindingAsync(rig)).Mismatches).HeaderId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_edit_of_a_row_the_walk_reads_as_before_leaves_a_later_out_of_step_transfer_as_it_is(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var first = await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        var sale = await rig.SellAsync(rig.Source, 5m, 30m, Utc(2021, 6, 1));
        var move = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        await rig.RedateWithoutReplanAsync(Db, sale, Utc(2024, 1, 1));
        Assert.Equal(move, Assert.Single((await TransferLotsFindingAsync(rig)).Mismatches).HeaderId);

        // A memo and payee edit of the 2019 buy, which stands before the move, changes
        // nothing the walk reads of it: the move is not judged, so it is left for the finding.
        await rig.PatchAsync(first, rig.Source, new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Source, Action = "buy", SecurityId = rig.Security,
            Shares = rig.S(10m), Price = Rig.Px(10m), PostedAt = Utc(2019, 1, 1), Payee = "Broker", Memo = "first lot",
        });
        Assert.Equal([(5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))], await CarriedAsync(rig, move));
        Assert.Equal(move, Assert.Single((await TransferLotsFindingAsync(rig)).Mismatches).HeaderId);

        // Its shares changed, the same buy re-plans the move onto what the walk now leaves.
        await rig.PatchAsync(first, rig.Source, new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Source, Action = "buy", SecurityId = rig.Security,
            Shares = rig.S(12m), Price = Rig.Px(10m), PostedAt = Utc(2019, 1, 1), Payee = "Broker", Memo = "first lot",
        });
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, move));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_reminder_fired_as_a_buy_dated_before_a_transfer_re_plans_it_onto_the_lot_it_bought(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        var move = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, move));

        var at = Utc(2018, 1, 15);
        var shape = new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Source, Action = "buy", SecurityId = rig.Security,
            Shares = rig.S(10m), Price = Rig.Px(5m), PostedAt = at,
        };
        var made = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Ledger.LedgerId}/reminders/investment",
            new CreateInvestmentReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=15", StartDate = DateOnly.FromDateTime(at), Transaction = shape,
            });
        Assert.True(made.StatusCode == HttpStatusCode.Created, await made.Content.ReadAsStringAsync());
        var reminderId = (await made.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;

        // The fired buy is the oldest lot, so the move now takes it; the fire's own guard
        // declares the move's basis free, and the move is re-planned in the same save.
        var fire = await rig.Client.PostAsJsonAsync(
            $"/api/ledgers/{rig.Ledger.LedgerId}/reminders/{reminderId}/fire/investment",
            new FireInvestmentReminderRequest { OccurrenceDate = DateOnly.FromDateTime(at), Transaction = shape });
        Assert.True(fire.StatusCode == HttpStatusCode.OK, await fire.Content.ReadAsStringAsync());
        Assert.Equal([(10m, Utc(2018, 1, 15))], await CarriedAsync(rig, move));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);

        var costs = await CostsAsync(rig);
        Assert.Equal((10m, HoldingBasis(rig, costs, (10m, Utc(2018, 1, 15)))), await HoldingAsync(rig, rig.DestHoldings));
    }

    private async Task<DateTime> StoredPostedAtAsync(Guid header)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => h.Id == header).Select(h => h.PostedAt).SingleAsync();
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_sale_sent_finer_than_the_column_stands_where_the_column_stores_it(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        var move = await rig.MoveAsync(10m, Utc(2022, 1, 1));

        // Half a microsecond after the move's instant is stored at that instant, where the
        // sale stands before the move: its save re-plans the move, as it would at the
        // instant itself.
        var requested = Utc(2022, 1, 1).AddTicks(5);
        var sale = await rig.SellAsync(rig.Source, 5m, 30m, requested);
        Assert.Equal(Utc(2022, 1, 1), await StoredPostedAtAsync(sale));
        Assert.Equal(HeaderDates.AtStoredScale(requested), await StoredPostedAtAsync(sale));
        Assert.Equal([(5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))], await CarriedAsync(rig, move));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);

        // Before the epoch the driver counts from (2000), the ticks the column cannot hold
        // are dropped toward that epoch, and the stored-scale rule drops them the same way.
        // On the destination, which no transfer leaves.
        var early = new DateTime(1999, 6, 1, 0, 0, 0, DateTimeKind.Utc).AddTicks(5);
        var buy = await rig.BuyAsync(rig.Dest, 1m, 10m, early);
        Assert.Equal(HeaderDates.AtStoredScale(early), await StoredPostedAtAsync(buy));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_preview_of_a_sale_an_edit_moves_onto_other_shares_may_differ_when_another_sale_of_them_shares_its_instant(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var other = await rig.Ledger.AddSecurityAsync("Other Fund", "OTH");
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.PostAsync(new() { BrokerageAccountId = rig.Source, Action = "buy", SecurityId = other, Shares = rig.S(10m), Price = Rig.Px(10m), PostedAt = Utc(2019, 1, 1) });
        var sameShares = await rig.SellAsync(rig.Source, 3m, 30m, Utc(2022, 1, 1));
        var otherShares = await rig.PostAsync(new() { BrokerageAccountId = rig.Source, Action = "sell", SecurityId = other, Shares = -rig.S(3m), Price = Rig.Px(30m), PostedAt = Utc(2022, 1, 1) });

        // Edited onto the index fund, the other sale writes a new line of its shares, whose
        // place beside the sale already there is unknown until the save.
        Assert.True((await rig.SalePreviewAsync(Utc(2022, 1, 1), editing: otherShares)).MayDiffer);
        // The sale already on the index fund keeps its line, so its place is known.
        Assert.False((await rig.SalePreviewAsync(Utc(2022, 1, 1), editing: sameShares)).MayDiffer);
        // On a day with no other sale of the index fund there is nothing to stand beside.
        Assert.False((await rig.SalePreviewAsync(Utc(2022, 2, 1), editing: otherShares)).MayDiffer);
    }

    /// <summary>The lots a preview shows a transfer or sale of <paramref name="shares"/>
    /// taking, as the editor takes them: in the order given, until the shares are met.</summary>
    private static List<(decimal Quantity, DateTime AcquiredAt, decimal UnitCost)> Taken(OpenLotsDto preview, decimal shares)
    {
        var taken = new List<(decimal, DateTime, decimal)>();
        var remaining = shares;
        foreach (var lot in preview.Lots)
        {
            if (remaining <= 0m) break;
            var take = Math.Min(remaining, lot.Quantity);
            taken.Add((take, DateTime.SpecifyKind(lot.AcquiredAt, DateTimeKind.Utc), lot.UnitCost));
            remaining -= take;
        }
        Assert.Equal(0m, remaining);
        return [.. taken.OrderBy(l => l.Item2).ThenBy(l => l.Item1)];
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_preview_of_a_saved_transfer_shows_the_lots_it_holds_when_another_leaves_the_same_day(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        // Two moves of ten shares on one day: whichever sorts first by id takes the 2019
        // lot, the other the 2021 lot. The repair settles the pair in that order.
        var a = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        var b = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        await rig.RepairTransferLotsAsync();
        Assert.NotEqual(await CarriedAsync(rig, a), await CarriedAsync(rig, b));

        // Each one's preview is its planner's: the lots it holds, not the lots left once
        // the other one is out of the position too.
        foreach (var move in new[] { a, b })
        {
            var preview = await rig.PreviewAsync(Utc(2022, 1, 1), editing: move);
            Assert.Equal(await CarriedAsync(rig, move), rig.InUnits(Taken(preview, rig.S(10m))));
            Assert.False(preview.MayDiffer);
        }
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_preview_of_a_new_transfer_shows_the_lots_a_save_takes_unless_another_leaves_at_that_instant(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        // A sale the same day sorts before any transfer, so it decides nothing about order.
        await rig.SellAsync(rig.Source, 5m, 30m, Utc(2022, 1, 1));

        var first = await rig.PreviewAsync(Utc(2022, 1, 1), editing: null);
        Assert.False(first.MayDiffer);
        var move = await rig.MoveAsync(8m, Utc(2022, 1, 1));
        Assert.Equal(rig.InUnits(Taken(first, rig.S(8m))), await CarriedAsync(rig, move));

        // A second new move that day: its place beside the first is its id's, unknown until
        // it is saved, and the preview says so.
        var second = await rig.PreviewAsync(Utc(2022, 1, 1), editing: null);
        Assert.True(second.MayDiffer);
        // Another day holds no other transfer: no warning.
        Assert.False((await rig.PreviewAsync(Utc(2022, 2, 1), editing: null)).MayDiffer);
    }

    /// <summary>The Transfer lots finding of this test's ledger.</summary>
    private async Task<ProjectionConsistency> TransferLotsFindingAsync(Rig rig)
    {
        await using var db = Db.NewDbContext();
        return Assert.Single((await Consistency(db).CheckAsync(rig.Ledger.LedgerId)).Projections,
            p => p.Projection == ConsistencyProjections.TransferLots);
    }

    /// <summary>A header id that sorts before every id a create makes: a new transfer
    /// that stands first among the transfers at its instant.</summary>
    private static readonly Guid First = new("00000000-0000-4000-8000-000000000001");

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_new_transfer_that_stands_first_at_its_instant_re_plans_the_one_it_now_stands_before(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        // Alone at its instant, the move takes the 2019 lot.
        var later = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, later));

        // A move the same day whose id sorts first takes the 2019 lot itself, so the first
        // one now holds the 2021 lot: re-planned by the save, not left for the finding.
        var first = await rig.MoveWithIdAsync(Db, First, 10m, Utc(2022, 1, 1));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, first));
        Assert.Equal([(10m, Utc(2021, 1, 1))], await CarriedAsync(rig, later));
        var finding = await TransferLotsFindingAsync(rig);
        Assert.True(finding.Healthy);
        Assert.Equal(2, finding.Checked);

        // Deleted, it hands the 2019 lot back to the one that stood after it.
        await rig.DeleteAsync(first);
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, later));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);

        var costs = await CostsAsync(rig);
        Assert.Equal((10m, HoldingBasis(rig, costs, (10m, Utc(2019, 1, 1)))), await HoldingAsync(rig, rig.DestHoldings));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_transfer_moved_onto_an_instant_where_it_stands_first_re_plans_the_one_there(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        var first = await rig.MoveWithIdAsync(Db, First, 5m, Utc(2023, 1, 1));
        var later = await rig.MoveAsync(10m, Utc(2022, 1, 1));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, later));

        // Moved to the other's day, the five-share move stands first there and takes half
        // the 2019 lot; the other is re-planned onto what it leaves.
        await rig.RedateMoveAsync(first, 5m, Utc(2022, 1, 1));
        Assert.Equal([(5m, Utc(2019, 1, 1))], await CarriedAsync(rig, first));
        Assert.Equal([(5m, Utc(2019, 1, 1)), (5m, Utc(2021, 1, 1))], await CarriedAsync(rig, later));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);

        // And moved away again, the other takes back the whole 2019 lot.
        await rig.RedateMoveAsync(first, 5m, Utc(2023, 1, 1));
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, later));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);
    }

    /// <summary>The cost a saved sale took: its realized gain's cost basis sold.</summary>
    private async Task<decimal> CostSoldAsync(Rig rig, Guid sale)
    {
        await using var db = Db.NewDbContext();
        return await (
                from g in db.RealizedGains.AsNoTracking()
                join l in db.TxnLegs.AsNoTracking() on g.SellLegId equals l.Id
                where l.HeaderId == sale && l.AccountId == rig.SourceHoldings
                select g.CostBasisSold)
            .SingleAsync();
    }

    /// <summary>The cost basis a sale of the lots taken comes to: their exact cost, rounded
    /// once at the currency's places, as the walk rounds a sale's.</summary>
    private static decimal CostOf(IEnumerable<(decimal Quantity, DateTime AcquiredAt, decimal UnitCost)> taken) =>
        CurrencyMinorUnits.RoundAwayFromZero(taken.Sum(t => t.Quantity * t.UnitCost), "USD");

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_preview_of_a_saved_sale_shows_the_lots_it_took_when_another_sale_and_a_transfer_share_its_instant(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        // Two sales of seven and a move of two on one day. The sales take their lots in the
        // order of their legs, the move after both: the first sale takes seven of the 2019
        // lot, the second the other three and four of the 2021 lot.
        var a = await rig.SellAsync(rig.Source, 7m, 30m, Utc(2022, 1, 1));
        var b = await rig.SellAsync(rig.Source, 7m, 30m, Utc(2022, 1, 1));
        await rig.MoveAsync(2m, Utc(2022, 1, 1));
        var lots = await BoughtAsync(rig);
        var costs = new[] { await CostSoldAsync(rig, a), await CostSoldAsync(rig, b) };
        Assert.Equal(
            new[]
            {
                SaleCost(rig, lots, (7m, Utc(2019, 1, 1))),
                SaleCost(rig, lots, (3m, Utc(2019, 1, 1)), (4m, Utc(2021, 1, 1))),
            }.Order(),
            costs.Order());
        // Each sale's cost is the exact three-place product (or the sum of two), rounded once.
        if (p == Boundary.Typical) Assert.Equal([70.86m, 110.86m], costs.Order());

        // Each one's preview is the lots it took: not the lots the other sale and the move
        // leave once it is out of the position.
        foreach (var (sale, cost) in new[] { (a, costs[0]), (b, costs[1]) })
        {
            var preview = await rig.SalePreviewAsync(Utc(2022, 1, 1), editing: sale);
            Assert.Equal(cost, CostOf(Taken(preview, rig.S(7m))));
            Assert.False(preview.MayDiffer);
        }

        // A new sale that day stands among the two by its new leg's id, unknown until it is
        // saved, and the preview says so.
        Assert.True((await rig.SalePreviewAsync(Utc(2022, 1, 1), editing: null)).MayDiffer);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_preview_of_a_new_sale_shows_the_lots_its_save_takes_before_a_transfer_at_its_instant(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 4m, 20m, Utc(2021, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 30m, Utc(2022, 6, 1));
        // A move of ten that day takes the 2021 lot and six of the 2022 one; a sale the same
        // day sorts before it, so it takes the 2021 lot first.
        await rig.MoveAsync(10m, Utc(2023, 1, 1));

        var preview = await rig.SalePreviewAsync(Utc(2023, 1, 1), editing: null);
        Assert.False(preview.MayDiffer);
        Assert.Equal([(4m, Utc(2021, 1, 1))], rig.InUnits(Taken(preview, rig.S(4m))));
        var sale = await rig.SellAsync(rig.Source, 4m, 40m, Utc(2023, 1, 1));
        Assert.Equal(CostOf(Taken(preview, rig.S(4m))), await CostSoldAsync(rig, sale));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_preview_of_a_sale_reads_a_lots_cost_past_twelve_places_as_the_save_takes_it(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        // Three thousand shares for a round total that does not divide by them: the walk
        // holds the lot's cost as the amount over the shares, past twelve places.
        await rig.BuyAtAsync(rig.Source, 3000m, 33.333333333333m, Utc(2019, 1, 1));
        var at = Utc(2022, 1, 1);
        var preview = await rig.SalePreviewAsync(at, editing: null);
        var lot = Assert.Single(preview.Lots);
        var cost = lot.UnitCost;
        var atTwelve = Math.Round(cost, 12, MidpointRounding.AwayFromZero);
        Assert.NotEqual(atTwelve, cost);

        // A take of about half the lot whose cost at the walk's figure lands on one side of
        // half a cent and at twelve places on the other, half way between the two products,
        // so far from both that the exact cost (the walk takes the amount over the shares
        // exactly) is on the walk's figure's side.
        var (above, below) = cost > atTwelve ? (cost, atTwelve) : (atTwelve, cost);
        var midpoint = Math.Floor(lot.Quantity / 2m * above * 100m) / 100m + 0.005m;
        var half = midpoint / above * (above - below) / 2m;
        var shares = Math.Ceiling((midpoint + half) / above * 1e12m) / 1e12m;
        Assert.True(shares * above >= midpoint + half / 2m && shares * below < midpoint - half / 2m,
            $"no straddling take at {shares}");
        Assert.NotEqual(
            CurrencyMinorUnits.RoundAwayFromZero(shares * cost, "USD"),
            CurrencyMinorUnits.RoundAwayFromZero(shares * atTwelve, "USD"));

        // The preview's basis closed is the one the sale stores.
        var sale = await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.Source, Action = "sell", SecurityId = rig.Security,
            Shares = -shares, Price = Rig.Px(40m), PostedAt = at,
        });
        Assert.Equal(CostOf(Taken(preview, shares)), await CostSoldAsync(rig, sale));
    }

    /// <summary>
    /// A sale whose cost is exactly half a cent: half a lot of three shares bought for an odd
    /// number of cents. Its cost per share has no end (an odd number of cents over three
    /// shares), and the walk once took the half as its shares times that cost cut at the
    /// division's sixteen digits; a cut cost whose digits repeat a three lands a hair under the
    /// half, and the cost rounded down. It stores half away from zero of the exact half.
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_sale_whose_cost_is_exactly_half_a_cent_stores_it_rounded_half_away_from_zero(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        // At the typical size three shares for an odd number of cents: a repeating price a
        // share, which the division cut below its exact figure, and half the lot exactly half
        // a cent past a whole cent.
        var amount = CurrencyMinorUnits.RoundAwayFromZero(100.03m * rig.U, "USD");
        if (amount * 100m % 2m == 0m) amount += 0.01m;
        await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.Source, Action = "buy", SecurityId = rig.Security,
            Shares = rig.S(3m), Price = amount / rig.S(3m), Amount = amount, PostedAt = Utc(2019, 1, 1),
        });
        var sale = await rig.SellAsync(rig.Source, 1.5m, 40m, Utc(2022, 1, 1));

        // Half the lot is half its amount, exactly: an odd cent over two, a half cent.
        var exact = amount / 2m;
        Assert.Equal(0.005m, exact * 100m % 1m / 100m);
        Assert.Equal(rig.S(1.5m) * amount / rig.S(3m), exact);
        var expected = CurrencyMinorUnits.RoundAwayFromZero(exact, "USD");
        Assert.Equal(expected, SaleCost(rig, await BoughtAsync(rig), (1.5m, Utc(2019, 1, 1))));
        if (p == Boundary.Typical) Assert.Equal((100.03m, 50.02m), (amount, expected));

        Assert.Equal(expected, await CostSoldAsync(rig, sale));
        await using var db = Db.NewDbContext();
        var gain = await db.RealizedGains.AsNoTracking().SingleAsync(g => g.AccountId == rig.SourceHoldings);
        Assert.Equal(expected, gain.CostBasisSoldLt);
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);
    }

    /// <summary>
    /// A lot whose cost after its splits carries more places than a <see cref="decimal"/>
    /// holds: three shares for a round amount, split a trillion for one and back again. The
    /// division keeps its long scale through every split, so the cost has 32 places; the
    /// open-lots read answers it at the 28 significant digits a decimal holds, for a sale
    /// and for a transfer, rather than throw reading it.
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_open_lots_read_answers_a_cost_past_what_a_decimal_holds(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var amount = CurrencyMinorUnits.RoundAwayFromZero(rig.U, "USD");
        await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.Source, Action = "buy", SecurityId = rig.Security,
            Shares = rig.S(3m), Price = amount / rig.S(3m), Amount = amount, PostedAt = Utc(2019, 1, 1),
        });
        await rig.Ledger.AddSecuritySplitAsync(rig.Security, 1_000_000_000_000m, Utc(2020, 1, 1));
        await rig.Ledger.AddSecuritySplitAsync(rig.Security, 0.000000000001m, Utc(2021, 1, 1));

        // The walk's cost, as Postgres holds it, has more places than a decimal can; it is
        // under one, so the 28 digits a decimal holds are 28 places.
        string walked28;
        await using (var db = Db.NewDbContext())
        {
            var connection = db.Database.GetDbConnection();
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = $"""
                SELECT scale(l.unit_cost)::text || '|' || round(l.unit_cost, 28)::text
                  FROM holdings_fifo_walk('{rig.SourceHoldings}', '{rig.Security}') w, unnest(w.o_lots) l
                """;
            var answer = ((string)(await command.ExecuteScalarAsync())!).Split('|');
            Assert.True(int.Parse(answer[0], System.Globalization.CultureInfo.InvariantCulture) > 28, $"scale {answer[0]}");
            walked28 = answer[1];
        }

        // A sale's preview answers that cost at 28 places, the walk's own figure otherwise.
        var sale = Assert.Single((await rig.SalePreviewAsync(Utc(2022, 1, 1), editing: null)).Lots);
        Assert.Equal(rig.S(3m), sale.Quantity);
        Assert.Equal(decimal.Parse(walked28, System.Globalization.CultureInfo.InvariantCulture), sale.UnitCost);
        Assert.InRange(sale.UnitCost * rig.S(3m) - amount, -1e-12m, 1e-12m);
        var transfer = Assert.Single((await rig.PreviewAsync(Utc(2022, 1, 1), editing: null)).Lots);
        Assert.Equal(Math.Round(amount / rig.S(3m), 12, MidpointRounding.AwayFromZero), transfer.UnitCost);

        // And the shares still move at that cost.
        var move = await rig.MoveAsync(3m, Utc(2022, 1, 1));
        Assert.Equal([(3m, Utc(2019, 1, 1))], await CarriedAsync(rig, move));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_preview_of_a_saved_sale_stored_later_in_its_day_stands_at_its_stored_time(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        // A move at midnight takes the 2019 lot; a sale stored that afternoon comes after
        // it and takes from the 2021 lot.
        await rig.MoveAsync(10m, Utc(2022, 1, 1));
        var sale = await rig.SellAsync(rig.Source, 5m, 30m, Utc(2022, 1, 1).AddHours(15));
        var expected = SaleCost(rig, await BoughtAsync(rig), (5m, Utc(2021, 1, 1)));
        Assert.Equal(expected, await CostSoldAsync(rig, sale));
        // Five shares at a three-place price is exactly half a cent over a whole cent,
        // rounded half away from zero.
        if (p == Boundary.Typical) Assert.Equal(100.62m, expected);

        // The editor asks at midnight of the picked day, and a save on that day keeps the
        // stored time, so the preview is of the afternoon: the lots the sale took.
        var preview = await rig.SalePreviewAsync(Utc(2022, 1, 1), editing: sale);
        Assert.Equal(expected, CostOf(Taken(preview, rig.S(5m))));
        Assert.False(preview.MayDiffer);
    }

    /// <summary>A header id that sorts after every id a create makes: a transfer that
    /// stands last among the transfers at its instant.</summary>
    private static readonly Guid Last = new("ffffffff-ffff-4fff-bfff-fffffffffffe");

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_reminder_fired_as_a_transfer_that_stands_first_at_its_instant_re_plans_the_one_there(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        var at = Utc(2022, 1, 15);
        // A move whose id sorts after any new one's takes the 2019 lot, alone that day.
        var later = await rig.MoveWithIdAsync(Db, Last, 10m, at);
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, later));

        var shape = new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Source, Action = "transfer_shares", SecurityId = rig.Security,
            Shares = rig.S(10m), TransferAccountId = rig.Dest, PostedAt = at,
        };
        // A series' template cannot be a transfer of shares, but its occurrence is posted as
        // the editor sends it, and the editor offers every action when it fires one.
        var made = await rig.Client.PostAsJsonAsync($"/api/ledgers/{rig.Ledger.LedgerId}/reminders/investment",
            new CreateInvestmentReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=15", StartDate = DateOnly.FromDateTime(at),
                Transaction = new CreateInvestmentTransactionRequest
                {
                    BrokerageAccountId = rig.Source, Action = "buy", SecurityId = rig.Security,
                    Shares = rig.S(1m), Price = Rig.Px(10m), PostedAt = at,
                },
            });
        Assert.True(made.StatusCode == HttpStatusCode.Created, await made.Content.ReadAsStringAsync());
        var reminderId = (await made.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;

        // The fired transfer stands first that day and takes the 2019 lot; the fire's own
        // guard declares the other's basis free, and the other is re-planned onto the 2021
        // lot in the same save.
        var fire = await rig.Client.PostAsJsonAsync(
            $"/api/ledgers/{rig.Ledger.LedgerId}/reminders/{reminderId}/fire/investment",
            new FireInvestmentReminderRequest { OccurrenceDate = DateOnly.FromDateTime(at), Transaction = shape });
        Assert.True(fire.StatusCode == HttpStatusCode.OK, await fire.Content.ReadAsStringAsync());
        var fired = (await fire.Content.ReadFromJsonAsync<FireReminderResponse>())!.HeaderId;
        Assert.Equal([(10m, Utc(2019, 1, 1))], await CarriedAsync(rig, fired));
        Assert.Equal([(10m, Utc(2021, 1, 1))], await CarriedAsync(rig, later));
        Assert.True((await TransferLotsFindingAsync(rig)).Healthy);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_ledger_whose_transfers_hold_their_lots_has_no_finding(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await rig.BuyAsync(rig.Source, 10m, 10m, Utc(2019, 1, 1));
        await rig.BuyAsync(rig.Source, 10m, 20m, Utc(2021, 1, 1));
        await rig.MoveAsync(5m, Utc(2020, 1, 1));
        await rig.MoveAsync(10m, Utc(2022, 1, 1));

        await using var db = Db.NewDbContext();
        var projection = Assert.Single((await Consistency(db).CheckAsync(rig.Ledger.LedgerId)).Projections,
            x => x.Projection == ConsistencyProjections.TransferLots);
        Assert.True(projection.Healthy);
        Assert.Equal(2, projection.Checked);
    }
}
