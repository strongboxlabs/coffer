// What a To review row says and offers, as data: the desktop widget and the phone's
// To review panel draw the same facts, so the payee, the rounded-at-import note and the
// menu's items cannot drift apart. No JSX here.

import type { LedgerEntry } from '@/lib/types';

import { reviewNote } from './roundedNote';
import { shownAmount, shownRow } from './rows';

export interface ReviewRowFacts {
    /** The row the entry shows: a split's first line, else the transaction itself. */
    row: ReturnType<typeof shownRow>;
    /** The payee, or "(no payee)" where a name is needed (an accessible label). */
    name: string;
    /** The rounded-at-import note (ADR-0114 D15), or null. A split's lines share one header,
     *  so its first line carries the header's originals and the reason it was held. */
    rounded: string | null;
    /** The register the row lives in, as route params. */
    register: { accountId: string };
}

export function reviewRowFacts(item: LedgerEntry): ReviewRowFacts {
    const row = shownRow(item.entry);
    return {
        row,
        name: row.payee ?? '(no payee)',
        rounded: reviewNote(row, shownAmount(item.entry)),
        register: { accountId: item.accountId },
    };
}

/** An item of a To review row's menu. */
export interface ReviewRowItem {
    id: string;
    label: string;
    onSelect: () => void;
}

/** The items of a To review row's menu, in the desktop's words and order: Review… for an
 *  owner or editor, then Open in register. */
export function reviewRowItems(canEdit: boolean, on: { onReview: () => void; onOpenRegister: () => void }): ReviewRowItem[] {
    return [
        ...(canEdit ? [{ id: 'review', label: 'Review…', onSelect: on.onReview }] : []),
        { id: 'open', label: 'Open in register', onSelect: on.onOpenRegister },
    ];
}
