namespace Coffer.Api.Contracts;

/// <summary>
/// Why an in-kind conversion was refused (ADR-0065 D4 amended), as
/// <see cref="InKindConversionResult.Refusal"/>. Nothing was written; the
/// <see cref="InKindConversionResult.RefusalDetail"/> names the figure or row.
/// </summary>
public static class InKindConversionRefusals
{
    public const string SellNotFound = "sell-not-found";
    public const string BuyNotFound = "buy-not-found";
    /// <summary>The sale is not a live sell or sellx, or a buy not a live buy or buyx.</summary>
    public const string NotASellOrBuy = "not-a-sell-or-buy";
    /// <summary>A member is hidden, merged away, pending, or awaiting review.</summary>
    public const string NotSettled = "not-settled";
    /// <summary>A member already belongs to a conversion.</summary>
    public const string AlreadyConverted = "already-converted";
    /// <summary>A member does not hold exactly one line of shares.</summary>
    public const string NotOneShareLine = "not-one-share-line";
    public const string SecurityDiffers = "security-differs";
    /// <summary>The sale and a buy are on the same brokerage, or the buys on several.</summary>
    public const string AccountsInvalid = "accounts-invalid";
    public const string CurrencyDiffers = "currency-differs";
    /// <summary>The buys' shares do not equal the sale's, to the last place.</summary>
    public const string SharesDiffer = "shares-differ";
    /// <summary>A member's line is mid-reconciliation.</summary>
    public const string Reconciling = "reconciling";
    /// <summary>A member's posting does not sum to zero (two amounts across currencies).</summary>
    public const string PostingUnbalanced = "posting-unbalanced";
    /// <summary>The sale's cash and the buys' cash do not pair off: the correction would
    /// need a leg nobody entered.</summary>
    public const string CashNotNetted = "cash-not-netted";
    /// <summary>A posting of the sale or a buy, other than its shares, has no line on that
    /// member's brokerage: the correction that carries it, owned by that brokerage, would
    /// not have its owner on every posting (ADR-0108).</summary>
    public const string LineOffItsBrokerage = "line-off-its-brokerage";
    /// <summary>The cash the sale's shares are paired with, and the cash a buy's shares are
    /// paired with, both sit on accounts that are neither brokerage, so the line that pairs
    /// that cash again touches neither: no correction could own it with its owner on it
    /// (ADR-0108). A sellx or buyx through a bank account is not this: it pairs its shares
    /// with its own brokerage's cash and moves the cash on a line of its own.</summary>
    public const string CashOffBothBrokerages = "cash-off-both-brokerages";
    /// <summary>A pair spanning days whose cash does not net to zero on an account over
    /// the days it spans.</summary>
    public const string CrossDayCashNotNetted = "cross-day-cash-not-netted";
    /// <summary>The source held fewer shares than the unit moves where the transfer
    /// stands, with the unit's own rows left out.</summary>
    public const string InsufficientShares = "insufficient-shares";
    /// <summary>The conversion would leave a position shorter of shares than it was.</summary>
    public const string ShortfallWorse = "shortfall-worse";
    /// <summary>The transfer's create refused (an inactive account the originals are not
    /// on, a missing rate); the detail names its failure.</summary>
    public const string TransferRefused = "transfer-refused";
}

/// <summary>One lot a conversion's transfer carries: the shares, the source lot's unit
/// cost and its purchase instant.</summary>
public sealed record InKindLotDto(decimal Quantity, decimal UnitCost, DateTime AcquiredAt);

/// <summary>Which of a conversion's corrections a leg is on (ADR-0119 D11): the one the
/// source brokerage owns, or the one the destination brokerage owns.</summary>
public static class InKindCorrections
{
    /// <summary>Owned by the source brokerage: the sale's lines and the re-paired cash it has
    /// a line in.</summary>
    public const string Source = "source";
    /// <summary>Owned by the destination brokerage: the buys' lines and any re-paired cash
    /// the source has no line in.</summary>
    public const string Destination = "destination";
}

/// <summary>One leg of a conversion's corrections, and which correction it is on
/// (<see cref="InKindCorrections"/>).</summary>
public sealed record InKindCorrectionLegDto(string Correction, Guid AccountId, decimal Amount, string? PostingRole, bool Cleared);

/// <summary>One cell whose figures the conversion changes: the account (and security, on
/// a holdings account) on a UTC day, and its live, cleared and share sums before and after.</summary>
public sealed record InKindCellDto(
    Guid AccountId, Guid? SecurityId, DateOnly Day, string? Currency,
    decimal LiveBefore, decimal LiveAfter, decimal ClearedBefore, decimal ClearedAfter,
    decimal SharesBefore, decimal SharesAfter);

/// <summary>One sale whose realized gain the conversion changes: the fake sale's, which
/// goes, and every later sale of the moved shares, re-based on the lots they now take.
/// Short and long term as the tax year reads them.</summary>
public sealed record InKindGainDto(
    Guid SellLegId, DateTime SoldAt, decimal? GainBefore, decimal? GainAfter,
    decimal? LongTermBefore, decimal? LongTermAfter);

/// <summary>
/// What an in-kind conversion did, or on a dry run would do (the real write, rolled back):
/// the transfer and its lots, the corrections and their legs, every cell it changes, and
/// every realized gain that changes. On a refusal, only the reason and its detail.
/// </summary>
/// <param name="SourceCorrectionHeaderId">The correction the source brokerage owns (the
/// sale's lines and the re-paired cash it has a line in); null on a dry run or when it had
/// none to carry.</param>
/// <param name="DestinationCorrectionHeaderId">The correction the destination brokerage owns
/// (the buys' lines and any re-paired cash the source has no line in); null on a dry run or
/// when it had none to carry.</param>
/// <param name="Correction">Every leg of both corrections, each naming its correction.</param>
public sealed record InKindConversionResult(
    bool DryRun,
    string? Refusal,
    string? RefusalDetail,
    Guid? TransferHeaderId,
    Guid? SourceCorrectionHeaderId,
    Guid? DestinationCorrectionHeaderId,
    IReadOnlyList<InKindLotDto> Lots,
    IReadOnlyList<InKindCorrectionLegDto> Correction,
    IReadOnlyList<InKindCellDto> Cells,
    IReadOnlyList<InKindGainDto> Gains)
{
    public bool Ok => Refusal is null;

    internal static InKindConversionResult Refused(bool dryRun, string refusal, string detail) =>
        new(dryRun, refusal, detail, null, null, null, [], [], [], []);
}
