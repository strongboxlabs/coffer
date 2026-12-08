using System.Linq.Expressions;

using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db.Guard;

/// <summary>
/// The balance guard's reads (ADR-0119): legs with the facts <see cref="Frame"/> needs,
/// through one LINQ shape, filtered by header, by merge winner, by account, by security,
/// or by account and day. Templates are never read. Every read is keyed: a header or leg
/// id, an account, a security, and a day written as a range of instants so the posted-at
/// index serves it.
/// </summary>
internal static class FrameReader
{
    /// <summary>Every leg of the headers named.</summary>
    public static Task<List<FrameLeg>> HeadersAsync(AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid> headerIds, CancellationToken ct) =>
        headerIds.Count == 0
            ? Task.FromResult(new List<FrameLeg>())
            : ReadAsync(db, ledgerId, l => headerIds.Contains(l.HeaderId), h => true, ct);

    /// <summary>Every leg of the headers merged into the winners named.</summary>
    public static Task<List<FrameLeg>> LosersAsync(AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid> winnerIds, CancellationToken ct) =>
        winnerIds.Count == 0
            ? Task.FromResult(new List<FrameLeg>())
            : ReadAsync(db, ledgerId, l => true, h => h.IsMergedInto != null && winnerIds.Contains(h.IsMergedInto.Value), ct);

    /// <summary>Every leg on the given accounts, on every day.</summary>
    public static Task<List<FrameLeg>> AccountsAsync(AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid> accountIds, CancellationToken ct) =>
        accountIds.Count == 0
            ? Task.FromResult(new List<FrameLeg>())
            : ReadAsync(db, ledgerId, l => accountIds.Contains(l.AccountId), h => true, ct);

    /// <summary>Every leg that carries one of the securities named.</summary>
    public static Task<List<FrameLeg>> SecuritiesAsync(AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid> securityIds, CancellationToken ct) =>
        securityIds.Count == 0
            ? Task.FromResult(new List<FrameLeg>())
            : ReadAsync(db, ledgerId, l => l.SecurityId != null && securityIds.Contains(l.SecurityId.Value), h => true, ct);

    /// <summary>Every leg on the given accounts, on the given days.</summary>
    public static Task<List<FrameLeg>> AccountDaysAsync(
        AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid> accountIds, IReadOnlyCollection<DateOnly> days, CancellationToken ct) =>
        accountIds.Count == 0 || days.Count == 0
            ? Task.FromResult(new List<FrameLeg>())
            : ReadAsync(db, ledgerId, l => accountIds.Contains(l.AccountId), OnDays(days), ct);

    /// <summary>Every leg of the whole ledger.</summary>
    public static Task<List<FrameLeg>> LedgerAsync(AppDbContext db, Guid ledgerId, CancellationToken ct) =>
        ReadAsync(db, ledgerId, l => true, h => true, ct);

    /// <summary>A header on any of <paramref name="days"/>: one range of instants per run of
    /// consecutive days, so the filter reads <c>posted_at</c> through its index.</summary>
    internal static Expression<Func<TxnHeaderRow, bool>> OnDays(IReadOnlyCollection<DateOnly> days)
    {
        var h = Expression.Parameter(typeof(TxnHeaderRow), "h");
        var posted = Expression.Property(h, nameof(TxnHeaderRow.PostedAt));
        Expression? any = null;
        foreach (var (from, to) in Runs(days))
        {
            var range = Expression.AndAlso(
                Expression.GreaterThanOrEqual(posted, Expression.Constant(from)),
                Expression.LessThan(posted, Expression.Constant(to)));
            any = any is null ? range : Expression.OrElse(any, range);
        }
        return Expression.Lambda<Func<TxnHeaderRow, bool>>(any ?? Expression.Constant(false), h);
    }

    /// <summary>The runs of consecutive days, each as a half-open range of UTC instants.</summary>
    internal static IEnumerable<(DateTime From, DateTime To)> Runs(IReadOnlyCollection<DateOnly> days)
    {
        var ordered = days.Distinct().Order().ToList();
        var i = 0;
        while (i < ordered.Count)
        {
            var start = ordered[i];
            var end = start;
            while (i + 1 < ordered.Count && ordered[i + 1] == end.AddDays(1)) end = ordered[++i];
            i++;
            yield return (start.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc),
                          end.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc));
        }
    }

    /// <summary>One leg as the reader reads it.</summary>
    internal sealed class Row
    {
        public Guid Id { get; init; }
        public Guid HeaderId { get; init; }
        public int PostingIndex { get; init; }
        public Guid AccountId { get; init; }
        public decimal Amount { get; init; }
        public string? PostingRole { get; init; }
        public Guid? SecurityId { get; init; }
        public decimal? Quantity { get; init; }
        public DateTime PostedAt { get; init; }
        public bool IsHidden { get; init; }
        public Guid? IsMergedInto { get; init; }
        public bool IsPending { get; init; }
        public bool Cleared { get; init; }
        public bool IsCategory { get; init; }
        public string CurrencyCode { get; init; } = "";
    }

    /// <summary>The one query every read sends, filtered by leg and by header: what a cost
    /// test explains, and what <see cref="ReadAsync"/> runs.</summary>
    internal static IQueryable<Row> Query(
        AppDbContext db,
        Guid ledgerId,
        Expression<Func<TxnLegRow, bool>> legFilter,
        Expression<Func<TxnHeaderRow, bool>> headerFilter)
    {
        var legs = db.TxnLegs.AsNoTracking().Where(l => l.LedgerId == ledgerId).Where(legFilter);
        var headers = db.TxnHeaders.AsNoTracking().Where(h => h.LedgerId == ledgerId && !h.IsRecurringTemplate).Where(headerFilter);
        // One row per leg. A category leg's real-sibling currency (Frame.KeyOf) is read
        // after, for category legs only, in one grouped statement (ReadAsync): asked here
        // per leg, it cost an index probe of the posting for every leg read, the bulk of a
        // whole account's read.
        return from l in legs
               join h in headers on l.HeaderId equals h.Id
               join a in db.Accounts.AsNoTracking() on l.AccountId equals a.Id
               from r in db.TxnLegRecon.AsNoTracking().Where(r => r.LegId == l.Id).DefaultIfEmpty()
               select new Row
               {
                   Id = l.Id,
                   HeaderId = l.HeaderId,
                   PostingIndex = l.PostingIndex,
                   AccountId = l.AccountId,
                   Amount = l.Amount,
                   PostingRole = l.PostingRole,
                   SecurityId = l.SecurityId,
                   Quantity = l.Quantity,
                   PostedAt = h.PostedAt,
                   IsHidden = h.IsHidden,
                   IsMergedInto = h.IsMergedInto,
                   IsPending = h.IsPending,
                   Cleared = r != null && r.Status == "cleared",
                   IsCategory = a.AccountType == "category",
                   CurrencyCode = a.CurrencyCode,
               };
    }

    /// <summary>The lowest currency among each posting's legs on a real account, for the
    /// postings of <paramref name="headerIds"/>: what a category leg there counts in
    /// (Frame.KeyOf). A category leg is never on a real account, so its own posting's set is
    /// exactly its other real legs.</summary>
    private static async Task<Dictionary<(Guid HeaderId, int PostingIndex), string>> RealCurrenciesAsync(
        AppDbContext db, Guid ledgerId, IReadOnlyCollection<Guid> headerIds, CancellationToken ct)
    {
        if (headerIds.Count == 0) return [];
        var ids = headerIds.ToArray();
        var rows = await (
                from s in db.TxnLegs.AsNoTracking()
                join a in db.Accounts.AsNoTracking() on s.AccountId equals a.Id
                where s.LedgerId == ledgerId && ids.Contains(s.HeaderId) && a.AccountType != "category"
                group a.CurrencyCode by new { s.HeaderId, s.PostingIndex } into g
                select new { g.Key.HeaderId, g.Key.PostingIndex, Currency = g.Min() })
            .ToListAsync(ct)
            .ConfigureAwait(false);
        return rows.Where(r => r.Currency is not null)
            .ToDictionary(r => (r.HeaderId, r.PostingIndex), r => r.Currency!);
    }

    private static async Task<List<FrameLeg>> ReadAsync(
        AppDbContext db,
        Guid ledgerId,
        Expression<Func<TxnLegRow, bool>> legFilter,
        Expression<Func<TxnHeaderRow, bool>> headerFilter,
        CancellationToken ct)
    {
        var rows = await Query(db, ledgerId, legFilter, headerFilter).ToListAsync(ct).ConfigureAwait(false);
        var real = await RealCurrenciesAsync(db, ledgerId,
                [.. rows.Where(r => r.IsCategory).Select(r => r.HeaderId).Distinct()], ct)
            .ConfigureAwait(false);
        return [.. rows.Select(r => new FrameLeg
        {
            LegId = r.Id,
            HeaderId = r.HeaderId,
            PostingIndex = r.PostingIndex,
            AccountId = r.AccountId,
            Amount = r.Amount,
            PostingRole = r.PostingRole,
            SecurityId = r.SecurityId,
            Quantity = r.Quantity,
            Day = HeaderDates.UtcDay(r.PostedAt),
            Hidden = r.IsHidden,
            Merged = r.IsMergedInto != null,
            MergedInto = r.IsMergedInto,
            Pending = r.IsPending,
            ReconCleared = r.Cleared,
            IsCategory = r.IsCategory,
            Currency = r.CurrencyCode,
            RealSiblingCurrency = r.IsCategory ? real.GetValueOrDefault((r.HeaderId, r.PostingIndex)) : null,
        })];
    }
}
