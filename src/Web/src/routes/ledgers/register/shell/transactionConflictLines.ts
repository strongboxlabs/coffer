import type { ConflictLine } from '@/components/conflict/conflictLines';
import { formatLedgerDate } from '@/lib/dates';
import { formatCurrency, formatPrice, formatShares } from '@/lib/money';
import type {
    PatchInvestmentTransactionRequest,
    PatchTransactionRequest,
    RegisterEntry,
    RegisterRow,
} from '@/lib/types';

// The lines of the version-conflict dialog (FU-100): ONLY the fields where the user's
// pending edit differs from the transaction as it is now, labelled as the editors label
// them. A field the edit leaves alone is not in the body, so it is not compared.

export type { ConflictLine };

/** The names the editors show where the wire has an id. */
export interface ConflictLabels {
    accountName: (id: string | null) => string;
    securityName: (id: string | null) => string;
}

const NONE = '(none)';

/** The row a transaction's current entries are judged by: its first row. */
export function currentRowOf(entries: readonly RegisterEntry[]): RegisterRow | undefined {
    const first = entries[0];
    if (first === undefined) return undefined;
    return first.kind === 'txn' ? first.txn : first.legs[0];
}

/**
 * A transaction as it is now, in a few plain words: payee, date and, for a single row, the
 * amount. Used where the edit is not compared to it (a merge survivor that changed).
 */
export function describeEntries(entries: readonly RegisterEntry[]): string {
    const first = entries[0];
    const row = currentRowOf(entries);
    if (first === undefined || row === undefined) return '';
    const parts = [
        (row.payee ?? '').trim() === '' ? '(no payee)' : row.payee!.trim(),
        formatLedgerDate(row.postedAt),
    ];
    if (first.kind === 'txn') parts.push(formatCurrency(row.amount, row.currencyCode));
    return parts.join(', ');
}

const text = (value: string | null | undefined) => (value ?? '').trim();
const shown = (value: string) => (value === '' ? NONE : value);
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');
const dayShown = (iso: string | null | undefined) => (iso ? formatLedgerDate(iso) : NONE);
const same = (a: number | null | undefined, b: number | null | undefined) =>
    (a ?? null) === null || (b ?? null) === null
        ? (a ?? null) === (b ?? null)
        : Math.abs(a! - b!) < 1e-9;
const tagsText = (tags: readonly string[] | null | undefined) =>
    [...(tags ?? [])].sort((a, b) => a.localeCompare(b)).join(', ');

function push(out: ConflictLine[], label: string, mine: string, current: string): void {
    if (mine !== current) out.push({ label, mine: shown(mine), current: shown(current) });
}

/** The fields a bank editor's save would change that are not as it saw them. */
export function bankEditLines(
    body: PatchTransactionRequest,
    current: readonly RegisterEntry[],
    labels: ConflictLabels,
): ConflictLine[] {
    const row = currentRowOf(current);
    if (row === undefined) return [];
    const out: ConflictLine[] = [];
    if (body.postedAt !== undefined && day(body.postedAt) !== day(row.postedAt)) {
        out.push({ label: 'Date', mine: dayShown(body.postedAt), current: dayShown(row.postedAt) });
    }
    if (body.transactedAt !== undefined && day(body.transactedAt) !== day(row.transactedAt)) {
        out.push({ label: 'Tax date', mine: dayShown(body.transactedAt), current: dayShown(row.transactedAt) });
    }
    if (body.checkNumber !== undefined) {
        push(out, 'Check number', text(body.checkNumber), text(row.checkNumber));
    }
    if (body.payee !== undefined) push(out, 'Payee', text(body.payee), text(row.payee));
    const postings = body.postings?.items ?? [];
    if (postings.length === 1) {
        const line = postings[0]!;
        if (line.counterpartyAccountId !== row.counterpartyAccountId) {
            out.push({
                label: 'Category',
                mine: shown(labels.accountName(line.counterpartyAccountId)),
                current: shown(labels.accountName(row.counterpartyAccountId)),
            });
        }
        if (!same(line.amount, row.amount)) {
            out.push({
                label: 'Amount',
                mine: formatCurrency(line.amount, row.currencyCode),
                current: formatCurrency(row.amount, row.currencyCode),
            });
        }
    } else if (postings.length > 1) {
        const now = current[0]?.kind === 'group' ? current[0].legs.length : 1;
        push(out, 'Lines', String(postings.length), String(now));
    }
    if (body.notes?.memo !== undefined) {
        push(out, 'Memo', text(body.notes.memo), row.memoInherited ? '' : text(row.memo));
    }
    if (body.notes?.tags !== undefined) {
        push(out, 'Tags', tagsText(body.notes.tags), row.tagsInherited ? '' : tagsText(row.tags));
    }
    return out;
}

/** The fields an investment editor's save would change that are not as it saw them. */
export function investmentEditLines(
    body: PatchInvestmentTransactionRequest,
    current: readonly RegisterEntry[],
    labels: ConflictLabels,
): ConflictLine[] {
    const row = currentRowOf(current);
    if (row === undefined || row.kind !== 'investment') return [];
    const out: ConflictLine[] = [];
    const money = (n: number | null | undefined) => (n === null || n === undefined ? '' : formatCurrency(n, row.currencyCode));
    if (body.action !== undefined) push(out, 'Action', body.action ?? '', row.investmentAction ?? '');
    if (body.postedAt !== undefined && day(body.postedAt) !== day(row.postedAt)) {
        out.push({ label: 'Date', mine: dayShown(body.postedAt), current: dayShown(row.postedAt) });
    }
    if (body.transactedAt !== undefined && day(body.transactedAt) !== day(row.transactedAt)) {
        out.push({ label: 'Tax date', mine: dayShown(body.transactedAt), current: dayShown(row.transactedAt) });
    }
    if (body.payee !== undefined) push(out, 'Payee', text(body.payee), text(row.payee));
    if (body.checkNumber !== undefined) {
        push(out, 'Check number', text(body.checkNumber), text(row.checkNumber));
    }
    if (body.securityId !== undefined && (body.securityId ?? null) !== row.securityId) {
        push(out, 'Security', labels.securityName(body.securityId ?? null), labels.securityName(row.securityId));
    }
    if (body.shares !== undefined && !same(body.shares, row.quantity)) {
        // A count and a price as the register prints them: a count grouped with every
        // place it carries, a price at up to six places, so two figures that differ never
        // read the same (ADR-0119 D14, ADR-0114 D15).
        push(out, 'Shares', formatShares(body.shares), formatShares(row.quantity));
    }
    if (body.price !== undefined && !same(body.price, row.unitPrice)) {
        const price = (n: number | null | undefined) => (n === null || n === undefined ? '' : formatPrice(n, row.currencyCode));
        push(out, 'Price', price(body.price), price(row.unitPrice));
    }
    if (body.amount !== undefined) {
        const now = row.settledAmount ?? row.amount;
        if (!same(body.amount === null ? null : Math.abs(body.amount), Math.abs(now))) {
            push(out, 'Amount', money(body.amount), money(now));
        }
    }
    if (body.categoryAccountId !== undefined && (body.categoryAccountId ?? null) !== row.categoryAccountId) {
        push(out, 'Category', labels.accountName(body.categoryAccountId ?? null), labels.accountName(row.categoryAccountId));
    }
    if (body.transferAccountId !== undefined && (body.transferAccountId ?? null) !== row.transferAccountId) {
        push(out, 'Transfer', labels.accountName(body.transferAccountId ?? null), labels.accountName(row.transferAccountId));
    }
    if (body.feeAmount !== undefined && !same(body.feeAmount, row.feeAmount)) {
        push(out, 'Fee amount', money(body.feeAmount), money(row.feeAmount));
    }
    if (body.memo !== undefined) push(out, 'Memo', text(body.memo), row.memoInherited ? '' : text(row.memo));
    if (body.tags !== undefined && body.tags !== null) {
        push(out, 'Tags', tagsText(body.tags), row.tagsInherited ? '' : tagsText(row.tags));
    }
    return out;
}
