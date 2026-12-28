import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS } from '@/lib/boundaryTestFixtures';
import type { RegisterFilterArgs } from '@/lib/api/register';
import type { DisplayRow } from '@/lib/splitCollapse';
import type { InvestmentRow, RegisterEntry, SelectionSummary } from '@/lib/types';

import { bulkDeleteTitle } from '../shell/bulkRefusals';
import { BROKERAGE, SETTLED, leg } from './investmentAcceptFixtures';
import { investmentDisplayRows, narrowToInvestmentEntries } from './registerModel';
import { useRegisterSelectionView } from './useRegisterSelectionView';

/**
 * The register's selection and what its bulk bar shows of it, apart from the page: which
 * header ids a range selects, the header checkbox's state, the counts and the Σ the bar
 * prints, and the refusals a read-only row brings. Mocked at `fetch`, so the real client
 * asks for the summary. The Σ runs over the boundary matrix (engineering standards 5.2.1):
 * the figure the server sums is the one the bar is handed, to the last place, in the
 * account's currency. Every name and figure is synthetic.
 */

const LEDGER = 'led-1';
const H1 = '00000000-0000-0000-0000-000000000a01';
const H2 = '00000000-0000-0000-0000-000000000a02';
const H3 = '00000000-0000-0000-0000-000000000a03';

const row = (headerId: string, over: Partial<InvestmentRow> = {}): InvestmentRow => leg({
    accountId: BROKERAGE, amount: -10, investmentAction: 'misc', headerId, id: `leg-${headerId.slice(-3)}`,
    needsReview: false, ...over,
});

const rowsOf = (...rows: InvestmentRow[]): DisplayRow<InvestmentRow>[] =>
    investmentDisplayRows(narrowToInvestmentEntries(rows.map((txn) =>
        ({ kind: 'txn', txn, groupId: null, legs: null }) as unknown as RegisterEntry)));

const summary = (over: Partial<SelectionSummary> = {}): SelectionSummary => ({
    count: 2, totalCount: 2, readOnlyCount: 0, sumOnAccount: -20, currencyCode: 'USD', ...over,
});

let stub: FetchStub;

interface Props {
    displayRows: readonly DisplayRow<InvestmentRow>[];
    filter?: RegisterFilterArgs;
    currency?: string | null;
}

const NO_FILTER: RegisterFilterArgs = {};

function setup(initial: Props, answer: SelectionSummary = summary()) {
    stub = stubFetch();
    stub.on('POST', /\/transactions\/selection-summary$/, answer);
    return renderHook((props: Props) => useRegisterSelectionView({
        ledgerId: LEDGER,
        accountId: BROKERAGE,
        statusFilter: 'all',
        filter: props.filter ?? NO_FILTER,
        displayRows: props.displayRows,
        currency: props.currency === undefined ? 'USD' : props.currency,
    }), { initialProps: initial });
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('useRegisterSelectionView', () => {
    it('lists the selectable headers in display order, and states the header checkbox', () => {
        const rows = rowsOf(row(H1), row(H2), row(H3));
        const { result } = setup({ displayRows: rows });
        expect(result.current.headerIdsInOrder).toEqual([H1, H2, H3]);
        expect(result.current.selectableRows.map((r) => r.headerId)).toEqual([H1, H2, H3]);
        expect(result.current.allVisibleSelected).toBe(false);
        expect(result.current.someVisibleSelected).toBe(false);

        act(() => result.current.selection.toggleId(H1));
        expect(result.current.someVisibleSelected).toBe(true);
        expect(result.current.allVisibleSelected).toBe(false);

        act(() => result.current.selection.toggleId(H2));
        act(() => result.current.selection.toggleId(H3));
        expect(result.current.allVisibleSelected).toBe(true);
        expect(result.current.someVisibleSelected).toBe(false);
    });

    it('counts an explicit selection from its ids until the server\'s summary arrives, then from the summary', async () => {
        const { result } = setup({ displayRows: rowsOf(row(H1), row(H2)) }, summary({ count: 2, totalCount: 2 }));

        act(() => result.current.selection.toggleId(H1));
        act(() => result.current.selection.toggleId(H2));
        // Before the summary: the ids, and a Σ of nothing yet.
        expect(result.current.selectedCount).toBe(2);
        expect(result.current.footerCounts).toEqual({ selected: 2, readOnly: 0 });
        expect(result.current.selectedSum).toBe(0);

        await waitFor(() => expect(result.current.selection.summary).not.toBeNull());
        expect(result.current.selectedCount).toBe(2);
        expect(result.current.selectedSum).toBe(-20);
        expect(result.current.selectedSumCurrency).toBe('USD');
    });

    it.each(POSITIONS)('hands the bar the Σ the server summed for $name shares, unchanged, in the summary\'s currency', async (position) => {
        const total = -SETTLED[position.name]!;
        const { result } = setup(
            { displayRows: rowsOf(row(H1)) },
            summary({ count: 1, totalCount: 1, sumOnAccount: total, currencyCode: 'USD' }),
        );

        act(() => result.current.selection.toggleId(H1));
        await waitFor(() => expect(result.current.selection.summary).not.toBeNull());

        expect(result.current.selectedSum).toBe(total);
        expect(result.current.selectedSumCurrency).toBe('USD');
    });

    it('has no Σ currency until the account\'s currency is known', () => {
        const { result } = setup({ displayRows: rowsOf(row(H1)), currency: null });
        expect(result.current.selectedSumCurrency).toBeNull();
    });

    it('prints "no rate" as a null Σ when the server could not sum it', async () => {
        const { result } = setup(
            { displayRows: rowsOf(row(H1)) },
            summary({ count: 1, totalCount: 1, sumOnAccount: null, rateUnavailable: [] }),
        );

        act(() => result.current.selection.toggleId(H1));
        await waitFor(() => expect(result.current.selection.summary).not.toBeNull());

        expect(result.current.selectedSum).toBeNull();
    });

    it('refuses a bulk write over an explicit selection that includes a read-only row, and says why', () => {
        const rows = rowsOf(row(H1), row(H2, { isReadOnly: true }));
        const { result } = setup({ displayRows: rows });
        expect(result.current.selectionHasReadOnly).toBe(false);
        expect(result.current.bulkDeleteDisabled).toBe(false);

        act(() => result.current.selection.toggleId(H1));
        expect(result.current.selectionHasReadOnly).toBe(false);

        act(() => result.current.selection.toggleId(H2));
        expect(result.current.selectionHasReadOnly).toBe(true);
        expect(result.current.bulkDeleteDisabled).toBe(true);
        expect(result.current.bulkDeleteDisabledTitle).toBe(bulkDeleteTitle(true));
        // The footer names the read-only part beside the count.
        expect(result.current.footerCounts).toEqual({ selected: 2, readOnly: 1 });
    });

    it('does not refuse a select-all, which the server restricts to editable rows', () => {
        const rows = rowsOf(row(H1), row(H2, { isReadOnly: true }));
        const { result } = setup({ displayRows: rows });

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
