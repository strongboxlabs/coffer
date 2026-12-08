using Coffer.Domain.Money;

namespace Coffer.Api.Db.Guard;

/// <summary>
/// The pull's promote-on-clear contract (ADR-0114 D13, D15), restated for the guard, from
/// the bank's figure and the row as the locked before-image holds it, never from what the
/// pull read before the lock:
/// <list type="bullet">
/// <item>the row stops being pending;</item>
/// <item>on a row of one posting, the synced leg (the one on the synced account, or on a row
/// moved since, the one on its originating account) takes the bank's figure fitted to its
/// account's currency, half away from zero; every other leg on a category, or on a real
/// account in the synced leg's currency, takes its negation; a leg on a real account in
/// another currency (a transfer's far leg) keeps its own;</item>
/// <item>a split, a row with no leg on either account and a row with a holdings leg keep
/// their amounts.</item>
/// </list>
/// A row that is not pending in the before-image is left exactly as it is: a promotion
/// planned before the lock that has gone stale is refused, not applied.
/// </summary>
internal sealed class PromoteRule(Guid syncedAccountId, decimal bankAmount, Guid? originatingAccountId) : IReplaceRule
{
    public IReadOnlyCollection<Guid> AccountsNamed => [syncedAccountId];

    public IReadOnlyList<FrameLeg> Expected(IReadOnlyList<FrameLeg> before, IReadOnlyDictionary<Guid, AccountFact> accounts)
    {
        var legs = before.Select(l => l.Clone()).ToList();
        if (legs.Count == 0 || !legs.All(l => l.Pending)) return legs;
        foreach (var leg in legs) leg.Pending = false;

        var side = legs.Where(l => l.AccountId == syncedAccountId).ToList();
        if (side.Count == 0 && originatingAccountId is { } owner) side = [.. legs.Where(l => l.AccountId == owner)];
        if (side.Count == 0 || legs.Select(l => l.PostingIndex).Distinct().Count() > 1 || legs.Any(l => l.Holdings))
            return legs;

        var synced = side[0];
        var amount = CurrencyMinorUnits.RoundAwayFromZero(bankAmount, synced.Currency);
        foreach (var leg in legs)
        {
            if (ReferenceEquals(leg, synced)) leg.Amount = amount;
            else if (leg.IsCategory || string.Equals(leg.Currency, synced.Currency, StringComparison.Ordinal)) leg.Amount = -amount;
        }
        return legs;
    }
}
