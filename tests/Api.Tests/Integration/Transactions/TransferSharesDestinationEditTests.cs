using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Errors;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Domain.Annotations;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// A transfer of shares edited from its destination's register (ADR-0119 D14). The
/// editor sends what it sends from the source's: the source as the brokerage and the
/// destination as the transfer account, the register it was opened from only as
/// <c>?account_id=</c>. An untouched save keeps the transfer exactly as it is; a memo or
/// tag edit is the event's one value, shown on both registers; a body naming the
/// destination on both sides is refused. Every ledger here is synthetic.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class TransferSharesDestinationEditTests : DatabaseTest
{
    public TransferSharesDestinationEditTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    private static readonly DateTime MovedOn = Utc(2022, 1, 1);

    private sealed record Rig(SyntheticLedger Ledger, HttpClient Client, ApiFactory Factory,
        Guid Source, Guid Dest, Guid Security, Guid Transfer, decimal Moved) : IAsyncDisposable
    {
        public string Api => $"/api/ledgers/{Ledger.LedgerId}";

        /// <summary>The editor's save of the transfer as it opened, from
        /// <paramref name="register"/>: the wire body the SPA sends (validation.ts
        /// draftToPatchRequest), with memo and tags only when given.</summary>
        public Task<HttpResponseMessage> SaveAsync(Guid register, Guid brokerage, Guid transfer,
            string? memo = null, string[]? tags = null)
        {
            var body = new Dictionary<string, object?>
            {
                ["brokerageAccountId"] = brokerage,
                ["postedAt"] = MovedOn,
                ["transactedAt"] = null,
                ["action"] = "transfer_shares",
                ["payee"] = null,
                ["checkNumber"] = null,
                ["securityId"] = Security,
                ["shares"] = Moved,
                ["price"] = null,
                ["amount"] = null,
                ["categoryAccountId"] = null,
                ["transferAccountId"] = transfer,
                ["feeAccountId"] = null,
                ["feeAmount"] = null,
            };
            if (memo is not null) body["memo"] = memo;
            if (tags is not null) body["tags"] = tags;
            return Client.PatchAsJsonAsync($"{Api}/investment-transactions/{Transfer}?account_id={register}", body);
        }

        /// <summary>The transfer's rows on <paramref name="account"/>'s register.</summary>
        public async Task<List<RegisterRowDto>> RowsOnAsync(Guid account)
        {
            var resp = await Client.GetAsync($"{Api}/transactions?account_id={account}&limit=500");
            Assert.True(resp.IsSuccessStatusCode, await resp.Content.ReadAsStringAsync());
            var page = (await resp.Content.ReadFromJsonAsync<RegisterPage>())!;
            return [.. RowsOf(page.Entries)];
        }

        public IEnumerable<RegisterRowDto> RowsOf(IEnumerable<RegisterEntryDto> entries) =>
            entries.SelectMany(e => e.Txn is { } t ? [t] : e.Legs!).Where(r => r.HeaderId == Transfer);

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }
    }

    private sealed record SavedEntries(List<RegisterEntryDto> Entries);

    /// <summary>A source holding two lots of the position's count and a destination holding
    /// half of one, then one and a half lots moved in kind: the whole first lot and half the
    /// second. At <see cref="Boundary.LargeFractional"/> every count is fractional and every
    /// lot's cost carries twelve places (engineering standards 5.2.1).</summary>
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

        async Task<Guid> PostAsync(CreateInvestmentTransactionRequest req)
        {
            var resp = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions", req);
            Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
            return (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
        }

        var moved = p.Quantity * 1.5m;
        await PostAsync(new() { BrokerageAccountId = source.Id, Action = "buy", SecurityId = security, Shares = p.Quantity, Price = p.BuyPrice, PostedAt = Utc(2019, 1, 1) });
        await PostAsync(new() { BrokerageAccountId = source.Id, Action = "buy", SecurityId = security, Shares = p.Quantity, Price = p.BuyPrice * 2m, PostedAt = Utc(2021, 1, 1) });
        await PostAsync(new() { BrokerageAccountId = dest.Id, Action = "buy", SecurityId = security, Shares = p.Quantity / 2m, Price = p.BuyPrice * 3m, PostedAt = Utc(2020, 1, 1) });
        var transfer = await PostAsync(new()
        {
            BrokerageAccountId = source.Id, Action = "transfer_shares", SecurityId = security, Shares = moved,
            TransferAccountId = dest.Id, PostedAt = MovedOn, Memo = "Moved in kind", Tags = ["rollover"],
        });
        return new Rig(ledger, client, factory, source.Id, dest.Id, security, transfer, moved);
    }

    /// <summary>A source holding a shape's lots (<see cref="TransferShapes"/>), oldest first
    /// a week apart, and a destination holding a lot of its own, then every share of the
    /// shape moved in kind.</summary>
    private async Task<Rig> RigAsync(TransferShapes.Shape shape)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var source = await ledger.AddInvestmentAccountAsync("Source");
        var dest = await ledger.AddInvestmentAccountAsync("Dest");
        var security = await ledger.AddSecurityAsync("Index Fund", "IDX");
        var sourceHoldings = source.HoldingsAccountId!.Value;
        var destHoldings = dest.HoldingsAccountId!.Value;
        await ledger.AddHoldingAsync(sourceHoldings, security, quantity: 0m, costBasis: 0m);
        await ledger.AddHoldingAsync(destHoldings, security, quantity: 0m, costBasis: 0m);
        for (var i = 0; i < shape.Lots.Count; i++)
        {
            var (quantity, price) = shape.Lots[i];
            await ledger.AddInvestmentBuyAsync(source.Id, sourceHoldings, security, quantity, price, Utc(2012, 1, 2).AddDays(7 * i));
        }
        await ledger.AddInvestmentBuyAsync(dest.Id, destHoldings, security, shape.Lots[0].Quantity, shape.Lots[0].UnitPrice * 3m, Utc(2014, 6, 2));
        await ledger.RecomputeHoldingsAsync();

        var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        var resp = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = source.Id, Action = "transfer_shares", SecurityId = security, Shares = shape.Shares,
                TransferAccountId = dest.Id, PostedAt = MovedOn, Memo = "Moved in kind", Tags = ["rollover"],
            });
        Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
        var transfer = (await resp.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
        return new Rig(ledger, client, factory, source.Id, dest.Id, security, transfer, shape.Shares);
    }

    /// <summary>Everything a re-plan or a wrong-way edit would change: the transfer's legs
    /// (ids, accounts, amounts, shares, carried lots), every lot, every holding and every
    /// balance of the ledger.</summary>
    private async Task<List<string>> StateAsync(Rig rig)
    {
        await using var db = Db.NewDbContext();
        var ledgerId = rig.Ledger.LedgerId;
        var legs = await db.TxnLegs.AsNoTracking().Where(l => l.HeaderId == rig.Transfer)
            .Select(l => new { l.Id, l.AccountId, l.PostingIndex, l.Amount, l.Quantity, l.CarriedAcquiredAt, l.CarriedUnitCost })
            .ToListAsync();
        var lots = await db.Lots.AsNoTracking().Where(l => l.LedgerId == ledgerId)
            .Select(l => new { l.Id, l.LegId, l.HoldingId, l.Quantity, l.UnitCost, l.AcquiredAt, l.IsClosed })
            .ToListAsync();
        var holdings = await db.Holdings.AsNoTracking().Where(h => h.LedgerId == ledgerId)
            .Select(h => new { h.AccountId, h.SecurityId, h.Quantity, h.CostBasis })
            .ToListAsync();
        var balances = await db.AccountCurrentBalances.AsNoTracking().Where(b => b.LedgerId == ledgerId)
            .Select(b => new { b.AccountId, b.Balance })
            .ToListAsync();
        var running = await db.TxnHeaderAccountBalances.AsNoTracking().Where(b => b.LedgerId == ledgerId)
            .Select(b => new { b.HeaderId, b.AccountId, b.BalanceAfter, b.NetAmount })
            .ToListAsync();
        return
        [
            .. legs.Select(l => $"leg {l}").Order(StringComparer.Ordinal),
            .. lots.Select(l => $"lot {l}").Order(StringComparer.Ordinal),
            .. holdings.Select(h => $"holding {h}").Order(StringComparer.Ordinal),
            .. balances.Select(b => $"balance {b}").Order(StringComparer.Ordinal),
            .. running.Select(b => $"running {b}").Order(StringComparer.Ordinal),
        ];
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_untouched_save_from_the_destination_register_keeps_the_slices_lots_and_balances(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        await AssertUntouchedSaveKeepsEverythingAsync(rig);
    }

    /// <summary>The same over the shapes a transfer must handle: 1, 11 or 99 three-place lots at
    /// twelve-place prices, the exact count of each sent back as the editor opened it.</summary>
    [Theory]
    [MemberData(nameof(TransferShapes.LotShapes), MemberType = typeof(TransferShapes))]
    public async Task An_untouched_save_of_a_real_shape_from_the_destination_register_keeps_everything(TransferShapes.Shape shape)
    {
        await using var rig = await RigAsync(shape);
        await AssertUntouchedSaveKeepsEverythingAsync(rig);
    }

    private async Task AssertUntouchedSaveKeepsEverythingAsync(Rig rig)
    {
        var before = await StateAsync(rig);

        // Held to the whole ledger by the balance guard, and to the transfer's own legs
        // and lots below: nothing is planned again.
        var resp = await BalanceEffects.AssertBalanceEffectAsync(rig.Ledger.LedgerId,
            Coffer.Api.Db.Guard.BalanceWriter.InvestmentPatch,
            () => rig.SaveAsync(register: rig.Dest, brokerage: rig.Source, transfer: rig.Dest));
        Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());

        Assert.Equal(before, await StateAsync(rig));
        // The save answers for the register it came from: the transfer's row there.
        var saved = (await resp.Content.ReadFromJsonAsync<SavedEntries>())!;
        Assert.All(rig.RowsOf(saved.Entries), r => Assert.Equal(rig.Dest, r.AccountId));
        Assert.NotEmpty(rig.RowsOf(saved.Entries));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_memo_and_tags_edited_from_either_register_are_the_events_and_show_on_both(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var before = await StateAsync(rig);

        foreach (var (register, memo, tag) in new[]
                 {
                     (rig.Dest, "Edited at the destination", "dest-tag"),
                     (rig.Source, "Edited at the source", "source-tag"),
                 })
        {
            var resp = await rig.SaveAsync(register, rig.Source, rig.Dest, memo, [tag]);
            Assert.True(resp.StatusCode == HttpStatusCode.OK, await resp.Content.ReadAsStringAsync());

            // Where it was edited, as the register shows it after the save, and on the
            // other side: the event's one memo and tag set, owned by neither row.
            var saved = (await resp.Content.ReadFromJsonAsync<SavedEntries>())!;
            foreach (var row in rig.RowsOf(saved.Entries)
                         .Concat(await rig.RowsOnAsync(rig.Dest))
                         .Concat(await rig.RowsOnAsync(rig.Source)))
            {
                Assert.Equal(memo, row.Memo);
                Assert.False(row.MemoInherited);
                Assert.Equal([tag], row.Tags);
                Assert.False(row.TagsInherited);
            }

            // Stored once, on the header, the source still its owner: nothing moved to a
            // side's leg.
            var notes = await rig.Ledger.LoadNotesAsync(rig.Transfer);
            Assert.Equal(new Notes<string>(memo, [tag]), notes.Header);
            Assert.All(notes.Legs.Values, n => Assert.True(n.IsEmpty));
            await using var db = Db.NewDbContext();
            Assert.Equal(rig.Source, await db.TxnHeaders.AsNoTracking()
                .Where(h => h.Id == rig.Transfer).Select(h => h.OriginatingAccountId).SingleAsync());
        }

        // A notes edit re-plans nothing.
        Assert.Equal(before, await StateAsync(rig));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_save_naming_the_destination_as_both_brokerage_and_transfer_account_is_refused(Boundary.Position p)
    {
        await using var rig = await RigAsync(p);
        var before = await StateAsync(rig);

        // The orientation the old editor's prop would have given a field: the register's
        // account on both sides.
        var resp = await rig.SaveAsync(register: rig.Dest, brokerage: rig.Dest, transfer: rig.Dest);

        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
        using var problem = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
        Assert.Equal(BusinessError.Codes.InvestmentTxnTransferSharesToSelf,
            problem.RootElement.GetProperty("code").GetString());
        Assert.Equal(before, await StateAsync(rig));
    }
}
