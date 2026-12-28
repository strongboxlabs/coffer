import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';
import type { ReportSpec } from '@/types/report';

import { clearAllFilters } from './reportFilters';
import { amountBound, filterTextPatch, useReportFilterModel, type ReportFilterField } from './useReportFilterModel';

// The report Filter's model (ADR-0104): the reads, the rows and the patch each change
// writes, as the popover and the phone's sheet both take them. Every name is invented.
// The model writes a filter's bound as typed (the field rounds at its own places), so a
// bound is a request parameter here and no money is written.

const SPEC: ReportSpec = { measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding' };

const account = (over: Partial<AccountSummary> & Pick<AccountSummary, 'id' | 'name' | 'accountType'>): AccountSummary => ({
    ledgerId: 'ledger-1', parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false, ...over,
});
const ACCOUNTS: AccountSummary[] = [
    account({ id: 'a-1', name: 'Checking A', accountType: 'checking' }),
    account({ id: 'a-2', name: 'Savings A', accountType: 'savings', isActive: false }),
    account({ id: 'c-1', name: 'Food', accountType: 'category', categoryKind: 'expense' }),
];

let stub: FetchStub;
function mount(
    spec: ReportSpec = SPEC,
    options: { fields?: readonly ReportFilterField[]; accounts?: AccountSummary[] | undefined } = {},
) {
    stub = stubFetch()
        .on('GET', /\/tags$/, [{ id: 't-1', name: 'Tag 1', color: null, version: 1, usageCount: 2 }])
        .on('GET', /\/payees$/, [{ name: 'Payee 1', count: 3, lastUsedAt: '2026-11-01T00:00:00Z' }])
        .on('GET', /\/securities$/, [{ id: 's-1', ticker: 'AAA', name: 'Fund A', isActive: true }]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onChange = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const hook = renderHook(
        (props: { spec: ReportSpec }) => useReportFilterModel({
            ledgerId: 'ledger-1',
            spec: props.spec,
            onChange,
            accounts: 'accounts' in options ? options.accounts : ACCOUNTS,
            fields: options.fields,
        }),
        { wrapper, initialProps: { spec } },
    );
    return { hook, onChange };
}
const lastPatch = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.lastCall![0] as Partial<ReportSpec>;
const keysOf = (patch: unknown) => Object.keys(patch as object);

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('what the filter reads', () => {
    it('reads tags, payees and securities only for a field it shows', async () => {
        mount(SPEC, { fields: ['accounts', 'tags'] });
        await waitFor(() => expect(stub.callsTo('GET', /\/tags$/)).toHaveLength(1));
        expect(stub.callsTo('GET', /\/payees$/)).toHaveLength(0);
        expect(stub.callsTo('GET', /\/securities$/)).toHaveLength(0);
    });

    it('reads securities when the investment reports ask for them', async () => {
        mount(SPEC, { fields: ['accounts', 'securities'] });
        await waitFor(() => expect(stub.callsTo('GET', /\/securities$/)).toHaveLength(1));
        expect(stub.callsTo('GET', /\/tags$/)).toHaveLength(0);
    });

    it('shows the fields it was given, PR 1\'s set when none is', () => {
        const { hook } = mount(SPEC, { fields: ['accounts', 'securities', 'taxTreatments'] });
        expect(hook.result.current.shows('taxTreatments')).toBe(true);
        expect(hook.result.current.shows('payees')).toBe(false);
        const { hook: pr1 } = mount();
        expect(['accounts', 'categories', 'payees', 'tags', 'amount', 'text', 'cleared'].every((f) => pr1.result.current.shows(f as ReportFilterField))).toBe(true);
        expect(pr1.result.current.shows('securities')).toBe(false);
    });
});

describe('the account and category lists', () => {
    it('lists real accounts only, closed ones marked, and leaves them out when asked, unless one is picked', () => {
        const { hook } = mount();
        expect(hook.result.current.accounts.rows.map((r) => [r.label, r.detail])).toEqual([
            ['Checking A', undefined], ['Savings A', 'Closed'],
        ]);
        act(() => hook.result.current.accounts.setShowClosed(false));
        expect(hook.result.current.accounts.rows.map((r) => r.label)).toEqual(['Checking A']);
        hook.rerender({ spec: { ...SPEC, accountIds: ['a-2'] } });
        expect(hook.result.current.accounts.rows.map((r) => r.label)).toEqual(['Checking A', 'Savings A']);
    });

    it('writes the exact list of ticked ids, and none for an empty list', () => {
        const { hook, onChange } = mount();
        act(() => hook.result.current.accounts.select(['a-1', 'a-2']));
        expect(lastPatch(onChange)).toEqual({ accountIds: ['a-1', 'a-2'] });
        act(() => hook.result.current.accounts.select([]));
        expect(keysOf(lastPatch(onChange))).toContain('accountIds');
        expect(lastPatch(onChange).accountIds).toBeUndefined();
        act(() => hook.result.current.categories.select(['c-1']));
        expect(lastPatch(onChange)).toEqual({ categoryIds: ['c-1'] });
    });

    it('takes one pill off and keeps the rest', () => {
        const { hook, onChange } = mount({ ...SPEC, accountIds: ['a-1', 'a-2'] });
        act(() => hook.result.current.accounts.removePill('a-1'));
        expect(lastPatch(onChange)).toEqual({ accountIds: ['a-2'] });
        hook.rerender({ spec: { ...SPEC, accountIds: ['a-2'] } });
        act(() => hook.result.current.accounts.removePill('a-2'));
        expect(lastPatch(onChange).accountIds).toBeUndefined();
    });

    it('names a pill by its category path, "…" before the accounts are read, and "(no longer exists)" after', () => {
        const unread = mount({ ...SPEC, categoryIds: ['c-1'] }, { accounts: undefined });
        expect(unread.hook.result.current.categories.pills).toEqual([{ key: 'c-1', name: '…' }]);
        expect(unread.hook.result.current.categories.emptyText).toBe('Loading…');
        const read = mount({ ...SPEC, categoryIds: ['c-1', 'c-gone'] });
        expect(read.hook.result.current.categories.pills).toEqual([
            { key: 'c-1', name: 'Food' }, { key: 'c-gone', name: '(no longer exists)' },
        ]);
        expect(read.hook.result.current.categories.emptyText).toBe('No matches');
    });
});

describe('payees and tags', () => {
    it('mixes the "(no payee)" row with the payees\' names, each row\'s id holding the name', async () => {
        const { hook, onChange } = mount();
        await waitFor(() => expect(hook.result.current.payees.rows.length).toBe(2));
        expect(hook.result.current.payees.rows.map((r) => [r.id, r.label])).toEqual([
            ['none', '(no payee)'], ['p:Payee 1', 'Payee 1'],
        ]);
        act(() => hook.result.current.payees.select(['none', 'p:Payee 1']));
        expect(lastPatch(onChange)).toEqual({ payees: ['Payee 1'], noPayee: true });
        act(() => hook.result.current.payees.select(['p:Payee 1']));
        expect(keysOf(lastPatch(onChange))).toContain('noPayee');
        expect(lastPatch(onChange).noPayee).toBeUndefined();
        act(() => hook.result.current.payees.select([]));
        expect(lastPatch(onChange).payees).toBeUndefined();
    });

    it('keeps a payee spelled like the "(no payee)" row apart from it', () => {
        const { hook, onChange } = mount({ ...SPEC, payees: ['(no payee)'] });
        expect(hook.result.current.payees.selected).toEqual(['p:(no payee)']);
        act(() => hook.result.current.payees.select(['p:(no payee)', 'p:Payee 1']));
        expect(lastPatch(onChange)).toEqual({ payees: ['(no payee)', 'Payee 1'], noPayee: undefined });
    });

    it('names the payee pills and takes the "(no payee)" pill off alone', () => {
        const { hook, onChange } = mount({ ...SPEC, payees: ['Payee 1'], noPayee: true });
        expect(hook.result.current.payees.pills).toEqual([{ key: 'p:Payee 1', name: 'Payee 1' }, { key: 'none', name: '(no payee)' }]);
        act(() => hook.result.current.payees.removePill('none'));
        expect(lastPatch(onChange)).toEqual({ noPayee: undefined });
        act(() => hook.result.current.payees.removePill('p:Payee 1'));
        expect(lastPatch(onChange).payees).toBeUndefined();
    });

    it('mixes the "Untagged" row with the tags\' ids', async () => {
        const { hook, onChange } = mount();
        await waitFor(() => expect(hook.result.current.tags.rows.length).toBe(2));
        expect(hook.result.current.tags.rows.map((r) => [r.id, r.label])).toEqual([['__untagged__', 'Untagged'], ['t-1', 'Tag 1']]);
        act(() => hook.result.current.tags.select(['__untagged__', 't-1']));
        expect(lastPatch(onChange)).toEqual({ tagIds: ['t-1'], untagged: true });
        act(() => hook.result.current.tags.select(['t-1']));
        expect(lastPatch(onChange).untagged).toBeUndefined();
    });

    it('names a tag pill once the tags are read and takes Untagged off alone', async () => {
        const { hook, onChange } = mount({ ...SPEC, tagIds: ['t-1', 't-gone'], untagged: true });
        expect(hook.result.current.tags.pills.map((p) => p.name)).toEqual(['…', '…', 'Untagged']);
        await waitFor(() => expect(hook.result.current.tags.pills.map((p) => p.name)).toEqual(['Tag 1', '(no longer exists)', 'Untagged']));
        act(() => hook.result.current.tags.removePill('__untagged__'));
        expect(lastPatch(onChange)).toEqual({ untagged: undefined });
        act(() => hook.result.current.tags.removePill('t-1'));
        expect(lastPatch(onChange)).toEqual({ tagIds: ['t-gone'] });
    });
});

describe('tax treatments', () => {
    it('ticks in the list\'s order whatever order they were picked in', () => {
        const { hook, onChange } = mount({ ...SPEC, taxTreatments: ['TaxFree'] });
        act(() => hook.result.current.taxTreatments.set('Taxable', true));
        expect(lastPatch(onChange)).toEqual({ taxTreatments: ['Taxable', 'TaxFree'] });
    });

    it('makes the last one off no filter, never an empty list that matches nothing', () => {
        const { hook, onChange } = mount({ ...SPEC, taxTreatments: ['Taxable'] });
        act(() => hook.result.current.taxTreatments.set('Taxable', false));
        expect(keysOf(lastPatch(onChange))).toContain('taxTreatments');
        expect(lastPatch(onChange).taxTreatments).toBeUndefined();
    });

    it('selects all five, and clears to none', () => {
        const { hook, onChange } = mount();
        act(() => hook.result.current.taxTreatments.selectAll());
        expect(lastPatch(onChange)).toEqual({ taxTreatments: ['Taxable', 'TaxDeferred', 'TaxFree', 'Other', 'NotSet'] });
        act(() => hook.result.current.taxTreatments.clear());
        expect(lastPatch(onChange).taxTreatments).toBeUndefined();
    });
});

describe('amount, text and cleared', () => {
    it.each([
        ['12.34', 12.34], ['-12.34', 12.34], ['1234.5', 1234.5], ['12.345', 12.345], ['1.005', 1.005], ['0', 0],
        ['', undefined], ['   ', undefined], ['abc', undefined],
    ])('reads a typed bound %j as %j: a magnitude, or none for an empty or unreadable field', (text, bound) => {
        expect(amountBound(text)).toBe(bound);
    });

    it('writes each bound and shows the spec\'s, empty when none', () => {
        const { hook, onChange } = mount({ ...SPEC, minAmount: 12.34 });
        expect(hook.result.current.amount).toMatchObject({ min: 12.34, max: '' });
        act(() => hook.result.current.amount.setMax('99.99'));
        expect(lastPatch(onChange)).toEqual({ maxAmount: 99.99 });
        act(() => hook.result.current.amount.setMin(''));
        expect(keysOf(lastPatch(onChange))).toContain('minAmount');
        expect(lastPatch(onChange).minAmount).toBeUndefined();
    });

    it('trims typed text and writes none for only spaces', () => {
        expect(filterTextPatch('  Payee 1  ')).toEqual({ text: 'Payee 1' });
        expect(keysOf(filterTextPatch('   '))).toEqual(['text']);
        expect(filterTextPatch('   ').text).toBeUndefined();
        const { hook } = mount();
        expect(hook.result.current.textPatch).toBe(filterTextPatch);
    });

    it('reads Cleared as All when absent and writes All as absent', () => {
        const { hook, onChange } = mount();
        expect(hook.result.current.cleared.value).toBe('All');
        act(() => hook.result.current.cleared.set('NotCleared'));
        expect(lastPatch(onChange)).toEqual({ cleared: 'NotCleared' });
        act(() => hook.result.current.cleared.set('All'));
        expect(lastPatch(onChange)).toEqual({ cleared: undefined });
    });
});

describe('how many filters are on', () => {
    it('counts the filters, not their values, and clears every one without touching the rest', () => {
        const spec: ReportSpec = { ...SPEC, accountIds: ['a-1', 'a-2'], payees: ['Payee 1'], noPayee: true, cleared: 'Cleared' };
        const { hook, onChange } = mount(spec);
        expect(hook.result.current.count).toBe(3);
        act(() => hook.result.current.clearAll());
        expect(lastPatch(onChange)).toEqual(clearAllFilters());
        expect(keysOf(lastPatch(onChange))).not.toContain('measure');
        expect(keysOf(lastPatch(onChange))).toEqual(expect.arrayContaining(['accountIds', 'payees', 'noPayee', 'cleared']));
    });
});
