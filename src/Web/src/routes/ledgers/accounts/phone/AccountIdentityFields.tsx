import { useId, useMemo } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import { buildAccountPathMap } from '@/lib/accountPath';

import { pickedAccountText } from '../../register/investment/phone/editor/pickedAccountText';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { ACCOUNT_TYPES, CATEGORY_KIND_LABELS } from '../accountEditorModel';
import type { AccountEditor } from '../useAccountEditor';
import { EditorSection, NoteLine, OptionalPickerRow, TextField } from './AccountEditorParts';
import { KIND_LOCKED_HINT, TAX_TREATMENTS, TYPE_LOCKED_HINT, type AccountPicker } from './accountSheetChoices';

const COUNTS_HELP =
    "Its balance stays in its register and in the sidebar's totals. Net worth, its history and the Net worth reports leave it out.";
const DIVIDEND_HINT = 'A new dividend in this account starts on it. You can still change it on each transaction.';
const FEE_HINT = 'Fills in when you type a fee amount.';

/**
 * The Identity section of the account sheet, in the desktop dialog's order and words: Name, Type
 * (a row that opens the type sheet on a create; read-only, with its reason under it, on an edit),
 * then for an account its Institution, number, Routing number (bank), Tax treatment (edit), the
 * investment account's Dividend and Fee categories and, on an edit, Count in net worth; for a
 * category, its read-only Kind.
 *
 * Every field is `useAccountEditor`'s; nothing here holds a value. A sheet-picked field opens
 * its choice through `openPicker`, which the sheet owns so each picker is drawn beside it.
 */
export function AccountIdentityFields({ editor, openPicker }: {
    editor: AccountEditor;
    openPicker: (picker: AccountPicker) => void;
}) {
    const {
        isEdit, isBank, isCategory, isInvestment, numberLabel, submitting, pickerAccounts,
    } = editor;
    const countsId = useId();
    const paths = useMemo(() => buildAccountPathMap(pickerAccounts), [pickerAccounts]);
    const typeLabel = ACCOUNT_TYPES.find((t) => t.value === editor.accountType)?.label ?? editor.accountType;
    const taxLabel = TAX_TREATMENTS.find((t) => t.value === editor.taxStatus)?.label ?? editor.taxStatus;

    return (
        <EditorSection caption="Identity">
            <TextField label="Name" value={editor.name} onChange={editor.setName} pending={submitting} />

            {isEdit ? (
                <TextField
                    label="Type"
                    value={typeLabel}
                    onChange={editor.setAccountType}
                    readOnly
                    hint={TYPE_LOCKED_HINT}
                    title={TYPE_LOCKED_HINT}
                />
            ) : (
                <PickerRow
                    label="Type"
                    value={typeLabel}
                    placeholder="Pick a type…"
                    pending={submitting}
                    onOpen={() => openPicker('type')}
                />
            )}

            {isCategory ? (
                // Read-only once the category exists (ADR-0017); a category is made on the Categories tab.
                <TextField
                    label="Kind"
                    value={CATEGORY_KIND_LABELS[editor.categoryKind ?? ''] ?? editor.categoryKind ?? ''}
                    onChange={editor.setCategoryKind}
                    readOnly
                    hint={KIND_LOCKED_HINT}
                    title={KIND_LOCKED_HINT}
                />
            ) : (
                <>
                    <TextField
                        label="Institution"
                        value={editor.institution}
                        onChange={editor.setInstitution}
                        placeholder="(optional)"
                        pending={submitting}
                    />
                    <TextField
                        label={numberLabel}
                        value={editor.accountNumber}
                        onChange={editor.setAccountNumber}
                        placeholder="(optional)"
                        pending={submitting}
                    />
                    {isBank ? (
                        <TextField
                            label="Routing number"
                            value={editor.routingNumber}
                            onChange={editor.setRoutingNumber}
                            placeholder="(optional)"
                            pending={submitting}
                        />
                    ) : null}
                    {isEdit ? (
                        <PickerRow
                            label="Tax treatment"
                            value={taxLabel}
                            placeholder="(unspecified)"
                            pending={submitting}
                            onOpen={() => openPicker('tax')}
                        />
                    ) : null}
                    {isInvestment ? (
                        <>
                            <OptionalPickerRow
                                label="Dividend category"
                                value={pickedAccountText(pickerAccounts, paths, editor.dividendCategory || null)}
                                placeholder="Pick a category…"
                                pending={submitting}
                                onOpen={() => openPicker('dividend')}
                                onClear={() => editor.setDividendCategory('')}
                                hint={DIVIDEND_HINT}
                            />
                            <OptionalPickerRow
                                label="Fee category"
                                value={pickedAccountText(pickerAccounts, paths, editor.feeCategory || null)}
                                placeholder="Pick a category…"
                                pending={submitting}
                                onOpen={() => openPicker('fee')}
                                onClear={() => editor.setFeeCategory('')}
                                hint={FEE_HINT}
                            />
                        </>
                    ) : null}
                    {isEdit ? (
                        // Net worth's figures leave the account out; its register, the sidebar's totals
                        // and Cash ahead keep it (ADR-0118).
                        <div className="flex flex-col gap-1">
                            <Checkbox
                                boxSize="lg"
                                label="Count in net worth"
                                checked={editor.countsInNetWorth}
                                pending={submitting}
                                onChange={(e) => editor.setCountsInNetWorth(e.target.checked)}
                                aria-describedby={countsId}
                                wrapperClassName="min-h-control-44px gap-3 text-base text-text"
                            />
                            {/* Under the label, not the box: indented by the large box and the row's gap. */}
                            <div className="pl-8">
                                <NoteLine id={countsId}>{COUNTS_HELP}</NoteLine>
                            </div>
                        </div>
                    ) : null}
                </>
            )}
        </EditorSection>
    );
}
