namespace Coffer.Api.Ingest;

/// <summary>
/// Output of <see cref="IFileProvider.ParseAsync"/>. Mirrors
/// <see cref="PullResult"/> minus the auth-state signals that don't
/// apply to a per-upload stateless provider.
/// </summary>
/// <remarks>
/// OFX/QFX uploads are inherently multi-account (a single file from
/// one bank typically carries checking + savings + a credit card).
/// <see cref="DiscoveredAccounts"/> exposes one entry per statement
/// block in the file so the preview surface can show "this file has
/// 3 accounts" and the SPA's mapping wizard can prompt for one Coffer
/// account binding per discovered provider account. Each
/// <see cref="IngestedTransaction"/> carries its statement's
/// <see cref="IngestedTransaction.ProviderAccountId"/> so the
/// orchestrator can dispatch transactions to the right Coffer account
/// during import.
/// </remarks>
public sealed record FileResult(
    IReadOnlyList<IngestedTransaction> Transactions,
    IReadOnlyList<DiscoveredFileAccount> DiscoveredAccounts,
    IReadOnlyList<IngestError> Errors);

/// <summary>
/// One account block surfaced by a file-provider parse. For OFX/QFX,
/// composed from <c>BANKACCTFROM</c> or <c>CCACCTFROM</c> /
/// <c>INVACCTFROM</c>; for CSV-per-institution providers, derived
/// from the institution's wire shape (single-account is common
/// there).
/// </summary>
public sealed record DiscoveredFileAccount(
    /// <summary>Composite provider-stable key for the source account.
    /// OFX: <c>{BANKID}:{ACCTID}</c> for bank, <c>card:{ACCTID}</c>
    /// for credit cards, <c>inv:{BROKERID}:{ACCTID}</c> for
    /// investments. The exact composition is provider-private; the
    /// orchestrator treats it as opaque and uses it only to dispatch
    /// transactions per mapping.</summary>
    string ProviderAccountId,
    /// <summary>Coarse account type the provider reported.
    /// OFX values: <c>"bank"</c>, <c>"credit_card"</c>,
    /// <c>"investment"</c>. Drives the SPA's mapping wizard's
    /// suggested-account filter.</summary>
    string AccountType,
    /// <summary>ISO-4217 currency on the statement (e.g. <c>"USD"</c>),
    /// null for a format that states none (QIF, CSV). An import into an
    /// account in another currency is refused before its run opens
    /// (<see cref="StatementCurrencyMismatchException"/>, ADR-0114 D13).</summary>
    string? Currency,
    /// <summary>Count of transactions parsed for this account block.
    /// Surface only — the actual transactions live on
    /// <see cref="FileResult.Transactions"/>, filterable by
    /// <see cref="IngestedTransaction.ProviderAccountId"/>.</summary>
    int TransactionCount,
    /// <summary>The securities the block's parsed transactions reference, one per
    /// resolved provider security id (OFX investment blocks only; null for every
    /// other block and format). Lets the import dialog ask for each security's
    /// mapping once, before the rows land.</summary>
    IReadOnlyList<DiscoveredFileSecurity>? Securities = null);

/// <summary>
/// One security a file block's transactions reference.
/// </summary>
/// <param name="ProviderSecurityId">The id exactly as the provider writes it on
/// <see cref="IngestedTransaction.SecurityTickerHint"/>: the key a
/// <c>provider_security_mappings</c> row is stored under. The server resolves it so a
/// client can never form a different key.</param>
/// <param name="Name">The file's name for the security, when it lists one.</param>
/// <param name="Ticker">The ticker the file lists for it; null when it lists none (the
/// id above is then a FIID or the raw security id, not a ticker).</param>
/// <param name="Cusip">The CUSIP, when the file identifies the security by one.</param>
/// <param name="IdType">The id type the transactions reference it by
/// (<c>CUSIP</c>, <c>ISIN</c>, ...), as written.</param>
/// <param name="TransactionCount">Transactions of the block that reference it.</param>
public sealed record DiscoveredFileSecurity(
    string ProviderSecurityId,
    string? Name,
    string? Ticker,
    string? Cusip,
    string? IdType,
    int TransactionCount);
