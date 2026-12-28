import { formatAsSent, formatCurrency } from '@/lib/money';
import type { LedgerOperationSummary, SyncErrorDto, SyncRunDetail, SyncRunPromotionDto } from '@/lib/types';
import { DEMO_EXAMPLES, MARKET_SERIES_BACKFILL } from '@/lib/ledgerOperationDisplay';

/** The Provider filter's choices, in the desktop's order; the first is no filter. */
export const PROVIDER_OPTIONS = [
    { value: '', label: 'All operations' },
    { value: 'simplefin', label: 'SimpleFIN' },
    { value: 'ofx', label: 'OFX' },
    { value: 'qif', label: 'QIF' },
    // A file run is recorded under its reader's key; the server matches the key exactly.
    { value: 'csv-generic', label: 'CSV import' },
    { value: 'csv-fidelity', label: 'Fidelity CSV import' },
    { value: 'moneydance', label: 'Moneydance import' },
    { value: 'demo', label: 'Demo examples' },
    { value: 'quote-refresh', label: 'Quotes' },
    { value: MARKET_SERIES_BACKFILL, label: 'Rates and benchmarks backfill' },
    { value: 'snapshot-restore', label: 'Snapshot restore' },
] as const;

/** The Period filter's choices; 0 is all time. */
export const DAYS_OPTIONS = [
    { value: 1, label: 'Last day' },
    { value: 3, label: 'Last 3 days' },
    { value: 7, label: 'Last week' },
    { value: 30, label: 'Last 30 days' },
    { value: 0, label: 'All time' },
] as const;

/**
 * A run has something to open when it recorded errors, cleared pending charges (the
 * list says which cleared at a different amount), or ended without finishing: a failed
 * run's message is only on the detail, and a needs-reauth run opens to say what to do.
 * A Demo's examples row that stopped partway opens too: it records the examples not
 * added, and why, as its message, with no error rows (ADR-0115 D3). A partial run of
 * any other kind is not matched by status alone, since one without error rows would
 * open to nothing. A clean run has nothing behind its line, so it is not offered as
 * expandable.
 */
export function hasRunDetail(run: LedgerOperationSummary): boolean {
    return (
        run.errorCount > 0
        || (run.details.txns_promoted ?? 0) > 0
        || run.status === 'failed'
        || run.status === 'needs_reauth'
        || (run.providerKey === DEMO_EXAMPLES && run.status === 'partial')
    );
}

/** What a needs-reauth run means and what to do, since that run records no message of
 *  its own: the bank refused the stored access, and only an owner re-connecting fixes it. */
export const NEEDS_REAUTH_LINE =
    'The bank refused this connection\'s stored access, so nothing was pulled. '
    + 'Re-connect it in Settings → Bank feeds.';

/**
 * A run's errors grouped by the source that raised them, in the order each source first
 * appears. Errors that name no source (a sync's, and any row written before sources were
 * recorded) form one group with no heading, so such a run reads as it always did.
 */
export function errorGroups(errors: readonly SyncErrorDto[]): { source: string | null; errors: SyncErrorDto[] }[] {
    const groups = new Map<string | null, SyncErrorDto[]>();
    for (const e of errors) {
        const list = groups.get(e.providerKey);
        if (list) list.push(e);
        else groups.set(e.providerKey, [e]);
    }
    return [...groups].map(([source, list]) => ({ source, errors: list }));
}

/**
 * The account an error's message is led by. The account is named by what the server
 * resolved, else by the feed's id for it, unless the message already carries that id,
 * as a sync's errors and older rows do. Null when the message stands alone.
 */
export function errorAccount(error: SyncErrorDto): string | null {
    const id = error.simpleFinAccountId;
    return error.accountLabel ?? (id !== null && !error.message.includes(id) ? id : null);
}

/**
 * A promote-on-clear figure in the currency of the account the row lives on, at that
 * currency's places (ADR-0114 D15). A row with no originating account has no currency,
 * so its figure prints as stored, with no symbol: never one guessed for it.
 */
export function promotionFigure(amount: number, currency: string | null): string {
    return currency === null ? formatAsSent(String(amount)) : formatCurrency(amount, currency);
}

/** What an opened run says, as data: the failure line, the errors by source, and the cleared charges. */
export interface RunDetailModel {
    /** The run's own message, or what a needs-reauth run means; null when it has neither. */
    failure: string | null;
    errors: readonly SyncErrorDto[];
    groups: { source: string | null; errors: SyncErrorDto[] }[];
    /** Pending charges that cleared at the same amount (only counted). */
    sameAmount: number;
    /** The ones that cleared at a different amount. */
    changed: SyncRunPromotionDto[];
    /** Nothing was recorded: no failure, no errors, no cleared charge. */
    empty: boolean;
}

export function runDetailModel(detail: SyncRunDetail): RunDetailModel {
    const { errors, promotions } = detail;
    const failure = detail.summary.errorMessage
        ?? (detail.summary.status === 'needs_reauth' ? NEEDS_REAUTH_LINE : null);
    // Every pending charge that cleared is a promotion, whether or not its amount moved.
    // Only the ones that moved are "cleared at a different amount"; the rest are counted.
    const changed = promotions.filter((p) => p.wasAmount !== p.becameAmount);
    return {
        failure,
        errors,
        groups: errorGroups(errors),
        sameAmount: promotions.length - changed.length,
        changed,
        empty: !failure && errors.length === 0 && promotions.length === 0,
    };
}
