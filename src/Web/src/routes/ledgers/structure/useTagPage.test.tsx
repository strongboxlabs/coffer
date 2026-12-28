import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { AccountSummary, TagDto, TagTransactionLine } from '@/lib/types';
import { TAG_PAGE_SIZE, TAG_SEARCH_DEBOUNCE_MS, useTagPage } from './useTagPage';
import { LEDGER_ID, testQueryClient } from './structureTestFixtures';

// What one tag's page holds (useTagPage), through the hook the desktop's page and the phone's page both
// read, the server mocked at fetch. Every name is invented.

const TAG_ID = 't1';
const TAG_A: TagDto = { id: TAG_ID, name: 'Tag A', color: null, version: 1, usageCount: 3, transactionCount: 3 };
const TAG_B: TagDto = { id: 't2', name: 'Tag B', color: '#3b82f6', version: 1, usageCount: 0, transactionCount: 0 };

const account = (id: string, name: string, accountType: string): AccountSummary => ({
    id, ledgerId: LEDGER_ID, parentId: null, name, accountType, categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null,
} as AccountSummary);

const line = (n: number): TagTransactionLine => ({
    headerId: `h${n}`, postedAt: '2026-03-05T00:00:00Z', payee: `Payee ${n}`, accountId: 'a1',
    accountName: 'Checking A', counterpartyAccountId: null, counterpartyAccountName: null, amount: -12.34,
    memo: null, status: 'cleared', transactionMemo: null, tags: ['Tag A'], legId: `h${n}-leg`, currencyCode: 'USD',
}) as TagTransactionLine;

const LINES = /\/tags\/t1\/transactions$/;

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch()
        .on('GET', /\/tags$/, () => [TAG_A, TAG_B])
        .on('GET', /\/accounts$/, () => [
            account('a1', 'Checking A', 'bank'), account('c1', 'Category A', 'category')])
        .on('GET', LINES, (call: StubbedCall) => {
            const offset = Number(call.search.get('offset') ?? 0);
            return {
                lines: [line(offset + 1), line(offset + 2)], limit: TAG_PAGE_SIZE, offset,
                hasMore: offset === 0,
            };
        });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function render() {
    const queryClient = testQueryClient();
    const Wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    return { queryClient, ...renderHook(() => useTagPage(LEDGER_ID, TAG_ID), { wrapper: Wrapper }) };
}

const lineCalls = () => stub.callsTo('GET', LINES);

describe('what the page reads', () => {
    it('finds its tag, offers the real accounts only, and reads the first page at the page size', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.lines).toHaveLength(2));
        expect(result.current.tag).toEqual(TAG_A);
        expect(result.current.gone).toBe(false);
        expect(result.current.accountOptions.map((a) => a.id)).toEqual(['a1']);
        expect(lineCalls()).toHaveLength(1);
        expect(lineCalls()[0]!.search.get('limit')).toBe(String(TAG_PAGE_SIZE));
        expect(lineCalls()[0]!.search.get('offset')).toBe('0');
        expect(TAG_PAGE_SIZE).toBe(50);
    });

    it('reads the next page from where the last ended, until there is no more', async () => {
        const { result } = render();
        await waitFor(() => expect(result.current.linesQuery.hasNextPage).toBe(true));
        await act(async () => { await result.current.linesQuery.fetchNextPage(); });
        await waitFor(() => expect(result.current.lines).toHaveLength(4));
        expect(lineCalls()[1]!.search.get('offset')).toBe(String(TAG_PAGE_SIZE));
        expect(result.current.linesQuery.hasNextPage).toBe(false);
    });

    it('says the tag is gone once the tags are read and it is not among them', async () => {
        stub.on('GET', /\/tags$/, () => [TAG_B]);
        const { result } = render();
        await waitFor(() => expect(result.current.gone).toBe(true));
        expect(result.current.tag).toBeUndefined();
        expect(result.current.tagFailed).toBe(false);
    });

    it('says the tag read failed, apart from the tag being gone', async () => {
        stub.on('GET', /\/tags$/, () => new Response('{}', {
            status: 500, headers: { 'Content-Type': 'application/problem+json' } }));
        const { result } = render();
        await waitFor(() => expect(result.current.tagFailed).toBe(true));
        expect(result.current.gone).toBe(false);
    });
});

describe('the filters', () => {
    it('sends a search once the box has rested 300 ms, trimmed, and not once per key', async () => {
        const { result } = render();
        await waitFor(() => expect(lineCalls()).toHaveLength(1));
        expect(TAG_SEARCH_DEBOUNCE_MS).toBe(300);

        vi.useFakeTimers({ shouldAdvanceTime: true });
        act(() => result.current.setSearch('  c'));
        act(() => { vi.advanceTimersByTime(200); });
        act(() => result.current.setSearch('  cafe  '));
        act(() => { vi.advanceTimersByTime(299); });
        expect(result.current.filter.search).toBeUndefined();
        expect(lineCalls()).toHaveLength(1);

        act(() => { vi.advanceTimersByTime(1); });
        expect(result.current.filter.search).toBe('cafe');
        vi.useRealTimers();
        await waitFor(() => expect(lineCalls()).toHaveLength(2));
        expect(lineCalls()[1]!.search.get('search')).toBe('cafe');
        expect(result.current.filtered).toBe(true);
    });

    it('narrows by account and dates at once, and clears all of them together', async () => {
        const { result } = render();
        await waitFor(() => expect(lineCalls()).toHaveLength(1));
        expect(result.current.filtered).toBe(false);

        act(() => result.current.setAccountId('a1'));
        act(() => result.current.setDateFrom('2026-01-01'));
        act(() => result.current.setDateTo('2026-02-01'));
        await waitFor(() => expect(lineCalls().at(-1)!.search.get('date_to')).toBe('2026-02-01'));
        const last = lineCalls().at(-1)!;
        expect(last.search.get('account_id')).toBe('a1');
        expect(last.search.get('date_from')).toBe('2026-01-01');
        expect(last.search.get('date_to')).toBe('2026-02-01');
        expect(result.current.filtered).toBe(true);

        act(() => result.current.clearFilters());
        expect(result.current.search).toBe('');
        expect(result.current.filter).toEqual({
            accountId: undefined, search: undefined, dateFrom: undefined, dateTo: undefined,
        });
        expect(result.current.filtered).toBe(false);
    });
});

describe('what a save refreshes', () => {
    it('refreshes the other tags\' pages but not its own lines, and the home reads', async () => {
        const { queryClient, result } = render();
        await waitFor(() => expect(result.current.lines).toHaveLength(2));
        queryClient.setQueryData(['tag-transactions', LEDGER_ID, 't2', {}], { pages: [], pageParams: [] });
        const spy = vi.spyOn(queryClient, 'invalidateQueries');

        act(() => result.current.onSaved());
        const tagPages = spy.mock.calls
            .map((c) => c[0] as { queryKey: unknown[]; predicate?: (q: { queryKey: unknown[] }) => boolean })
            .find((f) => JSON.stringify(f.queryKey) === JSON.stringify(['tag-transactions', LEDGER_ID]))!;
        expect(tagPages.predicate!({ queryKey: ['tag-transactions', LEDGER_ID, TAG_ID, {}] })).toBe(false);
        expect(tagPages.predicate!({ queryKey: ['tag-transactions', LEDGER_ID, 't2', {}] })).toBe(true);
        const keys = spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown[] }).queryKey));
        expect(keys).toEqual(expect.arrayContaining([
            JSON.stringify(['tags', LEDGER_ID]), JSON.stringify(['register', LEDGER_ID]),
        ]));
        const afterSave = spy.mock.calls.length;

        act(() => result.current.onMergeSaved());
        const mergeKeys = spy.mock.calls.slice(afterSave)
            .map((c) => JSON.stringify((c[0] as { queryKey: unknown[] }).queryKey));
        expect(mergeKeys).toEqual(expect.arrayContaining([
            JSON.stringify(['saved-reports', LEDGER_ID]), JSON.stringify(['report-pins', LEDGER_ID]),
        ]));
    });
});

describe('the flows open over the page', () => {
    it('holds which flow is open and the last merge\'s confirmation', () => {
        const { result } = render();
        expect(result.current.dialog).toBeNull();
        act(() => result.current.setDialog({ kind: 'edit' }));
        expect(result.current.dialog).toEqual({ kind: 'edit' });
        act(() => result.current.setDialog({ kind: 'merge', presetTargetId: 't2' }));
        expect(result.current.dialog).toEqual({ kind: 'merge', presetTargetId: 't2' });
        act(() => result.current.setMergeNotice('Merged.'));
        expect(result.current.mergeNotice).toBe('Merged.');
    });
});
