import { useEffect, useRef, type RefObject } from 'react';
import type { VirtuosoHandle } from 'react-virtuoso';

import { rowHasHeader, type DisplayRow } from '@/lib/splitCollapse';
import type { InvestmentRow, RegisterRow } from '@/lib/types';

import { useArrivalScroll } from '../shell/useArrivalScroll';
import type { FocusedRow } from '../shell/useFocusedRow';
import { displayRowId } from './registerModel';

export interface UseRegisterArrivalFocusArgs<R extends RegisterRow = InvestmentRow> {
    /** The anchor the window reports it placed (`register.focusAnchorHeaderId`), or null. */
    anchorHeaderId: string | null;
    /** The rows the list shows, in order. */
    displayRows: readonly DisplayRow<R>[];
    /** False while the list is not on the page (the Holdings view unmounts it). */
    listShown: boolean;
    virtuosoRef: RefObject<VirtuosoHandle | null>;
    scrollParent: HTMLElement | null;
    /** The focus cursor the arrival moves; the keyboard, where there is one, moves the same. */
    focus: Pick<FocusedRow, 'setFocusedRowId'>;
    /** What floats over the list's foot, for the scroll to clear (`useArrivalScroll`). */
    bottomInset?: (scroller: HTMLElement) => number;
}

/**
 * A register that is not the investment one names how it identifies a row (`rowId`, the id
 * its keyboard cursor and its row outline use); the investment register's is the default.
 */
type RowIdArg<R extends RegisterRow> = [R] extends [InvestmentRow]
    ? { rowId?: (row: DisplayRow<R>) => string }
    : { rowId: (row: DisplayRow<R>) => string };

/**
 * Seed focus from the resolved arrival anchor (`?focus=`, a new row, a date jump, a
 * merge's survivor), once per arrival, and scroll it into view.
 *
 * Resolved by HEADER ID against the display rows, never by index. The window counts
 * ENTRIES while the list renders ROWS (after the status view narrows them), and the two
 * are not equal. The window reports an anchor only when the server actually placed it,
 * so there is no case where this focuses a row nobody asked for: an anchor the server
 * declined is simply never reported, and one it honoured but the status view then hid is
 * not found here.
 *
 * The gate holds the anchor id, so an anchored refresh onto the SAME row (post-create,
 * the other caller) still re-seeds. It resets while the list is off the page because the
 * Holdings toggle unmounts it entirely; without that, returning to Activity would find
 * the gate already satisfied and never restore focus.
 *
 * Standalone on purpose: it moves a focus cursor and needs no keyboard navigation, so a
 * surface without arrow keys has the arrival outline all the same. The scroll target is
 * the row's local index, which is what virtuoso's `scrollIntoView` takes; no `align`
 * means its "smart" mode, a no-op when the row is already in the viewport, including
 * when it is clipped at the top edge, which is why the correction after it exists.
 */
export function useRegisterArrivalFocus<R extends RegisterRow = InvestmentRow>({
    anchorHeaderId,
    displayRows,
    listShown,
    virtuosoRef,
    scrollParent,
    focus,
    bottomInset,
    rowId,
}: UseRegisterArrivalFocusArgs<R> & RowIdArg<R>): void {
    const { setFocusedRowId } = focus;
    const seededFocusForRef = useRef<string | null>(null);
    const { schedule } = useArrivalScroll({
        anchorHeaderId, displayRows, active: listShown, virtuosoRef, scrollParent, bottomInset,
    });

    useEffect(() => {
        if (!listShown) {
            seededFocusForRef.current = null;
            return;
        }
        if (anchorHeaderId === null) {
            seededFocusForRef.current = null;
            return;
        }
        if (seededFocusForRef.current === anchorHeaderId) return;

        const localIndex = displayRows.findIndex((r) => rowHasHeader(r, anchorHeaderId));
        if (localIndex < 0) return;

        const target = displayRows[localIndex]!;
        setFocusedRowId(rowId === undefined
            ? displayRowId(target as DisplayRow<InvestmentRow>)
            : rowId(target));
        seededFocusForRef.current = anchorHeaderId;
        schedule(anchorHeaderId);
    }, [anchorHeaderId, displayRows, setFocusedRowId, listShown, schedule, rowId]);
}
