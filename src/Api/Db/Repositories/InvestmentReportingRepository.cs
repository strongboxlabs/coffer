using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Domain.Investment;

namespace Coffer.Api.Db.Repositories;

/// <summary>
/// Investment reporting reads (ADR-0063 §D5) for the MCP tools (and future
/// Portfolio / Asset-Allocation reports). Holdings are rolled up per security
/// across the ledger; market value = qty × the latest <c>security_prices</c> row dated
/// on or before the instant valued, else the security's last trade price, and a
/// position with neither carried at cost basis (one rule for every valuation,
/// ADR-0084's 2026-10-21 amendment). LINQ/EF, no raw SQL.
/// </summary>
/// <remarks>
/// <para>Split by report into partial files: <c>.Holdings.cs</c> (holdings as of an
/// instant, allocation), <c>.Income.cs</c>, <c>.Gains.cs</c> and <c>.Returns.cs</c>. This
/// file keeps the class, its shared helpers, activity and the security reads.</para>
/// </remarks>
public sealed partial class InvestmentReportingRepository
{
    private readonly AppDbContext _db;
    private readonly TimeProvider _clock;

    public InvestmentReportingRepository(AppDbContext db, TimeProvider clock)
    {
        _db = db;
        _clock = clock;
    }

    // Build identity, stamped on every reporting response so a consumer that
    // assembles one report from several calls can tell which figures are current.
    // semver+sha, not semver alone: two builds of the same release can disagree
    // about what a figure MEANS, and the sha is what separates them.
    private static string EngineVersion =>
        $"{Coffer.Api.Meta.VersionInfo.Semver}+{Coffer.Api.Meta.VersionInfo.Commit}";

    // Wall-clock at computation. Deliberately NOT the caller's as-of or window-end
    // date: those are inputs the caller chooses and can set in the past, so they
    // say nothing about whether a figure is fresh.
    private DateTime ComputedAt => _clock.GetUtcNow().UtcDateTime;

    /// <summary>
    /// Declares the rates one valued position reads (ADR-0114 D7): from its price's
    /// currency into its brokerage's, and from that into <paramref name="target"/>, both at
    /// <paramref name="at"/>. A position at cost basis is in its brokerage's currency.
    /// </summary>
    private static void DeclarePositionValue(
        ExchangeRateNeeds needs, LedgerCurrencies currencies, Guid holdingsAccountId, string? priceCurrency,
        string target, RateDay at)
    {
        var account = currencies.OfPositionsOn(holdingsAccountId);
        at.Declare(needs, priceCurrency ?? account, account);
        at.Declare(needs, account, target);
    }

    /// <summary>
    /// One valued position in <paramref name="target"/>: its market value from its price's
    /// currency into its brokerage's at <paramref name="at"/>, rounded as the brokerage
    /// shows it, then into the target at the same rate day (ADR-0114 D7). Null, naming the
    /// rate, when either is missing.
    /// </summary>
    private static Converted PositionValueIn(
        ExchangeRateTable rates, LedgerCurrencies currencies, Guid holdingsAccountId, decimal marketValue,
        string? priceCurrency, string target, RateDay at)
    {
        var account = currencies.OfPositionsOn(holdingsAccountId);
        var own = rates.NewTotal(account).Add(marketValue, priceCurrency ?? account, at).Result;
        return rates.NewTotal(target).Add(own, account, at).Result;
    }

    /// <summary>
    /// Current market value per holdings-sibling account (qty × the price a current
    /// value is computed at; a position with no price and no trade at one carried at
    /// cost basis — the OverviewRepository convention), over the positions held on the
    /// caller's today (<see cref="CurrentPositionsAsync"/>). The single definition of
    /// "holdings value by account", shared by the overview, net worth, and accounts
    /// reporting so they never diverge. Keyed by the holdings-sibling account id
    /// (resolve to the owning brokerage via <c>accounts.holdings_account_id</c>).
    /// </summary>
    /// <remarks>Each value is in its brokerage's currency: a position priced in another
    /// converts at the latest rate (ADR-0114 D7), and an account needing a missing rate has
    /// a null value naming it (ADR-0114 D9).</remarks>
    public async Task<IReadOnlyDictionary<Guid, Converted>> MarketValueByAccountAsync(
        Guid ledgerId, DateOnly? today, CancellationToken cancellationToken = default)
    {
        var positions = await CurrentPositionsAsync(ledgerId, null, today, cancellationToken)
            .ConfigureAwait(false);
        var currencies = await LedgerCurrencies.LoadAsync(_db, ledgerId, cancellationToken).ConfigureAwait(false);
        var at = RateDay.Latest();
        var rates = Rates;
        var needs = rates.NewNeeds();
        DeclarePositions(needs, positions, currencies, at);
        var table = await rates.LoadAsync(ledgerId, needs, cancellationToken).ConfigureAwait(false);
        return ValueByAccount(positions, currencies, table, at);
    }

    /// <summary>
    /// Every position held on the caller's <paramref name="today"/> (migration 259),
    /// each valued by the current-value convention: quantity × the latest close dated
    /// on or before that day, else the security's last trade price in the ledger (on
    /// the day's split basis), or the cost basis when it has neither.
    /// </summary>
    /// <remarks>
    /// Not the <c>holdings</c> projection, which counts every trade and split entered,
    /// including ones the register calls Scheduled: one future-dated buy moved today's
    /// value by its whole amount, and a future-dated price repriced every share already
    /// held. <c>holdings_as_of_now</c> still reads the projection for an account with
    /// nothing at or after the boundary, where the two are the same thing, and walks
    /// FIFO only for the accounts where they differ.
    /// <para>
    /// The boundary is the register's (<see cref="ScheduledBoundary"/>), the one the
    /// cash side is cut at too, and is computed once here from the caller's date or the
    /// register's fallback: the cash and the positions read the same date.
    /// </para>
    /// <para>
    /// The price is <c>security_prices_as_of_now</c>'s, back-adjusted onto the day's
    /// split basis, and a position it has no price for falls to the same rule the
    /// net-worth history's feeder applies (<c>fn_last_trade_price</c>, then cost basis;
    /// ADR-0084, 2026-10-21 amendment), so the two value every position alike.
    /// </para>
    /// </remarks>
    internal async Task<IReadOnlyList<CurrentPosition>> CurrentPositionsAsync(
        Guid ledgerId, Guid[]? holdingsAccountIds, DateOnly? today,
        CancellationToken cancellationToken = default)
    {
        var rows = await _db.HoldingsAsOfNow(
                ledgerId, ScheduledBoundary.ScheduledFrom(today, _clock), holdingsAccountIds)
            .AsNoTracking()
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        // Bounded to the same scale the as-of feeder produces, so the overview and the
        // net-worth history agree exactly rather than approximately.
        return rows
            .Select(r => new CurrentPosition(
                r.AccountId, r.SecurityId, r.Quantity, r.CostBasis, r.Price, r.PriceDate,
                r.Price is { } px ? ReportingScale.MarketValue(r.Quantity, px) : r.CostBasis,
                r.Price is null ? null : r.PriceCurrency))
            .ToList();
    }

    /// <summary>The rate lookup, on this repository's context and clock, for the readers
    /// that build on it.</summary>
    internal ExchangeRateLookup Rates => new(_db, _clock);

    /// <summary>The clock this repository reads "now" from.</summary>
    internal TimeProvider Clock => _clock;

    /// <summary>
    /// Declares, for each position, the rate from its price's currency into its
    /// brokerage's (ADR-0114 D7) at <paramref name="at"/>. A position at cost basis, or
    /// priced in its brokerage's own currency, needs none.
    /// </summary>
    internal static void DeclarePositions(
        ExchangeRateNeeds needs, IEnumerable<CurrentPosition> positions, LedgerCurrencies currencies, RateDay at)
    {
        foreach (var p in positions)
        {
            var account = currencies.OfPositionsOn(p.AccountId);
            at.Declare(needs, p.ValueCurrency ?? account, account);
        }
    }

    /// <summary>
    /// Current value per holdings-sibling account, in its brokerage's currency: each
    /// position from its price's currency at <paramref name="at"/>'s rate, summed at full
    /// precision and rounded once. An account whose position needs a missing rate has a
    /// null value naming it.
    /// </summary>
    internal static IReadOnlyDictionary<Guid, Converted> ValueByAccount(
        IEnumerable<CurrentPosition> positions, LedgerCurrencies currencies, ExchangeRateTable rates, RateDay at)
    {
        var byAccount = new Dictionary<Guid, ConvertedTotal>();
        foreach (var p in positions)
        {
            if (!byAccount.TryGetValue(p.AccountId, out var total))
                byAccount[p.AccountId] = total = rates.NewTotal(currencies.OfPositionsOn(p.AccountId));
            total.Add(p.Value, p.ValueCurrency ?? total.CurrencyCode, at);
        }
        return byAccount.ToDictionary(kv => kv.Key, kv => kv.Value.Result);
    }

    /// <summary>
    /// One position held on the caller's today. <see cref="Price"/> and
    /// <see cref="PriceDate"/> are the latest close on or before that day or else the
    /// last trade's price and day, both null when the security has neither, in which
    /// case <see cref="Value"/> is the cost basis.
    /// </summary>
    /// <param name="ValueCurrency">The currency <see cref="Value"/> is in: the price's
    /// (migration 281); null when it is the cost basis, which is in its account's.</param>
    internal sealed record CurrentPosition(
        Guid AccountId,
        Guid SecurityId,
        decimal Quantity,
        decimal CostBasis,
        decimal? Price,
        DateOnly? PriceDate,
        decimal Value,
        string? ValueCurrency);

    /// <summary>
    /// Investment activity feed (ADR-0080): each investment header collapsed into
    /// ONE event via <see cref="InvestmentEventProjector"/> — the same aggregation
    /// the register renders, reused server-side for MCP. Scoped to investment
    /// accounts; filters by brokerage / security / date window; newest first, capped
    /// at <paramref name="limit"/>.
    /// </summary>
    /// <remarks>
    /// Fetches only the brokerage-account legs of each event — their counterparty
    /// fields carry everything the projector needs for the category / transfer / fee
    /// slots, so the off-account legs aren't needed. The result set is bounded by the
    /// filters + limit; pass a date window for a large ledger. The security filter is
    /// applied to the PROJECTED event's security, so an event's fee leg is never
    /// dropped mid-aggregation.
    /// </remarks>
    public async Task<InvestmentActivityResult> ActivityAsync(
        Guid ledgerId,
        DateTime? fromUtc,
        DateTime? toUtc,
        Guid? accountId,
        Guid? securityId,
        int limit,
        CancellationToken cancellationToken = default)
    {
        var q =
            from r in _db.ResolvedTransactions.AsNoTracking()
            join a in _db.Accounts.AsNoTracking() on r.AccountId equals a.Id
            where a.LedgerId == ledgerId
                  && a.AccountType == "investment"
                  // Real brokerages only (holdings_account_id set) — excludes the
                  // holdings-sibling sub-accounts, which are also type 'investment'
                  // but are structural counterparties (ADR-0019), not user-facing
                  // activity. Same brokerage-detection HoldingsSnapshot uses.
                  && a.HoldingsAccountId != null
                  && !r.IsHidden
                  && r.IsMergedInto == null
            select new { r, AccountName = a.Name, AccountCurrencyCode = a.CurrencyCode };

        if (accountId is { } acct) q = q.Where(x => x.r.AccountId == acct);
        if (fromUtc is { } from) q = q.Where(x => x.r.PostedAt >= from);
        if (toUtc is { } to) q = q.Where(x => x.r.PostedAt < to);

        var rows = await q.ToListAsync(cancellationToken).ConfigureAwait(false);
        if (rows.Count == 0) return new InvestmentActivityResult([]);

        // Holdings-sibling per brokerage — the projector strips it as noise.
        var accountIds = rows.Select(x => x.r.AccountId).Distinct().ToArray();
        var holdings = (await _db.Accounts.AsNoTracking()
            .Where(a => accountIds.Contains(a.Id))
            .Select(a => new { a.Id, a.HoldingsAccountId })
            .ToListAsync(cancellationToken).ConfigureAwait(false))
            .ToDictionary(a => a.Id, a => a.HoldingsAccountId);

        var events = rows
            .GroupBy(x => new { x.r.HeaderId, x.r.AccountId })
            .Select(g =>
            {
                var ordered = g.OrderBy(x => x.r.LegIndex).ToList();
                var canonical = ordered[0];
                holdings.TryGetValue(g.Key.AccountId, out var sibling);
                var p = InvestmentEventProjector.ProjectEvent(
                    ordered.Select(x => InvestmentEventLegMapping.ToEventLeg(x.r)).ToList(),
                    sibling);
                // The transfer slot's other side, kept only on a transfer between real
                // accounts in two currencies, as the investment register keeps it
                // (ADR-0114 D14, "The register row"). In one currency it is this side
                // negated, and a category side mirrors, so both read null.
                var otherSideAcross = p.TransferAccountType is not (null or "category")
                    && p.TransferCurrencyCode is { } otherCurrency
                    && !string.Equals(otherCurrency, canonical.AccountCurrencyCode, StringComparison.Ordinal);
                return new InvestmentActivityRow(
                    g.Key.HeaderId,
                    canonical.r.PostedAt,
                    g.Key.AccountId,
                    canonical.AccountName,
                    canonical.r.InvestmentAction,
                    p.SecurityId,
                    p.SecurityTicker,
                    p.SecurityName,
                    p.Quantity,
                    p.UnitPrice,
                    p.Amount,
                    p.SettledAmount,
                    p.FeeAmount,
                    p.CategoryAccountName,
                    p.TransferAccountName,
                    otherSideAcross ? p.TransferAmount : null,
                    otherSideAcross ? p.TransferCurrencyCode : null);
            })
            .Where(e => securityId is null || e.SecurityId == securityId)
            .OrderByDescending(e => e.PostedAt)
            .ThenByDescending(e => e.HeaderId)
            .Take(Math.Clamp(limit, 1, 500))
            .ToList();

        return new InvestmentActivityResult(events);
    }

    // ISO-ish period label shared with the income series.
    private static string? PeriodLabel(ReportTimeBucket bucket, int year, int month) => bucket switch
    {
        ReportTimeBucket.None => null,
        ReportTimeBucket.Year => year.ToString("D4", System.Globalization.CultureInfo.InvariantCulture),
        ReportTimeBucket.Quarter => $"{year:D4}-Q{(month - 1) / 3 + 1}",
        _ => $"{year:D4}-{month:D2}",
    };

    public async Task<IReadOnlyList<SecurityInfo>> SecuritiesAsync(
        Guid ledgerId, CancellationToken cancellationToken = default) =>
        await _db.Securities.AsNoTracking()
            .Where(s => s.LedgerId == ledgerId)
            .OrderBy(s => s.Name)
            .ThenBy(s => s.Id)
            .Select(s => new SecurityInfo(
                s.Id, s.Ticker, s.Name, s.AssetClass, s.VehicleType, s.Region,
                s.EquitySize, s.EquityStyle, s.FiDuration, s.FiCredit,
                s.TaxCharacter, s.IsActive))
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

    public async Task<IReadOnlyList<PricePoint>> PriceHistoryAsync(
        Guid ledgerId, Guid securityId, DateTime? fromUtc, DateTime? toUtc,
        CancellationToken cancellationToken = default)
    {
        var q = _db.SecurityPrices.AsNoTracking()
            .Where(p => p.LedgerId == ledgerId && p.SecurityId == securityId);
        // Bounds arrive as instants (MCP contract); collapse to calendar days
        // explicitly — price_date is a DATE (ADR-0070). from incl, to excl.
        if (fromUtc is { } f) { var fd = DateOnly.FromDateTime(f); q = q.Where(p => p.PriceDate >= fd); }
        if (toUtc is { } t) { var td = DateOnly.FromDateTime(t); q = q.Where(p => p.PriceDate < td); }
        // Unbacked dates in one pass, not a predicate per row: the per-row form
        // rescans the security's legs for every price, so its cost is prices × legs
        // where the one-pass form reads the legs once. This read is NOT paginated, so the
        // per-row shape would have made a long history dear on every call.
        var unbacked = (await _db.UnbackedPriceDates(ledgerId, securityId)
                .AsNoTracking()
                .ToListAsync(cancellationToken)
                .ConfigureAwait(false))
            .Select(d => d.PriceDate)
            .ToHashSet();

        var rows = await q
            .OrderBy(p => p.PriceDate)
            .Select(p => new { p.Id, p.PriceDate, p.Price, p.CurrencyCode, p.High, p.Low, p.Volume, p.Source })
            .ToListAsync(cancellationToken)
            .ConfigureAwait(false);

        return rows
            .Select(p => new PricePoint(
                p.Id, p.PriceDate, p.Price, p.CurrencyCode, p.High, p.Low, p.Volume,
                p.Source, unbacked.Contains(p.PriceDate)))
            .ToList();
    }

    /// <summary>
    /// Detect in-kind-transfer units (ADR-0065 D4 amended): for each UTC day, security and
    /// pair of brokerages in ONE currency (a pair across currencies is never offered,
    /// ADR-0114 D13), the sales on the source and the buys on the destination. One sale
    /// whose buys add up to it exactly is one unit; otherwise a sale and a buy pair off
    /// when their share counts match each other and no other sale or buy there. Every sale
    /// and buy left over is listed as not convertible, with the reason, and no tolerance:
    /// a mismatch is fixed by editing the row to the statement. A sale left over is listed
    /// with the buys left beside it; buys no sale is left to match are listed with no sale.
    /// A sale that would pair on more than one destination, and a buy that would pair with
    /// more than one sale, are ambiguous and listed so. Read-only; the convert's dry run says
    /// what else it would refuse.
    /// </summary>
    public async Task<IReadOnlyList<InKindTransferCandidate>> FindInKindTransferCandidatesAsync(
        Guid ledgerId, CancellationToken cancellationToken = default)
    {
        // Investment accounts (with a holdings sibling); need ≥2 to transfer between.
        var brokerages = await _db.Accounts.AsNoTracking()
            .Where(a => a.LedgerId == ledgerId
                        && a.AccountType == "investment"
                        && a.HoldingsAccountId != null)
            .Select(a => new { a.Id, a.Name, a.CurrencyCode, Sibling = a.HoldingsAccountId!.Value })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        if (brokerages.Count < 2) return Array.Empty<InKindTransferCandidate>();

        var bySibling = brokerages.ToDictionary(b => b.Sibling, b => (b.Id, b.Name));
        var currencyOf = brokerages.ToDictionary(b => b.Id, b => b.CurrencyCode);
        var siblingIds = brokerages.Select(b => b.Sibling).ToList();

        // Holdings-side security legs of buy/buyx/sell/sellx (not hidden/merged).
        var legs = await _db.ResolvedTransactions.AsNoTracking()
            .Where(r => siblingIds.Contains(r.AccountId)
                        && r.PostingRole == PostingRoles.Security
                        && r.SecurityId != null && r.Quantity != null && r.Quantity != 0m
                        && (r.InvestmentAction == LedgerActions.Buy
                            || r.InvestmentAction == LedgerActions.BuyXfr
                            || r.InvestmentAction == LedgerActions.Sell
                            || r.InvestmentAction == LedgerActions.SellXfr)
                        && !r.IsHidden && r.IsMergedInto == null)
            .Select(r => new
            {
                r.HeaderId,
                r.AccountId,
                SecurityId = r.SecurityId!.Value,
                r.SecurityTicker,
                r.SecurityName,
                Quantity = r.Quantity!.Value,
                r.PostedAt,
            })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        if (legs.Count == 0) return Array.Empty<InKindTransferCandidate>();

        // Each member's brokerage cash (its line-of-shares posting's cash side) and whether
        // it carries a fee line, which the correction copies.
        var headerIds = legs.Select(l => l.HeaderId).Distinct().ToList();
        var brokerageIds = brokerages.Select(b => b.Id).ToList();
        var cashLegs = await _db.TxnLegs.AsNoTracking()
            .Where(l => headerIds.Contains(l.HeaderId) && brokerageIds.Contains(l.AccountId))
            .Select(l => new { l.HeaderId, l.PostingRole, l.Amount })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var cashOf = cashLegs.Where(l => l.PostingRole == PostingRoles.Security)
            .GroupBy(l => l.HeaderId).ToDictionary(g => g.Key, g => g.Sum(l => l.Amount));
        var feeHeaderIds = cashLegs.Where(l => l.PostingRole == PostingRoles.Fee).Select(l => l.HeaderId).ToHashSet();

        // The day's cash transfers between two brokerages, as context only.
        var days = legs.Select(l => HeaderDates.UtcDay(l.PostedAt)).Distinct().ToList();
        var transferLegs = (await (
                from l in _db.TxnLegs.AsNoTracking()
                join h in _db.TxnHeaders.AsNoTracking() on l.HeaderId equals h.Id
                where h.LedgerId == ledgerId && !h.IsRecurringTemplate && !h.IsHidden && h.IsMergedInto == null
                      && brokerageIds.Contains(l.AccountId) && l.SecurityId == null && l.Quantity == null
                      && !headerIds.Contains(h.Id)
                select new { l.HeaderId, l.AccountId, h.PostedAt })
            .ToListAsync(cancellationToken).ConfigureAwait(false))
            .Where(l => days.Contains(HeaderDates.UtcDay(l.PostedAt)))
            .GroupBy(l => (l.HeaderId, Day: HeaderDates.UtcDay(l.PostedAt)))
            .Select(g => (g.Key.HeaderId, g.Key.Day, Accounts: g.Select(l => l.AccountId).ToHashSet()))
            .ToList();

        var results = new List<InKindTransferCandidate>();
        foreach (var group in legs.GroupBy(l => (Day: HeaderDates.UtcDay(l.PostedAt), l.SecurityId)))
        {
            var sellsBySource = group.Where(l => l.Quantity < 0m).GroupBy(l => bySibling[l.AccountId].Id).ToList();
            var buysByDest = group.Where(l => l.Quantity > 0m).GroupBy(l => bySibling[l.AccountId].Id).ToList();
            var proposed = new List<(Guid Source, Guid Dest, Guid Sell, List<Guid> Buys)>();
            var leftovers = new List<(Guid Source, Guid Dest, List<Guid> Sells, List<Guid> Buys, string Reason)>();
            foreach (var sells in sellsBySource)
            {
                foreach (var buys in buysByDest.Where(b => b.Key != sells.Key
                             && string.Equals(currencyOf[b.Key], currencyOf[sells.Key], StringComparison.Ordinal)))
                {
                    var s = sells.ToList();
                    var b = buys.ToList();
                    if (s.Count == 1 && b.Sum(x => x.Quantity) == -s[0].Quantity)
                    {
                        proposed.Add((sells.Key, buys.Key, s[0].HeaderId, [.. b.Select(x => x.HeaderId)]));
                        continue;
                    }
                    var usedSells = new HashSet<Guid>();
                    var usedBuys = new HashSet<Guid>();
                    foreach (var sale in s)
                    {
                        var matches = b.Where(x => x.Quantity == -sale.Quantity).ToList();
                        if (matches.Count == 1 && s.Count(x => x.Quantity == sale.Quantity) == 1)
                        {
                            proposed.Add((sells.Key, buys.Key, sale.HeaderId, [matches[0].HeaderId]));
                            usedSells.Add(sale.HeaderId);
                            usedBuys.Add(matches[0].HeaderId);
                        }
                    }
                    var restSells = s.Where(x => !usedSells.Contains(x.HeaderId)).ToList();
                    var restBuys = b.Where(x => !usedBuys.Contains(x.HeaderId)).ToList();
                    if (restSells.Count == 0 && restBuys.Count == 0) continue;
                    var buysLeft = restBuys.Sum(x => x.Quantity);
                    // Every sale left over is listed with the buys left beside it and why they
                    // do not pair; buys no sale is left to match are listed on their own.
                    foreach (var sale in restSells)
                    {
                        var reason = restBuys.Count == 0
                            ? $"no buy on the destination is left to match this sale of {-sale.Quantity}"
                            : restSells.Count == 1 && restBuys.Count == 1
                                ? $"quantity mismatch {-sale.Quantity} vs {restBuys[0].Quantity} (difference {restBuys[0].Quantity + sale.Quantity})"
                                : restSells.Count == 1
                                    ? $"1 sale of {-sale.Quantity} and {restBuys.Count} buys of {buysLeft}: they do not add up"
                                    : $"{restSells.Count} sales and {restBuys.Count} buys of {buysLeft} left over: no unique split";
                        leftovers.Add((sells.Key, buys.Key, [sale.HeaderId], [.. restBuys.Select(x => x.HeaderId)], reason));
                    }
                    if (restSells.Count == 0)
                        leftovers.Add((sells.Key, buys.Key, [], [.. restBuys.Select(x => x.HeaderId)],
                            $"no sale on the source is left to match {restBuys.Count} buy(s) of {buysLeft}"));
                }
            }

            // A sale proposed against more than one destination is ambiguous, and so is a buy
            // proposed with more than one sale: the convert takes either pairing, and only the
            // statement says which.
            var ambiguousSells = proposed.GroupBy(p => p.Sell).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
            var ambiguousBuys = proposed.SelectMany(p => p.Buys).GroupBy(id => id).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
            var first = group.First();
            InKindTransferCandidate Entry(Guid source, Guid dest, Guid? sell, List<Guid> buys, bool convertible, string? reason)
            {
                decimal? qty = sell is { } sold ? group.Where(l => l.HeaderId == sold).Sum(l => -l.Quantity) : null;
                return new InKindTransferCandidate(
                    SellHeaderId: sell,
                    BuyHeaderIds: buys,
                    SourceAccountId: source,
                    SourceAccountName: brokerages.Single(x => x.Id == source).Name,
                    DestAccountId: dest,
                    DestAccountName: brokerages.Single(x => x.Id == dest).Name,
                    SecurityId: group.Key.SecurityId,
                    SecurityTicker: first.SecurityTicker,
                    SecurityName: first.SecurityName,
                    Quantity: qty,
                    BuyQuantity: group.Where(l => buys.Contains(l.HeaderId)).Sum(l => l.Quantity),
                    SaleCash: sell is { } cashed ? cashOf.GetValueOrDefault(cashed) : 0m,
                    BuyCash: -buys.Sum(id => cashOf.GetValueOrDefault(id)),
                    Date: group.Key.Day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
                    HasFee: (sell is { } feed && feeHeaderIds.Contains(feed)) || buys.Any(feeHeaderIds.Contains),
                    Convertible: convertible,
                    Reason: reason,
                    CashTransfers: [.. transferLegs
                        .Where(t => t.Day == group.Key.Day && t.Accounts.Contains(source) && t.Accounts.Contains(dest))
                        .Select(t => t.HeaderId)]);
            }
            foreach (var p in proposed)
            {
                var reason = ambiguousSells.Contains(p.Sell) ? "the sale matches buys on more than one brokerage"
                    : p.Buys.Any(ambiguousBuys.Contains) ? "the buy matches sales on more than one brokerage"
                    : null;
                results.Add(Entry(p.Source, p.Dest, p.Sell, p.Buys, reason is null, reason));
            }
            foreach (var l in leftovers)
                results.Add(Entry(l.Source, l.Dest, l.Sells.Count == 1 ? l.Sells[0] : null, l.Buys, false, l.Reason));
        }
        return results.OrderBy(c => c.Date).ThenBy(c => c.SecurityName)
            .ThenByDescending(c => c.Convertible).ThenBy(c => c.SellHeaderId).ToList();
    }
}

/// <summary>What <see cref="InvestmentReportingRepository.FirstInvestedDayOfAsync"/> reads
/// of an investment account: its id, start date and opening balance.</summary>
internal readonly record struct InvestmentAccountStart(Guid Id, DateOnly? OpenedOn, decimal OpeningBalance);
