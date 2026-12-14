using System.Text.RegularExpressions;

using static Coffer.Api.Tests.Unit.Db.BalanceGuardCatalogTests;

namespace Coffer.Api.Tests.Unit.Db;

/// <summary>
/// Every place that takes the ledger write lock is classified for transaction edit versions
/// (ADR-0125): <b>versioned</b> (it checks the version the client sent and bumps the header once
/// per user write, under that lock), <b>background-bump</b> (a writer no user action drives that
/// changes a field a transaction editor loads and can send back: it bumps each header it changes,
/// once, and checks nothing, ADR-0125 D6 rule b) or <b>system</b> (a writer that changes no such field,
/// which neither checks nor bumps, with the reason). Fail closed in both directions, as
/// <see cref="BalanceGuardCatalogTests"/> is: a new lock site fails until it is classified, and a
/// classification is held to the source (a versioned member must check and bump; a background-bump
/// member must bump and not check; a system member must do neither), so a site cannot be listed
/// one way and written the other. A fourth kind, <b>entity write</b>, is a site that writes an
/// account, category, security, reminder series, tag or budget target: it must be a key of
/// <see cref="EntityVersionWriterCatalogTests.Writers"/> (or name the member it hands its write
/// to), and one that also rewrites the transactions and reminder templates using the entity (a
/// merge, a tag delete) must call the shared header bump, which raises each header and each
/// template's series.
/// </summary>
public sealed class TransactionVersionLockSiteCatalogTests
{
    private const string Versioned = "versioned";
    private const string CheckOnly = "check-only";
    private const string BackgroundBump = "background-bump";

    private static readonly Regex Check = new(@"RefuseStale|RefuseAnyStale|VersionConflictException|\.Checks\b",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex Bump = new(
        @"BumpVersion|versionBump|\.Bumps\b|userWrite|EditStamp\.Background|TransactionBackgroundBumps|BackgroundBumpHeadersAsync\(",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private const string EntityWrite =
        "writes an account, category, security, reminder series, tag or budget target: its edit version is classified in EntityVersionWriterCatalogTests (ADR-0126)";
    // The same, for a merge or delete that also rewrites the transactions (and reminder templates) using
    // the entity: it must call the shared header bump, which raises each header and each template's
    // series (ADR-0125 D6, ADR-0126 D2). Held to the source here, because no other catalog sees it.
    private const string EntityWriteBumpingHeaders =
        "writes an entity and rewrites the transactions and reminder templates that use it: its entity version is classified in "
        + "EntityVersionWriterCatalogTests, and it must raise each header and each template's series through TransactionBackgroundBumps";

    // An EntityWrite site that writes no versioned row itself, with the member it hands the write to; that
    // member must be a classified writer, and the site must call it.
    private static readonly Dictionary<string, string> EntityWriteVia = new(StringComparer.Ordinal)
    {
        ["Db/Repositories/RemindersRepository.cs:CreateBankAsync"] = "Db/Repositories/RemindersRepository.cs:AddSeriesRowAsync",
        ["Db/Repositories/RemindersRepository.cs:CreateInvestmentAsync"] = "Db/Repositories/RemindersRepository.cs:AddSeriesRowAsync",
        ["Db/Repositories/RemindersRepository.cs:CreateManagedLoanReminderAsync"] = "Db/Repositories/RemindersRepository.cs:AddSeriesRowAsync",
    };

    private static readonly Regex HeaderBump = new(@"TransactionBackgroundBumps\.BumpAsync\(",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private const string Recon =
        "a reconciliation status toggle: registers show the mark, but no editor's save payload carries it, "
        + "so an open editor cannot send a stale one back (ADR-0125 D6)";
    private const string Notes = "no transaction header's edit version is read or changed";

    private static readonly Dictionary<string, string> Sites = new(StringComparer.Ordinal)
    {
        ["Db/Repositories/AccountsRepository.cs:MergeCategoryAsync"] = EntityWriteBumpingHeaders,
        ["Db/Repositories/AccountsRepository.cs:SetIsTradeCommissionAsync"] = EntityWrite,
        ["Db/Repositories/AccountsRepository.cs:BindFeedMappingAsync"] = EntityWrite,
        ["Db/Repositories/AccountsRepository.cs:CreateAsync"] = EntityWrite,
        ["Db/Repositories/AccountsRepository.cs:DeleteCategoryAsync"] = EntityWrite,
        ["Db/Repositories/AccountsRepository.cs:ReparentCategoryAsync"] = EntityWrite,
        ["Db/Repositories/AccountsRepository.cs:SetIsActiveAsync"] = EntityWrite,
        ["Db/Repositories/AccountsRepository.cs:SetSyncFromDateAsync"] = EntityWrite,
        ["Db/Repositories/AccountsRepository.cs:UnbindFeedMappingAsync"] = EntityWrite,
        ["Db/Repositories/TagsRepository.cs:CreateAsync"] = EntityWrite,
        ["Db/Repositories/TagsRepository.cs:PatchAsync"] = EntityWrite,
        ["Db/Repositories/AccountsRepository.cs:UpdateAsync"] = EntityWrite,
        ["Db/Repositories/BudgetTargetsRepository.cs:ApplyManyAsync"] = EntityWrite,
        ["Db/Repositories/BudgetTargetsRepository.cs:SetAsync"] = EntityWrite,
        ["Db/Repositories/BudgetTargetsRepository.cs:DeleteAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:SetActiveAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:SkipAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:UnskipAsync"] = EntityWrite,
        ["Db/Repositories/SecuritiesRepository.cs:AddPriceAsync"] = EntityWrite,
        ["Db/Repositories/SecuritiesRepository.cs:CreateAsync"] = EntityWrite,
        ["Db/Repositories/SecuritiesRepository.cs:DeletePriceAsync"] = EntityWrite,
        ["Db/Repositories/SecuritiesRepository.cs:DeletePricesAsync"] = EntityWrite,
        ["Db/Repositories/SecuritiesRepository.cs:PatchAsync"] = EntityWrite,
        ["Db/Repositories/SecuritiesRepository.cs:PatchPriceDetailedAsync"] = EntityWrite,
        ["Db/Repositories/SecuritiesRepository.cs:ReplaceComponentsAsync"] = EntityWrite,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkApproveAsync"] = Versioned,
        ["Db/Repositories/BulkTransactionsRepository.BulkEdit.cs:BulkEditAsync"] = Versioned,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkDeleteAsync"] = Versioned,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkMoveAccountAsync"] = Versioned,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkSetReconStatusAsync"] = Recon,
        ["Db/Repositories/BulkTransactionsRepository.cs:BulkUnhideAsync"] = Versioned,
        ["Db/Repositories/BulkTransactionsRepository.cs:UndoImportAsync"] =
            "an import undone as a whole: it deletes its rows, which leave no version to go stale (a save of a gone row is "
            + "answered not-in-ledger); the transfers its re-plan rewrites are bumped by the re-plan itself",
        ["Db/Repositories/FeedConnectionsRepository.cs:DeleteAsync"] = Notes,
        ["Db/Repositories/InvestmentTransactionsRepository.InKind.cs:ConvertInKindTransferAsync"] = Versioned,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:ApproveAsync"] = Versioned,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:CreateAsync"] = "a create: the row starts at version 1",
        ["Db/Repositories/InvestmentTransactionsRepository.cs:DeleteAsync"] = Versioned,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:PatchCoreAsync"] = Versioned,
        ["Db/Repositories/InvestmentTransactionsRepository.cs:ReplanTransferSharesAsync"] = BackgroundBump,
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairCategoryAmountsAsync"] = BackgroundBump,
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairHoldingsCurrencyAsync"] =
            "a holdings account's currency only (no header, leg or tag field); the later transfers it re-plans are bumped by the re-plan",
        ["Db/Repositories/LedgerConsistencyRepository.cs:RepairStoredNotesAsync"] = BackgroundBump,
        ["Db/Repositories/LedgerConsistencyRepository.cs:RewriteCoreAsync#1"] =
            "the reminder auto-post schedule: no transaction field",
        ["Db/Repositories/LedgerConsistencyRepository.cs:RewriteCoreAsync#2"] =
            "the trade-price rows: no transaction field",
        ["Db/Repositories/LedgerConsistencyRepository.cs:RewriteCoreAsync#3"] =
            "the stored posting counts, derived from the postings an editor sends and never sent back themselves",
        ["Db/Repositories/LedgerConsistencyRepository.StrayClearedMarks.cs:RepairStrayClearedMarksAsync"] =
            "reconciliation rows on category and holdings lines, which no register reconciles and no editor shows or sends back",
        ["Db/Repositories/LedgersRepository.cs:DeleteAsync"] = "the whole ledger goes",
        ["Db/Repositories/LedgersRepository.cs:SetReportingCurrencyAsync"] = Notes,
        ["Db/Repositories/MarketSeriesRepository.cs:AddBenchmarkAsync"] = Notes,
        ["Db/Repositories/MarketSeriesRepository.cs:AddManualRateAsync"] = Notes,
        ["Db/Repositories/MarketSeriesRepository.cs:RemoveBenchmarkAsync"] = Notes,
        ["Db/Repositories/RemindersRepository.cs:CreateBankAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:CreateInvestmentAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:CreateManagedLoanReminderAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:EditBankAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:EditInvestmentAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:FireAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:FireBankAsync"] = EntityWrite,
        ["Db/Repositories/RemindersRepository.cs:FireInvestmentAsync"] = EntityWrite,
        ["Db/Repositories/SecuritiesRepository.cs:MergeSecuritiesAsync"] = EntityWriteBumpingHeaders,
        ["Db/Repositories/TagsRepository.cs:CleanupUnusedAsync"] = EntityWrite,
        ["Db/Repositories/TagsRepository.cs:DeleteAsync"] = EntityWriteBumpingHeaders,
        ["Db/Repositories/TagsRepository.cs:MergeAsync"] = EntityWriteBumpingHeaders,
        ["Db/Repositories/TradePriceRecomputeService.cs:ReseedAsync"] = Notes,
        ["Db/Repositories/TransactionsRepository.cs:CreateAsync"] = "a create: the row starts at version 1",
        ["Db/Repositories/TransactionsRepository.cs:DeleteAsync"] = Versioned,
        ["Db/Repositories/TransactionsRepository.cs:PatchCoreAsync"] = Versioned,
        ["Db/Repositories/TransactionsRepository.cs:RecategorizeAsync"] = Versioned,
        ["Db/Repositories/TransactionsRepository.cs:RecategorizeSplitPostingsAsync"] = Versioned,
        ["Db/Repositories/TransactionsRepository.cs:RefuseStaleBatchAsync"] = CheckOnly,
        ["Db/Repositories/TransactionsRepository.cs:SetReconStatusAsync"] = Recon,
        ["Db/Repositories/TransactionsRepository.cs:SetTransactionTagsAsync"] = Versioned,
        ["Ingest/IngestOrchestrator.cs:RunPullAsync"] = BackgroundBump,
        ["Ingest/IngestOrchestrator.cs:SaveFileRunAsync"] = BackgroundBump,
        ["Quotes/MarketSeries/MarketSeriesFetcher.cs:StoreAsync"] = Notes,
    };

    [Fact]
    public void Every_site_that_takes_the_ledger_write_lock_is_versioned_or_system_with_a_reason()
    {
        var found = new Dictionary<string, string>(StringComparer.Ordinal);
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
                    var key = $"{file.Relative}:{group.Key}{(sites.Count > 1 ? $"#{k + 1}" : "")}";
                    // The whole member is held to the source: a site's own write can sit before or after it.
                    found[key] = string.Join("\n", group.Select(m => m.Text));
                }
            }
        }

        Assert.True(found.Count >= 45, $"The scan found {found.Count} lock sites; it has stopped matching.");
        AssertListed(found.Keys, Sites.Keys, "take the ledger write lock and are not classified for edit versions");

        var wrong = new List<string>();
        foreach (var (key, source) in found)
        {
            var kind = Sites[key];
            var checks = Check.IsMatch(source);
            var bumps = Bump.IsMatch(source);
            switch (kind)
            {
                case Versioned when !checks || !bumps:
                    wrong.Add($"{key}: listed versioned, but it {(checks ? "" : "never checks a version")}"
                        + $"{(!checks && !bumps ? " and " : "")}{(bumps ? "" : "never bumps one")}");
                    break;
                case BackgroundBump when checks || !bumps:
                    wrong.Add($"{key}: listed background-bump, but it {(checks ? "checks a version" : "never bumps one")}");
                    break;
                case CheckOnly when !checks || bumps:
                    wrong.Add($"{key}: listed check-only, but it {(checks ? "bumps a version" : "never checks one")}");
                    break;
                case EntityWrite or EntityWriteBumpingHeaders:
                    // Its version is classified in the writer catalog: it must be a key there (or hand the
                    // write to one it calls), so a site cannot be waved through on the word of this note.
                    var writers = EntityVersionWriterCatalogTests.Writers;
                    var member = key.Split('#')[0];
                    if (EntityWriteVia.TryGetValue(member, out var via))
                    {
                        if (!writers.ContainsKey(via))
                            wrong.Add($"{key}: hands its write to {via}, which EntityVersionWriterCatalogTests does not classify");
                        else if (!Regex.IsMatch(source, $@"\b{Regex.Escape(via[(via.IndexOf(':') + 1)..])}\("))
                            wrong.Add($"{key}: listed as handing its write to {via}, but it never calls it");
                    }
                    else if (!writers.ContainsKey(member))
                        wrong.Add($"{key}: listed as an entity write, but EntityVersionWriterCatalogTests does not classify it");
                    if (kind == EntityWriteBumpingHeaders && !HeaderBump.IsMatch(source))
                        wrong.Add($"{key}: rewrites transactions and templates, but never raises their versions (TransactionBackgroundBumps.BumpAsync)");
                    break;
                case not Versioned and not CheckOnly and not BackgroundBump when checks || bumps:
                    wrong.Add($"{key}: listed as a system write ({kind}), but it checks or bumps a version");
                    break;
            }
        }
        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }
}
