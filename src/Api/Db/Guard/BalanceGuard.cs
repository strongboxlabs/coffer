using Microsoft.EntityFrameworkCore;

namespace Coffer.Api.Db.Guard;

/// <summary>
/// Every writer that rewrites existing transactions, by name (ADR-0119). The catalog holds
/// each to its declaration; a refusal names the writer.
/// </summary>
internal enum BalanceWriter
{
    InKindConvert,
    InKindUndo,
    TransferReplan,
    InvestmentMerge,
    BankMerge,
    MergeCategory,
    CategoryAmountsRepair,
    MergeSecurities,
    BankPatch,
    InvestmentPatch,
    Recategorize,
    SplitPostingRecategorize,
    BankDelete,
    InvestmentDelete,
    BulkDelete,
    UndoImport,
    BulkUnhide,
    BulkMove,
    ReconStatusSet,
    BulkReconStatus,
    /// <summary>The register's bulk edit of a payee, memo, date, tags or category: each
    /// row goes through the single-row writer, inside one transaction and one guard.</summary>
    BulkEdit,
    PromoteOnClear,
    StrayReconRepair,
    /// <summary>The trade-commission switch on a brokerage: no leg moves, but every lot bought
    /// with a fee changes its cost, so the later transfers are re-planned (ADR-0119 D13).</summary>
    TradeCommission,
    /// <summary>A brokerage's currency edit: its relabel moves no leg, but a transfer's plan
    /// reads the currencies at both ends, so the transfers out of and into it are judged.</summary>
    AccountCurrency,
    /// <summary>The holdings-currency repair: it relabels a holdings account to its
    /// brokerage's code, which moves no leg but changes the currencies a transfer's plan is
    /// judged in, so the transfers out of and into it are judged (ADR-0119 D13).</summary>
    HoldingsCurrencyRepair,
    /// <summary>A writer that only adds rows: a create, a reminder's fire, an import.</summary>
    Create,
    /// <summary>A test fixture's guard (<see cref="BalanceEffect.Unchecked"/>).</summary>
    Fixture,
}

/// <summary>
/// One leg, header or reconciliation row a save changed, as the touch interceptor recorded
/// it: the header it belongs to and every (account, day) it sat on before the save or sits
/// on after it.
/// </summary>
internal sealed record BalanceTouch(Guid HeaderId, bool HeaderAdded, IReadOnlyList<(Guid AccountId, Guid? SecurityId, DateOnly Day)> Cells);

/// <summary>
/// The balance guard (ADR-0119): one shared check inside the write transaction of every
/// writer that rewrites existing transactions. It reads, under the ledger write lock and
/// before the first write, the rows the writer's declaration names and every cell they
/// occupy; after the writer's last write it reads those cells again, and refuses the write
/// (<see cref="BalanceGuardViolation"/>, which rolls the transaction back) unless each one
/// holds exactly what the declaration implies. API validation, not a trigger (ADR-0032);
/// LINQ only.
/// </summary>
internal sealed class BalanceGuard
{
    /// <summary>Differing cells a refusal names, at most.</summary>
    internal const int CellsNamed = 20;

    private readonly AppDbContext _db;
    private readonly List<BalanceTouch> _touches = [];
    private IReadOnlyList<FrameLeg> _before = [];
    private IReadOnlyDictionary<Guid, AccountFact> _accounts = new Dictionary<Guid, AccountFact>();
    private Dictionary<Guid, IReadOnlySet<Guid>> _operations = [];
    private Dictionary<CellKey, CellSums> _baseline = [];
    private HashSet<Guid> _scopeAccounts = [];
    private HashSet<DateOnly> _scopeDays = [];
    private List<Guid>? _agreeing;

    private BalanceGuard(AppDbContext db, Guid ledgerId, BalanceWriter writer, BalanceEffect effect)
    {
        _db = db;
        LedgerId = ledgerId;
        Writer = writer;
        Effect = effect;
        Scope = BalanceGuardBackstop.WholeLedger && !BalanceGuardBackstop.AtOwnScope.ContainsKey(ledgerId)
            ? GuardScope.Ledger
            : effect.Parts.OfType<ScopePart>().Select(p => p.Scope).DefaultIfEmpty(GuardScope.Cells).Max();
        Unchecked = effect.Parts.OfType<UncheckedPart>().Any();
    }

    public Guid LedgerId { get; }
    public BalanceWriter Writer { get; }
    public BalanceEffect Effect { get; }
    public GuardScope Scope { get; }
    public bool Unchecked { get; }

    /// <summary>True once <see cref="VerifyAsync"/> passed; the write scope refuses to
    /// commit a transaction whose guard has not.</summary>
    public bool Verified { get; private set; }

    /// <summary>Every compared cell the write changed, with its sums before and after: what
    /// a dry run reports. Empty until <see cref="VerifyAsync"/> has compared.</summary>
    public IReadOnlyList<(CellKey Key, CellSums Before, CellSums After)> Changes { get; private set; } = [];

    /// <summary>
    /// Open the guard on <paramref name="db"/>'s transaction: read the before-image and the
    /// baseline. Call it after <see cref="LedgerWriteLock.BeginLedgerWriteAsync"/>, the
    /// writer's own gates and row locks, and before its first write.
    /// </summary>
    /// <returns>The guard to verify before the commit. Inside a transaction a guard already
    /// covers (a writer joined by its caller), a handle that does nothing: the caller's
    /// declaration includes this writer's effect.</returns>
    /// <exception cref="InvalidOperationException">The writer joined a transaction no guard
    /// covers.</exception>
    public static async Task<BalanceGuardHandle> BeginAsync(
        AppDbContext db, LedgerWriteScope write, Guid ledgerId, BalanceWriter writer, BalanceEffect effect,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(write);
        ArgumentNullException.ThrowIfNull(effect);
        if (db.ActiveBalanceGuard is { } active)
        {
            if (active.LedgerId != ledgerId)
                throw new InvalidOperationException("A balance guard covers another ledger's write in this transaction.");
            return BalanceGuardHandle.Joined;
        }
        if (!write.OwnsTransaction)
            throw new InvalidOperationException(
                $"The {writer} writer joined a transaction no balance guard covers; its caller must open one.");

        var guard = new BalanceGuard(db, ledgerId, writer, effect);
        if (!guard.Unchecked) await guard.ReadBeforeAsync(cancellationToken).ConfigureAwait(false);
        if (!guard.Unchecked && BalanceGuardBackstop.TransferLotsUnchanged && !BalanceGuardBackstop.AtOwnScope.ContainsKey(ledgerId))
            guard._agreeing = await AgreeingTransfersAsync(db, ledgerId, cancellationToken).ConfigureAwait(false);
        db.ActiveBalanceGuard = guard;
        return new BalanceGuardHandle(guard);
    }

    /// <summary>Recorded by the touch interceptor, for each save inside the guard.</summary>
    internal void Record(IEnumerable<BalanceTouch> touches) => _touches.AddRange(touches);

    private async Task ReadBeforeAsync(CancellationToken ct)
    {
        var parts = Effect.Parts;
        var before = new Dictionary<Guid, FrameLeg>();
        void Add(IEnumerable<FrameLeg> legs)
        {
            foreach (var l in legs) before.TryAdd(l.LegId, l);
        }
        // An import's live rows, found by the guard itself from the operation's stamp.
        foreach (var operation in parts.SelectMany(p => p.OperationsRead).Distinct())
        {
            _operations[operation] = (await _db.TxnHeaders.AsNoTracking()
                    .Where(h => h.LedgerId == LedgerId && h.LedgerOperationId == operation
                             && h.IsMergedInto == null && !h.IsRecurringTemplate)
                    .Select(h => h.Id)
                    .ToListAsync(ct)
                    .ConfigureAwait(false))
                .ToHashSet();
        }
        var operationRows = _operations.Values.SelectMany(s => s).ToList();
        Add(await FrameReader.HeadersAsync(_db, LedgerId, [.. parts.SelectMany(p => p.HeadersRead).Concat(operationRows).Distinct()], ct).ConfigureAwait(false));
        Add(await FrameReader.LosersAsync(_db, LedgerId, [.. parts.SelectMany(p => p.WinnersRead).Concat(operationRows).Distinct()], ct).ConfigureAwait(false));
        Add(await FrameReader.AccountsAsync(_db, LedgerId, [.. parts.SelectMany(p => p.AccountsRead).Distinct()], ct).ConfigureAwait(false));
        Add(await FrameReader.SecuritiesAsync(_db, LedgerId, [.. parts.SelectMany(p => p.SecuritiesRead).Distinct()], ct).ConfigureAwait(false));
        _before = [.. before.Values];

        // Every account the declaration or the before-image names, and each such brokerage's
        // holdings account, whose legs a rule makes up.
        var named = parts.SelectMany(p => p.AccountsNamed).Concat(_before.Select(l => l.AccountId)).Distinct().ToList();
        _accounts = await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == LedgerId
                     && (named.Contains(a.Id)
                         || _db.Accounts.Any(b => named.Contains(b.Id) && b.HoldingsAccountId == a.Id)))
            .Select(a => new AccountFact(a.Id, a.AccountType == "category", a.CurrencyCode, a.HoldingsAccountId))
            .ToDictionaryAsync(a => a.Id, ct)
            .ConfigureAwait(false);

        // The scope: every cell the before-image and the declared after-state occupy, and,
        // as the declaration asks, every day of their accounts or the whole ledger. The
        // after-state's cells do not depend on what the write removes.
        var image = Build(gone: null);
        var cells = Frame.CellsOf(_before).Concat(Frame.CellsOf(image.Work)).Concat(image.Deltas.Keys).ToList();
        _scopeAccounts = [.. cells.Select(c => c.AccountId)];
        _scopeDays = [.. cells.Select(c => c.Day)];
        _baseline = Frame.Aggregate(await ReadScopeAsync(ct).ConfigureAwait(false));
    }

    private GuardImage Build(IReadOnlySet<Guid>? gone)
    {
        var image = new GuardImage(_before, _accounts, gone, _operations);
        foreach (var part in Effect.Parts) part.Apply(image);
        return image;
    }

    private Task<List<FrameLeg>> ReadScopeAsync(CancellationToken ct) => Scope switch
    {
        GuardScope.Ledger => FrameReader.LedgerAsync(_db, LedgerId, ct),
        GuardScope.WholeAccounts => FrameReader.AccountsAsync(_db, LedgerId, _scopeAccounts, ct),
        _ => FrameReader.AccountDaysAsync(_db, LedgerId, _scopeAccounts, _scopeDays, ct),
    };

    private bool InScope(Guid accountId, DateOnly day) => Scope switch
    {
        GuardScope.Ledger => true,
        GuardScope.WholeAccounts => _scopeAccounts.Contains(accountId),
        _ => _scopeAccounts.Contains(accountId) && _scopeDays.Contains(day),
    };

    /// <summary>
    /// Compare the store with the declared after-state. Call it after the writer's last
    /// save, set-based statement and explicit recompute, and before the commit.
    /// </summary>
    /// <exception cref="BalanceGuardViolation">A cell differs, or the write touched a row or
    /// a cell the declaration does not name. The caller's write scope rolls back.</exception>
    public async Task VerifyAsync(CancellationToken ct)
    {
        if (Unchecked)
        {
            Verified = true;
            return;
        }

        // A writer that declared the later transfers it may re-plan and never ran the step
        // left them as the write found them (ADR-0119 D13).
        if (Effect.Parts.OfType<LaterTransfersPart>().Any(p => !p.Set.Ran))
            throw new BalanceGuardViolation(Writer, LedgerId, Effect.ToString(),
                "later transfers declared and not re-planned", ["(step not run)"]);

        CheckTouches();

        // What the write removed: declared rows that leave the stored sum, and deleted
        // merge winners whose losers come back.
        var maybeGone = _before.Select(l => l.HeaderId)
            .Concat(_before.Where(l => l.MergedInto is not null).Select(l => l.MergedInto!.Value))
            .Concat(Effect.Parts.SelectMany(p => p.WinnersRead))
            .Concat(_operations.Values.SelectMany(s => s))
            .Distinct().ToList();
        var stillThere = await _db.TxnHeaders.AsNoTracking()
            .Where(h => maybeGone.Contains(h.Id))
            .Select(h => h.Id)
            .ToListAsync(ct)
            .ConfigureAwait(false);
        var gone = maybeGone.Except(stillThere).ToHashSet();

        var image = Build(gone);
        var after = await ReadScopeAsync(ct).ConfigureAwait(false);

        var expected = new Dictionary<CellKey, CellSums>(_baseline);
        Frame.AddInto(expected, Frame.Aggregate(_before), sign: -1);
        // A freed leg's shares count as declared; its amount is the store's.
        var freed = image.Work.Where(l => l.FreeAmount).Select(l => l.HeaderId).ToHashSet();
        foreach (var leg in image.Work.Where(l => l.FreeAmount)) leg.Amount = 0m;
        Frame.AddInto(expected, Frame.Aggregate(image.Work));
        Frame.AddInto(expected, image.Deltas);
        foreach (var (key, sums) in Frame.Aggregate(after.Where(l => l.Holdings && freed.Contains(l.HeaderId))))
            expected[key] = expected.GetValueOrDefault(key, CellSums.Zero) + sums with { LiveQty = 0m, StoredQty = 0m };
        // A create's new rows are taken as written (Inserts, uncompared): they add what they
        // hold and nothing else may move. A scope that reaches their cells (the whole ledger,
        // or an account a declared row shares) then still compares every other leg exactly.
        if (Effect.Parts.OfType<InsertsPart>().Any(p => !p.Compared))
        {
            var added = _touches.Where(t => t.HeaderAdded).Select(t => t.HeaderId).ToHashSet();
            Frame.AddInto(expected, Frame.Aggregate(after.Where(l => added.Contains(l.HeaderId))));
        }

        var actual = Frame.Aggregate(after);
        Changes = [.. actual.Keys.Union(_baseline.Keys)
            .Where(k => InScope(k.AccountId, k.Day))
            .Select(k => (k, _baseline.GetValueOrDefault(k, CellSums.Zero), actual.GetValueOrDefault(k, CellSums.Zero)))
            .Where(c => !c.Item2.SameAs(c.Item3))
            .OrderBy(c => c.k.AccountId).ThenBy(c => c.k.Day)];
        var differing = new List<string>();
        foreach (var key in expected.Keys.Union(actual.Keys).Where(k => InScope(k.AccountId, k.Day)))
        {
            var want = expected.GetValueOrDefault(key, CellSums.Zero);
            var got = actual.GetValueOrDefault(key, CellSums.Zero);
            // Ids and which sums differ, never the figures (ADR-0119 D4): the line reaches the
            // log, and a ledger's amounts stay out of it.
            if (!want.SameAs(got)) differing.Add($"{key}: {DifferingSums(want, got)} differ");
        }
        if (differing.Count > 0)
            throw new BalanceGuardViolation(Writer, LedgerId, Effect.ToString(), "a cell differs from the declaration", differing);
        if (BalanceGuardBackstop.RefuseOnce.TryGetValue(LedgerId, out var refused) && refused == Writer
            && BalanceGuardBackstop.RefuseOnce.TryRemove(new KeyValuePair<Guid, BalanceWriter>(LedgerId, refused)))
            throw new BalanceGuardViolation(Writer, LedgerId, Effect.ToString(), "refused by a test", ["(test)"]);
        if (_agreeing is { } agreeing)
        {
            // A transfer the write removed or hid holds no lots; one oversold now is the
            // shortfall checks' to refuse.
            var broken = new List<Guid>();
            foreach (var subject in await TransferLots.SubjectsAsync(_db, LedgerId, agreeing, ct).ConfigureAwait(false))
                if (await TransferLots.JudgeAsync(_db, subject, ct).ConfigureAwait(false) is { Agrees: false })
                    broken.Add(subject.HeaderId);
            if (broken.Count > 0)
                throw new BalanceGuardViolation(Writer, LedgerId, Effect.ToString(),
                    "a transfer of shares that held its lots no longer does", [.. broken.Select(id => $"transfer {id}")]);
        }

        Verified = true;
        BalanceGuardBackstop.Verified?.GetOrAdd(LedgerId, _ => []).Add(Writer);
    }

    /// <summary>The live transfers of shares of the ledger whose slices are the lots their
    /// source holds where they stand: what the tests' backstop holds every write to keep.</summary>
    private static async Task<List<Guid>> AgreeingTransfersAsync(AppDbContext db, Guid ledgerId, CancellationToken ct)
    {
        var agreeing = new List<Guid>();
        foreach (var subject in await TransferLots.SubjectsAsync(db, ledgerId, ct).ConfigureAwait(false))
            if (await TransferLots.JudgeAsync(db, subject, ct).ConfigureAwait(false) is { Agrees: true })
                agreeing.Add(subject.HeaderId);
        return agreeing;
    }

    /// <summary>The names of the sums that differ between <paramref name="want"/> and
    /// <paramref name="got"/>.</summary>
    internal static string DifferingSums(CellSums want, CellSums got) => string.Join(", ", new[]
        {
            (want.Live != got.Live, "live"),
            (want.Cleared != got.Cleared, "cleared"),
            (want.Stored != got.Stored, "stored"),
            (want.LiveQty != got.LiveQty, "live shares"),
            (want.StoredQty != got.StoredQty, "stored shares"),
        }.Where(s => s.Item1).Select(s => s.Item2));

    /// <summary>
    /// Every row the write touched is one the declaration names (by header, as a merge
    /// loser, on an account or security it addresses, or new within its allowance), and
    /// every cell it touched is one the guard compares.
    /// </summary>
    private void CheckTouches()
    {
        var parts = Effect.Parts;
        var headers = parts.SelectMany(p => p.HeadersRead).ToHashSet();
        headers.UnionWith(_before.Select(l => l.HeaderId));
        var accounts = parts.SelectMany(p => p.AccountsTouchable).ToHashSet();
        var securities = parts.SelectMany(p => p.SecuritiesTouchable).Cast<Guid?>().ToHashSet();
        var allowed = parts.Sum(p => p.InsertsAllowed);
        // A create's rows are new and touch nothing that exists: their cells are not compared.
        var uncomparedInserts = parts.OfType<InsertsPart>().Any(p => !p.Compared);

        var problems = new List<string>();
        var added = _touches.Where(t => t.HeaderAdded).Select(t => t.HeaderId).Distinct().ToList();
        if (added.Count > allowed)
            problems.Add($"{added.Count} new transactions, {allowed} declared");
        var addedSet = added.ToHashSet();
        foreach (var touch in _touches)
        {
            var named = headers.Contains(touch.HeaderId)
                || addedSet.Contains(touch.HeaderId)
                || (touch.Cells.Count > 0 && touch.Cells.All(c => accounts.Contains(c.AccountId) || (c.SecurityId is not null && securities.Contains(c.SecurityId))));
            if (!named) problems.Add($"transaction {touch.HeaderId} changed, not declared");
            if (uncomparedInserts && addedSet.Contains(touch.HeaderId)) continue;
            foreach (var cell in touch.Cells.Where(c => !InScope(c.AccountId, c.Day)))
                problems.Add($"{cell.AccountId} on {cell.Day:yyyy-MM-dd} changed, outside the declaration");
        }
        if (problems.Count > 0)
            throw new BalanceGuardViolation(Writer, LedgerId, Effect.ToString(), "the write touched what it did not declare", problems);
    }
}

/// <summary>
/// The test suite's backstop over the balance guard (ADR-0119). All are unset in the app,
/// where every guard compares the scope its declaration asks for and records nothing. The
/// test assembly sets them before any test runs: every guard then compares the whole ledger,
/// so a write outside its declared scope still fails on a test ledger, holds every transfer
/// of shares that agreed with its lots to agreeing still, and every guard that verifies is
/// recorded by ledger, which <c>AssertBalanceEffectAsync</c> reads. A catalog test holds the
/// app's code to reading them only here.
/// </summary>
internal static class BalanceGuardBackstop
{
    /// <summary>Every guard compares the whole ledger.</summary>
    internal static volatile bool WholeLedger;

    /// <summary>Every guard reads, when it opens, which live transfers of shares hold the
    /// lots their source holds where they stand, and refuses the write if one of them no
    /// longer does when it verifies (ADR-0119 D13): a writer of a holdings position that
    /// skips the later transfers' step fails on any test ledger with a transfer, whether or
    /// not the catalog's scan found it.</summary>
    internal static volatile bool TransferLotsUnchanged;

    /// <summary>Ledgers whose guards compare only the scope their declarations ask for, as
    /// in the app, whatever <see cref="WholeLedger"/> says: the Stress suite's ledgers, of
    /// hundreds of thousands of rows, whose setup and timings would otherwise read the whole
    /// ledger on every write.</summary>
    internal static readonly System.Collections.Concurrent.ConcurrentDictionary<Guid, bool> AtOwnScope = new();

    /// <summary>The writers whose guards verified, by ledger; null records nothing.</summary>
    internal static System.Collections.Concurrent.ConcurrentDictionary<Guid, System.Collections.Concurrent.ConcurrentBag<BalanceWriter>>? Verified;

    /// <summary>A writer whose guard a test makes refuse on a ledger, once: how a test
    /// reaches what every caller does with a refusal, which no correct writer produces.</summary>
    internal static readonly System.Collections.Concurrent.ConcurrentDictionary<Guid, BalanceWriter> RefuseOnce = new();
}

/// <summary>The writer's call site for <see cref="BalanceGuard.BeginAsync"/>.</summary>
internal static class BalanceGuardExtensions
{
    /// <summary>Open the balance guard on this context's transaction (see
    /// <see cref="BalanceGuard.BeginAsync"/>).</summary>
    public static Task<BalanceGuardHandle> BeginBalanceGuardAsync(
        this AppDbContext db, LedgerWriteScope write, Guid ledgerId, BalanceWriter writer, BalanceEffect effect,
        CancellationToken cancellationToken) =>
        BalanceGuard.BeginAsync(db, write, ledgerId, writer, effect, cancellationToken);
}

/// <summary>The writer's hold on its guard: verify before the commit.</summary>
internal sealed class BalanceGuardHandle
{
    internal static readonly BalanceGuardHandle Joined = new(null);

    private readonly BalanceGuard? _guard;

    internal BalanceGuardHandle(BalanceGuard? guard) => _guard = guard;

    /// <summary>Whether this handle verifies (the transaction's own guard) or does nothing
    /// (a writer joined by a caller whose guard covers it).</summary>
    public bool IsJoined => _guard is null;

    /// <summary>See <see cref="BalanceGuard.VerifyAsync"/>. Nothing for a joined writer.</summary>
    public Task VerifyAsync(CancellationToken cancellationToken) =>
        _guard?.VerifyAsync(cancellationToken) ?? Task.CompletedTask;

    /// <summary>See <see cref="BalanceGuard.Changes"/>; empty for a joined writer.</summary>
    public IReadOnlyList<(CellKey Key, CellSums Before, CellSums After)> Changes => _guard?.Changes ?? [];
}

/// <summary>
/// The balance guard refused a write (ADR-0119): the store would have held something other
/// than what the writer declared. Never the request's fault: a defect in a writer, or a plan
/// made before the lock that went stale. The transaction rolls back and nothing is saved;
/// answered as a 500 with <see cref="Errors.BusinessError.Codes.BalanceGuardRefused"/>.
/// </summary>
public sealed class BalanceGuardViolation : Exception
{
    /// <summary>What a person reads.</summary>
    public const string Detail =
        "This change was not saved: the amounts it would have written did not add up. Nothing was changed.";

    internal BalanceGuardViolation(BalanceWriter writer, Guid ledgerId, string effect, string why, IReadOnlyList<string> cells)
        : base(Detail)
    {
        Writer = writer.ToString();
        LedgerId = ledgerId;
        Effect = effect;
        Why = why;
        Count = cells.Count;
        Cells = [.. cells.Take(BalanceGuard.CellsNamed)];
    }

    /// <summary>The writer refused.</summary>
    public string Writer { get; }
    public Guid LedgerId { get; }
    /// <summary>The declaration, ids only.</summary>
    public string Effect { get; }
    public string Why { get; }
    /// <summary>The first differing cells or touches, ids and figures only.</summary>
    public IReadOnlyList<string> Cells { get; }
    public int Count { get; }
}
