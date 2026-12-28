using Microsoft.EntityFrameworkCore;

using Coffer.Api.Auth.Webauthn;
using Coffer.Api.Db;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Tests.Integration.Infra;

/// <summary>
/// Atomic per-test arrange step. Each integration test calls
/// <see cref="CreateAsync"/> to mint a fresh ledger (unique name + id), a fresh
/// user, and the owner grants, then seeds whatever else it needs under those ids,
/// so the test names the state it exercises instead of leaning on what its database
/// happens to hold.
/// </summary>
/// <remarks>
/// <para>It writes into the test's own database (<see cref="TestDatabase"/>), a
/// clone of the migrated template, so the schema is in place and nothing another
/// test wrote is visible.</para>
/// <para>There is no cleanup: the whole database is dropped when the test ends
/// (engineering-standards §5.2).</para>
/// </remarks>
public sealed partial class SyntheticLedger
{
    /// <summary>The ledger id minted for this test.</summary>
    public Guid LedgerId { get; }

    /// <summary>The user id minted for this test.</summary>
    public Guid UserId { get; }

    /// <summary>This user's username (random; used by tests asserting on it).</summary>
    public string Username { get; }

    /// <summary>
    /// The app clock this ledger's sessions and passkeys are stamped by, as production
    /// stamps them. The system clock unless a test sets another.
    /// </summary>
    public TimeProvider Clock { get; set; } = TimeProvider.System;

    private readonly TestDatabase _database;

    private SyntheticLedger(
        Guid ledgerId, Guid userId, string username, TestDatabase database)
    {
        LedgerId = ledgerId;
        UserId = userId;
        Username = username;
        _database = database;
    }

    /// <summary>
    /// Construct a fresh <see cref="AppDbContext"/> bound to the
    /// test's own database. Caller owns disposal (typically via
    /// <c>await using</c>).
    /// </summary>
    public AppDbContext NewDbContext() => _database.NewDbContext();

    /// <summary>
    /// Build a synthetic ledger + user atomically: a row in
    /// <c>ledgers</c>, a fresh user with a random username, and an
    /// owner grant linking the two. The system user is also granted
    /// owner so service-role flows (importer-style work) keep working
    /// without further setup.
    /// </summary>
    /// <param name="database">The test's database.</param>
    /// <param name="cancellationToken">Cancels the seed.</param>
    /// <param name="currencyCode">The ledger's reporting currency (migration 280,
    /// ADR-0114 D7), USD unless named, as a ledger created without one is.</param>
    public static async Task<SyntheticLedger> CreateAsync(
        TestDatabase database,
        CancellationToken cancellationToken = default,
        string currencyCode = "USD")
    {
        ArgumentNullException.ThrowIfNull(database);

        await using var db = database.NewDbContext();

        var suffix = Guid.NewGuid().ToString("N");
        var ledgerName = $"synthetic-{suffix}";
        var username = $"test-user-{suffix}";

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken)
                                                         .ConfigureAwait(false);

        var ledger = new LedgerRow { Id = Guid.NewGuid(), Name = ledgerName, CurrencyCode = currencyCode };
        db.Ledgers.Add(ledger);

        var user = new UserRow
        {
            Id = Guid.NewGuid(),
            DisplayName = username,
            Username = username,
            CreatedBy = "integration-test",
        };
        db.Users.Add(user);

        // Owner grant for both the test user and the bootstrap system
        // user so service-role-style code paths (importer, future sync
        // worker) also function under this ledger without extra wiring.
        db.UserLedgerGrants.AddRange(
            new UserLedgerGrantRow { UserId = user.Id, LedgerId = ledger.Id, Role = "owner" },
            new UserLedgerGrantRow { UserId = UserRow.SystemUserId, LedgerId = ledger.Id, Role = "owner" });

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);

        return new SyntheticLedger(ledger.Id, user.Id, username, database);
    }

    /// <summary>
    /// Add a SECOND user to this ledger with the given role (owner/editor/viewer)
    /// and return their user id — for multi-user / role-enforcement tests (ADR-0083).
    /// Inserts a fresh user + a <c>user_ledger_grants</c> row via the service context.
    /// </summary>
    public async Task<Guid> AddMemberAsync(string role, CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        var suffix = Guid.NewGuid().ToString("N");
        var user = new UserRow
        {
            Id = Guid.NewGuid(),
            DisplayName = $"member-{role}-{suffix}",
            Username = $"member-{role}-{suffix}",
            CreatedBy = "integration-test",
        };
        db.Users.Add(user);
        db.UserLedgerGrants.Add(new UserLedgerGrantRow { UserId = user.Id, LedgerId = LedgerId, Role = role });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return user.Id;
    }

    /// <summary>
    /// Convenience: insert a credential under <see cref="UserId"/> with
    /// random bytes so tests that need an existing credential row don't
    /// duplicate the boilerplate. The returned <see cref="WebAuthnCredentialRow"/>
    /// carries the assigned id and timestamps.
    /// </summary>
    public async Task<WebAuthnCredentialRow> AddCredentialAsync(
        string nickname = "test-key", CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        var repo = new CredentialsRepository(_database.NewServiceFactory(), Clock);
        return await repo.InsertAsync(
            userId: UserId,
            credentialId: RandomBytes(64),
            publicKey: RandomBytes(77),
            signatureCounter: 0,
            aaguid: null,
            transports: null,
            nickname: nickname,
            cancellationToken: cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Insert an unrevoked, unexpired <c>auth_sessions</c> row directly,
    /// returning a base64url-encoded cookie value the caller can attach
    /// to an <see cref="System.Net.Http.HttpClient"/> via the Cookie
    /// header. Bypasses the WebAuthn ceremonies — useful for tests that
    /// need a per-user authenticated client without driving the full
    /// /login flow (which is exercised separately in
    /// <c>LoginEndpointsTests</c>).
    /// </summary>
    /// <remarks>
    /// Uses <see cref="SessionService.GenerateCookieValue"/> so the
    /// random-bytes / base64url / SHA-256 contract matches the
    /// production code exactly. <c>InternalsVisibleTo Api.Tests</c> on
    /// the API project (in <c>Api.csproj</c>) lets tests reach the
    /// internal static helper.
    /// </remarks>
    public Task<string> IssueSessionCookieAsync(CancellationToken cancellationToken = default) =>
        IssueSessionCookieAsync(SessionAuthMethods.Passkey, startedAt: null, cancellationToken);

    /// <summary>
    /// A session that began with <paramref name="authMethod"/>, optionally at
    /// <paramref name="startedAt"/> — for the step-up rules, which depend on both: a tap
    /// must come from a passkey older than the session, and a recovery-code session may
    /// add one passkey within 15 minutes of starting.
    /// </summary>
    public async Task<string> IssueSessionCookieAsync(
        string authMethod, DateTime? startedAt, CancellationToken cancellationToken = default)
    {
        var (plaintext, hash) = SessionService.GenerateCookieValue();

        // Stamped by the app clock (Clock), as the sessions repository stamps a real session, at
        // the microseconds timestamptz keeps: the step-up rule compares this with when each
        // passkey was added, which the app clock stamps too. The column default is the
        // database's clock, which can lag or lead the app's by more than the time between
        // adding a passkey and issuing the session.
        var clockNow = Clock.GetUtcNow().UtcDateTime;
        await using var db = NewDbContext();
        db.AuthSessions.Add(new SessionRow
        {
            Id = Guid.NewGuid(),
            UserId = UserId,
            SessionHash = hash,
            ExpiresAt = clockNow.AddDays(1),
            AuthMethod = authMethod,
            CreatedAt = startedAt ?? new DateTime(clockNow.Ticks - clockNow.Ticks % 10, DateTimeKind.Utc),
        });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return plaintext;
    }

    /// <summary>
    /// Insert a bank-type account in this ledger and return its row.
    /// Defaults satisfy the cross-column CHECK constraints on
    /// <c>accounts</c> (no parent, no category_kind, opening_balance 0).
    /// </summary>
    public async Task<AccountRow> AddBankAccountAsync(
        string name,
        decimal openingBalance = 0m,
        CancellationToken cancellationToken = default,
        string currencyCode = "USD")
    {
        var row = new AccountRow
        {
            Id = Guid.NewGuid(),
            LedgerId = LedgerId,
            Name = name,
            AccountType = "bank",
            CurrencyCode = currencyCode,
            OpeningBalance = openingBalance,
            IsActive = true,
        };
        await using var db = NewDbContext();
        db.Accounts.Add(row);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return row;
    }

    /// <summary>
    /// Insert a non-category account of any <paramref name="accountType"/> —
    /// <see cref="AddBankAccountAsync"/> with the type spelled out, for cases
    /// where the TYPE is the thing under test (a liability that must subtract,
    /// an asset that must not).
    /// </summary>
    public async Task<AccountRow> AddAccountAsync(
        string name,
        string accountType,
        decimal openingBalance = 0m,
        CancellationToken cancellationToken = default,
        string currencyCode = "USD")
    {
        var row = new AccountRow
        {
            Id = Guid.NewGuid(),
            LedgerId = LedgerId,
            Name = name,
            AccountType = accountType,
            CurrencyCode = currencyCode,
            OpeningBalance = openingBalance,
            IsActive = true,
        };
        await using var db = NewDbContext();
        db.Accounts.Add(row);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return row;
    }

    /// <summary>
    /// Insert an investment (brokerage) account plus its system-managed
    /// Holdings sibling (ADR-0019), linking the brokerage to the sibling
    /// via <c>accounts.holdings_account_id</c>. Returns the brokerage row;
    /// call <see cref="AddHoldingAsync"/> with its
    /// <see cref="AccountRow.HoldingsAccountId"/> to drop position rows.
    /// </summary>
    /// <param name="withHoldingsSibling">
    /// Pass <c>false</c> to mint a brokerage with <c>holdings_account_id</c> NULL —
    /// a cash-only investment account that has never held a position (an emptied
    /// rollover stub, a CD, a sweep account). It is still a brokerage: it takes
    /// transfers, so reporting must classify them. Returns a row whose
    /// <see cref="AccountRow.HoldingsAccountId"/> is null.
    /// </param>
    /// <param name="openingBalance">
    /// Starting balance, as of <paramref name="openedOn"/>. Moneydance ledgers
    /// usually leave this 0 and carry all history as transactions, but an account
    /// CAN be opened with a balance — and returns treats the two cases
    /// differently, so tests need both.
    /// </param>
    /// <param name="openedOn">
    /// The account's Start Date (mig 127 / ADR-0050) — the as-of date of
    /// <paramref name="openingBalance"/>.
    /// </param>
    public async Task<AccountRow> AddInvestmentAccountAsync(
        string name,
        bool withHoldingsSibling = true,
        decimal openingBalance = 0m,
        DateOnly? openedOn = null,
        string currencyCode = "USD",
        CancellationToken cancellationToken = default)
    {
        var holdingsSibling = withHoldingsSibling
            ? new AccountRow
            {
                Id = Guid.NewGuid(),
                LedgerId = LedgerId,
                Name = $"{name} Holdings",
                AccountType = "investment",
                CurrencyCode = currencyCode,
                OpeningBalance = 0m,
                IsActive = true,
                IsSystem = true,
            }
            : null;
        var brokerage = new AccountRow
        {
            Id = Guid.NewGuid(),
            LedgerId = LedgerId,
            Name = name,
            AccountType = "investment",
            CurrencyCode = currencyCode,
            OpeningBalance = openingBalance,
            OpenedOn = openedOn,
            IsActive = true,
            HoldingsAccountId = holdingsSibling?.Id,
        };
        await using var db = NewDbContext();
        if (holdingsSibling is not null) db.Accounts.Add(holdingsSibling);
        db.Accounts.Add(brokerage);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return brokerage;
    }

    /// <summary>
    /// Seed an in-kind share transfer (<c>action='transfer_shares'</c>, ADR-0065):
    /// securities move between two brokerages with NO cash leg. Four legs, and
    /// every one of them faces an account inside its OWN brokerage — which is
    /// precisely why reporting could not see the value crossing accounts:
    /// <code>
    ///   source sibling   -> source brokerage    -(qty*price)   shares out
    ///   source brokerage -> source sibling                0
    ///   dest sibling     -> dest brokerage      +(qty*price)   shares in
    ///   dest brokerage   -> dest sibling                  0
    /// </code>
    /// The two accounts are joined only by the shared header. Raw-SQL seed, like
    /// the other investment helpers; recomputes both brokerages' balances.
    /// </summary>
    public async Task<Guid> AddTransferSharesAsync(
        Guid sourceBrokerageId,
        Guid sourceHoldingsId,
        Guid destBrokerageId,
        Guid destHoldingsId,
        Guid securityId,
        decimal quantity,
        decimal unitPrice,
        DateTime postedAt,
        CancellationToken cancellationToken = default)
    {
        var headerId = Guid.NewGuid();
        var value = decimal.Round(quantity * unitPrice, 2);

        await using var db = NewDbContext();
        // The ledger write lock first (migration 275): the recomputes below refuse a
        // transaction that wrote without it.
        await using var transaction = await db.BeginLedgerWriteAsync(LedgerId, cancellationToken)
                                              .ConfigureAwait(false);
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                     originating_account_id)
            VALUES ({headerId}, {LedgerId}, 'manual', 'transfer_shares', 'in-kind transfer',
                    {postedAt}, {postedAt}, {sourceBrokerageId});
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount,
                                  security_id, quantity, unit_price, posting_role)
            VALUES
                ({Guid.NewGuid()}, {headerId}, {LedgerId}, {sourceHoldingsId},  0, {-value},
                 {securityId}, {-quantity}, {unitPrice}, 'security'),
                ({Guid.NewGuid()}, {headerId}, {LedgerId}, {sourceBrokerageId}, 0, 0,
                 NULL, NULL, NULL, 'security'),
                ({Guid.NewGuid()}, {headerId}, {LedgerId}, {destHoldingsId},    0, {value},
                 {securityId}, {quantity}, {unitPrice}, 'security'),
                ({Guid.NewGuid()}, {headerId}, {LedgerId}, {destBrokerageId},   0, 0,
                 NULL, NULL, NULL, 'security');",
            cancellationToken).ConfigureAwait(false);

        await db.Database.ExecuteSqlInterpolatedAsync(
            $@"SELECT fn_recompute_balances_for_account({sourceBrokerageId}, '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({sourceHoldingsId},  '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({destBrokerageId},   '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({destHoldingsId},    '0001-01-01'::timestamptz);",
            cancellationToken).ConfigureAwait(false);

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        await BackfillNotesAsync(headerId, cancellationToken).ConfigureAwait(false);
        return headerId;
    }

    /// <summary>
    /// Store the memo-and-tags presentation of a raw-seeded header the way the upgrade
    /// stores existing data (<see cref="Coffer.Api.Migrations.LegNotesBackfill"/>): raw SQL
    /// never reaches the save interceptor that does it for the API's writers. Run after the
    /// seed's transaction commits, as the backfill reads committed rows.
    /// </summary>
    private Task BackfillNotesAsync(Guid headerId, CancellationToken cancellationToken) =>
        Coffer.Api.Migrations.LegNotesBackfill.RunAsync(
            _database.ServiceConnectionString, LedgerId, cancellationToken, headerIds: [headerId]);

    /// <summary>
    /// Recompute the stored memo-and-tags presentation of the transaction that owns
    /// <paramref name="legOrHeaderId"/>, for a test that changed its rows by raw SQL.
    /// </summary>
    public async Task RecomputeNotesAsync(Guid legOrHeaderId, CancellationToken cancellationToken = default)
    {
        var headerId = await ResolveHeaderIdAsync(legOrHeaderId, cancellationToken).ConfigureAwait(false);
        await BackfillNotesAsync(headerId, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Store the memo-and-tags presentation of every transaction in the ledger, as the upgrade does.</summary>
    public Task RecomputeAllNotesAsync(CancellationToken cancellationToken = default) =>
        Coffer.Api.Migrations.LegNotesBackfill.RunAsync(_database.ServiceConnectionString, LedgerId, cancellationToken);

    /// <summary>
    /// Seed an investment BUY under ADR-0022: one header (<c>action='buy'</c>)
    /// plus a holdings-side leg on the Holdings sibling (carrying
    /// <c>security_id</c> + <c>quantity</c> + <c>unit_price</c> +
    /// <c>posting_role='security'</c>) paired with a cash leg on the brokerage.
    /// Raw-SQL seed (bypasses the API interceptors). Returns the holdings-side
    /// leg id. Recomputes the brokerage + holdings running balances (as
    /// <see cref="AddTransactionPairAsync"/> does) so <c>account_balance_as_of</c>
    /// sees the cash leg; the holdings feeder self-replays legs regardless. Cost
    /// is rounded once, half away from zero, at the places of the brokerage's
    /// currency, as the API rounds a computed figure (ADR-0114 D15); pass a
    /// qty×price that fits those places for exact test math.
    /// <paramref name="postedAt"/> must be UTC.
    /// </summary>
    public async Task<Guid> AddInvestmentBuyAsync(
        Guid brokerageAccountId,
        Guid holdingsAccountId,
        Guid securityId,
        decimal quantity,
        decimal unitPrice,
        DateTime postedAt,
        CancellationToken cancellationToken = default,
        string? importSource = null,
        string? externalId = null)
    {
        var headerId = Guid.NewGuid();
        var holdingsLegId = Guid.NewGuid();
        var cashLegId = Guid.NewGuid();
        var cost = await RoundAtCurrencyOfAsync(brokerageAccountId, quantity * unitPrice, cancellationToken)
            .ConfigureAwait(false);

        await using var db = NewDbContext();
        // The ledger write lock first (migration 275): the recomputes below refuse a
        // transaction that wrote without it.
        await using var transaction = await db.BeginLedgerWriteAsync(LedgerId, cancellationToken)
                                              .ConfigureAwait(false);
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                     originating_account_id, import_source, external_id)
            VALUES ({headerId}, {LedgerId}, 'manual', 'buy', 'buy', {postedAt}, {postedAt},
                    {brokerageAccountId}, {importSource}, {externalId});
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount,
                                  security_id, quantity, unit_price, posting_role)
            VALUES
                ({holdingsLegId}, {headerId}, {LedgerId}, {holdingsAccountId}, 0, {cost},
                 {securityId}, {quantity}, {unitPrice}, 'security'),
                ({cashLegId},     {headerId}, {LedgerId}, {brokerageAccountId}, 0, {-cost},
                 NULL, NULL, NULL, 'security');",
            cancellationToken).ConfigureAwait(false);

        // Balance triggers are retired (mig 102) and raw seeds bypass the EF
        // interceptor, so recompute the affected accounts' running balances
        // explicitly — account_balance_as_of reads txn_header_account_balances.
        await db.Database.ExecuteSqlInterpolatedAsync(
            $@"SELECT fn_recompute_balances_for_account({brokerageAccountId}, '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({holdingsAccountId},  '0001-01-01'::timestamptz);",
            cancellationToken).ConfigureAwait(false);

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        await BackfillNotesAsync(headerId, cancellationToken).ConfigureAwait(false);
        return holdingsLegId;
    }

    /// <summary>
    /// Seed an investment SELL, the mirror of <see cref="AddInvestmentBuyAsync"/>: one
    /// header (<c>action='sell'</c>), a holdings-side leg carrying the disposal (negative
    /// quantity, minus the proceeds) and the cash leg on the brokerage (plus the
    /// proceeds). The shape the FIFO walk reads a disposal from. Raw-SQL seed, so it
    /// recomputes both running balances itself and leaves the holdings projection to
    /// <see cref="RecomputeHoldingsAsync"/>. Returns the holdings-side leg id. Proceeds
    /// are rounded as <see cref="AddInvestmentBuyAsync"/> rounds a cost.
    /// </summary>
    public async Task<Guid> AddInvestmentSellAsync(
        Guid brokerageAccountId,
        Guid holdingsAccountId,
        Guid securityId,
        decimal quantity,
        decimal unitPrice,
        DateTime postedAt,
        CancellationToken cancellationToken = default,
        string? importSource = null,
        string? externalId = null)
    {
        var headerId = Guid.NewGuid();
        var holdingsLegId = Guid.NewGuid();
        var proceeds = await RoundAtCurrencyOfAsync(brokerageAccountId, quantity * unitPrice, cancellationToken)
            .ConfigureAwait(false);

        await using var db = NewDbContext();
        // The ledger write lock first (migration 275): the recomputes below refuse a
        // transaction that wrote without it.
        await using var transaction = await db.BeginLedgerWriteAsync(LedgerId, cancellationToken)
                                              .ConfigureAwait(false);
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                     originating_account_id, import_source, external_id)
            VALUES ({headerId}, {LedgerId}, 'manual', 'sell', 'sell', {postedAt}, {postedAt},
                    {brokerageAccountId}, {importSource}, {externalId});
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount,
                                  security_id, quantity, unit_price, posting_role)
            VALUES
                ({holdingsLegId},  {headerId}, {LedgerId}, {holdingsAccountId}, 0, {-proceeds},
                 {securityId}, {-quantity}, {unitPrice}, 'security'),
                ({Guid.NewGuid()}, {headerId}, {LedgerId}, {brokerageAccountId}, 0, {proceeds},
                 NULL, NULL, NULL, 'security');",
            cancellationToken).ConfigureAwait(false);

        await db.Database.ExecuteSqlInterpolatedAsync(
            $@"SELECT fn_recompute_balances_for_account({brokerageAccountId}, '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({holdingsAccountId},  '0001-01-01'::timestamptz);",
            cancellationToken).ConfigureAwait(false);

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        await BackfillNotesAsync(headerId, cancellationToken).ConfigureAwait(false);
        return holdingsLegId;
    }

    /// <summary>
    /// <paramref name="value"/> rounded once, half away from zero, at the places of
    /// <paramref name="accountId"/>'s currency (<c>CurrencyMinorUnits.RoundAwayFromZero</c>,
    /// ADR-0114 D15): how the API rounds a figure it computes for that account.
    /// </summary>
    private async Task<decimal> RoundAtCurrencyOfAsync(
        Guid accountId, decimal value, CancellationToken cancellationToken)
    {
        await using var db = NewDbContext();
        var currency = await db.Accounts.AsNoTracking()
            .Where(a => a.Id == accountId)
            .Select(a => a.CurrencyCode)
            .SingleAsync(cancellationToken)
            .ConfigureAwait(false);
        return Coffer.Domain.Money.CurrencyMinorUnits.RoundAwayFromZero(value, currency);
    }

    /// <summary>
    /// Seed shares ARRIVING without a price: a Moneydance <c>ShrsIn</c> (Coffer
    /// <c>action='buyx'</c>, the provider action in <c>provider_raw_payload</c>) whose
    /// holdings leg carries the shares and their carried basis as its amount, and no
    /// unit price. A share movement, so ADR-0084 D6 never lets it price a day: the
    /// position it opens has traded at no price at all. Raw-SQL seed like the buys;
    /// recomputes the running balances and posting counts and leaves the holdings
    /// projection to <see cref="RecomputeHoldingsAsync"/>. Returns the holdings-side leg id.
    /// <para>
    /// The importer's shape for a buyx: the security posting pairs the brokerage's cash
    /// with its holdings, and the transfer posting pairs the brokerage's cash with
    /// <paramref name="counterAccountId"/>, which books the basis. The brokerage is on
    /// both postings and nets to zero, and owns the event.
    /// </para>
    /// <para>
    /// <paramref name="carryUnitPrice"/> writes the carried basis per share as the leg's
    /// unit price, as an in-kind transfer imported from Moneydance carries one. Still a
    /// share movement, so it still prices nothing.
    /// </para>
    /// </summary>
    public async Task<Guid> AddSharesInAsync(
        Guid brokerageAccountId,
        Guid holdingsAccountId,
        Guid counterAccountId,
        Guid securityId,
        decimal quantity,
        decimal costBasis,
        DateTime postedAt,
        bool carryUnitPrice = false,
        CancellationToken cancellationToken = default)
    {
        var headerId = Guid.NewGuid();
        var holdingsLegId = Guid.NewGuid();
        decimal? unitPrice = carryUnitPrice ? decimal.Round(costBasis / quantity, 6) : null;

        await using var db = NewDbContext();
        // The ledger write lock first (migration 275): the recomputes below refuse a
        // transaction that wrote without it.
        await using var transaction = await db.BeginLedgerWriteAsync(LedgerId, cancellationToken)
                                              .ConfigureAwait(false);
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at,
                                     created_at, provider_raw_payload, originating_account_id)
            VALUES ({headerId}, {LedgerId}, 'manual', 'buyx', 'shares in', {postedAt},
                    {postedAt}, '{{""qif_invst_action"": ""ShrsIn""}}'::jsonb, {brokerageAccountId});
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount,
                                  security_id, quantity, unit_price, posting_role)
            VALUES
                ({holdingsLegId},  {headerId}, {LedgerId}, {holdingsAccountId},  0, {costBasis},
                 {securityId}, {quantity}, {unitPrice}, 'security'),
                ({Guid.NewGuid()}, {headerId}, {LedgerId}, {brokerageAccountId}, 0, {-costBasis},
                 NULL, NULL, NULL, 'security'),
                ({Guid.NewGuid()}, {headerId}, {LedgerId}, {brokerageAccountId}, 1, {costBasis},
                 NULL, NULL, NULL, 'transfer'),
                ({Guid.NewGuid()}, {headerId}, {LedgerId}, {counterAccountId},   1, {-costBasis},
                 NULL, NULL, NULL, 'transfer');",
            cancellationToken).ConfigureAwait(false);

        await db.Database.ExecuteSqlInterpolatedAsync(
            $@"SELECT fn_recompute_balances_for_account({holdingsAccountId},  '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({brokerageAccountId}, '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({counterAccountId},   '0001-01-01'::timestamptz);
               SELECT fn_recompute_posting_counts_for_header({headerId});",
            cancellationToken).ConfigureAwait(false);

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        await BackfillNotesAsync(headerId, cancellationToken).ConfigureAwait(false);
        return holdingsLegId;
    }

    /// <summary>
    /// A cash dividend as the investment entry form writes one (<c>dividend_cash</c>,
    /// <c>InvestmentTransactionsRepository.BuildPostings</c>): one category pair, cash into
    /// the brokerage and the income out of the category, both legs
    /// <c>posting_role='income'</c>, the security on the brokerage's leg. Returns the
    /// header id.
    /// </summary>
    /// <remarks>
    /// No leg on the holdings sibling: a cash dividend moves no shares, and no writer adds
    /// one (an accepted import goes through the entry form, a reminder's template through
    /// the same posting builder, and the Moneydance import drops the zero security split).
    /// A zero security leg at the pair's posting index made that posting three legs, so
    /// every reader that pairs a leg with the others of its posting counted the category
    /// leg twice (<see cref="DividendSeedShapeTests"/>). The category leg carries no
    /// security_id: an ordinary posting that hangs off an investment header.
    /// <para>
    /// Raw-SQL seed, so it recomputes what an EF save would: the two accounts' running
    /// balances, which <c>account_balance_as_of</c> reads, and the header's posting counts.
    /// Without the balances the cash it pays is invisible to every as-of valuation until
    /// some later helper happens to recompute the brokerage.
    /// </para>
    /// </remarks>
    public async Task<Guid> AddInvestmentDividendAsync(
        Guid brokerageAccountId,
        Guid securityId,
        Guid incomeCategoryId,
        decimal amount,
        DateTime postedAt,
        CancellationToken cancellationToken = default)
    {
        var headerId = Guid.NewGuid();
        var cashLegId = Guid.NewGuid();
        var incomeLegId = Guid.NewGuid();

        await using var db = NewDbContext();
        // The ledger write lock first (migration 275): the recomputes below refuse a
        // transaction that wrote without it.
        await using var transaction = await db.BeginLedgerWriteAsync(LedgerId, cancellationToken)
                                              .ConfigureAwait(false);
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                     originating_account_id)
            VALUES ({headerId}, {LedgerId}, 'manual', 'dividend_cash', 'dividend', {postedAt}, {postedAt},
                    {brokerageAccountId});
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount,
                                  security_id, quantity, unit_price, posting_role)
            VALUES
                ({cashLegId},     {headerId}, {LedgerId}, {brokerageAccountId}, 0, {amount},
                 {securityId}, NULL, NULL, 'income'),
                ({incomeLegId},   {headerId}, {LedgerId}, {incomeCategoryId}, 0, {-amount},
                 NULL, NULL, NULL, 'income');",
            cancellationToken).ConfigureAwait(false);

        await db.Database.ExecuteSqlInterpolatedAsync(
            $@"SELECT fn_recompute_balances_for_account({brokerageAccountId}, '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({incomeCategoryId},   '0001-01-01'::timestamptz);
               SELECT fn_recompute_posting_counts_for_header({headerId});",
            cancellationToken).ConfigureAwait(false);

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        await BackfillNotesAsync(headerId, cancellationToken).ConfigureAwait(false);
        return headerId;
    }

    /// <summary>
    /// Seed one <see cref="Boundary.Position"/> as a real, projected position — the
    /// holdings row, the buy, and the recompute — in a single call.
    /// </summary>
    /// <remarks>
    /// The three steps are together because doing two of them is a trap that has
    /// already cost a debugging session: <see cref="RecomputeHoldingsAsync"/> REFRESHES
    /// existing <c>holdings</c> rows rather than discovering positions from legs, so
    /// seeding a buy and recomputing silently leaves the projection empty. A test that
    /// then compares a projection-reading path against a leg-replaying path fails on
    /// the fixture rather than on the invariant it meant to check.
    /// <para>
    /// <b>KNOWN LIMITATION — this seeds no <c>lots</c> rows.</b> Migration 202 made the
    /// FIFO walk pure, so <c>recompute_holdings_cost_basis</c> derives lots in memory
    /// and persists only quantity, cost basis and realized gains; the <c>lots</c> table
    /// is written by the investment-transaction WRITE PATH
    /// (<c>InvestmentTransactionsRepository</c>) and by snapshot restore. A position
    /// seeded here therefore has correct holdings and basis but nothing for a
    /// lot-consuming endpoint to find, and <c>transfer_shares</c> rejects it with
    /// <c>investment-txn-transfer-shares-insufficient</c>.
    /// </para>
    /// <para>
    /// So: use this for tests that READ a valuation (net worth, returns, cost basis).
    /// A test that exercises an endpoint consuming lots must buy through the API
    /// instead — see <c>InKindTransferBoundaryTests</c>, which does exactly that.
    /// </para>
    /// </remarks>
    public async Task<Guid> AddBoundaryPositionAsync(
        Guid brokerageAccountId,
        Guid holdingsAccountId,
        Guid securityId,
        Boundary.Position position,
        DateTime postedAt,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(position);

        await AddHoldingAsync(holdingsAccountId, securityId, quantity: 0m, costBasis: 0m,
                              cancellationToken).ConfigureAwait(false);
        var legId = await AddInvestmentBuyAsync(
            brokerageAccountId, holdingsAccountId, securityId,
            position.Quantity, position.BuyPrice, postedAt, cancellationToken)
            .ConfigureAwait(false);
        await RecomputeHoldingsAsync(cancellationToken).ConfigureAwait(false);
        return legId;
    }

    /// <summary>
    /// Recompute the <c>holdings</c> / <c>lots</c> projection from the legs, the way
    /// an API write path does.
    /// </summary>
    /// <remarks>
    /// Necessary because migration 104 DROPPED the holdings triggers. In the app the
    /// projection is kept in step by an EF <c>SaveChangesInterceptor</c>
    /// (<c>HoldingsRecomputeInterceptor</c>), which fires once per <c>SaveChanges</c>
    /// — but these fixtures seed by raw SQL, which never reaches the ChangeTracker,
    /// so nothing fires. That is a property of the FIXTURES, not a hole in the app:
    /// the API writes only through EF, which the no-raw-SQL audit enforces.
    /// <para>
    /// It REFRESHES existing rows rather than discovering positions — the function
    /// loops over <c>holdings</c> and re-derives each from the legs, so a
    /// (holdings-account, security) pair with legs but no row is not picked up. The
    /// write path creates the row; a raw seed must too, via
    /// <see cref="AddHoldingAsync"/>. Seeding buys alone and calling this returns 0
    /// and changes nothing.
    /// </para>
    /// </remarks>
    public async Task RecomputeHoldingsAsync(CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT recompute_holdings_cost_basis({LedgerId}, NULL, NULL);",
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Seed a stock-split event (migration 060): one <c>security_splits</c> row
    /// with <paramref name="ratio"/> effective at <paramref name="splitAt"/>
    /// (2.0 = 2-for-1 forward; 0.5 = 1-for-2 reverse). Raw-SQL seed — the API
    /// side has no <c>security_splits</c> EF entity. <paramref name="splitAt"/>
    /// must be UTC.
    /// </summary>
    public async Task AddSecuritySplitAsync(
        Guid securityId, decimal ratio, DateTime splitAt,
        CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO security_splits (id, ledger_id, security_id, split_at, ratio)
            VALUES ({Guid.NewGuid()}, {LedgerId}, {securityId}, {splitAt}, {ratio});",
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Flip the per-account <c>is_trade_commission</c> flag on a
    /// brokerage row (migration 056). Tests use this to exercise both
    /// fee-into-basis and fee-as-expense-only behaviors via the
    /// recompute function. Direct EF update — bypasses the API
    /// endpoint that owns the user-facing flow.
    /// </summary>
    public async Task SetIsTradeCommissionAsync(
        Guid accountId, bool isOn, CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Accounts
            .Where(a => a.Id == accountId && a.LedgerId == LedgerId)
            .ExecuteUpdateAsync(s => s.SetProperty(a => a.IsTradeCommission, isOn),
                cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// Flip the per-account <c>is_active</c> flag. Direct EF
    /// update — tests use this to exercise the inactive-account 422
    /// gate without going through PATCH /accounts/{id}/active.
    /// </summary>
    public async Task SetIsActiveAsync(
        Guid accountId, bool isActive, CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Accounts
            .Where(a => a.Id == accountId && a.LedgerId == LedgerId)
            .ExecuteUpdateAsync(s => s.SetProperty(a => a.IsActive, isActive),
                cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>Flip a security's user-editable <c>is_active</c> flag, as PATCH /securities does.</summary>
    public async Task SetSecurityActiveAsync(
        Guid securityId, bool isActive, CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Securities
            .Where(s => s.Id == securityId && s.LedgerId == LedgerId)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.IsActive, isActive), cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// Insert a security in the global catalog and return its id. Optional
    /// <paramref name="ticker"/> is what the Portfolio View renders as the
    /// chip label; <paramref name="assetClass"/> matches the
    /// <c>securities.asset_class</c> CHECK list. <paramref name="shareDecimals"/> is the
    /// most decimal places a typed share count may carry (ADR-0120); the fixture's default is
    /// the column's ceiling, twelve, so a test that types a fractional count (the boundary
    /// matrix's six places) is not refused by a rule it is not about. A test of the rule, or
    /// of a rule that reads the setting, passes the places it means.
    /// </summary>
    public async Task<Guid> AddSecurityAsync(
        string name,
        string? ticker = null,
        string? assetClass = "equity",
        string? quoteSymbol = null,
        bool autoPrice = true,
        bool quoteSymbolPublic = true,
        CancellationToken cancellationToken = default,
        int shareDecimals = 12,
        string? vehicleType = null)
    {
        var row = new SecurityRow
        {
            Id = Guid.NewGuid(),
            LedgerId = LedgerId,
            Ticker = ticker,
            Name = name,
            AssetClass = assetClass,
            VehicleType = vehicleType,
            IsActive = true,
            QuoteSymbol = quoteSymbol,
            AutoPrice = autoPrice,
            QuoteSymbolPublic = quoteSymbolPublic,
            ShareDecimals = shareDecimals,
        };
        await using var db = NewDbContext();
        db.Securities.Add(row);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return row.Id;
    }

    /// <summary>
    /// Insert a holdings row on the Holdings sibling account. The Portfolio
    /// View reads from here, joined to <see cref="SecurityRow"/> for the
    /// label and (separately) to <see cref="SecurityPriceRow"/> for the
    /// current value.
    /// </summary>
    public async Task AddHoldingAsync(
        Guid holdingsAccountId,
        Guid securityId,
        decimal quantity,
        decimal costBasis,
        CancellationToken cancellationToken = default)
    {
        var row = new HoldingRow
        {
            Id = Guid.NewGuid(),
            LedgerId = LedgerId,
            AccountId = holdingsAccountId,
            SecurityId = securityId,
            Quantity = quantity,
            CostBasis = costBasis,
            AsOf = DateTime.UtcNow,
        };
        await using var db = NewDbContext();
        db.Holdings.Add(row);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Insert a price snapshot for a security. The Portfolio View reads the
    /// row with the latest <c>price_date</c> per security; insert multiple
    /// rows in tests that exercise "stale price gets superseded".
    /// </summary>
    public async Task AddSecurityPriceAsync(
        Guid securityId,
        decimal price,
        DateTime priceDate,
        string source = PriceSource.Import,
        string currencyCode = "USD",
        CancellationToken cancellationToken = default)
    {
        var row = new SecurityPriceRow
        {
            Id = Guid.NewGuid(),
            LedgerId = LedgerId,
            SecurityId = securityId,
            Price = price,
            CurrencyCode = currencyCode,
            PriceDate = DateOnly.FromDateTime(priceDate),
            Source = source,
        };
        await using var db = NewDbContext();
        db.SecurityPrices.Add(row);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Insert a multi-asset look-through sleeve (ADR-0067) for a security.
    /// <paramref name="weight"/> is a percent (0-100) of the wrapper in the given
    /// <paramref name="assetClass"/> × optional <paramref name="region"/>. The
    /// owning security must have <c>asset_class = 'multi_asset'</c> for allocation
    /// to decompose through these (mig 153).
    /// </summary>
    public async Task AddSecurityComponentAsync(
        Guid securityId,
        string assetClass,
        decimal weight,
        string? region = null,
        CancellationToken cancellationToken = default)
    {
        var row = new SecurityComponentRow
        {
            Id = Guid.NewGuid(),
            SecurityId = securityId,
            LedgerId = LedgerId,
            ComponentAssetClass = assetClass,
            ComponentRegion = region,
            Weight = weight,
        };
        await using var db = NewDbContext();
        db.SecurityComponents.Add(row);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Insert a category-type account in this ledger and return its row.
    /// <paramref name="kind"/> is the <c>category_kind</c> column
    /// (<c>income</c> or <c>expense</c>); the cross-column CHECK pairs
    /// it with <c>account_type='category'</c>. Optional
    /// <paramref name="parentId"/> nests this category under another
    /// category to exercise the <c>account_path()</c> recursive walk. An
    /// optional <paramref name="id"/> fixes the row's id, for a test whose
    /// subject is the order ids sort in.
    /// </summary>
    public async Task<AccountRow> AddCategoryAsync(
        string name,
        string kind = "expense",
        Guid? parentId = null,
        CancellationToken cancellationToken = default,
        string currencyCode = "USD",
        Guid? id = null)
    {
        var row = new AccountRow
        {
            Id = id ?? Guid.NewGuid(),
            LedgerId = LedgerId,
            Name = name,
            AccountType = "category",
            CategoryKind = kind,
            CurrencyCode = currencyCode,
            OpeningBalance = 0m,
            IsActive = true,
            ParentId = parentId,
        };
        await using var db = NewDbContext();
        db.Accounts.Add(row);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return row;
    }

    /// <summary>
    /// Insert a paired transaction across two accounts per ADR-0022: one
    /// <c>txn_headers</c> row + two <c>txn_legs</c> rows sharing
    /// <c>posting_index = 0</c>. <paramref name="amount"/> is applied
    /// positively on the "from" leg and negatively on the "to" leg so the
    /// pair sums to zero.
    /// </summary>
    /// <remarks>
    /// Returns <c>(FromTxnId, ToTxnId)</c> — the two leg ids of the
    /// posting. Callers that need to operate on header-level fields
    /// (hide, mark merged, set check number, tag) pass either leg id;
    /// the helper resolves it to the header internally.
    /// </remarks>
    /// <param name="postingRole">
    /// Optional <c>txn_legs.posting_role</c> for BOTH legs — <c>income</c>,
    /// <c>fee</c>, <c>transfer</c> or <c>security</c> (ADR-0027). Null leaves it
    /// unset, which is what a plain cash transfer carries. Reporting keys on this
    /// to tell a dividend from a contribution when both face a category, so tests
    /// covering that distinction must set it.
    /// </param>
    public async Task<(Guid FromTxnId, Guid ToTxnId)> AddTransactionPairAsync(
        Guid fromAccountId,
        Guid toAccountId,
        decimal amount,
        DateTime postedAt,
        string payee = "test-payee",
        string? postingRole = null,
        CancellationToken cancellationToken = default)
    {
        var headerId = Guid.NewGuid();
        var fromLegId = Guid.NewGuid();
        var toLegId = Guid.NewGuid();

        await using var db = NewDbContext();
        // The ledger write lock first (migration 275): the recomputes below refuse a
        // transaction that wrote without it.
        await using var transaction = await db.BeginLedgerWriteAsync(LedgerId, cancellationToken)
                                              .ConfigureAwait(false);

        // Pin created_at to postedAt — both columns become test-controlled
        // deterministic timestamps. Letting created_at fall through to
        // the column DEFAULT now() means it tracks the Postgres container
        // clock, which drifts forward of the test process's
        // DateTime.UtcNow under Docker; tests that pin selectedAt against
        // DateTime.UtcNow then race that drift on the predicate
        // created_at <= selectedAt and flake under suite contention.
        // origin='manual' + external_id NULL satisfies the mig-109
        // CHECK (external_id IS NOT NULL OR origin = 'manual'). The
        // is_user_defined column was dropped in mig 109; the manual
        // /transactions POST writes origin='manual' as the equivalent
        // signal.
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, payee, posted_at, created_at,
                                     originating_account_id)
            VALUES ({headerId}, {LedgerId}, 'manual', {payee}, {postedAt}, {postedAt},
                    {fromAccountId});
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount, posting_role)
            VALUES
                ({fromLegId}, {headerId}, {LedgerId}, {fromAccountId}, 0, {amount},  {postingRole}),
                ({toLegId},   {headerId}, {LedgerId}, {toAccountId},   0, {-amount}, {postingRole});",
            cancellationToken).ConfigureAwait(false);

        // Mig 102: balance triggers retired; the interceptor sits on
        // EF SaveChanges and doesn't see raw SQL. Seed helpers
        // explicitly recompute so test fixtures match the post-API-
        // write state — same shape the Moneydance importer (#4) uses.
        await db.Database.ExecuteSqlInterpolatedAsync(
            $@"SELECT fn_recompute_balances_for_account({fromAccountId}, '0001-01-01'::timestamptz);
               SELECT fn_recompute_balances_for_account({toAccountId},   '0001-01-01'::timestamptz);",
            cancellationToken).ConfigureAwait(false);

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        await BackfillNotesAsync(headerId, cancellationToken).ConfigureAwait(false);
        return (fromLegId, toLegId);
    }

    /// <summary>
    /// Seed a multi-split transaction under ADR-0022: one
    /// <c>txn_headers</c> row + N postings × 2 legs. Each posting has
    /// <c>posting_index</c> = leg index (0..N-1), one leg on the
    /// primary account and one on the target.
    /// </summary>
    /// <remarks>
    /// Returns the list of origin-side leg ids (one per posting, in
    /// posting-index order) and the header id (the group identity under
    /// ADR-0022; legacy tests still refer to it as "groupId").
    /// </remarks>
    public async Task<(IReadOnlyList<Guid> OriginIds, Guid GroupId)> AddMultiSplitAsync(
        Guid primaryAccountId,
        IReadOnlyList<(Guid TargetAccountId, decimal Amount)> legs,
        DateTime postedAt,
        string payee = "split-payee",
        CancellationToken cancellationToken = default)
    {
        if (legs.Count < 2)
            throw new ArgumentException(
                "A multi-split transaction needs ≥2 legs.", nameof(legs));

        var headerId = Guid.NewGuid();
        var originIds = new Guid[legs.Count];
        var targetIds = new Guid[legs.Count];
        for (var i = 0; i < legs.Count; i++)
        {
            originIds[i] = Guid.NewGuid();
            targetIds[i] = Guid.NewGuid();
        }

        await using var db = NewDbContext();
        // The ledger write lock first (migration 275): the recomputes below refuse a
        // transaction that wrote without it.
        await using var transaction = await db.BeginLedgerWriteAsync(LedgerId, cancellationToken)
            .ConfigureAwait(false);

        // Pin created_at to postedAt — see AddTransactionPairAsync for
        // why the seeder owns this column instead of letting the DB
        // DEFAULT now() drift against the test wall clock.
        // origin='manual' + external_id NULL satisfies the mig-109
        // CHECK (external_id IS NOT NULL OR origin = 'manual').
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, payee, posted_at, created_at,
                                     originating_account_id)
            VALUES ({headerId}, {LedgerId}, 'manual', {payee}, {postedAt}, {postedAt},
                    {primaryAccountId});",
            cancellationToken).ConfigureAwait(false);

        for (var i = 0; i < legs.Count; i++)
        {
            var leg = legs[i];
            var originLegId = originIds[i];
            var targetLegId = targetIds[i];
            await db.Database.ExecuteSqlInterpolatedAsync($@"
                INSERT INTO txn_legs
                    (id, header_id, ledger_id, account_id, posting_index, amount)
                VALUES
                    ({originLegId}, {headerId}, {LedgerId}, {primaryAccountId},   {i}, {leg.Amount}),
                    ({targetLegId}, {headerId}, {LedgerId}, {leg.TargetAccountId}, {i}, {-leg.Amount});",
                cancellationToken).ConfigureAwait(false);
        }

        // Mig 102: recompute every touched account so seed state
        // matches the post-API-write state (see AddTransactionPairAsync).
        var touched = new HashSet<Guid> { primaryAccountId };
        foreach (var leg in legs) touched.Add(leg.TargetAccountId);
        foreach (var accountId in touched)
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT fn_recompute_balances_for_account({accountId}, '0001-01-01'::timestamptz);",
                cancellationToken).ConfigureAwait(false);
        }

        // Mig 120: the raw leg inserts above carry the DEFAULT-1 posting
        // counts; recompute them for the header so seed state matches
        // the post-API-write state (the LegDerivedRecomputeInterceptor
        // would do this after an EF-tracked save). Without this the
        // resolved_transactions view reports header_total_postings = 1
        // and the multi-posting target rows collapse incorrectly.
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"SELECT fn_recompute_posting_counts_for_header({headerId});",
            cancellationToken).ConfigureAwait(false);

        await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        await BackfillNotesAsync(headerId, cancellationToken).ConfigureAwait(false);
        return (originIds, headerId);
    }

    /// <summary>
    /// Hide an entire event: <c>txn_headers.is_hidden = TRUE</c>.
    /// <paramref name="legOrHeaderId"/> accepts either a leg id (from
    /// <see cref="AddTransactionPairAsync"/>) or a header id (from
    /// <see cref="AddMultiSplitAsync"/>); the helper resolves to the header.
    /// </summary>
    /// <remarks>
    /// Sets the canonical column, which is what the app's hide path writes, so
    /// tests built on it assert against a state the app can produce.
    /// </remarks>
    public async Task HideTransactionAsync(
        Guid legOrHeaderId, CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            UPDATE txn_headers SET is_hidden = TRUE
             WHERE id = COALESCE(
                       (SELECT header_id FROM txn_legs WHERE id = {legOrHeaderId}),
                       {legOrHeaderId});",
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Rebuild the denormalised posting counts (mig 120) for every header in the
    /// ledger, the way an EF save would.
    /// </summary>
    /// <remarks>
    /// Raw-SQL seeds never reach <c>LegDerivedRecomputeInterceptor</c>, so the
    /// counts stay at the column default of 1 while the legs say otherwise. That
    /// is the same shape as the defect class these fixtures help test for — a
    /// write that bypasses the ChangeTracker and leaves a projection stale — so a
    /// fixture that leaves it behind is producing data production could not.
    /// </remarks>
    public async Task RecomputePostingCountsAsync(CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        var headerIds = await db.TxnHeaders.AsNoTracking()
            .Where(h => h.LedgerId == LedgerId)
            .Select(h => h.Id)
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        foreach (var headerId in headerIds)
        {
            _ = await db.RecomputePostingCountsForHeader(headerId)
                .Select(r => r.HeaderId)
                .FirstAsync(cancellationToken)
                .ConfigureAwait(false);
        }
    }

    /// <summary>
    /// Seed the <c>trade</c>-source <c>security_prices</c> rows that a real write
    /// would have left behind, for every trade leg raw-seeded into this ledger.
    /// </summary>
    /// <remarks>
    /// The same trap as <see cref="RecomputePostingCountsAsync"/>: raw seeds bypass
    /// <c>TradePriceFromLegInterceptor</c>, so a fixture built from them has trade
    /// legs and no prices — which the trade-prices consistency check reports as
    /// drift, correctly. Call this wherever a fixture is meant to stand for a
    /// CONSISTENT ledger; leave it out where the missing prices are the point.
    /// <para>
    /// Passes only the (security, day) keys: migration 234's rule decides the
    /// price. Restating "last trade of the day" here in LINQ would make the
    /// fixture a copy of the rule, free to drift from it and to agree with a
    /// checker that is wrong.
    /// </para>
    /// </remarks>
    public async Task RecomputeTradePricesAsync(CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        var rows = await db.TxnLegs.AsNoTracking()
            .Where(l => l.LedgerId == LedgerId
                     && l.SecurityId != null
                     && l.Quantity != null && l.Quantity != 0m
                     && l.UnitPrice != null && l.UnitPrice > 0m)
            .Join(db.TxnHeaders.AsNoTracking().Where(h => !h.IsRecurringTemplate),
                  l => l.HeaderId, h => h.Id,
                  (l, h) => new { h.PostedAt, l.SecurityId })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var days = rows
            .Select(r => (LedgerId,
                          SecurityId: r.SecurityId!.Value,
                          Day: DateOnly.FromDateTime(r.PostedAt)))
            .Distinct();

        await new TradePriceRecomputeService(db)
            .ReseedAsync(days, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// Re-run <c>fn_recompute_balances_for_account</c> over the given accounts from
    /// the beginning of time. The seed helpers recompute at insert, but the
    /// mutation helpers (<see cref="HideTransactionAsync"/>,
    /// <see cref="EditHeaderAsync"/>, <see cref="MarkTransactionMergedAsync"/>)
    /// write raw SQL that the BalanceRecomputeInterceptor never sees — so a test
    /// that hides or re-dates an event and then asserts on a BALANCE (rather than
    /// on the register) must call this in between. Migration 103 gave the recompute
    /// its <c>is_hidden</c> filter; it only takes effect on the next run.
    /// </summary>
    public async Task RecomputeBalancesAsync(
        IEnumerable<Guid> accountIds, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(accountIds);
        await using var db = NewDbContext();
        foreach (var accountId in accountIds)
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"SELECT fn_recompute_balances_for_account({accountId}, '0001-01-01'::timestamptz);",
                cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>
    /// Put a header into the EDITED state without going through the PATCH
    /// endpoint: capture its current values to <c>txn_header_originals</c>, then
    /// overwrite the named columns on <c>txn_headers</c>. Missing args leave
    /// their column alone; <paramref name="legOrHeaderId"/> resolves to the
    /// header.
    /// </summary>
    /// <remarks>
    /// <para>This replaced <c>EditHeaderAsync</c>, which wrote a
    /// <c>txn_header_overrides</c> row. Migration 230 flipped the layer — the
    /// canonical row holds the current values and the sidecar holds the feed's —
    /// so the state a test wants ("the user edited this row") is now shaped this
    /// way, and a fixture that wrote the other shape would be manufacturing a
    /// state production can no longer reach.</para>
    ///
    /// <para>Capture-then-overwrite, in that order and with
    /// <c>ON CONFLICT DO NOTHING</c>, mirrors
    /// <c>HeaderOriginals.CaptureAsync</c> exactly: the original is whatever the
    /// FIRST edit found, so calling this twice leaves the first capture
    /// standing. Like that capture it keeps the amount on the originating account,
    /// the sum of its legs there, with the rounded mark false (ADR-0114 D15).</para>
    /// </remarks>
    public async Task EditHeaderAsync(
        Guid legOrHeaderId,
        string? payee = null,
        string? memo = null,
        DateTime? transactedAt = null,
        DateTime? postedAt = null,
        CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_header_originals
                (header_id, ledger_id, payee, memo, posted_at, transacted_at, check_number,
                 amount, rounded_at_import)
            SELECT h.id, h.ledger_id, h.payee, h.memo, h.posted_at, h.transacted_at, h.check_number,
                   (SELECT sum(l.amount) FROM txn_legs l
                     WHERE l.header_id = h.id AND l.account_id = h.originating_account_id),
                   false
              FROM txn_headers h
             WHERE h.id = COALESCE(
                       (SELECT header_id FROM txn_legs WHERE id = {legOrHeaderId}),
                       {legOrHeaderId})
            ON CONFLICT (header_id) DO NOTHING;",
            cancellationToken).ConfigureAwait(false);

        await db.Database.ExecuteSqlInterpolatedAsync($@"
            UPDATE txn_headers SET
                payee         = COALESCE({payee}::text,        payee),
                memo          = COALESCE({memo}::text,         memo),
                transacted_at = COALESCE({transactedAt}::timestamptz, transacted_at),
                posted_at     = COALESCE({postedAt}::timestamptz,     posted_at)
             WHERE id = COALESCE(
                       (SELECT header_id FROM txn_legs WHERE id = {legOrHeaderId}),
                       {legOrHeaderId});",
            cancellationToken).ConfigureAwait(false);
        if (memo is not null) await RecomputeNotesAsync(legOrHeaderId, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Seed the originals an import that rounded an amount writes (ADR-0114 D15): the
    /// header's payee, dates and check number as written, its memo, and
    /// <paramref name="bankAmount"/> as the provider sent it, finer than the account's
    /// currency allows, with <c>rounded_at_import</c> set. Written through
    /// <c>HeaderOriginals.CaptureAsync</c>, the import's own seed, so a row already on file
    /// is left as it is.
    /// </summary>
    internal async Task SeedRoundedImportOriginalsAsync(
        Guid legOrHeaderId, decimal bankAmount, CancellationToken cancellationToken = default)
    {
        var headerId = await ResolveHeaderIdAsync(legOrHeaderId, cancellationToken).ConfigureAwait(false);
        await using var db = NewDbContext();
        var header = await db.TxnHeaders.SingleAsync(h => h.Id == headerId, cancellationToken)
            .ConfigureAwait(false);
        await HeaderOriginals.CaptureAsync(
            db, header, header.Memo, bankAmount, roundedAtImport: true, cancellationToken).ConfigureAwait(false);
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Resolve a leg id (or pass-through a header id) to the owning
    /// header id. Used by tests that need to address header-level
    /// rows but only have a leg id in hand from
    /// <see cref="AddTransactionPairAsync"/>.
    /// </summary>
    public async Task<Guid> ResolveHeaderIdAsync(
        Guid legOrHeaderId, CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        // EF Core's SqlQuery<T> binds primitive scalars by the column
        // name "Value" — alias the projection accordingly so the
        // single-column readback finds the right column.
        var result = await db.Database
            .SqlQuery<Guid>($@"
                SELECT COALESCE(
                    (SELECT header_id FROM txn_legs WHERE id = {legOrHeaderId}),
                    {legOrHeaderId}) AS ""Value""")
            .SingleAsync(cancellationToken).ConfigureAwait(false);
        return result;
    }

    /// <summary>
    /// Set <c>txn_headers.is_merged_into</c> on the event that owns
    /// <paramref name="losingId"/> (leg or header id; resolved to header
    /// internally). The register query's
    /// <c>WHERE is_merged_into IS NULL</c> predicate drops every leg of
    /// the merged header.
    /// </summary>
    public async Task MarkTransactionMergedAsync(
        Guid losingId, Guid winnerId, CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            UPDATE txn_headers
               SET is_merged_into = COALESCE(
                       (SELECT header_id FROM txn_legs WHERE id = {winnerId}),
                       {winnerId})
             WHERE id = COALESCE(
                       (SELECT header_id FROM txn_legs WHERE id = {losingId}),
                       {losingId});",
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Set the check number on an event. <paramref name="legOrHeaderId"/>
    /// accepts either a leg or header id; the helper resolves to the
    /// header (check number is event-level under ADR-0022).
    /// </summary>
    public async Task SetCheckNumberAsync(
        Guid legOrHeaderId,
        string checkNumber,
        CancellationToken cancellationToken = default)
    {
        await using var db = NewDbContext();
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            UPDATE txn_headers
               SET check_number = {checkNumber}
             WHERE id = COALESCE(
                       (SELECT header_id FROM txn_legs WHERE id = {legOrHeaderId}),
                       {legOrHeaderId});",
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Create a tag in this ledger and link it to the event that owns
    /// <paramref name="legOrHeaderId"/> (resolved to header internally,
    /// since tags live at the header level under ADR-0022).
    /// Idempotent on tag name — re-using the same name re-uses the
    /// existing tag via INSERT ... ON CONFLICT. Returns the tag id.
    /// </summary>
    public async Task<Guid> AddTagAsync(
        Guid legOrHeaderId,
        string tagName,
        CancellationToken cancellationToken = default)
    {
        var tagId = Guid.NewGuid();
        await using var db = NewDbContext();
        var rows = await db.Database
            .SqlQueryRaw<TagIdRow>(
                "INSERT INTO tags (id, ledger_id, name) VALUES ({0}, {1}, {2}) " +
                "ON CONFLICT (ledger_id, name) DO UPDATE SET name = EXCLUDED.name " +
                "RETURNING id AS \"Value\"",
                tagId, LedgerId, tagName)
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var resolvedTagId = rows[0].Value;
        var ledgerId = LedgerId;
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_header_tags (header_id, tag_id, ledger_id)
            VALUES (
                COALESCE(
                    (SELECT header_id FROM txn_legs WHERE id = {legOrHeaderId}),
                    {legOrHeaderId}),
                {resolvedTagId},
                {ledgerId})
            ON CONFLICT DO NOTHING",
            cancellationToken).ConfigureAwait(false);
        await RecomputeNotesAsync(legOrHeaderId, cancellationToken).ConfigureAwait(false);
        return resolvedTagId;
    }

    /// <summary>
    /// Insert a bare tag into this ledger's dictionary with NO assignments (an
    /// orphan) and an optional colour — for tests exercising cleanup-unused,
    /// recolor, or a usage count of zero. Returns the tag id. Names are unique
    /// per test, so the <c>ON CONFLICT</c> guard is only defensive.
    /// </summary>
    public async Task<Guid> AddBareTagAsync(
        string tagName, string? color = null, CancellationToken cancellationToken = default)
    {
        var tagId = Guid.NewGuid();
        var ledgerId = LedgerId;
        await using var db = NewDbContext();
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO tags (id, ledger_id, name, color)
            VALUES ({tagId}, {ledgerId}, {tagName}, {color})
            ON CONFLICT (ledger_id, name) DO NOTHING",
            cancellationToken).ConfigureAwait(false);
        return tagId;
    }

    /// <summary>
    /// Attach a tag to ONE posting (ADR-0103), on the leg given. Pass the
    /// account-side leg id — that is where the Moneydance importer puts a
    /// split's tags (<c>LegTagSeed</c> seeds the origin leg), so a test that
    /// tagged the category side instead would be exercising a state no import
    /// produces.
    /// </summary>
    public async Task<Guid> AddLegTagAsync(
        Guid legId,
        string tagName,
        CancellationToken cancellationToken = default)
    {
        var tagId = Guid.NewGuid();
        await using var db = NewDbContext();
        var rows = await db.Database
            .SqlQueryRaw<TagIdRow>(
                "INSERT INTO tags (id, ledger_id, name) VALUES ({0}, {1}, {2}) " +
                "ON CONFLICT (ledger_id, name) DO UPDATE SET name = EXCLUDED.name " +
                "RETURNING id AS \"Value\"",
                tagId, LedgerId, tagName)
            .ToListAsync(cancellationToken).ConfigureAwait(false);

        var resolvedTagId = rows[0].Value;
        var ledgerId = LedgerId;
        await db.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_leg_tags (leg_id, tag_id, ledger_id)
            VALUES ({legId}, {resolvedTagId}, {ledgerId})
            ON CONFLICT DO NOTHING",
            cancellationToken).ConfigureAwait(false);
        await RecomputeNotesAsync(legId, cancellationToken).ConfigureAwait(false);
        return resolvedTagId;
    }

    /// <summary>Internal projection for the AddTagAsync return value.</summary>
    private sealed class TagIdRow { public Guid Value { get; init; } }

    private static byte[] RandomBytes(int length)
    {
        var bytes = new byte[length];
        System.Security.Cryptography.RandomNumberGenerator.Fill(bytes);
        return bytes;
    }
}
