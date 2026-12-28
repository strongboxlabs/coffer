import { useRef, type KeyboardEvent } from 'react';

import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PendingLabel } from '@/components/ui/PendingLabel';
import { formatLedgerDate } from '@/lib/dates';
import type { SecurityPriceRow } from '@/lib/types';

import { EditorFooter } from '../../register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { usePriceEditor } from '../usePriceEditor';
import { PriceEditorFields } from './PriceEditorFields';
import { useDefaultPriceCurrency } from './useDefaultPriceCurrency';

/**
 * Add or edit one price point on a phone (ADR-0135, the security price and edit sheets): the price
 * dialog's other drawing over the same hook (`usePriceEditor`: the drafts, the currency's default, the
 * three versioned writes and what a refusal says), so a save sends the body the dialog sends, at the
 * version the sheet opened on, and a stale version is answered by the same conflict question drawn as
 * a sheet. `price` null is an add, a row an edit.
 *
 * One full-height sheet in the editor frame: Date, Price, Currency, High, Low and Volume, then a footer
 * with Delete price (an edit only, above the buttons, behind its own confirm sheet) and Cancel and Save
 * in equal halves. Nothing says why Save is off before a write: a refusal the server gives is printed in
 * the footer, in the desktop's sentence. The security's page behind it is the host's, which draws this
 * only for an editor.
 *
 * The currency a new price starts on is read from the prices the page holds
 * (`useDefaultPriceCurrency`), so the sheet takes no prop for it and follows one that arrives late.
 */
export function PriceEditorSheet({ ledgerId, securityId, price, onClose }: {
    ledgerId: string;
    securityId: string;
    /** The row to edit; null adds a new price. */
    price: SecurityPriceRow | null;
    onClose: () => void;
}) {
    const defaultCurrencyCode = useDefaultPriceCurrency(ledgerId, securityId);
    const editor = usePriceEditor({
        ledgerId,
        securityId,
        mode: price === null ? { kind: 'add' } : { kind: 'edit', row: price },
        defaultCurrencyCode,
        onClose,
        conflictPlacement: 'sheet',
    });
    const saveRef = useRef<HTMLButtonElement | null>(null);

    // Return in a field presses Save as Enter does on the desktop's form: through the button, so a
    // refused Save (nothing to send yet, a write in flight) refuses the press too.
    const onReturn = (e: KeyboardEvent<HTMLElement>) => {
        if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
        e.preventDefault();
        saveRef.current?.click();
    };

    return (
        <>
            <EditorSheetFrame
                title={price === null ? 'Add price' : 'Edit price'}
                pending={editor.busy}
                onClose={onClose}
                bodySections={(
                    <div role="group" aria-label="Price" onKeyDown={onReturn} className="flex flex-col gap-4">
                        <PriceEditorFields editor={editor} />
                    </div>
                )}
                footer={(
                    <EditorFooter
                        reasons={[]}
                        summary={null}
                        saveError={editor.errorMessage}
                        leading={price !== null ? (
                            <Button
                                type="button"
                                variant="secondary"
                                size="touch"
                                className="w-full text-state-danger"
                                onClick={editor.requestDelete}
                                pending={editor.busy}
                            >
                                <PendingLabel pending={editor.isDeleting} label="Delete price" pendingLabel="Deleting…" />
                            </Button>
                        ) : undefined}
                        onCancel={onClose}
                        onSave={editor.submit}
                        saveRef={saveRef}
                        saveLabel="Save"
                        savingLabel="Saving…"
                        saveBlocked={editor.saveDisabled}
                        pending={editor.busy}
                        submittingNow={editor.busy && !editor.isDeleting}
                    />
                )}
                besideSheets={price !== null ? (
                    <ConfirmDialog
                        open={editor.confirmDelete}
                        placement="sheet"
                        variant="danger"
                        title="Delete price?"
                        body={`Delete the price recorded on ${formatLedgerDate(price.asOf)}?`}
                        confirmLabel="Delete"
                        isConfirming={editor.isDeleting}
                        onConfirm={editor.confirmDeleteNow}
                        onCancel={editor.cancelDelete}
                    />
                ) : undefined}
            />
            {/* A sibling of the editor, never inside it: the editor stays open under the question. */}
            {editor.conflictDialog}
        </>
    );
}
