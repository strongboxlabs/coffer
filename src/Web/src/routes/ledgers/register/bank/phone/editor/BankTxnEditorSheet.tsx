import { useRef, type ReactNode, type Ref } from 'react';

import type { BankTxnEditorProps } from '../../../../bank-edit/hooks/useBankTxnEditor';
import type { BankSummary } from '../../../../bank-edit/bankSummary';
import type { TxnRowEditCommonProps } from '../../../../TxnRowEdit';
import { Mixed } from '../../../../home/Money';
import { EditorFooter, type EditorReason, type EditorSummary } from '../../../investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../../investment/phone/editor/EditorSheetFrame';
import { BankPickerSheets } from './BankPickerSheets';
import { BankSheetFields } from './BankSheetFields';
import { useBankSheetModel, type BankSheetModel } from './useBankSheetModel';

export type BankTxnEditorSheetProps = BankTxnEditorProps
    & Pick<TxnRowEditCommonProps, 'payees' | 'onCancel' | 'footerLeading' | 'amountNote'>
    & {
        /** The sheet's heading. Defaults to the register's: "New transaction" or "Edit transaction". A
         *  host that has its own (Review: "Review: Payee 1", a reminder's Post) passes it. */
        title?: string;
        /** The line under it. Defaults to the register's account and its currency. */
        subtitle?: ReactNode;
        /** The host's own lines above the fields, inside the scrolling body (the Review host's
         *  "Already accepted", a reminder's backlog note and its refused Post). */
        bodyLead?: ReactNode;
        /** The body scrolls back to its top each time this changes to something other than null or
         *  undefined: a host whose line sits above the fields (a refused Post) has it seen. */
        scrollToTopKey?: unknown;
        /** Show the pre-edit running balance under Amount: the register's edit of an existing row
         *  (ADR-0134 C13). Not for a new transaction, nor the Review, Post or series hosts. */
        preEditBalance?: boolean;
    };

/** The footer's summary of the transaction: the model's text, with the "mixed" marker in place of a
 *  figure that cannot be one. */
function footerSummary(summary: BankSummary): EditorSummary {
    return {
        headline: summary.headline,
        detail: summary.detail,
        figureLabel: summary.figureLabel,
        figure: summary.mixed ? <Mixed /> : summary.figure,
        figureTone: summary.figureTone,
    };
}

/**
 * The bank editor on a phone: one full-height sheet over the same hook the desktop's row editor
 * draws (`useBankTxnEditor`), so the validation, the second amount, the collapse of a split, the
 * inherited notes, Accept and merge are the desktop's own, and a save sends the body the desktop
 * sends. Saves stay the host's (`onSavePatch`, `onSaveCreate`).
 *
 * A header (title, the account and its currency, Close), a body that scrolls, and a footer outside
 * the scroll (EditorFooter: why Save is off, the summary, the server's refusal, Cancel and Save).
 * The fields are the desktop's, in its order, at touch size through the phone's field contexts
 * (components/ui/fieldSize); what is a picker on the desktop is a row that opens a sheet, and a
 * split line is a card that opens a "Split line N" sheet.
 *
 * Return in Check #, Payee and the transaction's Memo presses Save as Enter does on the desktop
 * (`saveRef`), never calls `save` itself, so the press holds the button until the save settles.
 * Return in a split line's memo types a line break (ADR-0134 E1). Nothing takes focus on open. Back closes
 * the sheet and drops the draft, with no question (Modal, components/ui/sheetHistory.ts); with a save
 * in flight Close, Escape and Back all refuse. The footer rides above the keyboard (`useKeypadInset`).
 */
export function BankTxnEditorSheet(props: BankTxnEditorSheetProps) {
    const {
        ledgerId, mode, accounts, accountPaths, currency, footerLeading, onCancel, amountNote = null,
        taxDate = true, title, subtitle, bodyLead, scrollToTopKey, preEditBalance = false,
    } = props;
    const model = useBankSheetModel(props);
    const { editor } = model;
    const saveRef = useRef<HTMLButtonElement | null>(null);

    const source = accounts.find((a) => a.id === mode.sourceAccountId);
    const heading = title ?? (mode.kind === 'edit' ? 'Edit transaction' : 'New transaction');
    // A category's register pays each line from an account of its own: across currencies the line
    // says so, as the summary's figure does.
    const mixed = new Set(editor.postings.map((p) => editor.currencyOf(p))).size > 1;
    const line: ReactNode = subtitle ?? [
        source === undefined ? undefined : accountPaths.get(source.id) ?? source.name,
        mixed ? 'mixed currencies' : currency,
    ].filter((s): s is string => Boolean(s)).join(' · ');

    // A reason that is about one split line points at it: a tap scrolls to its card and opens its
    // sheet (ADR-0134 C23). With one posting there is no line to open, so it is plain text.
    const reasons: EditorReason[] = editor.reasonItems.map((item) => (
        item.postingKey !== null && editor.postings.length > 1
            ? { text: item.text, onSelect: () => model.openLine(item.postingKey!) }
            : item.text
    ));

    return (
        <EditorSheetFrame
            title={heading}
            subtitle={line}
            pending={model.pending}
            onClose={onCancel}
            bodyLead={bodyLead}
            scrollToTopKey={scrollToTopKey}
            bodySections={(
                <BankSheetFields
                    model={model}
                    ledgerId={ledgerId}
                    amountNote={amountNote}
                    taxDate={taxDate}
                    preEditBalance={preEditBalance}
                    onEnter={() => saveRef.current?.click()}
                />
            )}
            footer={(
                <BankSheetFooter
                    model={model}
                    footerLeading={footerLeading}
                    reasons={reasons}
                    onCancel={onCancel}
                    saveRef={saveRef}
                />
            )}
            // Beside the sheet, not inside it (EditorSheetFrame): a sheet opened from this one keeps
            // its own focus trap and its own Escape.
            besideSheets={<BankPickerSheets model={model} ledgerId={ledgerId} />}
        />
    );
}

function BankSheetFooter({
    model, footerLeading, reasons, onCancel, saveRef,
}: {
    model: BankSheetModel;
    footerLeading: ReactNode;
    reasons: readonly EditorReason[];
    onCancel: () => void;
    saveRef: Ref<HTMLButtonElement>;
}) {
    const { editor } = model;
    return (
        <EditorFooter
            reasons={reasons}
            summary={footerSummary(editor.summary)}
            saveError={editor.saveErrorText}
            leading={footerLeading}
            onCancel={onCancel}
            onSave={editor.save}
            saveRef={saveRef}
            saveLabel={editor.saveLabel}
            savingLabel={editor.savingLabel}
            saveBlocked={editor.saveBlocked}
            pending={model.pending}
            submittingNow={editor.submittingNow}
            folding={editor.merge.armedHeaderId !== null}
        />
    );
}
