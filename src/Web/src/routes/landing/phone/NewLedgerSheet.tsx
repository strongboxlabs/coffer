import { useId, useMemo, useRef, useState } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/cn';

import { SearchableChoiceSheet } from '../../ledgers/phone/SearchableChoiceSheet';
import { currencyChoiceGroups } from '../../ledgers/phone/searchableChoices';
import { EditorFooter } from '../../ledgers/register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../ledgers/register/investment/phone/editor/EditorSheetFrame';
import { PickerRow } from '../../ledgers/register/investment/phone/editor/PickerRow';
import type { useCreateLedger } from '../useCreateLedger';

/**
 * Create a ledger on a phone (ADR-0135, the hub): the desktop dialog's other drawing over the same
 * hook (`useCreateLedger`: the three fields, the request and what a success does), so a create sends
 * the body the dialog sends. One full-height sheet in the editor frame: Name, the reporting currency
 * as a picker row that opens the searchable currency sheet (the most used first, as the desktop's list
 * runs), the default-categories row, and Cancel and Create in the footer.
 *
 * The desktop's words are kept: the dialog's heading, its captions, its hint under the currency and
 * the server's refusal. The sheet holds the layout while it is open (Modal's sheet placement), so a
 * window change never drops a typed name.
 */
export function NewLedgerSheet({ create }: { create: ReturnType<typeof useCreateLedger> }) {
    const nameId = useId();
    const currencyHintId = useId();
    const formRef = useRef<HTMLFormElement | null>(null);
    const saveRef = useRef<HTMLButtonElement | null>(null);
    const [pickingCurrency, setPickingCurrency] = useState(false);
    const currencyGroups = useMemo(() => currencyChoiceGroups(create.currency), [create.currency]);

    // Return in the name field submits as the dialog's form does; the footer's Create submits the same form.
    return (
        <EditorSheetFrame
            title="Create a ledger"
            pending={create.isPending}
            onClose={create.close}
            bodySections={(
                <form ref={formRef} onSubmit={create.submit} className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                        <FieldLabel htmlFor={nameId}>Name</FieldLabel>
                        <Input
                            id={nameId}
                            autoFocus
                            placeholder="e.g. Personal"
                            value={create.newName}
                            pending={create.isPending}
                            onChange={(e) => create.setNewName(e.target.value)}
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <PickerRow
                            label="Reporting currency"
                            value={create.currency}
                            placeholder=""
                            pending={create.isPending}
                            describedBy={currencyHintId}
                            onOpen={() => setPickingCurrency(true)}
                        />
                        <p id={currencyHintId} className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                            Totals that combine accounts are shown in it. Each account keeps its own
                            currency. You can change it later in Settings.
                        </p>
                    </div>
                    <Checkbox
                        boxSize="lg"
                        label="Start with default categories"
                        checked={create.seedCategories}
                        pending={create.isPending}
                        onChange={(e) => create.setSeedCategories(e.target.checked)}
                        wrapperClassName="min-h-control-44px gap-3 text-base text-text"
                    />
                </form>
            )}
            footer={(
                <EditorFooter
                    reasons={[]}
                    summary={null}
                    saveError={create.error}
                    onCancel={create.close}
                    onSave={() => formRef.current?.requestSubmit()}
                    saveRef={saveRef}
                    saveLabel="Create"
                    savingLabel="Creating…"
                    saveBlocked={create.submitDisabled}
                    pending={create.isPending}
                    submittingNow={create.isPending}
                />
            )}
            besideSheets={pickingCurrency ? (
                <SearchableChoiceSheet
                    title="Currency"
                    groups={currencyGroups}
                    value={create.currency}
                    onPick={(code) => {
                        create.setCurrency(code);
                        setPickingCurrency(false);
                    }}
                    onClose={() => setPickingCurrency(false)}
                    searchLabel="Search currencies"
                    placeholder="Search currencies…"
                />
            ) : null}
        />
    );
}
