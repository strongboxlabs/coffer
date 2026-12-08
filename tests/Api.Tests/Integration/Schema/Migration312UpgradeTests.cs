using System.Globalization;

using Npgsql;

using Coffer.Api.Migrations;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Schema;

/// <summary>
/// Migration 312 rehearsed against an install at 311 holding a position with two sales and
/// a transfer of shares at one instant. Synthetic rows only.
/// </summary>
/// <remarks>
/// <para>What it proves: the walk and the open-lots read each leave one overload, with the
/// new last parameter; the walk asked as every caller before it asks (the new parameter
/// left out) answers exactly what it answered before, so nothing it stored changes; with
/// the new parameter, the open lots are those held where each sale stands: after the sale
/// whose leg sorts first, before the transfer; and a second run changes nothing.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class Migration312UpgradeTests : DatabaseTest
{
    private const string Mig312 = "312_a_sale_is_previewed_at_its_place_in_the_walk.sql";

    private static readonly Guid Ledger = Id(1);
    private static readonly Guid Source = Id(2);
    private static readonly Guid SourceHoldings = Id(3);
    private static readonly Guid Dest = Id(4);
    private static readonly Guid DestHoldings = Id(5);
    private static readonly Guid Security = Id(6);

    // The two sales at one instant: the first's leg of shares sorts before the second's.
    private static readonly Guid FirstSale = Id(103);
    private static readonly Guid FirstSaleLeg = Id(1032);
    private static readonly Guid SecondSale = Id(104);
    private static readonly Guid SecondSaleLeg = Id(1042);
    private static readonly Guid Move = Id(105);

    public Migration312UpgradeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static Guid Id(int n) => new($"31200000-0000-4000-8000-{n:D12}");

    /// <summary>The seed's figures at one magnitude of <see cref="Boundary"/> (engineering
    /// standards 5.2.1): each count is that many of one typical share there (a seven-place
    /// fraction at the large one), each amount scales with it at two places, and each unit
    /// cost is its amount over its shares at the column's twelve places.</summary>
    private sealed record Figures(Boundary.Position P)
    {
        private decimal U => P.Quantity / Boundary.Typical.Quantity;

        public decimal Shares(decimal typical) => typical * U;

        public decimal Money(decimal typical) => Math.Round(typical * U, 2, MidpointRounding.AwayFromZero);

        public static decimal Cost(decimal amount, decimal shares) =>
            Math.Round(amount / shares, Boundary.QuantityScale, MidpointRounding.AwayFromZero);

        /// <summary>The first lot: ten shares for a hundred; the second: ten for two hundred.</summary>
        public decimal FirstLot => Money(100m);
        public decimal SecondLot => Money(200m);

        /// <summary>An open lot as the read prints it below: shares at unit cost.</summary>
        public string Open(decimal typicalShares, decimal lotAmount) =>
            $"{F12(Shares(typicalShares))}@{F12(Cost(lotAmount, Shares(10m)))}";

        public static string F12(decimal value) => value.ToString("F12", CultureInfo.InvariantCulture);
    }

    private const string WalkArgs =
        "p_account_id uuid, p_security_id uuid, p_as_of timestamp with time zone, p_exclude_header_id uuid, "
        + "p_before_header_id uuid";

    /// <summary>The walk's results, which Postgres lists among its identity arguments.</summary>
    private const string WalkOut =
        ", OUT o_quantity numeric, OUT o_cost_basis numeric, OUT o_lots holdings_fifo_lot[], "
        + "OUT o_gains holdings_fifo_gain[], OUT o_shortfall numeric, OUT o_gain_lots holdings_fifo_gain_lot[]";

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_install_at_311_gets_the_sale_place_and_every_earlier_question_answers_as_before(Boundary.Position p)
    {
        var f = new Figures(p);
        var work = Directory.CreateTempSubdirectory("coffer-mig312-").FullName;
        var cs = new NpgsqlConnectionStringBuilder(Db.EmptyDatabaseConnectionString("mig312_upgrade"))
        {
            Pooling = false,
        }.ConnectionString;
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig312, work));
        await SeedAsync(cs, f);

        Assert.Equal([WalkArgs + WalkOut], await ShapesAsync(cs, "holdings_fifo_walk"));
        Assert.Equal([WalkArgs], await ShapesAsync(cs, "holdings_fifo_open_lots"));
        var before = await QuestionsAsync(cs);

        UpgradeRehearsal.Apply(cs, work, Mig312);

        // ---- One overload of each, with the new last parameter --------------------------
        Assert.Equal([WalkArgs + ", p_before_leg_id uuid" + WalkOut], await ShapesAsync(cs, "holdings_fifo_walk"));
        Assert.Equal([WalkArgs + ", p_before_leg_id uuid"], await ShapesAsync(cs, "holdings_fifo_open_lots"));
        Assert.Equal(["true|true"], await ListAsync(cs, """
            SELECT has_function_privilege('coffer_app', 'holdings_fifo_walk(uuid, uuid, timestamp with time zone, uuid, uuid, uuid)', 'EXECUTE')::text
                   || '|' || has_function_privilege('coffer_app', 'holdings_fifo_open_lots(uuid, uuid, timestamp with time zone, uuid, uuid, uuid)', 'EXECUTE')::text
            """));

        // ---- Every question asked before answers as before -------------------------------
        Assert.Equal(before, await QuestionsAsync(cs));

        // ---- A sale's place --------------------------------------------------------------
        // The first sale stands before everything at its instant: it meets both lots whole.
        // The second meets what the first left, and neither meets the transfer, which
        // sorts after them; without the sale's place, each counted the other and the move.
        Assert.Equal([$"{f.Open(10m, f.FirstLot)},{f.Open(10m, f.SecondLot)}"], await OpenLotsAtAsync(cs, FirstSale, FirstSaleLeg));
        Assert.Equal([$"{f.Open(3m, f.FirstLot)},{f.Open(10m, f.SecondLot)}"], await OpenLotsAtAsync(cs, SecondSale, SecondSaleLeg));
        Assert.Equal([$"{f.Open(1m, f.FirstLot)},{f.Open(10m, f.SecondLot)}"], await ListAsync(cs, OpenLotsSql(FirstSale, "NULL")));
        // The walk's own take agrees: the second sale's cost is three of the first lot and
        // four of the second, each sale's cost rounded once at the currency's places.
        var firstCost = Math.Round(f.FirstLot * 0.7m, 2, MidpointRounding.AwayFromZero);
        var secondCost = Math.Round(f.FirstLot * 0.3m + f.SecondLot * 0.4m, 2, MidpointRounding.AwayFromZero);
        Assert.Equal([$"{firstCost.ToString("F2", CultureInfo.InvariantCulture)}|{secondCost.ToString("F2", CultureInfo.InvariantCulture)}"], await ListAsync(cs, $"""
            SELECT string_agg(round(g.cost_basis_sold, 2)::text, '|' ORDER BY g.cost_basis_sold)
              FROM holdings_fifo_walk('{SourceHoldings}', '{Security}') w, unnest(w.o_gains) g
            """));

        // ---- A second run ----------------------------------------------------------------
        var answers = await QuestionsAsync(cs);
        await UpgradeRehearsal.ApplyAndProveRerunnableAsync(cs, work, Mig312);
        Assert.Equal([WalkArgs + ", p_before_leg_id uuid" + WalkOut], await ShapesAsync(cs, "holdings_fifo_walk"));
        Assert.Equal(answers, await QuestionsAsync(cs));
        Assert.Equal([$"{f.Open(3m, f.FirstLot)},{f.Open(10m, f.SecondLot)}"], await OpenLotsAtAsync(cs, SecondSale, SecondSaleLeg));
    }

    /// <summary>The open lots where <paramref name="sale"/>'s leg stands, its header left
    /// out, as the preview asks: shares at unit cost, in the order a disposal takes them.</summary>
    private static Task<List<string>> OpenLotsAtAsync(string cs, Guid sale, Guid leg) =>
        ListAsync(cs, OpenLotsSql(sale, $"'{leg}'"));

    private static string OpenLotsSql(Guid exclude, string beforeLeg) => $"""
        SELECT string_agg(round(quantity, 12)::text || '@' || round(unit_cost, 12)::text, ',' ORDER BY ord)
          FROM holdings_fifo_open_lots('{SourceHoldings}', '{Security}', TIMESTAMPTZ '2022-01-01 00:00:00+00',
                                       '{exclude}', NULL{(beforeLeg == "NULL" ? "" : $", {beforeLeg}")})
        """;

    /// <summary>
    /// What the readers before 312 ask the walk and the open-lots read: the whole walk of
    /// each position, as of the shared instant without each header, and at the transfer's
    /// place. Each answer as its row's text.
    /// </summary>
    private static async Task<List<string>> QuestionsAsync(string cs)
    {
        var answers = new List<string>();
        foreach (var holdings in new[] { SourceHoldings, DestHoldings })
            answers.AddRange(await ListAsync(cs, $"SELECT to_jsonb(w)::text FROM holdings_fifo_walk('{holdings}', '{Security}') w"));
        foreach (var exclude in new[] { "NULL", $"'{FirstSale}'", $"'{SecondSale}'", $"'{Move}'" })
        {
            answers.AddRange(await ListAsync(cs, $"""
                SELECT to_jsonb(w)::text
                  FROM holdings_fifo_walk('{SourceHoldings}', '{Security}', TIMESTAMPTZ '2022-01-01 00:00:00+00', {exclude}) w
                """));
            answers.AddRange(await ListAsync(cs, $"""
                SELECT coalesce(string_agg(to_jsonb(l)::text, ',' ORDER BY l.ord), '')
                  FROM holdings_fifo_open_lots('{SourceHoldings}', '{Security}', TIMESTAMPTZ '2022-01-01 00:00:00+00', {exclude}) l
                """));
        }
        answers.AddRange(await ListAsync(cs, $"""
            SELECT coalesce(string_agg(to_jsonb(l)::text, ',' ORDER BY l.ord), '')
              FROM holdings_fifo_open_lots('{SourceHoldings}', '{Security}', TIMESTAMPTZ '2022-01-01 00:00:00+00', NULL, '{Move}') l
            """));
        return answers;
    }

    /// <summary>Each public function named <paramref name="name"/>, by its identity
    /// arguments: more than one is an orphaned overload a DROP + CREATE left.</summary>
    private static Task<List<string>> ShapesAsync(string cs, string name) => ListAsync(cs, $"""
        SELECT pg_get_function_identity_arguments(p.oid)
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = '{name}'
         ORDER BY 1
        """);

    /// <summary>
    /// A 2019 buy of ten at ten and a 2021 buy of ten at twenty at the source; on one 2022
    /// instant two sales of seven and a move of two to the destination.
    /// </summary>
    /// <summary>The seed below, with each leg's stored memo-and-tags presentation settled as
    /// a writer leaves it (migration 264).</summary>
    private static async Task SeedAsync(string cs, Figures f)
    {
        await ExecAsync(cs, SeedSql(f));
        await LegNotesBackfill.RunAsync(cs, Ledger, CancellationToken.None);
    }

    private static string SeedSql(Figures f)
    {
        var (ten, seven, two) = (f.Shares(10m), f.Shares(7m), f.Shares(2m));
        var (a1, a2, sale) = (f.FirstLot, f.SecondLot, f.Money(210m));
        var moved = Math.Round(a2 * 0.2m, 2, MidpointRounding.AwayFromZero);
        var (c1, c2, saleCost) = (Figures.Cost(a1, ten), Figures.Cost(a2, ten), Figures.Cost(sale, seven));
        var sql = new System.Text.StringBuilder($"""
            INSERT INTO ledgers (id, name, currency_code) VALUES ('{Ledger}', 'Home', 'USD');
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, is_system) VALUES
                ('{SourceHoldings}', '{Ledger}', 'Source Holdings', 'investment', 'USD', true),
                ('{DestHoldings}', '{Ledger}', 'Dest Holdings', 'investment', 'USD', true);
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, holdings_account_id) VALUES
                ('{Source}', '{Ledger}', 'Source', 'investment', 'USD', '{SourceHoldings}'),
                ('{Dest}', '{Ledger}', 'Dest', 'investment', 'USD', '{DestHoldings}');
            INSERT INTO securities (id, ledger_id, name, ticker) VALUES ('{Security}', '{Ledger}', 'Index Fund', 'IDX');

            """);

        Header(sql, Id(101), "buy", "2019-01-01");
        Pair(sql, Id(101), 0, (Id(1011), Source, -a1, null, null), (Id(1012), SourceHoldings, a1, ten, c1));
        Header(sql, Id(102), "buy", "2021-01-01");
        Pair(sql, Id(102), 0, (Id(1021), Source, -a2, null, null), (Id(1022), SourceHoldings, a2, ten, c2));

        Header(sql, FirstSale, "sell", "2022-01-01");
        Pair(sql, FirstSale, 0, (Id(1031), Source, sale, null, null), (FirstSaleLeg, SourceHoldings, -sale, -seven, saleCost));
        Header(sql, SecondSale, "sell", "2022-01-01");
        Pair(sql, SecondSale, 0, (Id(1041), Source, sale, null, null), (SecondSaleLeg, SourceHoldings, -sale, -seven, saleCost));

        // The move's legs sort before both sales' legs: it still stands after them, as every
        // transfer does at its instant. It moves two of the 2021 lot, which its arriving leg
        // carries, as the app's create stamps it (migration 309).
        Header(sql, Move, "transfer_shares", "2022-01-01");
        Pair(sql, Move, 0, (Id(1001), Source, 0m, null, null), (Id(1002), SourceHoldings, -moved, -two, c2));
        Pair(sql, Move, 1, (Id(1003), Dest, 0m, null, null), (Id(1004), DestHoldings, moved, two, c2),
            carried: ("2021-01-01", c2));
        return sql.ToString();
    }

    private static void Header(System.Text.StringBuilder sql, Guid id, string action, string day) =>
        sql.AppendLine(CultureInfo.InvariantCulture, $"""
            INSERT INTO txn_headers (id, ledger_id, origin, action, posted_at, originating_account_id)
            VALUES ('{id}', '{Ledger}', 'manual', '{action}', TIMESTAMPTZ '{day} 00:00:00+00', '{Source}');
            """);

    /// <summary>
    /// One posting of a trade or a move as the app's create writes it
    /// (<c>InvestmentPostings.BuildSecPair</c>): the brokerage's cash line, with no
    /// security, shares or price, and the holdings line of shares, both under the posting
    /// role <c>security</c>, which is the role of the posting, not of the line. An arriving
    /// line of a move carries the lot it moves (<paramref name="carried"/>).
    /// </summary>
    private static void Pair(System.Text.StringBuilder sql, Guid header, int posting,
        (Guid Id, Guid Account, decimal Amount, decimal? Quantity, decimal? Price) cash,
        (Guid Id, Guid Account, decimal Amount, decimal? Quantity, decimal? Price) holdings,
        (string AcquiredDay, decimal UnitCost)? carried = null)
    {
        foreach (var leg in new[] { cash, holdings })
        {
            var security = leg.Quantity is null ? "NULL" : $"'{Security}'";
            var lot = leg == holdings && carried is { } c
                ? $"TIMESTAMPTZ '{c.AcquiredDay} 00:00:00+00', {c.UnitCost.ToString(CultureInfo.InvariantCulture)}"
                : "NULL, NULL";
            sql.AppendLine(CultureInfo.InvariantCulture, $"""
                INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount, security_id, quantity, unit_price, posting_role,
                                      carried_acquired_at, carried_unit_cost)
                VALUES ('{leg.Id}', '{header}', '{Ledger}', '{leg.Account}', {posting}, {leg.Amount.ToString(CultureInfo.InvariantCulture)},
                        {security}, {Num(leg.Quantity)}, {Num(leg.Price)}, 'security', {lot});
                """);
        }
    }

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
