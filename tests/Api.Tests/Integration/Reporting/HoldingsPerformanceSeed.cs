using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// What the Holdings performance tests share: synthetic dates, the call into the repository, the
/// two cash events the shared seeding helpers do not write (a fee and an interest payment that
/// belong to a brokerage, with or without a security), and the checks every result must pass.
/// Every value here is made up.
/// </summary>
internal static class HoldingsPerformanceSeed
{
    public static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    public static DateOnly D(int y, int m, int d) => new(y, m, d);

    /// <summary>A "now" far past every seeded day, so a window ends where its own end says.</summary>
    public static readonly DateTime Later = Utc(2030, 1, 1);

    /// <summary>The last instant before <paramref name="exclusiveEnd"/>, as the window counts it.</summary>
    public static DateTime LastBefore(DateTime exclusiveEnd) => exclusiveEnd.AddTicks(-TimeSpan.TicksPerMicrosecond);

    public static async Task<HoldingsPerformanceResult> RunAsync(
        TestDatabase db,
        SyntheticLedger ledger,
        DateTime? from,
        DateTime? to,
        IReadOnlyList<Guid>? accountIds = null,
        IReadOnlyList<Guid>? securityIds = null,
        ReportTimeBucket interval = ReportTimeBucket.Month,
        string? benchmark = null,
        DateTime? now = null,
        bool showInactive = true)
    {
        await using var context = db.NewDbContext();
        return await new InvestmentReportingRepository(context, TimeProvider.System).HoldingsPerformanceAsync(
            ledger.LedgerId, accountIds, securityIds, from, to, interval, now ?? Later,
            benchmark: benchmark, showInactive: showInactive);
    }

    /// <summary>
    /// A fee posted against a brokerage, as the entry form posts one: the brokerage's leg and the
    /// fee category's, both <c>posting_role='fee'</c>, the security on the brokerage's leg (none
    /// for a fee that belongs to no security).
    /// </summary>
    public static async Task AddFeeAsync(
        SyntheticLedger ledger, Guid brokerageId, Guid? securityId, Guid feeCategoryId, decimal fee, DateTime at)
    {
        var headerId = Guid.NewGuid();
        await using var context = ledger.NewDbContext();
        await using var transaction = await context.BeginLedgerWriteAsync(ledger.LedgerId);
        await context.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                     originating_account_id)
            VALUES ({headerId}, {ledger.LedgerId}, 'manual', 'misc', 'fee', {at}, {at}, {brokerageId});
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount,
                                  security_id, quantity, unit_price, posting_role)
            VALUES
                ({Guid.NewGuid()}, {headerId}, {ledger.LedgerId}, {brokerageId},    0, {-fee},
                 {securityId}, NULL, NULL, 'fee'),
                ({Guid.NewGuid()}, {headerId}, {ledger.LedgerId}, {feeCategoryId},  0, {fee},
                 NULL, NULL, NULL, 'fee');");
        await context.Database.ExecuteSqlInterpolatedAsync($@"
            SELECT fn_recompute_balances_for_account({brokerageId}, '0001-01-01'::timestamptz);
            SELECT fn_recompute_balances_for_account({feeCategoryId}, '0001-01-01'::timestamptz);
            SELECT fn_recompute_posting_counts_for_header({headerId});");
        await transaction.CommitAsync();
        await ledger.RecomputeNotesAsync(headerId);
    }

    /// <summary>Interest on a brokerage's cash: income that belongs to no security.</summary>
    public static async Task AddInterestAsync(
        SyntheticLedger ledger, Guid brokerageId, Guid incomeCategoryId, decimal amount, DateTime at)
    {
        var headerId = Guid.NewGuid();
        await using var context = ledger.NewDbContext();
        await using var transaction = await context.BeginLedgerWriteAsync(ledger.LedgerId);
        await context.Database.ExecuteSqlInterpolatedAsync($@"
            INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                     originating_account_id)
            VALUES ({headerId}, {ledger.LedgerId}, 'manual', 'misc', 'interest', {at}, {at}, {brokerageId});
            INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount,
                                  security_id, quantity, unit_price, posting_role)
            VALUES
                ({Guid.NewGuid()}, {headerId}, {ledger.LedgerId}, {brokerageId},       0, {amount},
                 NULL, NULL, NULL, 'income'),
                ({Guid.NewGuid()}, {headerId}, {ledger.LedgerId}, {incomeCategoryId},  0, {-amount},
                 NULL, NULL, NULL, 'income');");
        await context.Database.ExecuteSqlInterpolatedAsync($@"
            SELECT fn_recompute_balances_for_account({brokerageId}, '0001-01-01'::timestamptz);
            SELECT fn_recompute_balances_for_account({incomeCategoryId}, '0001-01-01'::timestamptz);
            SELECT fn_recompute_posting_counts_for_header({headerId});");
        await transaction.CommitAsync();
        await ledger.RecomputeNotesAsync(headerId);
    }

    /// <summary>
    /// What every result owes, whatever it holds: the dates are given once and every line is as
    /// long as they are, every row has its line in the same order, and the combined line's last
    /// value is the combined summary's cumulative figure whenever there is one.
    /// </summary>
    public static void AssertConsistent(HoldingsPerformanceResult result)
    {
        var dates = result.Series.Dates.Count;
        Assert.Equal(dates, result.Series.Combined.Values.Count);
        Assert.Equal(dates, result.Series.Combined.Reasons.Count);
        Assert.Equal(
            result.Holdings.Select(h => h.SecurityId).ToList(),
            result.Series.Holdings.Select(h => h.SecurityId).ToList());
        Assert.All(result.Series.Holdings, h => Assert.Equal(dates, h.Values.Count));
        if (result.Series.Benchmark is { } benchmark)
        {
            Assert.Equal(dates, benchmark.Values.Count);
            Assert.Equal(dates, benchmark.Reasons.Count);
        }
        if (dates > 0) Assert.Equal(result.To, result.Series.Dates[^1]);

        // The line ends at the summary's figure while anything is held; once every holding is
        // sold there is no invested base to read a line at, and the line says so.
        if (result.Combined.TimeWeightedCumulative is { } cumulative)
        {
            if (result.Series.Combined.Values[^1] is { } last)
                Assert.Equal(cumulative, last, 9);
            else
            {
                Assert.Equal(ReturnsSeriesReasons.NoInvestedBase, result.Series.Combined.Reasons[^1]);
                Assert.All(result.Holdings, h => Assert.Null(h.EndShares));
            }
        }
        foreach (var row in result.Holdings.Where(h => h.EndShares is not null && h.TimeWeightedCumulative is not null))
        {
            var line = result.Series.Holdings.Single(h => h.SecurityId == row.SecurityId);
            Assert.Equal(row.TimeWeightedCumulative!.Value, Assert.NotNull(line.Values[^1]), 9);
        }
    }
}
