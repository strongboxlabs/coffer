import { act, renderHook } from '@testing-library/react';
import type { VirtuosoHandle } from 'react-virtuoso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DisplayRow } from '@/lib/splitCollapse';
import type { BankRow } from '@/lib/types';

import { useRegisterArrivalFocus } from '../investment/useRegisterArrivalFocus';
import { ensureRowFullyVisible } from '../shell/ensureRowFullyVisible';
import { useFocusedRow } from '../shell/useFocusedRow';
import { bankRow, groupEntry, txnEntry } from './bankRegisterFixtures';
import { bankDisplayRows, displayRowId, narrowToBankEntries } from './bankRegisterModel';

/**
 * The arrival outline over the bank register's rows: the shared arrival hook, told how the
 * bank register identifies a row (`displayRowId`: a plain row by its leg id, a split by
 * `g:<group>`, an expanded line by its own id). Nothing here sends a request; every name and
 * figure is synthetic.
 */

vi.mock('../shell/ensureRowFullyVisible', () => ({ ensureRowFullyVisible: vi.fn() }));

const H1 = '00000000-0000-0000-0000-000000000d01';
const H2 = '00000000-0000-0000-0000-000000000d02';

const splitLegs = (): BankRow[] => [
    bankRow({ headerId: H2, id: 'leg-a', txnGroupId: 'grp-1', legIndex: 0, amount: -6 }),
    bankRow({ headerId: H2, id: 'leg-b', txnGroupId: 'grp-1', legIndex: 1, amount: -4 }),
];

const displayOf = (expanded: string[], ...entries: ReturnType<typeof txnEntry>[]): DisplayRow<BankRow>[] =>
    bankDisplayRows(narrowToBankEntries(entries), new Set(expanded));

interface Props {
    anchorHeaderId: string | null;
    displayRows: readonly DisplayRow<BankRow>[];
}

function setup(initial: Props) {
    const scrollIntoView = vi.fn();
    const virtuosoRef = { current: { scrollIntoView } as unknown as VirtuosoHandle };
    const view = renderHook((props: Props) => {
        const focus = useFocusedRow();
        useRegisterArrivalFocus<BankRow>({
            anchorHeaderId: props.anchorHeaderId,
            displayRows: props.displayRows,
            listShown: true,
            virtuosoRef,
            scrollParent: null,
            focus,
            rowId: displayRowId,
        });
        return focus;
    }, { initialProps: initial });
    return { ...view, scrollIntoView };
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(ensureRowFullyVisible).mockClear();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('useRegisterArrivalFocus over the bank register', () => {
    it('focuses a plain row by its leg id, not by its header', () => {
        const rows = displayOf([], txnEntry(bankRow({ headerId: H1, id: 'leg-plain' })));
        const { result } = setup({ anchorHeaderId: H1, displayRows: rows });

        expect(result.current.focusedRowId).toBe('leg-plain');
    });

    it('focuses a split by g:<group>, and scrolls to the parent row\'s local index', () => {
        const rows = displayOf([], txnEntry(bankRow({ headerId: H1 })), groupEntry('grp-1', splitLegs()));
        const { result, scrollIntoView } = setup({ anchorHeaderId: H2, displayRows: rows });

        expect(result.current.focusedRowId).toBe('g:grp-1');
        act(() => { vi.advanceTimersByTime(100); });
        expect(scrollIntoView.mock.calls[0]![0]).toMatchObject({ index: 1 });
    });

    it('lands on the parent when the split is expanded, whose lines carry the same header', () => {
        const rows = displayOf(['grp-1'], groupEntry('grp-1', splitLegs()));
        const { result } = setup({ anchorHeaderId: H2, displayRows: rows });

        expect(result.current.focusedRowId).toBe('g:grp-1');
    });

    it('focuses nothing when the anchor is not among the rows', () => {
        const rows = displayOf([], txnEntry(bankRow({ headerId: H1 })));
        const { result } = setup({ anchorHeaderId: H2, displayRows: rows });

        expect(result.current.focusedRowId).toBeNull();
    });

    it('seeds once per arrival, and again when the anchor moves', () => {
        const rows = displayOf([],
            txnEntry(bankRow({ headerId: H1, id: 'leg-1' })),
            txnEntry(bankRow({ headerId: H2, id: 'leg-2' })));
        const { result, rerender } = setup({ anchorHeaderId: H1, displayRows: rows });
        expect(result.current.focusedRowId).toBe('leg-1');

        act(() => result.current.setFocusedRowId('leg-2'));
        rerender({ anchorHeaderId: H1, displayRows: rows });
        // Same anchor, same arrival: the user's own move is not overwritten.
        expect(result.current.focusedRowId).toBe('leg-2');

        rerender({ anchorHeaderId: H2, displayRows: rows });
        expect(result.current.focusedRowId).toBe('leg-2');
        rerender({ anchorHeaderId: H1, displayRows: rows });
        expect(result.current.focusedRowId).toBe('leg-1');
    });
});
