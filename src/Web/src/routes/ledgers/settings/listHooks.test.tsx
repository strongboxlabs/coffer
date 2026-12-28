import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { AccountSummary, CategoryNode, TagDto } from '@/lib/types';
import { LEDGER_ID, testQueryClient } from '../structure/structureTestFixtures';
import { useCategoriesList } from './useCategoriesList';
import { useTagsList } from './useTagsList';

// The read models of the Categories and Tags lists (useCategoriesList, useTagsList), which the desktop's
// panels and the phone's lists share, the server mocked at fetch. Every name is invented.

function category(over: Partial<CategoryNode> & { id: string; name: string }): CategoryNode {
    return {
        parentId: null, isSystem: false, isActive: true, categoryKind: 'expense', version: 1,
        transactionCount: 0, childCount: 0, total: 0, ...over,
    } as CategoryNode;
}

const CATEGORIES = [
    category({ id: 'c1', name: 'Expense A', childCount: 1 }),
    category({ id: 'c2', name: 'Expense A1', parentId: 'c1' }),
    category({ id: 'c3', name: 'Expense B' }),
    category({ id: 'c4', name: 'Income A', categoryKind: 'income' }),
    category({ id: 'c5', name: 'Hidden A', isActive: false }),
];
const accountsOf = (nodes: CategoryNode[]): AccountSummary[] => nodes.map((c) => ({
    id: c.id, ledgerId: LEDGER_ID, parentId: c.parentId, name: c.name, accountType: 'category',
    categoryKind: c.categoryKind, currencyCode: 'USD', isActive: c.isActive, isSystem: c.isSystem,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false,
    institutionName: null, version: c.version,
} as AccountSummary));

let stub: FetchStub;
beforeEach(() => { stub = stubFetch(); });
afterEach(() => { vi.unstubAllGlobals(); });

function wrapperOf() {
    const queryClient = testQueryClient();
    return ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
}

describe('useCategoriesList', () => {
    beforeEach(() => {
        stub
            .on('GET', /\/categories$/, (call: StubbedCall) => ({
                categories: call.search.get('includeInactive') === 'true'
                    ? CATEGORIES : CATEGORIES.filter((c) => c.isActive),
                currencyCode: 'JPY',
            }))
            .on('GET', /\/accounts$/, () => accountsOf(CATEGORIES.filter((c) => c.isActive)));
    });

    it('reads the active categories, the ledger\'s accounts and the reporting currency', async () => {
        const { result } = renderHook(() => useCategoriesList(LEDGER_ID), { wrapper: wrapperOf() });
        expect(result.current.loading).toBe(true);
        expect(result.current.ledgerCurrency).toBeNull();
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.categories.map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
        expect(result.current.ledgerCurrency).toEqual({ code: 'JPY' });
        await waitFor(() => expect(result.current.accounts).toHaveLength(4));
        expect(result.current.visible).toBeNull();
        expect(result.current.shown).toEqual(result.current.categories);
    });

    it('reads the inactive ones too when asked, keeping the rows drawn meanwhile', async () => {
        const { result } = renderHook(() => useCategoriesList(LEDGER_ID), { wrapper: wrapperOf() });
        await waitFor(() => expect(result.current.loading).toBe(false));
        act(() => result.current.setShowInactive(true));
        // The rows already drawn stay while the new read lands: the list does not blink to a skeleton.
        expect(result.current.loading).toBe(false);
        expect(result.current.categories).toHaveLength(4);
        await waitFor(() => expect(result.current.categories).toHaveLength(5));
    });

    it('keeps what a search matches and the ancestors of each match, and the drawn order follows the kinds', async () => {
        const { result } = renderHook(() => useCategoriesList(LEDGER_ID), { wrapper: wrapperOf() });
        await waitFor(() => expect(result.current.loading).toBe(false));
        // Income first, then expense, then adjustment: each kind's tree in turn.
        expect(result.current.drawnOrder).toEqual(['c4', 'c1', 'c2', 'c3']);

        act(() => result.current.setQuery('  a1 '));
        expect([...result.current.visible!].sort()).toEqual(['c1', 'c2']);
        expect(result.current.shown.map((c) => c.id)).toEqual(['c1', 'c2']);
        expect(result.current.drawnOrder).toEqual(['c1', 'c2']);

        act(() => result.current.setQuery('zzz'));
        expect(result.current.shown).toEqual([]);
        expect(result.current.categories).toHaveLength(4);
    });

    it('names a category by its full path, and by its own name when the accounts read has no path', async () => {
        const { result } = renderHook(() => useCategoriesList(LEDGER_ID), { wrapper: wrapperOf() });
        await waitFor(() => expect(result.current.accounts).toHaveLength(4));
        const child = CATEGORIES[1]!;
        expect(result.current.pathOf(child)).toBe('Expense A/Expense A1');
        expect(result.current.pathOf(CATEGORIES[4]!)).toBe('Hidden A');
    });

    it('reports a failed read', async () => {
        stub.on('GET', /\/categories$/, () => new Response('{}', {
            status: 500, headers: { 'Content-Type': 'application/problem+json' } }));
        const { result } = renderHook(() => useCategoriesList(LEDGER_ID), { wrapper: wrapperOf() });
        await waitFor(() => expect(result.current.failed).toBe(true));
        expect(result.current.loading).toBe(false);
    });
});

describe('useTagsList', () => {
    const tag = (id: string, name: string, usageCount: number): TagDto => ({
        id, name, color: null, version: 1, usageCount, transactionCount: usageCount,
    });
    const TAGS = [tag('t1', 'Tag A', 2), tag('t2', 'Tag B', 0), tag('t3', 'Other C', 0)];

    it('reads the tags, counts the unused, and narrows by search', async () => {
        stub.on('GET', /\/tags$/, () => TAGS);
        const { result } = renderHook(() => useTagsList(LEDGER_ID), { wrapper: wrapperOf() });
        expect(result.current.loading).toBe(true);
        await waitFor(() => expect(result.current.loading).toBe(false));
        expect(result.current.tags).toEqual(TAGS);
        expect(result.current.unusedCount).toBe(2);
        expect(result.current.shown).toEqual(TAGS);

        act(() => result.current.setQuery(' tag '));
        expect(result.current.shown.map((t) => t.id)).toEqual(['t1', 't2']);
        expect(result.current.tags).toHaveLength(3);
        expect(result.current.unusedCount).toBe(2);
    });

    it('reports a failed read', async () => {
        stub.on('GET', /\/tags$/, () => new Response('{}', {
            status: 500, headers: { 'Content-Type': 'application/problem+json' } }));
        const { result } = renderHook(() => useTagsList(LEDGER_ID), { wrapper: wrapperOf() });
        await waitFor(() => expect(result.current.failed).toBe(true));
    });
});
