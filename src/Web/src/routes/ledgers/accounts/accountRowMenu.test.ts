import { describe, expect, it, vi } from 'vitest';

import type { AccountSummary } from '@/lib/types';

import { accountRowMenu } from './accountRowMenu';

const account = (over: Partial<AccountSummary> = {}): AccountSummary => ({
    id: 'a1', ledgerId: 'ledger-1', parentId: null, name: 'Checking A', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null, version: 7, ...over,
});

const handlers = () => ({
    openRegister: vi.fn(), edit: vi.fn(), deactivate: vi.fn(), reactivate: vi.fn(),
});

describe('accountRowMenu', () => {
    it('offers Open register, Edit… and Deactivate for a live account, in the desktop\'s words', () => {
        const items = accountRowMenu(account(), handlers());
        expect(items.map((i) => [i.id, i.label])).toEqual([
            ['open', 'Open register'], ['edit', 'Edit…'], ['deactivate', 'Deactivate'],
        ]);
    });

    it('offers Reactivate in place of Deactivate for an inactive account', () => {
        const items = accountRowMenu(account({ isActive: false }), handlers());
        expect(items.map((i) => [i.id, i.label])).toEqual([
            ['open', 'Open register'], ['edit', 'Edit…'], ['reactivate', 'Reactivate'],
        ]);
    });

    it('each item calls its handler with the account it was built for, and no other', () => {
        const a = account();
        const h = handlers();
        const items = accountRowMenu(a, h);
        items[0]!.onSelect();
        items[1]!.onSelect();
        items[2]!.onSelect();
        expect(h.openRegister).toHaveBeenCalledExactlyOnceWith(a);
        expect(h.edit).toHaveBeenCalledExactlyOnceWith(a);
        expect(h.deactivate).toHaveBeenCalledExactlyOnceWith(a);
        expect(h.reactivate).not.toHaveBeenCalled();

        const inactive = account({ isActive: false });
        accountRowMenu(inactive, h)[2]!.onSelect();
        expect(h.reactivate).toHaveBeenCalledExactlyOnceWith(inactive);
    });

    it('marks no item disabled or dangerous: the question for Deactivate is the host\'s', () => {
        for (const item of accountRowMenu(account(), handlers())) {
            expect(item.disabled).toBeUndefined();
            expect(item.danger).toBeUndefined();
        }
    });
});
