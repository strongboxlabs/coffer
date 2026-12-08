using System.Globalization;

using Npgsql;

using Coffer.Api.Migrations;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Schema;

/// <summary>
/// Migration 309 rehearsed against an install seeded the way the code before it wrote a
/// transfer of shares: one lot row per arriving leg holding the source's purchase
/// instant, and no carried lot on the leg. Synthetic rows only.
/// </summary>
/// <remarks>
/// <para>What it proves: every arriving leg of a live transfer takes its own lot row's
/// purchase instant and unit cost, and no other leg changes; a reminder's template
/// transfer and a hidden one (a deleted reminder occurrence), neither of which has a lot
/// row, are left as they are and do not refuse the upgrade; the walk then dates the moved lot
/// at its purchase, so a later sale at the destination takes it first and counts it long
/// term, which the recompute stores; and a second run changes nothing.</para>
/// <para>And that it fails closed: an install with an arriving leg that has no lot row
/// refuses the migration, and nothing is changed.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class Migration309UpgradeTests : DatabaseTest
{
    private const string Mig309 = "309_a_moved_lot_keeps_its_purchase_date_and_cost.sql";

    private static readonly Guid Ledger = Id(1);
    private static readonly Guid Source = Id(2);
    private static readonly Guid SourceHoldings = Id(3);
    private static readonly Guid Dest = Id(4);
    private static readonly Guid DestHoldings = Id(5);
    private static readonly Guid Security = Id(6);
    private static readonly Guid SourceHolding = Id(7);
    private static readonly Guid DestHolding = Id(8);

    private static readonly Guid SourceBuy = Id(101);
    private static readonly Guid DestBuy = Id(102);
    private static readonly Guid Move = Id(103);
    private static readonly Guid DestSale = Id(104);
    private static readonly Guid TemplateMove = Id(105);
    private static readonly Guid HiddenMove = Id(106);

    // The arriving leg of the move, and its lot.
    private static readonly Guid MoveArrival = Id(1031);
    private static readonly Guid MoveArrivalLot = Id(2031);

    public Migration309UpgradeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static Guid Id(int n) => new($"30900000-0000-4000-8000-{n:D12}");

    /// <summary>The seed's figures at one magnitude of <see cref="Boundary"/> (engineering
    /// standards 5.2.1): each count is that many of one typical share there (a seven-place
    /// fraction at the large one), each amount scales with it at two places, and each unit
    /// cost is its amount over its shares at the column's twelve places, as a writer stores
    /// them.</summary>
    private sealed record Figures(Boundary.Position P)
    {
        private decimal U => P.Quantity / Boundary.Typical.Quantity;

        public decimal Shares(decimal typical) => typical * U;

        public decimal Money(decimal typical) => Math.Round(typical * U, 2, MidpointRounding.AwayFromZero);

        public decimal Cost(decimal typicalAmount, decimal typicalShares) =>
            Math.Round(Money(typicalAmount) / Shares(typicalShares), Boundary.QuantityScale, MidpointRounding.AwayFromZero);

        public static string Text(decimal value) => value.ToString("F12", CultureInfo.InvariantCulture);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_install_before_309_carries_each_moved_lot_and_the_walk_dates_it_at_its_purchase(Boundary.Position p)
    {
        var f = new Figures(p);
        var work = Directory.CreateTempSubdirectory("coffer-mig309-").FullName;
        var cs = new NpgsqlConnectionStringBuilder(Db.EmptyDatabaseConnectionString("mig309_upgrade"))
        {
            Pooling = false,
        }.ConnectionString;
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig309, work));
        await SeedAsync(cs, f, withLotOnTheArrival: true);

        const string otherLegsSql = $"""
            SELECT to_jsonb(l)::text FROM txn_legs l WHERE l.id <> '30900000-0000-4000-8000-000000001031' ORDER BY l.id
            """;
        var otherLegsBefore = await ListAsync(cs, otherLegsSql);

        UpgradeRehearsal.Apply(cs, work, Mig309);

        // ---- The carried lot ----------------------------------------------------
        Assert.Equal([$"2020-01-01 00:00:00|{Figures.Text(f.Cost(1000m, 10m))}"], await ListAsync(cs, $"""
            SELECT to_char(carried_acquired_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') || '|' || carried_unit_cost::text
              FROM txn_legs WHERE id = '{MoveArrival}'
            """));
        // No other leg changed: the template's arrival keeps no carried lot, and the
        // source side and the trades are as they were.
        var otherLegsAfter = await ListAsync(cs, otherLegsSql.Replace("to_jsonb(l)", "(to_jsonb(l) - 'carried_acquired_at' - 'carried_unit_cost')", StringComparison.Ordinal));
        Assert.Equal(otherLegsBefore, otherLegsAfter);
        Assert.Equal(["0"], await ListAsync(cs,
            $"SELECT count(*) FROM txn_legs WHERE id <> '{MoveArrival}' AND carried_acquired_at IS NOT NULL"));

        // ---- The walk and what the recompute stored -------------------------------
        // The destination's sale takes the moved 2020 lot first, though it arrived after
        // the destination's own 2023 lot, and counts it long term from 2020.
        Assert.Equal(["True"], await ListAsync(cs, $"""
            SELECT cost_basis_sold = {Inv(f.Money(1000m))} AND realized_gain = {Inv(f.Money(4000m) - f.Money(1000m))}
                   AND cost_basis_sold_lt = {Inv(f.Money(1000m))} AND realized_gain_lt = {Inv(f.Money(4000m) - f.Money(1000m))}
              FROM realized_gains WHERE account_id = '{DestHoldings}'
            """));
        Assert.Equal([$"{Figures.Text(f.Shares(10m))}|{Figures.Text(f.Cost(3000m, 10m))}|2023-01-01"], await ListAsync(cs, $"""
            SELECT quantity::text || '|' || unit_cost::text || '|' || to_char(acquired_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')
              FROM lots WHERE holding_id = '{DestHolding}' AND NOT is_closed
            """));

        // ---- A second run ----------------------------------------------------------
        const string digestSql = """
            SELECT 'leg ' || to_jsonb(l)::text FROM txn_legs l
            UNION ALL SELECT 'lot ' || to_jsonb(o)::text FROM lots o
            UNION ALL SELECT 'gain ' || (to_jsonb(g) - 'id' - 'created_at')::text FROM realized_gains g
            UNION ALL SELECT 'holding ' || (to_jsonb(h) - 'as_of')::text FROM holdings h
            ORDER BY 1
            """;
        var digest = await UpgradeRehearsal.DigestAsync(cs, digestSql);
        await UpgradeRehearsal.ApplyAndProveRerunnableAsync(cs, work, Mig309);
        Assert.Equal(digest, await UpgradeRehearsal.DigestAsync(cs, digestSql));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_arriving_leg_with_no_lot_row_refuses_the_upgrade_and_nothing_changes(Boundary.Position p)
    {
        var f = new Figures(p);
        var work = Directory.CreateTempSubdirectory("coffer-mig309-").FullName;
        var cs = new NpgsqlConnectionStringBuilder(Db.EmptyDatabaseConnectionString("mig309_refused"))
        {
            Pooling = false,
        }.ConnectionString;
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig309, work));
        await SeedAsync(cs, f, withLotOnTheArrival: false);

        var refusal = Assert.ThrowsAny<Exception>(() => UpgradeRehearsal.Apply(cs, work, Mig309));
        Assert.Contains("mig 309: 1 arriving leg(s)", Flatten(refusal), StringComparison.Ordinal);

        Assert.Equal(["0"], await ListAsync(cs, """
            SELECT count(*) FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'txn_legs' AND column_name = 'carried_acquired_at'
            """));
    }

    private static string Flatten(Exception e)
    {
        var text = new System.Text.StringBuilder();
        for (var x = e; x is not null; x = x.InnerException) text.AppendLine(x.Message);
        return text.ToString();
    }

    /// <summary>The seed below, with each leg's stored memo-and-tags presentation settled as
    /// a writer leaves it (migration 264).</summary>
    private static async Task SeedAsync(string cs, Figures f, bool withLotOnTheArrival)
    {
        await ExecAsync(cs, SeedSql(f, withLotOnTheArrival));
        await LegNotesBackfill.RunAsync(cs, Ledger, CancellationToken.None);
    }

    /// <summary>
    /// The ledger as the code before 309 left it: a 2020 buy at the source, a 2023 buy at
    /// the destination, a 2024 move of the 2020 lot with its lot row at the source's
    /// purchase instant (or, for the refusal, without it), a later sale at the destination,
    /// and a reminder's template move with no lot row.
    /// </summary>
    private static string SeedSql(Figures f, bool withLotOnTheArrival)
    {
        var ten = f.Shares(10m);
        var one = f.Shares(1m);
        var (a1, c1) = (f.Money(1000m), f.Cost(1000m, 10m));
        var (a2, c2) = (f.Money(3000m), f.Cost(3000m, 10m));
        var (a4, c4) = (f.Money(4000m), f.Cost(4000m, 10m));
        var a5 = Math.Round(one * c1, 2, MidpointRounding.AwayFromZero);
        var sql = new System.Text.StringBuilder($"""
            INSERT INTO ledgers (id, name, currency_code) VALUES ('{Ledger}', 'Home', 'USD');
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, is_system) VALUES
                ('{SourceHoldings}', '{Ledger}', 'Source Holdings', 'investment', 'USD', true),
                ('{DestHoldings}', '{Ledger}', 'Dest Holdings', 'investment', 'USD', true);
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, holdings_account_id) VALUES
                ('{Source}', '{Ledger}', 'Source', 'investment', 'USD', '{SourceHoldings}'),
                ('{Dest}', '{Ledger}', 'Dest', 'investment', 'USD', '{DestHoldings}');
            INSERT INTO securities (id, ledger_id, name, ticker) VALUES ('{Security}', '{Ledger}', 'Index Fund', 'IDX');
            INSERT INTO holdings (id, account_id, security_id, ledger_id, quantity, cost_basis, as_of) VALUES
                ('{SourceHolding}', '{SourceHoldings}', '{Security}', '{Ledger}', 0, 0, TIMESTAMPTZ '2026-01-01 00:00:00+00'),
                ('{DestHolding}', '{DestHoldings}', '{Security}', '{Ledger}', {Inv(ten)}, {Inv(a2)}, TIMESTAMPTZ '2026-01-01 00:00:00+00');

            """);

        Header(sql, SourceBuy, "buy", "2020-01-01", Source);
        Pair(sql, SourceBuy, 0, (Id(1011), Source, -a1, null, null), (Id(1012), SourceHoldings, a1, ten, c1));
        Lot(sql, Id(2012), SourceHolding, Id(1012), 0m, c1, "2020-01-01", closed: true);

        Header(sql, DestBuy, "buy", "2023-01-01", Dest);
        Pair(sql, DestBuy, 0, (Id(1021), Dest, -a2, null, null), (Id(1022), DestHoldings, a2, ten, c2));
        Lot(sql, Id(2022), DestHolding, Id(1022), 0m, c2, "2023-01-01", closed: true);

        Header(sql, Move, "transfer_shares", "2024-06-01", Source);
        Pair(sql, Move, 0, (Id(1030), Source, 0m, null, null), (Id(1032), SourceHoldings, -a1, -ten, c1));
        Pair(sql, Move, 1, (Id(1033), Dest, 0m, null, null), (MoveArrival, DestHoldings, a1, ten, c1));
        if (withLotOnTheArrival)
            Lot(sql, MoveArrivalLot, DestHolding, MoveArrival, ten, c1, "2020-01-01", closed: false);

        Header(sql, DestSale, "sell", "2024-07-01", Dest);
        Pair(sql, DestSale, 0, (Id(1041), Dest, a4, null, null), (Id(1042), DestHoldings, -a4, -ten, c4));

        Header(sql, TemplateMove, "transfer_shares", "2026-09-01", Source, template: true);
        Pair(sql, TemplateMove, 0, (Id(1050), Source, 0m, null, null), (Id(1051), SourceHoldings, -a5, -one, c1));
        Pair(sql, TemplateMove, 1, (Id(1052), Dest, 0m, null, null), (Id(1053), DestHoldings, a5, one, c1));

        // A hidden move, as a deleted reminder occurrence is kept: no walk reads it, so it
        // holds no lot row.
        Header(sql, HiddenMove, "transfer_shares", "2025-01-01", Source, hidden: true);
        Pair(sql, HiddenMove, 0, (Id(1060), Source, 0m, null, null), (Id(1061), SourceHoldings, -a5, -one, c1));
        Pair(sql, HiddenMove, 1, (Id(1062), Dest, 0m, null, null), (Id(1063), DestHoldings, a5, one, c1));
        return sql.ToString();
    }

    private static void Header(System.Text.StringBuilder sql, Guid id, string action, string day, Guid owner,
        bool template = false, bool hidden = false) =>
        sql.AppendLine(CultureInfo.InvariantCulture, $"""
            INSERT INTO txn_headers (id, ledger_id, origin, action, is_recurring_template, is_hidden, posted_at, originating_account_id)
            VALUES ('{id}', '{Ledger}', 'manual', '{action}', {(template ? "true" : "false")}, {(hidden ? "true" : "false")},
                    TIMESTAMPTZ '{day} 00:00:00+00', '{owner}');
            """);

    private static void Pair(System.Text.StringBuilder sql, Guid header, int posting,
        (Guid Id, Guid Account, decimal Amount, decimal? Quantity, decimal? Price) cash,
        (Guid Id, Guid Account, decimal Amount, decimal? Quantity, decimal? Price) holdings)
    {
        foreach (var leg in new[] { cash, holdings })
        {
            var security = leg.Quantity is null ? "NULL" : $"'{Security}'";
            sql.AppendLine(CultureInfo.InvariantCulture, $"""
                INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount, security_id, quantity, unit_price, posting_role)
                VALUES ('{leg.Id}', '{header}', '{Ledger}', '{leg.Account}', {posting}, {leg.Amount.ToString(CultureInfo.InvariantCulture)},
                        {security}, {Num(leg.Quantity)}, {Num(leg.Price)}, 'security');
                """);
        }
    }

    private static void Lot(System.Text.StringBuilder sql, Guid id, Guid holding, Guid leg, decimal quantity,
        decimal unitCost, string day, bool closed) =>
        sql.AppendLine(CultureInfo.InvariantCulture, $"""
            INSERT INTO lots (id, holding_id, leg_id, ledger_id, quantity, unit_cost, acquired_at, is_closed)
            VALUES ('{id}', '{holding}', '{leg}', '{Ledger}', {quantity.ToString(CultureInfo.InvariantCulture)},
                    {unitCost.ToString(CultureInfo.InvariantCulture)}, TIMESTAMPTZ '{day} 00:00:00+00', {(closed ? "true" : "false")});
            """);

    private static string Inv(decimal value) => value.ToString(CultureInfo.InvariantCulture);

    private static string Num(decimal? value) => value is { } v ? v.ToString(CultureInfo.InvariantCulture) : "NULL";

    private static async Task<List<string>> ListAsync(string cs, string sql)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await using var reader = await command.ExecuteReaderAsync();
        var result = new List<string>();
        while (await reader.ReadAsync())
            result.Add(Convert.ToString(reader.GetValue(0), CultureInfo.InvariantCulture)!);
        return result;
    }

    private static async Task ExecAsync(string cs, string sql)
    {
        await using var connection = new NpgsqlConnection(cs);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }
}
