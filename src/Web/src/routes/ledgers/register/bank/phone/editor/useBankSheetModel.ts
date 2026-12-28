import { useCallback, useRef, useState } from 'react';

import type { AccountSummary, PayeeSuggestion, RateUnavailable } from '@/lib/types';

import type { TxnRowMode } from '../../../../TxnRowEdit';
import {
    useBankTxnEditor,
    type BankTxnEditor,
    type BankTxnEditorProps,
} from '../../../../bank-edit/hooks/useBankTxnEditor';

/**
 * The sheets the bank form's rows open. A counterparty or a tags row belongs to one posting (its
 * `key`), or, for tags, to the transaction itself (`key` null). "No rate" is the sheet a missing
 * pre-edit balance's figure opens.
 */
export type BankPicker =
    | { kind: 'counterparty'; key: string }
    | { kind: 'tags'; key: string | null }
    | { kind: 'noRate'; missing: readonly RateUnavailable[] };

/** What the sheet takes of its host beside the editor's own model props: the payee suggestions. */
export type BankSheetModelProps = BankTxnEditorProps & {
    payees: readonly PayeeSuggestion[];
};

/**
 * Everything the bank editor's screen draws from: the desktop's hook (`useBankTxnEditor`), which
 * sheet is open and which split line's sheet is open. The sheet calls this once and hands the
 * result to `BankSheetFields`, `BankPickerSheets` and the footer.
 *
 * Called with the whole props object, never with its names pulled out: the pending-button rule
 * reads a destructured `isSaving` as a busy alias, and every `disabled` beside it would then fail.
 */
export interface BankSheetModel {
    editor: BankTxnEditor;
    /** What the host passed that the hook does not hand back, for the fields to draw from. */
    mode: TxnRowMode;
    accounts: readonly AccountSummary[];
    accountPaths: ReadonlyMap<string, string>;
    payees: readonly PayeeSuggestion[];
    /** A save, or any request the sheet holds, is in flight: every control keeps focus and refuses to act. */
    pending: boolean;
    picking: BankPicker | null;
    setPicking: (next: BankPicker | null) => void;
    /** The draft key of the split line whose sheet is open; null while none is. */
    lineKey: string | null;
    /** Scrolls the line's card into view and opens its sheet (ADR-0134 C23). */
    openLine: (key: string) => void;
    /** The cards say where they are, so `openLine` can scroll to one. */
    registerCard: (key: string, el: HTMLElement | null) => void;
    closeLine: () => void;
    /** Counts the collapses of a split to one line, so the fields can hand focus to the control
     *  that is left (the desktop's "Split this transaction →"). */
    collapses: number;
    /** Removes a line: closes its sheet, and counts a collapse when it was the second-to-last. */
    removeLine: (key: string) => void;
}

export function useBankSheetModel(props: BankSheetModelProps): BankSheetModel {
    const editor = useBankTxnEditor(props);
    const [picking, setPicking] = useState<BankPicker | null>(null);
    const [lineKey, setLineKey] = useState<string | null>(null);
    const [collapses, setCollapses] = useState(0);
    const { removePostingAndCollapse } = editor;

    const cards = useRef(new Map<string, HTMLElement>());
    const registerCard = useCallback((key: string, el: HTMLElement | null) => {
        if (el === null) cards.current.delete(key);
        else cards.current.set(key, el);
    }, []);
    const openLine = useCallback((key: string) => {
        cards.current.get(key)?.scrollIntoView?.({ block: 'nearest' });
        setLineKey(key);
    }, []);
    const closeLine = useCallback(() => setLineKey(null), []);
    const removeLine = useCallback((key: string) => {
        setLineKey(null);
        if (removePostingAndCollapse(key)) setCollapses((n) => n + 1);
    }, [removePostingAndCollapse]);

    // A line sheet outlives nothing: once its line is gone, or the split is down to one line, it
    // is not open (derived here, so a removal from anywhere closes it without an effect).
    const live = lineKey !== null
        && editor.postings.length > 1
        && editor.postings.some((p) => p.key === lineKey);

    return {
        editor,
        mode: props.mode,
        accounts: props.accounts,
        accountPaths: props.accountPaths,
        payees: props.payees,
        pending: props.isSaving,
        picking,
        setPicking,
        lineKey: live ? lineKey : null,
        openLine,
        registerCard,
        closeLine,
        collapses,
        removeLine,
    };
}
