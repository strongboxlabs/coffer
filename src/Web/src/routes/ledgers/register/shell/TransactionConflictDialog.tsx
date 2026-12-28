import { ConflictDialogFrame, ConflictTable } from '@/components/conflict/ConflictDialogFrame';
import { ActionFooter } from '@/components/ui/ActionFooter';
import type { ModalPlacement } from '@/components/ui/Modal';

import type { ConflictLine } from './transactionConflictLines';
import {
    CONFLICT_CHOICE_LABELS,
    conflictSentence,
    conflictTitle,
    type ConflictAction,
} from './transactionConflictWords';

// The dialog a write refused for a stale version opens (FU-100): the transaction
// changed while the reader was editing it, and they choose which side stands. Its words
// are in transactionConflictWords.ts, so another frame can say the same things; the frame
// and the table are the ones every conflict dialog is drawn in.
//
// The body lists only the fields that differ. A transaction that is gone, or was merged
// away, has nothing to compare, and Keep mine is not offered: there is nothing to save onto.

export type { ConflictAction };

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
    /** Where the dialog sits (Modal's); the phone's is a sheet, its three choices in one row at the touch height. */
    placement?: ModalPlacement;
}

export function TransactionConflictDialog({
    action,
    gone,
    lines,
    survivor = false,
    summary = '',
    onChoose,
    placement = 'centred',
}: TransactionConflictDialogProps) {
    const sheet = placement === 'sheet';
    const words = conflictSentence({ action, gone, survivor, hasLines: lines.length > 0, summary });
    return (
        <ConflictDialogFrame
            titleId="transaction-conflict-title"
            title={conflictTitle(survivor)}
            placement={placement}
            onCancel={() => onChoose('cancel')}
        >
            {!gone && !survivor && lines.length > 0 ? <ConflictTable lines={lines} sheet={sheet} /> : null}
            {words !== '' ? (
                <p className="text-sm leading-relaxed text-text-muted">{words}</p>
            ) : null}
            <ActionFooter
                className="pt-1"
                layout={sheet ? 'stacked' : 'inline'}
                tertiary={{ label: CONFLICT_CHOICE_LABELS.cancel, onClick: () => onChoose('cancel') }}
                cancel={{ label: CONFLICT_CHOICE_LABELS.current, onClick: () => onChoose('current') }}
                confirm={gone ? undefined : { label: CONFLICT_CHOICE_LABELS.mine, onClick: () => onChoose('mine') }}
            />
        </ConflictDialogFrame>
    );
}
