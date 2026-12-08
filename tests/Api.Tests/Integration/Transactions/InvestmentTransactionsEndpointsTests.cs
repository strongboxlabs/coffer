using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Domain.Money;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// End-to-end checks for the investment-transactions endpoint
/// surface (ADR-0029). Covers:
/// <list type="bullet">
///   <item>POST happy paths for each action shape category
///     (Buy / Buy+Fee / Sell / Dividend / Reinvest / Xfr / Misc).</item>
///   <item>POST validation rejections from the action × field
///     matrix.</item>
///   <item>GET .../lots — open lots ordered for the editor's FIFO
///     preview popover.</item>
///   <item>PATCH — full wholesale reshape, plus cross-topic
///     rejection.</item>
///   <item>DELETE — hard / soft policy, plus cross-topic rejection.</item>
///   <item>Cross-topic protection on the bank
///     <c>/transactions</c> endpoint (POST / PATCH / DELETE all
///     refuse investment-shape headers / accounts).</item>
/// </list>
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class InvestmentTransactionsEndpointsTests : DatabaseTest
{
    public InvestmentTransactionsEndpointsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> AuthedClientAsync(
        ApiFactory factory, SyntheticLedger ledger)
    {
        var cookieValue = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            HandleCookies = false,
        });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookieValue}");
        return client;
    }

    private sealed record InvestmentSeed(
        SyntheticLedger Ledger,
        Guid BrokerageId,
        Guid HoldingsId,
        Guid SecurityId,
        Guid IncomeCategoryId,
        Guid ExpenseCategoryId,
        Guid TransferTargetId);

    private async Task<InvestmentSeed> SeedAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var securityId = await ledger.AddSecurityAsync("Index ETF A", ticker: "ETFA");
        var incomeCategory = await ledger.AddCategoryAsync("Dividends", kind: "income");
        var expenseCategory = await ledger.AddCategoryAsync("Trading Commission", kind: "expense");
        var bank = await ledger.AddBankAccountAsync("Checking");
        return new InvestmentSeed(
            ledger,
            BrokerageId: brokerage.Id,
            HoldingsId: brokerage.HoldingsAccountId!.Value,
            SecurityId: securityId,
            IncomeCategoryId: incomeCategory.Id,
            ExpenseCategoryId: expenseCategory.Id,
            TransferTargetId: bank.Id);
    }

    // ---------- POST happy paths ----------

    [Fact]
    public async Task Post_buy_creates_header_legs_and_lot()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var postedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc);
        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = postedAt,
                Action = "buy",
                Payee = "Buy ETFA",
                SecurityId = seed.SecurityId,
                Shares = 10m,
                Price = 650m,
            });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var header = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == headerId);
        Assert.Equal("buy", header.Action);
        Assert.Equal("manual", header.Origin);

        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId).ToListAsync();
        Assert.Equal(2, legs.Count);
        var cashLeg = legs.Single(l => l.AccountId == seed.BrokerageId);
        var holdingsLeg = legs.Single(l => l.AccountId == seed.HoldingsId);
        Assert.Equal("security", cashLeg.PostingRole);
        Assert.Equal("security", holdingsLeg.PostingRole);
        Assert.Equal(-6500m, cashLeg.Amount);
        Assert.Equal(6500m, holdingsLeg.Amount);
        Assert.Equal(10m, holdingsLeg.Quantity);
        Assert.Equal(650m, holdingsLeg.UnitPrice);

        // Lot created on the holdings-side leg.
        var lot = await db.Lots.AsNoTracking()
            .SingleAsync(l => l.LegId == holdingsLeg.Id);
        Assert.Equal(10m, lot.Quantity);
        Assert.False(lot.IsClosed);
    }

    [Fact]
    public async Task Post_buy_honors_authoritative_amount_and_derives_the_price_from_it()
    {
        // ADR-0073: the request Amount is the real settled cash, at the brokerage's
        // places (two here, ADR-0114 D15), and is authoritative — the cash + holdings
        // legs carry it EXACTLY, and unit_price is DERIVED from it (amount ÷
        // |shares|), not the reverse. A rounded wire price times a three-decimal
        // share count gives a four-decimal product that misses the settled total; the
        // real total must win, and no amount finer than the currency may land on a leg.
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 23, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 2.345m,
                Price = 40.10m,
                Amount = 94.05m,
            });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId).ToListAsync();
        var cashLeg = legs.Single(l => l.AccountId == seed.BrokerageId);
        var holdingsLeg = legs.Single(l => l.AccountId == seed.HoldingsId);

        // Authoritative amount, exactly as typed — not the price × shares product.
        Assert.Equal(-94.05m, cashLeg.Amount);
        Assert.Equal(94.05m, holdingsLeg.Amount);
        // Money fits the brokerage's currency exactly.
        Assert.True(CurrencyMinorUnits.Fits(cashLeg.Amount, "USD"));
        Assert.True(CurrencyMinorUnits.Fits(holdingsLeg.Amount, "USD"));
        // Price is derived from the amount at 6dp display precision.
        Assert.Equal(
            Math.Round(94.05m / 2.345m, 6, MidpointRounding.AwayFromZero),
            holdingsLeg.UnitPrice);
        Assert.Equal(2.345m, holdingsLeg.Quantity);
    }

    [Fact]
    public async Task Post_buy_without_amount_rounds_price_times_shares_at_the_brokerages_places()
    {
        // Fallback path (no Amount supplied): principal = price × |shares|, a
        // computed figure rounded once at the brokerage's places, half away from
        // zero (ADR-0114 D15), so a product finer than the currency (a share count
        // ending in a half, at a price whose last minor-unit digit is odd) still
        // lands on the leg fitting its two places.
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 24, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 1.5m,
                Price = 678.55m,
            });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var cashLeg = await db.TxnLegs.AsNoTracking()
            .SingleAsync(l => l.HeaderId == headerId && l.AccountId == seed.BrokerageId);
        // The product ends in exactly half a minor unit → rounded away from zero to
        // the next one, never stored finer than the currency.
        Assert.Equal(-1017.83m, cashLeg.Amount);
        Assert.True(CurrencyMinorUnits.Fits(cashLeg.Amount, "USD"));
    }

    [Fact]
    public async Task Post_buy_with_provider_hint_upserts_security_mapping()
    {
        // ADR-0031 Phase 3d.1: when the editor saves an investment
        // transaction that resolved a previously-unmapped ticker, the
        // endpoint records the (ledger, provider_key, ticker) →
        // security_id mapping so the NEXT sync of the same ticker
        // auto-resolves without prompting.
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 22, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 10m,
                Price = 650m,
                ProviderSecurityHint = new ProviderSecurityHint(
                    ProviderKey: "simplefin",
                    ProviderSecurityId: "ETFA"),
            });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        await using var db = Db.NewDbContext();
        var mapping = await db.ProviderSecurityMappings.AsNoTracking()
            .SingleOrDefaultAsync(m =>
                m.LedgerId == seed.Ledger.LedgerId
                && m.ProviderKey == "simplefin"
                && m.ProviderSecurityId == "ETFA");
        Assert.NotNull(mapping);
        Assert.Equal(seed.SecurityId, mapping!.SecurityId);
    }

    [Fact]
    public async Task Post_buy_with_provider_hint_is_idempotent_when_already_mapped()
    {
        // Re-saving with the same hint + same security is a no-op:
        // the upsert detects no change and returns without writing.
        // Re-saving with a DIFFERENT security overwrites (user
        // re-linked the ticker).
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var requestBody = new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = seed.BrokerageId,
            PostedAt = new DateTime(2026, 5, 22, 12, 0, 0, DateTimeKind.Utc),
            Action = "buy",
            SecurityId = seed.SecurityId,
            Shares = 10m,
            Price = 650m,
            ProviderSecurityHint = new ProviderSecurityHint(
                ProviderKey: "simplefin",
                ProviderSecurityId: "ETFA"),
        };

        var first = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions", requestBody);
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);

        var second = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions", requestBody);
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);

        await using var db = Db.NewDbContext();
        var mappings = await db.ProviderSecurityMappings.AsNoTracking()
            .Where(m => m.LedgerId == seed.Ledger.LedgerId
                        && m.ProviderKey == "simplefin"
                        && m.ProviderSecurityId == "ETFA")
            .ToListAsync();
        Assert.Single(mappings);
        Assert.Equal(seed.SecurityId, mappings[0].SecurityId);
    }

    [Fact]
    public async Task Post_buy_with_provider_hint_but_no_SecurityId_does_not_persist_mapping()
    {
        // Safety check: even if the request includes a provider hint,
        // we only record the mapping when there's a SecurityId to
        // point it at. (The action × field matrix gates the SecurityId
        // requirement for buys; this asserts the side-effect honors
        // that — no orphan mappings without a resolved security.)
        //
        // We trigger the gate by sending a transfer (no SecurityId
        // required by the action) but still passing a provider hint.
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 22, 12, 0, 0, DateTimeKind.Utc),
                Action = "transfer",
                Amount = 1000m,
                TransferAccountId = seed.TransferTargetId,
                ProviderSecurityHint = new ProviderSecurityHint(
                    ProviderKey: "simplefin",
                    ProviderSecurityId: "ETFA"),
            });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        await using var db = Db.NewDbContext();
        var mappings = await db.ProviderSecurityMappings.AsNoTracking()
            .Where(m => m.LedgerId == seed.Ledger.LedgerId)
            .ToListAsync();
        Assert.Empty(mappings);
    }

    [Fact]
    public async Task Patch_upgrades_bank_shape_sync_row_when_ingest_action_hint_set()
    {
        // ADR-0031 Phase 3d.2: the cross-topic gate that normally
        // rejects investment-PATCH against a bank-shape header is
        // relaxed when `ingest_action_hint` is set on that header.
        // This is the canonical upgrade path for a sync-imported
        // brokerage row: the orchestrator (Phase 3c) inserts
        // bank-shape with the classifier's outputs as hints; the
        // user reviews via the editor + saves through
        // /investment-transactions, which converts the row to
        // proper investment-shape in place (header_id stays, FITID
        // preserved, ingest_action_hint stays as audit metadata).
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        // Seed a bank-shape sync row: header with origin='simplefin',
        // action=null, ingest_action_hint='buy', + a cash leg pair
        // (brokerage ↔ Uncategorized) — exactly what
        // IngestOrchestrator writes on a classifier-recognized
        // brokerage description with no existing mapping.
        var uncategorized = await seed.Ledger.AddCategoryAsync(
            "Uncategorized", kind: "expense");
        var bankShapeHeaderId = Guid.NewGuid();
        await using (var db = Db.NewDbContext())
        {
            // mig 105: SimpleFIN id lands on external_id; OFX columns aren't
            // written by SimpleFIN. Owned by the account it was imported into.
            var feedRow = TxnHeaderRow.NewIngested(
                bankShapeHeaderId, seed.Ledger.LedgerId, seed.BrokerageId,
                origin: "online_import", externalId: "fitid-upgrade-1");
            feedRow.ProviderKey = "simplefin";
            feedRow.Payee = "YOU BOUGHT ACME INDEX FUND S&P 500 ETF (ETFA) Cash";
            feedRow.PostedAt = new DateTime(2026, 5, 22, 12, 0, 0, DateTimeKind.Utc);
            feedRow.IsPending = false;
            feedRow.NeedsReview = true;
            feedRow.IngestActionHint = "buy";
            db.TxnHeaders.Add(feedRow);
            db.TxnLegs.Add(new TxnLegRow
            {
                Id = Guid.NewGuid(),
                HeaderId = bankShapeHeaderId,
                LedgerId = seed.Ledger.LedgerId,
                AccountId = seed.BrokerageId,
                PostingIndex = 0,
                Amount = -300m,
            });
            db.TxnLegs.Add(new TxnLegRow
            {
                Id = Guid.NewGuid(),
                HeaderId = bankShapeHeaderId,
                LedgerId = seed.Ledger.LedgerId,
                AccountId = uncategorized.Id,
                PostingIndex = 0,
                Amount = 300m,
            });
            await db.SaveChangesAsync();
        }
        // Written past every writer: store the presentation as the upgrade's backfill does.
        await seed.Ledger.RecomputeNotesAsync(bankShapeHeaderId);

        // PATCH it via /investment-transactions with the upgrade
        // payload — same shape the editor sends when the user
        // confirms a hint row.
        var patchResp = await client.PatchAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions/{bankShapeHeaderId}",
            new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 22, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                Payee = "Buy ETFA (upgraded from sync)",
                SecurityId = seed.SecurityId,
                Shares = 1m,
                Price = 300m,
                ProviderSecurityHint = new ProviderSecurityHint(
                    ProviderKey: "simplefin",
                    ProviderSecurityId: "ETFA"),
            });
        Assert.Equal(HttpStatusCode.NoContent, patchResp.StatusCode);

        // Verify: header now carries action='buy'; FITID +
        // ingest_action_hint preserved; legs reshape to investment-
        // shape with posting_role='security'.
        await using var verify = Db.NewDbContext();
        var header = await verify.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == bankShapeHeaderId);
        Assert.Equal("buy", header.Action);
        Assert.Equal("online_import", header.Origin);
        Assert.Equal("simplefin", header.ProviderKey);
        Assert.Equal("fitid-upgrade-1", header.ExternalId);
        Assert.Null(header.OnlineMatchFitid);
        Assert.Null(header.OnlineMatchFiId);
        Assert.Equal("buy", header.IngestActionHint);

        var legs = await verify.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == bankShapeHeaderId)
            .ToListAsync();
        Assert.Equal(2, legs.Count);
        Assert.All(legs, l => Assert.Equal("security", l.PostingRole));
        // Lot created on the holdings-side leg.
        var holdingsLeg = legs.Single(l => l.AccountId == seed.HoldingsId);
        Assert.Equal(seed.SecurityId, holdingsLeg.SecurityId);
        Assert.Equal(1m, holdingsLeg.Quantity);
        Assert.Equal(300m, holdingsLeg.UnitPrice);

        // Mapping recorded so future syncs of ETFA auto-resolve.
        var mapping = await verify.ProviderSecurityMappings.AsNoTracking()
            .SingleOrDefaultAsync(m =>
                m.LedgerId == seed.Ledger.LedgerId
                && m.ProviderKey == "simplefin"
                && m.ProviderSecurityId == "ETFA");
        Assert.NotNull(mapping);
        Assert.Equal(seed.SecurityId, mapping!.SecurityId);
    }

    [Fact]
    public async Task Patch_upgrades_feed_imported_bank_shape_row_without_ingest_action_hint()
    {
        // ADR-0031 Phase 3d.2 + gap-fix: a SimpleFIN-imported
        // brokerage row whose description the classifier didn't
        // recognize (the regex does not cover every brokerage's, 529
        // plan's or bank's description format) is still upgradable
        // via PATCH. Without this, those rows would be stranded in
        // the brokerage register with no upgrade path.
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var uncategorized = await seed.Ledger.AddCategoryAsync(
            "Uncategorized G3", kind: "expense");
        var headerId = Guid.NewGuid();
        await using (var db = Db.NewDbContext())
        {
            var feedRow = TxnHeaderRow.NewIngested(
                headerId, seed.Ledger.LedgerId, seed.BrokerageId,
                origin: "online_import", externalId: "fitid-gap-fix");
            feedRow.ProviderKey = "simplefin";      // feed-imported
            feedRow.Payee = "ACME BALANCED FUND CL A";
            feedRow.PostedAt = new DateTime(2026, 5, 22, 12, 0, 0, DateTimeKind.Utc);
            feedRow.NeedsReview = true;
            // NOTE: NO ingest_action_hint — classifier didn't match.
            db.TxnHeaders.Add(feedRow);
            db.TxnLegs.Add(new TxnLegRow
            {
                Id = Guid.NewGuid(),
                HeaderId = headerId,
                LedgerId = seed.Ledger.LedgerId,
                AccountId = seed.BrokerageId,
                PostingIndex = 0,
                Amount = -579m,
            });
            db.TxnLegs.Add(new TxnLegRow
            {
                Id = Guid.NewGuid(),
                HeaderId = headerId,
                LedgerId = seed.Ledger.LedgerId,
                AccountId = uncategorized.Id,
                PostingIndex = 0,
                Amount = 579m,
            });
            await db.SaveChangesAsync();
        }
        // Written past every writer: store the presentation as the upgrade's backfill does.
        await seed.Ledger.RecomputeNotesAsync(headerId);

        var patchResp = await client.PatchAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions/{headerId}",
            new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 22, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 1m,
                Price = 579m,
            });
        Assert.Equal(HttpStatusCode.NoContent, patchResp.StatusCode);

        await using var verify = Db.NewDbContext();
        var header = await verify.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.Id == headerId);
        Assert.Equal("buy", header.Action);
        Assert.Equal("online_import", header.Origin);
        Assert.Equal("simplefin", header.ProviderKey);
        Assert.Equal("fitid-gap-fix", header.ExternalId);
        // Hint stays null — classifier never matched + user upgrade
        // didn't synthesize one.
        Assert.Null(header.IngestActionHint);
    }

    [Fact]
    public async Task Patch_still_rejects_bank_header_without_ingest_action_hint()
    {
        // Regression guard: the cross-topic gate stays in place for
        // ordinary bank-shape headers. Only headers with the
        // classifier hint get the upgrade pass.
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var uncategorized = await seed.Ledger.AddCategoryAsync(
            "Uncategorized 2", kind: "expense");
        var bankHeaderId = Guid.NewGuid();
        await using (var db = Db.NewDbContext())
        {
            var header = TxnHeaderRow.NewTransaction(bankHeaderId, seed.Ledger.LedgerId, seed.BrokerageId);
            header.Payee = "Coffee shop";
            header.PostedAt = new DateTime(2026, 5, 22, 12, 0, 0, DateTimeKind.Utc);
            // NOTE: NO ingest_action_hint set.
            db.TxnHeaders.Add(header);
            db.TxnLegs.Add(new TxnLegRow
            {
                Id = Guid.NewGuid(),
                HeaderId = bankHeaderId,
                LedgerId = seed.Ledger.LedgerId,
                AccountId = seed.BrokerageId,
                PostingIndex = 0,
                Amount = -5m,
            });
            db.TxnLegs.Add(new TxnLegRow
            {
                Id = Guid.NewGuid(),
                HeaderId = bankHeaderId,
                LedgerId = seed.Ledger.LedgerId,
                AccountId = uncategorized.Id,
                PostingIndex = 0,
                Amount = 5m,
            });
            await db.SaveChangesAsync();
        }
        // Written past every writer: store the presentation as the upgrade's backfill does.
        await seed.Ledger.RecomputeNotesAsync(bankHeaderId);

        var patchResp = await client.PatchAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions/{bankHeaderId}",
            new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 1m,
                Price = 5m,
            });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, patchResp.StatusCode);
    }

    [Fact]
    public async Task Post_buy_with_fee_includes_commission_in_lot_unit_cost()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);
        await seed.Ledger.SetIsTradeCommissionAsync(seed.BrokerageId, isOn: true);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 10m,
                Price = 650m,
                FeeAccountId = seed.ExpenseCategoryId,
                FeeAmount = 1.00m,
            });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId).ToListAsync();
        // sec pair (cash + holdings) + fee pair (cash + category) = 4 legs.
        Assert.Equal(4, legs.Count);
        Assert.Contains(legs, l => l.PostingRole == "fee");

        var holdingsLeg = legs.Single(l => l.AccountId == seed.HoldingsId);
        var lot = await db.Lots.AsNoTracking()
            .SingleAsync(l => l.LegId == holdingsLeg.Id);
        // With is_trade_commission=TRUE, recompute folds the fee into
        // basis: unit cost = (principal + fee) / shares.
        Assert.Equal(650.10m, lot.UnitCost);
    }

    [Fact]
    public async Task Post_sell_creates_disposing_holdings_delta_no_new_lot()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        // Seed an open lot to sell from.
        await SeedOpenLotAsync(seed, quantity: 20m, unitCost: 600m);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "sell",
                SecurityId = seed.SecurityId,
                Shares = -5m,                  // signed: negative on dispose
                Price = 700m,
            });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var holdingsLeg = await db.TxnLegs.AsNoTracking()
            .SingleAsync(l => l.HeaderId == headerId && l.AccountId == seed.HoldingsId);
        Assert.Equal(-5m, holdingsLeg.Quantity);
        // No new lot for a sell.
        var newLots = await db.Lots.AsNoTracking()
            .Where(l => l.LegId == holdingsLeg.Id).ToListAsync();
        Assert.Empty(newLots);
    }

    [Fact]
    public async Task Post_dividend_cash_creates_income_pair()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "dividend_cash",
                SecurityId = seed.SecurityId,
                Amount = 12.34m,
                CategoryAccountId = seed.IncomeCategoryId,
            });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId).ToListAsync();
        Assert.Equal(2, legs.Count);
        Assert.All(legs, l => Assert.Equal("income", l.PostingRole));

        var cashLeg = legs.Single(l => l.AccountId == seed.BrokerageId);
        Assert.Equal(12.34m, cashLeg.Amount);
        Assert.Equal(seed.SecurityId, cashLeg.SecurityId);   // pinned for per-security queries
        Assert.Null(cashLeg.Quantity);                       // qty=0 suppressed → null
    }

    [Fact]
    public async Task Post_dividend_reinvest_creates_income_and_sec_pairs()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "dividend_reinvest",
                SecurityId = seed.SecurityId,
                Shares = 0.019m,
                Price = 652.10m,
                CategoryAccountId = seed.IncomeCategoryId,
            });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId)
            .OrderBy(l => l.PostingIndex).ThenBy(l => l.Id)
            .ToListAsync();
        // inc pair + sec pair = 4 legs.
        Assert.Equal(4, legs.Count);
        Assert.Contains(legs, l => l.PostingRole == "income");
        Assert.Contains(legs, l => l.PostingRole == "security");
        // Brokerage cash nets to zero (inc + sec cancel).
        var cashOnBrokerage = legs.Where(l => l.AccountId == seed.BrokerageId)
            .Sum(l => l.Amount);
        Assert.Equal(0m, cashOnBrokerage);
    }

    [Fact]
    public async Task Post_transfer_creates_xfr_pair_no_fee_allowed()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "transfer",
                Amount = 1000m,
                TransferAccountId = seed.TransferTargetId,
            });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId).ToListAsync();
        Assert.Equal(2, legs.Count);
        Assert.All(legs, l => Assert.Equal("transfer", l.PostingRole));
    }

    [Fact]
    public async Task Post_misc_expense_uses_income_role_with_negative_cash()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "misc",
                Amount = -25m,                  // negative = expense direction
                CategoryAccountId = seed.ExpenseCategoryId,
            });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var headerId = await ReadHeaderIdAsync(response);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId).ToListAsync();
        Assert.Equal(2, legs.Count);
        Assert.All(legs, l => Assert.Equal("income", l.PostingRole));
        Assert.Equal(-25m, legs.Single(l => l.AccountId == seed.BrokerageId).Amount);
    }

    // ---------- POST validation rejections ----------

    [Fact]
    public async Task Post_rejects_unknown_action()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "spinoff",            // not in catalog
            });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        await AssertCodeAsync(response, "investment-txn-action-invalid");
    }

    [Fact]
    public async Task Post_rejects_non_investment_brokerage_account()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        // Use the bank account id (not investment) as the brokerage.
        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.TransferTargetId,   // bank account
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 1m,
                Price = 100m,
            });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        await AssertCodeAsync(response, "investment-txn-account-not-investment");
    }

    [Fact]
    public async Task Post_buy_rejects_missing_shares()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                // Shares omitted
                Price = 100m,
            });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        await AssertCodeAsync(response, "investment-txn-shares-required");
    }

    [Fact]
    public async Task Post_rejects_fee_amount_without_fee_account()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 1m,
                Price = 100m,
                FeeAmount = 1m,        // amount without account
            });

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        await AssertCodeAsync(response, "investment-txn-fee-without-account");
    }

    // ---------- GET lots ----------

    /// <summary>Two open lots at a boundary magnitude (engineering standards 5.2.1): a
    /// fractional count at a twelve-place unit cost, each read back exactly as stored, and
    /// as text a JavaScript number carries exactly, so the lot preview sums and multiplies
    /// what was stored.</summary>
    private async Task<(Guid Older, Guid Newer, decimal OlderQty, decimal NewerQty, decimal OlderCost, decimal NewerCost)>
        SeedTwoLotsAsync(InvestmentSeed seed, Boundary.Position p)
    {
        var olderQty = p.Quantity * 5m;
        var newerQty = p.Quantity * 2.5m;
        var olderCost = p.BuyPrice + 0.000123456789m;
        var newerCost = p.SellPrice + 0.000987654321m;
        var older = await SeedOpenLotAsync(seed,
            quantity: olderQty, unitCost: olderCost,
            acquiredAt: new DateTime(2023, 1, 15, 0, 0, 0, DateTimeKind.Utc));
        var newer = await SeedOpenLotAsync(seed,
            quantity: newerQty, unitCost: newerCost,
            acquiredAt: new DateTime(2024, 6, 10, 0, 0, 0, DateTimeKind.Utc));
        return (older, newer, olderQty, newerQty, olderCost, newerCost);
    }

    /// <summary>A lot's figure as the reply's text: the decimal stored, and one a double
    /// reads back as the same decimal.</summary>
    private static decimal ExactFigure(JsonElement e)
    {
        var raw = e.GetRawText();
        var value = decimal.Parse(raw, System.Globalization.CultureInfo.InvariantCulture);
        Assert.Equal(value, (decimal)double.Parse(raw, System.Globalization.CultureInfo.InvariantCulture));
        return value;
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Get_lots_returns_open_lots_ordered_ascending_by_acquired_at(Boundary.Position p)
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var (older, newer, olderQty, newerQty, olderCost, newerCost) = await SeedTwoLotsAsync(seed, p);

        var url = $"/api/ledgers/{seed.Ledger.LedgerId}/accounts/{seed.BrokerageId}/securities/{seed.SecurityId}/lots";

        // Opted in: the lots with mayDiffer.
        var response = await client.GetAsync($"{url}?detail=true");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.False(doc.RootElement.GetProperty("mayDiffer").GetBoolean());
        var lots = doc.RootElement.GetProperty("lots").EnumerateArray().ToList();
        Assert.Equal(2, lots.Count);
        // Oldest first, each exactly as stored.
        Assert.Equal(older, lots[0].GetProperty("lotId").GetGuid());
        Assert.Equal(newer, lots[1].GetProperty("lotId").GetGuid());
        Assert.Equal((olderQty, olderCost),
            (ExactFigure(lots[0].GetProperty("quantity")), ExactFigure(lots[0].GetProperty("unitCost"))));
        Assert.Equal((newerQty, newerCost),
            (ExactFigure(lots[1].GetProperty("quantity")), ExactFigure(lots[1].GetProperty("unitCost"))));
    }

    /// <summary>
    /// Without the opt-in the reply is the plain array it was before mayDiffer, so an app
    /// left open across an upgrade keeps reading it (ADR-0119 D14).
    /// </summary>
    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task Get_lots_without_the_opt_in_answers_the_plain_array(Boundary.Position p)
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var (older, newer, olderQty, newerQty, _, _) = await SeedTwoLotsAsync(seed, p);
        var url = $"/api/ledgers/{seed.Ledger.LedgerId}/accounts/{seed.BrokerageId}/securities/{seed.SecurityId}/lots";

        foreach (var query in new[] { "", "?transfer=true", "?detail=false" })
        {
            var response = await client.GetAsync(url + query);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Equal(JsonValueKind.Array, doc.RootElement.ValueKind);
            var lots = doc.RootElement.Deserialize<List<InvestmentLotDto>>(JsonSerializerOptions.Web)!;
            Assert.Equal([older, newer], lots.Select(l => l.LotId));
            Assert.Equal([olderQty, newerQty], lots.Select(l => l.Quantity));
        }
    }

    [Fact]
    public async Task Get_lots_rejects_non_investment_account()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        // Use the bank account (not investment).
        var response = await client.GetAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/accounts/{seed.TransferTargetId}/securities/{seed.SecurityId}/lots");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        await AssertCodeAsync(response, "investment-txn-account-not-investment");
    }

    // ---------- PATCH ----------

    [Fact]
    public async Task Patch_reshapes_a_buy_into_a_buy_with_fee()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var createResponse = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 10m,
                Price = 650m,
            });
        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);
        var headerId = await ReadHeaderIdAsync(createResponse);

        var patchResponse = await client.PatchAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions/{headerId}",
            new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 10m,
                Price = 650m,
                FeeAccountId = seed.ExpenseCategoryId,
                FeeAmount = 1.00m,
            });
        Assert.Equal(HttpStatusCode.NoContent, patchResponse.StatusCode);

        await using var db = Db.NewDbContext();
        var legs = await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId).ToListAsync();
        // sec pair + new fee pair = 4 legs.
        Assert.Equal(4, legs.Count);
        Assert.Contains(legs, l => l.PostingRole == "fee");
    }

    [Fact]
    public async Task Patch_rejects_bank_header_with_cross_topic_code()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        // Create a bank transaction (action=null on header).
        var bankCreate = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions",
            new CreateTransactionRequest
            {
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                SourceAccountId = seed.TransferTargetId,
                Postings = new[]
                {
                    new TransactionPosting
                    {
                        CounterpartyAccountId = seed.ExpenseCategoryId,
                        Amount = -50m,
                    },
                },
            });
        Assert.Equal(HttpStatusCode.Created, bankCreate.StatusCode);
        using var doc = JsonDocument.Parse(await bankCreate.Content.ReadAsStringAsync());
        var bankHeaderId = doc.RootElement.GetProperty("headerId").GetGuid();

        var patchResponse = await client.PatchAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions/{bankHeaderId}",
            new PatchInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                Action = "buy",
            });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, patchResponse.StatusCode);
        await AssertCodeAsync(patchResponse, "investment-txn-header-not-investment");
    }

    // ---------- DELETE ----------

    [Fact]
    public async Task Delete_hard_deletes_manual_investment_txn()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var createResponse = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "transfer",
                Amount = 100m,
                TransferAccountId = seed.TransferTargetId,
            });
        var headerId = await ReadHeaderIdAsync(createResponse);

        var deleteResponse = await client.DeleteAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions/{headerId}");
        Assert.Equal(HttpStatusCode.OK, deleteResponse.StatusCode);
        var payload = await deleteResponse.Content.ReadFromJsonAsync<DeleteTransactionResponse>();
        Assert.Equal("hard-deleted", payload!.Kind);

        await using var db = Db.NewDbContext();
        var exists = await db.TxnHeaders.AsNoTracking()
            .AnyAsync(h => h.Id == headerId);
        Assert.False(exists);
    }

    // ---------- Cross-topic rejections from /transactions ----------

    [Fact]
    public async Task Bank_post_rejects_investment_source_account()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var response = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions",
            new CreateTransactionRequest
            {
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                SourceAccountId = seed.BrokerageId,        // investment-typed
                Postings = new[]
                {
                    new TransactionPosting
                    {
                        CounterpartyAccountId = seed.ExpenseCategoryId,
                        Amount = -50m,
                    },
                },
            });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        await AssertCodeAsync(response, "transaction-account-is-investment");
    }

    [Fact]
    public async Task Bank_patch_rejects_investment_header_with_cross_topic_code()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var createResponse = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "buy",
                SecurityId = seed.SecurityId,
                Shares = 1m,
                Price = 100m,
            });
        var investmentHeaderId = await ReadHeaderIdAsync(createResponse);

        var patchResponse = await client.PatchAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions/{investmentHeaderId}",
            new PatchTransactionRequest { Payee = "edited" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, patchResponse.StatusCode);
        await AssertCodeAsync(patchResponse, "transaction-header-is-investment");
    }

    [Fact]
    public async Task Bank_delete_rejects_investment_header_with_cross_topic_code()
    {
        var seed = await SeedAsync();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, seed.Ledger);

        var createResponse = await client.PostAsJsonAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/investment-transactions",
            new CreateInvestmentTransactionRequest
            {
                BrokerageAccountId = seed.BrokerageId,
                PostedAt = new DateTime(2026, 5, 21, 12, 0, 0, DateTimeKind.Utc),
                Action = "transfer",
                Amount = 100m,
                TransferAccountId = seed.TransferTargetId,
            });
        var investmentHeaderId = await ReadHeaderIdAsync(createResponse);

        var deleteResponse = await client.DeleteAsync(
            $"/api/ledgers/{seed.Ledger.LedgerId}/transactions/{investmentHeaderId}");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, deleteResponse.StatusCode);
        await AssertCodeAsync(deleteResponse, "transaction-header-is-investment");
    }

    // ---------- Helpers ----------

    private static async Task<Guid> ReadHeaderIdAsync(HttpResponseMessage response)
    {
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("headerId").GetGuid();
    }

    private static async Task AssertCodeAsync(HttpResponseMessage response, string expectedCode)
    {
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var code = doc.RootElement.GetProperty("code").GetString();
        Assert.Equal(expectedCode, code);
    }

    /// <summary>
    /// Insert a synthetic open lot + matching holding row directly so
    /// Sell / lots tests have a pre-existing position to consume from.
    /// Bypasses the import path because the tests don't need to
    /// exercise it — they just need the read state.
    /// </summary>
    private async Task<Guid> SeedOpenLotAsync(
        InvestmentSeed seed,
        decimal quantity,
        decimal unitCost,
        DateTime? acquiredAt = null)
    {
        var asOf = acquiredAt ?? new DateTime(2023, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        await using var db = Db.NewDbContext();

        // Upsert holding for (holdings sibling, security).
        var holding = await db.Holdings
            .SingleOrDefaultAsync(h => h.AccountId == seed.HoldingsId
                                    && h.SecurityId == seed.SecurityId);
        if (holding is null)
        {
            holding = new HoldingRow
            {
                Id = Guid.NewGuid(),
                AccountId = seed.HoldingsId,
                SecurityId = seed.SecurityId,
                LedgerId = seed.Ledger.LedgerId,
                Quantity = quantity,
                CostBasis = quantity * unitCost,
                AsOf = asOf,
            };
            db.Holdings.Add(holding);
        }

        // Seed a header + leg so the lot's leg_id FK resolves.
        var headerId = Guid.NewGuid();
        // A buy is owned by its brokerage, the one account on its every posting (mig 263);
        // the holdings account carries the shares but is not a brokerage.
        var header = TxnHeaderRow.NewTransaction(headerId, seed.Ledger.LedgerId, seed.BrokerageId);
        header.Action = "buy";
        header.PostedAt = asOf;
        db.TxnHeaders.Add(header);
        var legId = Guid.NewGuid();
        // The cost at the brokerage's places, as every writer stores it (ADR-0114 D15): a
        // fractional count at a twelve-place unit cost has a product finer than a cent.
        var cost = CurrencyMinorUnits.RoundAwayFromZero(quantity * unitCost, "USD");
        db.TxnLegs.Add(new TxnLegRow
        {
            Id = legId,
            HeaderId = headerId,
            LedgerId = seed.Ledger.LedgerId,
            AccountId = seed.HoldingsId,
            PostingIndex = 0,
            Amount = cost,
            SecurityId = seed.SecurityId,
            Quantity = quantity,
            UnitPrice = unitCost,
            PostingRole = "security",
            CreatedAt = DateTime.UtcNow,
        });
        db.TxnLegs.Add(new TxnLegRow
        {
            Id = Guid.NewGuid(),
            HeaderId = headerId,
            LedgerId = seed.Ledger.LedgerId,
            AccountId = seed.BrokerageId,
            PostingIndex = 0,
            Amount = -cost,
            PostingRole = "security",
            CreatedAt = DateTime.UtcNow,
        });

        var lotId = Guid.NewGuid();
        db.Lots.Add(new LotRow
        {
            Id = lotId,
            HoldingId = holding.Id,
            LegId = legId,
            LedgerId = seed.Ledger.LedgerId,
            Quantity = quantity,
            UnitCost = unitCost,
            AcquiredAt = asOf,
            IsClosed = false,
        });

        await db.SaveChangesAsync();
        // Written past every writer: store the presentation as the upgrade's backfill does.
        await seed.Ledger.RecomputeNotesAsync(headerId);
        // The seed writes its owner by hand; hold it to what a writer would choose.
        await OriginatingAccountCheck.AssertHoldsAsync(Db, seed.Ledger.LedgerId);
        return lotId;
    }
}
