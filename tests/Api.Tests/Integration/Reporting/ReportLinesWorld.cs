using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// One synthetic ledger for the lines tests (<c>GET /reports/lines</c>): every shape a
/// drill-down or the Transactions report has to list, in March and April 2026, with an
/// earlier January and February for a comparison.
/// </summary>
/// <remarks>
/// <para>The reporting currency is USD; Account C is in EUR, converted at one rate every
/// day (<see cref="EuroRate"/>), so each converted amount is exact at the four places a
/// converted figure keeps. <see cref="AddAFineRateAsync"/> adds an account at a rate that
/// is not. The amounts are in <see cref="SeedAsync"/>.</para>
/// <para>March and April (<see cref="From"/> to <see cref="To"/>):</para>
/// <list type="bullet">
///   <item>Mar 2 — a spend on Category A from Account A, "Payee A", tagged Tag A on Account
///   A's side, with a memo there;</item>
///   <item>Mar 5 — a split from Account B, "Payee B": a line on Category A1 (under A, tagged
///   Tag B) and one on Category B;</item>
///   <item>Mar 9 — a posting between Category B and Income A, "Payee C": between two
///   categories;</item>
///   <item>Mar 12 — a transfer from Account A to Account B, "Payee T";</item>
///   <item>Apr 3 — a refund on Category C to Account A, no payee;</item>
///   <item>Apr 7 — a spend in EUR on Category B from Account C, the payee typed as "(no payee)";</item>
///   <item>Apr 15 — Income A into Account A, "Payee D";</item>
///   <item>Apr 20 — Category A2 (an income category under expense Category A) into
///   Account A, "Payee D";</item>
///   <item>Apr 22 — a spend with cents on Category A1 from Account B, "Payee B", tagged Tag A.</item>
/// </list>
/// <para>January and February: a spend on Category A from Account A ("Payee A"); one on
/// Category C from Account B ("Payee E", a payee only the earlier window has); one in EUR on
/// Category B from Account C ("Payee B"); Income A into Account A ("Payee D").</para>
/// <para>No posting here carries more than one tag; <see cref="AddSharedTagsAsync"/> adds
/// one in each window that does.</para>
/// </remarks>
internal sealed record ReportLinesWorld(
    SyntheticLedger Ledger,
    AccountRow AccountA, AccountRow AccountB, AccountRow AccountC,
    AccountRow CategoryA, AccountRow CategoryA1, AccountRow CategoryA2, AccountRow CategoryB, AccountRow CategoryC,
    AccountRow IncomeA,
    Guid TagA, Guid TagB,
    Guid SplitHeaderId, Guid TransferHeaderId)
{
    public static readonly DateTime From = new(2026, 3, 1, 0, 0, 0, DateTimeKind.Utc);
    public static readonly DateTime To = new(2026, 5, 1, 0, 0, 0, DateTimeKind.Utc);
    public const decimal EuroRate = 1.25m;

    public static DateTime On(int month, int day) => new(2026, month, day, 12, 0, 0, DateTimeKind.Utc);

    public static async Task<ReportLinesWorld> SeedAsync(TestDatabase db)
    {
        var ledger = await SyntheticLedger.CreateAsync(db);
        var accountA = await ledger.AddBankAccountAsync("Account A");
        var accountB = await ledger.AddBankAccountAsync("Account B");
        var accountC = await ledger.AddBankAccountAsync("Account C", currencyCode: "EUR");
        var categoryA = await ledger.AddCategoryAsync("Category A");
        var categoryA1 = await ledger.AddCategoryAsync("Category A1", parentId: categoryA.Id);
        var categoryA2 = await ledger.AddCategoryAsync("Category A2", "income", parentId: categoryA.Id);
        var categoryB = await ledger.AddCategoryAsync("Category B");
        var categoryC = await ledger.AddCategoryAsync("Category C");
        var incomeA = await ledger.AddCategoryAsync("Income A", "income");

        var p1 = await ledger.AddTransactionPairAsync(categoryA.Id, accountA.Id, 10.00m, On(3, 2), payee: "Payee A");
        var tagA = await ledger.AddLegTagAsync(p1.ToTxnId, "Tag A");
        await ledger.SetSideMemoAsync(p1.ToTxnId, accountA.Id, "Memo one", originatingAccountId: accountA.Id);

        var (splitLegs, splitHeader) = await ledger.AddMultiSplitAsync(
            accountB.Id, [(categoryA1.Id, -20.00m), (categoryB.Id, -40.00m)], On(3, 5), payee: "Payee B");
        var tagB = await ledger.AddLegTagAsync(splitLegs[0], "Tag B");

        await ledger.AddTransactionPairAsync(categoryB.Id, incomeA.Id, 80.00m, On(3, 9), payee: "Payee C");
        var transfer = await ledger.AddTransactionPairAsync(accountB.Id, accountA.Id, 500.00m, On(3, 12), payee: "Payee T");
        await ledger.AddTransactionPairAsync(categoryC.Id, accountA.Id, -15.00m, On(4, 3), payee: null!);
        await ledger.AddTransactionPairAsync(categoryB.Id, accountC.Id, 30.00m, On(4, 7), payee: "(no payee)");
        await ledger.AddTransactionPairAsync(accountA.Id, incomeA.Id, 1_000.00m, On(4, 15), payee: "Payee D");
        await ledger.AddTransactionPairAsync(accountA.Id, categoryA2.Id, 25.00m, On(4, 20), payee: "Payee D");
        var p9 = await ledger.AddTransactionPairAsync(categoryA1.Id, accountB.Id, 12.34m, On(4, 22), payee: "Payee B");
        await ledger.AddLegTagAsync(p9.ToTxnId, "Tag A");

        await ledger.AddTransactionPairAsync(categoryA.Id, accountA.Id, 7.00m, On(1, 10), payee: "Payee A");
        await ledger.AddTransactionPairAsync(categoryC.Id, accountB.Id, 3.00m, On(2, 14), payee: "Payee E");
        await ledger.AddTransactionPairAsync(categoryB.Id, accountC.Id, 8.00m, On(2, 20), payee: "Payee B");
        await ledger.AddTransactionPairAsync(accountA.Id, incomeA.Id, 900.00m, On(2, 1), payee: "Payee D");

        await BenchmarkSeed.SeedRatesAsync(
            db, ledger, "EUR", "USD", new DateOnly(2026, 1, 1), new DateOnly(2026, 5, 1), new DateOnly(2026, 6, 1),
            _ => EuroRate);

        return new ReportLinesWorld(
            ledger, accountA, accountB, accountC, categoryA, categoryA1, categoryA2, categoryB, categoryC, incomeA,
            tagA, tagB, splitHeader, await ledger.ResolveHeaderIdAsync(transfer.ToTxnId));
    }

    /// <summary>
    /// A spend in each window that carries two tags on the paying account's side, so a report
    /// by tag counts it under both: on 16 March, Tag B and Tag C on Account B's side, "Payee G";
    /// on 10 February, Tag A and Tag B on Account A's side, "Payee G".
    /// </summary>
    /// <remarks>Sized so a cut to two by tag keeps "(untagged)" and Tag A, and folds Tag B and
    /// Tag C: the March spend is in Other under both of its tags, the February one only under
    /// Tag B.</remarks>
    public async Task<SharedTags> AddSharedTagsAsync()
    {
        var now = await Ledger.AddTransactionPairAsync(CategoryC.Id, AccountB.Id, 2.00m, On(3, 16), payee: "Payee G");
        await Ledger.AddLegTagAsync(now.ToTxnId, "Tag B");
        var tagC = await Ledger.AddLegTagAsync(now.ToTxnId, "Tag C");
        var before = await Ledger.AddTransactionPairAsync(CategoryA.Id, AccountA.Id, 4.00m, On(2, 10), payee: "Payee G");
        await Ledger.AddLegTagAsync(before.ToTxnId, "Tag A");
        await Ledger.AddLegTagAsync(before.ToTxnId, "Tag B");
        return new SharedTags(
            tagC, await Ledger.ResolveHeaderIdAsync(now.ToTxnId), await Ledger.ResolveHeaderIdAsync(before.ToTxnId));
    }

    /// <summary>The postings <see cref="AddSharedTagsAsync"/> adds.</summary>
    /// <param name="TagC">The tag only the March spend carries.</param>
    /// <param name="HeaderId">The March spend.</param>
    /// <param name="EarlierHeaderId">The February spend.</param>
    public sealed record SharedTags(Guid TagC, Guid HeaderId, Guid EarlierHeaderId);

    /// <summary>The GBP to USD rate <see cref="AddAFineRateAsync"/> seeds: more places than
    /// the four a converted figure keeps.</summary>
    public const decimal PoundRate = 1.08335m;

    /// <summary>
    /// Account D, in GBP at <see cref="PoundRate"/> every day, and two equal spends from it on
    /// Category B on 9 April, "Payee H": a figure converts that day's sum once, and each line
    /// converts and rounds on its own, so the lines' converted amounts and the figure differ in
    /// the fourth place.
    /// </summary>
    public async Task<AccountRow> AddAFineRateAsync(TestDatabase db)
    {
        var accountD = await Ledger.AddBankAccountAsync("Account D", currencyCode: "GBP");
        await Ledger.AddTransactionPairAsync(CategoryB.Id, accountD.Id, 1.00m, On(4, 9), payee: "Payee H");
        await Ledger.AddTransactionPairAsync(CategoryB.Id, accountD.Id, 1.00m, On(4, 9), payee: "Payee H");
        await BenchmarkSeed.SeedRatesAsync(
            db, Ledger, "GBP", "USD", new DateOnly(2026, 1, 1), new DateOnly(2026, 5, 1), new DateOnly(2026, 6, 1),
            _ => PoundRate);
        return accountD;
    }
}
