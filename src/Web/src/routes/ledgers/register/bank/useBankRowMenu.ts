import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import type { RegisterEntryOf } from '@/lib/splitCollapse';
import type { AccountSummary, BankRow } from '@/lib/types';

import { bankAccept } from '../../bank-edit/acceptGate';
import { buildBankRowMenuItems } from './bankRowMenu';
import type { BankRegisterActions } from './useBankRegisterActions';

/** The row a row menu is opened on, and what kind of row it is. */
export interface BankRowMenuTarget {
    target: BankRow;
    /** Opened on a multi-leg split parent on the account that owns the split: the menu
     *  offers the editable-origin actions, not the read-only counter-side set. */
    originatingSplit?: boolean;
    /** All legs of the split, when opened on a split parent: so Duplicate and Create
     *  reminder can copy the whole split (every posting), not just the canonical leg. */
    splitLegs?: readonly BankRow[];
    /** Opened on one expanded line of a split this account owns: the menu offers only
     *  Show other side. */
    splitLine?: boolean;
}

/** What choosing an item does to the surface that shows the menu. */
export interface BankRowMenuHandlers {
    onEdit: (headerId: string) => void;
    /** Open the new-transaction editor seeded with a copy of these rows (a split's lines, or the one row). */
    onDuplicate: (rows: readonly BankRow[]) => void;
    /** Open the reminder editor seeded from these rows. */
    onCreateReminder: (rows: readonly BankRow[]) => void;
    /** Go to the counterparty's register, focused on the row. */
    onShowOtherSide: (counterpartyAccountId: string, headerId: string) => void;
    onShowRawData: (target: BankRow) => void;
    onDelete: (target: BankRow) => void;
}

export interface UseBankRowMenuArgs {
    accounts: readonly AccountSummary[] | undefined;
    /** This register is a CATEGORY's: nothing in its menu may open the new-transaction editor. */
    isCategory: boolean;
    /** The account's currency; null until the account list has the account. */
    currency: string | null;
    actions: Pick<BankRegisterActions, 'approveMutation'>;
    handlers: BankRowMenuHandlers;
}

/**
 * The bank register's row menu, as the items every surface shows (the desktop's context
 * menu, any sheet that lists the same rows): which items a row offers, in what order, and
 * when each is unavailable and why (`buildBankRowMenuItems`), with the gates this register
 * adds: Accept is the editor's, offered only while the editor's Accept would be enabled for
 * the row as it opens (a split by all its lines, a plain row by itself, on a category in
 * the paying account's currency), and a category's register authors nothing. The items
 * carry the gates, so a viewer's filter (`rowActionsFor`) and a surface's own rendering sit
 * on top of one list.
 */
export function useBankRowMenu({
    accounts,
    isCategory,
    currency,
    actions,
    handlers,
}: UseBankRowMenuArgs) {
    function buildRowMenuItems(menu: BankRowMenuTarget): ContextMenuItem[] {
        const { target, splitLegs } = menu;
        return buildBankRowMenuItems(target, {
            onApprove: (headerId) => actions.approveMutation.mutate({ headerId }),
            // Accept is offered only while the editor's Accept would be enabled for the
            // row as it opens: a split by all its lines, a plain row by itself.
            acceptBlockedReasons: (row) => {
                const entry: RegisterEntryOf<BankRow> = splitLegs
                    ? { kind: 'group', txn: null, groupId: row.txnGroupId ?? row.headerId, legs: [...splitLegs] }
                    : { kind: 'txn', txn: row, groupId: null, legs: null };
                const rowCurrency = isCategory ? row.currencyCode : currency;
                if (rowCurrency === null) return ['The account is still loading.'];
                const verdict = bankAccept(entry, accounts ?? [], rowCurrency);
                return verdict.eligible ? null : verdict.reasons;
            },
            onEdit: (row) => handlers.onEdit(row.headerId),
            // Duplicate: a split parent carries all its legs (every posting), a single row
            // carries just itself, and posted_at defaults to today in the form's own
            // derivation. Create reminder reuses the same row->prefill mapping, but routes
            // it to the reminder editor (with a blank schedule) instead.
            onDuplicate: (row) => handlers.onDuplicate(splitLegs ?? [row]),
            onCreateReminder: (row) => handlers.onCreateReminder(splitLegs ?? [row]),
            onShowOtherSide: handlers.onShowOtherSide,
            onRequestDelete: handlers.onDelete,
            onShowRawData: handlers.onShowRawData,
        }, {
            originatingSplit: menu.originatingSplit,
            splitLine: menu.splitLine,
            noAuthoring: isCategory,
        });
    }

    return { buildRowMenuItems };
}
