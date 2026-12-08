using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Domain.Money;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// The in-kind convert (ADR-0065 D4 amended), one test per shape the incident and its
/// review found. Every ledger is synthetic. The figures each test asserts are its own.
/// </summary>
/// <remarks>
/// Every test touching a share count or an amount runs at each magnitude of
/// <see cref="Boundary"/> (engineering standards 5.2.1), through <see cref="Size"/>: the
/// position bought, then sold and bought again on the other brokerage, with any part of it
/// a fraction of that position and its amount rounded at the currency's places. A fee
/// stays a small fixed figure: it is its own line, not a share of the position.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class InKindConvertTests : DatabaseTest
{
    public InKindConvertTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>The figures a test trades at one <see cref="Boundary.Position"/>: <see cref="Q"/>
    /// shares bought for <see cref="Cost"/>, then sold and bought again for
    /// <see cref="Sale"/>.</summary>
    private sealed record Size(Boundary.Position P)
    {
        public decimal Q => P.Quantity;
        public decimal Cost => P.Basis;
        public decimal Sale => P.Proceeds;
        public decimal Gain => P.Gain;

        /// <summary>A part of the position: Q × <paramref name="fraction"/>, exact.</summary>
        public decimal Part(decimal fraction) => Q * fraction;

        /// <summary>That part's share of <paramref name="amount"/>, at the currency's places.</summary>
        public static decimal Money(decimal amount, decimal fraction) =>
            CurrencyMinorUnits.RoundAwayFromZero(amount * fraction, "USD");

        /// <summary>A lot's per-share cost, as the lots table holds it: the amount over the
        /// shares at the column's twelve places.</summary>
        public static decimal UnitCost(decimal amount, decimal shares) =>
            Math.Round(amount / shares, Boundary.QuantityScale, MidpointRounding.AwayFromZero);
    }

    private sealed record Rig(SyntheticLedger Ledger, HttpClient Client, ApiFactory Factory,
        Guid Source, Guid SourceHoldings, Guid Dest, Guid DestHoldings, Guid Security, Guid Fees) : IAsyncDisposable
    {
        public string Url => $"/api/ledgers/{Ledger.LedgerId}/investment-transactions";

        public async Task<Guid> PostAsync(CreateInvestmentTransactionRequest req)
        {
            var resp = await Client.PostAsJsonAsync(Url, req);
            Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
        }

        public Task<Guid> TradeAsync(Guid brokerage, string action, decimal shares, decimal amount, DateTime at,
            Guid? transfer = null, decimal? fee = null) =>
            PostAsync(new()
            {
                BrokerageAccountId = brokerage, Action = action, SecurityId = Security, Shares = shares,
                Price = Math.Abs(amount / shares), Amount = amount, PostedAt = at, TransferAccountId = transfer,
                FeeAccountId = fee is null ? null : Fees, FeeAmount = fee,
            });

        /// <summary>Cash moved from one brokerage to the other, as a typed transfer.</summary>
        public Task<Guid> CashAsync(Guid from, Guid to, decimal amount, DateTime at) =>
            PostAsync(new() { BrokerageAccountId = from, Action = "transfer", TransferAccountId = to, Amount = -amount, PostedAt = at });

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private async Task<Rig> RigAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var fees = await ledger.AddCategoryAsync("Fees");
        var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return new Rig(ledger, client, factory, source.Id, source.HoldingsAccountId!.Value,
            dest.Id, dest.HoldingsAccountId!.Value, security, fees.Id);
    }

    /// <summary>Every account's live money per UTC day: what a register's running balance
    /// is built from. Equal tables mean an equal balance history.</summary>
    private async Task<Dictionary<(Guid, DateOnly), decimal>> DailyCashAsync(Guid ledgerId)
    {
        await using var db = Db.NewDbContext();
        return (await (from l in db.TxnLegs.AsNoTracking()
                       join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                       where h.LedgerId == ledgerId && !h.IsHidden && h.IsMergedInto == null && !h.IsRecurringTemplate
                             && l.Quantity == null
                       select new { l.AccountId, h.PostedAt, l.Amount })
                .ToListAsync())
            .GroupBy(l => (l.AccountId, HeaderDates.UtcDay(l.PostedAt)))
            .Where(g => g.Sum(l => l.Amount) != 0m)
            .ToDictionary(g => g.Key, g => g.Sum(l => l.Amount));
    }

    private LedgerConsistencyRepository Consistency(AppDbContext db) =>
        new(db, new RegisterRepository(db, TimeProvider.System), new HoldingsRecomputeService(db), TimeProvider.System);

    /// <summary>The ledger is consistent, and every header keeps its owner on every posting
    /// (ADR-0108's invariants), the corrections included.</summary>
    private async Task AssertHealthyAsync(Guid ledgerId)
    {
        await using (var db = Db.NewDbContext())
        {
            var report = await Consistency(db).CheckAsync(ledgerId);
            Assert.True(report.Healthy, string.Join("; ", report.Projections.Where(p => !p.Healthy)
                .SelectMany(p => p.Mismatches.Select(m => $"{p.Projection} {m.Scope} {m.Field} {m.Stored}->{m.Expected}"))));
        }
        await OriginatingAccountCheck.AssertHoldsAsync(Db, ledgerId);
    }

    private async Task<Guid?> OwnerAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().Where(h => h.Id == headerId).Select(h => h.OriginatingAccountId).SingleAsync();
    }

    /// <summary>A stored correction's legs, as (posting, account, amount, role), in a
    /// fixed order.</summary>
    private async Task<List<(int Posting, Guid Account, decimal Amount, string? Role)>> StoredLegsAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return (await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == headerId)
                .Select(l => new { l.PostingIndex, l.AccountId, l.Amount, l.PostingRole }).ToListAsync())
            .Select(l => (l.PostingIndex, l.AccountId, l.Amount, l.PostingRole))
            .OrderBy(l => l.PostingIndex).ThenBy(l => l.Amount).ToList();
    }

    /// <summary>The legs of one of the result's corrections, in a fixed order: a copied
    /// posting's lines come in the order the store returned them.</summary>
    private static List<InKindCorrectionLegDto> LegsOf(InKindConversionResult result, string correction) =>
        [.. result.Correction.Where(l => l.Correction == correction).OrderBy(l => l.Amount).ThenBy(l => l.AccountId)];

    private static InKindCorrectionLegDto Leg(string correction, Guid account, decimal amount, string role, bool cleared = false) =>
        new(correction, account, amount, role, cleared);

    private static List<InKindCorrectionLegDto> Ordered(params InKindCorrectionLegDto[] legs) =>
        [.. legs.OrderBy(l => l.Amount).ThenBy(l => l.AccountId)];

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_sale_a_cash_transfer_and_a_buy_convert_and_every_cash_balance_stays_as_it_was(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var cash = await rig.CashAsync(rig.Source, rig.Dest, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1));
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        Assert.Equal([new InKindLotDto(z.Q, Size.UnitCost(z.Cost, z.Q), Utc(2020, 1, 1))], result.Lots);
        Assert.Equal(
            [Leg(InKindCorrections.Source, rig.Source, z.Sale, "transfer"), Leg(InKindCorrections.Source, rig.Dest, -z.Sale, "transfer")],
            result.Correction);
        // The buy has no line of its own to carry: one correction, the source's.
        Assert.NotNull(result.SourceCorrectionHeaderId);
        Assert.Null(result.DestinationCorrectionHeaderId);
        Assert.Equal(rig.Source, await OwnerAsync(result.SourceCorrectionHeaderId!.Value));
        // The fake sale's gain goes.
        var gain = Assert.Single(result.Gains);
        Assert.Equal(z.Gain, gain.GainBefore);
        Assert.Null(gain.GainAfter);

        await using var db = Db.NewDbContext();
        var rows = await db.TxnHeaders.AsNoTracking().Where(h => h.Id == sell || h.Id == buy || h.Id == cash).ToDictionaryAsync(h => h.Id);
        Assert.True(rows[sell].IsHidden);
        Assert.True(rows[buy].IsHidden);
        Assert.False(rows[cash].IsHidden);
        var conversion = await db.InKindConversions.AsNoTracking().SingleAsync(c => c.TransferHeaderId == result.TransferHeaderId);
        Assert.Equal(result.SourceCorrectionHeaderId, conversion.SourceCorrectionHeaderId);
        Assert.Null(conversion.DestinationCorrectionHeaderId);
        Assert.Equal(["buy", "sell"], (await db.InKindConversionOriginals.AsNoTracking()
            .Where(o => o.ConversionId == conversion.Id).Select(o => o.Side).ToListAsync()).Order());
        var dest = await db.Holdings.AsNoTracking().SingleAsync(h => h.AccountId == rig.DestHoldings);
        Assert.Equal((z.Q, z.Cost), (dest.Quantity, dest.CostBasis));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_dry_run_reports_the_conversion_and_writes_nothing(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1));

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy, dryRun: true);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.True(result.DryRun);
        Assert.Null(result.TransferHeaderId);
        Assert.Null(result.SourceCorrectionHeaderId);
        Assert.Null(result.DestinationCorrectionHeaderId);
        Assert.Single(result.Lots);
        Assert.Equal(2, result.Correction.Count);
        Assert.All(result.Correction, l => Assert.Equal(InKindCorrections.Source, l.Correction));
        // The basis on the two holdings accounts moves to the lot's cost; no cash cell and no
        // share count changes.
        Assert.NotEmpty(result.Cells);
        Assert.All(result.Cells, c => Assert.NotNull(c.SecurityId));
        Assert.All(result.Cells, c => Assert.Equal(c.SharesBefore, c.SharesAfter));

        await using var db = Db.NewDbContext();
        Assert.False(await db.TxnHeaders.AnyAsync(h => h.LedgerId == rig.Ledger.LedgerId && h.Action == "transfer_shares"));
        Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
        Assert.False(await db.InKindConversions.AnyAsync(c => c.LedgerId == rig.Ledger.LedgerId));
        await OriginatingAccountCheck.AssertHoldsAsync(Db, rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_dry_run_that_writes_both_corrections_reports_them_and_writes_nothing(Boundary.Position p)
    {
        var z = new Size(p);
        // The buy's fee makes the convert write the destination's correction beside the
        // source's: the dry run inserts both, fires every deferred check on both, and rolls
        // both back.
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1), fee: 7m);
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);
        List<Guid> headersBefore;
        await using (var db = Db.NewDbContext())
            headersBefore = await db.TxnHeaders.AsNoTracking().Where(h => h.LedgerId == rig.Ledger.LedgerId)
                .Select(h => h.Id).OrderBy(id => id).ToListAsync();

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy, dryRun: true);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.True(result.DryRun);
        Assert.Null(result.TransferHeaderId);
        Assert.Null(result.SourceCorrectionHeaderId);
        Assert.Null(result.DestinationCorrectionHeaderId);
        Assert.Equal(
            Ordered(Leg(InKindCorrections.Source, rig.Source, z.Sale, "transfer"), Leg(InKindCorrections.Source, rig.Dest, -z.Sale, "transfer")),
            LegsOf(result, InKindCorrections.Source));
        Assert.Equal(
            Ordered(Leg(InKindCorrections.Destination, rig.Dest, -7m, "fee"), Leg(InKindCorrections.Destination, rig.Fees, 7m, "fee")),
            LegsOf(result, InKindCorrections.Destination));

        await using (var db = Db.NewDbContext())
        {
            Assert.False(await db.TxnHeaders.AnyAsync(h => h.LedgerId == rig.Ledger.LedgerId && h.Action == "transfer_shares"));
            // No correction header either: the ledger holds exactly the headers it held.
            Assert.Equal(headersBefore, await db.TxnHeaders.AsNoTracking().Where(h => h.LedgerId == rig.Ledger.LedgerId)
                .Select(h => h.Id).OrderBy(id => id).ToListAsync());
            Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
            Assert.False(await db.InKindConversions.AnyAsync(c => c.LedgerId == rig.Ledger.LedgerId));
            Assert.False(await db.InKindConversionOriginals.AnyAsync(o => o.LedgerId == rig.Ledger.LedgerId));
        }
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        await OriginatingAccountCheck.AssertHoldsAsync(Db, rig.Ledger.LedgerId);

        // The commit then writes what the dry run reported.
        var committed = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);
        Assert.True(committed.Ok, committed.RefusalDetail);
        Assert.NotNull(committed.SourceCorrectionHeaderId);
        Assert.NotNull(committed.DestinationCorrectionHeaderId);
        Assert.Equal(LegsOf(result, InKindCorrections.Source), LegsOf(committed, InKindCorrections.Source));
        Assert.Equal(LegsOf(result, InKindCorrections.Destination), LegsOf(committed, InKindCorrections.Destination));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_fee_on_the_sale_is_carried_by_one_correction_owned_by_the_source(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1), fee: 7m);
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1));
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Contains(result.Correction, l => l.AccountId == rig.Fees && l.Amount == 7m && l.PostingRole == "fee");
        // The sale's fee is on the source, as is the re-paired cash: the source's correction
        // carries both, and the destination has nothing to carry.
        Assert.All(result.Correction, l => Assert.Equal(InKindCorrections.Source, l.Correction));
        Assert.NotNull(result.SourceCorrectionHeaderId);
        Assert.Null(result.DestinationCorrectionHeaderId);
        Assert.Equal(rig.Source, await OwnerAsync(result.SourceCorrectionHeaderId!.Value));
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_fee_on_the_buy_is_carried_and_every_row_keeps_an_owner_on_every_posting(Boundary.Position p)
    {
        var z = new Size(p);
        // The buy's fee is on the destination brokerage. Whatever carries it, every actioned
        // row must stay owned by a brokerage on each of its postings (ADR-0108's invariants):
        // the fee goes on a correction the destination owns, the re-paired cash on the
        // source's. The sale and the buy each carry an entered tax date of their own, so a
        // correction stamped with the buy's would show.
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var saleTaxDate = Utc(2024, 5, 30);
        var sell = await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.Source, Action = "sell", SecurityId = rig.Security, Shares = -z.Q, Price = z.Sale / z.Q, Amount = z.Sale,
            PostedAt = Utc(2024, 6, 1), TransactedAt = saleTaxDate,
        });
        var buy = await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.Dest, Action = "buy", SecurityId = rig.Security, Shares = z.Q, Price = z.Sale / z.Q, Amount = z.Sale,
            PostedAt = Utc(2024, 6, 1), TransactedAt = Utc(2024, 5, 28), FeeAccountId = rig.Fees, FeeAmount = 7m,
        });
        await using (var db = Db.NewDbContext())
        {
            var entered = await db.TxnHeaders.AsNoTracking().Where(h => h.Id == sell || h.Id == buy)
                .ToDictionaryAsync(h => h.Id, h => h.TransactedAt);
            Assert.Equal(saleTaxDate, entered[sell]);
            Assert.Equal(Utc(2024, 5, 28), entered[buy]);
        }
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Contains(result.Correction, l => l.AccountId == rig.Fees && l.Amount == 7m && l.PostingRole == "fee");
        Assert.Equal(
            Ordered(Leg(InKindCorrections.Source, rig.Source, z.Sale, "transfer"), Leg(InKindCorrections.Source, rig.Dest, -z.Sale, "transfer")),
            LegsOf(result, InKindCorrections.Source));
        Assert.Equal(
            Ordered(Leg(InKindCorrections.Destination, rig.Dest, -7m, "fee"), Leg(InKindCorrections.Destination, rig.Fees, 7m, "fee")),
            LegsOf(result, InKindCorrections.Destination));

        // Two corrections, each owned by its brokerage, each with its postings from 0.
        Assert.NotNull(result.SourceCorrectionHeaderId);
        Assert.NotNull(result.DestinationCorrectionHeaderId);
        var sourceCorrection = result.SourceCorrectionHeaderId!.Value;
        var destCorrection = result.DestinationCorrectionHeaderId!.Value;
        Assert.NotEqual(sourceCorrection, destCorrection);
        Assert.Equal(rig.Source, await OwnerAsync(sourceCorrection));
        Assert.Equal(rig.Dest, await OwnerAsync(destCorrection));
        Assert.Equal([(0, rig.Dest, -z.Sale, "transfer"), (0, rig.Source, z.Sale, "transfer")], await StoredLegsAsync(sourceCorrection));
        Assert.Equal([(0, rig.Dest, -7m, "fee"), (0, rig.Fees, 7m, "fee")], await StoredLegsAsync(destCorrection));
        await using (var db = Db.NewDbContext())
        {
            var conversion = await db.InKindConversions.AsNoTracking().SingleAsync(c => c.TransferHeaderId == result.TransferHeaderId);
            Assert.Equal((sourceCorrection, destCorrection),
                (conversion.SourceCorrectionHeaderId!.Value, conversion.DestinationCorrectionHeaderId!.Value));
            var headers = await db.TxnHeaders.AsNoTracking().Where(h => h.Id == sourceCorrection || h.Id == destCorrection).ToListAsync();
            Assert.Equal(2, headers.Count);
            // Both at the sale's instant and with the sale's entered tax date, the
            // destination's too, not the buy's.
            Assert.All(headers, h =>
            {
                Assert.Equal("transfer", h.Action);
                Assert.Equal(Utc(2024, 6, 1), h.PostedAt);
                Assert.Equal(saleTaxDate, h.TransactedAt);
            });
        }

        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_sale_into_one_account_and_a_buy_from_another_convert_with_a_correction_per_brokerage(Boundary.Position p)
    {
        var z = new Size(p);
        // A sellx whose proceeds go to one bank account and a buyx drawing on another: each
        // brokerage's own line to its bank is carried by the correction it owns, and the cash
        // the shares were paired with is re-paired on the source's.
        await using var rig = await RigAsync();
        var bankA = await rig.Ledger.AddBankAccountAsync("Account A");
        var bankB = await rig.Ledger.AddBankAccountAsync("Account B");
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sellx", -z.Q, z.Sale, Utc(2024, 6, 1), transfer: bankA.Id);
        var buy = await rig.TradeAsync(rig.Dest, "buyx", z.Q, z.Sale, Utc(2024, 6, 1), transfer: bankB.Id);
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Equal(
            Ordered(
                Leg(InKindCorrections.Source, rig.Source, -z.Sale, "transfer"), Leg(InKindCorrections.Source, bankA.Id, z.Sale, "transfer"),
                Leg(InKindCorrections.Source, rig.Source, z.Sale, "transfer"), Leg(InKindCorrections.Source, rig.Dest, -z.Sale, "transfer")),
            LegsOf(result, InKindCorrections.Source));
        Assert.Equal(
            Ordered(Leg(InKindCorrections.Destination, rig.Dest, z.Sale, "transfer"), Leg(InKindCorrections.Destination, bankB.Id, -z.Sale, "transfer")),
            LegsOf(result, InKindCorrections.Destination));
        Assert.Equal(rig.Source, await OwnerAsync(result.SourceCorrectionHeaderId!.Value));
        Assert.Equal(rig.Dest, await OwnerAsync(result.DestinationCorrectionHeaderId!.Value));
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_sale_and_a_buy_whose_cash_is_on_neither_brokerage_are_refused_and_nothing_changes(Boundary.Position p)
    {
        var z = new Size(p);
        // No writer of this app pairs a trade's shares with another brokerage's cash; the seed
        // writes that shape itself. The sale's shares are paired with a third brokerage's cash
        // and the buy's with a fourth's, each row owned by the brokerage its cash is on, so
        // ADR-0108 holds for both. The line that re-pairs their cash touches neither the
        // source nor the destination: no correction could own it with its owner on it.
        await using var rig = await RigAsync();
        var third = await rig.Ledger.AddInvestmentAccountAsync("Third");
        var fourth = await rig.Ledger.AddInvestmentAccountAsync("Fourth");
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sellShares = await rig.Ledger.AddInvestmentSellAsync(third.Id, rig.SourceHoldings, rig.Security, z.Q, z.Sale / z.Q, Utc(2024, 6, 1));
        var buyShares = await rig.Ledger.AddInvestmentBuyAsync(fourth.Id, rig.DestHoldings, rig.Security, z.Q, z.Sale / z.Q, Utc(2024, 6, 1));
        Guid sell, buy;
        await using (var db = Db.NewDbContext())
        {
            sell = await db.TxnLegs.AsNoTracking().Where(l => l.Id == sellShares).Select(l => l.HeaderId).SingleAsync();
            buy = await db.TxnLegs.AsNoTracking().Where(l => l.Id == buyShares).Select(l => l.HeaderId).SingleAsync();
        }
        await OriginatingAccountCheck.AssertHoldsAsync(Db, rig.Ledger.LedgerId);
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.Equal(InKindConversionRefusals.CashOffBothBrokerages, result.Refusal);
        Assert.Contains(third.Id.ToString(), result.RefusalDetail, StringComparison.Ordinal);
        Assert.Contains(fourth.Id.ToString(), result.RefusalDetail, StringComparison.Ordinal);
        Assert.Contains("shares are paired with cash on account", result.RefusalDetail, StringComparison.Ordinal);
        Assert.Contains("cash on its own brokerage", result.RefusalDetail, StringComparison.Ordinal);
        Assert.Null(result.TransferHeaderId);
        Assert.Empty(result.Correction);
        await using (var db = Db.NewDbContext())
        {
            Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
            Assert.False(await db.TxnHeaders.AnyAsync(h => h.LedgerId == rig.Ledger.LedgerId && h.Action == "transfer_shares"));
            Assert.False(await db.InKindConversions.AnyAsync(c => c.LedgerId == rig.Ledger.LedgerId));
        }
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Cash_re_paired_off_the_source_goes_on_the_destinations_correction_alone_and_the_undo_restores_it(Boundary.Position p)
    {
        var z = new Size(p);
        // No writer of this app pairs a sale's shares with another brokerage's cash; the seed
        // writes that shape itself, owned by the brokerage its cash is on, so ADR-0108 holds.
        // The buy is an ordinary one on the destination. The line that re-pairs their cash
        // touches the destination and not the source: the destination's correction carries
        // it, and the source, with no line to carry, has none.
        await using var rig = await RigAsync();
        var third = await rig.Ledger.AddInvestmentAccountAsync("Third");
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sellShares = await rig.Ledger.AddInvestmentSellAsync(third.Id, rig.SourceHoldings, rig.Security, z.Q, z.Sale / z.Q, Utc(2024, 6, 1));
        await rig.Ledger.RecomputeHoldingsAsync();
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1));
        Guid sell;
        await using (var db = Db.NewDbContext())
            sell = await db.TxnLegs.AsNoTracking().Where(l => l.Id == sellShares).Select(l => l.HeaderId).SingleAsync();
        await AssertHealthyAsync(rig.Ledger.LedgerId);
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);
        var sharesBefore = await SharesAsync(rig);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Null(result.SourceCorrectionHeaderId);
        Assert.NotNull(result.DestinationCorrectionHeaderId);
        var correction = result.DestinationCorrectionHeaderId!.Value;
        Assert.Equal(
            Ordered(Leg(InKindCorrections.Destination, rig.Dest, -z.Sale, "transfer"), Leg(InKindCorrections.Destination, third.Id, z.Sale, "transfer")),
            result.Correction.OrderBy(l => l.Amount).ThenBy(l => l.AccountId).ToList());
        Assert.Equal(rig.Dest, await OwnerAsync(correction));
        Assert.Equal([(0, rig.Dest, -z.Sale, "transfer"), (0, third.Id, z.Sale, "transfer")], await StoredLegsAsync(correction));
        await using (var db = Db.NewDbContext())
        {
            var conversion = await db.InKindConversions.AsNoTracking().SingleAsync(c => c.TransferHeaderId == result.TransferHeaderId);
            Assert.Null(conversion.SourceCorrectionHeaderId);
            Assert.Equal(correction, conversion.DestinationCorrectionHeaderId);
        }
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        await AssertHealthyAsync(rig.Ledger.LedgerId);

        // Deleting the transfer undoes a conversion with only the destination's correction.
        var undo = await rig.Client.DeleteAsync($"{rig.Url}/{result.TransferHeaderId}");
        Assert.Equal(HttpStatusCode.OK, undo.StatusCode);

        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        Assert.Equal(sharesBefore, await SharesAsync(rig));
        await using (var db = Db.NewDbContext())
        {
            Assert.False(await db.TxnHeaders.AnyAsync(h => h.Id == result.TransferHeaderId || h.Id == correction));
            Assert.False(await db.TxnLegs.AnyAsync(l => l.HeaderId == correction));
            Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
            Assert.False(await db.InKindConversions.AnyAsync(c => c.LedgerId == rig.Ledger.LedgerId));
            Assert.False(await db.InKindConversionOriginals.AnyAsync(o => o.LedgerId == rig.Ledger.LedgerId));
        }
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    /// <summary>The shares each holdings account of the test's ledger holds.</summary>
    private async Task<(decimal Source, decimal Dest)> SharesAsync(Rig rig)
    {
        await using var db = Db.NewDbContext();
        var held = await db.Holdings.AsNoTracking()
            .Where(h => (h.AccountId == rig.SourceHoldings || h.AccountId == rig.DestHoldings) && h.SecurityId == rig.Security)
            .ToDictionaryAsync(h => h.AccountId, h => h.Quantity);
        return (held.GetValueOrDefault(rig.SourceHoldings), held.GetValueOrDefault(rig.DestHoldings));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_buy_line_off_the_destination_brokerage_is_refused_and_nothing_changes(Boundary.Position p)
    {
        var z = new Size(p);
        // No writer of this app pays a buy's fee from another brokerage than the buy's; the
        // test moves the fee's cash line there itself. The buy then breaks ADR-0108 on its own,
        // and no correction the destination owns could carry that posting with its owner on it.
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1), fee: 7m);
        await using (var db = Db.NewServiceFactory().Create())
        {
            var feeCash = await db.TxnLegs.SingleAsync(l => l.HeaderId == buy && l.AccountId == rig.Dest && l.PostingRole == "fee");
            feeCash.AccountId = rig.Source;
            await db.SaveUncheckedUnderGuardAsync(rig.Ledger.LedgerId,
                "a buy's fee paid from the other brokerage, a shape no writer of this app makes");
        }

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.Equal(InKindConversionRefusals.LineOffItsBrokerage, result.Refusal);
        Assert.Contains(buy.ToString(), result.RefusalDetail, StringComparison.Ordinal);
        Assert.Contains(rig.Dest.ToString(), result.RefusalDetail, StringComparison.Ordinal);
        await using (var db = Db.NewDbContext())
        {
            Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
            Assert.False(await db.InKindConversions.AnyAsync(c => c.LedgerId == rig.Ledger.LedgerId));
        }
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Cash_inside_the_buy_needs_no_correction(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        // The buy draws its cash from the source itself.
        var buy = await rig.TradeAsync(rig.Dest, "buyx", z.Q, z.Sale, Utc(2024, 6, 1), transfer: rig.Source);
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Null(result.SourceCorrectionHeaderId);
        Assert.Null(result.DestinationCorrectionHeaderId);
        Assert.Empty(result.Correction);
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task One_sale_and_two_buys_that_add_up_convert_as_one_unit(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        await rig.CashAsync(rig.Source, rig.Dest, z.Sale, Utc(2024, 6, 1));
        var firstAmount = Size.Money(z.Sale, 0.6m);
        var first = await rig.TradeAsync(rig.Dest, "buy", z.Part(0.6m), firstAmount, Utc(2024, 6, 1));
        var second = await rig.TradeAsync(rig.Dest, "buy", z.Q - z.Part(0.6m), z.Sale - firstAmount, Utc(2024, 6, 1));
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);

        await using (var reporting = Db.NewDbContext())
        {
            var unit = Assert.Single(await new InvestmentReportingRepository(reporting, TimeProvider.System)
                .FindInKindTransferCandidatesAsync(rig.Ledger.LedgerId));
            Assert.True(unit.Convertible);
            Assert.Equal(sell, unit.SellHeaderId);
            Assert.Equal(new[] { first, second }.Order(), unit.BuyHeaderIds.Order());
        }

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger.UserId, rig.Ledger.LedgerId, sell, [first, second]);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Equal(4, result.Correction.Count);
        // One re-paired transfer per buy, both on the source's correction.
        Assert.All(result.Correction, l => Assert.Equal(InKindCorrections.Source, l.Correction));
        Assert.NotNull(result.SourceCorrectionHeaderId);
        Assert.Null(result.DestinationCorrectionHeaderId);
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_sale_and_buy_on_different_days_convert_when_their_cash_nets_to_zero(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buyx", z.Q, z.Sale, Utc(2024, 6, 2), transfer: rig.Source);
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Null(result.SourceCorrectionHeaderId);
        Assert.Null(result.DestinationCorrectionHeaderId);
        // The one-day cash the fake pair left goes: the source no longer holds the sale's
        // proceeds overnight. Every account's total is as it was.
        var cashAfter = await DailyCashAsync(rig.Ledger.LedgerId);
        Assert.False(cashAfter.ContainsKey((rig.Source, new DateOnly(2024, 6, 1))));
        Assert.False(cashAfter.ContainsKey((rig.Source, new DateOnly(2024, 6, 2))));
        Assert.Equal(cashBefore.Where(c => c.Key.Item1 == rig.Source).Sum(c => c.Value),
            cashAfter.Where(c => c.Key.Item1 == rig.Source).Sum(c => c.Value));
        await using var db = Db.NewDbContext();
        var transfer = await db.TxnHeaders.AsNoTracking().SingleAsync(h => h.Id == result.TransferHeaderId);
        Assert.Equal(Utc(2024, 6, 1), transfer.PostedAt);
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    /// <summary>The arriving legs' carried lots of one transfer: shares, purchase instant
    /// and unit cost.</summary>
    private async Task<List<(decimal Quantity, DateTime AcquiredAt, decimal UnitCost)>> CarriedAsync(Guid transferId)
    {
        await using var db = Db.NewDbContext();
        return (await db.TxnLegs.AsNoTracking()
                .Where(l => l.HeaderId == transferId && l.Quantity > 0m)
                .Select(l => new { Quantity = l.Quantity!.Value, l.CarriedAcquiredAt, l.CarriedUnitCost })
                .ToListAsync())
            .Select(l => (l.Quantity, l.CarriedAcquiredAt!.Value, l.CarriedUnitCost!.Value))
            .OrderBy(l => l.Item2).ThenBy(l => l.Quantity)
            .ToList();
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_convert_and_its_undo_re_plan_a_later_transfer_whose_lots_the_buy_held(Boundary.Position p)
    {
        var z = new Size(p);
        var half = z.Part(0.5m);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        // The unit's buy, a month before its sale, drawing on the source's cash; the
        // destination buys half as many more of its own two weeks later.
        var buy = await rig.TradeAsync(rig.Dest, "buyx", z.Q, z.Sale, Utc(2024, 5, 1), transfer: rig.Source);
        await rig.TradeAsync(rig.Dest, "buy", half, z.Cost, Utc(2024, 5, 15));
        // A move of half back from the destination, between the buy and the sale, takes the
        // unit's buy first.
        var back = await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.Dest, Action = "transfer_shares", SecurityId = rig.Security,
            Shares = half, TransferAccountId = rig.Source, PostedAt = Utc(2024, 5, 20),
        });
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        Assert.Equal([(half, Utc(2024, 5, 1), Size.UnitCost(z.Sale, z.Q))], await CarriedAsync(back));

        // Converted, the buy leaves the destination's walk at its own date, before the move,
        // and the shares arrive only on the sale's date, after it: the move now takes the
        // destination's own lot. The transfer's create sees only the sale's date, so the
        // convert re-plans it, its basis declared free in the convert's guard.
        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);
        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Equal([(half, Utc(2024, 5, 15), Size.UnitCost(z.Cost, half))], await CarriedAsync(back));
        await AssertHealthyAsync(rig.Ledger.LedgerId);

        // The undo brings the buy back to its date, and the move takes it again.
        var undo = await rig.Client.DeleteAsync($"{rig.Url}/{result.TransferHeaderId}");
        Assert.True(undo.StatusCode == HttpStatusCode.OK, await undo.Content.ReadAsStringAsync());
        Assert.Equal([(half, Utc(2024, 5, 1), Size.UnitCost(z.Sale, z.Q))], await CarriedAsync(back));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Shares_that_differ_by_a_thousandth_are_refused_and_nothing_changes(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q - 0.001m, z.Sale, Utc(2024, 6, 1));

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.Equal(InKindConversionRefusals.SharesDiffer, result.Refusal);
        Assert.Contains("-0.001", result.RefusalDetail, StringComparison.Ordinal);
        await using var db = Db.NewDbContext();
        Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Cash_that_does_not_pair_off_is_refused_naming_the_difference(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale - 100m, Utc(2024, 6, 1));

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.Equal(InKindConversionRefusals.CashNotNetted, result.Refusal);
        Assert.Contains("difference 100", result.RefusalDetail, StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Deleting_the_transfer_undoes_the_conversion_exactly(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1), fee: 7m);
        await rig.CashAsync(rig.Source, rig.Dest, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1));
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);
        decimal gainBefore;
        await using (var db = Db.NewDbContext())
            gainBefore = await db.RealizedGains.AsNoTracking().Where(g => g.LedgerId == rig.Ledger.LedgerId).SumAsync(g => g.RealizedGain);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);
        Assert.True(result.Ok, result.RefusalDetail);
        Assert.NotNull(result.SourceCorrectionHeaderId);
        await AssertHealthyAsync(rig.Ledger.LedgerId);
        var undo = await rig.Client.DeleteAsync($"{rig.Url}/{result.TransferHeaderId}");
        Assert.Equal(HttpStatusCode.OK, undo.StatusCode);

        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        await using (var db = Db.NewDbContext())
        {
            Assert.False(await db.TxnHeaders.AnyAsync(h => h.Id == result.TransferHeaderId || h.Id == result.SourceCorrectionHeaderId));
            Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
            Assert.False(await db.InKindConversions.AnyAsync(c => c.LedgerId == rig.Ledger.LedgerId));
            Assert.Equal(gainBefore, await db.RealizedGains.AsNoTracking().Where(g => g.LedgerId == rig.Ledger.LedgerId).SumAsync(g => g.RealizedGain));
        }
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    /// <summary>Every account's cleared money per UTC day: what a reconciled register's
    /// cleared balance is built from.</summary>
    private async Task<Dictionary<(Guid, DateOnly), decimal>> DailyClearedAsync(Guid ledgerId)
    {
        await using var db = Db.NewDbContext();
        return (await (from l in db.TxnLegs.AsNoTracking()
                       join h in db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                       join r in db.TxnLegRecon.AsNoTracking() on l.Id equals r.LegId
                       where h.LedgerId == ledgerId && !h.IsHidden && h.IsMergedInto == null && !h.IsRecurringTemplate
                             && !h.IsPending && r.Status == "cleared" && l.Quantity == null
                       select new { l.AccountId, h.PostedAt, l.Amount })
                .ToListAsync())
            .GroupBy(l => (l.AccountId, HeaderDates.UtcDay(l.PostedAt)))
            .Where(g => g.Sum(l => l.Amount) != 0m)
            .ToDictionary(g => g.Key, g => g.Sum(l => l.Amount));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_unit_whose_cash_nets_but_whose_cleared_cash_does_not_keeps_every_cleared_balance(Boundary.Position p)
    {
        var z = new Size(p);
        // A sale whose cash is cleared on the source's statement, and a buyx on the other
        // brokerage drawing from the source, not yet cleared: live cash nets to zero on every
        // account, cleared cash does not. The correction carries each line's own status.
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buyx", z.Q, z.Sale, Utc(2024, 6, 1), transfer: rig.Source);
        var cleared = await rig.Client.PutAsJsonAsync($"/api/ledgers/{rig.Ledger.LedgerId}/transactions/{sell}/recon-status",
            new SetReconStatusRequest { Status = "cleared", AccountId = rig.Source });
        Assert.True(cleared.IsSuccessStatusCode, await cleared.Content.ReadAsStringAsync());
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);
        var clearedBefore = await DailyClearedAsync(rig.Ledger.LedgerId);
        Assert.NotEmpty(clearedBefore);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        // The sale's cleared cash is re-paired on the source's correction; the buyx's own line
        // to the source is the buy's, on the destination's.
        Assert.NotNull(result.SourceCorrectionHeaderId);
        Assert.NotNull(result.DestinationCorrectionHeaderId);
        Assert.Contains(result.Correction, l => l.Correction == InKindCorrections.Source && l.AccountId == rig.Source && l.Amount == z.Sale && l.Cleared);
        Assert.Contains(result.Correction, l => l.Correction == InKindCorrections.Destination && l.AccountId == rig.Source && l.Amount == -z.Sale && !l.Cleared);
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        Assert.Equal(clearedBefore, await DailyClearedAsync(rig.Ledger.LedgerId));
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Deleting_the_transfer_removes_both_corrections_and_restores_every_balance_exactly(Boundary.Position p)
    {
        var z = new Size(p);
        // A fee on each side, and each brokerage's cash cleared on its statement: the convert
        // writes a correction per brokerage, and the undo removes both.
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1), fee: 7m);
        await rig.CashAsync(rig.Source, rig.Dest, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1), fee: 3m);
        foreach (var (header, account) in new[] { (sell, rig.Source), (buy, rig.Dest) })
        {
            var cleared = await rig.Client.PutAsJsonAsync($"/api/ledgers/{rig.Ledger.LedgerId}/transactions/{header}/recon-status",
                new SetReconStatusRequest { Status = "cleared", AccountId = account });
            Assert.True(cleared.IsSuccessStatusCode, await cleared.Content.ReadAsStringAsync());
        }
        var cashBefore = await DailyCashAsync(rig.Ledger.LedgerId);
        var clearedBefore = await DailyClearedAsync(rig.Ledger.LedgerId);
        Assert.NotEmpty(clearedBefore);
        decimal gainBefore;
        await using (var db = Db.NewDbContext())
            gainBefore = await db.RealizedGains.AsNoTracking().Where(g => g.LedgerId == rig.Ledger.LedgerId).SumAsync(g => g.RealizedGain);

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);
        Assert.True(result.Ok, result.RefusalDetail);
        Assert.NotNull(result.SourceCorrectionHeaderId);
        Assert.NotNull(result.DestinationCorrectionHeaderId);
        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        Assert.Equal(clearedBefore, await DailyClearedAsync(rig.Ledger.LedgerId));
        await AssertHealthyAsync(rig.Ledger.LedgerId);

        var undo = await rig.Client.DeleteAsync($"{rig.Url}/{result.TransferHeaderId}");
        Assert.Equal(HttpStatusCode.OK, undo.StatusCode);

        Assert.Equal(cashBefore, await DailyCashAsync(rig.Ledger.LedgerId));
        Assert.Equal(clearedBefore, await DailyClearedAsync(rig.Ledger.LedgerId));
        await using (var db = Db.NewDbContext())
        {
            Guid[] created = [result.TransferHeaderId!.Value, result.SourceCorrectionHeaderId!.Value, result.DestinationCorrectionHeaderId!.Value];
            Assert.False(await db.TxnHeaders.AnyAsync(h => created.Contains(h.Id)));
            Assert.False(await db.TxnLegs.AnyAsync(l => created.Contains(l.HeaderId)));
            Assert.False(await db.TxnHeaders.AnyAsync(h => (h.Id == sell || h.Id == buy) && h.IsHidden));
            Assert.False(await db.InKindConversions.AnyAsync(c => c.LedgerId == rig.Ledger.LedgerId));
            Assert.False(await db.InKindConversionOriginals.AnyAsync(o => o.LedgerId == rig.Ledger.LedgerId));
            Assert.Equal(gainBefore, await db.RealizedGains.AsNoTracking().Where(g => g.LedgerId == rig.Ledger.LedgerId).SumAsync(g => g.RealizedGain));
        }
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_destination_correction_is_locked_and_its_cleared_status_stays_its_accounts(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1), fee: 7m);
        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);
        Assert.True(result.Ok, result.RefusalDetail);
        Assert.NotNull(result.DestinationCorrectionHeaderId);
        var correction = result.DestinationCorrectionHeaderId!.Value;
        var bank = $"/api/ledgers/{rig.Ledger.LedgerId}/transactions";
        var legsBefore = await StoredLegsAsync(correction);

        async Task AssertLockedAsync(string what, Task<HttpResponseMessage> send)
        {
            var response = await send;
            var body = await response.Content.ReadAsStringAsync();
            Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"{what}: {(int)response.StatusCode} {body}");
            using var doc = JsonDocument.Parse(body);
            Assert.Equal("in-kind-row-locked", doc.RootElement.GetProperty("code").GetString());
        }
        await AssertLockedAsync("investment DELETE", rig.Client.DeleteAsync($"{rig.Url}/{correction}"));
        await AssertLockedAsync("DELETE", rig.Client.DeleteAsync($"{bank}/{correction}"));
        await AssertLockedAsync("PATCH payee", rig.Client.PatchAsJsonAsync($"{bank}/{correction}", new { payee = "Payee B" }));
        await AssertLockedAsync("bulk-delete", rig.Client.PostAsJsonAsync($"{bank}/bulk-delete",
            new { selection = new { kind = "explicit", accountId = rig.Dest, headerIds = new[] { correction } } }));
        Assert.Equal(legsBefore, await StoredLegsAsync(correction));

        // Its cleared status is the destination's to set.
        var cleared = await rig.Client.PutAsJsonAsync($"{bank}/{correction}/recon-status",
            new SetReconStatusRequest { Status = "cleared", AccountId = rig.Dest });
        Assert.True(cleared.IsSuccessStatusCode, await cleared.Content.ReadAsStringAsync());
        await using (var db = Db.NewDbContext())
            Assert.Equal("cleared", await (from l in db.TxnLegs.AsNoTracking()
                                           join r in db.TxnLegRecon.AsNoTracking() on l.Id equals r.LegId
                                           where l.HeaderId == correction && l.AccountId == rig.Dest
                                           select r.Status).SingleAsync());
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }

    private async Task<IReadOnlyList<InKindTransferCandidate>> CandidatesAsync(Guid ledgerId)
    {
        await using var reporting = Db.NewDbContext();
        var found = await new InvestmentReportingRepository(reporting, TimeProvider.System).FindInKindTransferCandidatesAsync(ledgerId);
        // What the MCP tool returns: the list must serialize whatever rows it holds.
        _ = JsonSerializer.Serialize(found);
        return found;
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_finder_lists_a_sale_with_no_buy_left_and_buys_with_no_sale_left_without_inventing_ids(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", 2m * z.Q, 2m * z.Cost, Utc(2020, 1, 1));
        // Day one: two sales, of the position and a fraction of a share, and one buy of the
        // position on the other brokerage.
        var whole = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var fraction = await rig.TradeAsync(rig.Source, "sell", -0.345m, Size.Money(z.Sale / z.Q, 0.345m), Utc(2024, 6, 1));
        var moved = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1));
        // Day two: one sale of half, and buys of half and a fifth on the other brokerage.
        var sale = await rig.TradeAsync(rig.Source, "sell", -z.Part(0.5m), Size.Money(z.Sale, 0.5m), Utc(2024, 7, 1));
        var match = await rig.TradeAsync(rig.Dest, "buy", z.Part(0.5m), Size.Money(z.Sale, 0.5m), Utc(2024, 7, 1));
        var extra = await rig.TradeAsync(rig.Dest, "buy", z.Part(0.2m), Size.Money(z.Sale, 0.2m), Utc(2024, 7, 1));

        var found = await CandidatesAsync(rig.Ledger.LedgerId);

        var unit = Assert.Single(found, c => c.SellHeaderId == whole);
        Assert.True(unit.Convertible);
        Assert.Equal([moved], unit.BuyHeaderIds);
        var alone = Assert.Single(found, c => c.SellHeaderId == fraction);
        Assert.False(alone.Convertible);
        Assert.Empty(alone.BuyHeaderIds);
        Assert.Null(alone.BuyHeaderId);
        Assert.Equal(0.345m, alone.Quantity);
        Assert.True(Assert.Single(found, c => c.SellHeaderId == sale).Convertible);
        var unmatched = Assert.Single(found, c => c.SellHeaderId is null);
        Assert.False(unmatched.Convertible);
        Assert.Equal([extra], unmatched.BuyHeaderIds);
        Assert.Null(unmatched.Quantity);
        Assert.Contains("no sale", unmatched.Reason, StringComparison.Ordinal);
        Assert.DoesNotContain(found, c => c.SellHeaderId == Guid.Empty);
        Assert.Contains(found, c => c.BuyHeaderIds.Contains(match));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_finder_does_not_offer_a_buy_that_two_sales_on_other_brokerages_both_match(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        var third = await rig.Ledger.AddInvestmentAccountAsync("Third");
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        await rig.TradeAsync(third.Id, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var fromSource = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var fromThird = await rig.TradeAsync(third.Id, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1));

        var found = await CandidatesAsync(rig.Ledger.LedgerId);

        foreach (var sold in new[] { fromSource, fromThird })
        {
            var proposal = Assert.Single(found, c => c.SellHeaderId == sold);
            Assert.False(proposal.Convertible);
            Assert.Equal("the buy matches sales on more than one brokerage", proposal.Reason);
        }
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_cross_day_unit_whose_cleared_cash_does_not_net_is_refused_with_its_reason(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 30));
        var buy = await rig.TradeAsync(rig.Dest, "buyx", z.Q, z.Sale, Utc(2024, 7, 1), transfer: rig.Source);
        var cleared = await rig.Client.PutAsJsonAsync($"/api/ledgers/{rig.Ledger.LedgerId}/transactions/{sell}/recon-status",
            new SetReconStatusRequest { Status = "cleared", AccountId = rig.Source });
        Assert.True(cleared.IsSuccessStatusCode, await cleared.Content.ReadAsStringAsync());

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.Equal(InKindConversionRefusals.CrossDayCashNotNetted, result.Refusal);
        Assert.Contains("cleared", result.RefusalDetail, StringComparison.Ordinal);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_editors_leg_read_gives_each_leg_of_a_transfer_of_shares_its_own_shares(Boundary.Position p)
    {
        var z = new Size(p);
        // The editor rebuilds a transfer of shares from its legs (legsToDraft): in each
        // posting, the leg with shares is the holdings line, and the one without is its
        // brokerage. A read that filled a leg's shares from its sibling, as the register's
        // view does, made both legs read as holdings and the editor open blank.
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Part(0.4m), Size.Money(z.Cost, 0.4m), Utc(2020, 1, 1));
        await rig.TradeAsync(rig.Source, "buy", z.Q - z.Part(0.4m), z.Cost - Size.Money(z.Cost, 0.4m), Utc(2021, 1, 1));
        var transfer = await rig.PostAsync(new()
        {
            BrokerageAccountId = rig.Source, Action = "transfer_shares", SecurityId = rig.Security, Shares = z.Q,
            TransferAccountId = rig.Dest, PostedAt = Utc(2024, 6, 1),
        });

        var legs = await rig.Client.GetFromJsonAsync<JsonElement>(
            $"/api/ledgers/{rig.Ledger.LedgerId}/transactions/{transfer}/legs");
        var postings = legs.EnumerateArray()
            .GroupBy(l => l.GetProperty("legIndex").GetInt32())
            .ToList();
        Assert.NotEmpty(postings);
        var moved = new Dictionary<Guid, decimal>();
        foreach (var posting in postings)
        {
            var withShares = posting.Where(l => l.GetProperty("quantity").ValueKind == JsonValueKind.Number).ToList();
            var holdings = Assert.Single(withShares);
            var cash = Assert.Single(posting, l => l.GetProperty("quantity").ValueKind == JsonValueKind.Null);
            Assert.Equal(JsonValueKind.Null, cash.GetProperty("securityId").ValueKind);
            Assert.Equal(rig.Security, holdings.GetProperty("securityId").GetGuid());
            var brokerage = cash.GetProperty("accountId").GetGuid();
            Assert.Contains(brokerage, new[] { rig.Source, rig.Dest });
            Assert.Equal(brokerage == rig.Source ? rig.SourceHoldings : rig.DestHoldings, holdings.GetProperty("accountId").GetGuid());
            moved[brokerage] = moved.GetValueOrDefault(brokerage) + holdings.GetProperty("quantity").GetDecimal();
        }
        Assert.Equal(-z.Q, moved[rig.Source]);
        Assert.Equal(z.Q, moved[rig.Dest]);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_conversions_rows_are_locked_and_its_transfer_takes_memo_edits_only(Boundary.Position p)
    {
        var z = new Size(p);
        await using var rig = await RigAsync();
        await rig.TradeAsync(rig.Source, "buy", z.Q, z.Cost, Utc(2020, 1, 1));
        var sell = await rig.TradeAsync(rig.Source, "sell", -z.Q, z.Sale, Utc(2024, 6, 1));
        var buy = await rig.TradeAsync(rig.Dest, "buy", z.Q, z.Sale, Utc(2024, 6, 1));
        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);
        Assert.True(result.Ok, result.RefusalDetail);

        // An original and the correction are not found by an edit or a delete.
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await rig.Client.DeleteAsync($"{rig.Url}/{sell}")).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await rig.Client.DeleteAsync($"{rig.Url}/{result.SourceCorrectionHeaderId}")).StatusCode);
        var editOriginal = await rig.Client.PatchAsJsonAsync($"{rig.Url}/{buy}", new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Dest, Action = "buy", SecurityId = rig.Security, Shares = z.Q, Amount = z.Sale, PostedAt = Utc(2024, 6, 1),
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, editOriginal.StatusCode);

        // The transfer takes a memo, and keeps its lots and its conversion.
        var memo = await rig.Client.PatchAsJsonAsync($"{rig.Url}/{result.TransferHeaderId}", new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Source, Action = "transfer_shares", SecurityId = rig.Security, Shares = z.Q,
            TransferAccountId = rig.Dest, PostedAt = Utc(2024, 6, 1), Memo = "rolled over",
        });
        Assert.True(memo.IsSuccessStatusCode, await memo.Content.ReadAsStringAsync());

        // A new share count would leave the corrections behind: refused.
        var shares = await rig.Client.PatchAsJsonAsync($"{rig.Url}/{result.TransferHeaderId}", new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Source, Action = "transfer_shares", SecurityId = rig.Security, Shares = z.Part(0.5m),
            TransferAccountId = rig.Dest, PostedAt = Utc(2024, 6, 1),
        });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, shares.StatusCode);
        using var doc = JsonDocument.Parse(await shares.Content.ReadAsStringAsync());
        Assert.Equal("in-kind-transfer-shape-locked", doc.RootElement.GetProperty("code").GetString());

        // Memo and tags only: a payee, a check number or a tax date stays as the conversion wrote it.
        PatchInvestmentTransactionRequest Edit(string? payee = null, string? checkNumber = null, DateTime? transactedAt = null) => new()
        {
            BrokerageAccountId = rig.Source, Action = "transfer_shares", SecurityId = rig.Security, Shares = z.Q,
            TransferAccountId = rig.Dest, PostedAt = Utc(2024, 6, 1), Memo = "rolled over",
            Payee = payee, CheckNumber = checkNumber, TransactedAt = transactedAt,
        };
        foreach (var edit in new[] { Edit(payee: "Payee B"), Edit(checkNumber: "1001"), Edit(transactedAt: Utc(2024, 5, 31)) })
        {
            var header = await rig.Client.PatchAsJsonAsync($"{rig.Url}/{result.TransferHeaderId}", edit);
            Assert.Equal(HttpStatusCode.UnprocessableEntity, header.StatusCode);
            using var refused = JsonDocument.Parse(await header.Content.ReadAsStringAsync());
            Assert.Equal("in-kind-transfer-shape-locked", refused.RootElement.GetProperty("code").GetString());
        }
        await AssertHealthyAsync(rig.Ledger.LedgerId);
    }
}
