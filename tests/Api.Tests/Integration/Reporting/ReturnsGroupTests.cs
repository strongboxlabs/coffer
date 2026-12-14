using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// Returns for a group of brokerages (ADR-0118 D10): the perimeter is the chosen
/// brokerages and their holdings siblings, so money moved between two of them is internal and
/// money from any other account is a contribution; the combined line is in the reporting
/// currency, one account stays in its own; <c>showEachAccount</c> adds a line per chosen
/// account; and the series carries the range's summary, the scalar report for the same scope
/// and window.
/// </summary>
/// <remarks>
/// Built from synthetic ledgers through the seeding helpers, as <c>ReturnsSeriesTests</c> is,
/// and held to the same scalar engine: every figure of a group is compared with
/// <c>ReturnsAsync</c> for the same accounts and window.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class ReturnsGroupTests : DatabaseTest
{
    public ReturnsGroupTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>A caller's now well past every date the cases use.</summary>
    private static readonly DateTime Later = Utc(2030, 1, 1);

    private static readonly DateTime BookFrom = Utc(2024, 1, 1);
    private static readonly DateTime BookTo = Utc(2025, 9, 30);

    private sealed record Book(SyntheticLedger Ledger, Guid BankId, Guid AId, Guid BId, Guid CId, Guid ClosedId);

    /// <summary>
    /// "Brokerage" (A) and "Retirement Account" (B) are the group; "Old Plan" (C) is outside
    /// it; "Closed Account" never held anything. A pays B in cash and in kind (internal to the
    /// group); C pays A in cash and B in kind (contributions to the group); the bank funds A
    /// and B and takes a withdrawal from A.
    /// </summary>
    private async Task<Book> BookAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("Checking");
        var a = await ledger.AddInvestmentAccountAsync("Brokerage");
        var b = await ledger.AddInvestmentAccountAsync("Retirement Account");
        var c = await ledger.AddInvestmentAccountAsync("Old Plan");
        var closed = await ledger.AddInvestmentAccountAsync("Closed Account");
        var sec = await ledger.AddSecurityAsync("Total Market Index", "TMI");

        await ledger.AddTransactionPairAsync(a.Id, bank.Id, 10_000m, Utc(2024, 1, 10));
        await ledger.AddInvestmentBuyAsync(a.Id, a.HoldingsAccountId!.Value, sec, 100m, 50m, Utc(2024, 1, 10));
        await ledger.AddTransactionPairAsync(c.Id, bank.Id, 5_000m, Utc(2024, 2, 10));
        await ledger.AddInvestmentBuyAsync(c.Id, c.HoldingsAccountId!.Value, sec, 50m, 50m, Utc(2024, 2, 10));
        await ledger.AddTransactionPairAsync(b.Id, bank.Id, 4_000m, Utc(2024, 3, 10));
        // A to B in cash: internal to the group, a flow to each account on its own.
        await ledger.AddTransactionPairAsync(b.Id, a.Id, 3_000m, new DateTime(2024, 6, 10, 12, 0, 0, DateTimeKind.Utc));
        await ledger.AddInvestmentBuyAsync(b.Id, b.HoldingsAccountId!.Value, sec, 20m, 55m, Utc(2024, 6, 11));
        // C to A in cash: money into the group from a brokerage outside it.
        await ledger.AddTransactionPairAsync(a.Id, c.Id, 2_000m, Utc(2024, 8, 1));
        await ledger.AddTransactionPairAsync(bank.Id, a.Id, 1_500m, Utc(2024, 9, 15));
        // In kind: A to B inside the group, C to B into it.
        await ledger.AddTransferSharesAsync(
            a.Id, a.HoldingsAccountId!.Value, b.Id, b.HoldingsAccountId!.Value, sec, 10m, 50m, Utc(2025, 1, 15));
        await ledger.AddTransferSharesAsync(
            c.Id, c.HoldingsAccountId!.Value, b.Id, b.HoldingsAccountId!.Value, sec, 5m, 50m, Utc(2025, 1, 15));

        await ledger.AddSecurityPriceAsync(sec, 55m, Utc(2024, 3, 15));
        await ledger.AddSecurityPriceAsync(sec, 60m, Utc(2024, 6, 20));
        await ledger.AddSecurityPriceAsync(sec, 58m, Utc(2024, 10, 5));
        await ledger.AddSecurityPriceAsync(sec, 65m, Utc(2025, 2, 10));
        await ledger.AddSecurityPriceAsync(sec, 70m, Utc(2025, 7, 1));
        return new Book(ledger, bank.Id, a.Id, b.Id, c.Id, closed.Id);
    }

    private async Task<ReturnsResult> ScalarAsync(
        SyntheticLedger ledger, IReadOnlyList<Guid>? accountIds, DateTime? from, DateTime end)
    {
        await using var db = Db.NewDbContext();
        return await new InvestmentReportingRepository(db, TimeProvider.System).ReturnsAsync(
            ledger.LedgerId, accountIds, fromUtc: from, toUtc: null, nowUtc: end);
    }

    private async Task<ReturnsSeriesResult> SeriesAsync(
        SyntheticLedger ledger, IReadOnlyList<Guid>? accountIds, bool showEachAccount,
        DateTime? from, DateTime? to, DateTime? now = null)
    {
        await using var db = Db.NewDbContext();
        return await new InvestmentReportingRepository(db, TimeProvider.System).ReturnsSeriesAsync(
            ledger.LedgerId, accountIds, showEachAccount, from, to, ReportTimeBucket.Month, now ?? Later);
    }

    /// <summary>Every figure of two returns results, the provenance stamp aside.</summary>
    private static void AssertSameFigures(ReturnsResult expected, ReturnsResult actual)
    {
        Assert.Equal(expected.Scope, actual.Scope);
        Assert.Equal(expected.StartDate, actual.StartDate);
        Assert.Equal(expected.EndDate, actual.EndDate);
        Assert.Equal(expected.StartValue, actual.StartValue);
        Assert.Equal(expected.EndValue, actual.EndValue);
        Assert.Equal(expected.NetContributions, actual.NetContributions);
        Assert.Equal(expected.ContributionsIn, actual.ContributionsIn);
        Assert.Equal(expected.ContributionsOut, actual.ContributionsOut);
        Assert.Equal(expected.Gain, actual.Gain);
        Assert.Equal(expected.MoneyWeightedReturn, actual.MoneyWeightedReturn);
        Assert.Equal(expected.MoneyWeightedUnavailableReason, actual.MoneyWeightedUnavailableReason);
        Assert.Equal(expected.TimeWeightedReturn, actual.TimeWeightedReturn);
        Assert.Equal(expected.TimeWeightedCumulative, actual.TimeWeightedCumulative);
        Assert.Equal(expected.TimeWeightedUnavailableReason, actual.TimeWeightedUnavailableReason);
        Assert.Equal(expected.TimeWeightedCoveredFrom, actual.TimeWeightedCoveredFrom);
        Assert.Equal(expected.TimeWeightedCoveredTo, actual.TimeWeightedCoveredTo);
        Assert.Equal(expected.TimeWeightedCoveredYears, actual.TimeWeightedCoveredYears);
        Assert.Equal(expected.TimeWeightedCoveredDays, actual.TimeWeightedCoveredDays);
        Assert.Equal(expected.ContributionsBySource, actual.ContributionsBySource);
        Assert.Equal(expected.CurrencyCode, actual.CurrencyCode);
        Assert.Equal(expected.RateUnavailable, actual.RateUnavailable);
        Assert.Equal(expected.Accounts is null, actual.Accounts is null);
        if (expected.Accounts is { } rows)
        {
            Assert.Equal(rows.Count, actual.Accounts!.Count);
            for (var i = 0; i < rows.Count; i++)
            {
                Assert.Equal(rows[i].AccountId, actual.Accounts[i].AccountId);
                Assert.Equal(rows[i].StartValue, actual.Accounts[i].StartValue);
                Assert.Equal(rows[i].EndValue, actual.Accounts[i].EndValue);
                Assert.Equal(rows[i].CurrencyCode, actual.Accounts[i].CurrencyCode);
            }
        }
    }

    /// <summary>
    /// Every point of a series with an index is the scalar report for the same accounts and
    /// the window from <paramref name="from"/> to that point: its time-weighted growth and its
    /// gain. Returns how many points were compared, so a case that compared nothing fails.
    /// </summary>
    private async Task<int> AssertMatchesScalarAsync(
        SyntheticLedger ledger, IReadOnlyList<Guid>? accountIds, ReturnsSeries series, DateTime from)
    {
        var compared = 0;
        foreach (var p in series.Points)
        {
            if (p.Index is not { } index) continue;
            var scalar = await ScalarAsync(ledger, accountIds, from, p.PeriodEnd);
            Assert.NotNull(scalar.TimeWeightedReturn);
            Assert.Equal(
                scalar.TimeWeightedReturn!.Value,
                Math.Pow(index / 100.0, 1.0 / scalar.TimeWeightedCoveredYears!.Value) - 1.0, 9);
            Assert.Equal(scalar.TimeWeightedCoveredDays, p.CoveredDays);
            Assert.Equal(scalar.Gain, p.Gain);
            compared++;
        }
        return compared;
    }

    /// <summary>
    /// The perimeter of two brokerages: A's cash and in-kind payments to B are not flows of
    /// the group at all, while C's payments into it and the bank's are contributions, and the
    /// withdrawal to the bank is money out. Mutation caught: the group resolved as either
    /// account alone or as the ledger (an A-to-B payment then a flow, or C's payments
    /// internal), and the scope word.
    /// </summary>
    [Fact]
    public async Task A_payment_between_two_chosen_brokerages_is_internal_and_one_from_outside_is_a_contribution()
    {
        var book = await BookAsync();

        var group = await ScalarAsync(book.Ledger, [book.AId, book.BId], BookFrom, BookTo);

        Assert.Equal("accounts", group.Scope);
        Assert.Equal("USD", group.CurrencyCode);
        Assert.Null(group.Accounts);   // the roster is the ledger's alone
        Assert.Equal(0m, group.StartValue);
        // In: the bank's payments to A and to B, C's cash to A, and C's shares to B at the
        // market that day (the October close); out: A's payment to the bank.
        Assert.Equal(10_000m + 4_000m + 2_000m + 5m * 58m, group.ContributionsIn);
        Assert.Equal(-1_500m, group.ContributionsOut);
        Assert.Equal(group.ContributionsIn + group.ContributionsOut, group.NetContributions);
        Assert.Equal(
            [
                (ReturnsSourceWord.External, 14_000m, -1_500m),
                (ReturnsSourceWord.OtherInvestment, 2_000m, 0m),
                (ReturnsSourceWord.InKind, 5m * 58m, 0m),
            ],
            group.ContributionsBySource.Select(s => (s.Source, s.In!.Value, s.Out!.Value)));
        Assert.Equal(group.EndValue - group.StartValue - group.NetContributions, group.Gain);
        Assert.NotNull(group.MoneyWeightedReturn);
        Assert.NotNull(group.TimeWeightedReturn);

        // The group's value is its two accounts' values, each read on its own.
        var a = await ScalarAsync(book.Ledger, [book.AId], BookFrom, BookTo);
        var b = await ScalarAsync(book.Ledger, [book.BId], BookFrom, BookTo);
        Assert.Equal("account", a.Scope);
        Assert.Equal(a.EndValue + b.EndValue, group.EndValue);
        // Each alone sees the payment between them as a flow; together they do not.
        Assert.Contains(a.ContributionsBySource, s => s.Source == ReturnsSourceWord.OtherInvestment && s.Out != 0m);
        Assert.Contains(b.ContributionsBySource, s => s.Source == ReturnsSourceWord.OtherInvestment && s.In != 0m);

        // The ledger counts C's payments as internal too: the group is neither.
        var ledger = await ScalarAsync(book.Ledger, null, BookFrom, BookTo);
        Assert.Equal("ledger", ledger.Scope);
        Assert.Equal(10_000m + 5_000m + 4_000m - 1_500m, ledger.NetContributions);
    }

    /// <summary>
    /// A group naming every brokerage is the ledger in every figure but its scope word and the
    /// roster; the order the ids are given in and a repeated id change nothing.
    /// </summary>
    [Fact]
    public async Task A_group_of_every_brokerage_has_the_ledgers_figures()
    {
        var book = await BookAsync();

        var ledger = await ScalarAsync(book.Ledger, null, BookFrom, BookTo);
        var every = await ScalarAsync(
            book.Ledger, [book.CId, book.ClosedId, book.BId, book.AId, book.CId], BookFrom, BookTo);

        Assert.Equal("accounts", every.Scope);
        Assert.Null(every.Accounts);
        AssertSameFigures(ledger with { Scope = "accounts", Accounts = null }, every);
    }

    /// <summary>
    /// The series for a group: the combined line (scope <c>accounts</c>, its ids in the order
    /// asked, reporting currency) first, then with <c>showEachAccount</c> a line per chosen
    /// account that held something, by name; never a line for an account outside the group.
    /// Every point of every line is its scalar report's.
    /// </summary>
    [Fact]
    public async Task The_group_series_is_the_combined_line_then_each_chosen_account_and_matches_its_scalar()
    {
        var book = await BookAsync();
        IReadOnlyList<Guid> chosen = [book.BId, book.ClosedId, book.AId];

        var result = await SeriesAsync(book.Ledger, chosen, showEachAccount: true, BookFrom, BookTo);

        Assert.Equal(3, result.Series.Count);   // the closed account never held anything
        var combined = result.Series[0];
        Assert.Equal("accounts", combined.Scope);
        Assert.Null(combined.AccountId);
        Assert.Null(combined.AccountName);
        Assert.Equal(chosen, combined.AccountIds);
        Assert.Equal("USD", combined.CurrencyCode);
        Assert.Equal(["Brokerage", "Retirement Account"], result.Series.Skip(1).Select(s => s.AccountName));
        Assert.Equal([book.AId, book.BId], result.Series.Skip(1).Select(s => s.AccountId!.Value));
        Assert.All(result.Series.Skip(1), s =>
        {
            Assert.Equal("account", s.Scope);
            Assert.Null(s.AccountIds);
        });
        Assert.All(result.Series, s => Assert.Equal(21, s.Points.Count));

        Assert.Equal(21, await AssertMatchesScalarAsync(book.Ledger, chosen, combined, BookFrom));
        Assert.Equal(21, await AssertMatchesScalarAsync(book.Ledger, [book.AId], result.Series[1], BookFrom));
        Assert.Equal(19, await AssertMatchesScalarAsync(book.Ledger, [book.BId], result.Series[2], BookFrom));

        // Without showEachAccount the combined line stands alone.
        var alone = Assert.Single((await SeriesAsync(book.Ledger, chosen, showEachAccount: false, BookFrom, BookTo)).Series);
        Assert.Equal(combined.Points, alone.Points);
    }

    /// <summary>
    /// A list of one account is that account's line alone, in its own scope, with or without
    /// <c>showEachAccount</c>; no account listed is the ledger's line, and with
    /// <c>showEachAccount</c> every brokerage that held something beside it.
    /// </summary>
    [Fact]
    public async Task One_account_stands_alone_and_none_is_the_ledger()
    {
        var book = await BookAsync();

        var one = await SeriesAsync(book.Ledger, [book.BId], showEachAccount: true, BookFrom, BookTo);
        var line = Assert.Single(one.Series);
        Assert.Equal("account", line.Scope);
        Assert.Equal(book.BId, line.AccountId);
        Assert.Equal("Retirement Account", line.AccountName);
        Assert.Null(line.AccountIds);
        Assert.Equal("account", one.Summary!.Scope);

        var ledger = await SeriesAsync(book.Ledger, null, showEachAccount: true, BookFrom, BookTo);
        Assert.Equal("ledger", ledger.Series[0].Scope);
        Assert.Null(ledger.Series[0].AccountIds);
        Assert.Equal(
            ["Brokerage", "Old Plan", "Retirement Account"],
            ledger.Series.Skip(1).Select(s => s.AccountName));
        Assert.Equal("ledger", ledger.Summary!.Scope);
        Assert.NotNull(ledger.Summary.Accounts);
    }

    /// <summary>
    /// The summary is the scalar report for the combined line's own scope and window, figure
    /// for figure, and its gain and time-weighted return are the line's last point (the
    /// documented equality): for the ledger, one account and a group, over an explicit window
    /// and since inception, and for a window that ends after the caller's now, where the series
    /// and so the summary stop at now.
    /// </summary>
    [Theory]
    [InlineData("ledger", true)]
    [InlineData("ledger", false)]
    [InlineData("account", true)]
    [InlineData("account", false)]
    [InlineData("accounts", true)]
    [InlineData("accounts", false)]
    public async Task The_summary_is_the_scalar_report_for_the_combined_line_and_its_last_point(
        string scope, bool explicitWindow)
    {
        var book = await BookAsync();
        IReadOnlyList<Guid>? accountIds = scope switch
        {
            "ledger" => null,
            "account" => [book.BId],
            _ => [book.AId, book.BId],
        };
        DateTime? from = explicitWindow ? BookFrom : null;
        DateTime? to = explicitWindow ? BookTo : null;

        var result = await SeriesAsync(book.Ledger, accountIds, showEachAccount: true, from, to);

        var summary = result.Summary;
        Assert.NotNull(summary);
        var combined = result.Series[0];
        var last = combined.Points[^1];
        var scalar = await ScalarAsync(book.Ledger, accountIds, from, last.PeriodEnd);
        AssertSameFigures(scalar, summary);
        Assert.Equal(scope, summary.Scope);
        Assert.Equal(combined.CurrencyCode, summary.CurrencyCode);
        Assert.Equal(result.From, summary.StartDate);
        Assert.Equal(result.To, summary.EndDate);

        Assert.NotNull(summary.EndValue);
        Assert.Equal(summary.Gain, last.Gain);
        Assert.Equal(
            summary.TimeWeightedReturn!.Value,
            Math.Pow(last.Index!.Value / 100.0, 1.0 / summary.TimeWeightedCoveredYears!.Value) - 1.0, 9);
        Assert.Equal(last.Index!.Value / 100.0 - 1.0, summary.TimeWeightedCumulative!.Value, 9);
        Assert.Equal(summary.TimeWeightedCoveredDays, last.CoveredDays);
        Assert.Equal(summary.StartValue + summary.NetContributions + summary.Gain, summary.EndValue);
        Assert.Equal(summary.ContributionsIn + summary.ContributionsOut, summary.NetContributions);

        // A now inside the window ends the series there, and the summary with it.
        var early = await SeriesAsync(book.Ledger, accountIds, showEachAccount: false, from, to, now: Utc(2024, 11, 20));
        Assert.Equal(Utc(2024, 11, 20), early.To);
        AssertSameFigures(await ScalarAsync(book.Ledger, accountIds, from, early.To), early.Summary!);
    }

    private async Task<(SyntheticLedger Ledger, Guid UsdId, Guid EurId, Guid OtherUsdId)> ThreeCurrencyBrokeragesAsync()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var usdBank = await ledger.AddBankAccountAsync("Checking USD");
        var eurBank = await ledger.AddBankAccountAsync("Checking EUR", currencyCode: "EUR");
        var usd = await ledger.AddInvestmentAccountAsync("Brokerage");
        var eur = await ledger.AddInvestmentAccountAsync("Euro Brokerage", currencyCode: "EUR");
        var other = await ledger.AddInvestmentAccountAsync("Retirement Account");
        var sec = await ledger.AddSecurityAsync("Total Market Index", "TMI");
        var secEur = await ledger.AddSecurityAsync("Euro Index", "EUI");
        await ledger.AddTransactionPairAsync(usd.Id, usdBank.Id, 10_000m, Utc(2024, 1, 10));
        await ledger.AddInvestmentBuyAsync(usd.Id, usd.HoldingsAccountId!.Value, sec, 100m, 50m, Utc(2024, 1, 10));
        await ledger.AddTransactionPairAsync(eur.Id, eurBank.Id, 8_000m, Utc(2024, 2, 10));
        await ledger.AddInvestmentBuyAsync(eur.Id, eur.HoldingsAccountId!.Value, secEur, 40m, 100m, Utc(2024, 2, 10));
        await ledger.AddTransactionPairAsync(other.Id, usdBank.Id, 3_000m, Utc(2024, 3, 10));
        await ledger.AddInvestmentBuyAsync(other.Id, other.HoldingsAccountId!.Value, sec, 20m, 50m, Utc(2024, 3, 10));
        await ledger.AddSecurityPriceAsync(sec, 55m, Utc(2024, 4, 1));
        await ledger.AddSecurityPriceAsync(secEur, 110m, Utc(2024, 4, 1), currencyCode: "EUR");
        return (ledger, usd.Id, eur.Id, other.Id);
    }

    /// <summary>EUR→USD for each day of 2024 through July, covered through the server's
    /// today, as the rate fetcher stores them (ADR-0114 D6).</summary>
    private async Task SeedEurUsdAsync(SyntheticLedger ledger)
    {
        await using var db = Db.NewAppDbContextAsUser(ledger.UserId);
        var i = 0;
        for (var day = new DateOnly(2024, 1, 1); day <= new DateOnly(2024, 7, 31); day = day.AddDays(1), i++)
        {
            db.FxRates.Add(new Coffer.Api.Db.Entities.FxRateRow
            {
                Id = Guid.NewGuid(), LedgerId = ledger.LedgerId, FromCurrency = "EUR", ToCurrency = "USD",
                RateDate = day, Rate = 1.05m + (i % 11) / 100m, Source = Coffer.Api.Db.Entities.FxRateSource.Frankfurter,
            });
        }
        db.FxPairCoverage.Add(new Coffer.Api.Db.Entities.FxPairCoverageRow
        {
            LedgerId = ledger.LedgerId, FromCurrency = "EUR", ToCurrency = "USD",
            FetchedThroughDate = DateOnly.FromDateTime(DateTime.UtcNow),
        });
        await db.SaveChangesAsync();
    }

    /// <summary>
    /// A group across currencies is in the reporting currency (ADR-0114 D7 for a group,
    /// ADR-0118, call 1): its value is the ledger's less the account left out, converted at each
    /// instant; each chosen account's own line stays in its currency; the euro brokerage
    /// named alone is in euros throughout, summary included.
    /// </summary>
    [Fact]
    public async Task A_group_across_currencies_is_in_the_reporting_currency_and_one_account_in_its_own()
    {
        var (ledger, usd, eur, other) = await ThreeCurrencyBrokeragesAsync();
        await SeedEurUsdAsync(ledger);
        var end = Utc(2024, 6, 30);

        var group = await ScalarAsync(ledger, [usd, eur], BookFrom, end);
        var all = await ScalarAsync(ledger, null, BookFrom, end);
        var left = await ScalarAsync(ledger, [other], BookFrom, end);

        Assert.Equal("USD", group.CurrencyCode);
        Assert.Empty(group.RateUnavailable);
        Assert.Equal(all.EndValue - left.EndValue, group.EndValue);
        Assert.Equal(all.NetContributions - left.NetContributions, group.NetContributions);

        var series = await SeriesAsync(ledger, [usd, eur], showEachAccount: true, BookFrom, Utc(2024, 7, 1));
        Assert.Equal("USD", series.Series[0].CurrencyCode);
        Assert.Equal("USD", series.Summary!.CurrencyCode);
        Assert.Equal("USD", series.Series.Single(s => s.AccountId == usd).CurrencyCode);
        Assert.Equal("EUR", series.Series.Single(s => s.AccountId == eur).CurrencyCode);
        Assert.Equal(6, await AssertMatchesScalarAsync(ledger, [usd, eur], series.Series[0], BookFrom));

        var euroAlone = await SeriesAsync(ledger, [eur], showEachAccount: false, BookFrom, Utc(2024, 7, 1));
        Assert.Equal("EUR", Assert.Single(euroAlone.Series).CurrencyCode);
        Assert.Equal("EUR", euroAlone.Summary!.CurrencyCode);
        Assert.Equal(8_000m, euroAlone.Summary.NetContributions);
    }

    /// <summary>
    /// A group is in the reporting currency even when every account in it is in another one:
    /// two euro brokerages together are in dollars, converted, while each alone is in euros.
    /// Mutation caught: a group taking its first account's currency.
    /// </summary>
    [Fact]
    public async Task A_group_of_accounts_sharing_a_foreign_currency_is_still_in_the_reporting_currency()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var eurBank = await ledger.AddBankAccountAsync("Checking EUR", currencyCode: "EUR");
        var first = await ledger.AddInvestmentAccountAsync("Euro Brokerage", currencyCode: "EUR");
        var second = await ledger.AddInvestmentAccountAsync("Euro Pension", currencyCode: "EUR");
        await ledger.AddTransactionPairAsync(first.Id, eurBank.Id, 8_000m, Utc(2024, 2, 10));
        await ledger.AddTransactionPairAsync(second.Id, eurBank.Id, 2_000m, Utc(2024, 3, 10));
        await SeedEurUsdAsync(ledger);

        var group = await SeriesAsync(ledger, [first.Id, second.Id], showEachAccount: true, BookFrom, Utc(2024, 7, 1));

        Assert.Equal("USD", group.Series[0].CurrencyCode);
        Assert.Equal("USD", group.Summary!.CurrencyCode);
        Assert.Empty(group.Summary.RateUnavailable);
        Assert.NotEqual(10_000m, group.Summary.NetContributions);   // converted, not euros
        Assert.All(group.Series.Skip(1), s => Assert.Equal("EUR", s.CurrencyCode));
        var ledgerWide = await ScalarAsync(ledger, null, BookFrom, group.To);
        Assert.Equal(ledgerWide.EndValue, group.Summary.EndValue);
        Assert.Equal(ledgerWide.NetContributions, group.Summary.NetContributions);
    }

    /// <summary>
    /// Fail-closed (ADR-0114 D9): with no EUR rate, a group holding the euro brokerage has no
    /// figure that needs one, and its summary names the pair; the same group without it needs
    /// no rate at all.
    /// </summary>
    [Fact]
    public async Task A_group_needing_a_missing_rate_is_null_and_names_it()
    {
        var (ledger, usd, eur, other) = await ThreeCurrencyBrokeragesAsync();

        var withEuro = await SeriesAsync(ledger, [usd, eur], showEachAccount: false, BookFrom, Utc(2024, 7, 1));
        var summary = withEuro.Summary!;
        Assert.Null(summary.EndValue);
        Assert.Null(summary.Gain);
        Assert.Null(summary.TimeWeightedReturn);
        Assert.NotEmpty(summary.RateUnavailable);
        Assert.All(summary.RateUnavailable, w => Assert.Equal(("EUR", "USD"), (w.FromCurrency, w.ToCurrency)));

        var dollars = await SeriesAsync(ledger, [usd, other], showEachAccount: false, BookFrom, Utc(2024, 7, 1));
        Assert.Empty(dollars.Summary!.RateUnavailable);
        Assert.NotNull(dollars.Summary.EndValue);
        Assert.Equal(13_000m, dollars.Summary.NetContributions);
    }

    /// <summary>
    /// An id that is not one of the ledger's brokerages, among others that are, is refused by
    /// every group read rather than dropped: a silent smaller group reads as less invested.
    /// </summary>
    [Fact]
    public async Task An_account_that_is_not_a_brokerage_of_the_ledger_is_refused_in_a_group()
    {
        var book = await BookAsync();
        var sibling = (await Db.NewDbContext().Accounts.FindAsync(book.AId))!.HoldingsAccountId!.Value;
        var other = await BookAsync();

        foreach (var id in new[] { Guid.NewGuid(), book.BankId, sibling, other.AId })
        {
            IReadOnlyList<Guid> ids = [book.AId, id];
            var scalar = await Assert.ThrowsAsync<ReportRequestException>(() => ScalarAsync(book.Ledger, ids, BookFrom, BookTo));
            Assert.Equal("accountIds must name the ledger's investment accounts.", scalar.Message);
            var series = await Assert.ThrowsAsync<ReportRequestException>(() =>
                SeriesAsync(book.Ledger, ids, showEachAccount: true, BookFrom, BookTo));
            Assert.Equal("accountIds must name the ledger's investment accounts.", series.Message);
            await using var db = Db.NewDbContext();
            await Assert.ThrowsAsync<ReportRequestException>(() =>
                new InvestmentReportingRepository(db, TimeProvider.System)
                    .ReturnsCostEstimateAsync(book.Ledger.LedgerId, ids, BookFrom, null, BookTo));
        }
    }

    /// <summary>
    /// The cost estimate counts the group's own flow instants: an A-to-B payment is none.
    /// </summary>
    [Fact]
    public async Task The_cost_estimate_counts_the_groups_flow_instants()
    {
        var book = await BookAsync();
        await using var db = Db.NewDbContext();
        var repository = new InvestmentReportingRepository(db, TimeProvider.System);

        var estimate = await repository.ReturnsCostEstimateAsync(
            book.Ledger.LedgerId, [book.AId, book.BId], BookFrom, null, BookTo);

        Assert.Equal("accounts", estimate.Scope);
        // The bank to A and B, C to A, A to the bank, and the in-kind day (C to B).
        Assert.Equal(5, estimate.FlowInstants);
    }

    /// <summary>The source words the contribution breakdown uses.</summary>
    private static class ReturnsSourceWord
    {
        public const string External = "external_accounts";
        public const string OtherInvestment = "other_investment_accounts";
        public const string InKind = "in_kind_transfers";
    }
}
