import { ActionFooter } from '@/components/ui/ActionFooter';
import { Modal } from '@/components/ui/Modal';

import type { ConflictLine } from './conflictLines';

// The dialog a write refused for a stale version opens, for every versioned thing
// beyond a transaction (FU-100, ADR-0126): an account, category, tag, security,
// reminder or budget target changed while the reader was editing it, and they choose
// which side stands. The transaction's own dialog (TransactionConflictDialog) is the
// same experience for a register row.
//
//   Use current  discard my edit; the editor is re-seated from the server's answer.
//   Keep mine    send the same change again against the version it is now at.
//   Cancel       close; the editor stays open with my edit, the thing as it was.
//
// The body lists only the fields that differ. A thing that is gone has nothing to
// compare, and Keep mine is not offered: there is nothing to save onto.

/** What the reader was doing when the write was refused. */
export type EntityConflictAction = 'save' | 'delete' | 'merge' | 'move' | 'change';

export type EntityConflictChoice = 'current' | 'mine' | 'cancel';

export interface EntityConflictDialogProps {
    /** The thing's name in a sentence: account, category, tag, security, reminder, budget target. */
    noun: string;
    action: EntityConflictAction;
    /** The thing no longer exists. */
    gone: boolean;
    /** The thing has no stored row now, as one that never had one (a budget cell cleared in
     *  another tab): it can be written again, so Keep mine is offered. */
    cleared?: boolean;
    /** Of a save that is half done, the part that is already saved. */
    note?: string;
    /** The fields that differ; empty for an action that edits none, or when none differs. */
    lines: readonly ConflictLine[];
    onChoose: (choice: EntityConflictChoice) => void;
}

const WHAT: Record<EntityConflictAction, string> = {
    save: 'save your edit to',
    delete: 'delete',
    merge: 'merge',
    move: 'move',
    change: 'change',
};

function sentence(
    noun: string, action: EntityConflictAction, gone: boolean, cleared: boolean, hasLines: boolean,
    hasNote: boolean,
): string {
    if (gone) {
        return `It was deleted, so there is nothing to ${WHAT[action]}.`;
    }
    if (cleared) return `It was cleared since you loaded it. Keep mine sets your ${noun} again.`;
    if (action === 'save' && !hasLines) {
        if (hasNote) return '';
        return `None of the fields you changed differ from the current ${noun}; it was changed in another way.`;
    }
    if (action === 'save') return '';
    return `You were about to ${WHAT[action]} it, and it has changed since you loaded it.`;
}

export function EntityConflictDialog({
    noun, action, gone, cleared = false, note, lines, onChoose,
}: EntityConflictDialogProps) {
    const words = sentence(noun, action, gone, cleared, lines.length > 0, note !== undefined);
    return (
        <Modal
            open
            onClose={() => onChoose('cancel')}
            titleId="entity-conflict-title"
            className="max-w-lg"
        >
            <div className="flex flex-col gap-4 p-5">
                <h2 id="entity-conflict-title" className="text-base font-semibold text-text">
                    {`This ${noun} changed while you were editing.`}
                </h2>
                {!gone && lines.length > 0 ? (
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
                {note !== undefined ? (
                    <p className="text-sm leading-relaxed text-text-muted">{note}</p>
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
