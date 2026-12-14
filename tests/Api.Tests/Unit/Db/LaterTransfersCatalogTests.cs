using System.Reflection;
using System.Text.RegularExpressions;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db;

using static Coffer.Api.Tests.Unit.Db.BalanceGuardCatalogTests;

namespace Coffer.Api.Tests.Unit.Db;

/// <summary>
/// The later transfers' catalog (ADR-0119 D13, FU-114): every writer that can change what a
/// holdings position's walk reads takes the one shared step (<see cref="LaterTransfers"/>),
/// or says why it needs none. Read from the app's source, failing closed both ways, with a
/// floor on what the scan finds, as the balance guard's catalog is.
/// </summary>
/// <remarks>
/// <para><b>What the walk reads</b> (migrations 309, 312): a leg's account, security, shares,
/// amount, role and carried lot; a header's instant, action, hidden and merged flags; a
/// brokerage's trade-commission flag; a holdings account's currency, which the Transfer lots
/// rule reads; a security's splits. The universe is every member that takes the ledger write
/// lock, every member with a set-based statement on the legs, headers or accounts, every
/// member that inserts or removes a leg, removes a header, sets one of those fields by
/// <c>SetProperty</c> or a tracked assignment, or writes a split.</para>
/// <para><b>Proofs.</b> An exempt member that writes a walk field names a test that runs it on
/// a ledger with a transfer and reads the Transfer lots finding; a member that takes the step
/// names health tests of its own, which no other member names, each asserting one of its
/// writers; and every guard of a stepped member declares the set, unless the entry says why
/// that write changes no position.</para>
/// <para><b>Steps</b> means: <c>LaterTransfers.FindAsync</c> before the guard that declares
/// the set's <c>.Effect</c>, and <c>.ReplanAsync(</c> after that guard opens and before its
/// <c>VerifyAsync</c>, with no write between the step and the verify. A writer that declares
/// the set and skips the step is refused by the guard itself; a writer the scan misses, on
/// any test ledger with a transfer, by the tests' backstop
/// (<c>BalanceGuardBackstop.TransferLotsUnchanged</c>).</para>
/// </remarks>
public sealed class LaterTransfersCatalogTests
{
    /// <summary>A member's entry: it takes the step under these writers' guards, held to it
    /// by the named health tests (<c>Class.Method</c>), each its own; or it is exempt for a
    /// reason, with the test (<c>Class.Method</c>) that proves the reason where it writes a
    /// walk field.</summary>
    private sealed record Entry(string[] Writers, string[] Tests, string? Reason, string? Proof, string[] Callers, bool OtherRows)
    {
        public bool IsStep => Writers.Length > 0;

        /// <summary>A guard of a stepped member that declares no later transfers, and why it
        /// needs none. Null: every guard of the member declares the set.</summary>
        public string? UnsteppedGuards { get; init; }
    }

    /// <summary>Takes the step under <paramref name="writers"/>' guards; each of
    /// <paramref name="tests"/> runs the member on a ledger with a chain and leaves Transfer
    /// lots healthy, and no other member names them.</summary>
    private static Entry Steps(string[] writers, params string[] tests) => new(writers, tests, null, null, [], false);

    /// <summary>Exempt, though it writes a walk field: the reason, and the test that holds it
    /// to that reason on a ledger with a transfer of shares.</summary>
    private static Entry Exempt(string reason, string proof) => new([], [], reason, proof, [], false);

    /// <summary>Exempt: it takes the ledger write lock and writes no walk field, which the
    /// scan checks.</summary>
    private static Entry NotAnInput(string reason) => new([], [], reason, null, [], false);

    /// <summary>Exempt: the field it sets is a column of the same name on another table, or a
    /// template's, which no walk reads.</summary>
    private static Entry OtherRows(string reason) => new([], [], reason, null, [], true);

    /// <summary>A step of the members named, which hold it: called from nowhere else.</summary>
    private static Entry HelperOf(params string[] callers) => new([], [], "a step of " + string.Join(", ", callers), null, callers, true);

    private const string BankShape =
        "bank-shaped rows only: an actioned row is refused, and a row with no action holds no shares and no fee role";

    private const string Templates = "a reminder's template rows, which no walk reads (live_txn_headers)";

    private const string AccountRow = "an account's own columns, none of which the walk or the Transfer lots rule reads";

    private const string Exempts = "LaterTransfersExemptWritersTests.";
    private const string Health = "LaterTransfersWritersTests.";

    private const string Inv = "Db/Repositories/InvestmentTransactionsRepository.cs:";
    private const string Bank = "Db/Repositories/TransactionsRepository.cs:";
    private const string Reminders = "Db/Repositories/RemindersRepository.cs:";

    private static readonly Dictionary<string, Entry> WalkWriters = new(StringComparer.Ordinal)
    {
        // ---- Exempt, with the reason and its proof ------------------------------------
        ["Db/Repositories/AccountsRepository.cs:MergeCategoryAsync"] = Exempt(
            "repoints category legs: a fee leg keeps its role and amount, and the walk finds it by its header, never its account",
            Exempts + "A_category_merge_of_a_fee_folded_into_basis_leaves_a_later_transfer_as_it_is"),
        ["Snapshots/LedgerSnapshotsRepository.cs:RestoreAsync"] = Exempt(
            "a restore puts every walk field back as captured and sets only the restored headers' edit version, which no walk reads",
            Exempts + "A_snapshot_restore_raises_the_versions_and_leaves_a_later_transfer_as_it_is"),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkMoveAccountAsync"] = Exempt(
            "a selection holding an actioned row is refused (read-only on a category's register, refused on a brokerage's), so it "
            + "moves no leg of shares and no trade's fee; a cash-only transfer it converts has no leg of shares",
            Exempts + "A_bulk_move_of_a_trade_is_refused_from_every_register_and_leaves_a_later_transfer_as_it_is"),
        ["Db/Repositories/HoldingsAccountCurrency.cs:AlignAsync"] = HelperOf(
            "Db/Repositories/AccountsRepository.cs:UpdateAsync",
            "Db/Repositories/LedgerConsistencyRepository.cs:RepairHoldingsCurrencyAsync"),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkApproveAsync"] = Exempt(
            "a header's review flag only, which no walk reads",
            Exempts + "A_bulk_approve_of_a_buy_before_a_transfer_leaves_its_lots_as_they_are"),
        [Bank + "CreateAsync"] = Exempt(BankShape, Exempts + "Bank_shaped_rows_on_a_brokerage_before_a_transfer_leave_its_lots_as_they_are"),
        [Reminders + "FireAsync"] = Exempt(BankShape + " (an investment reminder fires through FireInvestmentAsync)",
            Exempts + "The_plain_reminder_fire_refuses_an_investment_template_and_leaves_a_later_transfer_as_it_is"),
        ["Ingest/IngestOrchestrator.cs:SaveFileRunAsync"] = Exempt("bank-shaped inserts: an import writes no action and no shares",
            Exempts + "Bank_shaped_rows_on_a_brokerage_before_a_transfer_leave_its_lots_as_they_are"),
        ["Ingest/IngestOrchestrator.cs:RunPullAsync"] = Exempt(
            "bank-shaped inserts, and a promotion that flips is_pending, which the walk does not read; a promoted row with a "
            + "holdings leg keeps every amount, which the guard holds it to (PromoteRule)",
            Exempts + "A_pull_that_clears_a_pending_row_edited_into_a_buy_before_a_transfer_leaves_its_lots_as_they_are"),
        ["Ingest/IngestOrchestrator.cs:PromoteClearedAsync"] = HelperOf("Ingest/IngestOrchestrator.cs:RunPullAsync"),
        ["Ingest/IngestOrchestrator.cs:AddIngestedLegsAsync"] = HelperOf(
            "Ingest/IngestOrchestrator.cs:RunPullAsync", "Ingest/IngestOrchestrator.cs:SaveFileRunAsync"),
        ["Db/Repositories/BulkTransactionsRepository.cs:ClearInvestmentEventAsync"] =
            HelperOf("Db/Repositories/BulkTransactionsRepository.cs:BulkMoveAccountAsync"),

        // ---- Steps of a listed writer --------------------------------------------------
        [Inv + "SetPostedAtAsync"] = HelperOf(Inv + "PatchCoreAsync"),
        [Inv + "StampCarriedLots"] = HelperOf(Inv + "CreateAsync", Inv + "PatchCoreAsync"),
        [Bank + "AddPostingLegs"] = HelperOf(Bank + "CreateAsync", Bank + "ApplyPostingsReshapeAsync"),
        [Bank + "ApplyHeaderFieldsAsync"] = HelperOf(Bank + "PatchCoreAsync"),
        [Bank + "ApplyPostingsReshapeAsync"] = HelperOf(Bank + "PatchCoreAsync"),
        [Bank + "SetPostedAtAsync"] = HelperOf(Bank + "PatchCoreAsync"),

        // ---- Not a walk input -----------------------------------------------------------
        [Bank + "RecategorizeAsync"] = NotAnInput("a bank row's category, through the bank edit, never a merge"),
        [Bank + "RecategorizeSplitPostingsAsync"] = NotAnInput("a bank split's categories, through the bank edit, never a merge"),
        [Bank + "RefuseStaleBatchAsync"] = NotAnInput("reads edit versions and writes nothing"),
        [Inv + "ApproveAsync"] = NotAnInput("a header's review flag and edit version only"),
        [Bank + "SetReconStatusAsync"] = NotAnInput("reconciliation rows only"),
        [Bank + "SetTransactionTagsAsync"] = NotAnInput("tags and their notes only"),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkSetReconStatusAsync"] = NotAnInput("reconciliation rows only"),
        ["Db/Repositories/LedgerConsistencyRepository.StrayClearedMarks.cs:RepairStrayClearedMarksAsync"] =
            NotAnInput("reconciliation rows only"),
        [Reminders + "FireBankAsync"] = NotAnInput(BankShape),
        [Reminders + "CreateBankAsync"] = NotAnInput(Templates),
        [Reminders + "CreateManagedLoanReminderAsync"] = NotAnInput(Templates),
        ["Db/Repositories/FeedConnectionsRepository.cs:DeleteAsync"] = NotAnInput("the connection row and accounts' references to it"),
        ["Db/Repositories/LedgersRepository.cs:DeleteAsync"] = NotAnInput("the whole ledger goes, its transfers with it"),
        ["Db/Repositories/LedgerConsistencyRepository.cs:RewriteCoreAsync"] = NotAnInput(
            "dispatches the repairs and writes only derived rows itself (the auto-post schedule, stored notes, trade prices, "
            + "posting counts); a repair that writes a walk input is a member of its own, held here on its own"),
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairStoredNotesAsync"] = NotAnInput(
            "the stored notes columns and the headers' edit version: no walk input"),
        ["Db/TransactionBackgroundBumps.cs:BumpAsync"] = OtherRows("the headers' edit version only, which no walk or the Transfer lots rule reads"),
        ["Db/Repositories/MarketSeriesRepository.cs:AddBenchmarkAsync"] = NotAnInput("market series only"),
        ["Db/Repositories/MarketSeriesRepository.cs:AddManualRateAsync"] = NotAnInput(
            "market series only: a rate prices a transfer across currencies when it is planned, and a stored plan is not re-priced"),
        ["Db/Repositories/MarketSeriesRepository.cs:RemoveBenchmarkAsync"] = NotAnInput("market series only"),
        ["Quotes/MarketSeries/MarketSeriesFetcher.cs:StoreAsync"] = NotAnInput("market series only"),
        ["Db/Repositories/TagsRepository.cs:CleanupUnusedAsync"] = NotAnInput("tags and their links only"),
        ["Db/Repositories/TagsRepository.cs:DeleteAsync"] = NotAnInput("tags and their links only"),
        ["Db/Repositories/TagsRepository.cs:CreateAsync"] = NotAnInput("tags only"),
        ["Db/Repositories/TagsRepository.cs:PatchAsync"] = NotAnInput("tags only"),
        ["Db/Repositories/AccountsRepository.cs:CreateAsync"] = OtherRows(AccountRow),
        ["Db/Repositories/TagsRepository.cs:MergeAsync"] = NotAnInput("tags and their links only"),
        ["Db/Repositories/TradePriceRecomputeService.cs:ReseedAsync"] = NotAnInput("trade-derived security prices"),

        // ---- Another table's column of the same name, or a template's -------------------
        ["Db/Repositories/AccountsRepository.cs:BindFeedMappingAsync"] = OtherRows(AccountRow),
        ["Db/Repositories/AccountsRepository.cs:DeleteCategoryAsync"] = OtherRows(AccountRow),
        ["Db/Repositories/AccountsRepository.cs:RememberImportProviderAsync"] = OtherRows(AccountRow),
        ["Db/Repositories/AccountsRepository.cs:ReparentCategoryAsync"] = OtherRows(AccountRow),
        ["Db/Repositories/AccountsRepository.cs:SetIsActiveAsync"] = OtherRows(AccountRow),
        ["Db/Repositories/AccountsRepository.cs:SetSyncFromDateAsync"] = OtherRows(AccountRow),
        ["Db/Repositories/AccountsRepository.cs:UnbindFeedMappingAsync"] = OtherRows(AccountRow),
        ["Db/Repositories/AccountsRepository.cs:MergeBudgetTargetsAsync"] = OtherRows("budget targets' amounts"),
        ["Db/Repositories/BudgetTargetsRepository.cs:ApplyManyAsync"] = OtherRows("budget targets' amounts and currencies"),
        ["Db/Repositories/BudgetTargetsRepository.cs:SetAsync"] = OtherRows("budget targets' amounts and currencies"),
        ["Db/Repositories/BudgetTargetsRepository.cs:DeleteAsync"] = OtherRows("budget targets' amounts and currencies"),
        ["Db/Repositories/RemindersRepository.cs:SetActiveAsync"] = OtherRows("a series' active flag and edit version"),
        ["Db/Repositories/RemindersRepository.cs:SkipAsync"] = OtherRows("a series' skip rows, cursor and edit version: no leg, no lot"),
        ["Db/Repositories/RemindersRepository.cs:UnskipAsync"] = OtherRows("a series' skip rows, cursor and edit version: no leg, no lot"),
        ["Db/Repositories/SecuritiesRepository.cs:CreateAsync"] = OtherRows("a new security row, which no leg references yet"),
        ["Db/Repositories/SecuritiesRepository.cs:PatchAsync"] = OtherRows("a security's descriptive fields and edit version"),
        ["Db/Repositories/SecuritiesRepository.cs:ReplaceComponentsAsync"] = OtherRows("a security's classification components and edit version"),
        ["Db/Repositories/SecuritiesRepository.cs:DeletePriceAsync"] = OtherRows("price rows and the security's edit version"),
        ["Db/Repositories/SecuritiesRepository.cs:DeletePricesAsync"] = OtherRows("price rows and the security's edit version"),
        ["Db/Repositories/LedgersRepository.cs:SetReportingCurrencyAsync"] = OtherRows(
            "the ledger's reporting currency, which categories' rows take; the Transfer lots rule reads holdings accounts' only"),
        ["Db/Repositories/ProviderSecurityMappingsRepository.cs:UpsertAsync"] = OtherRows("provider security mappings"),
        ["Db/Repositories/ProviderSecurityMappingsRepository.cs:UpsertManyAsync"] = OtherRows("provider security mappings"),
        ["Db/Repositories/SecuritiesRepository.cs:AddPriceAsync"] = OtherRows("security prices"),
        ["Db/Repositories/SecuritiesRepository.cs:PatchPriceDetailedAsync"] = OtherRows("security prices"),
        ["Quotes/QuoteCurrencyConfirmation.cs:ConfirmAsync"] = OtherRows("security prices' quote currency"),
        ["Quotes/QuoteOrchestrator.cs:PersistAsync"] = OtherRows("security prices"),
        ["Provisioning/Demo/DemoBook.cs:DemoBook"] = OtherRows("the demo's Moneydance export file, written before any ledger row"),
        ["Provisioning/Demo/DemoExportGenerator.cs:WriteSecurities"] = OtherRows("the demo's Moneydance export file"),
        [Reminders + "CreateInvestmentAsync"] = OtherRows(Templates),
        [Reminders + "EditBankAsync"] = OtherRows(Templates),
        [Reminders + "EditInvestmentAsync"] = OtherRows(Templates),
        [Reminders + "AddBankTemplateLegs"] = OtherRows(Templates),
        [Reminders + "NewTemplateHeader"] = OtherRows(Templates),
        [Reminders + "ReplaceTemplateLegsAsync"] = OtherRows(Templates),

        // ---- The step -----------------------------------------------------------------
        ["Db/Repositories/AccountsRepository.cs:SetIsTradeCommissionAsync"] = Steps(["TradeCommission"],
            Health + "The_trade_commission_switch_re_plans_both_moves_onto_the_fee_it_counts"),
        ["Db/Repositories/AccountsRepository.cs:UpdateAsync"] = Steps(["AccountCurrency"],
            Health + "A_currency_edit_that_puts_a_move_in_one_currency_re_plans_both_moves"),
        ["Db/Repositories/BulkTransactionsRepository.BulkEdit.cs:BulkEditAsync"] = Steps(["BulkEdit"],
            Health + "A_bulk_date_edit_of_a_bank_row_on_a_brokerage_before_a_chain_leaves_both_moves_healthy"),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkDeleteAsync"] = Steps(["BulkDelete"],
            Health + "A_bulk_delete_of_the_lot_a_chain_takes_re_plans_both_moves"),
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkUnhideAsync"] = Steps(["BulkUnhide"],
            Health + "A_bulk_unhide_of_a_sale_before_a_chain_re_plans_both_moves"),
        ["Db/Repositories/BulkTransactionsRepository.cs:UndoImportAsync"] = Steps(["UndoImport"],
            Health + "An_undo_import_of_a_row_edited_into_a_sale_re_plans_both_moves"),
        ["Db/Repositories/InvestmentTransactionsRepository.InKind.cs:ConvertInKindTransferAsync"] = Steps(["InKindConvert"],
            Health + "An_in_kind_convert_re_plans_a_later_transfer_out_of_the_destination"),
        ["Db/Repositories/InvestmentTransactionsRepository.InKind.cs:UndoConversionAsync"] = Steps(["InKindUndo"],
            Health + "An_in_kind_undo_re_plans_a_later_transfer_out_of_the_destination"),
        ["Db/Repositories/InvestmentTransactionsRepository.cs:CreateAsync"] = Steps(["Create"],
            Health + "A_buy_before_a_chain_re_plans_both_moves"),
        ["Db/Repositories/InvestmentTransactionsRepository.cs:DeleteAsync"] = Steps(["InvestmentDelete"],
            Health + "A_delete_of_a_lot_before_a_chain_re_plans_both_moves"),
        ["Db/Repositories/InvestmentTransactionsRepository.cs:PatchCoreAsync"] = Steps(["InvestmentMerge", "InvestmentPatch"],
            Health + "An_investment_merge_that_moves_its_winner_before_a_chain_re_plans_both_moves",
            Health + "An_edit_of_the_lot_a_chain_takes_re_plans_both_moves"),
        ["Db/Repositories/InvestmentTransactionsRepository.cs:ReplanTransferSharesAsync"] = Steps(["TransferReplan"],
            Health + "A_transfer_re_planned_alone_re_plans_the_later_transfer_its_arrivals_change"),
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairCategoryAmountsAsync"] = Steps(["CategoryAmountsRepair"],
            Health + "The_category_amounts_repair_re_plans_both_moves_onto_the_fee_it_mirrors"),
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairHoldingsCurrencyAsync"] = Steps(["HoldingsCurrencyRepair"],
            Health + "The_holdings_currency_repair_re_plans_a_move_whose_brokerage_changed_currency_after_it_was_planned",
            Exempts + "The_holdings_currency_repair_brings_the_rule_into_line_with_the_plan_and_leaves_a_later_transfer_as_it_is"),
        ["Db/Repositories/RemindersRepository.cs:FireInvestmentAsync"] = Steps(["Create"],
            Health + "A_reminder_fired_as_a_buy_before_a_chain_re_plans_both_moves"),
        ["Db/Repositories/SecuritiesRepository.cs:MergeSecuritiesAsync"] = Steps(["MergeSecurities"],
            Health + "A_security_merge_that_brings_an_earlier_lot_into_a_chain_re_plans_both_moves"),
        ["Db/Repositories/TransactionsRepository.cs:DeleteAsync"] = Steps(["BankDelete"],
            Health + "A_bank_delete_of_a_winner_whose_merged_row_was_edited_into_a_sale_re_plans_both_moves"),
        ["Db/Repositories/TransactionsRepository.cs:PatchCoreAsync"] = Steps(["BankMerge"],
            Health + "A_bank_merge_into_an_investment_winner_before_a_chain_re_plans_both_moves"),
    };

    // ---- The scan -------------------------------------------------------------------------

    private static readonly Regex TrackedAssignment = new(
        @"\b(?!new\b)\w+\.(SecurityId|Quantity|Amount|AccountId|PostingRole|CarriedAcquiredAt|CarriedUnitCost|PostedAt|Action|IsHidden|IsMergedInto|IsTradeCommission|CurrencyCode|HoldingsAccountId)\s*=(?![=>])",
        RegexOptions.Compiled);

    private static readonly Regex SetPropertyOfField = new(
        @"SetProperty\(\s*\w+\s*=>\s*\w+\.(SecurityId|Quantity|Amount|AccountId|PostingRole|CarriedAcquiredAt|CarriedUnitCost|PostedAt|Action|IsHidden|IsMergedInto|IsTradeCommission|CurrencyCode|HoldingsAccountId)\b",
        RegexOptions.Compiled);

    private static readonly Regex Inserts = new(@"\bnew\s+TxnLegRow\b|\bTxnLegs\s*\.\s*Add(Range)?\(", RegexOptions.Compiled);
    private static readonly Regex RemovesHeaders = new(@"\bTxnHeaders\s*\.\s*Remove(Range)?\(", RegexOptions.Compiled);

    /// <summary>A tracked delete of a leg, through its set or the context's own
    /// <c>Remove</c>, which takes any row: the scan cannot type its argument, so every such
    /// call is a member to list.</summary>
    private static readonly Regex RemovesLegs = new(
        @"\bTxnLegs\s*\.\s*Remove(Range)?\(|\b(_db|db|context|_context)\s*\.\s*Remove(Range)?\(", RegexOptions.Compiled);
    private static readonly Regex Splits = new(@"\bSecuritySplits\b", RegexOptions.Compiled);
    private static readonly HashSet<string> WalkTables = new(StringComparer.Ordinal) { "TxnLegs", "TxnHeaders", "Accounts", "SecuritySplits" };

    private static readonly Regex Find = new(@"\bLaterTransfers\.FindAsync\(", RegexOptions.Compiled);
    private static readonly Regex Replan = new(@"\.ReplanAsync\(", RegexOptions.Compiled);
    private static readonly Regex Verify = new(@"\.VerifyAsync\(", RegexOptions.Compiled);
    private static readonly Regex WriteStatement = new(
        @"\bSaveChangesAsync\(|\bExecute(Update|Delete)Async\(|\bRecompute\w*\(|\bReseedAsync\(", RegexOptions.Compiled);

    /// <summary>Files whose assignments are to in-memory images, not to stored rows: the
    /// guard's working image and the step itself.</summary>
    private static readonly HashSet<string> InMemory = new(StringComparer.Ordinal)
    {
        "Db/Guard/BalanceEffect.cs", "Db/Guard/BalanceGuard.cs", "Db/Guard/Frame.cs", "Db/Guard/FrameReader.cs",
        "Db/Guard/BankRules.cs", "Db/Guard/InvestmentPatchRule.cs", "Db/Guard/PromoteRule.cs", "Db/Guard/LedgerDigest.cs",
        "Db/LaterTransfers.cs",
    };

    /// <summary>Why each member is in the universe: it takes the lock, and whether it writes
    /// a walk field.</summary>
    private sealed record Found(bool Locks, List<string> Writes);

    private static Dictionary<string, Found> Universe()
    {
        var dbSets = typeof(AppDbContext)
            .GetProperties(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
            .Where(p => p.PropertyType.IsGenericType && p.PropertyType.GetGenericTypeDefinition() == typeof(DbSet<>))
            .Select(p => p.Name)
            .ToHashSet(StringComparer.Ordinal);
        var found = new Dictionary<string, Found>(StringComparer.Ordinal);
        foreach (var file in SourceFiles())
        {
            var text = File.ReadAllText(file.Path);
            foreach (var member in Members(text))
            {
                var code = StripComments(member.Text);
                var writes = new List<string>();
                if (!InMemory.Contains(file.Relative))
                {
                    writes.AddRange(TrackedAssignment.Matches(code).Select(m => $"sets {m.Groups[1].Value}"));
                    writes.AddRange(SetPropertyOfField.Matches(code).Select(m => $"SetProperty {m.Groups[1].Value}"));
                    if (Inserts.IsMatch(code)) writes.Add("inserts a leg");
                    if (RemovesHeaders.IsMatch(code)) writes.Add("removes a header");
                    if (RemovesLegs.IsMatch(code)) writes.Add("removes a leg");
                    if (Splits.IsMatch(code)) writes.Add("security splits");
                    foreach (Match call in SetCall.Matches(code))
                    {
                        var set = Receiver(code, call.Index, dbSets);
                        if (set is not null && WalkTables.Contains(set)) writes.Add($"set-based on {set}");
                    }
                }
                var locks = LockCall.Matches(member.Text).Any(m => !IsDeclarationOrComment(member.Text, m.Index));
                if (!locks && writes.Count == 0) continue;
                var key = $"{file.Relative}:{member.Name}";
                if (found.TryGetValue(key, out var was))
                    found[key] = new Found(was.Locks || locks, [.. was.Writes, .. writes]);
                else
                    found[key] = new Found(locks, writes);
            }
        }
        return found;
    }

    [Fact]
    public void Every_writer_of_a_walk_input_takes_the_later_transfers_step_or_says_why_not()
    {
        var found = Universe();
        Assert.True(found.Count >= 60, $"The scan found {found.Count} members; it has stopped matching.");
        Assert.True(found.Values.Count(f => f.Writes.Count > 0) >= 30,
            $"The scan found {found.Values.Count(f => f.Writes.Count > 0)} members writing a walk field; it has stopped matching.");
        var unlisted = found.Where(f => !WalkWriters.ContainsKey(f.Key))
            .Select(f => $"{f.Key} ({(f.Value.Locks ? "takes the lock" : "no lock")}"
                + (f.Value.Writes.Count == 0 ? ")" : $"; {string.Join(", ", f.Value.Writes.Distinct())})"))
            .Order(StringComparer.Ordinal)
            .ToList();
        Assert.True(unlisted.Count == 0, "These take the ledger write lock or write a walk input, and are not listed:\n  "
            + string.Join("\n  ", unlisted));
        AssertListed(found.Keys, WalkWriters.Keys, "take the ledger write lock or write a walk input");

        var wrong = new List<string>();
        foreach (var (key, entry) in WalkWriters)
        {
            var f = found[key];
            if (entry.IsStep || entry.OtherRows) continue;
            if (entry.Proof is null && f.Writes.Count > 0)
                wrong.Add($"{key}: listed as writing no walk input, but it {string.Join(", ", f.Writes.Distinct())}");
        }

        // A step of a listed writer is called from those writers and nowhere else: within its
        // file by its name, and from any other file through its type (a static helper's
        // <c>Type.Name(</c>, the type named as its file is).
        var files = SourceFiles().ToDictionary(x => x.Relative, x => File.ReadAllText(x.Path), StringComparer.Ordinal);
        foreach (var (key, entry) in WalkWriters.Where(w => w.Value.Callers.Length > 0))
        {
            var at = key.LastIndexOf(':');
            var (file, name) = (key[..at], key[(at + 1)..]);
            var call = new Regex(@"\b" + name + @"\s*\(");
            var type = Path.GetFileNameWithoutExtension(file).Split('.')[0];
            var typed = new Regex(@"\b" + type + @"\s*\.\s*" + name + @"\s*\(");
            var callers = new HashSet<string>(StringComparer.Ordinal);
            foreach (var member in Members(files[file]).Where(m => m.Name != name))
                if (call.IsMatch(StripComments(member.Text))) callers.Add($"{file}:{member.Name}");
            foreach (var (other, text) in files.Where(f => f.Key != file))
                foreach (var member in Members(text))
                    if (typed.IsMatch(StripComments(member.Text))) callers.Add($"{other}:{member.Name}");
            var stray = callers.Except(entry.Callers).Order(StringComparer.Ordinal).ToList();
            if (callers.Count == 0) wrong.Add($"{key}: listed as a step of {string.Join(", ", entry.Callers)}, and nothing calls it");
            if (stray.Count > 0) wrong.Add($"{key}: listed as a step of {string.Join(", ", entry.Callers)}, but {string.Join(", ", stray)} calls it");
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    [Fact]
    public void A_writer_that_takes_the_step_finds_its_set_before_its_guard_and_runs_it_before_the_guard_verifies()
    {
        var texts = SourceFiles().ToDictionary(f => f.Relative, f => File.ReadAllText(f.Path), StringComparer.Ordinal);
        var steps = WalkWriters.Where(w => w.Value.IsStep).ToList();
        Assert.True(steps.Count >= 16, $"{steps.Count} writers take the step; the list has lost its writers.");

        var wrong = new List<string>();
        foreach (var (key, entry) in steps)
        {
            var at = key.LastIndexOf(':');
            var (file, name) = (key[..at], key[(at + 1)..]);
            var members = Members(texts[file]).Where(m => m.Name == name).ToList();
            Assert.True(members.Count > 0, $"{key} is listed and not found.");
            var stepped = 0;
            var unstepped = 0;
            foreach (var member in members)
            {
                var code = StripComments(member.Text);
                foreach (Match guard in GuardCall.Matches(code))
                {
                    if (!Regex.IsMatch(DeclarationOf(code, guard.Index), @"\b\w+\.Effect\b"))
                    {
                        // A second guard in a member that takes the step is a write the
                        // field scan no longer sees: it declares the set too, or the entry
                        // says why it needs none.
                        unstepped++;
                        continue;
                    }
                    stepped++;
                    var find = Find.Matches(code).LastOrDefault(m => m.Index < guard.Index);
                    if (find is null) wrong.Add($"{key}: a guard declares the later transfers, but no FindAsync comes before it");
                    var verify = Verify.Match(code, guard.Index);
                    if (!verify.Success)
                    {
                        wrong.Add($"{key}: a guard declares the later transfers and never verifies");
                        continue;
                    }
                    var replan = Replan.Matches(code).LastOrDefault(m => m.Index > guard.Index && m.Index < verify.Index);
                    if (replan is null)
                    {
                        wrong.Add($"{key}: a guard declares the later transfers, and ReplanAsync does not run before it verifies");
                        continue;
                    }
                    var between = code[replan.Index..verify.Index];
                    if (WriteStatement.Match(between) is { Success: true } late)
                        wrong.Add($"{key}: {late.Value} runs after the step, before the guard verifies");
                }
                foreach (var writer in entry.Writers)
                    if (!member.Text.Contains($"BalanceWriter.{writer}", StringComparison.Ordinal)
                        && !members.Any(m => m.Text.Contains($"BalanceWriter.{writer}", StringComparison.Ordinal)))
                        wrong.Add($"{key}: listed under the {writer} writer's guard, which it does not open");
            }
            if (stepped == 0) wrong.Add($"{key}: listed as taking the step, but no guard of it declares the later transfers");
            if (unstepped > 0 && entry.UnsteppedGuards is null)
                wrong.Add($"{key}: takes the step, and {unstepped} guard(s) of it declare no later transfers; declare the set "
                    + "there, or say in the entry why that write changes no position");
            if (unstepped == 0 && entry.UnsteppedGuards is not null)
                wrong.Add($"{key}: listed with a guard that declares no later transfers ({entry.UnsteppedGuards}), and has none");
        }

        // Exempt means not stepped: a member that finds a set and is listed exempt is a
        // listing that went stale.
        foreach (var (key, entry) in WalkWriters.Where(w => !w.Value.IsStep))
        {
            var at = key.LastIndexOf(':');
            var (file, name) = (key[..at], key[(at + 1)..]);
            if (Members(texts[file]).Where(m => m.Name == name).Any(m => Find.IsMatch(StripComments(m.Text))))
                wrong.Add($"{key}: listed exempt ({entry.Reason}), but it finds the later transfers");
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    [Fact]
    public void Every_exempt_writer_of_a_walk_field_names_a_test_that_proves_its_reason_on_a_ledger_with_a_transfer()
    {
        var tests = TestMethods();
        var wrong = new List<string>();
        foreach (var (key, entry) in WalkWriters.Where(w => w.Value.Proof is not null))
        {
            if (!tests.TryGetValue(entry.Proof!, out var body))
                wrong.Add($"{key}: its proof {entry.Proof} is no test method");
            else if (!TransferLotsRead.IsMatch(body))
                wrong.Add($"{key}: its proof {entry.Proof} never reads the Transfer lots finding, so it proves nothing about transfers");
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    [Fact]
    public void Every_member_that_takes_the_step_names_its_own_test_that_leaves_transfer_lots_healthy()
    {
        var tests = TestMethods();
        var wrong = new List<string>();
        var claimed = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (key, entry) in WalkWriters.Where(w => w.Value.IsStep))
        {
            if (entry.Tests.Length == 0) wrong.Add($"{key}: takes the step and names no health test");
            var covered = new HashSet<string>(StringComparer.Ordinal);
            foreach (var test in entry.Tests)
            {
                if (claimed.TryGetValue(test, out var other))
                    wrong.Add($"{key}: names {test}, which {other} names too; each member needs a test of its own");
                claimed[test] = key;
                if (!tests.TryGetValue(test, out var body))
                {
                    wrong.Add($"{key}: its health test {test} is no test method");
                    continue;
                }
                var writers = Regex.Matches(body, @"AssertTransferLotsHealthyAsync\([^;]*?BalanceWriter\.(\w+)", RegexOptions.Singleline)
                    .Select(m => m.Groups[1].Value).ToList();
                if (writers.Count == 0)
                    wrong.Add($"{key}: its health test {test} asserts no writer through AssertTransferLotsHealthyAsync");
                foreach (var w in writers)
                    if (entry.Writers.Contains(w)) covered.Add(w);
                    else wrong.Add($"{key}: its health test {test} asserts the {w} writer, which is not this member's");
            }
            foreach (var w in entry.Writers.Where(w => !covered.Contains(w)))
                wrong.Add($"{key}: no health test of it asserts the {w} writer");
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    private static readonly Regex TransferLotsRead = new(@"\b(AssertTransferLotsHealthyAsync|TransferLotsAsync)\(", RegexOptions.Compiled);

    /// <summary>Every test method of the test project, as <c>Class.Method</c>, with its body
    /// (to the next test attribute, or the file's end): a method is a test when an
    /// <c>[Fact]</c> or <c>[Theory]</c> stands above it.</summary>
    private static Dictionary<string, string> TestMethods()
    {
        var methods = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var path in Directory.EnumerateFiles(Path.Combine(RepoRoot(), "tests", "Api.Tests"), "*.cs", SearchOption.AllDirectories)
                     .Where(p => !IsBuildOutput(p)))
        {
            var text = File.ReadAllText(path);
            var classes = Regex.Matches(text, @"\bclass\s+(\w+)").ToList();
            var attributes = Regex.Matches(text, @"\[(Fact|Theory)\b").ToList();
            for (var i = 0; i < attributes.Count; i++)
            {
                var at = attributes[i].Index;
                var end = i + 1 < attributes.Count ? attributes[i + 1].Index : text.Length;
                var name = Regex.Match(text[at..end], @"\b(?:public\s+)?(?:async\s+)?(?:Task|void)\s+(\w+)\s*\(");
                var owner = classes.LastOrDefault(c => c.Index < at);
                if (!name.Success || owner is null) continue;
                methods[$"{owner.Groups[1].Value}.{name.Groups[1].Value}"] = text[at..end];
            }
        }
        return methods;
    }

    /// <summary>What the guard at <paramref name="at"/> declares: its statement, and the
    /// assignments of the variables it passes (each <c>x =</c> and <c>x +=</c>).</summary>
    private static string DeclarationOf(string code, int at)
    {
        var end = code.IndexOf(';', at);
        var statement = code[at..(end < 0 ? code.Length : end)];
        var parts = new List<string> { statement };
        foreach (Match arg in Regex.Matches(statement, @"[(,]\s*(\w+)\s*(?=[,)])"))
            parts.AddRange(Regex.Matches(code[..at], $@"\b{arg.Groups[1].Value}\s*\+?=(?!=)[^;]*;").Select(m => m.Value));
        return string.Join("\n", parts);
    }
}
