using Coffer.Api.Contracts;

namespace Coffer.Api.Db.Guard;

/// <summary>
/// The legs a rule makes up for a header's after-state, with the header's own facts
/// (hidden, merged, pending) carried from its before-image.
/// </summary>
internal static class RuleLegs
{
    /// <summary>A leg of <paramref name="header"/>'s after-state.</summary>
    public static FrameLeg New(
        Guid header, int posting, AccountFact account, decimal amount, DateOnly day, FrameLeg? flags,
        bool reconCleared = false, Guid? security = null, decimal? quantity = null, string? role = null) => new()
        {
            LegId = Guid.NewGuid(),
            HeaderId = header,
            PostingIndex = posting,
            AccountId = account.Id,
            Amount = amount,
            PostingRole = role,
            SecurityId = security,
            Quantity = quantity,
            Day = day,
            Hidden = flags?.Hidden ?? false,
            Merged = flags?.Merged ?? false,
            MergedInto = flags?.MergedInto,
            Pending = flags?.Pending ?? false,
            ReconCleared = reconCleared,
            IsCategory = account.IsCategory,
            Currency = account.Currency,
        };

    /// <summary>The day a request's posted date leaves a header on: the request's UTC day
    /// when it names another day than the stored one, the stored day otherwise
    /// (<see cref="HeaderDates"/>).</summary>
    public static DateOnly Day(DateOnly stored, bool carried, DateTime? requested) =>
        carried && requested is { } r && HeaderDates.UtcDay(r) != stored ? HeaderDates.UtcDay(r) : stored;

    /// <summary>A posting between two real accounts in different currencies carries two
    /// amounts; every other posting mirrors (ADR-0114 D13).</summary>
    public static bool TwoAmounts(AccountFact a, AccountFact b) =>
        !a.IsCategory && !b.IsCategory && !string.Equals(a.Currency, b.Currency, StringComparison.Ordinal);
}

/// <summary>
/// The bank edit's contract (ADR-0025, ADR-0114 D13, ADR-0082), restated for the guard:
/// <list type="bullet">
/// <item>the header moves to the request's day when it names another day than the stored
/// one, otherwise it stays on its day;</item>
/// <item>with no postings, every leg keeps its account, amount and status;</item>
/// <item>with postings, each item is one leg on the source account (its amount) and one on
/// its counterparty: the counterparty amount when both are real accounts in different
/// currencies, the amount negated otherwise;</item>
/// <item>a leg kept by its id keeps its reconciliation status while it stays on its
/// account; a new or repointed leg has none.</item>
/// </list>
/// The merge branch is declared on its own (a loser leaving, the winner moving).
/// </summary>
internal sealed class BankPatchRule(PatchTransactionRequest request) : IReplaceRule
{
    public IReadOnlyCollection<Guid> AccountsNamed =>
        request.Postings is { } p ? [p.SourceAccountId, .. p.Items.Select(i => i.CounterpartyAccountId)] : [];

    public IReadOnlyList<FrameLeg> Expected(IReadOnlyList<FrameLeg> before, IReadOnlyDictionary<Guid, AccountFact> accounts)
    {
        if (before.Count == 0) return [];
        var flags = before[0];
        var day = RuleLegs.Day(flags.Day, request.HasPostedAt, request.PostedAt);
        if (request.Postings is not { } postings)
        {
            return [.. before.Select(l =>
            {
                var copy = l.Clone();
                copy.Day = day;
                return copy;
            })];
        }

        var source = accounts[postings.SourceAccountId];
        var byId = before.ToDictionary(l => l.LegId);
        var legs = new List<FrameLeg>();
        for (var i = 0; i < postings.Items.Count; i++)
        {
            var item = postings.Items[i];
            var counterparty = accounts[item.CounterpartyAccountId];
            var kept = item.LegId is { } id && byId.TryGetValue(id, out var s) && s.AccountId == source.Id ? s : null;
            var keptOther = kept is null ? null : before.First(o => o.PostingIndex == kept.PostingIndex && o.LegId != kept.LegId);
            var otherAmount = RuleLegs.TwoAmounts(source, counterparty) && item.CounterpartyAmount is { } second ? second : -item.Amount;
            legs.Add(RuleLegs.New(flags.HeaderId, i, source, item.Amount, day, flags, kept?.ReconCleared ?? false));
            legs.Add(RuleLegs.New(flags.HeaderId, i, counterparty, otherAmount, day, flags,
                keptOther is not null && keptOther.AccountId == counterparty.Id && keptOther.ReconCleared));
        }
        return legs;
    }
}

/// <summary>
/// The single-posting recategorize's contract (ADR-0068), restated: the real leg stays as
/// stored, with its status; the category leg goes to the new category at the real leg's
/// amount negated, with no status.
/// </summary>
internal sealed class RecategorizeRule(Guid newCategoryId) : IReplaceRule
{
    public IReadOnlyCollection<Guid> AccountsNamed => [newCategoryId];

    public IReadOnlyList<FrameLeg> Expected(IReadOnlyList<FrameLeg> before, IReadOnlyDictionary<Guid, AccountFact> accounts)
    {
        var real = before.Single(l => !l.IsCategory);
        var category = accounts[newCategoryId];
        return [real.Clone(), RuleLegs.New(real.HeaderId, real.PostingIndex, category, -real.Amount, real.Day, real)];
    }
}

/// <summary>
/// The split recategorize's contract (ADR-0068 slice E), restated: every leg on the source
/// account stays as stored, with its status; every other leg on <c>from</c> goes to
/// <c>to</c>, with no status; every other leg on a category carries its posting's source
/// leg negated, and a leg on a real account in another currency keeps its own figure; a
/// leg that stays on its account keeps its status.
/// </summary>
internal sealed class SplitRecategorizeRule(Guid sourceAccountId, Guid fromCategoryId, Guid toCategoryId) : IReplaceRule
{
    public IReadOnlyCollection<Guid> AccountsNamed => [sourceAccountId, fromCategoryId, toCategoryId];

    public IReadOnlyList<FrameLeg> Expected(IReadOnlyList<FrameLeg> before, IReadOnlyDictionary<Guid, AccountFact> accounts)
    {
        var source = accounts[sourceAccountId];
        var legs = new List<FrameLeg>();
        foreach (var posting in before.GroupBy(l => l.PostingIndex))
        {
            var src = posting.First(l => l.AccountId == sourceAccountId);
            var other = posting.First(l => l.LegId != src.LegId);
            var moves = other.IsCategory && other.AccountId == fromCategoryId;
            var account = moves ? accounts[toCategoryId] : accounts[other.AccountId];
            var amount = RuleLegs.TwoAmounts(source, account) ? other.Amount : -src.Amount;
            legs.Add(src.Clone());
            legs.Add(RuleLegs.New(src.HeaderId, src.PostingIndex, account, amount, src.Day, src, !moves && other.ReconCleared));
        }
        return legs;
    }
}
