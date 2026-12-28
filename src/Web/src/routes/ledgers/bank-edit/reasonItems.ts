import type { NotesIssue } from './notesBody';
import type { PostingDraft } from './postingDraft';
import type { PostingIssue, PostingIssueKind } from './validation';

/**
 * Why Save is off, as items: each reason's sentence, and the posting it is about when it
 * is about one. The phone's footer lists them and a keyed one is tappable (ADR-0134 C23: it opens
 * that split line's sheet); the desktop still joins the same sentences as text.
 *
 * ONE SENTENCE LIST, TWO SHAPES. The sentences are not rebuilt here: they are the ones
 * `validatePostings` and `notesIssues` produce, in the order the editor has always listed
 * them (the date's, then each posting's, then the tag limits), so `texts(items)` equals the
 * strings the Save button's title carries. A test holds the two together.
 */
export interface ReasonItem {
    text: string;
    /** The posting's draft key, when the sentence is about one posting; null for the date,
     *  the list itself and the transaction's own tag limit. */
    postingKey: string | null;
    /** That posting's 1-based number, as the sentence and the split card print it. */
    n: number | null;
    /** What is wrong, for a screen that sends the reader to the field. */
    kind: 'date' | 'empty' | PostingIssueKind | 'tags';
}

/** The sentence for a transaction with no posting at all (unreachable from the screen). */
export const NO_POSTINGS = 'Add at least one posting.';

export function bankReasonItems(args: {
    /** `postedDateIssue(postedAt)`: the blank-date sentence, or null. */
    dateIssue: string | null;
    postings: readonly Pick<PostingDraft, 'key'>[];
    /** `postingIssues(...)`: the structured posting defects, in row then rule order. */
    issues: readonly PostingIssue[];
    /** `notesIssueItems(...)`: the tag-limit defects. */
    notes: readonly NotesIssue[];
}): ReasonItem[] {
    const items: ReasonItem[] = [];
    if (args.dateIssue !== null) {
        items.push({ text: args.dateIssue, postingKey: null, n: null, kind: 'date' });
    }
    if (args.postings.length === 0) {
        items.push({ text: NO_POSTINGS, postingKey: null, n: null, kind: 'empty' });
    }
    for (const i of args.issues) {
        items.push({ text: i.message, postingKey: i.key, n: i.n, kind: i.kind });
    }
    for (const note of args.notes) {
        const posting = note.postingIndex === null ? undefined : args.postings[note.postingIndex];
        items.push({
            text: note.message,
            postingKey: posting?.key ?? null,
            n: posting === undefined || note.postingIndex === null ? null : note.postingIndex + 1,
            kind: 'tags',
        });
    }
    return items;
}
