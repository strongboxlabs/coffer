import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, BankRow } from '@/lib/types';

import { CATEGORY_A, CHECKING_A, bankRow } from './bankRegisterFixtures';
import { useBankRowMenu, type BankRowMenuHandlers, type BankRowMenuTarget } from './useBankRowMenu';
import type { BankRegisterActions } from './useBankRegisterActions';

/**
 * The bank register's row menu as a list of items: which a row offers, in what order, and
 * when one is unavailable and why. Accept is the editor's: offered enabled exactly while the
 * editor's Accept would be, over the boundary matrix (engineering standards 5.2.1: the
 * three currency scales). A category's register authors nothing; a split line offers one item; an
 * investment-owned row is read-only from here. Every name and figure is synthetic.
 */

const account = (over: Partial<AccountSummary> & { id: string }): AccountSummary => ({
    ledgerId: 'ledger-1', parentId: null, name: 'Account', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null, version: 1,
    ...over,
});

const accountsIn = (code: string): AccountSummary[] => [
    account({ id: CHECKING_A, name: 'Checking A', currencyCode: code }),
    account({ id: CATEGORY_A, name: 'Category A', accountType: 'category', categoryKind: 'expense', currencyCode: code }),
];

function setup(over: { isCategory?: boolean; currency?: string | null; accounts?: AccountSummary[] } = {}) {
    const approve = vi.fn();
    const actions = { approveMutation: { mutate: approve } } as unknown as BankRegisterActions;
    const handlers: BankRowMenuHandlers = {
        onEdit: vi.fn(),
        onDuplicate: vi.fn(),
        onCreateReminder: vi.fn(),
        onShowOtherSide: vi.fn(),
        onShowRawData: vi.fn(),
        onDelete: vi.fn(),
    };
    const { result } = renderHook(() => useBankRowMenu({
        accounts: over.accounts ?? accountsIn('USD'),
        isCategory: over.isCategory ?? false,
        currency: over.currency === undefined ? 'USD' : over.currency,
        actions,
        handlers,
    }));
    const items = (menu: BankRowMenuTarget): ContextMenuItem[] => result.current.buildRowMenuItems(menu);
    return { items, approve, handlers };
}

const ids = (items: ContextMenuItem[]) => items.map((i) => i.id);
const byId = (items: ContextMenuItem[], id: string) => items.find((i) => i.id === id)!;

describe('useBankRowMenu', () => {
    it('offers a plain editable row the full list, in order', () => {
        const { items } = setup();
        expect(ids(items({ target: bankRow() }))).toEqual([
            'edit', 'duplicate', 'create-reminder', 'show-other-side', 'raw', 'delete',
        ]);
    });

    it('routes each item to the surface\'s handler with the row', () => {
        const { items, handlers } = setup();
        const target = bankRow();
        const list = items({ target });

        byId(list, 'edit').onSelect();
        byId(list, 'duplicate').onSelect();
        byId(list, 'create-reminder').onSelect();
        byId(list, 'show-other-side').onSelect();
        byId(list, 'raw').onSelect();
        byId(list, 'delete').onSelect();

        expect(handlers.onEdit).toHaveBeenCalledWith(target.headerId);
        expect(handlers.onDuplicate).toHaveBeenCalledWith([target]);
        expect(handlers.onCreateReminder).toHaveBeenCalledWith([target]);
        expect(handlers.onShowOtherSide).toHaveBeenCalledWith(CATEGORY_A, target.headerId);
        expect(handlers.onShowRawData).toHaveBeenCalledWith(target);
        expect(handlers.onDelete).toHaveBeenCalledWith(target);
    });

    it('copies a whole split on Duplicate and Create reminder, not just its canonical leg', () => {
        const { items, handlers } = setup();
        const legs = [
            bankRow({ id: 'a', txnGroupId: 'grp-1', legIndex: 0, amount: -6 }),
            bankRow({ id: 'b', txnGroupId: 'grp-1', legIndex: 1, amount: -4 }),
        ];
        const list = items({ target: legs[0]!, originatingSplit: true, splitLegs: legs });

        byId(list, 'duplicate').onSelect();
        byId(list, 'create-reminder').onSelect();

        expect(handlers.onDuplicate).toHaveBeenCalledWith(legs);
        expect(handlers.onCreateReminder).toHaveBeenCalledWith(legs);
    });

    it('offers a split line one item, Show other side', () => {
        const { items } = setup();
        expect(ids(items({ target: bankRow(), splitLine: true }))).toEqual(['show-other-side']);
    });

    it('offers a category register no authoring: no Duplicate, no Create reminder', () => {
        const { items } = setup({
            isCategory: true,
            currency: null,
            accounts: accountsIn('USD'),
        });
        expect(ids(items({ target: bankRow({ accountId: CATEGORY_A }) })))
            .toEqual(['edit', 'show-other-side', 'raw', 'delete']);
    });

    it('offers a read-only (investment-owned) row Show other side and Show raw data only', () => {
        const { items } = setup();
        expect(ids(items({ target: bankRow({ isReadOnly: true }) })))
            .toEqual(['show-other-side', 'raw']);
    });

    it('disables Show other side on a row with no counterparty account', () => {
        const { items } = setup();
        const list = items({ target: bankRow({ counterpartyAccountId: null }) });
        expect(byId(list, 'show-other-side').disabled).toBe(true);
    });

    describe('Accept', () => {
        it('is not offered on a row that needs no review', () => {
            const { items } = setup();
            expect(ids(items({ target: bankRow({ needsReview: false }) }))).not.toContain('accept');
        });

        it('is not offered on a read-only row, even one flagged for review', () => {
            const { items } = setup();
            expect(ids(items({ target: bankRow({ needsReview: true, isReadOnly: true }) })))
                .not.toContain('accept');
        });

        it.each(Object.entries(SHAPE_CURRENCIES) as [ShapeCurrency, number][])(
            'is enabled for a categorised %s (%i places) row the editor would accept, and approves its header',
            (code, places) => {
                const amount = Number((-(1234.5 + 0.1 + 0.2)).toFixed(places));
                const { items, approve } = setup({ currency: code, accounts: accountsIn(code) });
                const target = bankRow({ needsReview: true, amount, currencyCode: code });
                const accept = byId(items({ target }), 'accept');

                expect(accept.disabled).toBeFalsy();
                accept.onSelect();
                expect(approve).toHaveBeenCalledWith({ headerId: target.headerId });
            },
        );

        it('is shown disabled, with the editor\'s own reasons, while the account is still loading', () => {
            const { items, approve } = setup({ currency: null });
            const accept = byId(items({ target: bankRow({ needsReview: true }) }), 'accept');

            expect(accept.disabled).toBe(true);
            expect(accept.title).toBe('The account is still loading.');
            accept.onSelect();
            expect(approve).not.toHaveBeenCalled();
        });

        it('judges a category register\'s row in the paying account\'s currency, not the register\'s', () => {
            // The register has no currency of its own; the row carries the paying account's.
            const { items } = setup({ isCategory: true, currency: null, accounts: accountsIn('KWD') });
            const target: BankRow = bankRow({
                accountId: CATEGORY_A, needsReview: true, currencyCode: 'KWD', amount: 1.235,
                counterpartyAccountId: CHECKING_A,
            });
            const accept = byId(items({ target }), 'accept');

            // The row's own currency is known, so the "still loading" refusal never applies.
            expect(accept.title).not.toBe('The account is still loading.');
        });
    });
});
