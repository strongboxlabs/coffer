namespace Coffer.Api.Contracts;

// Provider-neutral file-ingest wire shapes (ADR-0031 Phase 4 /
// ADR-0042). OFX/QFX and QIF imports share identical preview/import
// response shapes — they differ only by route segment, provider-key
// constant, and error-code prefix (carried by the endpoint mapper,
// not the DTO). These records replace the former per-provider
// OfxIngestDtos / QifIngestDtos sets; the JSON field names are
// unchanged so the SPA's existing ofx.ts / qif.ts types stay
// byte-compatible.

/// <summary>
/// One account block surfaced from a parsed import file. For OFX/QFX
/// this is one statement block (bank / credit_card / investment); for
/// QIF — single-account-implicit — there is exactly one entry with a
/// sentinel <see cref="ProviderAccountId"/>.
/// </summary>
public sealed record FileIngestAccountDto(
    /// <summary>Composite provider-stable key for this account block.
    /// The SPA echoes it back to the import endpoint as the
    /// <c>providerAccountId</c> filter so the orchestrator dispatches
    /// the right transactions to the right Coffer account. Opaque
    /// format — see each provider.</summary>
    string ProviderAccountId,
    /// <summary>Coarse account type the provider reported: OFX —
    /// <c>"bank"</c> / <c>"credit_card"</c> / <c>"investment"</c>;
    /// QIF — <c>"investment"</c> / <c>"bank"</c>. Drives the SPA
    /// mapping wizard's suggested-account filter.</summary>
    string AccountType,
    /// <summary>ISO-4217 currency reported on the statement (e.g.
    /// <c>"USD"</c>). NULL when the file omitted it (always null for
    /// QIF).</summary>
    string? Currency,
    /// <summary>Count of supported transactions parsed for this
    /// account block — previews the import size to the user.</summary>
    int TransactionCount,
    /// <summary>The securities this block's transactions reference (OFX
    /// investment blocks); an empty or absent list for every other block.</summary>
    IReadOnlyList<FileIngestSecurityDto>? Securities = null);

/// <summary>
/// One security an account block's transactions reference, as the preview
/// reports it so the import dialog can ask for its mapping up front (FU-023).
/// </summary>
/// <param name="ProviderSecurityId">The provider's id for it exactly as the import
/// will store it on each row, which is the key a mapping is recorded under. Echo it
/// back unchanged in <see cref="FileIngestSecurityMappingDto.ProviderSecurityId"/>.</param>
/// <param name="Name">The file's name for it, when the file lists one.</param>
/// <param name="Ticker">The ticker the file lists for it; null when it lists none.</param>
/// <param name="Cusip">Its CUSIP, when the file identifies it by one.</param>
/// <param name="IdType">The id type the file references it by, as written.</param>
/// <param name="TransactionCount">Transactions of this block that reference it.</param>
/// <param name="MappedSecurityId">The ledger security an existing mapping already
/// resolves it to; null when none does.</param>
public sealed record FileIngestSecurityDto(
    string ProviderSecurityId,
    string? Name,
    string? Ticker,
    string? Cusip,
    string? IdType,
    int TransactionCount,
    Guid? MappedSecurityId);

/// <summary>
/// One mapping the import dialog sends with an import: the file's security id →
/// a security of the ledger. Carried as a JSON list in the optional
/// <c>securityMappings</c> multipart field.
/// </summary>
public sealed record FileIngestSecurityMappingDto(
    string ProviderSecurityId,
    Guid SecurityId);

/// <summary>One partial-failure entry surfaced during preview or
/// import (e.g. an unsupported investment transaction type that was
/// skipped).</summary>
public sealed record FileIngestErrorDto(string Code, string Message);

/// <summary>
/// Response body for <c>POST /api/ledgers/{ledgerId}/ingest/{segment}/preview</c>.
/// The SPA's upload wizard uses this to show "this file contains N
/// accounts" before the user picks per-account mappings. No DB writes
/// happen on preview.
/// </summary>
public sealed record FileIngestPreviewResponse(
    IReadOnlyList<FileIngestAccountDto> Accounts,
    IReadOnlyList<FileIngestErrorDto> Errors);

/// <summary>
/// Response body for <c>POST /api/ledgers/{ledgerId}/ingest/{segment}/import</c>.
/// Mirrors the SimpleFIN sync result so the SPA reuses its existing
/// import-result rendering across every ingest source.
/// </summary>
public sealed record FileIngestImportResponse(
    Guid SyncRunId,
    int AccountsDiscovered,
    int TransactionsForReview,
    int AlreadyKnown,
    IReadOnlyList<FileIngestErrorDto> Errors);
