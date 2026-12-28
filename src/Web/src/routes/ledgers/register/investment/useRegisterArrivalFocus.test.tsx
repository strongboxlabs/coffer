import { act, renderHook } from '@testing-library/react';
import type { VirtuosoHandle } from 'react-virtuoso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DisplayRow } from '@/lib/splitCollapse';
import type { InvestmentRow, RegisterEntry } from '@/lib/types';

import { ensureRowFullyVisible } from '../shell/ensureRowFullyVisible';
import { useFocusedRow } from '../shell/useFocusedRow';
import { BROKERAGE, HEADER, leg } from './investmentAcceptFixtures';
import { investmentDisplayRows, narrowToInvestmentEntries } from './registerModel';
import { useRegisterArrivalFocus } from './useRegisterArrivalFocus';

/**
 * The arrival outline, apart from the page and from keyboard navigation: it moves a
 * plain focus cursor and scrolls the arrived row into view, whichever surface draws the
 * list. The rows are the register model's own display rows. Nothing here sends a
 * request: the hook reads the window's anchor and the rows, and every figure is
 * synthetic.
 */

vi.mock('../shell/ensureRowFullyVisible', () => ({ ensureRowFullyVisible: vi.fn() }));

const OTHER = '00000000-0000-0000-0000-000000000bbb';
const SPLIT_LEG = '00000000-0000-0000-0000-000000000ccc';

const row = (over: Partial<InvestmentRow> = {}): InvestmentRow => leg({
    accountId: BROKERAGE, amount: -10, investmentAction: 'misc', ...over,
});

const rowsOf = (...rows: InvestmentRow[]): DisplayRow<InvestmentRow>[] =>
    investmentDisplayRows(narrowToInvestmentEntries(rows.map((txn) =>
        ({ kind: 'txn', txn, groupId: null, legs: null }) as unknown as RegisterEntry)));

interface Props {
    anchorHeaderId: string | null;
    displayRows: readonly DisplayRow<InvestmentRow>[];
    listShown?: boolean;
    scrollParent?: HTMLElement | null;
    bottomInset?: (scroller: HTMLElement) => number;
}

function setup(initial: Props) {
    const scrollIntoView = vi.fn();
    const virtuosoRef = { current: { scrollIntoView } as unknown as VirtuosoHandle };
    const view = renderHook((props: Props) => {
        const focus = useFocusedRow();
        useRegisterArrivalFocus({
            anchorHeaderId: props.anchorHeaderId,
            displayRows: props.displayRows,
            listShown: props.listShown ?? true,
            virtuosoRef,
            scrollParent: props.scrollParent ?? null,
            focus,
            bottomInset: props.bottomInset,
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

describe('useRegisterArrivalFocus', () => {
    it('focuses the anchored row by its header id and scrolls to its position in the list', () => {
        const rows = rowsOf(row({ headerId: OTHER, id: 'leg-other' }), row({ headerId: HEADER }));
        const { result, scrollIntoView } = setup({ anchorHeaderId: HEADER, displayRows: rows });

        expect(result.current.focusedRowId).toBe(HEADER);
        expect(result.current.focusedRowIdRef.current).toBe(HEADER);
        // Scrolled after a beat, to the row's local index, never to a position in the window.
        expect(scrollIntoView).not.toHaveBeenCalled();
        act(() => { vi.advanceTimersByTime(100); });
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect(scrollIntoView.mock.calls[0]![0]).toMatchObject({ index: 1 });
    });

    it('brings the row clear of the scroller\'s edge once virtuoso has scrolled', () => {
        const scroller = document.createElement('div');
        const rows = rowsOf(row());
        const { scrollIntoView } = setup({ anchorHeaderId: HEADER, displayRows: rows, scrollParent: scroller });

        act(() => { vi.advanceTimersByTime(100); });
        scrollIntoView.mock.calls[0]![0].done();

        expect(ensureRowFullyVisible).toHaveBeenCalledWith(scroller, HEADER);
    });

    it('brings the row clear of what floats over the list\'s foot, read when the scroll settles', () => {
        const scroller = document.createElement('div');
        let covered = 40;
        const { scrollIntoView } = setup({
            anchorHeaderId: HEADER,
            displayRows: rowsOf(row()),
            scrollParent: scroller,
            bottomInset: (el) => (el === scroller ? covered : 0),
        });

        act(() => { vi.advanceTimersByTime(100); });
        // The button's size changed while virtuoso scrolled: the latest figure is the one used.
        covered = 72;
        scrollIntoView.mock.calls[0]![0].done();

        expect(ensureRowFullyVisible).toHaveBeenCalledWith(scroller, HEADER, 72);
    });

    it('focuses a read-only row by its own id, as the list does', () => {
        // Read-only rows share a header (the lines of one split): identity is the leg's.
        const rows = rowsOf(row({ isReadOnly: true, id: SPLIT_LEG }));
        const { result } = setup({ anchorHeaderId: HEADER, displayRows: rows });

        expect(result.current.focusedRowId).toBe(SPLIT_LEG);
    });

    it('seeds once per arrival: a re-render of the same anchor does not take focus back', () => {
        const rows = rowsOf(row({ headerId: HEADER }), row({ headerId: OTHER, id: 'leg-other' }));
        const { result, rerender, scrollIntoView } = setup({ anchorHeaderId: HEADER, displayRows: rows });
        act(() => { vi.advanceTimersByTime(100); });

        // Focus moves on (a click), then the list changes under it (a window reload).
        act(() => result.current.setFocusedRowId(OTHER));
        rerender({ anchorHeaderId: HEADER, displayRows: [...rows] });
        act(() => { vi.advanceTimersByTime(100); });

        expect(result.current.focusedRowId).toBe(OTHER);
        expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('scrolls to the row where the latest rows put it when they change before the first scroll fires', () => {
        const target = row({ headerId: HEADER });
        const { rerender, scrollIntoView } = setup({
            anchorHeaderId: HEADER, displayRows: rowsOf(target),
        });

        // A row lands above the arrival inside the delay window, moving it down one place.
        act(() => { vi.advanceTimersByTime(50); });
        rerender({
            anchorHeaderId: HEADER,
            displayRows: rowsOf(row({ headerId: OTHER, id: 'leg-other' }), target),
        });
        act(() => { vi.advanceTimersByTime(200); });

        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect(scrollIntoView.mock.calls[0]![0]).toMatchObject({ index: 1 });
    });

    it('does not take focus back when the rows change before the first scroll fires', () => {
        const target = row({ headerId: HEADER });
        const { result, rerender } = setup({ anchorHeaderId: HEADER, displayRows: rowsOf(target) });

        act(() => result.current.setFocusedRowId(OTHER));
        act(() => { vi.advanceTimersByTime(50); });
        rerender({ anchorHeaderId: HEADER, displayRows: rowsOf(target) });
        act(() => { vi.advanceTimersByTime(200); });

        expect(result.current.focusedRowId).toBe(OTHER);
    });

    it('scrolls once however often the rows change in the delay window', () => {
        const target = row({ headerId: HEADER });
        const { rerender, scrollIntoView } = setup({ anchorHeaderId: HEADER, displayRows: rowsOf(target) });

        for (let i = 0; i < 20; i++) {
            act(() => { vi.advanceTimersByTime(4); });
            rerender({ anchorHeaderId: HEADER, displayRows: rowsOf(target) });
        }
        act(() => { vi.advanceTimersByTime(1000); });

        expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('gives up quietly when the arrived row is gone from the rows by the time the scroll fires', () => {
        const target = row({ headerId: HEADER });
        const { rerender, scrollIntoView } = setup({ anchorHeaderId: HEADER, displayRows: rowsOf(target) });

        act(() => { vi.advanceTimersByTime(50); });
        rerender({ anchorHeaderId: HEADER, displayRows: rowsOf() });
        act(() => { vi.advanceTimersByTime(1000); });

        expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('does not scroll after the anchor is cleared or the hook unmounts inside the delay window', () => {
        const target = row({ headerId: HEADER });
        const cleared = setup({ anchorHeaderId: HEADER, displayRows: rowsOf(target) });
        act(() => { vi.advanceTimersByTime(50); });
        cleared.rerender({ anchorHeaderId: null, displayRows: rowsOf(target) });
        act(() => { vi.advanceTimersByTime(1000); });
        expect(cleared.scrollIntoView).not.toHaveBeenCalled();

        const unmounted = setup({ anchorHeaderId: HEADER, displayRows: rowsOf(target) });
        act(() => { vi.advanceTimersByTime(50); });
        unmounted.unmount();
        act(() => { vi.advanceTimersByTime(1000); });
        expect(unmounted.scrollIntoView).not.toHaveBeenCalled();
    });

    it('does not scroll after the list leaves the page inside the delay window', () => {
        const target = row({ headerId: HEADER });
        const rows = rowsOf(target);
        const { rerender, scrollIntoView } = setup({ anchorHeaderId: HEADER, displayRows: rows });

        act(() => { vi.advanceTimersByTime(50); });
        rerender({ anchorHeaderId: HEADER, displayRows: rows, listShown: false });
        act(() => { vi.advanceTimersByTime(1000); });

        expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('re-seeds the same row after the anchor has been cleared, as a post-create refresh does', () => {
        const rows = rowsOf(row());
        const { result, rerender } = setup({ anchorHeaderId: HEADER, displayRows: rows });
        act(() => result.current.setFocusedRowId(null));

        rerender({ anchorHeaderId: null, displayRows: rows });
        expect(result.current.focusedRowId).toBeNull();
        rerender({ anchorHeaderId: HEADER, displayRows: rows });

        expect(result.current.focusedRowId).toBe(HEADER);
    });

    it('waits for the row: an anchor the status view hid focuses nothing until the row is shown', () => {
        const { result, rerender } = setup({ anchorHeaderId: HEADER, displayRows: rowsOf() });
        expect(result.current.focusedRowId).toBeNull();

        rerender({ anchorHeaderId: HEADER, displayRows: rowsOf(row()) });

        expect(result.current.focusedRowId).toBe(HEADER);
    });

    it('does nothing while the list is off the page, and restores focus when it returns', () => {
        const rows = rowsOf(row());
        const { result, rerender, scrollIntoView } = setup({
            anchorHeaderId: HEADER, displayRows: rows, listShown: false,
        });
        act(() => { vi.advanceTimersByTime(100); });
        expect(result.current.focusedRowId).toBeNull();
        expect(scrollIntoView).not.toHaveBeenCalled();

        rerender({ anchorHeaderId: HEADER, displayRows: rows, listShown: true });
        expect(result.current.focusedRowId).toBe(HEADER);

        // Away and back again: the gate was reset, so the same anchor seeds again.
        act(() => result.current.setFocusedRowId(null));
        rerender({ anchorHeaderId: HEADER, displayRows: rows, listShown: false });
        rerender({ anchorHeaderId: HEADER, displayRows: rows, listShown: true });
        expect(result.current.focusedRowId).toBe(HEADER);
    });
});
