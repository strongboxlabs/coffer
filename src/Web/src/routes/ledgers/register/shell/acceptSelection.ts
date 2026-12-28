// Accepting a selection (FU-030 amendment).
//
// Accept is one rule wherever it is offered: a row is accepted exactly when the
// editor's Accept button would be enabled for it (bank-edit/acceptGate.ts,
// investment-edit/acceptGate.ts). A bulk Accept therefore judges every row of the
// selection that still needs review, accepts the ones that pass and leaves the rest
// in the queue, saying which and why.
//
// What it writes follows the row. A feed row whose action is still only the
// classifier's hint is accepted through the editor's save, which is what confirms
// the action; every other row is accepted by the bulk approve, all of them in one
// request, which is all the editor's save would change for them.

import { fetchRegister } from '@/lib/api';
import type { RegisterFilterArgs, RegisterServerStatus } from '@/lib/api/register';
import type { RegisterEntry } from '@/lib/types';
import type { SelectionRequest } from '@/lib/types/selection';

/** One transaction of the selection that still needs review. */
export interface ReviewRow {
    headerId: string;
    createdAt: string;
    /** The version the register showed it at (FU-100). */
    version: number;
    /** What the outcome names it by. */
    label: string;
    /** The register shows it read-only: its editor never opens, and the server leaves it out
     *  of a select-all. It is not judged, written or reported here. */
    readOnly: boolean;
    entry: RegisterEntry;
}

/** What Accept does with one row. */
export type AcceptVerdict =
    /** The editor's Accept would be enabled and changes nothing but the flag. */
    | { kind: 'plain' }
    /** The editor's Accept would be enabled and its save is what confirms the row. */
    | { kind: 'save'; save: (version: number) => Promise<unknown> }
    /** The editor's Accept would be disabled. */
    | { kind: 'skip'; reasons: readonly string[] };

export interface AcceptSkip {
    headerId: string;
    label: string;
    reasons: readonly string[];
}

export interface AcceptFailure {
    headerId: string;
    label: string;
    message: string;
}

export interface AcceptOutcome {
    accepted: number;
    skipped: AcceptSkip[];
    failed: AcceptFailure[];
}

const rowsOf = (entry: RegisterEntry) => (entry.kind === 'txn' ? [entry.txn] : entry.legs);

/** The review row an entry is, or null when it does not need review. */
export function reviewRowOf(entry: RegisterEntry): ReviewRow | null {
    const rows = rowsOf(entry);
    const first = rows[0];
    if (first === undefined || !rows.some((r) => r.needsReview)) return null;
    return {
        headerId: first.headerId,
        createdAt: first.createdAt,
        version: first.version,
        label: first.payee?.trim() ? first.payee.trim() : 'Untitled transaction',
        readOnly: rows.some((r) => r.isReadOnly),
        entry,
    };
}

/** The server status a select-all's view reads, or null when the view never holds a row to accept. */
function statusOf(view: Extract<SelectionRequest, { kind: 'all' }>['statusFilter']): RegisterServerStatus | null {
    if (view === 'hidden') return null;
    return view === 'all' ? 'needs_review' : view;
}

/**
 * The rows of the selection that still need review, as the register shows them.
 *
 * A hand-picked selection is read from the loaded window, which holds every row it
 * names. A select-all covers rows that are not loaded, so its view is read page by page
 * under the same filter, status and cut-off as the server resolves it.
 */
export async function selectedReviewRows(args: {
    ledgerId: string;
    accountId: string;
    selection: SelectionRequest;
    isSelected: (headerId: string, createdAt: string) => boolean;
    entries: readonly RegisterEntry[];
}): Promise<ReviewRow[]> {
    const { ledgerId, accountId, selection, isSelected, entries } = args;
    // A header can be shown as several entries (a category's register has one per line of a
    // split): it is one transaction, judged and reported once.
    const seen = new Set<string>();
    const picked = (entry: RegisterEntry): ReviewRow | null => {
        const row = reviewRowOf(entry);
        if (row === null || row.readOnly || seen.has(row.headerId)) return null;
        if (!isSelected(row.headerId, row.createdAt)) return null;
        seen.add(row.headerId);
        return row;
    };
    if (selection.kind === 'explicit') {
        return entries.flatMap((entry) => picked(entry) ?? []);
    }
    const status = statusOf(selection.statusFilter);
    if (status === null) return [];
    const filter: RegisterFilterArgs = {
        search: selection.search,
        dateFrom: selection.dateFrom,
        dateTo: selection.dateTo,
        amountMin: selection.amountMin,
        amountMax: selection.amountMax,
        securityIds: selection.securityIds,
        tags: selection.tags,
        categoryIds: selection.categoryIds,
        includeSubcategories: selection.includeSubcategories,
        today: selection.today,
        status,
    };
    const rows: ReviewRow[] = [];
    let cursor: string | undefined;
    do {
        const page = await fetchRegister({
            ledgerId,
            accountId,
            filter,
            limit: 500,
            ...(cursor === undefined ? {} : { cursor, direction: 'before' as const }),
        });
        for (const entry of page.entries) {
            const row = picked(entry);
            if (row !== null) rows.push(row);
        }
        cursor = page.cursorForOlder ?? undefined;
    } while (cursor !== undefined);
    return rows;
}

/** Runs `work` over `items`, `limit` at a time, keeping the order of the results. */
async function mapLimit<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array<R>(items.length);
    let next = 0;
    const lane = async () => {
        while (next < items.length) {
            const index = next++;
            results[index] = await work(items[index]!);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
    return results;
}

const messageOf = (error: unknown) =>
    (error as { detail?: string } | null)?.detail
    || (error instanceof Error ? error.message : 'It could not be saved.');

/**
 * Accepts what the editor's Accept would accept, and leaves the rest.
 *
 * `approvePlain` is the one bulk approve for every row that only needs its flag cleared.
 * It is handed those rows and, as `others`, every judged row that is not one of them (a
 * skipped row, a row accepted through its save), which a select-all names as left out so
 * the server's own predicate decides the rest. It throws as the bulk approve does (a stale
 * selection, a locked row), before anything else is written. A row accepted through its
 * save that the server refuses is named in `failed`, and does not stop the others.
 */
export async function runAccept(args: {
    rows: readonly ReviewRow[];
    judge: (row: ReviewRow) => Promise<AcceptVerdict>;
    approvePlain: (plain: readonly ReviewRow[], others: readonly ReviewRow[]) => Promise<number>;
    /** How many rows are judged at once: a judgement may fetch the row's legs. */
    concurrency?: number;
}): Promise<AcceptOutcome> {
    const { rows, judge, approvePlain, concurrency = 6 } = args;
    const verdicts = await mapLimit(rows, concurrency, async (row) => {
        try {
            return await judge(row);
        } catch (error) {
            // A row that cannot be read is not one whose Accept can be said to be enabled.
            return { kind: 'skip', reasons: [messageOf(error)] } satisfies AcceptVerdict;
        }
    });

    const outcome: AcceptOutcome = { accepted: 0, skipped: [], failed: [] };
    const plain: ReviewRow[] = [];
    const others: ReviewRow[] = [];
    const saves: { row: ReviewRow; save: (version: number) => Promise<unknown> }[] = [];
    rows.forEach((row, index) => {
        const verdict = verdicts[index]!;
        if (verdict.kind === 'plain') {
            plain.push(row);
            return;
        }
        others.push(row);
        if (verdict.kind === 'save') saves.push({ row, save: verdict.save });
        else outcome.skipped.push({ headerId: row.headerId, label: row.label, reasons: verdict.reasons });
    });

    if (plain.length > 0) outcome.accepted += await approvePlain(plain, others);
    for (const { row, save } of saves) {
        try {
            await save(row.version);
            outcome.accepted += 1;
        } catch (error) {
            outcome.failed.push({ headerId: row.headerId, label: row.label, message: messageOf(error) });
        }
    }
    return outcome;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The line a bulk Accept answers with, or null when it accepted everything it was asked
 * to (the register shows the rows leaving the queue, which says so).
 */
export function acceptOutcomeWords(outcome: AcceptOutcome): string | null {
    const { accepted, skipped, failed } = outcome;
    if (skipped.length === 0 && failed.length === 0) return null;
    const parts: string[] = [`${accepted} accepted.`];
    if (skipped.length > 0) {
        const named = skipped.slice(0, 5)
            .map((s) => `${s.label} (${s.reasons[0] ?? 'not ready'})`)
            .join('; ');
        const more = skipped.length > 5 ? `; and ${skipped.length - 5} more` : '';
        parts.push(
            `${plural(skipped.length, 'transaction was', 'transactions were')} left in the queue because `
            + `${skipped.length === 1 ? 'its' : 'their'} editor would not accept ${skipped.length === 1 ? 'it' : 'them'} yet: `
            + `${named}${more}. Open ${skipped.length === 1 ? 'it' : 'them'} to complete.`);
    }
    if (failed.length > 0) {
        const named = failed.slice(0, 5).map((f) => `${f.label} (${f.message})`).join('; ');
        parts.push(`${plural(failed.length, 'transaction', 'transactions')} could not be saved: ${named}.`);
    }
    return parts.join(' ');
}
