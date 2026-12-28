import { useMemo, useRef, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import type { AccountSummary } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { PhoneChoiceSheet } from '../../home/phone/PhoneChoiceSheet';
import { SearchableChoiceSheet } from '../../phone/SearchableChoiceSheet';
import { currencyChoiceGroups } from '../../phone/searchableChoices';
import { AccountCategorySheet } from '../../register/investment/phone/editor/AccountCategorySheet';
import { EditorFooter, type EditorReason } from '../../register/investment/phone/editor/EditorFooter';
import { EditorSheetFrame } from '../../register/investment/phone/editor/EditorSheetFrame';
import { ACCOUNT_TYPES, isDefaultCategoryEligible } from '../accountEditorModel';
import { MergedIntoLink } from '../AccountEditorDialog';
import { useAccountEditor } from '../useAccountEditor';
import { AccountDetailsFields } from './AccountDetailsFields';
import { NoteLine } from './AccountEditorParts';
import { AccountIdentityFields } from './AccountIdentityFields';
import { AccountLoanTermsFields } from './AccountLoanTermsFields';
import { AccountTwoAmountDone } from './AccountTwoAmountDone';
import {
    DETAIL_FAILED_TEXT, TAX_TREATMENTS, isEscrowAccount, isInterestCategory, isPayingAccount,
    type AccountPicker,
} from './accountSheetChoices';

export interface AccountEditorSheetProps {
    ledgerId: string;
    /** null = create mode; a summary = edit mode. */
    account: AccountSummary | null;
    onClose: () => void;
    /** Fired after a successful save (the hook already invalidated the accounts cache; this
     *  lets the host react). */
    onSaved: () => void;
}

/**
 * The account editor on a phone (ADR-0135, the account editor sheet): create or edit an account as one full-height sheet
 * in the editor frame every phone editor draws in. It is the desktop dialog's other drawing over
 * the same hook (`useAccountEditor`: the fields, the detail read, the live loan estimate, the saves
 * and what a refusal says), so a save sends the body the dialog sends and a stale version is
 * answered by the same conflict question, drawn as a sheet.
 *
 * Sections, in the desktop's order, each under a caption: Identity, Details and, for a loan,
 * Loan terms. The frame's line under the title is always the ledger's name. A choice that is a
 * list (type, currency, tax treatment, the categories and accounts) opens its sheet beside this
 * one.
 *
 * The footer is the editor footer: every reason Save is off, printed from the first paint (the
 * name, the loan terms; three, then "and N more"), the server's refusal, the transactions a refused
 * currency change was merged into, and Cancel with Save at the touch size. Save is off while a
 * reason stands and while the account's details have not been read; a failed read is said at the
 * top of the sheet with its Try again, because the fields below it hold blanks that a save would
 * write over the account.
 *
 * A save that left transfers keeping two amounts replaces the form with that line and one Done
 * (`AccountTwoAmountDone`), as the dialog does.
 */
export function AccountEditorSheet({ ledgerId, account, onClose, onSaved }: AccountEditorSheetProps) {
    const editor = useAccountEditor({ ledgerId, account, onClose, onSaved, conflictPlacement: 'sheet' });
    const { ledger } = useLedgerRole(ledgerId);
    const [picker, setPicker] = useState<AccountPicker | null>(null);
    const saveRef = useRef<HTMLButtonElement | null>(null);
    const subtitle = ledger?.name ?? '';

    const {
        title, isEdit, isLoan, submitting, detailFailed, detailLoading, detailFetching, refusals, mergedInto,
        pickerAccounts, becameTwoAmount,
    } = editor;
    const currencyGroups = useMemo(() => currencyChoiceGroups(editor.currency), [editor.currency]);

    if (becameTwoAmount > 0) {
        return <AccountTwoAmountDone title={title} subtitle={subtitle} count={becameTwoAmount} onClose={onClose} />;
    }

    const closePicker = () => setPicker(null);
    // A pick sets the field and closes the sheet it was made in.
    const picked = (set: (value: string) => void) => (value: string) => { set(value); closePicker(); };
    const reasons: EditorReason[] = detailFailed ? [...refusals, DETAIL_FAILED_TEXT] : refusals;

    return (
        <>
            <EditorSheetFrame
                title={title}
                subtitle={subtitle}
                pending={submitting}
                onClose={onClose}
                bodyLead={detailFailed ? (
                    <div className="flex flex-col gap-2 rounded-md border border-state-danger/40 bg-state-danger-soft p-3">
                        <NoteLine tone="danger">{DETAIL_FAILED_TEXT}</NoteLine>
                        <Button
                            type="button"
                            variant="secondary"
                            size="touch"
                            pending={detailFetching}
                            onClick={editor.retryDetail}
                            className="w-full"
                        >
                            Try again
                        </Button>
                    </div>
                ) : undefined}
                bodySections={(
                    <>
                        <AccountIdentityFields editor={editor} openPicker={setPicker} />
                        <AccountDetailsFields editor={editor} openPicker={setPicker} />
                        {isLoan ? <AccountLoanTermsFields editor={editor} openPicker={setPicker} /> : null}
                    </>
                )}
                footer={(
                    <EditorFooter
                        reasons={reasons}
                        summary={null}
                        saveError={editor.error}
                        leading={mergedInto.length > 0 ? (
                            <MergedIntoList ledgerId={ledgerId} items={mergedInto} />
                        ) : undefined}
                        onCancel={onClose}
                        onSave={editor.handleSave}
                        saveRef={saveRef}
                        saveLabel={isEdit ? 'Save' : 'Create'}
                        savingLabel="Saving…"
                        saveBlocked={detailFailed || refusals.length > 0}
                        // Pending while the details load too, reading Save then.
                        pending={submitting || detailLoading}
                        submittingNow={submitting}
                    />
                )}
                besideSheets={(
                    <>
                        {picker === 'type' ? (
                            <PhoneChoiceSheet
                                title="Type"
                                options={ACCOUNT_TYPES}
                                value={editor.accountType}
                                onPick={picked(editor.setAccountType)}
                                onClose={closePicker}
                            />
                        ) : null}
                        {picker === 'currency' ? (
                            <SearchableChoiceSheet
                                title="Currency"
                                groups={currencyGroups}
                                value={editor.currency}
                                onPick={picked(editor.setCurrency)}
                                onClose={closePicker}
                                searchLabel="Search currencies"
                                placeholder="Search currencies…"
                            />
                        ) : null}
                        {picker === 'tax' ? (
                            <PhoneChoiceSheet
                                title="Tax treatment"
                                options={TAX_TREATMENTS}
                                value={editor.taxStatus}
                                onPick={picked(editor.setTaxStatus)}
                                onClose={closePicker}
                            />
                        ) : null}
                        {categoryPicker(picker, {
                            dividend: ['Dividend category', 'Pick a category…', isDefaultCategoryEligible,
                                editor.dividendCategory, editor.setDividendCategory],
                            fee: ['Fee category', 'Pick a category…', isDefaultCategoryEligible,
                                editor.feeCategory, editor.setFeeCategory],
                            interest: ['Interest category', 'Pick a category…', isInterestCategory,
                                editor.ltInterest, editor.setLtInterest],
                            escrow: ['Escrow account', 'Pick an account…', isEscrowAccount,
                                editor.ltEscrowAcct, editor.setLtEscrowAcct],
                            paysFrom: ['Pays from', 'Pick a bank account…', isPayingAccount,
                                editor.remSource, editor.setRemSource],
                        }, pickerAccounts, picked, closePicker)}
                    </>
                )}
            />
            {/* A sibling of the editor, never inside it: the editor stays open under the question. */}
            {editor.conflictDialog}
        </>
    );
}

type CategoryPick = readonly [
    title: string,
    placeholder: string,
    eligible: (a: AccountSummary) => boolean,
    valueId: string,
    set: (value: string) => void,
];

/** The account-or-category sheet for whichever of the five rows that open it is open. */
function categoryPicker(
    picker: AccountPicker | null,
    picks: Record<'dividend' | 'fee' | 'interest' | 'escrow' | 'paysFrom', CategoryPick>,
    accounts: readonly AccountSummary[],
    picked: (set: (value: string) => void) => (value: string) => void,
    onClose: () => void,
): ReactNode {
    if (picker === null || picker === 'type' || picker === 'currency' || picker === 'tax') return null;
    const [title, placeholder, eligible, valueId, set] = picks[picker];
    return (
        <AccountCategorySheet
            title={title}
            searchPlaceholder={placeholder}
            accounts={accounts}
            isEligible={eligible}
            frequent={null}
            valueId={valueId === '' ? null : valueId}
            onPick={picked(set)}
            onClose={onClose}
        />
    );
}

/** The transactions a refused currency change was merged into, each its own 44px link row. */
function MergedIntoList({ ledgerId, items }: {
    ledgerId: string;
    items: ReturnType<typeof useAccountEditor>['mergedInto'];
}) {
    return (
        <div className="flex flex-col text-[0.8125rem] leading-[1.3] text-state-danger">
            <span>Merged into:</span>
            {items.map((m) => (
                <span key={m.headerId} className="flex min-h-control-44px items-center">
                    <MergedIntoLink ledgerId={ledgerId} item={m} />
                </span>
            ))}
        </div>
    );
}
