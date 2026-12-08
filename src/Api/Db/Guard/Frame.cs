namespace Coffer.Api.Db.Guard;

/// <summary>
/// Where a leg's money counts for the balance guard (ADR-0119): a cash or category
/// account on a UTC day, in one currency; or a holdings account and security on a UTC
/// day. No cell ever adds two currencies.
/// </summary>
/// <param name="AccountId">The leg's account.</param>
/// <param name="SecurityId">The security, on a holdings cell; null on every other.</param>
/// <param name="Day">The UTC calendar day of the leg's header's posted instant.</param>
/// <param name="Currency">The currency the leg's money is in, on a cell that is not a
/// holdings cell; null on a holdings cell, which counts shares and basis.</param>
internal readonly record struct CellKey(Guid AccountId, Guid? SecurityId, DateOnly Day, string? Currency)
{
    public override string ToString() => SecurityId is { } s
        ? $"{AccountId}/{s}/{Day:yyyy-MM-dd}"
        : $"{AccountId}/{Day:yyyy-MM-dd}/{Currency}";
}

/// <summary>
/// The five sums the balance guard keeps per cell (ADR-0119). A cell whose sums are all
/// zero equals a missing one.
/// </summary>
/// <param name="Live">Money on legs whose header is not hidden and not merged away (a
/// pending row counts, as in the balance walk).</param>
/// <param name="Cleared">Money on live legs that are not pending and are cleared.</param>
/// <param name="Stored">Money on every leg, hidden and merged-away ones included.</param>
/// <param name="LiveQty">Shares on live legs of a holdings cell.</param>
/// <param name="StoredQty">Shares on every leg of a holdings cell.</param>
internal readonly record struct CellSums(decimal Live, decimal Cleared, decimal Stored, decimal LiveQty, decimal StoredQty)
{
    public static readonly CellSums Zero = new(0m, 0m, 0m, 0m, 0m);

    public bool IsZero => Live == 0m && Cleared == 0m && Stored == 0m && LiveQty == 0m && StoredQty == 0m;

    public static CellSums operator +(CellSums a, CellSums b) =>
        new(a.Live + b.Live, a.Cleared + b.Cleared, a.Stored + b.Stored, a.LiveQty + b.LiveQty, a.StoredQty + b.StoredQty);

    public static CellSums operator -(CellSums a, CellSums b) =>
        new(a.Live - b.Live, a.Cleared - b.Cleared, a.Stored - b.Stored, a.LiveQty - b.LiveQty, a.StoredQty - b.StoredQty);

    /// <summary>Exact equality, every sum. Decimal equality ignores scale, so a figure
    /// written to two places equals the same figure written to one: the guard compares
    /// values, never how many places a figure was written with.</summary>
    public bool SameAs(CellSums other) =>
        Live == other.Live && Cleared == other.Cleared && Stored == other.Stored
        && LiveQty == other.LiveQty && StoredQty == other.StoredQty;
}

/// <summary>
/// One leg as the balance guard reads it (ADR-0119): its money, shares and account, the
/// facts of its header that decide which sums it counts in, and the facts of its own
/// account and of the other leg of its posting that decide its cell's currency. Templates
/// are never read: no sum counts them.
/// </summary>
/// <remarks>
/// Mutable, because the guard works out the after-state a writer declared by changing a
/// copy of the before-image. <see cref="FreeAmount"/> marks a holdings leg whose amount
/// the declaration leaves to the writer (a transfer's basis, which the in-kind checks pin);
/// <see cref="DroppedIfGone"/> and <see cref="LiveIfGone"/> carry what depends on the
/// after-state: a header removed by the write, and a merge winner deleted by it.
/// </remarks>
internal sealed class FrameLeg
{
    public Guid LegId { get; set; }
    public Guid HeaderId { get; set; }
    public int PostingIndex { get; set; }
    public Guid AccountId { get; set; }
    public decimal Amount { get; set; }
    /// <summary>The investment posting role (<c>security</c>, <c>income</c>,
    /// <c>transfer</c>, <c>fee</c>); null on a bank leg. Not in any sum: a rule matches
    /// legs by it.</summary>
    public string? PostingRole { get; set; }
    public Guid? SecurityId { get; set; }
    public decimal? Quantity { get; set; }
    public DateOnly Day { get; set; }
    public bool Hidden { get; set; }
    public bool Merged { get; set; }
    /// <summary>The header's merge winner, when it is merged away.</summary>
    public Guid? MergedInto { get; set; }
    public bool Pending { get; set; }
    public bool ReconCleared { get; set; }
    public bool IsCategory { get; set; }
    public string Currency { get; set; } = "";
    /// <summary>The lowest currency code among the posting's other legs on a real account,
    /// as the store holds them; null when none is real, or the posting has no other leg in
    /// the store (mid-write, before its completeness is checked at commit). A rule on
    /// currency, not on which leg, so every read and every image keys a leg alike, however
    /// the rows come back.</summary>
    public string? RealSiblingCurrency { get; set; }

    /// <summary>A currency the declaration states for this leg's cell outright, for a
    /// leg the guard makes up rather than reads (a convert's per-account day deltas).</summary>
    public string? CurrencyOverride { get; set; }

    /// <summary>Set on a holdings leg whose amount the declaration does not fix
    /// (<see cref="BalanceEffect.FreeBasis"/>): its header's amounts in its holdings cells
    /// are taken from the after-state, its shares are still compared.</summary>
    public bool FreeAmount { get; set; }

    /// <summary>The header this row disappears with if the write removed it: a declared
    /// delete or hide leaves the stored sum only when the row no longer exists.</summary>
    public Guid? DroppedIfGone { get; set; }

    /// <summary>The merge winner whose deletion makes this merged-away row live again
    /// (the database's SET NULL on <c>is_merged_into</c>).</summary>
    public Guid? LiveIfGone { get; set; }

    /// <summary>The holdings predicate (the bulk writers' own): a security and a share count.</summary>
    public bool Holdings => SecurityId is not null && Quantity is not null;

    public bool Live => !Hidden && !Merged;

    public bool Cleared => Live && !Pending && ReconCleared;

    public FrameLeg Clone() => (FrameLeg)MemberwiseClone();
}

/// <summary>
/// The guard's one statement of where a leg counts and what it adds (ADR-0119). Every
/// cell the guard compares is built here, from legs read from the store or made up by a
/// declaration, so the read and the expectation cannot disagree about the rule.
/// </summary>
internal static class Frame
{
    /// <summary>
    /// The cell of <paramref name="leg"/>, given the other leg of its posting in the same
    /// image when there is one. A holdings leg counts in (account, security, day). Any
    /// other leg counts in its account's day, in its account's currency, except a leg on a
    /// category, which carries the money of the real account on its posting's other side
    /// and so counts in that account's currency; a category leg across from another
    /// category counts in its own (ADR-0114 D5).
    /// </summary>
    /// <remarks>Across from several real legs (a posting of three or more lines), a category
    /// leg counts in the lowest of their currencies. The real legs are taken from
    /// <paramref name="siblings"/>, the other legs of the posting in the same set, when any
    /// of them is real, so an image whose rule moved a real leg to another account keys its
    /// category leg by where the real leg now is; otherwise from what the leg was read with.</remarks>
    public static CellKey KeyOf(FrameLeg leg, IEnumerable<FrameLeg> siblings)
    {
        ArgumentNullException.ThrowIfNull(leg);
        ArgumentNullException.ThrowIfNull(siblings);
        if (leg.Holdings) return new CellKey(leg.AccountId, leg.SecurityId, leg.Day, null);
        if (leg.CurrencyOverride is { } forced) return new CellKey(leg.AccountId, null, leg.Day, forced);
        if (!leg.IsCategory) return new CellKey(leg.AccountId, null, leg.Day, leg.Currency);
        var inSet = siblings.Where(s => !s.IsCategory).Select(s => s.Currency).Order(StringComparer.Ordinal).FirstOrDefault();
        return new CellKey(leg.AccountId, null, leg.Day, inSet ?? leg.RealSiblingCurrency ?? leg.Currency);
    }

    /// <summary>What <paramref name="leg"/> adds to its cell's five sums.</summary>
    public static CellSums SumsOf(FrameLeg leg)
    {
        var qty = leg.Holdings ? leg.Quantity!.Value : 0m;
        return new CellSums(
            Live: leg.Live ? leg.Amount : 0m,
            Cleared: leg.Cleared ? leg.Amount : 0m,
            Stored: leg.Amount,
            LiveQty: leg.Live ? qty : 0m,
            StoredQty: qty);
    }

    /// <summary>
    /// Every cell <paramref name="legs"/> occupy and the five sums they add to each. A
    /// leg's posting sibling is the other leg of its (header, posting) in the same set when
    /// there is one, else the sibling facts the leg was read with.
    /// </summary>
    public static Dictionary<CellKey, CellSums> Aggregate(IEnumerable<FrameLeg> legs)
    {
        var list = legs as IReadOnlyList<FrameLeg> ?? legs.ToList();
        var postings = list.GroupBy(l => (l.HeaderId, l.PostingIndex))
            .ToDictionary(g => g.Key, g => g.ToList());
        var cells = new Dictionary<CellKey, CellSums>();
        foreach (var leg in list)
        {
            var siblings = postings[(leg.HeaderId, leg.PostingIndex)].Where(o => !ReferenceEquals(o, leg) && o.LegId != leg.LegId);
            var key = KeyOf(leg, siblings);
            cells[key] = cells.GetValueOrDefault(key, CellSums.Zero) + SumsOf(leg);
        }
        return cells;
    }

    /// <summary>The cells <paramref name="legs"/> occupy, without their sums.</summary>
    public static IEnumerable<CellKey> CellsOf(IEnumerable<FrameLeg> legs) => Aggregate(legs).Keys;

    /// <summary>Add <paramref name="b"/> into <paramref name="a"/>, cell by cell, scaled by
    /// <paramref name="sign"/>.</summary>
    public static void AddInto(Dictionary<CellKey, CellSums> a, IReadOnlyDictionary<CellKey, CellSums> b, int sign = 1)
    {
        foreach (var (key, sums) in b)
            a[key] = sign >= 0 ? a.GetValueOrDefault(key, CellSums.Zero) + sums : a.GetValueOrDefault(key, CellSums.Zero) - sums;
    }
}
