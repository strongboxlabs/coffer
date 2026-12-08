using Microsoft.EntityFrameworkCore;
using Npgsql;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Migrations;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.LedgerOperations;

/// <summary>
/// Migration 314 (an imported trade too small for its recorded figures prices no day)
/// rehearsed on an install whose prices were written by the rule before it, then checked and
/// repaired as the app does.
/// </summary>
/// <remarks>
/// <para><b>Why staged.</b> A dust trade's stored price exists only from before the rule, so
/// the state cannot be reached by any writer at head. The database is built through
/// migration 313, the trades are seeded in SQL as the writers of that release left them (a
/// brokerage and its holdings account, each trade a holdings leg and a cash leg, a sale only of
/// shares held, the importer's marker on its headers), and every price is written by the writer
/// of that release itself, <c>fn_trade_price_reseed</c>, not inserted: what the premise
/// assertions read back is what that release stored.</para>
/// <para><b>Pinned:</b> the migration changes no price row (ADR-0084 D4: no DELETE in a
/// migration). The check then lists exactly three findings: kind A twice, a trade price on a
/// day whose executions are all imported and too small for their recorded figures (reason
/// <c>extra</c>, linking to the security): one of a single unit in the last of four share places, one of a share in
/// a currency with no minor unit; and kind B once, a real execution and a later imported dust
/// one whose price won (the ordinary <c>value</c> mismatch, linking to the real trade). The
/// unbacked-price advisory lists none of them. A security kept to eight places, a share in a
/// currency with three, and the same tiny trade typed in Coffer (never derived) are NOT
/// findings, and the repair leaves their prices. The repair removes kind A and writes the real
/// trade's price over kind B, so the projection reads healthy and a dust day reads the security's
/// previous price. A manual price and a fetched price on a dust day, a share movement on one, and
/// a day of one real trade are untouched by the migration and by the repair. Run over the
/// boundary matrix: a real position beside the dust.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class Migration314UpgradeTests : DatabaseTest
{
    public Migration314UpgradeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Mig314 = "314_dust_trades_price_no_day.sql";

    /// <summary>The importer's marker on a header it wrote.</summary>
    private const string Imported = "moneydance_export";

    private static readonly Guid Ledger = new("31400000-0000-4000-8000-000000000001");

    // USD brokerage and its holdings account, then JPY and KWD pairs.
    private static readonly Brokerage Usd = new(
        new("31400000-0000-4000-8000-0000000000a1"), new("31400000-0000-4000-8000-0000000000a2"), "USD", "Brokerage A");
    private static readonly Brokerage Jpy = new(
        new("31400000-0000-4000-8000-0000000000a3"), new("31400000-0000-4000-8000-0000000000a4"), "JPY", "Brokerage B");
    private static readonly Brokerage Kwd = new(
        new("31400000-0000-4000-8000-0000000000a5"), new("31400000-0000-4000-8000-0000000000a6"), "KWD", "Brokerage C");

    private static readonly Guid DustOnly = new("31400000-0000-4000-8000-0000000000b1");
    private static readonly Guid Mixed = new("31400000-0000-4000-8000-0000000000b2");
    private static readonly Guid Plain = new("31400000-0000-4000-8000-0000000000b3");
    private static readonly Guid Fetched = new("31400000-0000-4000-8000-0000000000b4");
    private static readonly Guid Eight = new("31400000-0000-4000-8000-0000000000b5");
    private static readonly Guid Typed = new("31400000-0000-4000-8000-0000000000b6");
    private static readonly Guid InYen = new("31400000-0000-4000-8000-0000000000b7");
    private static readonly Guid InDinar = new("31400000-0000-4000-8000-0000000000b8");

    private static readonly DateTime Earlier = new(2026, 2, 20, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Day = new(2026, 3, 31, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime NextDay = new(2026, 4, 1, 0, 0, 0, DateTimeKind.Utc);

    private sealed record Brokerage(Guid Id, Guid Holdings, string Currency, string Name);

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task The_upgrade_changes_no_price_and_the_check_lists_and_repairs_the_findings(
        Boundary.Position position)
    {
        var work = Directory.CreateTempSubdirectory("coffer-mig314-").FullName;
        var cs = Db.EmptyDatabaseConnectionString("mig314_upgrade");
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig314, work));

        await SeedAsync(cs);
        var buy = position.Quantity;
        var px = position.BuyPrice;

        // Shares held first, so every sale below is of shares held.
        _ = await TradeAsync(cs, Usd, DustOnly, "buy", "real earlier", Earlier, buy, px, Imported);
        _ = await TradeAsync(cs, Usd, Fetched, "buy", "real earlier f", Earlier, buy, px, Imported);
        _ = await TradeAsync(cs, Usd, Mixed, "buy", "real earlier m", Earlier, buy, px, Imported);

        // Kind A: dust alone (one unit in the last share place, for a cent: a derived price of a hundred), two days,
        // and a share movement on the first.
        await TradeAsync(cs, Usd, DustOnly, "sell", "dust only", Day, 0.0001m, 100m, Imported);
        await TradeAsync(cs, Usd, DustOnly, "sell", "dust only next", NextDay, 0.0001m, 100m, Imported);
        await ShareMovementAsync(cs, Usd, DustOnly, Day);
        // Kind B: a real execution, then dust that sorts later and won the day.
        var mixedReal = await TradeAsync(cs, Usd, Mixed, "buy", "real mixed", Day, buy, px, Imported);
        await TradeAsync(cs, Usd, Mixed, "sell", "dust mixed", Day, 0.0001m, 100m, Imported);
        await TradeAsync(cs, Usd, Plain, "buy", "real plain", Day, buy, px, Imported);
        await TradeAsync(cs, Usd, Fetched, "sell", "dust fetched", Day, 0.0001m, 100m, Imported);

        // Not findings: a security kept to eight places (a few thousandths at a high price), a
        // share in a currency with three places, and the same tiny trade typed in Coffer.
        await TradeAsync(cs, Usd, Eight, "buy", "eight", Day, 0.005m, 20000m, Imported);
        await TradeAsync(cs, Kwd, InDinar, "buy", "dinar", Day, 1m, 1m, Imported);
        await TradeAsync(cs, Usd, Typed, "buy", "typed", Day, 0.0001m, 700m, importSource: null);
        // Kind A, in a currency with no minor unit: a share at a low price is rounding there.
        await TradeAsync(cs, Jpy, InYen, "buy", "yen", Day, 1m, 50m, Imported);

        // A manual price and a fetched one are on their days before the release's writer runs,
        // which a trade never outranks.
        await InsertPriceAsync(cs, DustOnly, NextDay, 123.4500m, "manual", "USD");
        await InsertPriceAsync(cs, Fetched, Day, 77.7700m, "fetch", "USD");

        // The earlier release's own writer, once for each day a trade is on.
        foreach (var (security, day) in new[]
                 {
                     (DustOnly, Earlier), (DustOnly, Day), (DustOnly, NextDay), (Fetched, Earlier),
                     (Fetched, Day), (Mixed, Earlier), (Mixed, Day), (Plain, Day), (Eight, Day),
                     (InDinar, Day), (Typed, Day), (InYen, Day),
                 })
            await ExecAsync(cs, $"SELECT * FROM fn_trade_price_reseed('{Ledger}', '{security}', '{day:yyyy-MM-dd}')");

        // The premise: that release priced the dust days at the rounding artifact, the mixed day
        // with the dust trade that sorts later, and every other trade at its own price.
        var before = await PricesAsync(cs);
        Assert.Equal(100m, PriceOf(before, DustOnly, Day, "trade"));
        Assert.Equal(100m, PriceOf(before, Mixed, Day, "trade"));
        Assert.Equal(px, PriceOf(before, DustOnly, Earlier, "trade"));
        Assert.Equal(px, PriceOf(before, Plain, Day, "trade"));
        Assert.Equal(123.4500m, PriceOf(before, DustOnly, NextDay, "manual"));
        Assert.Equal(77.7700m, PriceOf(before, Fetched, Day, "fetch"));
        Assert.Equal(20000m, PriceOf(before, Eight, Day, "trade"));
        Assert.Equal(1m, PriceOf(before, InDinar, Day, "trade"));
        Assert.Equal(700m, PriceOf(before, Typed, Day, "trade"));
        Assert.Equal(50m, PriceOf(before, InYen, Day, "trade"));

        UpgradeRehearsal.Apply(cs, work, Mig314);

        // The migration changed no price row.
        Assert.Equal(before, await PricesAsync(cs));

        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(cs).Options);
        var consistency = new LedgerConsistencyRepository(
            db, new RegisterRepository(db, TimeProvider.System), new HoldingsRecomputeService(db),
            TimeProvider.System);

        var report = await consistency.CheckAsync(Ledger);
        var trade = Assert.Single(report.Projections, p => p.Projection == ConsistencyProjections.TradePrices);
        Assert.False(trade.Healthy);
        Assert.Equal(3, trade.MismatchedCount);

        // Kind A: no trade is named, the security is; stored is the price, none expected.
        var kindA = trade.Mismatches.Where(m => m.Reason == ConsistencyReasons.NotDerived).ToList();
        Assert.Equal(2, kindA.Count);
        var dust = Assert.Single(kindA, m => m.SecurityId == DustOnly);
        Assert.Null(dust.AccountId);
        Assert.Null(dust.HeaderId);
        Assert.Equal("price set by a trade too small to set one", dust.Field);
        Assert.Equal(100m, dust.Stored);
        Assert.Equal(new DateOnly(2026, 3, 31), dust.PriceDate);
        Assert.Contains("2026-03-31", dust.Scope, StringComparison.Ordinal);
        Assert.Contains("Brokerage A", dust.Scope, StringComparison.Ordinal);
        var yen = Assert.Single(kindA, m => m.SecurityId == InYen);
        Assert.Equal(50m, yen.Stored);
        Assert.Contains("Brokerage B", yen.Scope, StringComparison.Ordinal);

        // Kind B: the ordinary value mismatch, to the real trade.
        var kindB = Assert.Single(trade.Mismatches, m => m.Reason == ConsistencyReasons.ValueDiffers);
        Assert.Equal(Mixed, kindB.SecurityId);
        Assert.Equal(mixedReal, kindB.HeaderId);
        Assert.Equal("price disagrees with the day's last trade", kindB.Field);
        Assert.Equal(100m, kindB.Stored);
        Assert.Equal(px, kindB.Expected);

        // Listed once: the advisory lists none of them.
        Assert.Empty(report.UnbackedPrices);

        var after = (await consistency.RepairAsync(Ledger, ConsistencyProjections.TradePrices)).ProjectionAfter();
        Assert.True(after.Healthy, "the repair left findings: " + string.Join("; ", after.Mismatches.Select(m => m.Scope + " " + m.Field)));

        var repaired = await PricesAsync(cs);
        // Kind A is gone, and the day reads the previous price.
        Assert.DoesNotContain(repaired, r => r.Security == DustOnly && r.Day == Day);
        Assert.DoesNotContain(repaired, r => r.Security == InYen && r.Day == Day);
        Assert.Equal(px, await PriceOnOrBeforeAsync(cs, DustOnly, Day));
        // Kind B carries the real trade's price.
        Assert.Equal(px, PriceOf(repaired, Mixed, Day, "trade"));
        // Everything else is as the release before left it: the manual and fetched prices, the
        // eight-place, three-place and typed trades' prices, the plain day.
        Assert.Equal(
            before.Where(r => !(r.Security == DustOnly && r.Day == Day) && !(r.Security == InYen && r.Day == Day)
                              && !(r.Security == Mixed && r.Day == Day)),
            repaired.Where(r => !(r.Security == Mixed && r.Day == Day)));
        Assert.Equal(20000m, PriceOf(repaired, Eight, Day, "trade"));
        Assert.Equal(1m, PriceOf(repaired, InDinar, Day, "trade"));
        Assert.Equal(700m, PriceOf(repaired, Typed, Day, "trade"));
        Assert.Equal(123.4500m, PriceOf(repaired, DustOnly, NextDay, "manual"));
        Assert.Equal(77.7700m, PriceOf(repaired, Fetched, Day, "fetch"));
    }

    private sealed record PriceRow(Guid Id, Guid Security, DateTime Day, string Source, decimal Price, string Currency);

    private static decimal PriceOf(IReadOnlyList<PriceRow> rows, Guid security, DateTime day, string source) =>
        Assert.Single(rows, r => r.Security == security && r.Day == day && r.Source == source).Price;

    private static async Task<List<PriceRow>> PricesAsync(string cs)
    {
        var rows = new List<PriceRow>();
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("""
            SELECT id, security_id, price_date::timestamp, source, price, currency_code
              FROM security_prices ORDER BY security_id, price_date, source
            """, connection);
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
            rows.Add(new PriceRow(
                reader.GetGuid(0), reader.GetGuid(1), DateTime.SpecifyKind(reader.GetDateTime(2), DateTimeKind.Utc),
                reader.GetString(3), reader.GetDecimal(4), reader.GetString(5)));
        return rows;
    }

    private static async Task<decimal> PriceOnOrBeforeAsync(string cs, Guid security, DateTime day)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("""
            SELECT price FROM security_prices
             WHERE security_id = @s AND price_date <= @d
             ORDER BY price_date DESC LIMIT 1
            """, connection);
        command.Parameters.AddWithValue("s", security);
        command.Parameters.AddWithValue("d", DateOnly.FromDateTime(day));
        return (decimal)(await command.ExecuteScalarAsync())!;
    }

    private static async Task SeedAsync(string cs)
    {
        await ExecAsync(cs, $"""
            INSERT INTO ledgers (id, name) VALUES ('{Ledger}', 'Rehearsal');
            """);
        foreach (var b in new[] { Usd, Jpy, Kwd })
            await ExecAsync(cs, $"""
                INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, opening_balance, is_active, is_system)
                VALUES ('{b.Holdings}', '{Ledger}', '{b.Name} Holdings', 'investment', '{b.Currency}', 0, TRUE, TRUE);
                INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, opening_balance, is_active, holdings_account_id)
                VALUES ('{b.Id}', '{Ledger}', '{b.Name}', 'investment', '{b.Currency}', 0, TRUE, '{b.Holdings}');
                """);
        await ExecAsync(cs, $"""
            INSERT INTO securities (id, ledger_id, ticker, name, is_active, share_decimals) VALUES
              ('{DustOnly}', '{Ledger}', 'DUST', 'Dust Only Fund', TRUE, 4),
              ('{Mixed}',    '{Ledger}', 'MIXD', 'Mixed Fund',     TRUE, 4),
              ('{Plain}',    '{Ledger}', 'PLAN', 'Plain Fund',     TRUE, 4),
              ('{Fetched}',  '{Ledger}', 'FETC', 'Fetched Fund',   TRUE, 4),
              ('{Eight}',    '{Ledger}', 'EGHT', 'Eight Place Fund', TRUE, 8),
              ('{Typed}',    '{Ledger}', 'TYPD', 'Typed Trade Fund', TRUE, 4),
              ('{InYen}',    '{Ledger}', 'YENF', 'Zero Place Fund',  TRUE, 4),
              ('{InDinar}',  '{Ledger}', 'DNRF', 'Three Place Fund', TRUE, 4);
            """);
    }

    /// <summary>
    /// A trade as the release before wrote one: a header owned by the brokerage, a holdings leg
    /// carrying the security (cost on a buy, proceeds negated on a sell) and the brokerage's cash
    /// leg against it. The amount is the cost rounded at the currency's places, as the importer
    /// carried it; the unit price is what the importer derives (the amount over the quantity), or,
    /// for a trade typed in Coffer (no import source), the price given.
    /// </summary>
    private static async Task<Guid> TradeAsync(
        string cs, Brokerage brokerage, Guid security, string action, string payee, DateTime day,
        decimal quantity, decimal unitPrice, string? importSource)
    {
        var places = brokerage.Currency switch { "JPY" => 0, "KWD" => 3, _ => 2 };
        var amount = Math.Round(quantity * unitPrice, places, MidpointRounding.AwayFromZero);
        var price = importSource is null ? unitPrice : Math.Round(amount / quantity, 4, MidpointRounding.AwayFromZero);
        var sign = action == "buy" ? 1 : -1;
        var header = Guid.NewGuid();
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("""
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                     originating_account_id, import_source)
            VALUES (@h, @l, 'manual', @action, @payee, @day, @day, @brokerage, @source);
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                                  amount, security_id, quantity, unit_price, posting_role)
            VALUES (gen_random_uuid(), @h, @l, @holdings, 0, @amount, @s, @q, @p, 'security'),
                   (gen_random_uuid(), @h, @l, @brokerage, 0, @cash, NULL, NULL, NULL, 'security');
            """, connection);
        command.Parameters.AddWithValue("h", header);
        command.Parameters.AddWithValue("l", Ledger);
        command.Parameters.AddWithValue("brokerage", brokerage.Id);
        command.Parameters.AddWithValue("holdings", brokerage.Holdings);
        command.Parameters.AddWithValue("s", security);
        command.Parameters.AddWithValue("action", action);
        command.Parameters.AddWithValue("payee", payee);
        command.Parameters.AddWithValue("day", day);
        command.Parameters.AddWithValue("source", (object?)importSource ?? DBNull.Value);
        command.Parameters.AddWithValue("amount", sign * amount);
        command.Parameters.AddWithValue("cash", -sign * amount);
        command.Parameters.AddWithValue("q", sign * quantity);
        command.Parameters.AddWithValue("p", price);
        await command.ExecuteNonQueryAsync();
        // The stored memo-and-tags presentation, settled as a writer leaves it (migration 264).
        await LegNotesBackfill.RunAsync(cs, Ledger, CancellationToken.None);
        return header;
    }

    /// <summary>A share movement the importer writes (<c>ShrsIn</c>): shares arrive with their
    /// basis and no price, against a counter account.</summary>
    private static async Task ShareMovementAsync(string cs, Brokerage brokerage, Guid security, DateTime day)
    {
        var header = Guid.NewGuid();
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("""
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                     originating_account_id, import_source, provider_raw_payload)
            VALUES (@h, @l, 'manual', 'buyx', 'shares in', @day, @day, @brokerage, 'moneydance_export',
                    '{"qif_invst_action": "ShrsIn"}'::jsonb);
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                                  amount, security_id, quantity, unit_price, posting_role)
            VALUES (gen_random_uuid(), @h, @l, @holdings, 0, 5000.00, @s, 100, 50.0000, 'security'),
                   (gen_random_uuid(), @h, @l, @brokerage, 0, -5000.00, NULL, NULL, NULL, 'security');
            """, connection);
        command.Parameters.AddWithValue("h", header);
        command.Parameters.AddWithValue("l", Ledger);
        command.Parameters.AddWithValue("brokerage", brokerage.Id);
        command.Parameters.AddWithValue("holdings", brokerage.Holdings);
        command.Parameters.AddWithValue("s", security);
        command.Parameters.AddWithValue("day", day);
        await command.ExecuteNonQueryAsync();
        await LegNotesBackfill.RunAsync(cs, Ledger, CancellationToken.None);
    }

    private static Task InsertPriceAsync(
        string cs, Guid security, DateTime day, decimal price, string source, string currency) =>
        ExecAsync(cs, $"""
            INSERT INTO security_prices (id, ledger_id, security_id, price, currency_code, price_date, source)
            VALUES (gen_random_uuid(), '{Ledger}', '{security}', {price}, '{currency}', '{day:yyyy-MM-dd}', '{source}')
            """);

    private static async Task ExecAsync(string cs, string sql)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }
}
