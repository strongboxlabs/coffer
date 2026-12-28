import { useId, useState } from 'react';

import { Input } from '@/components/ui/Input';

import { ClearableCaption } from '../../phone/ClearableCaption';
import { currencyChoice } from '../../phone/searchableChoices';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import type { AccountEditor } from '../useAccountEditor';
import { EditorSection, SignedMoneyField, TextAreaField, TextField } from './AccountEditorParts';
import type { AccountPicker } from './accountSheetChoices';

/**
 * The Details section of the account sheet, in the desktop dialog's order and words: Currency (a row
 * that opens the currency sheet), then for an account Opening balance and Opened on, Website, and
 * last Notes. There is no "Active" box: whether an account is active is changed from its row's
 * menu, where Deactivate asks first, and saving here never changes it.
 *
 * The opening balance seeds as the desktop's does ("0", positive): a figure with no size has no
 * sign of its own, so its key starts on the plus and keeps the sign last chosen until a figure is
 * typed. Opened on is the native date field, with a Clear at the end of its caption's line because a
 * phone's date field has no way to empty itself.
 */
export function AccountDetailsFields({ editor, openPicker }: {
    editor: AccountEditor;
    openPicker: (picker: AccountPicker) => void;
}) {
    const { isCategory, submitting, currency } = editor;
    // The sign an opening balance with no figure keeps; the sheet's, so it outlives a picker opening.
    const [blankPositive, setBlankPositive] = useState(true);
    const openedId = useId();

    return (
        <EditorSection caption="Details" bordered>
            <PickerRow
                label="Currency"
                value={currencyChoice(currency).label}
                placeholder="Pick a currency…"
                pending={submitting}
                onOpen={() => openPicker('currency')}
            />
            {!isCategory ? (
                <>
                    <SignedMoneyField
                        label="Opening balance"
                        currency={currency}
                        value={editor.openingBalance}
                        blankPositive={blankPositive}
                        pending={submitting}
                        onPatch={(patch) => {
                            editor.setOpeningBalance(patch.amount);
                            setBlankPositive(patch.blankPositive ?? true);
                        }}
                    />
                    <div className="flex min-w-0 flex-col gap-1.5">
                        <ClearableCaption
                            htmlFor={openedId}
                            clearLabel="Clear Opened on"
                            onClear={editor.openedOn !== '' ? () => editor.setOpenedOn('') : undefined}
                            pending={submitting}
                        >
                            Opened on
                        </ClearableCaption>
                        <Input
                            id={openedId}
                            type="date"
                            value={editor.openedOn}
                            pending={submitting}
                            onChange={(e) => editor.setOpenedOn(e.target.value)}
                        />
                    </div>
                    <TextField
                        label="Website"
                        value={editor.website}
                        onChange={editor.setWebsite}
                        placeholder="https://"
                        inputMode="url"
                        pending={submitting}
                    />
                </>
            ) : null}
            <TextAreaField
                label="Notes"
                value={editor.notes}
                onChange={editor.setNotes}
                placeholder="(optional)"
                pending={submitting}
            />
        </EditorSection>
    );
}
