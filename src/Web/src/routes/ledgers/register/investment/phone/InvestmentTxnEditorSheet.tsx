import { useRef, type ReactNode } from 'react';

import type { InvestmentTxnEditorProps } from '../../../investment-edit/hooks/useInvestmentTxnEditor';
import { EditorFooter } from './editor/EditorFooter';
import { EditorSheetFrame } from './editor/EditorSheetFrame';
import { InvestmentPickerSheets } from './editor/InvestmentPickerSheets';
import { InvestmentSheetFields } from './editor/InvestmentSheetFields';
import { useInvestmentSheetModel } from './editor/useInvestmentSheetModel';

export type InvestmentTxnEditorSheetProps = InvestmentTxnEditorProps & {
    /** The sheet's heading. Defaults to the register's: "New investment transaction" or
     *  "Edit investment transaction". A host that has its own (Review, a reminder's Post)
     *  passes it. */
    title?: string;
    /** The line under it. Defaults to the brokerage's name and currency. */
    subtitle?: ReactNode;
    /** The host's own lines above the fields, inside the scrolling body (the Review host's
     *  "Already accepted", a reminder's backlog note and its refused Post). */
    bodyLead?: ReactNode;
    /** The body scrolls back to its top each time this changes to something other than
     *  null or undefined: a host whose line sits above the fields (a refused Post) has it seen. */
    scrollToTopKey?: unknown;
};

/**
 * The investment editor on a phone: one full-height sheet over the same hook the desktop's
 * editor draws (`useInvestmentTxnEditor`), so the linked Shares / Price / Amount, the
 * validation, the save, Accept and merge, the conflict handling and the refreshes are the
 * desktop's own, and a save sends the body the desktop's sends.
 *
 * A header (title, the brokerage and its currency, Close), a body that scrolls, and a footer
 * outside the scroll (EditorFooter). The fields are the desktop's, in its order and by its
 * action x field matrix, at touch size through the phone's field contexts
 * (components/ui/fieldSize); what is a picker on the desktop is a row that opens a sheet.
 *
 * Return in Payee, Memo and Check # presses Save as Enter does on the desktop (`saveRef`),
 * never calls `save` itself, so the press holds the button until the save settles. Nothing
 * takes focus on open. Back closes the sheet and drops the draft, with no question (Modal,
 * components/ui/sheetHistory.ts); with a save in flight Close, Escape and Back all refuse.
 * The footer rides above the on-screen keyboard (`useKeypadInset`).
 */
export function InvestmentTxnEditorSheet(props: InvestmentTxnEditorSheetProps) {
    const {
        ledgerId, accounts, isTradeCommission, footerLeading, onCancel, mode,
        amountNote = null, taxDate = true, title, subtitle, bodyLead, scrollToTopKey,
    } = props;
    const model = useInvestmentSheetModel(props);
    const { editor, summary } = model;
    const { currency } = editor;
    const saveRef = useRef<HTMLButtonElement | null>(null);

    const brokerage = accounts.find((a) => a.id === editor.brokerageId);
    const heading = title ?? (mode.kind === 'edit' ? 'Edit investment transaction' : 'New investment transaction');
    const line: ReactNode = subtitle ?? [brokerage?.name, currency].filter((s): s is string => Boolean(s)).join(' · ');

    return (
        <EditorSheetFrame
            title={heading}
            subtitle={line}
            pending={editor.pending}
            onClose={onCancel}
            bodyLead={bodyLead}
            scrollToTopKey={scrollToTopKey}
            bodySections={(
                <InvestmentSheetFields
                    model={model}
                    ledgerId={ledgerId}
                    isTradeCommission={isTradeCommission}
                    amountNote={amountNote}
                    taxDate={taxDate}
                    onEnter={() => saveRef.current?.click()}
                />
            )}
            footer={(
                <EditorFooter
                    reasons={editor.reasons}
                    summary={summary}
                    saveError={editor.saveError}
                    leading={footerLeading}
                    onCancel={onCancel}
                    onSave={editor.save}
                    saveRef={saveRef}
                    saveLabel={editor.saveLabel}
                    savingLabel={editor.savingLabel}
                    saveBlocked={editor.saveBlocked}
                    pending={editor.pending}
                    submittingNow={editor.submittingNow}
                    folding={editor.merge.armedHeaderId !== null}
                />
            )}
            // Beside the sheet, not inside it (EditorSheetFrame): a sheet opened from this one
            // keeps its own focus trap and its own Escape.
            besideSheets={<InvestmentPickerSheets model={model} ledgerId={ledgerId} />}
        />
    );
}
