namespace Coffer.Api.Db.Guard;

/// <summary>
/// What a writer declares it is about to do to the ledger's money (ADR-0119): data, made
/// of ids and the request's own inputs, never a figure the writer computed. The balance
/// guard reads the before-image of what it names itself, works out from it the after-state
/// the declaration implies, and refuses the write unless the store then holds exactly that.
/// </summary>
internal sealed class BalanceEffect
{
    private BalanceEffect(IReadOnlyList<BalancePrimitive> parts) => Parts = parts;

    internal IReadOnlyList<BalancePrimitive> Parts { get; }

    public static BalanceEffect operator +(BalanceEffect a, BalanceEffect b)
    {
        ArgumentNullException.ThrowIfNull(a);
        ArgumentNullException.ThrowIfNull(b);
        return new([.. a.Parts, .. b.Parts]);
    }

    private static BalanceEffect Of(BalancePrimitive part) => new([part]);

    /// <summary>Nothing moves.</summary>
    public static BalanceEffect Zero { get; } = new([]);

    /// <summary>Each header that was live leaves every sum it was in, on its own day; its
    /// rows leave the stored sum only if the write removed them.</summary>
    public static BalanceEffect NotLive(params Guid[] headers) => Of(new NotLivePart([.. headers]));

    /// <summary>Each hidden header comes back on its own day; one that is not hidden is
    /// left as it is (the guard's own hidden test decides).</summary>
    public static BalanceEffect Live(params Guid[] headers) => Of(new LivePart([.. headers]));

    /// <summary>Every live row the import <paramref name="operationId"/> wrote leaves every
    /// sum it was in, and the rows merged into any of them come back if it is removed. The
    /// guard finds the rows itself, by the operation, not from the writer's selection.</summary>
    public static BalanceEffect NotLiveOperation(Guid operationId) => Of(new OperationPart(operationId));

    /// <summary>Every leg of the header moves, unchanged, to the UTC day of <paramref name="postedAt"/>.</summary>
    public static BalanceEffect MovesTo(Guid header, DateTime postedAt) => Of(new MovesToPart(header, HeaderDates.UtcDay(postedAt)));

    /// <summary>The rows merged into each winner come back on their own day if the write
    /// removed the winner (the database's SET NULL on <c>is_merged_into</c>); otherwise
    /// nothing. The guard reads those rows itself.</summary>
    public static BalanceEffect Losers(params Guid[] winners) => Of(new LosersPart([.. winners]));

    /// <summary>The header's legs become what <paramref name="rule"/> says for this
    /// request, a restatement of the writer's contract kept apart from its code.</summary>
    public static BalanceEffect Replace(Guid header, IReplaceRule rule) => Of(new ReplacePart(header, rule));

    /// <summary><see cref="Replace"/> for each of <paramref name="headers"/>, under one rule,
    /// built in one pass: a selection of thousands is not copied part by part.</summary>
    public static BalanceEffect ReplaceEach(IEnumerable<Guid> headers, IReplaceRule rule)
    {
        ArgumentNullException.ThrowIfNull(headers);
        ArgumentNullException.ThrowIfNull(rule);
        return new([.. headers.Select(h => new ReplacePart(h, rule))]);
    }

    /// <summary>Legs on <paramref name="from"/> (of <paramref name="headers"/>, or all of
    /// them) move to <paramref name="to"/> with their amounts; a moved leg loses its
    /// reconciliation status, and the cell a category leg counts in follows the move.</summary>
    public static BalanceEffect RepointAccount(Guid from, Guid to, IReadOnlyCollection<Guid>? headers = null) =>
        Of(new RepointAccountPart(from, to, headers is null ? null : [.. headers]));

    /// <summary>Shares and basis of <paramref name="from"/> fold into <paramref name="to"/>
    /// per account and day; no cash moves.</summary>
    public static BalanceEffect RepointSecurity(Guid from, Guid to) => Of(new RepointSecurityPart(from, to));

    /// <summary>
    /// A currency edit's relabel (ADR-0114 D13): every figure stays as it is and reads in
    /// the account's new code, so each leg on an account of <paramref name="to"/> moves to
    /// its account's cell in that code, and a category leg across from one follows it.
    /// <paramref name="headers"/> are every header with a leg on those accounts, read whole,
    /// so the category legs across from them are in the image with their real side.
    /// </summary>
    public static BalanceEffect Relabel(IReadOnlyDictionary<Guid, string> to, IReadOnlyCollection<Guid> headers) =>
        Of(new RelabelPart(new Dictionary<Guid, string>(to), [.. headers]));

    /// <summary>On each posting of the headers named that has one line on a real account and
    /// one on a category, the category line becomes the real line negated.</summary>
    public static BalanceEffect MirrorCategoryLines(IReadOnlyCollection<Guid> headers) => Of(new MirrorPart([.. headers]));

    /// <summary>The legs of the headers named on <paramref name="account"/> take the
    /// reconciliation status <paramref name="status"/>: the account's cleared sums move by
    /// each leg that enters or leaves cleared.</summary>
    public static BalanceEffect SetRecon(Guid account, IReadOnlyCollection<Guid> headers, string status) =>
        Of(new SetReconPart(account, [.. headers], string.Equals(status, "cleared", StringComparison.Ordinal)));

    /// <summary>Up to <paramref name="count"/> new headers. Every create runs under this
    /// alone: it may add rows and touch nothing that exists, and the new rows' cells are not
    /// compared (C5).</summary>
    public static BalanceEffect Inserts(int count) => Of(new InsertsPart(count, Compared: false, []));

    /// <summary>Up to <paramref name="count"/> new headers whose legs another part of the
    /// declaration fixes (the given <paramref name="legs"/>, or stated cell deltas): their
    /// cells are in the guard's scope and compared like every other.</summary>
    public static BalanceEffect InsertsCompared(int count, IReadOnlyList<FrameLeg>? legs = null) =>
        Of(new InsertsPart(count, Compared: true, legs ?? []));

    /// <summary>The holdings legs of the headers named carry a basis the declaration does not
    /// fix (a transfer of shares, planned by the in-kind checks, which pin it): their
    /// amounts are taken from the after-state; their shares are still compared.</summary>
    public static BalanceEffect FreeBasis(params Guid[] headers) => Of(new FreeBasisPart([.. headers]));

    /// <summary>The later transfers a write may re-plan (<see cref="Db.LaterTransfers"/>,
    /// ADR-0119 D13): their basis is free, as <see cref="FreeBasis"/>, and the guard refuses
    /// the write unless the step ran before it verifies.</summary>
    public static BalanceEffect LaterTransfers(Db.LaterTransfers set)
    {
        ArgumentNullException.ThrowIfNull(set);
        return Of(new LaterTransfersPart(set));
    }

    /// <summary>Cell deltas stated outright, for a declaration whose effect is defined per
    /// account and day rather than per leg.</summary>
    internal static BalanceEffect Cells(IReadOnlyDictionary<CellKey, CellSums> deltas) => Of(new CellsPart(deltas));

    /// <summary>
    /// The in-kind convert's unit (ADR-0065 D4 amended): the originals leave every live sum
    /// and stay stored, hidden; each account's net over the originals' cash and category
    /// legs (all their days together) comes back on the transfer's day, live, cleared as
    /// they were cleared, and stored, through the corrections; the transfer's shares leave
    /// the source and arrive at the destination on its day, their basis the lot checks'.
    /// At most three new transactions: the transfer and a correction for each brokerage
    /// (ADR-0119 D11).
    /// </summary>
    /// <remarks>
    /// Stated per account and day, from the guard's own before-image, not from the
    /// corrections the writer builds: a correction that drops a fee, or carries a figure
    /// the pair did not, is refused, however the lines are split between the two. A pair
    /// spanning days whose cash does not net to zero on an account gets its net back on the
    /// transfer's day, which the writer refuses to write.
    /// </remarks>
    public static BalanceEffect InKindUnit(
        IReadOnlyCollection<Guid> originals, DateTime transferPostedAt, Guid transferHeaderId,
        Guid sourceHoldingsId, Guid destHoldingsId, Guid securityId, decimal shares) =>
        Of(new InKindUnitPart([.. originals], HeaderDates.UtcDay(transferPostedAt), transferHeaderId,
            sourceHoldingsId, destHoldingsId, securityId, shares));

    /// <summary>Compare every day of every account the declaration's rows are on, not only
    /// the cells they occupy: for a writer whose statements are keyed by a selection.</summary>
    public static BalanceEffect WholeAccounts { get; } = Of(new ScopePart(GuardScope.WholeAccounts));

    /// <summary>Compare the whole ledger.</summary>
    public static BalanceEffect LedgerWide { get; } = Of(new ScopePart(GuardScope.Ledger));

    /// <summary>
    /// A guard that compares nothing, for a test fixture that writes rows the app cannot
    /// make (with the reason it states). Never used by the app: a catalog refuses it in
    /// <c>src/</c>.
    /// </summary>
    internal static BalanceEffect Unchecked(string reason)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(reason);
        return Of(new UncheckedPart(reason));
    }

    public override string ToString() => string.Join(" + ", Parts.Select(p => p.ToString()));
}

/// <summary>What a declared after-state is built from: a copy of the before-image the
/// guard read, changed part by part.</summary>
internal sealed class GuardImage
{
    internal GuardImage(
        IReadOnlyList<FrameLeg> before, IReadOnlyDictionary<Guid, AccountFact> accounts, IReadOnlySet<Guid>? gone,
        IReadOnlyDictionary<Guid, IReadOnlySet<Guid>>? operations = null)
    {
        Work = [.. before.Select(l => l.Clone())];
        Accounts = accounts;
        Gone = gone;
        Operations = operations ?? new Dictionary<Guid, IReadOnlySet<Guid>>();
    }

    /// <summary>Each import's live rows, as the guard read them before the write.</summary>
    public IReadOnlyDictionary<Guid, IReadOnlySet<Guid>> Operations { get; }

    /// <summary>The working image: legs the declaration says the store will hold.</summary>
    public List<FrameLeg> Work { get; }

    /// <summary>Cell deltas a part states outright.</summary>
    public Dictionary<CellKey, CellSums> Deltas { get; } = [];

    /// <summary>Facts of every account the before-image or the declaration names.</summary>
    public IReadOnlyDictionary<Guid, AccountFact> Accounts { get; }

    /// <summary>The headers the write removed; null while the scope is being worked out,
    /// before anything is written (no part's cells depend on it).</summary>
    public IReadOnlySet<Guid>? Gone { get; }

    public IEnumerable<FrameLeg> Of(Guid header) => Work.Where(l => l.HeaderId == header);
}

/// <summary>The facts of an account a declaration names: what its legs count as.</summary>
internal sealed record AccountFact(Guid Id, bool IsCategory, string Currency, Guid? HoldingsAccountId);

internal enum GuardScope
{
    /// <summary>The cells the before-image and the declared after-state occupy.</summary>
    Cells,
    /// <summary>Every day of every account the before-image and the declared after-state are on.</summary>
    WholeAccounts,
    /// <summary>The whole ledger.</summary>
    Ledger,
}

/// <summary>A rule for <see cref="BalanceEffect.Replace"/>: a writer's contract restated,
/// from the header's before-image and the request, as the legs it must leave.</summary>
internal interface IReplaceRule
{
    /// <summary>Accounts the rule's legs name, whose facts the guard reads first.</summary>
    IReadOnlyCollection<Guid> AccountsNamed { get; }

    /// <summary>The legs the header must hold after the write, from its legs before.</summary>
    IReadOnlyList<FrameLeg> Expected(IReadOnlyList<FrameLeg> before, IReadOnlyDictionary<Guid, AccountFact> accounts);
}

/// <summary>One part of a declaration.</summary>
internal abstract record BalancePrimitive
{
    /// <summary>Headers whose legs are the before-image.</summary>
    internal virtual IEnumerable<Guid> HeadersRead => [];
    /// <summary>Merge winners whose losers' legs are the before-image.</summary>
    internal virtual IEnumerable<Guid> WinnersRead => [];
    /// <summary>Accounts all of whose legs are the before-image.</summary>
    internal virtual IEnumerable<Guid> AccountsRead => [];
    /// <summary>Securities every leg of which is the before-image.</summary>
    internal virtual IEnumerable<Guid> SecuritiesRead => [];
    /// <summary>Imports whose live rows, and those rows' merge losers, are the
    /// before-image.</summary>
    internal virtual IEnumerable<Guid> OperationsRead => [];
    /// <summary>Accounts whose facts the part needs.</summary>
    internal virtual IEnumerable<Guid> AccountsNamed => [];
    /// <summary>New headers the part allows.</summary>
    internal virtual int InsertsAllowed => 0;
    /// <summary>Accounts on which any header's legs may be touched (an account-addressed
    /// part), and securities likewise.</summary>
    internal virtual IEnumerable<Guid> AccountsTouchable => [];
    internal virtual IEnumerable<Guid> SecuritiesTouchable => [];

    /// <summary>Change the working image to what this part declares.</summary>
    internal abstract void Apply(GuardImage image);
}

internal sealed record NotLivePart(IReadOnlyList<Guid> Headers) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Headers;
    internal override void Apply(GuardImage image)
    {
        var set = Headers.ToHashSet();
        foreach (var leg in image.Work.Where(l => set.Contains(l.HeaderId)))
        {
            leg.Hidden = true;
            leg.DroppedIfGone = leg.HeaderId;
        }
        if (image.Gone is { } gone) image.Work.RemoveAll(l => l.DroppedIfGone is { } h && gone.Contains(h));
    }
    public override string ToString() => $"NotLive({string.Join(",", Headers)})";
}

internal sealed record OperationPart(Guid OperationId) : BalancePrimitive
{
    internal override IEnumerable<Guid> OperationsRead => [OperationId];
    internal override void Apply(GuardImage image)
    {
        var rows = image.Operations.GetValueOrDefault(OperationId) ?? new HashSet<Guid>();
        foreach (var leg in image.Work.Where(l => rows.Contains(l.HeaderId)))
        {
            leg.Hidden = true;
            leg.DroppedIfGone = leg.HeaderId;
        }
        foreach (var leg in image.Work.Where(l => l.MergedInto is { } w && rows.Contains(w))) leg.LiveIfGone = leg.MergedInto;
        if (image.Gone is not { } gone) return;
        image.Work.RemoveAll(l => l.DroppedIfGone is { } h && gone.Contains(h));
        foreach (var leg in image.Work.Where(l => l.LiveIfGone is { } w && gone.Contains(w)))
        {
            leg.Merged = false;
            leg.MergedInto = null;
        }
    }
    public override string ToString() => $"NotLiveOperation({OperationId})";
}

internal sealed record LivePart(IReadOnlyList<Guid> Headers) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Headers;
    internal override void Apply(GuardImage image)
    {
        var set = Headers.ToHashSet();
        foreach (var leg in image.Work.Where(l => set.Contains(l.HeaderId))) leg.Hidden = false;
    }
    public override string ToString() => $"Live({string.Join(",", Headers)})";
}

internal sealed record MovesToPart(Guid Header, DateOnly Day) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => [Header];
    internal override void Apply(GuardImage image)
    {
        foreach (var leg in image.Of(Header)) leg.Day = Day;
    }
    public override string ToString() => $"MovesTo({Header},{Day:yyyy-MM-dd})";
}

internal sealed record LosersPart(IReadOnlyList<Guid> Winners) : BalancePrimitive
{
    internal override IEnumerable<Guid> WinnersRead => Winners;
    internal override void Apply(GuardImage image)
    {
        // The before-image holds the losers' legs, read by is_merged_into.
        var winners = Winners.ToHashSet();
        foreach (var leg in image.Work.Where(l => l.MergedInto is { } w && winners.Contains(w))) leg.LiveIfGone = leg.MergedInto;
        if (image.Gone is not { } gone) return;
        foreach (var leg in image.Work.Where(l => l.LiveIfGone is { } w && gone.Contains(w)))
        {
            leg.Merged = false;
            leg.MergedInto = null;
        }
    }
    public override string ToString() => $"Losers({string.Join(",", Winners)})";
}

internal sealed record ReplacePart(Guid Header, IReplaceRule Rule) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => [Header];
    internal override IEnumerable<Guid> AccountsNamed => Rule.AccountsNamed;
    internal override void Apply(GuardImage image)
    {
        var before = image.Of(Header).ToList();
        var expected = Rule.Expected(before, image.Accounts);
        image.Work.RemoveAll(l => l.HeaderId == Header);
        image.Work.AddRange(expected);
    }
    public override string ToString() => $"Replace({Header},{Rule.GetType().Name})";
}

internal sealed record RepointAccountPart(Guid From, Guid To, IReadOnlyList<Guid>? Headers) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Headers ?? [];
    internal override IEnumerable<Guid> AccountsRead => Headers is null ? [From] : [];
    internal override IEnumerable<Guid> AccountsNamed => [From, To];
    internal override IEnumerable<Guid> AccountsTouchable => Headers is null ? [From, To] : [];
    internal override void Apply(GuardImage image)
    {
        var to = image.Accounts[To];
        var set = Headers?.ToHashSet();
        // A moved leg takes its new account's facts and loses its reconciliation status
        // (ADR-0082). A posting read whole has both its legs in the image, so the other
        // leg's cell is worked out from the moved one there; a leg read alone from an
        // account (a category merge) moves from one category to another, so the other leg
        // of its posting counts where it did.
        foreach (var leg in image.Work.Where(l => l.AccountId == From && (set is null || set.Contains(l.HeaderId))))
        {
            leg.AccountId = To;
            leg.IsCategory = to.IsCategory;
            leg.Currency = to.Currency;
            leg.ReconCleared = false;
        }
    }
    public override string ToString() => $"RepointAccount({From}->{To}{(Headers is null ? "" : $",{Headers.Count} headers")})";
}

internal sealed record RelabelPart(IReadOnlyDictionary<Guid, string> To, IReadOnlyList<Guid> Headers) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Headers;
    internal override IEnumerable<Guid> AccountsNamed => To.Keys;
    internal override void Apply(GuardImage image)
    {
        // A category leg keys by its posting's real legs in the image (Frame.KeyOf), which
        // the headers read whole put there: re-keying the real legs moves it with them.
        foreach (var leg in image.Work.Where(l => To.ContainsKey(l.AccountId)))
            leg.Currency = To[leg.AccountId];
    }
    public override string ToString() =>
        $"Relabel({string.Join(",", To.Select(t => $"{t.Key}->{t.Value}"))},{Headers.Count} headers)";
}

internal sealed record RepointSecurityPart(Guid From, Guid To) : BalancePrimitive
{
    internal override IEnumerable<Guid> SecuritiesRead => [From];
    internal override IEnumerable<Guid> SecuritiesTouchable => [From, To];
    internal override void Apply(GuardImage image)
    {
        foreach (var leg in image.Work.Where(l => l.SecurityId == From)) leg.SecurityId = To;
    }
    public override string ToString() => $"RepointSecurity({From}->{To})";
}

internal sealed record MirrorPart(IReadOnlyList<Guid> Headers) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Headers;
    internal override void Apply(GuardImage image)
    {
        var set = Headers.ToHashSet();
        foreach (var posting in image.Work.Where(l => set.Contains(l.HeaderId)).GroupBy(l => (l.HeaderId, l.PostingIndex)))
        {
            var lines = posting.ToList();
            var real = lines.Where(l => !l.IsCategory).ToList();
            var category = lines.Where(l => l.IsCategory).ToList();
            if (real.Count == 1 && category.Count == 1) category[0].Amount = -real[0].Amount;
        }
    }
    public override string ToString() => $"MirrorCategoryLines({Headers.Count} headers)";
}

internal sealed record SetReconPart(Guid Account, IReadOnlyList<Guid> Headers, bool Cleared) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Headers;
    internal override void Apply(GuardImage image)
    {
        var set = Headers.ToHashSet();
        foreach (var leg in image.Work.Where(l => l.AccountId == Account && set.Contains(l.HeaderId))) leg.ReconCleared = Cleared;
    }
    public override string ToString() => $"SetRecon({Account},{Headers.Count} headers,{(Cleared ? "cleared" : "not cleared")})";
}

internal sealed record InsertsPart(int Count, bool Compared, IReadOnlyList<FrameLeg> Legs) : BalancePrimitive
{
    internal override int InsertsAllowed => Count;
    internal override IEnumerable<Guid> AccountsNamed => Legs.Select(l => l.AccountId);
    internal override void Apply(GuardImage image) => image.Work.AddRange(Legs.Select(l => l.Clone()));
    public override string ToString() => $"Inserts({Count}{(Compared ? ",compared" : "")}{(Legs.Count == 0 ? "" : $",{Legs.Count} legs")})";
}

internal sealed record FreeBasisPart(IReadOnlyList<Guid> Headers) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Headers;
    internal override void Apply(GuardImage image)
    {
        var set = Headers.ToHashSet();
        foreach (var leg in image.Work.Where(l => set.Contains(l.HeaderId) && l.Holdings)) leg.FreeAmount = true;
    }
    public override string ToString() => $"FreeBasis({string.Join(",", Headers)})";
}

internal sealed record LaterTransfersPart(Db.LaterTransfers Set) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Set.Declared;
    internal override void Apply(GuardImage image)
    {
        var set = Set.Declared.ToHashSet();
        foreach (var leg in image.Work.Where(l => set.Contains(l.HeaderId) && l.Holdings)) leg.FreeAmount = true;
    }
    public override string ToString() => $"LaterTransfers({string.Join(",", Set.Declared)})";
}

internal sealed record InKindUnitPart(
    IReadOnlyList<Guid> Originals, DateOnly TransferDay, Guid TransferHeaderId,
    Guid SourceHoldingsId, Guid DestHoldingsId, Guid SecurityId, decimal Shares) : BalancePrimitive
{
    internal override IEnumerable<Guid> HeadersRead => Originals;
    internal override IEnumerable<Guid> AccountsNamed => [SourceHoldingsId, DestHoldingsId];
    /// <summary>The transfer, the source brokerage's correction and the destination's.</summary>
    internal override int InsertsAllowed => 3;

    internal override void Apply(GuardImage image)
    {
        var set = Originals.ToHashSet();
        var originals = image.Work.Where(l => set.Contains(l.HeaderId)).ToList();

        // Each account's net over the originals' cash and category legs, all days together.
        var net = Frame.Aggregate(originals.Where(l => !l.Holdings))
            .GroupBy(c => (c.Key.AccountId, c.Key.Currency))
            .Select(g => (g.Key.AccountId, g.Key.Currency,
                Live: g.Sum(c => c.Value.Live), Cleared: g.Sum(c => c.Value.Cleared)))
            .ToList();

        // The originals stay stored, hidden.
        foreach (var leg in originals) leg.Hidden = true;

        foreach (var (account, currency, live, cleared) in net.Where(n => n.Live != 0m || n.Cleared != 0m))
        {
            var key = new CellKey(account, null, TransferDay, currency);
            image.Deltas[key] = image.Deltas.GetValueOrDefault(key, CellSums.Zero) + new CellSums(live, cleared, live, 0m, 0m);
        }

        var source = image.Accounts[SourceHoldingsId];
        var dest = image.Accounts[DestHoldingsId];
        foreach (var (holdings, quantity) in new[] { (source, -Shares), (dest, Shares) })
        {
            var leg = RuleLegs.New(TransferHeaderId, 0, holdings, 0m, TransferDay, null,
                security: SecurityId, quantity: quantity, role: Coffer.Domain.Investment.PostingRoles.Security);
            leg.FreeAmount = true;
            image.Work.Add(leg);
        }
    }

    public override string ToString() => $"InKindUnit({Originals.Count} originals,transfer {TransferHeaderId},{TransferDay:yyyy-MM-dd})";
}

internal sealed record CellsPart(IReadOnlyDictionary<CellKey, CellSums> Deltas) : BalancePrimitive
{
    internal override void Apply(GuardImage image) => Frame.AddInto(image.Deltas, Deltas);
    public override string ToString() => $"Cells({Deltas.Count})";
}

internal sealed record ScopePart(GuardScope Scope) : BalancePrimitive
{
    internal override void Apply(GuardImage image) { }
    public override string ToString() => Scope.ToString();
}

internal sealed record UncheckedPart(string Reason) : BalancePrimitive
{
    internal override void Apply(GuardImage image) { }
    public override string ToString() => $"Unchecked({Reason})";
}
