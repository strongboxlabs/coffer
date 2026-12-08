using System.Globalization;

using Npgsql;

using Coffer.Api.Migrations;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Schema;

/// <summary>
/// Migration 313 rehearsed against an install at 312 holding two positions: one of two lots
/// and a sale across them, and one whose sale takes exactly half a cent of cost. Synthetic
/// rows only.
/// </summary>
/// <remarks>
/// <para>What it proves: the walk keeps its one signature and the open-lots read its
/// arguments, gaining one result column; every question asked before answers as before
/// (the walk's quantity, shortfall and lots, its cost basis at the holdings column's four
/// places, its gains and gain lots at the currency's places; the open lots with
/// <c>lot_unit_cost</c> where <c>unit_cost</c> was), but for what 313 changes: the
/// half-cent sale's cost is the exact half, rounded half away from zero, and each open
/// lot's <c>unit_cost</c> is the walk's own, which rounds at 12 places to the figure it
/// answered before. A second run changes nothing.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class Migration313UpgradeTests : DatabaseTest
{
    private const string Mig313 = "313_a_sale_takes_its_cost_exactly.sql";

    private static readonly Guid Ledger = Id(1);
    private static readonly Guid Source = Id(2);
    private static readonly Guid SourceHoldings = Id(3);
    private static readonly Guid Lots = Id(6);
    private static readonly Guid HalfCent = Id(7);

    private static readonly Guid LotsSale = Id(103);
    private static readonly Guid LotsSaleLeg = Id(1032);
    private static readonly Guid HalfCentSale = Id(202);

    public Migration313UpgradeTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static Guid Id(int n) => new($"31300000-0000-4000-8000-{n:D12}");

    /// <summary>The seed's figures at one magnitude of <see cref="Boundary"/> (engineering
    /// standards 5.2.1): each count is that many of one typical share there, each amount
    /// scales with it at two places.</summary>
    private sealed record Figures(Boundary.Position P)
    {
        private decimal U => P.Quantity / Boundary.Typical.Quantity;

        public decimal Shares(decimal typical) => typical * U;

        public decimal Money(decimal typical) => Math.Round(typical * U, 2, MidpointRounding.AwayFromZero);

        /// <summary>The half-cent lot's amount: an odd number of cents at the typical
        /// size (the literal in the body) and at every other size, so half of it is half a cent.</summary>
        public decimal OddCents
        {
            get
            {
                var amount = Money(100.03m);
                return amount * 100m % 2m == 0m ? amount + 0.01m : amount;
            }
        }

        /// <summary>The half-cent sale's cost: half the lot exactly, rounded half away from
        /// zero.</summary>
        public decimal HalfCentCost => Math.Round(OddCents / 2m, 2, MidpointRounding.AwayFromZero);
    }

    private const string WalkShape =
        "p_account_id uuid, p_security_id uuid, p_as_of timestamp with time zone, p_exclude_header_id uuid, "
        + "p_before_header_id uuid, p_before_leg_id uuid, OUT o_quantity numeric, OUT o_cost_basis numeric, "
        + "OUT o_lots holdings_fifo_lot[], OUT o_gains holdings_fifo_gain[], OUT o_shortfall numeric, "
        + "OUT o_gain_lots holdings_fifo_gain_lot[]";

    private const string OpenLotsArgs =
        "p_account_id uuid, p_security_id uuid, p_as_of timestamp with time zone, p_exclude_header_id uuid, "
        + "p_before_header_id uuid, p_before_leg_id uuid";

    private const string OpenLotsResultBefore =
        "TABLE(ord bigint, leg_id uuid, acquired_at timestamp with time zone, quantity numeric, unit_cost numeric)";

    private const string OpenLotsResultAfter =
        "TABLE(ord bigint, leg_id uuid, acquired_at timestamp with time zone, quantity numeric, unit_cost numeric, lot_unit_cost numeric)";

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_install_at_312_takes_a_sales_cost_exactly_and_every_other_answer_stays(Boundary.Position p)
    {
        var f = new Figures(p);
        var work = Directory.CreateTempSubdirectory("coffer-mig313-").FullName;
        var cs = new NpgsqlConnectionStringBuilder(Db.EmptyDatabaseConnectionString("mig313_upgrade"))
        {
            Pooling = false,
        }.ConnectionString;
        UpgradeRehearsal.RunStaged(cs, UpgradeRehearsal.StageBefore(Mig313, work));
        await SeedAsync(cs, f);

        Assert.Equal([WalkShape], await ShapesAsync(cs, "holdings_fifo_walk"));
        Assert.Equal([OpenLotsArgs], await ShapesAsync(cs, "holdings_fifo_open_lots"));
        Assert.Equal([OpenLotsResultBefore], await ResultsAsync(cs, "holdings_fifo_open_lots"));
        var walkBefore = await WalkAnswersAsync(cs);
        var lotsBefore = await OpenLotsAnswersAsync(cs, "unit_cost");

        UpgradeRehearsal.Apply(cs, work, Mig313);

        // ---- One overload of each; the open-lots read gains one column -------------------
        Assert.Equal([WalkShape], await ShapesAsync(cs, "holdings_fifo_walk"));
        Assert.Equal([OpenLotsArgs], await ShapesAsync(cs, "holdings_fifo_open_lots"));
        Assert.Equal([OpenLotsResultAfter], await ResultsAsync(cs, "holdings_fifo_open_lots"));
        Assert.Equal(["true|true"], await ListAsync(cs, """
            SELECT has_function_privilege('coffer_app', 'holdings_fifo_walk(uuid, uuid, timestamp with time zone, uuid, uuid, uuid)', 'EXECUTE')::text
                   || '|' || has_function_privilege('coffer_app', 'holdings_fifo_open_lots(uuid, uuid, timestamp with time zone, uuid, uuid, uuid)', 'EXECUTE')::text
            """));

        // ---- Every answer as before, but the half-cent sale's cost ----------------------
        var walkAfter = await WalkAnswersAsync(cs);
        Assert.Equal(walkBefore.Keys, walkAfter.Keys);
        foreach (var (question, answer) in walkBefore)
        {
            if (question.Contains($"{HalfCent}|gains", StringComparison.Ordinal)) continue;
            Assert.Equal(answer, walkAfter[question]);
        }
        // The planner's cost is the cost the read answered before, at every place asked.
        Assert.Equal(lotsBefore, await OpenLotsAnswersAsync(cs, "lot_unit_cost"));

        // ---- What 313 changes ------------------------------------------------------------
        // The half-cent sale's cost is the exact half, rounded half away from zero, and so
        // is its long-term share and its one lot's cost.
        var cost = f.HalfCentCost.ToString("F2", CultureInfo.InvariantCulture);
        Assert.Equal([$"{cost}|{cost}|{cost}"], await ListAsync(cs, $"""
            SELECT round(g.cost_basis_sold, 2)::text || '|' || round(g.cost_basis_sold_lt, 2)::text
                   || '|' || (SELECT round(gl.cost, 2)::text FROM unnest(w.o_gain_lots) gl)
              FROM holdings_fifo_walk('{SourceHoldings}', '{HalfCent}') w, unnest(w.o_gains) g
            """));
        if (p == Boundary.Typical) Assert.Equal("50.02", cost);
        // Each open lot's unit_cost is the walk's own: at 12 places it is the figure answered
        // before, and the half-cent lot's runs past them.
        Assert.Equal(lotsBefore, await OpenLotsAnswersAsync(cs, "round(unit_cost, 12)"));
        Assert.Equal(["true"], await ListAsync(cs, $"""
            SELECT (scale(unit_cost) > 12)::text
              FROM holdings_fifo_open_lots('{SourceHoldings}', '{HalfCent}', TIMESTAMPTZ '2020-01-01 00:00:00+00', NULL)
            """));

        // ---- A second run ----------------------------------------------------------------
        var walkAnswers = await WalkAnswersAsync(cs);
        var lotAnswers = await OpenLotsAnswersAsync(cs, "unit_cost");
        await UpgradeRehearsal.ApplyAndProveRerunnableAsync(cs, work, Mig313);
        Assert.Equal([WalkShape], await ShapesAsync(cs, "holdings_fifo_walk"));
        Assert.Equal([OpenLotsArgs], await ShapesAsync(cs, "holdings_fifo_open_lots"));
        Assert.Equal(walkAnswers, await WalkAnswersAsync(cs));
        Assert.Equal(lotAnswers, await OpenLotsAnswersAsync(cs, "unit_cost"));
    }

    /// <summary>
    /// The walk of each position, whole and as of the sale's instant without each header,
    /// each answer as text at the scale the app stores it: the quantity, shortfall and lots
    /// as they are, the cost basis at the holdings column's four places, and each gain and
    /// gain lot at the currency's two. Keyed by position, question and part.
    /// </summary>
    private static async Task<Dictionary<string, string>> WalkAnswersAsync(string cs)
    {
        var answers = new Dictionary<string, string>();
        foreach (var security in new[] { Lots, HalfCent })
        {
            foreach (var (name, args) in new[]
                     {
                         ("whole", ""),
                         ("2022", ", TIMESTAMPTZ '2022-01-01 00:00:00+00', NULL"),
                         ("2022-without-sale", $", TIMESTAMPTZ '2022-01-01 00:00:00+00', '{LotsSale}'"),
                         ("2022-without-half", $", TIMESTAMPTZ '2022-01-01 00:00:00+00', '{HalfCentSale}'"),
                     })
            {
                var walk = $"holdings_fifo_walk('{SourceHoldings}', '{security}'{args}) w";
                answers[$"{security}|{name}|position"] = string.Join(";", await ListAsync(cs, $"""
                    SELECT w.o_quantity::text || '|' || w.o_shortfall::text || '|' || round(w.o_cost_basis, 4)::text
                           || '|' || to_jsonb(w.o_lots)::text
                      FROM {walk}
                    """));
                answers[$"{security}|gains|{name}"] = string.Join(";", await ListAsync(cs, $"""
                    SELECT concat_ws('|', g.sell_leg_id, round(g.quantity, 12), round(g.proceeds, 2), round(g.cost_basis_sold, 2),
                                     round(g.realized_gain, 2), round(g.proceeds_lt, 2), round(g.cost_basis_sold_lt, 2),
                                     round(g.realized_gain_lt, 2))
                      FROM {walk}, unnest(w.o_gains) g ORDER BY g.sell_leg_id
                    """))
                    + "/" + string.Join(";", await ListAsync(cs, $"""
                    SELECT concat_ws('|', gl.sell_leg_id, gl.acquired_at, round(gl.quantity, 12), round(gl.cost, 2))
                      FROM {walk}, unnest(w.o_gain_lots) gl ORDER BY gl.sell_leg_id, gl.acquired_at
                    """));
            }
        }
        return answers;
    }

    /// <summary>
    /// The open lots each reader asks for, with <paramref name="cost"/> as each lot's cost:
    /// as of the sale's instant without each header, at the sale's leg (a sale's preview),
    /// and for each position as a transfer there asks. Each answer as its rows' text.
    /// </summary>
    private static async Task<List<string>> OpenLotsAnswersAsync(string cs, string cost)
    {
        var answers = new List<string>();
        foreach (var security in new[] { Lots, HalfCent })
        {
            foreach (var args in new[]
                     {
                         "NULL", $"'{LotsSale}'", $"'{HalfCentSale}'", $"'{LotsSale}', NULL, '{LotsSaleLeg}'", "NULL, NULL, NULL",
                     })
            {
                answers.AddRange(await ListAsync(cs, $"""
                    SELECT coalesce(string_agg(concat_ws('|', ord, leg_id, acquired_at, quantity, {cost}), ',' ORDER BY ord), '')
                      FROM holdings_fifo_open_lots('{SourceHoldings}', '{security}', TIMESTAMPTZ '2022-01-01 00:00:00+00', {args})
                    """));
            }
        }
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

    /// <summary>Each public function named <paramref name="name"/>, by what it returns.</summary>
    private static Task<List<string>> ResultsAsync(string cs, string name) => ListAsync(cs, $"""
        SELECT pg_get_function_result(p.oid)
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = '{name}'
         ORDER BY 1
        """);

    /// <summary>The seed below, with each leg's stored memo-and-tags presentation settled as
    /// a writer leaves it (migration 264).</summary>
    private static async Task SeedAsync(string cs, Figures f)
    {
        await ExecAsync(cs, SeedSql(f));
        await LegNotesBackfill.RunAsync(cs, Ledger, CancellationToken.None);
    }

    /// <summary>
    /// The lots position: a 2019 buy of ten for a hundred and a 2021 buy of ten for two
    /// hundred, and on 2022-01-01 a sale of fifteen, which takes both. The half-cent
    /// position: a 2019 buy of three for an odd number of cents, and that day a sale of one
    /// and a half, half the lot.
    /// </summary>
    private static string SeedSql(Figures f)
    {
        static decimal Cost(decimal amount, decimal shares) =>
            Math.Round(amount / shares, Boundary.QuantityScale, MidpointRounding.AwayFromZero);

        var (ten, fifteen, three, half) = (f.Shares(10m), f.Shares(15m), f.Shares(3m), f.Shares(1.5m));
        var (a1, a2, sale, odd, halfSale) = (f.Money(100m), f.Money(200m), f.Money(375m), f.OddCents, f.Money(60m));
        var sql = new System.Text.StringBuilder($"""
            INSERT INTO ledgers (id, name, currency_code) VALUES ('{Ledger}', 'Home', 'USD');
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, is_system) VALUES
                ('{SourceHoldings}', '{Ledger}', 'Source Holdings', 'investment', 'USD', true);
            INSERT INTO accounts (id, ledger_id, name, account_type, currency_code, holdings_account_id) VALUES
                ('{Source}', '{Ledger}', 'Source', 'investment', 'USD', '{SourceHoldings}');
            INSERT INTO securities (id, ledger_id, name, ticker) VALUES
                ('{Lots}', '{Ledger}', 'Index Fund', 'IDX'),
                ('{HalfCent}', '{Ledger}', 'Bond Fund', 'BND');

            """);

        Header(sql, Id(101), "buy", "2019-01-01");
        Pair(sql, Id(101), Lots, (Id(1011), Source, -a1, null, null), (Id(1012), SourceHoldings, a1, ten, Cost(a1, ten)));
        Header(sql, Id(102), "buy", "2021-01-01");
        Pair(sql, Id(102), Lots, (Id(1021), Source, -a2, null, null), (Id(1022), SourceHoldings, a2, ten, Cost(a2, ten)));
        Header(sql, LotsSale, "sell", "2022-01-01");
        Pair(sql, LotsSale, Lots, (Id(1031), Source, sale, null, null), (LotsSaleLeg, SourceHoldings, -sale, -fifteen, Cost(sale, fifteen)));

        Header(sql, Id(201), "buy", "2019-01-01");
        Pair(sql, Id(201), HalfCent, (Id(2011), Source, -odd, null, null), (Id(2012), SourceHoldings, odd, three, Cost(odd, three)));
        Header(sql, HalfCentSale, "sell", "2022-01-01");
        Pair(sql, HalfCentSale, HalfCent, (Id(2021), Source, halfSale, null, null),
            (Id(2022), SourceHoldings, -halfSale, -half, Cost(halfSale, half)));
        return sql.ToString();
    }

    private static void Header(System.Text.StringBuilder sql, Guid id, string action, string day) =>
        sql.AppendLine(CultureInfo.InvariantCulture, $"""
            INSERT INTO txn_headers (id, ledger_id, origin, action, posted_at, originating_account_id)
            VALUES ('{id}', '{Ledger}', 'manual', '{action}', TIMESTAMPTZ '{day} 00:00:00+00', '{Source}');
            """);

    /// <summary>
    /// One posting of a trade as the app's create writes it
    /// (<c>InvestmentPostings.BuildSecPair</c>): the brokerage's cash line, with no
    /// security, shares or price, and the holdings line of shares, both under the posting
    /// role <c>security</c>.
    /// </summary>
    private static void Pair(System.Text.StringBuilder sql, Guid header, Guid securityId,
        (Guid Id, Guid Account, decimal Amount, decimal? Quantity, decimal? Price) cash,
        (Guid Id, Guid Account, decimal Amount, decimal? Quantity, decimal? Price) holdings)
    {
        foreach (var leg in new[] { cash, holdings })
        {
            var security = leg.Quantity is null ? "NULL" : $"'{securityId}'";
            sql.AppendLine(CultureInfo.InvariantCulture, $"""
                INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount, security_id, quantity, unit_price, posting_role)
                VALUES ('{leg.Id}', '{header}', '{Ledger}', '{leg.Account}', 0, {leg.Amount.ToString(CultureInfo.InvariantCulture)},
                        {security}, {Num(leg.Quantity)}, {Num(leg.Price)}, 'security');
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
