import { Fragment, type RefObject } from 'react';

import { AccountCategoryPicker } from '@/components/register/AccountCategoryPicker';
import { EditorDialog } from '@/components/ui/EditorDialog';
import type { ModalPlacement } from '@/components/ui/Modal';
import { useLayoutMode } from '@/lib/layoutMode';
import { TxnRowEdit } from '@/routes/ledgers/TxnRowEdit';
import { InvestmentTxnRowEdit } from '@/routes/ledgers/investment-edit/InvestmentTxnRowEdit';

import { ReminderEditorSheet } from './phone/ReminderEditorSheet';
import { RecurrenceBuilder } from './RecurrenceBuilder';
import {
    CUSTOM_SCHEDULE_WARNING, EDITOR_LOAD_FAILED, NO_SOURCE_ACCOUNT, useReminderEditor, type ReminderEditorParams,
} from './useReminderEditor';

// Reminder series editor (ADR-0051 slice B). Create + edit a reminder, bank OR
// investment. The KIND is derived from the source account (no manual toggle):
// an investment account → the investment editor, anything else → the bank
// editor. The transaction shape REUSES the existing register editors
// (TxnRowEdit / InvestmentTxnRowEdit), exactly as the occurrence dialog does;
// this component wraps them with a Schedule section (RecurrenceBuilder) and maps
// the editor's emitted transaction + the schedule into one create/edit call.

const sectionClass = 'text-[0.625rem] font-semibold uppercase tracking-wider text-text-subtle';

export interface ReminderEditorDialogProps extends ReminderEditorParams {
    /** Where focus goes on close when nothing on the page opened the editor (EditorDialog). */
    fallbackFocusRef?: RefObject<HTMLElement | null>;
    /** `sheet` is the phone's full-height bottom sheet (EditorDialog); default `centred`. */
    placement?: ModalPlacement;
}

/**
 * The series editor, drawn for the layout: the desktop's dialog, or on a phone the series sheet
 * (`phone/ReminderEditorSheet.tsx`). Both draw over `useReminderEditor`, so a save sends one body.
 * `placement` and `fallbackFocusRef` are the dialog's; the sheet is always a full-height sheet and
 * returns focus as every phone sheet does.
 */
export function ReminderEditorDialog(props: ReminderEditorDialogProps) {
    const { layout } = useLayoutMode();
    if (layout === 'phone') {
        const { ledgerId, reminderId, fromTransaction, fromInvestmentTransaction, onClose, onSaved } = props;
        return (
            <ReminderEditorSheet
                ledgerId={ledgerId}
                reminderId={reminderId}
                fromTransaction={fromTransaction}
                fromInvestmentTransaction={fromInvestmentTransaction}
                onClose={onClose}
                onSaved={onSaved}
            />
        );
    }
    return <ReminderEditorDesktop {...props} />;
}

function ReminderEditorDesktop({
    ledgerId, reminderId, fromTransaction, fromInvestmentTransaction, onClose, onSaved, fallbackFocusRef,
    placement,
}: ReminderEditorDialogProps) {
    const editor = useReminderEditor({
        ledgerId, reminderId, fromTransaction, fromInvestmentTransaction, onClose, onSaved,
    });
    const {
        isEdit, conflict, accounts, accountPaths, payees, picked, setPicked, showSourcePicker, sourceId, sourceAccount,
        currency, kind, schedule, setSchedule, customSchedule, estimateEligible, secondSide, setSecondSide, seat,
        bankPrefill, investmentDraft, loading, loadError, submitting, saveBank, saveInvestment, onBankSubmit,
        onInvestmentSubmit, error,
    } = editor;

    return (
        <>
        <EditorDialog
            ariaLabel={isEdit ? 'Edit reminder' : 'New reminder'}
            title={isEdit ? 'Edit reminder' : 'New reminder'}
            subtitle={sourceAccount?.name}
            onClose={onClose}
            bodyClassName="space-y-4"
            fallbackFocusRef={fallbackFocusRef}
            placement={placement}
        >
            {error !== null ? (
                <p role="alert" className="text-xs text-state-danger">{error}</p>
            ) : null}

            {loading ? (
                <p className="py-6 text-center text-sm text-text-subtle">Loading…</p>
            ) : loadError ? (
                <p role="alert" className="py-6 text-center text-sm text-state-danger">
                    {EDITOR_LOAD_FAILED}
                </p>
            ) : (
                <Fragment key={seat}>
                    {showSourcePicker ? (
                        <div>
                            <p className={sectionClass}>Account</p>
                            <div className="mt-1">
                                <AccountCategoryPicker
                                    accounts={accounts}
                                    isEligible={(a) => !a.isSystem && a.accountType !== 'category'}
                                    valueId={picked}
                                    onChangeId={(id) => setPicked(id)}
                                    label="Posts from"
                                    placeholder="Pick the account this reminder posts from…"
                                />
                            </div>
                            <p className="mt-1 text-[0.6875rem] text-text-muted">
                                An investment account makes an investment reminder; anything else, a bank reminder.
                            </p>
                        </div>
                    ) : null}

                    {sourceId !== null && kind !== null && currency !== null ? (
                        <>
                            <div>
                                <p className={sectionClass}>Schedule</p>
                                {customSchedule ? (
                                    <p className="mt-1 rounded bg-state-warning-soft px-2 py-1 text-[0.6875rem] text-text-muted">
                                        {CUSTOM_SCHEDULE_WARNING}
                                    </p>
                                ) : null}
                                <div className="mt-1">
                                    <RecurrenceBuilder
                                        value={schedule}
                                        onChange={setSchedule}
                                        pending={submitting}
                                        estimateEligible={estimateEligible}
                                        // Its line names the money received in, or sent
                                        // from, the other account.
                                        transferAcrossCurrencies={
                                            kind === 'bank' && secondSide !== null
                                                ? {
                                                    accountName: secondSide.accountName,
                                                    fromCurrency: currency,
                                                    toCurrency: secondSide.currency,
                                                    direction: secondSide.direction,
                                                }
                                                : null}
                                    />
                                </div>
                            </div>

                            <div>
                                <p className={sectionClass}>Transaction</p>
                                <div className="mt-1">
                                    {kind === 'bank' ? (
                                        <TxnRowEdit
                                            ledgerId={ledgerId}
                                            mode={{
                                                kind: 'new',
                                                sourceAccountId: sourceId,
                                                prefill: bankPrefill?.prefill,
                                                // On an edit the prefill IS the stored
                                                // template: a save sends only what
                                                // differs from it.
                                                prefillIsStored: isEdit,
                                            }}
                                            payees={payees}
                                            accounts={accounts}
                                            accountPaths={accountPaths}
                                            currency={currency}
                                            layout="dialog"
                                            onSaveCreate={onBankSubmit}
                                            onCancel={onClose}
                                            isSaving={saveBank.isPending}
                                            // A refused save is shown once, in
                                            // this dialog's alert above, as for
                                            // the investment editor.
                                            saveError={null}
                                            cancelOnOutsideClick={false}
                                            onSecondAmountSideChange={setSecondSide}
                                            // A template carries no tax date; an
                                            // occurrence takes its own at Post or skip.
                                            taxDate={false}
                                        />
                                    ) : (
                                        <InvestmentTxnRowEdit
                                            ledgerId={ledgerId}
                                            brokerageAccountId={sourceId}
                                            accounts={accounts}
                                            currency={currency}
                                            isTradeCommission={sourceAccount?.isTradeCommission ?? false}
                                            layout="dialog"
                                            onCancel={onClose}
                                            isSaving={saveInvestment.isPending}
                                            // As for the bank editor: no tax date
                                            // on a template.
                                            taxDate={false}
                                            mode={{
                                                kind: 'fire',
                                                initialDraft: investmentDraft?.draft,
                                                // As for the bank editor: on an
                                                // edit the draft IS the stored
                                                // template.
                                                initialIsStored: isEdit,
                                                onSubmit: onInvestmentSubmit,
                                            }}
                                        />
                                    )}
                                </div>
                            </div>
                        </>
                    ) : showSourcePicker ? null : (
                        <p role="alert" className="py-6 text-center text-sm text-state-danger">
                            {NO_SOURCE_ACCOUNT}
                        </p>
                    )}
                </Fragment>
            )}
        </EditorDialog>
        {conflict.dialog}
        </>
    );
}
