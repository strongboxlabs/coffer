import { ActionFooter } from '@/components/ui/ActionFooter';
import {
    FieldSizeContext, FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT,
} from '@/components/ui/fieldSize';

import { SecurityFormFields, useSecurityForm } from '../../../../components/SecurityForm';
import { useCreateSecurity } from '../../../../components/useCreateSecurity';
import { PhoneSheet } from '../PhoneSheet';

/**
 * Add security as a sheet, opened over the Security picker: the desktop dialog's form
 * (`SecurityFormFields`, its gating and its create request through `useSecurityForm` and
 * `useCreateSecurity`) at the phone's touch size (its two checkbox rows are 44px rows, as Edit
 * security's are: `touchRows`), with Cancel and Save under it. The sheet
 * holds a form, so neither the backdrop nor Escape closes it; Cancel and Back do, and while
 * the save is in flight neither does. A refusal the server names with a code is told by the
 * field it belongs to; any other is a sentence under the form. On success `onCreated` fires
 * with the new security's id and the caller closes this sheet and the picker under it.
 */
export function AddSecuritySheet({
    ledgerId, initialTicker, initialName, onClose, onCreated,
}: {
    ledgerId: string;
    /** What the picker's search text becomes: a ticker, or else a name (securityCreatePrefill). */
    initialTicker?: string;
    initialName?: string;
    onClose: () => void;
    onCreated: (securityId: string) => void;
}) {
    const form = useSecurityForm({ ticker: initialTicker, name: initialName });
    const create = useCreateSecurity({ ledgerId, form, onCreated });
    return (
        <PhoneSheet
            title="Add security"
            tall
            aboveKeypad
            dismissible={false}
            backRefused={create.isPending}
            onClose={onClose}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose, pending: create.isPending }}
                    confirm={{
                        label: 'Save',
                        pendingLabel: 'Saving…',
                        onClick: create.submit,
                        disabled: create.saveDisabled,
                        pending: create.isPending,
                    }}
                />
            )}
        >
            <FieldSizeContext.Provider value={PHONE_FIELD}>
                <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            create.submit();
                        }}
                        className="flex flex-col gap-4 px-4 py-4"
                    >
                        <SecurityFormFields form={form} errorCode={create.errorCode} touchRows />
                        {create.errorMessage !== null ? (
                            <p role="alert" className="text-[0.8125rem] text-state-danger">
                                {create.errorMessage}
                            </p>
                        ) : null}
                    </form>
                </FieldTextContext.Provider>
            </FieldSizeContext.Provider>
        </PhoneSheet>
    );
}
