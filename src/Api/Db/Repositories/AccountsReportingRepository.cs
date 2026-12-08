using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// Account-catalog + net-worth reads for the MCP tools (ADR-0063 §D5 v2).
/// Balances are Overview-consistent: cash (the shared
/// <see cref="AccountBalancesRepository"/> definition) plus holdings market value
/// for investment accounts (the shared
/// <see cref="InvestmentReportingRepository.MarketValueByAccountAsync"/>). Net
/// worth delegates to <see cref="OverviewRepository"/> so it matches the app's
/// Overview screen exactly. LINQ/EF, no raw SQL.
/// </summary>
public sealed class AccountsReportingRepository
{
    private readonly AppDbContext _db;
    private readonly AccountBalancesRepository _balances;
    private readonly InvestmentReportingRepository _investmentReporting;
    private readonly OverviewRepository _overview;

    public AccountsReportingRepository(
        AppDbContext db,
        AccountBalancesRepository balances,
        InvestmentReportingRepository investmentReporting,
        OverviewRepository overview)
    {
        _db = db;
        _balances = balances;
        _investmentReporting = investmentReporting;
        _overview = overview;
    }

    /// <summary>
    /// The account catalog. Excludes holdings-sibling shadow accounts (their value
    /// folds into the owning brokerage). Categories are included only when asked
    /// (their <see cref="AccountInfo.Balance"/> is null). Balances are MV-aware, and
    /// current on <paramref name="today"/>, the caller's local date as the register
    /// takes it (null for the register's fallback, which is what MCP gets).
    /// </summary>
    public async Task<IReadOnlyList<AccountInfo>> ListAccountsAsync(
        Guid ledgerId,
        bool includeCategories,
        bool includeInactive,
        string? type,
        DateOnly? today,
        CancellationToken cancellationToken = default)
    {
        var q = _db.Accounts.AsNoTracking().Where(a => a.LedgerId == ledgerId);
        if (!includeInactive) q = q.Where(a => a.IsActive);
        if (!includeCategories) q = q.Where(a => a.AccountType != "category");
        if (!string.IsNullOrWhiteSpace(type)) q = q.Where(a => a.AccountType == type);
        // Exclude holdings-sibling shadow accounts (same exclusion the overview
        // uses) — their value is folded into the brokerage, never standalone.
        q = q.Where(a => !_db.Accounts.Any(o =>
            o.LedgerId == ledgerId && o.HoldingsAccountId == a.Id));

        var accounts = await q
            .Select(a => new
            {
                a.Id,
                a.Name,
                a.AccountType,
                a.CategoryKind,
                a.ParentId,
                a.CurrencyCode,
                a.IsActive,
                a.TaxStatus,
                a.OpenedOn,
                a.HoldingsAccountId,
                a.CountsInNetWorth,
            })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        var cashBalances = await _balances
            .GetCurrentBalancesAsync(ledgerId, activeOnly: !includeInactive, today, cancellationToken)
            .ConfigureAwait(false);
        var mvByAccount = await _investmentReporting
            .MarketValueByAccountAsync(ledgerId, today, cancellationToken)
            .ConfigureAwait(false);
        var folderByAccount = await _db.AccountFolderMembers.AsNoTracking()
            .Where(m => m.LedgerId == ledgerId)
            .Join(_db.AccountFolders, m => m.FolderId, f => f.Id,
                (m, f) => new { m.AccountId, FolderId = f.Id, f.Name })
            .ToDictionaryAsync(x => x.AccountId, cancellationToken)
            .ConfigureAwait(false);

        return accounts
            .Select(a =>
            {
                decimal? balance = null;
                IReadOnlyList<RateUnavailable> missing = RateReasons.None;
                if (a.AccountType != "category")
                {
                    balance = cashBalances.GetValueOrDefault(a.Id);
                    // The holdings value is already in the brokerage's currency: a
                    // position priced in another converted at the latest rate, and null
                    // when that rate is missing (ADR-0114 D7, D9).
                    if (a.AccountType == "investment" && a.HoldingsAccountId is { } sibling
                        && mvByAccount.TryGetValue(sibling, out var held))
                    {
                        balance = held.Amount is { } mv ? balance + mv : null;
                        missing = held.Unavailable;
                    }
                }
                var folder = folderByAccount.GetValueOrDefault(a.Id);
                return new AccountInfo(
                    a.Id, a.Name, a.AccountType, a.CategoryKind, a.ParentId,
                    a.CurrencyCode, a.IsActive, balance,
                    AccountClassifier.Classify(a.AccountType), a.TaxStatus, a.OpenedOn,
                    folder?.FolderId, folder?.Name, missing, a.CountsInNetWorth);
            })
            .OrderBy(a => a.Name, StringComparer.Ordinal)
            .ThenBy(a => a.Id)
            .ToList();
    }

    /// <summary>Net worth + per-account breakdown, delegating to the Overview
    /// computation (one definition; matches the Overview screen). MCP passes no date,
    /// so it gets the register's fallback. An account left out of net worth is in the
    /// breakdown with its flag, and in none of the net worth totals (FU-113).</summary>
    public async Task<McpNetWorth> NetWorthAsync(
        Guid ledgerId, DateOnly? today, CancellationToken cancellationToken = default)
    {
        var overview = await _overview.GetAsync(ledgerId, today, cancellationToken).ConfigureAwait(false);
        var breakdown = overview.AccountGroups
            .SelectMany(g => g.Accounts)
            .Select(a => new NetWorthLine(
                a.Id, a.Name, a.AccountType, AccountClassifier.Classify(a.AccountType), a.Balance,
                a.CurrencyCode, a.RateUnavailable, a.CountsInNetWorth))
            .OrderBy(a => a.Name, StringComparer.Ordinal)
            .ThenBy(a => a.AccountId)
            .ToList();
        return new McpNetWorth(
            overview.NetWorth,
            overview.TotalAssets,
            overview.TotalLiabilities,
            overview.InvestmentsValue,
            overview.CurrencyCode,
            breakdown,
            overview.RateUnavailable);
    }

    // Guards an LLM asking for e.g. a daily series over decades — 2 as-of feeder
    // calls per point, so an unbounded series is a real cost.
    private const int MaxHistoryPoints = 600;

    /// <summary>
    /// Net worth over time: net worth as of the END of each <paramref name="interval"/>
    /// period in [<paramref name="fromUtc"/>, <paramref name="toUtc"/>] (final
    /// point clamped to <paramref name="toUtc"/>), assembled from the mig-172
    /// as-of feeder — cash balance as of the instant + split-adjusted holdings
    /// market value — using the same account classification as <c>net_worth</c>
    /// (Overview-consistent; holdings-siblings folded into their brokerage, never
    /// double-counted). Before the register's now (the end of the caller's today, or of the
    /// server's UTC today when no date is sent), an account holds nothing at a point before
    /// its dated non-zero opening balance arrives (<see cref="OpeningBalanceArrival"/>); from
    /// that instant on every account is held, as the overview's current figure holds it.
    /// Only the accounts that count in net worth are summed (FU-113). Computed live
    /// (ADR-0008 mview stays deferred).
    /// </summary>
    /// <remarks><paramref name="toUtc"/> is INCLUSIVE here, the MCP tool's reading
    /// (ADR-0104 D5's exception for it); the Net worth report reads its range's end as
    /// exclusive and passes the last instant before it (<see cref="NetWorthReportAsync"/>).</remarks>
    public Task<NetWorthHistory> NetWorthHistoryAsync(
        Guid ledgerId,
        DateTime fromUtc,
        DateTime toUtc,
        ReportTimeBucket interval,
        CancellationToken cancellationToken = default) =>
        NetWorthHistoryAsync(ledgerId, fromUtc, toUtc, interval, today: null, cancellationToken);

    /// <inheritdoc cref="NetWorthHistoryAsync(Guid, DateTime, DateTime, ReportTimeBucket, CancellationToken)"/>
    /// <param name="today">The caller's local date. When sent, the series ends no
    /// later than the last instant the register does not call Scheduled
    /// (<see cref="ScheduledBoundary.LastCountedInstant"/>), so its last point is
    /// the overview's net worth for the same date. That point holds every account, as
    /// the overview's current figure does, one whose start date is after today included;
    /// the arrival rule decides only the points before it. Null leaves the window as
    /// asked, which is what MCP gets, and takes the server's today for the register's
    /// now (<see cref="ScheduledBoundary"/>'s fallback): a point there or later holds every
    /// account, as MCP's net worth and allocation do.</param>
    public Task<NetWorthHistory> NetWorthHistoryAsync(
        Guid ledgerId,
        DateTime fromUtc,
        DateTime toUtc,
        ReportTimeBucket interval,
        DateOnly? today,
        CancellationToken cancellationToken = default)
    {
        var from = Utc(fromUtc);
        var to = Utc(toUtc);
        if (to < from) (from, to) = (to, from);
        // None means "unspecified", and month is the documented default.
        var bucket = interval == ReportTimeBucket.None ? ReportTimeBucket.Month : interval;
        return SeriesAsync(ledgerId, from, to, bucket, today, accountIds: null, cancellationToken);
    }

    /// <summary>
    /// The Net worth report (ADR-0118): the history over the spec's range, at the end of
    /// each of its periods (Day, Month, Quarter or Year) and at the range's last instant,
    /// for its accounts (all of them when it names none).
    /// </summary>
    /// <remarks>
    /// <para>The range resolves as <c>/summary</c> resolves one, against the caller's day
    /// (the server's UTC date without one). Its end is EXCLUSIVE (ADR-0104 D5): the series
    /// is valued through the last instant before it, so a range to the first of a month
    /// ends on the last day of the one before. An open end is the register's Scheduled
    /// boundary, so the last point is today's, the overview's net worth; a fixed end after
    /// today is clamped to it, and a range wholly after today has no points, with or without
    /// the caller's date (no date after today, ADR-0118 D2). A range with no
    /// start is refused: a point at the end of each period from the start would need one
    /// invented.</para>
    /// <para>The only bound on a daily series is the point cap.</para>
    /// </remarks>
    /// <exception cref="ReportRequestException">The range has no start, ends before it
    /// starts, or holds more points than the cap; or <c>accountIds</c> names an account
    /// that is not one of the ledger's real accounts.</exception>
    public Task<NetWorthHistory> NetWorthReportAsync(
        NetWorthSpec spec, DateOnly? today, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(spec);
        var clock = _investmentReporting.Clock;
        var (resolvedFrom, resolvedTo) = spec.Window.ResolveWindow(
            ScheduledBoundary.LastCountedInstant(today, clock),
            ScheduledBoundary.ScheduledFrom(today, clock));
        if (resolvedFrom is not { } start)
            throw new ReportRequestException("Net worth needs a range with a start.");
        var from = Utc(start);
        // The last instant counted: the end is exclusive, timestamptz counts microseconds.
        var last = Utc(resolvedTo ?? ScheduledBoundary.ScheduledFrom(today, clock))
            .AddTicks(-TimeSpan.TicksPerMicrosecond);
        if (last < from) throw new ReportRequestException("to must be after from.");
        // Always a date, the server's when the caller sends none, as every other kind takes
        // it: the report never values an instant after today (ADR-0118 D2).
        return SeriesAsync(
            spec.Window.LedgerId, from, last, spec.Window.TimeBucket, ScheduledBoundary.Today(today, clock),
            spec.AccountIds, cancellationToken);
    }

    /// <summary>
    /// The net-worth series both the MCP tool and the report read: a point at the end of
    /// each period from <paramref name="from"/>'s through <paramref name="to"/> (inclusive,
    /// the last clamped to it), and the end of the period before the first.
    /// </summary>
    private async Task<NetWorthHistory> SeriesAsync(
        Guid ledgerId,
        DateTime from,
        DateTime to,
        ReportTimeBucket bucket,
        DateOnly? today,
        IReadOnlyList<Guid>? accountIds,
        CancellationToken cancellationToken)
    {
        // The register's now: the caller's, or the server's with no caller's date, the
        // fallback allocation and returns take for MCP too. A date clamps the window (the
        // report always sends one, the server's when the caller has none); MCP's
        // net_worth_history keeps the window it asked for. A window that starts after now
        // has no point: nothing after today is valued (ADR-0118 D2, call 2), as a gains or
        // income window after today holds no sale or payment.
        var current = ScheduledBoundary.LastCountedInstant(today, _investmentReporting.Clock);
        var afterToday = false;
        if (today is not null && current < to)
        {
            if (current < from)
            {
                afterToday = true;
                to = from;
            }
            else
            {
                to = current;
            }
        }

        List<DateTime> dates = afterToday ? [] : PeriodEnds(from, to, bucket).Take(MaxHistoryPoints + 1).ToList();
        if (dates.Count > MaxHistoryPoints)
            throw new ReportRequestException(
                $"That range and interval would produce more than {MaxHistoryPoints} points; " +
                "widen the interval (quarter/year) or narrow the range.");

        // The end of the period before the first point's: the first change is against it.
        var firstStart = PeriodStart(from, bucket);
        DateTime? previous = !afterToday && firstStart > DateTime.MinValue ? firstStart.AddTicks(-1) : null;

        // The feeders answer for every instant in one call (ValuePointsAsync). TRUNCATED TO
        // MICROSECONDS, and the same truncated values are the keys the values come back
        // under: a period end is one tick before midnight, but timestamptz counts
        // microseconds, so the value sent is rounded on the way into Postgres and the
        // as_of coming back is NOT the DateTime that was sent. Keying on a round-tripped
        // timestamp silently misses every lookup and reports a net worth of zero.
        var keys = dates.Select(Microseconds).ToArray();
        DateTime? previousKey = previous is { } p ? Microseconds(p) : null;
        DateTime[] asked = previousKey is { } pk ? [pk, .. keys] : keys;

        var valued = await ValuePointsAsync(ledgerId, asked, current, accountIds, cancellationToken)
            .ConfigureAwait(false);

        // A point before the ledger's first dated fact values nothing: flagged, so a
        // reader never counts the ledger's arrival as growth.
        var earliestFact = await LedgerHistoryStart.EarliestFactAsync(_db, ledgerId, cancellationToken)
            .ConfigureAwait(false);

        // Only the accounts that count in net worth (FU-113): assets and liabilities by TYPE,
        // as the overview splits them, and net worth over both, each a converted sum
        // rounded once.
        NetWorthHistoryPoint Point(DateTime asOf, DateTime key, NetWorthHistoryPoint? before)
        {
            var counted = NetWorthScope.Counted(valued.At(key)).ToList();
            var netWorth = valued.Combine(counted);
            var assets = valued.Combine(counted.Where(v => AccountClassifier.AssetTypes.Contains(v.AccountType)));
            var liabilities = valued.Combine(counted.Where(v => AccountClassifier.LiabilityTypes.Contains(v.AccountType)));
            decimal? change = before is { NoHistory: false, NetWorth: { } then } && netWorth.Amount is { } now
                ? now - then
                : null;
            return new NetWorthHistoryPoint(
                asOf, netWorth.Amount, counted.Sum(v => v.UnpricedPositions),
                LedgerHistoryStart.Precedes(DateOnly.FromDateTime(asOf), earliestFact),
                netWorth.Unavailable, assets.Amount, liabilities.Amount, change);
        }

        var previousPoint = previous is { } prev && previousKey is { } prevKey ? Point(prev, prevKey, null) : null;
        var points = new List<NetWorthHistoryPoint>(dates.Count);
        var earlier = previousPoint;
        for (var i = 0; i < dates.Count; i++)
        {
            var point = Point(dates[i], keys[i], earlier);
            points.Add(point);
            earlier = point;
        }

        var excluded = valued.Accounts
            .Where(a => !a.CountsInNetWorth)
            .OrderBy(a => a.Name, StringComparer.Ordinal)
            .ThenBy(a => a.Id)
            .Select(a => new NetWorthExcludedAccount(a.Id, a.Name, null))
            .ToList();

        return new NetWorthHistory(
            from, to, bucket.ToString().ToLowerInvariant(), valued.CurrencyCode, points, previousPoint, excluded);
    }

    /// <summary>
    /// The Account balances report (ADR-0118): every real account in scope at the end of
    /// the spec's As of day, grouped by type or folder, with net worth.
    /// </summary>
    /// <remarks>
    /// <para>Valued by <see cref="ValuePointsAsync"/> at
    /// <see cref="ScheduledBoundary.LastCountedInstant(DateOnly)"/> of the day, the instant
    /// the net-worth history values a point on that day at, so the two agree: a day equal to
    /// today is valued as now. An inactive account is listed only when its balance then is
    /// not zero. A folder group holds the accounts directly in that folder; folders do not
    /// nest here.</para>
    /// </remarks>
    /// <exception cref="ReportRequestException">As of is a day after today, or
    /// <c>accountIds</c> names an account that is not one of the ledger's real
    /// accounts.</exception>
    public async Task<BalancesResult> BalancesAsync(
        BalancesSpec spec, DateOnly? today, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(spec);
        var clock = _investmentReporting.Clock;
        var day = spec.AsOf.Resolve(ScheduledBoundary.Today(today, clock));
        var instant = ScheduledBoundary.LastCountedInstant(day);
        var current = ScheduledBoundary.LastCountedInstant(today, clock);

        var valued = await ValuePointsAsync(spec.LedgerId, [instant], current, spec.AccountIds, cancellationToken)
            .ConfigureAwait(false);
        var all = valued.At(instant);
        var listed = all.Where(v => v.IsActive || v.Own.Amount != 0m).ToList();

        // The last transaction each balance counts: the running balance the cash read takes
        // at the instant is the one this header left (account_balance_as_of_instants, ties
        // in (posted_at, seq) order), so the register opens there.
        var listedIds = listed.Select(v => v.AccountId).ToList();
        var lastHeader = await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == spec.LedgerId && listedIds.Contains(a.Id))
            .Select(a => new
            {
                a.Id,
                Last = _db.TxnHeaderAccountBalances
                    .Where(b => b.LedgerId == spec.LedgerId && b.AccountId == a.Id)
                    .Join(_db.TxnHeaders, b => b.HeaderId, h => h.Id, (b, h) => new { h.Id, h.PostedAt, h.Seq })
                    .Where(h => h.PostedAt <= instant)
                    .OrderByDescending(h => h.PostedAt)
                    .ThenByDescending(h => h.Seq)
                    .Select(h => (Guid?)h.Id)
                    .FirstOrDefault(),
            })
            .ToDictionaryAsync(x => x.Id, x => x.Last, cancellationToken)
            .ConfigureAwait(false);

        BalanceGroup Group(string? key, IReadOnlyList<string>? path, IEnumerable<AccountPointValue> members)
        {
            var rows = members
                .OrderBy(v => v.Name, StringComparer.Ordinal)
                .ThenBy(v => v.AccountId)
                .ToList();
            var subtotal = valued.Combine(rows);
            return new BalanceGroup(
                key, path, subtotal.Amount,
                [.. rows.Select(v => new BalanceAccountRow(
                    v.AccountId, v.Name, v.AccountType, v.CurrencyCode, v.Own.Amount, v.CountsInNetWorth,
                    v.IsActive, lastHeader.GetValueOrDefault(v.AccountId), v.Own.Unavailable))],
                subtotal.Unavailable);
        }

        List<BalanceGroup> groups;
        if (spec.Grouping == ReportGrouping.Folder)
        {
            var folders = await _db.AccountFolders.AsNoTracking()
                .Where(f => f.LedgerId == spec.LedgerId)
                .Select(f => new { f.Id, f.Name, f.ParentId })
                .ToDictionaryAsync(f => f.Id, cancellationToken)
                .ConfigureAwait(false);
            var folderOf = await _db.AccountFolderMembers.AsNoTracking()
                .Where(m => m.LedgerId == spec.LedgerId && listedIds.Contains(m.AccountId))
                .ToDictionaryAsync(m => m.AccountId, m => m.FolderId, cancellationToken)
                .ConfigureAwait(false);

            // A folder's names from the top folder down. A cycle cannot be stored (the
            // folder writes refuse one); the walk is guarded all the same.
            List<string> PathOf(Guid folderId)
            {
                var names = new List<string>();
                var seen = new HashSet<Guid>();
                for (Guid? at = folderId; at is { } id && seen.Add(id) && folders.TryGetValue(id, out var f); at = f.ParentId)
                    names.Insert(0, f.Name);
                return names;
            }

            var inFolders = listed
                .Where(v => folderOf.ContainsKey(v.AccountId))
                .GroupBy(v => folderOf[v.AccountId])
                .Select(g => (Path: PathOf(g.Key), Group: g))
                .OrderBy(x => x.Path, PathOrder.Instance)
                .ThenBy(x => x.Group.Key)
                .Select(x => Group(x.Group.Key.ToString(), x.Path, x.Group))
                .ToList();
            var loose = listed.Where(v => !folderOf.ContainsKey(v.AccountId)).ToList();
            groups = loose.Count > 0 ? [.. inFolders, Group(null, null, loose)] : inFolders;
        }
        else
        {
            groups = [.. listed
                .GroupBy(v => v.AccountType)
                .OrderBy(g => OverviewRepository.TypeOrder(g.Key))
                .ThenBy(g => g.Key, StringComparer.Ordinal)
                .Select(g => Group(g.Key, null, g))];
        }

        // Net worth over every counted account in scope, as the history's point sums them;
        // an inactive account left off the list holds nothing, so the two agree.
        var netWorth = valued.Combine(NetWorthScope.Counted(all));
        var groupsTotal = valued.Combine(listed);
        var excluded = listed
            .Where(v => !v.CountsInNetWorth)
            .OrderBy(v => v.Name, StringComparer.Ordinal)
            .ThenBy(v => v.AccountId)
            .Select(v => new NetWorthExcludedAccount(v.AccountId, v.Name, v.Reporting.Amount))
            .ToList();

        return new BalancesResult(
            day, instant, spec.Grouping.ToString(), valued.CurrencyCode, groups, netWorth.Amount, groupsTotal.Amount,
            excluded, RateReasons.Of(netWorth.Unavailable, groupsTotal.Unavailable));
    }

    /// <summary>
    /// The shared valuation (ADR-0118): every real account (<see cref="NetWorthScope.RealAccounts"/>)
    /// in scope at each of <paramref name="instants"/>, in its own currency and in the
    /// figures' currency, with its net-worth flag. The net-worth history, the Net worth report
    /// and the Account balances report read it, so a balance and a history point on the same
    /// day are one computation.
    /// </summary>
    /// <remarks>
    /// <para>Cash is the balance as of the instant (<c>account_balance_as_of_instants</c>);
    /// a brokerage adds its holdings sibling's split-adjusted positions
    /// (<c>holdings_market_value_as_of_set</c>), each converted from its price's currency
    /// into the brokerage's at the instant's day. Both feeders answer for every instant in
    /// one call, not once per instant: per-instant calls are O(instants) round trips, the
    /// cost migrations 200/201 remove, and the reason the history caps its points.</para>
    /// <para>is_active is deliberately NOT filtered (ADR-0085): an instant values every
    /// account that was open then, ones since closed included. Before
    /// <paramref name="current"/>, an account whose dated non-zero opening balance has not
    /// arrived (<see cref="OpeningBalanceArrival"/>) holds nothing: valued at zero, which
    /// needs no rate. At or after it every account is held, as the overview's current figure
    /// holds it.</para>
    /// <para>The figures' currency is the ledger's reporting currency, or the one account's
    /// when <paramref name="accountIds"/> names exactly one (ADR-0114 D7). Each account
    /// converts at its instant's day's rate, the latest for today or later
    /// (<see cref="RateDay.Of(DateOnly, DateOnly)"/>); a figure that needs a missing rate
    /// is null and names it (ADR-0114 D9).</para>
    /// <para>It values every account, counted or not; its reader picks by
    /// <see cref="AccountPointValue.CountsInNetWorth"/> (<c>NetWorthReaderCatalogTests</c>).</para>
    /// </remarks>
    /// <param name="current">The register's now: the last instant the caller's today counts.</param>
    /// <param name="accountIds">The accounts in scope; null for every real account.</param>
    /// <exception cref="ReportRequestException"><paramref name="accountIds"/> names an
    /// account that is not one of the ledger's real accounts.</exception>
    internal async Task<AccountPointValues> ValuePointsAsync(
        Guid ledgerId,
        IReadOnlyList<DateTime> instants,
        DateTime current,
        IReadOnlyCollection<Guid>? accountIds,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(instants);
        var accounts = await NetWorthScope.RealAccounts(_db, ledgerId)
            .Select(a => new ScopedAccount(
                a.Id, a.Name, a.AccountType, a.CurrencyCode, a.CountsInNetWorth, a.IsActive, a.HoldingsAccountId,
                a.OpeningBalance, a.OpenedOn))
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);
        if (accountIds is not null)
        {
            var wanted = accountIds.ToHashSet();
            // A silent empty scope would read as nothing owned (the returns engine's rule).
            if (!wanted.IsSubsetOf(accounts.Select(a => a.Id)))
                throw new ReportRequestException("accountIds must name the ledger's accounts.");
            accounts = [.. accounts.Where(a => wanted.Contains(a.Id))];
        }

        var currencies = await LedgerCurrencies.LoadAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);
        var currencyCode = accountIds is not null && accounts.Count == 1 ? accounts[0].CurrencyCode : currencies.Reporting;
        var lookup = _investmentReporting.Rates;
        if (instants.Count == 0 || accounts.Count == 0)
        {
            var none = await lookup.LoadAsync(ledgerId, lookup.NewNeeds(), cancellationToken).ConfigureAwait(false);
            return new AccountPointValues(currencyCode, accounts, [], none);
        }

        var asked = instants.ToArray();
        // The earliest instant bounds the arrival read: only an account started after it
        // can be missing from an instant, so only its postings are read.
        var arrivals = await OpeningBalanceArrival.ArrivalsAsync(
                _db, ledgerId,
                accounts.Select(a => new OpeningBalanceAccount(a.Id, a.HoldingsAccountId, a.OpeningBalance, a.OpenedOn)),
                earliestAsked: asked.Min(), cancellationToken)
            .ConfigureAwait(false);
        bool Holds(Guid accountId, DateTime instant) =>
            instant >= current || OpeningBalanceArrival.HasArrived(arrivals, accountId, instant);

        var siblings = accounts
            .Where(a => a.AccountType == "investment" && a.HoldingsAccountId is not null)
            .Select(a => a.HoldingsAccountId!.Value)
            .ToHashSet();
        // Every account when the scope is the ledger's, as the series has always read; the
        // scope's own otherwise (an empty list reads none).
        Guid[]? siblingScope = accountIds is null ? null : [.. siblings];
        Guid[]? cashScope = accountIds is null ? null : [.. accounts.Select(a => a.Id)];

        var holdingsRows = await _db.HoldingsMarketValueAsOfSet(ledgerId, asked, siblingScope)
            .Select(r => new { r.AsOf, r.AccountId, r.MarketValue, r.PricedFrom, r.PriceCurrency })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        holdingsRows = [.. holdingsRows.Where(r => siblings.Contains(r.AccountId))];

        // Every rate the figures read, in one load (ADR-0114 D7): each position from its
        // price's currency into its brokerage's, and each held account into the figures'
        // currency, both at the instant's own day, its UTC date.
        var needs = lookup.NewNeeds();
        foreach (var r in holdingsRows)
        {
            var into = currencies.OfPositionsOn(r.AccountId);
            needs.Add(r.PriceCurrency ?? into, into, DayOf(r.AsOf));
        }
        foreach (var instant in asked)
            foreach (var a in accounts)
                if (Holds(a.Id, instant))
                    needs.Add(a.CurrencyCode, currencyCode, DayOf(instant));
        var rates = await lookup.LoadAsync(ledgerId, needs, cancellationToken).ConfigureAwait(false);

        // Per instant and holdings account, the positions' value in the brokerage's
        // currency, converted at full precision and rounded once, and the positions with no
        // price at all (carried at cost basis).
        var holdingsByInstant = holdingsRows
            .GroupBy(r => r.AsOf)
            .ToDictionary(
                g => g.Key,
                g => g.GroupBy(x => x.AccountId)
                      .ToDictionary(a => a.Key, a =>
                      {
                          var into = currencies.OfPositionsOn(a.Key);
                          var total = rates.NewTotal(into);
                          foreach (var x in a) total.Add(x.MarketValue, x.PriceCurrency ?? into, DayOf(x.AsOf));
                          return (Value: total.Result, Unpriced: a.Count(x => x.PricedFrom == "none"));
                      }));

        var balancesByInstant = (await _db.AccountBalanceAsOfInstants(ledgerId, asked, cashScope)
                .Select(r => new { r.AsOf, r.AccountId, r.Balance })
                .ToListAsync(cancellationToken).ConfigureAwait(false))
            .GroupBy(r => r.AsOf)
            .ToDictionary(g => g.Key, g => g.ToDictionary(x => x.AccountId, x => x.Balance));

        var values = new List<AccountPointValue>(asked.Length * accounts.Count);
        foreach (var instant in asked)
        {
            var balanceByAccount = balancesByInstant.GetValueOrDefault(instant)
                                   ?? new Dictionary<Guid, decimal>();
            var heldBySibling = holdingsByInstant.GetValueOrDefault(instant)
                                ?? new Dictionary<Guid, (Converted Value, int Unpriced)>();
            var day = DayOf(instant);
            foreach (var a in accounts)
            {
                var unpriced = 0;
                var own = Converted.Of(0m);
                var positions = a.AccountType == "investment" && a.HoldingsAccountId is Guid sibling
                                && heldBySibling.TryGetValue(sibling, out var found)
                    ? found
                    : ((Converted Value, int Unpriced)?)null;
                if (positions is { } p) unpriced = p.Unpriced;
                if (Holds(a.Id, instant))
                {
                    // Each account in its own currency: cash, plus its positions converted
                    // into it.
                    var cash = balanceByAccount.GetValueOrDefault(a.Id);
                    own = positions is { } held
                        ? rates.NewTotal(a.CurrencyCode)
                            .Add(cash, a.CurrencyCode, day)
                            .Add(held.Value, currencies.OfPositionsOn(a.HoldingsAccountId!.Value), day)
                            .Result
                        : Converted.Of(cash);
                }
                var reporting = rates.NewTotal(currencyCode).Add(own, a.CurrencyCode, day).Result;
                values.Add(new AccountPointValue(
                    instant, a.Id, a.Name, a.AccountType, a.CurrencyCode, a.CountsInNetWorth, a.IsActive,
                    own, reporting, unpriced));
            }
        }
        return new AccountPointValues(currencyCode, accounts, values, rates);
    }

    private static DateOnly DayOf(DateTime instant) => DateOnly.FromDateTime(instant);

    private static DateTime Microseconds(DateTime d)
    {
        var utc = Utc(d);
        return new DateTime(utc.Ticks - (utc.Ticks % 10), DateTimeKind.Utc);
    }

    private static DateTime Utc(DateTime d) =>
        d.Kind == DateTimeKind.Utc ? d : DateTime.SpecifyKind(d, DateTimeKind.Utc);

    // End-of-period instants for each period from `from`'s period through `to`'s
    // period; the last (partial) period is clamped to `to`. Shared with the returns
    // series, so the two reports end a month, a quarter and a year at the same instant.
    // Their last points can differ for the same window: the returns series passes the
    // instant before an explicit end, which it reads as exclusive, while net-worth history
    // passes its `to` as given, so its last point is at `to` itself.
    internal static IEnumerable<DateTime> PeriodEnds(
        DateTime from, DateTime to, ReportTimeBucket bucket)
    {
        var cursor = from;
        while (true)
        {
            var nextStart = NextPeriodStart(cursor, bucket);
            var periodEnd = nextStart.AddTicks(-1);
            yield return periodEnd <= to ? periodEnd : to;
            if (nextStart > to) yield break;
            cursor = nextStart;
        }
    }

    private static DateTime NextPeriodStart(DateTime d, ReportTimeBucket bucket) => bucket switch
    {
        ReportTimeBucket.Year    => FirstOfMonthUtc(d.Year + 1, 1),
        ReportTimeBucket.Quarter => FirstOfMonthUtc(d.Year, ((d.Month - 1) / 3 + 1) * 3 + 1),
        ReportTimeBucket.Day     => PeriodStart(d, ReportTimeBucket.Day).AddDays(1),
        _                        => FirstOfMonthUtc(d.Year, d.Month + 1),   // Month
    };

    /// <summary>The first instant of the period holding <paramref name="d"/>.</summary>
    private static DateTime PeriodStart(DateTime d, ReportTimeBucket bucket) => bucket switch
    {
        ReportTimeBucket.Year    => FirstOfMonthUtc(d.Year, 1),
        ReportTimeBucket.Quarter => FirstOfMonthUtc(d.Year, (d.Month - 1) / 3 * 3 + 1),
        ReportTimeBucket.Day     => new DateTime(d.Year, d.Month, d.Day, 0, 0, 0, DateTimeKind.Utc),
        _                        => FirstOfMonthUtc(d.Year, d.Month),   // Month
    };

    // First-of-month at UTC midnight; a month index > 12 rolls into later years.
    private static DateTime FirstOfMonthUtc(int year, int monthIndex)
    {
        year += (monthIndex - 1) / 12;
        var month = (monthIndex - 1) % 12 + 1;
        return new DateTime(year, month, 1, 0, 0, 0, DateTimeKind.Utc);
    }

    /// <summary>Folder paths compared name by name, ordinal; a shorter path first on a tie.</summary>
    private sealed class PathOrder : IComparer<IReadOnlyList<string>>
    {
        public static readonly PathOrder Instance = new();

        public int Compare(IReadOnlyList<string>? x, IReadOnlyList<string>? y)
        {
            if (x is null || y is null) return x is null ? (y is null ? 0 : -1) : 1;
            for (var i = 0; i < Math.Min(x.Count, y.Count); i++)
            {
                var c = string.CompareOrdinal(x[i], y[i]);
                if (c != 0) return c;
            }
            return x.Count.CompareTo(y.Count);
        }
    }
}

/// <summary>A real account in the shared valuation's scope (<see cref="AccountsReportingRepository.ValuePointsAsync"/>).</summary>
internal sealed record ScopedAccount(
    Guid Id, string Name, string AccountType, string CurrencyCode, bool CountsInNetWorth, bool IsActive,
    Guid? HoldingsAccountId, decimal OpeningBalance, DateOnly? OpenedOn);

/// <summary>
/// One account valued at one instant by the shared valuation
/// (<see cref="AccountsReportingRepository.ValuePointsAsync"/>).
/// </summary>
/// <param name="Own">Its balance in its own currency: cash plus, on a brokerage, its
/// positions converted into it; zero when it held nothing then (its opening balance had not
/// arrived). Null with its reasons when a position needs a missing rate.</param>
/// <param name="Reporting">The same in the valuation's currency, converted at the instant's
/// day's rate.</param>
/// <param name="UnpricedPositions">Its positions with no price at all then, carried at cost
/// basis.</param>
internal sealed record AccountPointValue(
    DateTime Instant,
    Guid AccountId,
    string Name,
    string AccountType,
    string CurrencyCode,
    bool CountsInNetWorth,
    bool IsActive,
    Converted Own,
    Converted Reporting,
    int UnpricedPositions) : ICountsInNetWorth;

/// <summary>The shared valuation's answer: every account in scope at each instant, and the
/// rates that valued them, so a reader combines accounts by the same rule.</summary>
internal sealed class AccountPointValues
{
    private readonly ExchangeRateTable _rates;
    private readonly ILookup<DateTime, AccountPointValue> _byInstant;

    internal AccountPointValues(
        string currencyCode, IReadOnlyList<ScopedAccount> accounts, IReadOnlyList<AccountPointValue> values,
        ExchangeRateTable rates)
    {
        CurrencyCode = currencyCode;
        Accounts = accounts;
        Values = values;
        _rates = rates;
        _byInstant = values.ToLookup(v => v.Instant);
    }

    /// <summary>The currency the combined figures are in.</summary>
    public string CurrencyCode { get; }

    /// <summary>The accounts in scope.</summary>
    public IReadOnlyList<ScopedAccount> Accounts { get; }

    /// <summary>Every account at every instant.</summary>
    public IReadOnlyList<AccountPointValue> Values { get; }

    /// <summary>Every account at <paramref name="instant"/> (as asked, to the microsecond).</summary>
    public IReadOnlyList<AccountPointValue> At(DateTime instant) => [.. _byInstant[instant]];

    /// <summary>
    /// A figure combining <paramref name="values"/> (ADR-0114 D7): each account's own figure
    /// converted into <see cref="CurrencyCode"/> at its instant's day's rate, summed, rounded
    /// once; null with every missing rate named when one is missing (ADR-0114 D9).
    /// </summary>
    public Converted Combine(IEnumerable<AccountPointValue> values)
    {
        var total = _rates.NewTotal(CurrencyCode);
        foreach (var v in values) total.Add(v.Own, v.CurrencyCode, DateOnly.FromDateTime(v.Instant));
        return total.Result;
    }
}
