namespace Coffer.Api.Db.Repositories;

/// <summary>
/// When an account's opening balance arrives: the one rule a report's valuation at a past
/// instant applies to the as-of cash it reads. The returns engine (at every instant, see the
/// remarks), the net-worth history, the overview's net worth on a past day and the
/// allocation at a past instant read it here. The managed loan split, which also reads a
/// past instant, does not (see the remarks).
/// </summary>
/// <remarks>
/// <para>The as-of cash read (<c>account_balance_as_of_instants</c>, and
/// <c>account_balances_as_of_now</c> for a past day's end) answers an instant before the
/// account's first posting with its opening balance, so on its own a non-zero opening
/// balance counts at every instant before that posting, before the account's start date
/// too (ADR-0085 Consequences). The functions stay as they are and each reader applies
/// this rule on top: the returns engine already compensates in C# for its brokerages, so a
/// change in the functions would take the balance out twice there.</para>
/// <para>The rule. A <em>funded</em> opening balance (<see cref="IsFunded"/>) is a non-zero
/// one with a start date (<c>opened_on</c>), the date the balance is as of. It arrives at
/// the start of that date, 00:00 UTC as the register stores a date, unless the account or
/// its holdings sibling posted earlier: the running balance starts from the opening
/// balance whatever the dates, so a posting before the start date already stands on it,
/// as the register shows, and there it is held from that posting. Only a live posting
/// counts (<see cref="NeededFxPairs.FirstLivePostingAsync"/>). Before it arrives the
/// account holds exactly nothing, never less. An opening balance with no start date has
/// no day it arrived, so it is held at every instant, as it always was; a zero one is
/// nothing whenever it arrives, so it has no arrival.</para>
/// <para>For the readers of a balance, the rule is for past instants. A current figure (the
/// overview's net worth for today, the sidebar's balances) counts every account's current
/// balance as the register shows it, one whose start date is after today included, so the
/// net-worth history's point at the caller's today holds every account too, and stays the
/// overview's figure
/// (<see cref="AccountsReportingRepository.NetWorthHistoryAsync(Guid, DateTime, DateTime, Coffer.Api.Contracts.ReportTimeBucket, DateOnly?, CancellationToken)"/>),
/// and the allocation holds every brokerage's cash from the caller's now on.</para>
/// <para>The returns engine is the exception: it applies the rule at every instant, now
/// included. A funded opening balance is a contribution there, dated at its arrival, and
/// a balance held without the contribution that brings it in would read as gain. So at
/// now, a funded balance whose start date is after today and that no posting has brought
/// in earlier is in the overview's net worth, the history's point at today and the
/// allocation's cash, and not in the returns end value.</para>
/// <para>It is not for a figure that is the register's own running balance. A managed
/// loan's split reads the as-of cash at the payment's date for the balance owed, which
/// ADR-0078 defines as the register's running balance just before the payment; that
/// balance starts from the opening balance whatever the dates, so the split counts it
/// before the start date too, as the register does.</para>
/// </remarks>
internal static class OpeningBalanceArrival
{
    /// <summary>Whether an opening balance has a day it arrived: non-zero, with a start
    /// date it is as of.</summary>
    internal static bool IsFunded(decimal openingBalance, DateOnly? openedOn) =>
        openedOn is not null && openingBalance != 0m;

    /// <summary>
    /// The instant each funded opening balance among <paramref name="accounts"/> arrives,
    /// keyed by account, at timestamptz's resolution; an account that is not funded has no
    /// entry, and is held at every instant.
    /// </summary>
    /// <param name="earliestAsked">The earliest instant the caller will ask
    /// <see cref="HasArrived"/> about, or null for every balance's exact arrival, as the
    /// returns engine's since-inception anchor reads it. A balance whose start date is at
    /// or before it has arrived by every instant asked, whichever came first, its start
    /// date or an earlier posting, so its entry is its start date and its postings are not
    /// read.</param>
    /// <remarks>
    /// <para>One statement for the funded accounts whose start date is after
    /// <paramref name="earliestAsked"/>, each one's holdings sibling included
    /// (<see cref="NeededFxPairs.FirstLivePostingInstantByAccountAsync"/>), and none when
    /// there is no such account, as on a ledger whose opening balances are all zero or
    /// undated, as most imported ones are.</para>
    /// <para>The statement reads every leg of the accounts it is given, so the bound is what
    /// keeps it off a busy account on the home screen's reads: the overview's month-end and
    /// the thirteen-month series ask only about instants after the start date of every
    /// account opened before them, and read the legs of an account opened since, which has
    /// few. <c>NetWorthHistoryCostTests</c> (<c>4x-funded</c>) prints what it costs.</para>
    /// </remarks>
    internal static async Task<IReadOnlyDictionary<Guid, DateTime>> ArrivalsAsync(
        AppDbContext db, Guid ledgerId, IEnumerable<OpeningBalanceAccount> accounts, DateTime? earliestAsked,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(accounts);
        var funded = accounts.Where(a => IsFunded(a.OpeningBalance, a.OpenedOn)).ToList();
        var arrivals = new Dictionary<Guid, DateTime>(funded.Count);
        var unsettled = new List<OpeningBalanceAccount>(funded.Count);
        foreach (var a in funded)
        {
            // The arrival is never later than the start date, so a start date at or before
            // the earliest instant asked answers every question the arrival would.
            if (earliestAsked is { } first && Opened(a) <= first) arrivals[a.Id] = Opened(a);
            else unsettled.Add(a);
        }
        if (unsettled.Count == 0) return arrivals;

        var firstPosted = await NeededFxPairs.FirstLivePostingInstantByAccountAsync(
                db, ledgerId,
                [.. unsettled
                    .SelectMany(a => a.HoldingsAccountId is { } holdings ? [a.Id, holdings] : new[] { a.Id })
                    .Distinct()],
                cancellationToken)
            .ConfigureAwait(false);

        foreach (var a in unsettled)
        {
            var opened = Opened(a);
            var posted = Earlier(
                firstPosted.TryGetValue(a.Id, out var own) ? own : null,
                a.HoldingsAccountId is { } sibling && firstPosted.TryGetValue(sibling, out var held) ? held : null);
            arrivals[a.Id] = posted is { } p && InvestmentReportingRepository.ToTimestampScale(p) < opened
                ? InvestmentReportingRepository.ToTimestampScale(p)
                : opened;
        }
        return arrivals;
    }

    /// <summary>Whether <paramref name="accountId"/> holds its opening balance at
    /// <paramref name="instant"/>: from the instant it arrives on, and at every instant when
    /// it has no arrival (<see cref="ArrivalsAsync"/>). Before it, the account holds
    /// nothing.</summary>
    internal static bool HasArrived(IReadOnlyDictionary<Guid, DateTime> arrivals, Guid accountId, DateTime instant)
    {
        ArgumentNullException.ThrowIfNull(arrivals);
        return !arrivals.TryGetValue(accountId, out var arrives) || instant >= arrives;
    }

    /// <summary>The start of a funded balance's start date, 00:00 UTC as the register stores
    /// a date.</summary>
    private static DateTime Opened(OpeningBalanceAccount a) =>
        DateTime.SpecifyKind(a.OpenedOn!.Value.ToDateTime(TimeOnly.MinValue), DateTimeKind.Utc);

    private static DateTime? Earlier(DateTime? a, DateTime? b) =>
        a is null ? b : b is null ? a : (a.Value <= b.Value ? a : b);
}

/// <summary>What <see cref="OpeningBalanceArrival.ArrivalsAsync"/> reads of an account: its
/// id, its holdings sibling (null for any account without one), its opening balance and its
/// start date.</summary>
internal readonly record struct OpeningBalanceAccount(
    Guid Id, Guid? HoldingsAccountId, decimal OpeningBalance, DateOnly? OpenedOn);
