using System.Linq.Expressions;

using Coffer.Api.Db.Entities;

namespace Coffer.Api.Db;

/// <summary>
/// The implied tax date (ADR-0116 D1): the tax date entered on the transaction, otherwise
/// its posted date, on the UTC calendar day. Derived, never stored; any logic that needs a
/// tax date reads it here.
/// </summary>
/// <remarks>
/// <para>Its first reader is the reports' tax-date basis (ADR-0104 D5), which counts a posting
/// on this date: the range it falls in, the period it is grouped under, and the day its
/// exchange rate is read for. A report's lines and their export name it as each line's
/// tax date, beside the one entered.</para>
/// <para>It is an instant, not a day, so a query compares and groups it exactly as it does
/// <c>posted_at</c>. The day is the instant's UTC day: the session time zone is pinned to
/// UTC (<c>ReportTimeBucket</c>), so a period key extracted from it is the UTC day's, and a
/// range bound at midnight UTC, which every range a report resolves for a caller's day
/// has, compares the day.</para>
/// </remarks>
internal static class ImpliedTaxDate
{
    /// <summary>The row's implied tax date, as an expression a query composes.</summary>
    public static readonly Expression<Func<ResolvedTransactionView, DateTime>> Of =
        r => r.TransactedAt ?? r.PostedAt;

    /// <summary>
    /// The implied tax date's day for a transaction already read: the day of
    /// <paramref name="transactedAt"/>, the tax date entered, else of
    /// <paramref name="postedAt"/>, on the UTC calendar. What a report's line and its
    /// export say a transaction's tax date is.
    /// </summary>
    public static DateOnly Day(DateTime? transactedAt, DateTime postedAt) =>
        HeaderDates.UtcDay(transactedAt ?? postedAt);
}
