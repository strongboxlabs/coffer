// The bank editor's Accept, as a pure function (FU-030 amendment).
//
// Accept is available on a row exactly when the editor's Accept button would be
// enabled for the row as the editor opens it: `TxnRowEdit` disables Save while
// `validatePostings` or `notesIssues` name a defect. This reads the same two
// functions over the same seed (`bankEditSeed` -> `seedPostings`), so the row
// menu, the bulk bar and the editor cannot disagree. See also
// investment-edit/acceptGate.ts, which does the same for the investment editor.

import { buildAccountPathMap } from '@/lib/accountPath';
import type { AccountSummary } from '@/lib/types';

import { seedNotesBaseline, seedPostings, seedTags } from './draft';
import { bankEditSeed, type BankEditSource } from './editSeed';
import { notesIssues } from './notesBody';
import { secondAmountSide } from './secondAmount';
import { validatePostings } from './validation';

/** What Accept would do with one bank row. */
export type BankAccept =
    | { eligible: true }
    | {
        eligible: false;
        /** Why the editor's Accept is disabled: its own sentences, one per defect. */
        reasons: readonly string[];
    };

/**
 * Whether the bank editor's Accept would be enabled for the row as it opens.
 * `currency` is the register's, the editor's `currency` prop.
 */
export function bankAccept(
    entry: BankEditSource,
    accounts: readonly AccountSummary[],
    currency: string,
): BankAccept {
    const mode = bankEditSeed(entry);
    const accountPaths = buildAccountPathMap(accounts);
    const postings = seedPostings(
        mode,
        currency,
        (id) => (id === null ? null : accounts.find((a) => a.id === id)?.currencyCode ?? null),
    );
    const sideOf = (p: (typeof postings)[number]) => secondAmountSide(p, {
        sourceAccountId: mode.sourceAccountId,
        accounts,
        currency,
        accountName: (id) => accountPaths.get(id) ?? accounts.find((a) => a.id === id)?.name ?? id,
    });
    const reasons = [
        ...validatePostings(postings, sideOf),
        ...notesIssues({
            tags: seedTags(mode),
            // A stored row is held to the tag set it stores, never to the limit itself.
            tagBaseline: seedNotesBaseline(mode).tags.length,
            postings,
        }),
    ];
    return reasons.length === 0 ? { eligible: true } : { eligible: false, reasons };
}
