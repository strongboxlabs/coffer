using System.Reflection;
using System.Text.RegularExpressions;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db;
using Coffer.Api.Db.Guard;
using Coffer.Domain.Investment;

namespace Coffer.Api.Tests.Unit.Db;

/// <summary>
/// The balance guard's catalog (ADR-0119): what keeps it complete as the code changes. Each
/// scan reads the app's source and fails closed in both directions (a new site fails until it
/// is listed, a listed one that is gone fails until it is removed), and each has a floor on
/// what it finds, so a scan that stopped matching cannot pass on less.
/// </summary>
/// <remarks>
/// <para>Asserted against the source, as <see cref="WriteTransactionBoundaryTests"/> is: a
/// writer that skips the guard has no symptom a single test sees until it writes a wrong
/// figure. A member is a method or property of a top-level type, from its signature to the
/// next one, found by indentation; crude on purpose, as there.</para>
/// <para>The SQL side (database functions, triggers and migrations, per column written) is
/// <c>BalanceGuardSqlCatalogTests</c>; the routes and tools, <c>BalanceGuardRouteCatalogTests</c>.</para>
/// </remarks>
public sealed class BalanceGuardCatalogTests
{
    private const string Guarded = "guarded";

    // ---- (a) Every place that takes the ledger write lock ----------------------------------

    private const string TemplateOnly =
        "a reminder and its template rows, which no balance includes; the touch interceptor refuses a template "
        + "row touched under a guard";

    /// <summary>Each site that takes the ledger write lock: guarded (it opens a balance guard
    /// before the next site or the member's end), or exempt because it writes no leg, header
    /// frame field or cleared status. A member with several sites numbers them in order.</summary>
    private static readonly Dictionary<string, string> LockSites = new(StringComparer.Ordinal)
    {
        ["Db/Repositories/AccountsRepository.cs:MergeCategoryAsync"] = Guarded,
        ["Db/Repositories/AccountsRepository.cs:SetIsTradeCommissionAsync"] = Guarded,
        ["Db/Repositories/AccountsRepository.cs:BindFeedMappingAsync"] = "an account's own columns only",
        ["Db/Repositories/AccountsRepository.cs:CreateAsync"] = "a new account or category with no legs",
        ["Db/Repositories/AccountsRepository.cs:DeleteCategoryAsync"] = "a category's own row and the account defaults that name it",
        ["Db/Repositories/AccountsRepository.cs:ReparentCategoryAsync"] = "a category's parent only",
        ["Db/Repositories/AccountsRepository.cs:SetIsActiveAsync"] = "an account's own columns only",
        ["Db/Repositories/AccountsRepository.cs:SetSyncFromDateAsync"] = "an account's own columns only",
        ["Db/Repositories/AccountsRepository.cs:UnbindFeedMappingAsync"] = "an account's own columns only",
        ["Db/Repositories/TagsRepository.cs:CreateAsync"] = "tags only",
        ["Db/Repositories/TagsRepository.cs:PatchAsync"] = "tags only",
        ["Db/Repositories/AccountsRepository.cs:UpdateAsync"] = Guarded,
        ["Db/Repositories/BudgetTargetsRepository.cs:ApplyManyAsync"] = "budget targets only",
        ["Db/Repositories/BudgetTargetsRepository.cs:SetAsync"] = "budget targets only",
        ["Db/Repositories/BudgetTargetsRepository.cs:DeleteAsync"] = "budget targets only",
        ["Db/Repositories/RemindersRepository.cs:SetActiveAsync"] = "a series' active flag only",
        ["Db/Repositories/RemindersRepository.cs:SkipAsync"] = "a series' skip rows and cursor only, no leg",
        ["Db/Repositories/RemindersRepository.cs:UnskipAsync"] = "a series' skip rows and cursor only, no leg",
        ["Db/Repositories/SecuritiesRepository.cs:CreateAsync"] = "a new security row only, which no leg references yet",
        ["Db/Repositories/SecuritiesRepository.cs:PatchAsync"] = "a security's descriptive fields only, none a frame field",
        ["Db/Repositories/SecuritiesRepository.cs:ReplaceComponentsAsync"] = "a security's classification components only",
        ["Db/Repositories/SecuritiesRepository.cs:AddPriceAsync"] = "price rows only, no leg",
        ["Db/Repositories/SecuritiesRepository.cs:PatchPriceDetailedAsync"] = "price rows only, no leg",
        ["Db/Repositories/SecuritiesRepository.cs:DeletePriceAsync"] = "price rows only, no leg",
        ["Db/Repositories/SecuritiesRepository.cs:DeletePricesAsync"] = "price rows only, no leg",
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkApproveAsync"] =
            "a header's review flag only, which is no frame field; it takes the lock so a selection is all-or-nothing",
        ["Db/Repositories/BulkTransactionsRepository.BulkEdit.cs:BulkEditAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkDeleteAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkMoveAccountAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkSetReconStatusAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkUnhideAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:UndoImportAsync"] = Guarded,
        ["Db/Repositories/FeedConnectionsRepository.cs:DeleteAsync"] =
            "the connection row; its cascade clears accounts' references to it",
        ["Db/Repositories/InvestmentTransactionsRepository.InKind.cs:ConvertInKindTransferAsync"] = Guarded,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:ApproveAsync"] =
            "a header's review flag and edit version only, no frame field; it takes the lock so the version is checked under it",
        ["Db/Repositories/InvestmentTransactionsRepository.cs:CreateAsync"] = Guarded,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:DeleteAsync"] = Guarded,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:PatchCoreAsync"] = Guarded,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:ReplanTransferSharesAsync"] = Guarded,
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairCategoryAmountsAsync"] = Guarded,
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairHoldingsCurrencyAsync"] = Guarded,
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairStoredNotesAsync"] =
            "the stored notes columns (LegNotes.RecomputeAsync) and the headers' edit version, none a frame field",
        ["Db/Repositories/LedgerConsistencyRepository.cs:RewriteCoreAsync#1"] = "the reminder auto-post schedule",
        ["Db/Repositories/LedgerConsistencyRepository.cs:RewriteCoreAsync#2"] = "trade-derived security prices",
        ["Db/Repositories/LedgerConsistencyRepository.cs:RewriteCoreAsync#3"] =
            "a header's posting counts, not a frame field",
        ["Db/Repositories/LedgerConsistencyRepository.StrayClearedMarks.cs:RepairStrayClearedMarksAsync"] = Guarded,
        ["Db/Repositories/LedgersRepository.cs:DeleteAsync"] =
            "the whole ledger goes (ledger_delete), its transactions with it: nothing is left to compare",
        ["Db/Repositories/LedgersRepository.cs:SetReportingCurrencyAsync"] = "the ledger's reporting currency",
        ["Db/Repositories/MarketSeriesRepository.cs:AddBenchmarkAsync"] = "market series only",
        ["Db/Repositories/MarketSeriesRepository.cs:AddManualRateAsync"] = "market series only",
        ["Db/Repositories/MarketSeriesRepository.cs:RemoveBenchmarkAsync"] = "market series only",
        ["Db/Repositories/RemindersRepository.cs:CreateBankAsync"] = TemplateOnly,
        ["Db/Repositories/RemindersRepository.cs:CreateInvestmentAsync"] = TemplateOnly,
        ["Db/Repositories/RemindersRepository.cs:CreateManagedLoanReminderAsync"] = TemplateOnly,
        ["Db/Repositories/RemindersRepository.cs:EditBankAsync"] = TemplateOnly,
        ["Db/Repositories/RemindersRepository.cs:EditInvestmentAsync"] = TemplateOnly,
        ["Db/Repositories/RemindersRepository.cs:FireAsync"] = Guarded,
        ["Db/Repositories/RemindersRepository.cs:FireBankAsync"] = Guarded,
        ["Db/Repositories/RemindersRepository.cs:FireInvestmentAsync"] = Guarded,
        ["Db/Repositories/SecuritiesRepository.cs:MergeSecuritiesAsync"] = Guarded,
        ["Db/Repositories/TagsRepository.cs:CleanupUnusedAsync"] = "tags and their links only",
        ["Db/Repositories/TagsRepository.cs:DeleteAsync"] = "tags and their links only",
        ["Db/Repositories/TagsRepository.cs:MergeAsync"] = "tags and their links only",
        ["Db/Repositories/TradePriceRecomputeService.cs:ReseedAsync"] = "trade-derived security prices",
        ["Db/Repositories/TransactionsRepository.cs:CreateAsync"] = Guarded,
        ["Db/Repositories/TransactionsRepository.cs:DeleteAsync"] = Guarded,
        ["Db/Repositories/TransactionsRepository.cs:PatchCoreAsync"] = Guarded,
        ["Db/Repositories/TransactionsRepository.cs:RecategorizeAsync"] = Guarded,
        ["Db/Repositories/TransactionsRepository.cs:RecategorizeSplitPostingsAsync"] = Guarded,
        ["Db/Repositories/TransactionsRepository.cs:RefuseStaleBatchAsync"] =
            "reads edit versions and writes nothing; it releases the lock without committing",
        ["Db/Repositories/TransactionsRepository.cs:SetReconStatusAsync"] = Guarded,
        ["Db/Repositories/TransactionsRepository.cs:SetTransactionTagsAsync"] =
            "tags and their notes only; the lock orders its in-kind check against a convert",
        ["Ingest/IngestOrchestrator.cs:RunPullAsync"] = Guarded,
        ["Ingest/IngestOrchestrator.cs:SaveFileRunAsync"] = Guarded,
        ["Quotes/MarketSeries/MarketSeriesFetcher.cs:StoreAsync"] = "market series only",
    };

    internal static readonly Regex LockCall = new(@"\bBeginLedgerWriteAsync\(", RegexOptions.Compiled);
    internal static readonly Regex GuardCall = new(@"\bBeginBalanceGuardAsync\(", RegexOptions.Compiled);

    [Fact]
    public void Every_site_that_takes_the_ledger_write_lock_is_guarded_or_exempt_with_a_reason()
    {
        var found = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var file in SourceFiles())
        {
            var text = File.ReadAllText(file.Path);
            foreach (var group in Members(text).GroupBy(m => m.Name))
            {
                var sites = group.SelectMany(m => LockCall.Matches(m.Text).Select(x => (Member: m, x.Index))
                        .Where(s => !IsDeclarationOrComment(s.Member.Text, s.Index)))
                    .ToList();
                for (var k = 0; k < sites.Count; k++)
                {
                    var (member, at) = sites[k];
                    var end = k + 1 < sites.Count && sites[k + 1].Member == member ? sites[k + 1].Index : member.Text.Length;
                    var key = $"{file.Relative}:{group.Key}{(sites.Count > 1 ? $"#{k + 1}" : "")}";
                    found[key] = GuardCall.IsMatch(member.Text[at..end]);
                }
            }
        }

        Assert.True(found.Count >= 45, $"The scan found {found.Count} lock sites; it has stopped matching.");
        AssertListed(found.Keys, LockSites.Keys, "take the ledger write lock");
        var wrong = found.Where(f => f.Value != (LockSites[f.Key] == Guarded))
            .Select(f => $"{f.Key}: listed {(LockSites[f.Key] == Guarded ? "guarded" : "exempt")}, but it "
                + (f.Value ? "opens a guard" : "opens none"))
            .ToList();
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    // ---- (b) Every set-based statement on the transaction tables ---------------------------

    /// <summary>Each member with an ExecuteUpdate or ExecuteDelete on a transaction's legs,
    /// header or cleared status, or on a query the scan cannot type: guarded, or exempt
    /// because what it sets is no frame field (ADR-0119: a leg's header, account, posting,
    /// amount, security and shares; a header's date, hidden, merged and pending flags; a
    /// cleared status).</summary>
    private static readonly Dictionary<string, string> SetStatements = new(StringComparer.Ordinal)
    {
        ["Db/Repositories/AccountsRepository.cs:MergeCategoryAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkApproveAsync"] =
            "a header's review flag, which is no frame field",
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkDeleteAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkMoveAccountAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkSetReconStatusAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkUnhideAsync"] = Guarded,
        ["Db/Repositories/BulkTransactionsRepository.cs:ClearInvestmentEventAsync"] =
            "a header's action and its legs' posting roles, neither a frame field",
        ["Db/Repositories/SecuritiesRepository.cs:MergeSecuritiesAsync"] = Guarded,
        ["Db/Repositories/LedgerConsistencyRepository.StrayClearedMarks.cs:RepairStrayClearedMarksAsync"] = Guarded,
        ["Db/TransactionBackgroundBumps.cs:BumpAsync"] =
            "the headers' edit version only (ADR-0125 D6), which is no frame field; its callers hold the guard of the write it follows",
        ["Snapshots/LedgerSnapshotsRepository.cs:RestoreAsync"] =
            "the restored headers' edit version only (ADR-0125), which is no frame field; the restore's own digest comparison guards the rest",
    };

    internal static readonly Regex SetCall = new(@"\bExecute(Update|Delete)Async\(", RegexOptions.Compiled);
    private static readonly HashSet<string> FrameTables = new(StringComparer.Ordinal) { "TxnLegs", "TxnHeaders", "TxnLegRecon" };

    [Fact]
    public void Every_set_based_statement_on_a_transaction_is_guarded_or_sets_no_frame_field()
    {
        var dbSets = typeof(AppDbContext)
            .GetProperties(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
            .Where(p => p.PropertyType.IsGenericType && p.PropertyType.GetGenericTypeDefinition() == typeof(DbSet<>))
            .Select(p => p.Name)
            .ToHashSet(StringComparer.Ordinal);
        Assert.True(dbSets.Count >= 40, $"AppDbContext maps {dbSets.Count} sets; the reflection has stopped matching.");

        var found = new Dictionary<string, bool>(StringComparer.Ordinal);
        var typed = 0;
        foreach (var file in SourceFiles())
        {
            var text = File.ReadAllText(file.Path);
            foreach (var member in Members(text))
            {
                foreach (Match call in SetCall.Matches(member.Text))
                {
                    if (IsDeclarationOrComment(member.Text, call.Index)) continue;
                    var set = Receiver(member.Text, call.Index, dbSets);
                    if (set is not null && !FrameTables.Contains(set)) { typed++; continue; }
                    found[$"{file.Relative}:{member.Name}"] = GuardCall.IsMatch(member.Text);
                }
            }
        }

        Assert.True(typed >= 100, $"The scan typed {typed} statements on other tables; it has stopped matching.");
        Assert.True(found.Count >= 7, $"The scan found {found.Count} members; it has stopped matching.");
        var exemptUntyped = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["Db/AnnotationWriter.cs:FollowRepointAsync"] = "a header's originating account, not a frame field",
            ["Db/Repositories/McpAuditRepository.cs:ClearAsync"] = "connected-app audit rows",
            ["Quotes/QuoteCurrencyConfirmation.cs:ConfirmAsync"] = "security prices' currency stamp",
            ["Backup/RestoreReset.cs:ApplyAsync"] = "OAuth tokens and authorizations",
        };
        var listed = SetStatements.Concat(exemptUntyped).ToDictionary(p => p.Key, p => p.Value, StringComparer.Ordinal);
        AssertListed(found.Keys, listed.Keys, "run a set-based statement on a transaction table or an untyped query");
        var wrong = found.Where(f => f.Value != (listed[f.Key] == Guarded))
            .Select(f => $"{f.Key}: listed {(listed[f.Key] == Guarded ? "guarded" : "exempt")}, but it "
                + (f.Value ? "opens a guard" : "opens none"))
            .ToList();
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    /// <summary>A selection's statements: they are keyed by rows the member read, so the
    /// guard compares every day of every account those rows are on.</summary>
    private static readonly Regex DeclaresWholeAccounts = new(@"\bBalanceEffect\.WholeAccounts\b", RegexOptions.Compiled);

    /// <summary>Each guarded member with a set-based statement on a frame field, and the
    /// declaration whose comparison covers every row the statement can reach. A set-based
    /// statement reaches no interceptor, so nothing records what it touched: the guard's
    /// comparison is the only runtime check on it (ADR-0119 D3). Keyed by a selection, it
    /// declares <c>BalanceEffect.WholeAccounts</c>, so a row it reached past the selection, on
    /// any day of those accounts, moves a figure the guard compares (the owner's decision,
    /// 2026-12-02, at the cost <c>BalanceGuardCostTests</c> times). Keyed by a whole account or
    /// security, its declaration already reads every row of it. Run inside a caller's guard,
    /// the member's own guard joins it and does nothing (<c>BalanceGuardHandle.Joined</c>), so
    /// the caller's declaration is the one in force: <see cref="GuardedCallers"/>.</summary>
    private static readonly Dictionary<string, (string Why, Regex Declares)> SetStatementScopes = new(StringComparer.Ordinal)
    {
        ["Db/Repositories/AccountsRepository.cs:MergeCategoryAsync"] = (
            "keyed by the source account, every leg of which RepointAccount with no headers reads",
            new(@"\bBalanceEffect\.RepointAccount\(\s*\w+\s*,\s*\w+\s*\)")),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkDeleteAsync"] = ("keyed by a selection", DeclaresWholeAccounts),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkMoveAccountAsync"] = ("keyed by a selection", DeclaresWholeAccounts),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkSetReconStatusAsync"] = ("keyed by a selection", DeclaresWholeAccounts),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkUnhideAsync"] = ("keyed by a selection", DeclaresWholeAccounts),
        ["Db/Repositories/LedgerConsistencyRepository.StrayClearedMarks.cs:RepairStrayClearedMarksAsync"] =
            ("keyed by the rows the check lists", DeclaresWholeAccounts),
        ["Db/Repositories/SecuritiesRepository.cs:MergeSecuritiesAsync"] = (
            "keyed by the source security, every leg of which RepointSecurity reads",
            new(@"\bBalanceEffect\.RepointSecurity\(")),
    };

    /// <summary>Each member that calls a member of <see cref="SetStatementScopes"/> after it
    /// opens a guard, with the member it calls: its guard is the one in force over the
    /// callee's statements, so it declares the callee's scope.</summary>
    private static readonly Dictionary<string, string> GuardedCallers = new(StringComparer.Ordinal)
    {
        ["Db/Repositories/BulkTransactionsRepository.cs:UndoImportAsync"] =
            "Db/Repositories/BulkTransactionsRepository.cs:BulkDeleteAsync",
    };

    [Fact]
    public void Every_guarded_set_based_statement_is_compared_wherever_it_can_reach()
    {
        // The guarded members are the set-based scan's (b), which holds its list to the source.
        var guarded = SetStatements.Where(s => s.Value == Guarded).Select(s => s.Key).ToList();
        Assert.True(guarded.Count >= 7, $"{guarded.Count} guarded set-based members; the list has lost its writers.");
        AssertListed(guarded, SetStatementScopes.Keys, "are guarded members with a set-based statement on a frame field");

        // Every member that opens a guard and calls one of them.
        var calls = new List<(Regex Call, string Callee)>();
        foreach (var key in SetStatementScopes.Keys)
        {
            var name = key[(key.LastIndexOf(':') + 1)..];
            calls.Add((new Regex(@"\b" + name + @"\("), key));
        }
        var callers = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var file in SourceFiles())
        {
            foreach (var member in Members(File.ReadAllText(file.Path)))
            {
                // A call after the member opens a guard runs inside it; one before (another
                // branch, its own transaction) does not.
                var code = StripComments(member.Text);
                var opened = GuardCall.Match(code);
                if (!opened.Success) continue;
                foreach (var (call, callee) in calls)
                {
                    if (callee.EndsWith($":{member.Name}", StringComparison.Ordinal)) continue;
                    if (call.Matches(code).Any(m => m.Index > opened.Index)) callers[$"{file.Relative}:{member.Name}"] = callee;
                }
            }
        }
        AssertListed(callers.Keys, GuardedCallers.Keys, "open a guard and call a set-based writer inside it");
        var wrong = callers.Where(c => GuardedCallers[c.Key] != c.Value)
            .Select(c => $"{c.Key}: listed as calling {GuardedCallers[c.Key]}, but it calls {c.Value}")
            .ToList();

        var texts = SourceFiles().ToDictionary(f => f.Relative, f => File.ReadAllText(f.Path), StringComparer.Ordinal);
        var held = SetStatementScopes
            .Select(s => (Key: s.Key, s.Value.Why, s.Value.Declares))
            .Concat(GuardedCallers.Select(c => (Key: c.Key, Why: $"its guard is the one {c.Value} joins", SetStatementScopes[c.Value].Declares)));
        foreach (var (key, why, declares) in held)
        {
            var at = key.LastIndexOf(':');
            var (file, name) = (key[..at], key[(at + 1)..]);
            var members = Members(texts[file]).Where(m => m.Name == name).ToList();
            Assert.True(members.Count > 0, $"{key} is listed and not found.");
            if (!members.Any(m => declares.IsMatch(GuardDeclaration(m.Text))))
                wrong.Add($"{key}: {why}, but its guard does not declare {declares}");
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    /// <summary>A member's text with its comments removed.</summary>
    internal static string StripComments(string text) =>
        Regex.Replace(Regex.Replace(text, @"/\*.*?\*/", "", RegexOptions.Singleline), @"//[^\r\n]*", "");

    /// <summary>What a member's guards declare: each <c>BeginBalanceGuardAsync</c> call's
    /// statement, and the assignment of each variable it passes, comments removed.</summary>
    private static string GuardDeclaration(string member)
    {
        var code = StripComments(member);
        var parts = new List<string>();
        foreach (Match call in GuardCall.Matches(code))
        {
            var end = code.IndexOf(';', call.Index);
            var statement = code[call.Index..(end < 0 ? code.Length : end)];
            parts.Add(statement);
            foreach (Match arg in Regex.Matches(statement, @"[(,]\s*(\w+)\s*(?=[,)])"))
            {
                var assigned = Regex.Match(code, $@"\b{arg.Groups[1].Value}\s*=(?!=)[^;]*;");
                if (assigned.Success) parts.Add(assigned.Value);
            }
        }
        return string.Join("\n", parts);
    }

    // ---- (c) Every removal of a transaction declares its merged rows -----------------------

    /// <summary>Each member that removes headers, tracked or set-based: its declaration
    /// names the rows merged into them (<c>BalanceEffect.Losers</c>), which come back when a
    /// winner goes, or it says why none can be merged into what it removes.</summary>
    private static readonly Dictionary<string, string> HeaderRemovals = new(StringComparer.Ordinal)
    {
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkDeleteAsync"] = Guarded,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:DeleteAsync"] = Guarded,
        ["Db/Repositories/TransactionsRepository.cs:DeleteAsync"] = Guarded,
        ["Db/Repositories/InvestmentTransactionsRepository.InKind.cs:UndoConversionAsync"] =
            "it removes a conversion's transfer and corrections, which no merge folds a row into (InKindLinks)",
    };

    private static readonly Regex HeaderRemoval =
        new(@"\bTxnHeaders\s*\.\s*Remove(Range)?\(|\bExecuteDeleteAsync\(", RegexOptions.Compiled);

    [Fact]
    public void Every_removal_of_a_transaction_declares_the_rows_merged_into_it()
    {
        var found = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var file in SourceFiles())
        {
            var text = File.ReadAllText(file.Path);
            foreach (var member in Members(text))
            {
                var removes = HeaderRemoval.Matches(member.Text)
                    .Where(m => !IsDeclarationOrComment(member.Text, m.Index))
                    .Any(m => m.Value.StartsWith("TxnHeaders", StringComparison.Ordinal)
                              || StatementMentions(member.Text, m.Index, "TxnHeaders") || DeletesQueryOfHeaders(member.Text, m.Index));
                if (removes) found[$"{file.Relative}:{member.Name}"] = member.Text.Contains("BalanceEffect.Losers(", StringComparison.Ordinal);
            }
        }

        Assert.True(found.Count >= 4, $"The scan found {found.Count} removals; it has stopped matching.");
        AssertListed(found.Keys, HeaderRemovals.Keys, "remove transactions");
        var wrong = found.Where(f => f.Value != (HeaderRemovals[f.Key] == Guarded))
            .Select(f => $"{f.Key}: listed {(HeaderRemovals[f.Key] == Guarded ? "as declaring Losers" : "exempt")}, but it "
                + (f.Value ? "declares them" : "does not"))
            .ToList();
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    // ---- The writers, the test-only declaration and the backstop ---------------------------

    [Fact]
    public void Every_writer_is_reached_from_the_app_and_the_unchecked_declaration_only_from_tests()
    {
        var app = SourceFiles().ToDictionary(f => f.Relative, f => File.ReadAllText(f.Path), StringComparer.Ordinal);
        var used = app.Values.SelectMany(t => Regex.Matches(t, @"BalanceWriter\.(\w+)").Select(m => m.Groups[1].Value)).ToHashSet();
        var writers = Enum.GetNames<BalanceWriter>().Where(w => w != nameof(BalanceWriter.Fixture)).ToList();
        Assert.True(writers.Count >= 20, $"{writers.Count} writers; the enum has lost its writers.");
        var unused = writers.Where(w => !used.Contains(w)).ToList();
        Assert.True(unused.Count == 0, "Writers the app never opens a guard for (stale, or the writer skips its guard): "
            + string.Join(", ", unused));
        Assert.DoesNotContain(nameof(BalanceWriter.Fixture), used);

        var uncheckedUses = app.Where(f => f.Key != "Db/Guard/BalanceEffect.cs"
            && Regex.IsMatch(f.Value, @"\bUnchecked\(")).Select(f => f.Key).ToList();
        Assert.True(uncheckedUses.Count == 0, "The app declares an unchecked write (tests only): " + string.Join(", ", uncheckedUses));
        var backstop = app.Where(f => f.Key != "Db/Guard/BalanceGuard.cs"
            && f.Value.Contains("BalanceGuardBackstop", StringComparison.Ordinal)).Select(f => f.Key).ToList();
        Assert.True(backstop.Count == 0, "The app reads the tests' backstop outside the guard: " + string.Join(", ", backstop));
    }

    [Fact]
    public void Every_writer_is_named_by_a_test_that_asserts_its_balance_effect()
    {
        var tests = Directory.EnumerateFiles(Path.Combine(RepoRoot(), "tests", "Api.Tests"), "*.cs", SearchOption.AllDirectories)
            .Where(p => !IsBuildOutput(p))
            .Select(File.ReadAllText);
        var named = tests
            // The Transfer lots health assertion asserts the writer's balance effect as well.
            .SelectMany(t => Regex.Matches(t, @"(?:AssertBalanceEffectAsync|AssertTransferLotsHealthyAsync)\([^;]*?BalanceWriter\.(\w+)", RegexOptions.Singleline))
            .Select(m => m.Groups[1].Value)
            .ToHashSet(StringComparer.Ordinal);
        var writers = Enum.GetNames<BalanceWriter>().Where(w => w != nameof(BalanceWriter.Fixture)).ToList();
        var missing = writers.Where(w => !named.Contains(w)).ToList();
        Assert.True(missing.Count == 0,
            "Writers no AssertBalanceEffectAsync test names, so no test holds them to the whole ledger: " + string.Join(", ", missing));
    }

    // ---- (g) The investment action table covers every action -------------------------------

    [Fact]
    public void The_investment_edits_rule_holds_a_row_for_every_action()
    {
        var actions = typeof(LedgerActions).GetFields(BindingFlags.Public | BindingFlags.Static)
            .Where(f => f.IsLiteral && f.FieldType == typeof(string))
            .Select(f => (string)f.GetRawConstantValue()!)
            .ToHashSet(StringComparer.Ordinal);
        Assert.True(actions.Count >= 10, $"{actions.Count} actions; the reflection has stopped matching.");
        Assert.Equal(actions.Order(StringComparer.Ordinal), InvestmentPatchRule.Actions.Order(StringComparer.Ordinal));
    }

    // ---- The balances repair writes running balances only ----------------------------------

    [Fact]
    public void The_balances_repair_writes_no_leg_header_or_cleared_status()
    {
        // It runs account by account, outside one transaction, so no runtime guard can hold
        // it; this and the zero-change test do (ADR-0119). Its one write is the mapped
        // recompute_balances_for_account, which the SQL catalog holds to running balances.
        var text = File.ReadAllText(Path.Combine(RepoRoot(), "src", "Api", "Db", "Repositories", "RegisterRepository.cs"));
        var member = Assert.Single(Members(text), m => m.Name == "VerifyAndHealBalancesAsync");
        foreach (var write in new[] { "SaveChanges", "ExecuteUpdate", "ExecuteDelete" })
            Assert.False(member.Text.Contains(write, StringComparison.Ordinal), $"The balances repair calls {write}.");
        var tracked = Regex.Match(member.Text, @"_db\.\w+\.(Add|AddRange|Remove|RemoveRange|Update|Attach)\(");
        Assert.False(tracked.Success, $"The balances repair tracks a write: {tracked.Value}");
        var calls = Regex.Matches(member.Text, @"_db\.(\w+)\(").Select(m => m.Groups[1].Value).Distinct().ToList();
        Assert.Equal(["RecomputeBalancesForAccount"], calls);
    }

    // ---- The scan ----------------------------------------------------------------------------

    internal sealed record Member(string Name, string Text);

    private static readonly Regex Signature = new(
        @"^    (?:public|private|internal|protected)[^=;{\r\n]*?\b(\w+)\s*(?:<[^>\r\n]*>)?\s*\(",
        RegexOptions.Compiled | RegexOptions.Multiline);

    /// <summary>The members of a file's top-level types, each from its signature to the next.</summary>
    internal static List<Member> Members(string text)
    {
        var starts = Signature.Matches(text).ToList();
        return [.. starts.Select((m, i) => new Member(
            m.Groups[1].Value,
            text[m.Index..(i + 1 < starts.Count ? starts[i + 1].Index : text.Length)]))];
    }

    /// <summary>The call at <paramref name="at"/> sits on a comment line or is a declaration.</summary>
    internal static bool IsDeclarationOrComment(string text, int at)
    {
        var lineStart = text.LastIndexOf('\n', Math.Max(0, at - 1)) + 1;
        var line = text[lineStart..at].TrimStart();
        return line.StartsWith("//", StringComparison.Ordinal) || line.StartsWith("///", StringComparison.Ordinal)
            || line.StartsWith('*') || Regex.IsMatch(line, @"\b(static|Task<\w+>)\s+\w*$");
    }

    /// <summary>The statement holding the call at <paramref name="at"/>: from the end of the
    /// previous statement or block.</summary>
    internal static string Statement(string text, int at)
    {
        var start = new[] { text.LastIndexOf(';', at), text.LastIndexOf('{', at), text.LastIndexOf('}', at) }.Max() + 1;
        return text[start..at];
    }

    /// <summary>The first mapped set the call's statement reads from, or null when the
    /// statement starts from a variable the scan cannot type.</summary>
    internal static string? Receiver(string text, int at, IReadOnlySet<string> dbSets) =>
        Regex.Matches(Statement(text, at), @"\.\s*(\w+)\b").Select(m => m.Groups[1].Value).FirstOrDefault(dbSets.Contains);

    private static bool StatementMentions(string text, int at, string set) =>
        Regex.IsMatch(Statement(text, at), $@"\.\s*{set}\b");

    /// <summary>A set-based delete through a variable a statement of the member built from
    /// the headers (<c>var doomed = _db.TxnHeaders.Where(...)</c>).</summary>
    private static bool DeletesQueryOfHeaders(string text, int at)
    {
        var variable = Regex.Match(Statement(text, at), @"await\s+(\w+)\s*\.?\s*$|=\s*await\s+(\w+)\s*$|await\s+(\w+)\s*$");
        var name = new[] { variable.Groups[1].Value, variable.Groups[2].Value, variable.Groups[3].Value }.FirstOrDefault(v => v.Length > 0);
        return name is not null && Regex.IsMatch(text, $@"\b{name}\s*=\s*_db\.TxnHeaders\b");
    }

    internal static void AssertListed(IEnumerable<string> found, IEnumerable<string> listed, string what)
    {
        var foundSet = found.ToHashSet(StringComparer.Ordinal);
        var listedSet = listed.ToHashSet(StringComparer.Ordinal);
        var unlisted = foundSet.Except(listedSet).Order(StringComparer.Ordinal).ToList();
        var stale = listedSet.Except(foundSet).Order(StringComparer.Ordinal).ToList();
        Assert.True(unlisted.Count == 0 && stale.Count == 0,
            (unlisted.Count == 0 ? "" : $"These {what} and are not listed:\n  " + string.Join("\n  ", unlisted) + "\n")
            + (stale.Count == 0 ? "" : $"Listed, but no longer found:\n  " + string.Join("\n  ", stale)));
    }

    internal static IEnumerable<(string Path, string Relative)> SourceFiles()
    {
        var api = Path.Combine(RepoRoot(), "src", "Api");
        return Directory.EnumerateFiles(api, "*.cs", SearchOption.AllDirectories)
            .Where(p => !IsBuildOutput(p))
            .Select(p => (p, Path.GetRelativePath(api, p).Replace('\\', '/')))
            .OrderBy(f => f.Item2, StringComparer.Ordinal);
    }

    internal static bool IsBuildOutput(string path) =>
        path.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar).Any(s => s is "bin" or "obj");

    internal static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Dockerfile"))
                && Directory.Exists(Path.Combine(dir.FullName, "src", "Api")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException($"Could not find the repository root walking up from {AppContext.BaseDirectory}.");
    }
}
