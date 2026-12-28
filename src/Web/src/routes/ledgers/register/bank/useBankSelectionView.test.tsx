import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { RegisterFilterArgs } from '@/lib/api/register';
import type { DisplayRow } from '@/lib/splitCollapse';
import type { BankRow, SelectionSummary } from '@/lib/types';

import { useRegisterSelectionView } from '../investment/useRegisterSelectionView';
import { BANK_BULK_DELETE_TITLE, BANK_BULK_REFUSALS, bankBulkDeleteTitle } from '../shell/bulkRefusals';
import { CHECKING_A, bankRow, groupEntry, txnEntry } from './bankRegisterFixtures';
import { BANK_SELECTION_RULES, bankDisplayRows, narrowToBankEntries } from './bankRegisterModel';

/**
 * The bank register's selection and what its bulk bar shows of it, over the shared
 * `useRegisterSelectionView` with the bank's rules: which explicit selections include a
 * read-only row (a plain row only; a split's parent is not probed), the Delete title, and
 * the Σ the server summed, handed to the bar unchanged in the summary's currency over the
 * boundary matrix (engineering standards 5.2.1: the three currency scales, and the
 * production shape of an inexact float sum). Mocked at `fetch`. Every name and figure is
 * synthetic.
 */

const LEDGER = 'led-1';
const H1 = '00000000-0000-0000-0000-000000000b01';
const H2 = '00000000-0000-0000-0000-000000000b02';
const H3 = '00000000-0000-0000-0000-000000000b03';

const row = (headerId: string, over: Partial<BankRow> = {}): BankRow =>
    bankRow({ headerId, id: `leg-${headerId.slice(-3)}`, ...over });

const rowsOf = (...rows: BankRow[]): DisplayRow<BankRow>[] =>
    bankDisplayRows(narrowToBankEntries(rows.map(txnEntry)), new Set());

const summary = (over: Partial<SelectionSummary> = {}): SelectionSummary => ({
    count: 2, totalCount: 2, readOnlyCount: 0, sumOnAccount: -20, currencyCode: 'USD', ...over,
});

let stub: FetchStub;

interface Props {
    displayRows: readonly DisplayRow<BankRow>[];
    filter?: RegisterFilterArgs;
    currency?: string | null;
}

const NO_FILTER: RegisterFilterArgs = {};

function setup(initial: Props, answer: SelectionSummary = summary()) {
    stub = stubFetch();
    stub.on('POST', /\/transactions\/selection-summary$/, answer);
    return renderHook((props: Props) => useRegisterSelectionView<BankRow>({
        ledgerId: LEDGER,
        accountId: CHECKING_A,
        statusFilter: 'all',
        filter: props.filter ?? NO_FILTER,
        displayRows: props.displayRows,
        currency: props.currency === undefined ? 'USD' : props.currency,
        rules: BANK_SELECTION_RULES,
    }), { initialProps: initial });
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('the bank register\'s selection view', () => {
    it('lists the selectable headers in display order and states the header checkbox', () => {
        const { result } = setup({ displayRows: rowsOf(row(H1), row(H2), row(H3)) });
        expect(result.current.headerIdsInOrder).toEqual([H1, H2, H3]);
        expect(result.current.allVisibleSelected).toBe(false);

        act(() => result.current.selection.toggleId(H1));
        expect(result.current.someVisibleSelected).toBe(true);

        act(() => result.current.selection.toggleId(H2));
        act(() => result.current.selection.toggleId(H3));
        expect(result.current.allVisibleSelected).toBe(true);
        expect(result.current.someVisibleSelected).toBe(false);
    });

    it('counts a split once, by its header, and selects the group through its canonical leg', () => {
        const legs = [row(H1, { id: 'g1-a', txnGroupId: 'grp-1', legIndex: 0 }),
            row(H1, { id: 'g1-b', txnGroupId: 'grp-1', legIndex: 1 })];
        const rows = bankDisplayRows(
            narrowToBankEntries([groupEntry('grp-1', legs), txnEntry(row(H2))]), new Set());
        const { result } = setup({ displayRows: rows });
        expect(result.current.headerIdsInOrder).toEqual([H1, H2]);
    });

    it.each(Object.entries(SHAPE_CURRENCIES) as [ShapeCurrency, number][])(
        'hands the bar the Σ the server summed for %s (%i places), unchanged, in the summary\'s currency',
        async (code, places) => {
            // The production shapes round at the destination's scale; the bar prints what the server summed and never re-adds the rows.
            const total = Number((-(0.1 + 0.2 + 1234.5)).toFixed(places));
            const { result } = setup(
                { displayRows: rowsOf(row(H1, { currencyCode: code })), currency: code },
                summary({ count: 1, totalCount: 1, sumOnAccount: total, currencyCode: code }),
            );

            act(() => result.current.selection.toggleId(H1));
            await waitFor(() => expect(result.current.selection.summary).not.toBeNull());

            expect(result.current.selectedSum).toBe(total);
            expect(result.current.selectedSumCurrency).toBe(code);
        },
    );

    it('has no Σ currency until the account\'s currency is known', () => {
        const { result } = setup({ displayRows: rowsOf(row(H1)), currency: null });
        expect(result.current.selectedSumCurrency).toBeNull();
    });

    it('refuses a bulk write over an explicit selection that includes a read-only row, and says why', () => {
        const rows = rowsOf(row(H1), row(H2, { isReadOnly: true }));
        const { result } = setup({ displayRows: rows });
        expect(result.current.selectionHasReadOnly).toBe(false);
        expect(result.current.bulkDeleteDisabledTitle).toBe(BANK_BULK_DELETE_TITLE);

        act(() => result.current.selection.toggleId(H1));
        expect(result.current.selectionHasReadOnly).toBe(false);

        act(() => result.current.selection.toggleId(H2));
        expect(result.current.selectionHasReadOnly).toBe(true);
        expect(result.current.bulkDeleteDisabled).toBe(true);
        expect(result.current.bulkDeleteDisabledTitle).toBe(bankBulkDeleteTitle(true));
        expect(result.current.bulkDeleteDisabledTitle).toBe(BANK_BULK_REFUSALS.delete);
        expect(result.current.footerCounts).toEqual({ selected: 2, readOnly: 1 });
    });

    it('does not refuse a select-all, which the server restricts to editable rows', () => {
        const { result } = setup({ displayRows: rowsOf(row(H1), row(H2, { isReadOnly: true })) });

        act(() => result.current.selection.toggleAll());

        expect(result.current.selection.selection.kind).toBe('all');
        expect(result.current.selectionHasReadOnly).toBe(false);
        expect(result.current.bulkDeleteDisabled).toBe(false);
    });

    it('clears the selection when the filter changes: a new filter is a fresh intent', () => {
        const rows = rowsOf(row(H1), row(H2));
        const { result, rerender } = setup({ displayRows: rows });
        act(() => result.current.selection.toggleId(H1));
        expect(result.current.selection.hasSelection).toBe(true);

        rerender({ displayRows: rows, filter: { search: 'payee' } });

        expect(result.current.selection.hasSelection).toBe(false);
        expect(result.current.selectedCount).toBe(0);
    });
});
