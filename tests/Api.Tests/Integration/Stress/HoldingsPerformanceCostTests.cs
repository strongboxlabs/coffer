using System.Diagnostics;
using System.Globalization;

using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit.Abstractions;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Stress;

/// <summary>
/// What the Holdings performance report costs on the dense stress ledger and on one that has
/// also gathered the long-lived shape, read as the app reads it: the app role under row-level
/// security and the API's statement timeout.
/// </summary>
/// <remarks>
/// <para>The shapes are <see cref="ReturnsSeriesCostTests"/>': the default seed, four times its
/// bank volume, and that with the long-lived accounts added. The reads are the ones the report
/// page asks for: every holding of the ledger by month, quarter and year, and one brokerage's
/// own. What costs here is the one valuation of every position at every period end and every
/// share movement, and the chain over each holding's own instants.</para>
/// <para>No tight timing assertion, per this lane's rule: the figures are the output, and every
/// read runs under <c>statement_timeout</c> at the API's command timeout and a cancellation
/// that fires after the same time. Also asserted, on any hardware: the ledger-wide read has
/// holdings, a combined line, and a line for every holding at every date.</para>
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class HoldingsPerformanceCostTests : DatabaseTest
{
    private readonly ITestOutputHelper _output;

    public HoldingsPerformanceCostTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
        _output = output;
    }

    private const string StatementTimeout = "30s";

    private static readonly DateOnly Today = LongLivedLedger.Today;

    [Theory]
    [InlineData("1x-default")]
    [InlineData("4x-default")]
    [InlineData("4x-long-lived")]
    public async Task The_holdings_performance_report_prints_its_cost(string shape)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var scale = shape == "1x-default"
            ? StressLedger.Scale.Default
            : StressLedger.Scale.Default with { BankTxns = StressLedger.Scale.Default.BankTxns * 4 };
        var seeded = await StressLedger.SeedLedgerAsync(Db, ledger, scale);
        Guid? active = null;
        if (shape == "4x-long-lived")
        {
            await LongLivedAccounts.AddAsync(ledger);
            active = (await LongLivedLedger.AddAsync(Db, ledger)).Brokerage;
        }
        var brokerage = active ?? seeded.BrokerageId;

        var appConnection = new NpgsqlConnectionStringBuilder(Db.AppConnectionString)
        {
            Options = $"-c statement_timeout={StatementTimeout}",
        }.ConnectionString;
        AppDbContext NewContext() => new(new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(appConnection)
            .AddInterceptors(new FixedUserConnectionInterceptor(ledger.UserId))
            .Options);

        var from = new DateTime(2009, 12, 1, 0, 0, 0, DateTimeKind.Utc);
        var to = new DateTime(Today.Year, Today.Month, Today.Day, 23, 59, 59, DateTimeKind.Utc);

        async Task<HoldingsPerformanceResult> ReadAsync(Guid? accountId, ReportTimeBucket interval)
        {
            await using var db = NewContext();
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(30));
            return await new InvestmentReportingRepository(db, TimeProvider.System).HoldingsPerformanceAsync(
                ledger.LedgerId, accountId is { } one ? [one] : null, null, from, to, interval, Today, limit.Token);
        }

        var figures = new List<string>();
        var failed = new List<string>();
        async Task<HoldingsPerformanceResult?> TimeAsync(string name, Guid? accountId, ReportTimeBucket interval)
        {
            var watch = Stopwatch.StartNew();
            try
            {
                await ReadAsync(accountId, interval);   // warm
                var samples = new List<double>();
                HoldingsPerformanceResult result = null!;
                for (var i = 0; i < 3; i++)
                {
                    watch.Restart();
                    result = await ReadAsync(accountId, interval);
                    samples.Add(watch.Elapsed.TotalMilliseconds);
                }
                samples.Sort();
                figures.Add(string.Create(CultureInfo.InvariantCulture,
                    $"{name} {samples[1]:F0} ms ({result.Holdings.Count} holdings x {result.Series.Dates.Count} dates)"));
                return result;
            }
            catch (Exception e) when (e is NpgsqlException or InvalidOperationException or DbUpdateException
                or OperationCanceledException)
            {
                failed.Add($"{name}: {e.Message}");
                figures.Add(string.Create(CultureInfo.InvariantCulture,
                    $"{name} FAILED after {watch.Elapsed.TotalMilliseconds:F0} ms"));
                return null;
            }
        }

        var monthly = await TimeAsync("ledger.month", null, ReportTimeBucket.Month);
        await TimeAsync("ledger.quarter", null, ReportTimeBucket.Quarter);
        await TimeAsync("ledger.year", null, ReportTimeBucket.Year);
        await TimeAsync("account.month", brokerage, ReportTimeBucket.Month);

        _output.WriteLine($"holdings-performance {shape}: {string.Join("; ", figures)} (median of 3, warm)");
        Assert.True(failed.Count == 0, "reads that did not answer:\n  " + string.Join("\n  ", failed));

        // Vacuity: the read has holdings, a combined figure and a line for every holding at every date.
        Assert.NotEmpty(monthly!.Holdings);
        Assert.NotNull(monthly.Combined.TimeWeightedCumulative);
        Assert.All(monthly.Series.Holdings, h => Assert.Equal(monthly.Series.Dates.Count, h.Values.Count));
    }
}
