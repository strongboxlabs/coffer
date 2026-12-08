namespace Coffer.Api.Db.Entities;

/// <summary>
/// EF entity for <c>in_kind_conversions</c> (migration 310, ADR-0065 D4 amended, ADR-0119
/// D11): one in-kind conversion, its transfer of shares and the corrections carrying the
/// converted pair's cash, one per brokerage that had a line to carry. The rows it hid are
/// <see cref="InKindConversionOriginalRow"/>.
/// </summary>
internal sealed class InKindConversionRow
{
    public Guid Id { get; init; }
    public Guid LedgerId { get; init; }
    public Guid TransferHeaderId { get; init; }
    /// <summary>The correction owned by the source brokerage: the sale's lines and the
    /// re-paired cash it has a line in. Null when the source had none to carry.</summary>
    public Guid? SourceCorrectionHeaderId { get; init; }
    /// <summary>The correction owned by the destination brokerage: the buys' lines and any
    /// re-paired cash the source has no line in. Null when the destination had none to
    /// carry.</summary>
    public Guid? DestinationCorrectionHeaderId { get; init; }
    public DateTime CreatedAt { get; init; }
}

/// <summary>
/// EF entity for <c>in_kind_conversion_originals</c> (migration 310): a row an in-kind
/// conversion hid, and its side of the pair.
/// </summary>
internal sealed class InKindConversionOriginalRow
{
    public Guid HeaderId { get; init; }
    public Guid LedgerId { get; init; }
    public Guid ConversionId { get; init; }
    /// <summary><c>sell</c> or <c>buy</c>.</summary>
    public string Side { get; init; } = "";
}
