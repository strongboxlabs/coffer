using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;
using Coffer.Api.Tests.Integration.Reporting;

namespace Coffer.Api.Tests.Integration.Mcp;

/// <summary>
/// <c>run_saved_report</c> over stored specs the app runs as it reads them: a saved report
/// that opens in the app runs over MCP too, as the same question.
/// </summary>
/// <remarks>
/// The rows are written through the repository, as rows saved before the save checked the
/// spec were stored: the endpoint's checks are not what these depend on.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class SavedReportStoredSpecRunTests : DatabaseTest
{
    public SavedReportStoredSpecRunTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private async Task<Guid> SaveAsync(SyntheticLedger ledger, string name, string spec)
    {
        await using var db = Db.NewAppDbContextAsUser(ledger.UserId);
        return (await new SavedReportsRepository(db, TimeProvider.System)
            .CreateAsync(ledger.LedgerId, ledger.UserId, name, spec, "private")).Id;
    }

    [Fact]
    public async Task A_fixed_range_saved_with_complete_periods_left_over_runs_its_fixed_range()
    {
        // "Last month" then Custom dates leaves the complete-periods flag in the SPA's search
        // and in what it saves. The app never sends the flag for a fixed range, so it runs
        // the range; run_saved_report reads the stored spec the same way.
        var w = await ReportLinesWorld.SeedAsync(Db);
        const string leftover = """
            "dateMode":"Static","from":"2026-03-01T00:00:00Z","to":"2026-05-01T00:00:00Z",
            "windowComplete":true,"windowAlign":true,"windowCount":1
            """;
        var aggregation = await SaveAsync(w.Ledger, "Spring", "{" + leftover + "}");
        var transactions = await SaveAsync(w.Ledger, "Spring lines", """{"kind":"transactions",""" + leftover + "}");

        await using var caller = new SavedReportToolsCaller(Db, w.Ledger.UserId);
        var summary = (await caller.RunAsync(w.Ledger.LedgerId, aggregation)).Summary!;
        var lines = (await caller.RunAsync(w.Ledger.LedgerId, transactions)).Lines!;

        Assert.Equal((ReportLinesWorld.From, ReportLinesWorld.To), (summary.FromUtc!.Value, summary.ToUtc!.Value));
        Assert.Equal(["2026-03", "2026-04"], summary.PeriodTotals.Select(p => p.Period));
        Assert.Equal((ReportLinesWorld.From, ReportLinesWorld.To), (lines.FromUtc!.Value, lines.ToUtc!.Value));
        Assert.NotEmpty(lines.Lines);
    }
}
