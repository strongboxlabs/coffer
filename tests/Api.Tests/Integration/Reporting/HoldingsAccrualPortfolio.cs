using System.Text.Json;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

using static Coffer.Api.Tests.Integration.Reporting.HoldingsPerformanceSeed;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// One synthetic ledger holding every shape a payment to a holding can meet, for the before and
/// after snapshot of the share-days rule (ADR-0131): a holding nothing about which changes, one
/// whose payments the rule re-counts, and the record-date and sold-out ones it leaves as they
/// were. Every value is made up; the tickers say what each one is.
/// </summary>
internal static class HoldingsAccrualPortfolio
{
    /// <summary>Holdings the rule leaves bit-for-bit as they were.</summary>
    public static readonly string[] Unchanged = ["MMSTEADY", "EQMINOR", "EQSOLD", "EQSTEADY"];

    /// <summary>Holdings whose percentages the rule changes (money never changes).</summary>
    public static readonly string[] Changed = ["MMSELLDOWN", "BONDGROW"];

    /// <summary>Holdings the rule re-counts over the same capital: the pool is the same size on
    /// every date a payment is counted at (a sale in full that ADR-0130 already counted, and
    /// shares moving between two selected accounts), so a figure moves only by the compounding
    /// of the pieces.</summary>
    public static readonly string[] SameWithinRounding = ["MMPOOL", "MMXFER"];

    public static readonly DateTime WindowEnd = Utc(2024, 7, 1);

    /// <summary>Builds the ledger and returns its Holdings performance since inception.</summary>
    public static async Task<(HoldingsPerformanceResult Result, Dictionary<Guid, string> TickerOf)> BuildAndRunAsync(
        TestDatabase db)
    {
        var l = await SyntheticLedger.CreateAsync(db);
        var a = await l.AddInvestmentAccountAsync("Account A");
        var b = await l.AddInvestmentAccountAsync("Account B");
        var c = await l.AddInvestmentAccountAsync("Account C");
        var income = (await l.AddCategoryAsync("Dividends", "income")).Id;
        var fees = (await l.AddCategoryAsync("Fees", "expense")).Id;
        var tickerOf = new Dictionary<Guid, string>();

        async Task<Guid> SecurityAsync(string ticker, string? assetClass, decimal price, params DateTime[] days)
        {
            var id = await l.AddSecurityAsync(ticker, ticker, assetClass, shareDecimals: 0);
            tickerOf[id] = ticker;
            foreach (var d in days.Append(WindowEnd).Distinct()) await l.AddSecurityPriceAsync(id, price, d);
            return id;
        }

        Task Buy(AccountRow x, Guid s, decimal q, decimal p, DateTime at) =>
            l.AddInvestmentBuyAsync(x.Id, x.HoldingsAccountId!.Value, s, q, p, at);
        Task Sell(AccountRow x, Guid s, decimal q, decimal p, DateTime at) =>
            l.AddInvestmentSellAsync(x.Id, x.HoldingsAccountId!.Value, s, q, p, at);
        Task Pay(AccountRow x, Guid s, decimal amount, DateTime at) =>
            l.AddInvestmentDividendAsync(x.Id, s, income, amount, at);

        // A money market fund held in two accounts: one small and steady, the other large for a
        // day and paid after it is gone (the reported shape).
        var pool = await SecurityAsync("MMPOOL", "cash", 1m,
            Utc(2024, 1, 10), Utc(2024, 2, 1), Utc(2024, 2, 2), Utc(2024, 2, 5), Utc(2024, 2, 28), Utc(2024, 3, 31));
        await Buy(a, pool, 100m, 1m, Utc(2024, 1, 10));
        await Buy(b, pool, 100_000m, 1m, Utc(2024, 2, 1));
        await Sell(b, pool, 100_000m, 1m, Utc(2024, 2, 2));
        await Pay(b, pool, 10m, Utc(2024, 2, 5));
        await Pay(a, pool, 0.4m, Utc(2024, 2, 28));
        await Pay(a, pool, 0.4m, Utc(2024, 3, 31));

        // Unclassified; one account; sold down by 99.99%, a small balance bought back, then paid.
        var down = await SecurityAsync("MMSELLDOWN", null, 1m,
            Utc(2024, 1, 12), Utc(2024, 2, 10), Utc(2024, 2, 12), Utc(2024, 2, 15), Utc(2024, 3, 15));
        await Buy(a, down, 100_000m, 1m, Utc(2024, 1, 12));
        await Sell(a, down, 99_990m, 1m, Utc(2024, 2, 10));
        await Buy(a, down, 5m, 1m, Utc(2024, 2, 12));
        await Pay(a, down, 10m, Utc(2024, 2, 15));
        await Pay(a, down, 0.01m, Utc(2024, 3, 15));

        // A money market fund nobody touches: monthly interest, no share movement.
        var steady = await SecurityAsync("MMSTEADY", "cash", 1m,
            Utc(2024, 1, 10), Utc(2024, 2, 29), Utc(2024, 3, 31), Utc(2024, 4, 30));
        await Buy(a, steady, 1_000m, 1m, Utc(2024, 1, 10));
        await Pay(a, steady, 4m, Utc(2024, 2, 29));
        await Pay(a, steady, 4m, Utc(2024, 3, 31));
        await Pay(a, steady, 4m, Utc(2024, 4, 30));

        // A bond fund bought into every month, paid monthly.
        var bond = await SecurityAsync("BONDGROW", "fixed_income", 100m,
            Utc(2024, 1, 10), Utc(2024, 2, 10), Utc(2024, 2, 28), Utc(2024, 3, 10), Utc(2024, 3, 31), Utc(2024, 4, 30));
        await Buy(a, bond, 100m, 100m, Utc(2024, 1, 10));
        await Buy(a, bond, 10m, 100m, Utc(2024, 2, 10));
        await Pay(a, bond, 5m, Utc(2024, 2, 28));
        await Buy(a, bond, 10m, 100m, Utc(2024, 3, 10));
        await Pay(a, bond, 5m, Utc(2024, 3, 31));
        await Pay(a, bond, 5m, Utc(2024, 4, 30));

        // A record-date fund: a one-share sale mid-quarter, then the quarter's dividend.
        var minor = await SecurityAsync("EQMINOR", "equity", 100m,
            Utc(2024, 1, 10), Utc(2024, 2, 20), Utc(2024, 3, 28));
        await Buy(a, minor, 100m, 100m, Utc(2024, 1, 10));
        await Sell(a, minor, 1m, 100m, Utc(2024, 2, 20));
        await Pay(a, minor, 99m, Utc(2024, 3, 28));

        // A record-date fund sold out, its dividend paid after the sale.
        var sold = await SecurityAsync("EQSOLD", "equity", 20m,
            Utc(2024, 1, 15), Utc(2024, 3, 1), Utc(2024, 3, 20));
        await Buy(b, sold, 50m, 20m, Utc(2024, 1, 15));
        await Sell(b, sold, 50m, 22m, Utc(2024, 3, 1));
        await Pay(b, sold, 2m, Utc(2024, 3, 20));

        // Held and never paid.
        var still = await SecurityAsync("EQSTEADY", "equity", 30m, Utc(2024, 1, 10));
        await Buy(c, still, 10m, 30m, Utc(2024, 1, 10));

        // A fund moved in kind between two accounts of the selection, then paid to the one that
        // gave the shares up.
        var moved = await SecurityAsync("MMXFER", "cash", 1m,
            Utc(2024, 1, 10), Utc(2024, 2, 20), Utc(2024, 2, 28));
        await Buy(a, moved, 1_000m, 1m, Utc(2024, 1, 10));
        await l.AddTransferSharesAsync(
            a.Id, a.HoldingsAccountId!.Value, c.Id, c.HoldingsAccountId!.Value, moved, 900m, 1m, Utc(2024, 2, 20));
        await Pay(a, moved, 6m, Utc(2024, 2, 28));

        // A fee on the pooled fund after its large slice is gone.
        await AddFeeAsync(l, b.Id, pool, fees, 1m, Utc(2024, 2, 6));

        await l.RecomputeHoldingsAsync();
        var result = await RunAsync(db, l, null, WindowEnd.AddDays(1));
        return (result, tickerOf);
    }

    /// <summary>Every figure of the result a reader sees, keyed by ticker, as JSON.</summary>
    public static string Snapshot(HoldingsPerformanceResult r, IReadOnlyDictionary<Guid, string> tickerOf)
    {
        var rows = r.Holdings.ToDictionary(
            h => tickerOf[h.SecurityId],
            h => new RowShot(
                h.StartValue, h.EndValue, h.NetBought, h.Income, h.Gain,
                h.TimeWeightedCumulative, h.TimeWeightedAnnualized, h.Reason, h.CoveredDays));
        var lines = r.Series.Holdings.ToDictionary(h => tickerOf[h.SecurityId], h => h.Values);
        var shot = new Shot(
            rows,
            new RowShot(
                r.Combined.StartValue, r.Combined.EndValue, r.Combined.NetBought, r.Combined.Income, r.Combined.Gain,
                r.Combined.TimeWeightedCumulative, r.Combined.TimeWeightedAnnualized, r.Combined.Reason,
                r.Combined.CoveredDays),
            lines,
            r.Series.Combined.Values);
        return JsonSerializer.Serialize(shot, new JsonSerializerOptions { WriteIndented = true });
    }

    public static Shot Parse(string json) =>
        JsonSerializer.Deserialize<Shot>(json) ?? throw new InvalidOperationException("empty snapshot");

    public sealed record RowShot(
        decimal? StartValue, decimal? EndValue, decimal? NetBought, decimal? Income, decimal? Gain,
        double? Cumulative, double? Annualized, string? Reason, int? CoveredDays);

    public sealed record Shot(
        Dictionary<string, RowShot> Rows, RowShot Combined, Dictionary<string, IReadOnlyList<double?>> Lines,
        IReadOnlyList<double?> CombinedLine);
}
