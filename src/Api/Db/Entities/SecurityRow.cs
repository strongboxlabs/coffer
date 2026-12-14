namespace Coffer.Api.Db.Entities;

/// <summary>
/// EF entity for <c>securities</c>. The catalog of investment instruments
/// referenced by <c>holdings</c>, <c>lots</c>, <c>security_prices</c>, and
/// the holdings-side legs of investment transactions (<c>txn_legs.security_id</c>).
/// </summary>
internal sealed class SecurityRow
{
    public Guid Id { get; init; }
    public Guid LedgerId { get; init; }

    // Mutable from this layer for slice A3's PATCH /securities path.
    // Name/Ticker/Cusip/AssetClass/Exchange/IsActive are user-editable;
    // the EF change tracker writes the diff back inside the same
    // transaction that validated uniqueness.
    public string? Ticker { get; set; }
    public string? Cusip { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? AssetClass { get; set; }
    // Rich classification (ADR-0067) — orthogonal, single-vocabulary dimensions;
    // style is split per asset class (only the relevant pair is populated).
    public string? VehicleType { get; set; }
    public string? Region { get; set; }
    public string? EquitySize { get; set; }
    public string? EquityStyle { get; set; }
    public string? FiDuration { get; set; }
    public string? FiCredit { get; set; }
    public string? TaxCharacter { get; set; }
    public string? ClassificationSource { get; set; }
    public string? ClassificationConfidence { get; set; }
    public string? Exchange { get; set; }
    public bool IsActive { get; set; }

    // ADR-0054 D2 (slice A2): market-data override knobs, user-editable.
    // QuoteSymbol overrides Ticker as the symbol sent to the price provider
    // (NULL → use Ticker). AutoPrice excludes the security from automated
    // fetches when false (manual-only / hand-pinned).
    public string? QuoteSymbol { get; set; }
    // Defaults true to match the DB column default (migration 131) so a
    // construction site that doesn't set it can't silently insert false
    // (the C# bool default). EF overwrites it from the column on read.
    public bool AutoPrice { get; set; } = true;

    // ADR-0054 D2: whether QuoteSymbol is a public market ticker. Default true;
    // false = a private / feed-internal symbol (e.g. a 529 portfolio number),
    // matched by the no-egress feed provider but never sent to external ones.
    // DB CHECK (mig 156): may only be false when QuoteSymbol is non-null.
    public bool QuoteSymbolPublic { get; set; } = true;

    // ADR-0114 D5 (migration 300): when a Yahoo read last named this security's
    // currency. Written only by QuoteCurrencyConfirmation, with the re-stamp of the
    // security's fetch rows; NULL until a read has named it.
    public DateTime? QuoteCurrencyConfirmedAt { get; set; }

    // The most decimal places a typed share count may carry (ADR-0120), and the
    // resolution Check consistency judges this security's Moneydance-imported trades at
    // (ADR-0084 D7). Set by the importer and, from ADR-0120, by the user (create, PATCH).
    public int ShareDecimals { get; set; }
    public string? ExternalId { get; init; }
    public DateTime CreatedAt { get; init; }

    /// <summary>Migration 317 (ADR-0126): the security's edit version. 1 when created; plus 1
    /// per write an editor could have loaded the row for, inside the ledger write lock, through
    /// <see cref="BumpVersion"/>. Not an EF concurrency token.</summary>
    public long Version { get; private set; } = 1;

    /// <summary>Count one write to this security (ADR-0126).</summary>
    internal void BumpVersion() => Version += 1;
}
