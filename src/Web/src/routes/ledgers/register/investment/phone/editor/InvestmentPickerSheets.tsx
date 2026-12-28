import { useCallback } from 'react';

import type { AccountSummary } from '@/lib/types';

import {
    CATEGORY_PLACEHOLDER, FEE_CATEGORY_PLACEHOLDER, isCategoryEligible, isTransferEligible, transferPlaceholder,
} from '../../../../investment-edit/fields/pickerEligibility';
import { AccountCategorySheet } from './AccountCategorySheet';
import { ActionSheet } from './ActionSheet';
import { AddSecuritySheet } from './AddSecuritySheet';
import { SecuritySheet } from './SecuritySheet';
import { TagsSheet } from './TagsSheet';
import type { InvestmentSheetModel } from './useInvestmentSheetModel';

/**
 * The sheets the investment form's pickers open, drawn beside the editor and not inside it
 * (EditorSheetFrame's `besideSheets`), each over the same hook state the desktop's popovers
 * set: a pick sets the draft and closes the sheet. Add security opens over the Security sheet,
 * so Back closes it first and leaves the Security sheet as it was; once the security is made,
 * both close and it is the one picked.
 */
export function InvestmentPickerSheets({
    model, ledgerId,
}: {
    model: InvestmentSheetModel;
    ledgerId: string;
}) {
    const { editor, picking, setPicking: onPicking } = model;
    const { draft, accounts, frequent } = editor;
    const close = () => onPicking(null);
    const isTransferShares = editor.action === 'transfer_shares';
    const isTransfer = useCallback(
        (a: AccountSummary) => isTransferEligible(a, {
            brokerageAccountId: editor.brokerageId,
            restrictToInvestment: isTransferShares,
        }),
        [editor.brokerageId, isTransferShares],
    );
    return (
        <>
            {picking === 'action' ? (
                <ActionSheet action={draft.action} onPick={editor.pickAction} onClose={close} />
            ) : null}
            {picking === 'security' ? (
                <SecuritySheet
                    securities={editor.securities}
                    holdingsSecurityIds={editor.holdingsSecurityIds}
                    valueId={draft.securityId}
                    onPick={(id) => { editor.setSecurityId(id); close(); }}
                    onCreate={editor.createSecurity.open}
                    onClose={close}
                />
            ) : null}
            {picking === 'category' ? (
                <AccountCategorySheet
                    title="Category"
                    searchPlaceholder={CATEGORY_PLACEHOLDER}
                    accounts={accounts}
                    isEligible={isCategoryEligible}
                    frequent={frequent}
                    valueId={draft.categoryAccountId}
                    onPick={(id) => { editor.setCategoryAccountId(id); close(); }}
                    onClose={close}
                />
            ) : null}
            {picking === 'transfer' ? (
                <AccountCategorySheet
                    title={isTransferShares ? 'Transfer shares to' : 'Transfer to / from'}
                    searchPlaceholder={transferPlaceholder(isTransferShares)}
                    accounts={accounts}
                    isEligible={isTransfer}
                    frequent={frequent}
                    valueId={draft.transferAccountId}
                    onPick={(id) => { editor.setTransferAccountId(id); close(); }}
                    onClose={close}
                />
            ) : null}
            {picking === 'fee' ? (
                <AccountCategorySheet
                    title="Fee category"
                    searchPlaceholder={FEE_CATEGORY_PLACEHOLDER}
                    accounts={accounts}
                    isEligible={isCategoryEligible}
                    frequent={frequent}
                    valueId={draft.feeAccountId}
                    onPick={(id) => { editor.setFeeAccountId(id); close(); }}
                    onClose={close}
                />
            ) : null}
            {picking === 'tags' ? (
                <TagsSheet
                    tags={draft.tags}
                    allTags={editor.allTags}
                    placeholderTags={editor.notes.inherited?.tags}
                    maxCount={editor.tagCeiling}
                    onChange={editor.setTags}
                    onClose={close}
                />
            ) : null}
            {editor.createSecurity.isOpen && editor.createSecurity.prefill !== null ? (
                <AddSecuritySheet
                    ledgerId={ledgerId}
                    initialTicker={editor.createSecurity.prefill.initialTicker}
                    initialName={editor.createSecurity.prefill.initialName}
                    onClose={editor.createSecurity.close}
                    onCreated={(id) => { editor.createSecurity.created(id); close(); }}
                />
            ) : null}
        </>
    );
}
