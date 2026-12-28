import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { stubFetch } from '@/lib/annotations/fetchStub';

import { REPORT_LEDGER, mountReportHook } from './reportHookTestKit';
import { searchAfterPatch, useReportSpec } from './useReportSpec';

// The hook every report view's controls write through: the spec read from the URL, and a
// change that replaces the history entry (Back leaves the report). The URL read by the app's
// own router, mocked at nothing: no request is made. Every name is invented.

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('searchAfterPatch', () => {
    it('merges a change into the URL as the aggregation always did, and writes no marker', () => {
        const next = searchAfterPatch({ saved: 'rep-1', name: 'Report A' }, undefined, { measure: 'Income' });

        expect(next).toEqual({ saved: 'rep-1', name: 'Report A', measure: 'Income' });
        expect('kind' in next).toBe(false);
    });

    it('writes the kind\'s marker with the change, as each kind\'s view did', () => {
        expect(searchAfterPatch({ view: 'table' }, 'net-worth', { view: 'chart' })).toEqual({ kind: 'net-worth', view: 'chart' });
        expect(searchAfterPatch({}, 'balances', { grouping: 'Folder' })).toEqual({ kind: 'balances', grouping: 'Folder' });
    });

    it('lets an unsaved Transactions report\'s name go with a change to which lines it lists', () => {
        const next = searchAfterPatch({ name: 'Category A · 2026-Q3', kind: 'transactions' }, 'transactions', { accountIds: ['acct-a'] });

        expect(next.name).toBeUndefined();
        expect(next.accountIds).toEqual(['acct-a']);
        expect(next.kind).toBe('transactions');
    });

    it('keeps that name for a sort, which lists the same lines, and for a saved report, which keeps its own', () => {
        expect(searchAfterPatch({ name: 'Category A · 2026-Q3' }, 'transactions', { sortBy: 'Amount', sortDir: 'asc' }).name)
            .toBe('Category A · 2026-Q3');
        expect(searchAfterPatch({ name: 'Report A', saved: 'rep-1' }, 'transactions', { accountIds: ['acct-a'] }).name)
            .toBe('Report A');
    });
});

describe('useReportSpec', () => {
    it('reads the aggregation\'s spec with its defaults filled, and names the report as the URL does or by its default', async () => {
        stubFetch();
        const mounted = await mountReportHook(() => useReportSpec(undefined, 'Income and Expenses'));

        const state = mounted.current();
        expect(state.ledgerId).toBe(REPORT_LEDGER);
        expect(state.spec).toMatchObject({ measure: 'Spending', groupBy: 'Category', bucket: 'Month', view: 'table' });
        expect(state.spec.kind).toBeUndefined();
        expect(state.title).toBe('Income and Expenses');
    });

    it('takes the title from the URL\'s name', async () => {
        stubFetch();
        const mounted = await mountReportHook(() => useReportSpec(undefined, 'Income and Expenses'), { search: 'name=Report%20A' });

        expect(mounted.current().title).toBe('Report A');
    });

    it('reads the Transactions report\'s spec as its own, whatever marker the URL carries', async () => {
        stubFetch();
        const mounted = await mountReportHook(() => useReportSpec('transactions', 'Transactions'), { search: 'kinds=Transfer' });

        expect(mounted.current().spec.kind).toBe('transactions');
        expect(mounted.current().spec.kinds).toEqual(['Transfer']);
    });

    it('reads a kind with a spec of its own as that kind\'s spec', async () => {
        stubFetch();
        const mounted = await mountReportHook(() => useReportSpec('balances', 'Account balances'), { search: 'kind=balances&grouping=Folder' });

        expect(mounted.current().spec).toMatchObject({ kind: 'balances', grouping: 'Folder', asOf: 'Today' });
    });

    it('replaces the history entry with the change, keeping the rest of the URL', async () => {
        stubFetch();
        const mounted = await mountReportHook(() => useReportSpec(undefined, 'Income and Expenses'), { search: 'saved=rep-1&name=Report%20A' });
        const before = mounted.historyLength();

        act(() => mounted.current().patch({ measure: 'Income' }));

        await waitFor(() => expect(mounted.location().search.measure).toBe('Income'));
        expect(mounted.location().search.saved).toBe('rep-1');
        expect(mounted.location().search.name).toBe('Report A');
        expect(mounted.location().pathname).toBe(`/ledgers/${REPORT_LEDGER}/reports/view`);
        expect(mounted.historyLength()).toBe(before);
    });

    it('replaces the whole search when asked to, as Revert and Save land on a saved report', async () => {
        stubFetch();
        const mounted = await mountReportHook(() => useReportSpec(undefined, 'Income and Expenses'), { search: 'groupBy=Payee&accountIds=acct-a' });

        act(() => mounted.current().replaceSearch({ saved: 'rep-2', name: 'Report B' }));

        await waitFor(() => expect(mounted.location().search.saved).toBe('rep-2'));
        expect(mounted.location().search.groupBy).toBeUndefined();
        expect(mounted.location().search.accountIds).toBeUndefined();
    });
});
