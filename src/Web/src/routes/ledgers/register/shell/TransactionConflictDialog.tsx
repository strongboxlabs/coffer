import { ActionFooter } from '@/components/ui/ActionFooter';
import { Modal } from '@/components/ui/Modal';

import type { ConflictLine } from './transactionConflictLines';

// The dialog a write refused for a stale version opens (FU-100): the transaction
// changed while the reader was editing it, and they choose which side stands.
//
//   Use current  discard my edit; the row is re-seated from the server's answer.
//   Keep mine    send the same edit again against the version it is now at.
//   Cancel       close; the editor stays open with my edit, the row as it was.
//
// The body lists only the fields that differ. A transaction that is gone, or was merged
// away, has nothing to compare, and Keep mine is not offered: there is nothing to save onto.

/** What the reader was doing when the write was refused. */
export type ConflictAction = 'save' | 'approve' | 'delete' | 'merge';

export type ConflictChoice = 'current' | 'mine' | 'cancel';

export interface TransactionConflictDialogProps {
    action: ConflictAction;
    /** The transaction no longer exists in this register (deleted or merged away). */
    gone: boolean;
    /** The fields that differ; empty for an action that edits none, or when none differs. */
    lines: readonly ConflictLine[];
    /** The conflict is the merge's survivor, not the row being edited: nothing is compared. */
    survivor?: boolean;
    /** The survivor as it is now, in words (payee, date, amount); empty when it is gone. */
    summary?: string;
    onChoose: (choice: ConflictChoice) => void;
}

const WHAT: Record<ConflictAction, string> = {
    save: 'save your edit to',
    approve: 'approve',
    delete: 'delete',
    merge: 'merge',
};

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

/** The words for a merge whose survivor is gone. */
export const SURVIVOR_GONE =
    'It was deleted or merged into another transaction, so there is nothing to merge into.';

function survivorSentence(gone: boolean, summary: string): string {
    if (gone) {
        return SURVIVOR_GONE;
    }
    const now = summary === '' ? '' : `It is now: ${summary}. `;
    return `${now}Keep mine merges into it as it is now. Use current drops the merge.`;
}

export function TransactionConflictDialog({
    action,
    gone,
    lines,
    survivor = false,
    summary = '',
    onChoose,
}: TransactionConflictDialogProps) {
    const words = survivor ? survivorSentence(gone, summary) : sentence(action, gone, lines.length > 0);
    return (
        <Modal
            open
            onClose={() => onChoose('cancel')}
            titleId="transaction-conflict-title"
            className="max-w-lg"
        >
            <div className="flex flex-col gap-4 p-5">
                <h2 id="transaction-conflict-title" className="text-base font-semibold text-text">
                    {survivor
                        ? 'The transaction you are merging into changed while you were editing.'
                        : 'This transaction changed while you were editing.'}
                </h2>
                {!gone && !survivor && lines.length > 0 ? (
                    <table className="w-full text-left text-sm">
                        <thead>
                            <tr className="text-xs text-text-muted">
                                <th scope="col" className="py-1 pr-3 font-medium">Field</th>
                                <th scope="col" className="py-1 pr-3 font-medium">Your edit</th>
                                <th scope="col" className="py-1 font-medium">Current</th>
                            </tr>
                        </thead>
                        <tbody>
                            {lines.map((line) => (
                                <tr key={line.label} className="border-t border-border align-top">
                                    <th scope="row" className="py-1 pr-3 font-medium text-text">{line.label}</th>
                                    <td className="py-1 pr-3 text-text">{line.mine}</td>
                                    <td className="py-1 text-text">{line.current}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                ) : null}
                {words !== '' ? (
                    <p className="text-sm leading-relaxed text-text-muted">{words}</p>
                ) : null}
                <ActionFooter
                    className="pt-1"
                    tertiary={{ label: 'Cancel', onClick: () => onChoose('cancel') }}
                    cancel={{ label: 'Use current', onClick: () => onChoose('current') }}
                    confirm={gone ? undefined : { label: 'Keep mine', onClick: () => onChoose('mine') }}
                />
            </div>
        </Modal>
    );
}
