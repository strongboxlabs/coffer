using System.Text.RegularExpressions;

using static Coffer.Api.Tests.Unit.Db.BalanceGuardCatalogTests;

namespace Coffer.Api.Tests.Unit.Db;

/// <summary>
/// Every writer of the rows migration 317 gave an edit version (accounts and categories,
/// securities and their components and prices, reminder series and their skips, tags, budget
/// targets) is classified (ADR-0126), fail closed, and each classification is held to the
/// source. <c>TransactionVersionLockSiteCatalogTests</c> does the same for transactions.
/// </summary>
/// <remarks>
/// <para>The scan reads every member of <c>src/Api</c> and lists the ones that write one of the
/// tables: a set-based write or an add or a remove rooted at one of their DbSets, a row loaded
/// for tracking in a member that saves, or an <c>AppDbContext.Add</c> of one of their row
/// types, or a call of the table-valued functions that write trade-derived price rows
/// (<c>TradePriceReseed</c>, <c>SecurityPriceUpsertFromTrade</c>), which leave no DbSet in the
/// text. A lock site that does not write these rows is not listed here: it is classified in
/// <c>TransactionVersionLockSiteCatalogTests</c> alone, which holds each of its entity-write
/// sites to a key of this catalog.</para>
/// <para>Each writer is one of: <see cref="Versioned"/> (a user write: it takes the lock first,
/// checks the version it was sent after it, and bumps the entity's OWN version once: a
/// set-based <c>SetProperty(x =&gt; x.Version, x =&gt; x.Version + n)</c>, a bump of the tracked
/// entity row, or a call of the shared core; a local such as <c>stamp.Bumps</c> or a bump of
/// a transaction header does not count), <see cref="Deleted"/> (a user delete of the row
/// itself: the same lock and check, no version left to raise), <see cref="Background"/> (a
/// background write that changes a field an editor loads: it bumps and never checks),
/// <see cref="Restored"/> (a snapshot restore), a <see cref="Delegated"/> core whose entry methods
/// (listed) hold the obligation, and no member outside that list may call it, or a system write
/// with its reason (it neither checks nor bumps: it changes nothing an editor loads, or it is a
/// whole-ledger operation, or it is a deliberate exception to rule (b) named in ADR-0126, pending the owner's decision). Anything
/// not classified must be in the pending list (<see cref="EntityVersionPending"/>), which is
/// printed on every run.</para>
/// </remarks>
public sealed class EntityVersionWriterCatalogTests(ITestOutputHelper output)
{
    internal const string Versioned = "versioned";
    internal const string Background = "background-bump";
    internal const string Delegated = "delegated";
    internal const string Created = "created";
    /// <summary>A user delete of the versioned row itself: it locks, checks after the lock and deletes the
    /// row, which is gone and so has no version of its own to raise.</summary>
    internal const string Deleted = "deleted";
    /// <summary>A whole-ledger restore: no check, and every restored version raised above the table's
    /// highest (ADR-0126 D8).</summary>
    internal const string Restored = "restored";

    private static readonly Regex DeleteCall = new(@"\.(?:ExecuteDeleteAsync|Remove|RemoveRange)\(",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex Check = new(@"RefuseStale|RefuseAnyStale|VersionConflictException|\.Checks\b",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    // A bump of the ENTITY'S OWN version, and nothing weaker: a set-based write that adds to the
    // row's Version column (`SetProperty(x => x.Version, x => x.Version + n)`), a bump of a tracked
    // entity row (not a transaction header's, which a merge also bumps and which is not this
    // entity's), or a call of the shared core that does one. A local such as `stamp.Bumps` or
    // `var bump = ...` is not a bump: the write that uses it can be deleted and the name stays.
    private static readonly Regex Bump = new(
        @"SetProperty\(\s*(\w+)\s*=>\s*\1\.Version\s*,\s*(\w+)\s*=>\s*\2\.Version\s*\+"
        + @"|\b(?:row|tag|series|dest|src|security|account|cell)\.BumpVersion\(\)"
        + @"|\bBumpVersionAsync\(",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    // The writes that go through a table-valued function and so leave no DbSet in the text.
    private static readonly Regex TableFunctionWrite = new(
        @"\b_?(?:db|context|ctx)\.(?:TradePriceReseed|SecurityPriceUpsertFromTrade)\(",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private const string Sets =
        "Accounts|Securities|SecurityComponents|SecurityPrices|RecurringTransactions|RecurringOccurrenceExceptions|Tags|BudgetTargets";

    private static readonly Regex Root = new($@"\b_?(?:db|context|ctx)\.({Sets})\b",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex WriteCall = new(
        @"\.(?:Add|AddRange|AddAsync|Remove|RemoveRange|ExecuteUpdateAsync|ExecuteDeleteAsync)\(",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex NewRow = new(
        @"\bnew\s+(?:AccountRow|SecurityRow|SecurityComponentRow|SecurityPriceRow|RecurringTransactionRow|RecurringOccurrenceExceptionRow|TagRow|BudgetTargetRow)\b",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex ContextWrite = new(@"\b_?(?:db|context|ctx)\.(?:Add|AddRange|AddAsync|Remove|RemoveRange)\(",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    /// <summary>Writers of the versioned rows, by <c>file:Member</c>, and how each is classified.</summary>
    internal static readonly Dictionary<string, string> Writers = new(StringComparer.Ordinal)
    {
        // ---- Accounts and categories ----
        ["Db/Repositories/AccountsRepository.cs:CreateAsync"] = Created,
        ["Db/Repositories/AccountsRepository.cs:UpdateAsync"] = Versioned,
        ["Db/Repositories/AccountsRepository.cs:SetIsActiveAsync"] = Versioned,
        ["Db/Repositories/AccountsRepository.cs:BindFeedMappingAsync"] = Versioned,
        ["Db/Repositories/AccountsRepository.cs:UnbindFeedMappingAsync"] = Versioned,
        ["Db/Repositories/AccountsRepository.cs:SetSyncFromDateAsync"] = Versioned,
        ["Db/Repositories/AccountsRepository.cs:ReparentCategoryAsync"] = Versioned,
        ["Db/Repositories/AccountsRepository.cs:MergeCategoryAsync"] = Versioned,
        ["Db/Repositories/AccountsRepository.cs:MergeBudgetTargetsAsync"] = Delegated,
        ["Db/Repositories/AccountsRepository.cs:DeleteCategoryAsync"] = Versioned,

        // ---- Tags ----
        ["Db/Repositories/TagsRepository.cs:CreateAsync"] = Created,
        ["Db/Repositories/TagsRepository.cs:PatchAsync"] = Versioned,
        ["Db/Repositories/TagsRepository.cs:MergeAsync"] = Versioned,
        // A delete checks the version it was sent after the lock; the tag is gone, so what it bumps
        // is each transaction that carried it (ADR-0125 D6, TransactionBackgroundBumps).
        ["Db/Repositories/TagsRepository.cs:DeleteAsync"] = Deleted,
        ["Db/Repositories/TagsRepository.cs:CleanupUnusedAsync"] =
            "deletes only the tags no transaction or investment row references, re-checking the use under the lock: a tag nothing uses has no editor session to be stale against, and nothing surviving changes",

        // ---- System writers: neither check nor bump, each with why ----
        ["Db/Repositories/AccountsRepository.cs:RememberImportProviderAsync"] =
            "the import's brokerage memory: ImportProviderKey is read by the import picker only, and no account editor sends it back",
        ["Db/Repositories/AccountsRepository.cs:SetIsTradeCommissionAsync"] =
            "the trade-commission flag has no editor (its HTTP route is removed); only the Demo's seeding sets it, a system write",
        ["Db/Repositories/HoldingsAccountCurrency.cs:AlignAsync"] =
            "keeps a holdings sibling's currency equal to its brokerage's: the sibling is never loaded by an editor, and the brokerage's own edit is the versioned write",
        ["Db/Repositories/LedgerConsistencyRepository.cs:RewriteCoreAsync"] =
            "a consistency repair that runs on its own: it rewrites derived rows, and no field an account, reminder, tag or budget editor loads; "
            + "its trade-price rows are the trade-price exception of ADR-0126 D10 (see ReseedInTransactionAsync), and the template rows it "
            + "touches are bumped with their series through TransactionBackgroundBumps",
        // The trade-derived price rewrite (ADR-0084), reached through table-valued functions that leave no
        // DbSet in the text; the scan finds it by their names.
        ["Db/Repositories/TradePriceRecomputeService.cs:ReseedInTransactionAsync"] =
            "the trade-derived price of a (security, day), re-derived on every trade save: a DELIBERATE exception to rule (b) that is PENDING the "
            + "owner's decision, not settled (ADR-0126 D10). Not covered: the price dialog loads a trade-source row and sends it back, and this write "
            + "does not bump the security, so an open dialog is not refused after it. Covered: the write is rank-gated and never replaces a manual row, "
            + "and the dialog's own save makes the row manual-owned. Why it does not bump now: it runs inside every trade save under a ledger lock it "
            + "may not hold, and a security row lock taken after the price row's would deadlock with a price write of the security editor",
        ["Ingest/IngestOrchestrator.cs:RunPullAsync"] = Background,
        ["Ingest/IngestOrchestrator.cs:EnsureUncategorizedAsync"] =
            "an ingest run creates the Uncategorized category and the accounts it needs: creates, which start at version 1",
        ["Provisioning/StarterCategoriesSeeder.cs:SeedAsync"] =
            "seeds a new ledger's starter categories: creates, which start at version 1",
        ["Db/TagDictionary.cs:ResolveAsync"] =
            "creates a missing tag on an annotation write: a create, which starts at version 1; the name and colour of a tag that exists are never changed",
        ["Quotes/QuoteCurrencyConfirmation.cs:ConfirmAsync"] =
            "stamps when a quote read last named the security's currency: no editor loads or sends it back",
        ["Quotes/QuoteOrchestrator.cs:PersistAsync"] =
            "the price fetcher: writes fetched price rows, which it never lets overwrite a manual one; a DELIBERATE exception to rule (b) that is "
            + "PENDING the owner's decision, not settled (ADR-0126 D10). Not covered: it does not bump the security, so an open price dialog is not "
            + "refused after a fetch and can save over the fetched price. Covered: it changes none of the security row's own fields, never replaces a "
            + "manual row, and the dialog's own save makes the row manual-owned",
        ["Db/TransactionBackgroundBumps.cs:BumpReminderSeriesAsync"] = Background,
        ["Snapshots/LedgerSnapshotsRepository.cs:RestoreAsync"] = Restored,
        ["Db/Repositories/RemindersRepository.cs:AddSeriesRowAsync"] =
            "inserts a new series row at version 1: a create, and the three create entries (bank, investment, managed loan) each take the ledger lock before they call it",

        // ---- Budget targets ----
        ["Db/Repositories/BudgetTargetsRepository.cs:SetAsync"] = Versioned,
        ["Db/Repositories/BudgetTargetsRepository.cs:DeleteAsync"] = Deleted,
        ["Db/Repositories/BudgetTargetsRepository.cs:ApplyManyAsync"] = Versioned,

        // ---- Reminders ----
        ["Db/Repositories/RemindersRepository.cs:EditBankAsync"] = Versioned,
        ["Db/Repositories/RemindersRepository.cs:EditInvestmentAsync"] = Versioned,
        ["Db/Repositories/RemindersRepository.cs:SetActiveAsync"] = Versioned,
        ["Db/Repositories/RemindersRepository.cs:SkipAsync"] = Versioned,
        ["Db/Repositories/RemindersRepository.cs:UnskipAsync"] = Versioned,
        ["Db/Repositories/RemindersRepository.cs:FireBankAsync"] = Versioned,
        ["Db/Repositories/RemindersRepository.cs:FireInvestmentAsync"] = Versioned,
        ["Db/Repositories/RemindersRepository.cs:FireAsync"] = Background,
        ["Db/Repositories/RemindersRepository.cs:CascadeSkipEarlierAsync"] = Delegated,

        // ---- Securities and their prices ----
        ["Db/Repositories/SecuritiesRepository.cs:CreateAsync"] = Created,
        ["Db/Repositories/SecuritiesRepository.cs:PatchAsync"] = Versioned,
        ["Db/Repositories/SecuritiesRepository.cs:ReplaceComponentsAsync"] = Versioned,
        ["Db/Repositories/SecuritiesRepository.cs:MergeSecuritiesAsync"] = Versioned,
        ["Db/Repositories/SecuritiesRepository.cs:AddPriceAsync"] = Versioned,
        ["Db/Repositories/SecuritiesRepository.cs:PatchPriceDetailedAsync"] = Versioned,
        ["Db/Repositories/SecuritiesRepository.cs:DeletePriceAsync"] = Versioned,
        ["Db/Repositories/SecuritiesRepository.cs:DeletePricesAsync"] = Versioned,
        ["Db/Repositories/SecuritiesRepository.cs:BumpVersionAsync"] = Delegated,
    };

    /// <summary>A delegated core, with the entry members that must each be <see cref="Versioned"/>.</summary>
    internal static readonly Dictionary<string, string[]> Cores = new(StringComparer.Ordinal)
    {
        ["Db/Repositories/AccountsRepository.cs:MergeBudgetTargetsAsync"] =
            ["Db/Repositories/AccountsRepository.cs:MergeCategoryAsync"],
        ["Db/Repositories/SecuritiesRepository.cs:BumpVersionAsync"] =
        [
            "Db/Repositories/SecuritiesRepository.cs:ReplaceComponentsAsync",
            "Db/Repositories/SecuritiesRepository.cs:AddPriceAsync",
            "Db/Repositories/SecuritiesRepository.cs:PatchPriceDetailedAsync",
            "Db/Repositories/SecuritiesRepository.cs:DeletePriceAsync",
            "Db/Repositories/SecuritiesRepository.cs:DeletePricesAsync",
            "Db/Repositories/SecuritiesRepository.cs:MergeSecuritiesAsync",
        ],
        ["Db/Repositories/RemindersRepository.cs:CascadeSkipEarlierAsync"] =
        [
            "Db/Repositories/RemindersRepository.cs:SkipAsync",
            "Db/Repositories/RemindersRepository.cs:FireBankAsync",
            "Db/Repositories/RemindersRepository.cs:FireInvestmentAsync",
        ],
    };

    /// <summary>The members that write the versioned rows, from the source.</summary>
    internal static Dictionary<string, string> FindWriters()
    {
        var found = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var file in SourceFiles())
        {
            var text = File.ReadAllText(file.Path);
            foreach (var group in Members(text).GroupBy(m => m.Name))
            {
                var member = string.Join("\n", group.Select(m => m.Text));
                var code = StripComments(member);
                if (!WritesRows(code)) continue;
                found[$"{file.Relative}:{group.Key}"] = member;
            }
        }
        return found;
    }

    private static bool WritesRows(string code)
    {
        var tracks = code.Contains("SaveChangesAsync", StringComparison.Ordinal);
        foreach (Match m in Root.Matches(code))
        {
            var end = code.IndexOf(';', m.Index);
            var statement = code[m.Index..(end < 0 ? code.Length : end)];
            if (WriteCall.IsMatch(statement)) return true;
            // A row loaded for tracking, in a member that saves.
            // (Not a join, a projection or an existence test: those read.)
            var before = code[Math.Max(0, m.Index - 30)..m.Index];
            if (tracks && !statement.Contains("AsNoTracking", StringComparison.Ordinal)
                && !Regex.IsMatch(before, @"\bjoin\b|\.Join\(|\bin\s*$")
                && !Regex.IsMatch(statement, @"\.Select\(|\.Join\(|\.Any\(|\.AnyAsync\(|\.CountAsync\(|\.Count\(")
                && Regex.IsMatch(statement, @"\.(?:FirstOrDefaultAsync|SingleOrDefaultAsync|FirstAsync|SingleAsync|ToListAsync|FindAsync)\("))
                return true;
        }
        return TableFunctionWrite.IsMatch(code) || (NewRow.IsMatch(code) && ContextWrite.IsMatch(code));
    }

    [Fact]
    public void Every_writer_of_a_versioned_row_is_classified_or_pending_and_held_to_the_source()
    {
        var found = FindWriters();
        Assert.True(found.Count >= 15, $"The scan found {found.Count} writers; it has stopped matching.");

        var pending = EntityVersionPending.Read().Where(p => !p.StartsWith("mcp:", StringComparison.Ordinal)
            && !p.Contains(' ', StringComparison.Ordinal)).ToHashSet(StringComparer.Ordinal);
        output.WriteLine($"{pending.Count} writer(s) pending classification:");
        foreach (var p in pending.Order(StringComparer.Ordinal)) output.WriteLine($"  pending: {p}");

        var problems = new List<string>();
        var unlisted = found.Keys.Where(k => !Writers.ContainsKey(k) && !pending.Contains(k)).Order(StringComparer.Ordinal).ToList();
        if (unlisted.Count > 0)
            problems.Add("These members write a versioned row and are neither classified nor pending:\n  " + string.Join("\n  ", unlisted));
        var stale = Writers.Keys.Concat(pending).Where(k => !found.ContainsKey(k)).Order(StringComparer.Ordinal).ToList();
        if (stale.Count > 0)
            problems.Add("Listed, but no longer found as a writer of a versioned row:\n  " + string.Join("\n  ", stale));
        var both = pending.Where(Writers.ContainsKey).Order(StringComparer.Ordinal).ToList();
        if (both.Count > 0)
            problems.Add("Classified AND pending (remove it from the pending file):\n  " + string.Join("\n  ", both));
        if (EntityVersionPending.MustBeEmpty && pending.Count > 0)
            problems.Add("The pending file must be empty at the end of the build:\n  " + string.Join("\n  ", pending.Order(StringComparer.Ordinal)));

        foreach (var (key, kind) in Writers.Where(w => found.ContainsKey(w.Key)))
        {
            var source = StripComments(found[key]);
            var checks = Check.IsMatch(source);
            var bumps = Bump.IsMatch(source);
            var lockAt = source.IndexOf("BeginLedgerWriteAsync(", StringComparison.Ordinal);
            switch (kind)
            {
                case Versioned:
                    if (!checks || !bumps)
                        problems.Add($"{key}: listed versioned, but it {(checks ? "" : "never checks a version")}"
                            + $"{(!checks && !bumps ? " and " : "")}{(bumps ? "" : "never bumps one")}");
                    else if (lockAt < 0)
                        problems.Add($"{key}: listed versioned, but it never takes the ledger write lock (BeginLedgerWriteAsync)");
                    else if (Check.Match(source).Index < lockAt)
                        problems.Add($"{key}: checks a version before it takes the ledger write lock");
                    break;
                case Deleted:
                    if (!checks || !DeleteCall.IsMatch(source))
                        problems.Add($"{key}: listed as a delete, but it {(checks ? "never deletes the row" : "never checks a version")}");
                    else if (lockAt < 0)
                        problems.Add($"{key}: listed as a delete, but it never takes the ledger write lock (BeginLedgerWriteAsync)");
                    else if (Check.Match(source).Index < lockAt)
                        problems.Add($"{key}: checks a version before it takes the ledger write lock");
                    break;
                case Restored:
                    if (checks || !bumps)
                        problems.Add($"{key}: listed as a restore, but it {(checks ? "checks a version" : "never raises the restored versions")}");
                    break;
                case Created:
                    if (lockAt < 0)
                        problems.Add($"{key}: listed as a create, but it never takes the ledger write lock (BeginLedgerWriteAsync)");
                    else if (checks)
                        problems.Add($"{key}: listed as a create, but it checks a version (a create has no stored row to be stale)");
                    break;
                case Background:
                    if (!bumps || checks)
                        problems.Add($"{key}: listed as a background bump, but it {(bumps ? "checks a version" : "never bumps one")}");
                    break;
                case Delegated:
                    if (!Cores.TryGetValue(key, out var entries) || entries.Length == 0)
                        problems.Add($"{key}: listed delegated with no entry members in {nameof(Cores)}");
                    else
                        problems.AddRange(entries.Where(e => !Writers.TryGetValue(e, out var k) || k != Versioned)
                            .Select(e => $"{key}: delegated to {e}, which is not a versioned writer"));
                    break;
                default:
                    if (checks || bumps)
                        problems.Add($"{key}: listed as a system write ({kind}), but it checks or bumps a version");
                    break;
            }
        }
        problems.AddRange(Cores.Keys.Where(k => !Writers.TryGetValue(k, out var kind) || kind != Delegated)
            .Select(k => $"{k}: in {nameof(Cores)} but not classified delegated"));
        problems.AddRange(UnlistedCoreCallers());
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    /// <summary>
    /// A core's entry members each hold the check and the lock for it. A member that calls a core and
    /// is not one of its entries leaves that obligation to nothing, so it is a finding.
    /// </summary>
    internal static List<string> UnlistedCoreCallers()
    {
        var problems = new List<string>();
        var calls = Cores.Keys.ToDictionary(
            k => k, k => new Regex($@"\b{Regex.Escape(k[(k.IndexOf(':') + 1)..])}\(", RegexOptions.CultureInvariant));
        foreach (var file in SourceFiles())
        {
            var text = File.ReadAllText(file.Path);
            foreach (var group in Members(text).GroupBy(m => m.Name))
            {
                var key = $"{file.Relative}:{group.Key}";
                var code = StripComments(string.Join("\n", group.Select(m => m.Text)));
                foreach (var (core, entries) in Cores)
                    if (key != core && calls[core].IsMatch(code) && !entries.Contains(key))
                        problems.Add($"{key}: calls the delegated core {core} but is not one of its entry members in {nameof(Cores)}");
            }
        }
        return problems;
    }
}
