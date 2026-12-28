import { useMemo, useRef, useState } from 'react';

import type { AccountSummary } from '@/lib/types';
import { buildAccountPathMap } from '@/lib/accountPath';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { PhoneChoiceSheet, type PhoneChoiceOption } from '../../home/phone/PhoneChoiceSheet';
import { TextField } from '../../accounts/phone/AccountEditorParts';
import { AccountCategorySheet } from '../../register/investment/phone/editor/AccountCategorySheet';
import { EditorFooter } from '../../register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { pickedAccountText } from '../../register/investment/phone/editor/pickedAccountText';
import { PickerRow } from '../../register/investment/phone/editor/PickerRow';
import { KIND_LABEL, useCreateCategory } from '../useCategoryDialogs';
import { CategoryParentField } from './CategoryParentField';

/** The kinds a category can be made as, in the desktop's order and words. */
const KIND_OPTIONS: readonly PhoneChoiceOption[] = [
    { value: 'expense', label: 'Expense' },
    { value: 'income', label: 'Income' },
    { value: 'adjustment', label: 'Adjustment' },
];

/** What the desktop prints on the locked Kind as its hover title. A phone has no hover, so it is a hint. */
const KIND_LOCKED_HINT = 'A sub-category inherits its parent’s kind';

type Picker = 'kind' | 'parent';

/**
 * New category on a phone (ADR-0135 D5): the desktop dialog's other drawing over the same hook
 * (`useCreateCategory`: the draft, the parent's eligibility and the write), as one full-height
 * sheet in the editor frame every phone editor draws in. A save sends the body the dialog sends.
 *
 * Name, Kind (a picker row, locked to the parent's kind with the desktop's title printed as a hint
 * when a parent is preset, the Parent then read-only text), and Parent (the "Top level (no parent)"
 * checkbox row over a picker row that opens `AccountCategorySheet`, narrowed to the kind and to
 * active categories by the hook's own predicate). The footer prints what is still missing from the
 * first paint, where the desktop prints it only after a press, and Create stays off while any of it
 * is (ADR-0135, reasons from the start).
 */
export function CategoryCreateSheet({
    ledgerId, accounts, presetKind, presetParentId, onClose, onSaved,
}: {
    ledgerId: string;
    /** The ledger's account list, which feeds the parent picker. */
    accounts: readonly AccountSummary[];
    presetKind?: string;
    presetParentId?: string | null;
    onClose: () => void;
    onSaved: () => void;
}) {
    const create = useCreateCategory({ ledgerId, accounts, presetKind, presetParentId, onClose, onSaved });
    const { ledger } = useLedgerRole(ledgerId);
    const [picker, setPicker] = useState<Picker | null>(null);
    const saveRef = useRef<HTMLButtonElement | null>(null);
    const paths = useMemo(() => buildAccountPathMap(accounts), [accounts]);
    const closePicker = () => setPicker(null);

    return (
        <EditorSheetFrame
            title="New category"
            subtitle={ledger?.name ?? ''}
            pending={create.isPending}
            onClose={onClose}
            bodySections={(
                <>
                    <TextField
                        label="Name"
                        value={create.name}
                        onChange={create.setName}
                        pending={create.isPending}
                        // Return presses Create, so the press holds it as a tap does (pending.ts).
                        onKeyDown={(e) => { if (e.key === 'Enter') saveRef.current?.click(); }}
                    />

                    {create.parentLocked ? (
                        <TextField
                            label="Kind"
                            value={KIND_LABEL[create.kind] ?? create.kind}
                            onChange={() => undefined}
                            readOnly
                            hint={KIND_LOCKED_HINT}
                        />
                    ) : (
                        <PickerRow
                            label="Kind"
                            value={KIND_LABEL[create.kind] ?? create.kind}
                            placeholder="Pick a kind…"
                            pending={create.isPending}
                            onOpen={() => setPicker('kind')}
                        />
                    )}

                    {create.parentLocked ? (
                        <TextField
                            label="Parent"
                            value={create.lockedParent !== null
                                ? create.categoryPath(create.lockedParent.id, create.lockedParent.name)
                                : 'Selected category'}
                            onChange={() => undefined}
                            readOnly
                        />
                    ) : (
                        <CategoryParentField
                            label="Parent"
                            topLevel={create.topLevel}
                            onTopLevel={create.setTopLevel}
                            value={pickedAccountText(accounts, paths, create.parentId)}
                            placeholder="Pick a parent category…"
                            pending={create.isPending}
                            onOpen={() => setPicker('parent')}
                        />
                    )}
                </>
            )}
            footer={(
                <EditorFooter
                    reasons={create.unmet !== null ? [create.unmet] : []}
                    summary={null}
                    saveError={create.error}
                    onCancel={onClose}
                    onSave={create.submit}
                    saveRef={saveRef}
                    saveLabel="Create"
                    savingLabel="Creating…"
                    saveBlocked={create.unmet !== null}
                    pending={create.isPending}
                    submittingNow={create.isPending}
                />
            )}
            besideSheets={(
                <>
                    {picker === 'kind' ? (
                        <PhoneChoiceSheet
                            title="Kind"
                            options={KIND_OPTIONS}
                            value={create.kind}
                            onPick={(value) => { create.changeKind(value); closePicker(); }}
                            onClose={closePicker}
                        />
                    ) : null}
                    {picker === 'parent' ? (
                        <AccountCategorySheet
                            title="Parent"
                            searchPlaceholder="Pick a parent category…"
                            accounts={accounts}
                            isEligible={create.isEligible}
                            frequent={null}
                            valueId={create.parentId}
                            onPick={(id) => { create.setParentId(id); closePicker(); }}
                            onClose={closePicker}
                        />
                    ) : null}
                </>
            )}
        />
    );
}
