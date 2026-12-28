// The words of the dialog a write refused for a stale version opens (FU-100), apart from
// the frame that shows them, so the desktop dialog and a phone sheet say the same things.
//
//   Use current  discard my edit; the row is re-seated from the server's answer.
//   Keep mine    send the same edit again against the version it is now at.
//   Cancel       close; the editor stays open with my edit, the row as it was.

/** What the reader was doing when the write was refused. */
export type ConflictAction = 'save' | 'approve' | 'delete' | 'merge';

const WHAT: Record<ConflictAction, string> = {
    save: 'save your edit to',
    approve: 'accept',
    delete: 'delete',
    merge: 'merge',
};

/** The words for a merge whose survivor is gone. */
export const SURVIVOR_GONE =
    'It was deleted or merged into another transaction, so there is nothing to merge into.';

/** The dialog's heading: the edited transaction changed, or the one being merged into did. */
export function conflictTitle(survivor: boolean): string {
    return survivor
        ? 'The transaction you are merging into changed while you were editing.'
        : 'This transaction changed while you were editing.';
}

// The column headings and the three buttons' labels are every conflict dialog's.
export { CONFLICT_COLUMNS, CONFLICT_CHOICE_LABELS } from '@/components/conflict/conflictWords';

function sentence(action: ConflictAction, gone: boolean, hasLines: boolean): string {
    if (gone) {
        return `It was deleted or merged into another transaction, so there is nothing to ${WHAT[action]}.`;
    }
    if (action === 'save' && !hasLines) {
        return 'None of the fields you changed differ from the current transaction; it was changed in another way.';
    }
    if (action === 'save') return '';
    return `You were about to ${WHAT[action]} it, and it has changed since you loaded it.`;
}

function survivorSentence(gone: boolean, summary: string): string {
    if (gone) {
        return SURVIVOR_GONE;
    }
    const now = summary === '' ? '' : `It is now: ${summary}. `;
    return `${now}Keep mine merges into it as it is now. Use current drops the merge.`;
}

/**
 * The sentence under the table, or '' when there is none to say (a save with fields
 * that differ is explained by the table itself).
 */
export function conflictSentence(args: {
    action: ConflictAction;
    gone: boolean;
    survivor: boolean;
    /** Whether any field differs. */
    hasLines: boolean;
    /** The survivor as it is now, in words; empty when it is gone. */
    summary: string;
}): string {
    return args.survivor
        ? survivorSentence(args.gone, args.summary)
        : sentence(args.action, args.gone, args.hasLines);
}
