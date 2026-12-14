// DTOs for the OFX/QFX file-upload ingest endpoints
// (ADR-0031 Phase 4). Mirrors the API contracts in
// `src/Api/Contracts/OfxIngestDtos.cs` — keep in sync.

/** One account block discovered in a parsed OFX/QFX file. */
export interface OfxPreviewAccount {
    /** Composite provider-stable key for this statement block. The
     *  SPA echoes this back to the import endpoint so the
     *  orchestrator dispatches the right transactions to the right
     *  Coffer account. Opaque format. */
    providerAccountId: string;
    /** Coarse type from the OFX wire shape: 'bank', 'credit_card',
     *  or 'investment'. Slice 1 supports bank + credit_card only;
     *  investment blocks surface in preview but reject at import. */
    accountType: 'bank' | 'credit_card' | 'investment';
    /** ISO-4217 currency reported on the statement. Null when the
     *  file omitted it. */
    currency: string | null;
    /** Transactions parsed for this account block. */
    transactionCount: number;
    /** The securities this block's transactions reference (OFX investment
     *  blocks, FU-023). Absent or empty for every other block and for
     *  QIF/CSV previews. */
    securities?: OfxPreviewSecurity[];
}

/** One security an OFX investment block references. */
export interface OfxPreviewSecurity {
    /** The id exactly as the import stores it on each row — the key a
     *  mapping is recorded under. Resolved by the server; echo it back
     *  unchanged in `OfxSecurityMapping.providerSecurityId`. */
    providerSecurityId: string;
    /** The file's name for it, when the file lists one. */
    name: string | null;
    /** The ticker the file lists for it; null when it lists none (the id
     *  above is then a FIID or the raw security id). */
    ticker: string | null;
    /** Its CUSIP, when the file identifies it by one. */
    cusip: string | null;
    /** The id type the file references it by, as written. */
    idType: string | null;
    /** Transactions of this block that reference it. */
    transactionCount: number;
    /** The ledger security an existing mapping already resolves it to. */
    mappedSecurityId: string | null;
}

/** One mapping chosen in the import dialog's securities step. */
export interface OfxSecurityMapping {
    providerSecurityId: string;
    securityId: string;
}

/** One partial-failure entry from preview or import. */
export interface OfxIngestError {
    code: string;
    message: string;
}

/** Response from `POST /api/ledgers/{lid}/ingest/ofx/preview`. */
export interface OfxPreviewResponse {
    accounts: OfxPreviewAccount[];
    errors: OfxIngestError[];
}

/** Response from `POST /api/ledgers/{lid}/ingest/ofx/import`.
 *  Mirrors the SimpleFIN sync result so the summary panel renders
 *  uniformly across ingest sources. */
export interface OfxImportResponse {
    syncRunId: string;
    accountsDiscovered: number;
    transactionsForReview: number;
    alreadyKnown: number;
    errors: OfxIngestError[];
}
