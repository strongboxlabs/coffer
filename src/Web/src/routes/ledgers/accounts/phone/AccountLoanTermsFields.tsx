import { useId, useMemo } from 'react';

import { Button } from '@/components/ui/Button';
import { FIELD_LABEL_CLASS, useFieldText } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { buildAccountPathMap } from '@/lib/accountPath';
import { cn } from '@/lib/cn';

import { ClearableCaption } from '../../phone/ClearableCaption';
import { pickedAccountText } from '../../register/investment/phone/editor/pickedAccountText';
import { cadenceLabel } from '../accountEditorModel';
import type { AccountEditor } from '../useAccountEditor';
import { EditorSection, MoneyField, NoteLine, OptionalPickerRow, TextField } from './AccountEditorParts';
import type { AccountPicker } from './accountSheetChoices';

const PAYMENT_MODES = [
    { value: 'computed', label: 'Computed (amortized)' },
    { value: 'fixed', label: 'Fixed amount' },
] as const;

const MANAGED_NOTE =
    'Each payment’s split (principal · interest · escrow) is computed from these loan terms. '
    + 'Manage or delete it on the Reminders page.';
const NO_REMINDER_NOTE =
    'No scheduled auto-payment yet. Set one up and Coffer computes each payment’s split from the terms above.';

/** A date field with a Clear at the end of its caption's line: a phone's date field cannot empty itself. */
function DateField({ label, value, onChange, pending }: {
    label: string;
    value: string;
    onChange: (next: string) => void;
    pending: boolean;
}) {
    const id = useId();
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            <ClearableCaption
                htmlFor={id}
                clearLabel={`Clear ${label}`}
                onClear={value !== '' ? () => onChange('') : undefined}
                pending={pending}
            >
                {label}
            </ClearableCaption>
            <Input id={id} type="date" value={value} pending={pending} onChange={(e) => onChange(e.target.value)} />
        </div>
    );
}

/**
 * The Loan terms section of the account sheet (a loan account only), in the desktop dialog's order
 * and words: Original principal, Annual rate %, Term (payments), Payments / year, First payment,
 * Escrow amount, the Interest category and Escrow account rows, then Payment as a Computed
 * (amortized) | Fixed amount bar with the fixed figure under it, the live estimate and, on an
 * edit, the Scheduled payment block: the managed reminder's summary, or the Pays from row, First
 * payment date and the button that sets one up.
 *
 * The principal, escrow and fixed payment are in the loan's currency (the sheet's `currency`).
 * Setting up a scheduled payment is its own request, not part of Save: the button holds while it
 * is in flight (`setupReminderPending`) and says why it is off by the two fields it needs.
 */
export function AccountLoanTermsFields({ editor, openPicker }: {
    editor: AccountEditor;
    openPicker: (picker: AccountPicker) => void;
}) {
    const { currency, submitting, pickerAccounts, preview, money, isEdit, managedReminder } = editor;
    const text = useFieldText();
    const paths = useMemo(() => buildAccountPathMap(pickerAccounts), [pickerAccounts]);
    const pick = (id: string) => pickedAccountText(pickerAccounts, paths, id === '' ? null : id);

    return (
        <EditorSection caption="Loan terms" bordered>
            <MoneyField
                label="Original principal"
                currency={currency}
                value={editor.ltPrincipal}
                onChange={editor.setLtPrincipal}
                pending={submitting}
            />
            <TextField
                label="Annual rate %"
                value={editor.ltRate}
                onChange={editor.setLtRate}
                inputMode="decimal"
                pending={submitting}
            />
            <TextField
                label="Term (payments)"
                value={editor.ltCount}
                onChange={editor.setLtCount}
                inputMode="numeric"
                pending={submitting}
            />
            <TextField
                label="Payments / year"
                value={editor.ltPpy}
                onChange={editor.setLtPpy}
                inputMode="numeric"
                pending={submitting}
            />
            <DateField
                label="First payment"
                value={editor.ltFirstPayment}
                onChange={editor.setLtFirstPayment}
                pending={submitting}
            />
            {/* Escrow is the loan's money, in its currency (ADR-0114 D14). */}
            <MoneyField
                label="Escrow amount"
                currency={currency}
                value={editor.ltEscrow}
                onChange={editor.setLtEscrow}
                pending={submitting}
            />
            <OptionalPickerRow
                label="Interest category"
                value={pick(editor.ltInterest)}
                placeholder="Pick a category…"
                pending={submitting}
                onOpen={() => openPicker('interest')}
                onClear={() => editor.setLtInterest('')}
            />
            <OptionalPickerRow
                label="Escrow account"
                value={pick(editor.ltEscrowAcct)}
                placeholder="Pick an account…"
                pending={submitting}
                onOpen={() => openPicker('escrow')}
                onClear={() => editor.setLtEscrowAcct('')}
            />

            <div className="flex min-w-0 flex-col gap-1.5">
                <span className={cn(FIELD_LABEL_CLASS, text.label)}>Payment</span>
                <SegmentedControl
                    label="Payment"
                    size="touch"
                    options={PAYMENT_MODES}
                    value={editor.ltComputed ? 'computed' : 'fixed'}
                    onChange={(mode) => editor.setLtComputed(mode === 'computed')}
                    pending={submitting}
                    className="w-full"
                />
            </div>
            {!editor.ltComputed ? (
                <MoneyField
                    label=""
                    ariaLabel="Fixed payment amount"
                    currency={currency}
                    value={editor.ltFixed}
                    onChange={editor.setLtFixed}
                    pending={submitting}
                />
            ) : null}
            {preview ? (
                <p className={cn('text-xs text-text-muted', text.note)}>
                    Estimated payment:{' '}
                    <span className="font-semibold text-text">{money(preview.totalPayment)}</span>
                    /period ({money(preview.periodicPayment)} P&amp;I
                    {preview.escrowAmount > 0 ? <> + {money(preview.escrowAmount)} escrow</> : null})
                </p>
            ) : null}

            {isEdit ? (
                <div className="flex flex-col gap-3 border-t border-border pt-4">
                    <h4 className={cn(FIELD_LABEL_CLASS, text.label, 'text-text-subtle')}>Scheduled payment</h4>
                    {managedReminder ? (
                        <div className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-muted/40 p-3">
                            <p className="text-[0.9375rem]">
                                <span className="font-medium text-text">{cadenceLabel(managedReminder.rrule)}</span>
                                {managedReminder.nextDue ? (
                                    <span className="text-text-muted"> · next {managedReminder.nextDue}</span>
                                ) : null}
                                <span className="ml-1.5 rounded bg-accent-soft px-1.5 py-px text-[0.625rem] font-medium uppercase tracking-wide text-accent">
                                    Managed
                                </span>
                            </p>
                            <NoteLine>{MANAGED_NOTE}</NoteLine>
                        </div>
                    ) : (
                        <>
                            <NoteLine>{NO_REMINDER_NOTE}</NoteLine>
                            <OptionalPickerRow
                                label="Pays from"
                                value={pick(editor.remSource)}
                                placeholder="Pick a bank account…"
                                pending={editor.setupReminderPending}
                                onOpen={() => openPicker('paysFrom')}
                            />
                            <DateField
                                label="First payment date"
                                value={editor.remStart}
                                onChange={editor.setRemStart}
                                pending={editor.setupReminderPending}
                            />
                            {editor.remError !== null ? <NoteLine tone="danger">{editor.remError}</NoteLine> : null}
                            <Button
                                type="button"
                                variant="secondary"
                                size="touch"
                                disabled={!editor.remSource || !editor.remStart}
                                pending={editor.setupReminderPending}
                                pendingLabel="Setting up…"
                                onClick={editor.setupReminder}
                                className="w-full"
                            >
                                Set up scheduled payment
                            </Button>
                        </>
                    )}
                </div>
            ) : null}
        </EditorSection>
    );
}
