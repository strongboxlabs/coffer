using Coffer.Api.Contracts;
using Coffer.Domain.Investment;
using Coffer.Domain.Money;

namespace Coffer.Api.Db.Guard;

/// <summary>
/// The investment edit's contract (ADR-0029, ADR-0114 D13), restated for the guard as the
/// action table, apart from the builder: a builder change that moves money is refused until
/// this table changes with it.
/// </summary>
/// <remarks>
/// <para>B is the brokerage, H its holdings account, C the category, F the fee account, X
/// the transfer account. P is the amount when one is sent, otherwise price times the shares'
/// absolute value rounded once at B's places, half away from zero. A fee applies only when
/// both its account and amount are sent: B −Fe, F +Fe. X takes the transfer amount when it is
/// a real account in another currency than B, the mirror otherwise.</para>
/// <list type="table">
/// <item><term>buy</term><description>B −P; H +P, +shares</description></item>
/// <item><term>sell</term><description>B +P; H −P, shares (negative)</description></item>
/// <item><term>buyx</term><description>B −P, H +P, +shares; B +P, X −P</description></item>
/// <item><term>sellx</term><description>B +P, H −P, shares; B −P, X +P</description></item>
/// <item><term>dividend_cash</term><description>B +A, C −A</description></item>
/// <item><term>dividend_reinvest</term><description>B +P, C −P; B −P, H +P, +shares</description></item>
/// <item><term>divx</term><description>B +A, C −A; B −A, X +A</description></item>
/// <item><term>transfer</term><description>B +A, X −A (no fee)</description></item>
/// <item><term>misc</term><description>B +A, C −A</description></item>
/// <item><term>transfer_shares</term><description>both brokerages 0; source H −shares,
/// destination H +shares, basis free (the in-kind checks pin it)</description></item>
/// </list>
/// <para>A leg is cleared after the edit when the edit reuses a cleared leg for it: the
/// first stored leg, in posting order, on the same account with the same posting role and
/// security. A transfer of shares reuses no leg.</para>
/// </remarks>
internal sealed class InvestmentPatchRule(PatchInvestmentTransactionRequest request, string? storedAction) : IReplaceRule
{
    public IReadOnlyCollection<Guid> AccountsNamed =>
        [.. new[] { request.BrokerageAccountId, request.CategoryAccountId, request.TransferAccountId, request.FeeAccountId }
            .Where(a => a is not null).Select(a => a!.Value)];

    /// <summary>Every action the table holds a row for; a catalog test holds it to
    /// <see cref="LedgerActions"/>.</summary>
    internal static readonly IReadOnlySet<string> Actions = new HashSet<string>(StringComparer.Ordinal)
    {
        LedgerActions.Buy, LedgerActions.Sell, LedgerActions.BuyXfr, LedgerActions.SellXfr,
        LedgerActions.DividendCash, LedgerActions.DividendReinvest, LedgerActions.DivXfr,
        LedgerActions.Transfer, LedgerActions.Misc, LedgerActions.TransferShares,
    };

    private sealed record Spec(int Posting, Guid Account, decimal Amount, string Role, Guid? Security, decimal? Quantity, bool Free = false);

    public IReadOnlyList<FrameLeg> Expected(IReadOnlyList<FrameLeg> before, IReadOnlyDictionary<Guid, AccountFact> accounts)
    {
        var flags = before.FirstOrDefault();
        var storedDay = flags?.Day ?? HeaderDates.UtcDay(request.PostedAt ?? DateTime.UnixEpoch);
        var day = RuleLegs.Day(storedDay, request.PostedAt is not null, request.PostedAt);
        var action = request.Action ?? storedAction
            ?? throw new InvalidOperationException("An investment edit names no action.");
        if (!Actions.Contains(action))
            throw new BalanceGuardViolation(BalanceWriter.InvestmentPatch, Guid.Empty, nameof(InvestmentPatchRule),
                $"the action table has no row for {action}", [action]);

        var b = accounts[request.BrokerageAccountId!.Value];
        var h = b.HoldingsAccountId!.Value;
        var shares = request.Shares;
        decimal P() => request.Amount
            ?? CurrencyMinorUnits.RoundAwayFromZero((request.Price ?? 0m) * Math.Abs(shares!.Value), b.Currency);
        decimal ToX(decimal mirror)
        {
            var x = accounts[request.TransferAccountId!.Value];
            return RuleLegs.TwoAmounts(b, x) && request.TransferAmount is { } t ? t : mirror;
        }

        var specs = new List<Spec>();
        var p = 0;
        void Pair(Guid cash, decimal cashAmount, Guid other, decimal otherAmount, string role,
            Guid? cashSecurity = null, Guid? otherSecurity = null, decimal? otherQty = null, bool free = false)
        {
            specs.Add(new Spec(p, cash, cashAmount, role, cashSecurity, null));
            specs.Add(new Spec(p, other, otherAmount, role, otherSecurity, otherQty, free));
            p++;
        }
        var sec = request.SecurityId;
        switch (action)
        {
            case LedgerActions.Buy:
                Pair(b.Id, -P(), h, P(), PostingRoles.Security, otherSecurity: sec, otherQty: shares);
                break;
            case LedgerActions.Sell:
                Pair(b.Id, P(), h, -P(), PostingRoles.Security, otherSecurity: sec, otherQty: shares);
                break;
            case LedgerActions.BuyXfr:
                Pair(b.Id, -P(), h, P(), PostingRoles.Security, otherSecurity: sec, otherQty: shares);
                Pair(b.Id, P(), request.TransferAccountId!.Value, ToX(-P()), PostingRoles.Transfer);
                break;
            case LedgerActions.SellXfr:
                Pair(b.Id, P(), h, -P(), PostingRoles.Security, otherSecurity: sec, otherQty: shares);
                Pair(b.Id, -P(), request.TransferAccountId!.Value, ToX(P()), PostingRoles.Transfer);
                break;
            case LedgerActions.DividendCash:
            case LedgerActions.Misc:
                Pair(b.Id, request.Amount!.Value, request.CategoryAccountId!.Value, -request.Amount!.Value, PostingRoles.Income, cashSecurity: sec);
                break;
            case LedgerActions.DividendReinvest:
                Pair(b.Id, P(), request.CategoryAccountId!.Value, -P(), PostingRoles.Income, cashSecurity: sec);
                Pair(b.Id, -P(), h, P(), PostingRoles.Security, otherSecurity: sec, otherQty: shares);
                break;
            case LedgerActions.DivXfr:
                Pair(b.Id, request.Amount!.Value, request.CategoryAccountId!.Value, -request.Amount!.Value, PostingRoles.Income, cashSecurity: sec);
                Pair(b.Id, -request.Amount!.Value, request.TransferAccountId!.Value, ToX(request.Amount!.Value), PostingRoles.Transfer);
                break;
            case LedgerActions.Transfer:
                Pair(b.Id, request.Amount!.Value, request.TransferAccountId!.Value, ToX(-request.Amount!.Value), PostingRoles.Transfer);
                break;
            case LedgerActions.TransferShares:
            {
                var dest = accounts[request.TransferAccountId!.Value];
                Pair(b.Id, 0m, h, 0m, PostingRoles.Security, otherSecurity: sec, otherQty: -shares!.Value, free: true);
                Pair(dest.Id, 0m, dest.HoldingsAccountId!.Value, 0m, PostingRoles.Security, otherSecurity: sec, otherQty: shares!.Value, free: true);
                break;
            }
        }
        if (action != LedgerActions.Transfer && action != LedgerActions.TransferShares
            && request.FeeAccountId is { } fee && request.FeeAmount is { } feeAmount)
            Pair(b.Id, -feeAmount, fee, feeAmount, PostingRoles.Fee, cashSecurity: sec);

        // Leg identity (ADR-0082): the edit keeps a stored leg for each new one on the same
        // account, role and security, first match in posting order, and a kept leg keeps
        // its reconciliation row. A transfer of shares is rebuilt from new legs.
        var pool = action == LedgerActions.TransferShares
            ? []
            : before.OrderBy(l => l.PostingIndex).ThenBy(l => l.LegId).ToList();
        var header = flags?.HeaderId ?? Guid.Empty;
        var legs = new List<FrameLeg>(specs.Count);
        foreach (var s in specs)
        {
            var match = pool.FirstOrDefault(l => l.AccountId == s.Account && l.PostingRole == s.Role && l.SecurityId == s.Security);
            if (match is not null) pool.Remove(match);
            var leg = RuleLegs.New(header, s.Posting, accounts[s.Account], s.Amount, day, flags,
                match?.ReconCleared ?? false, s.Security, s.Quantity, s.Role);
            leg.FreeAmount = s.Free;
            legs.Add(leg);
        }
        return legs;
    }
}
