import { createElement, useState, type ReactNode } from 'react';
import { Virtuoso } from 'react-virtuoso';

// Render windowing for a list the page holds whole: the phone's Structure lists, a
// security's Transactions and Prices, the securities catalog.
//
// It is NOT `lib/useWindowedRegister`. That hook slides a window over a register the SERVER
// pages (cursors, eviction, a total it does not hold) and is the register's alone. This one
// takes a fully loaded array and decides only which of its rows are in the DOM: the ones in
// view and a margin of rows beyond each edge, by the height each row measures. It has no
// bound on the number of rows, and none tuned to a dataset: a short list simply renders all
// of what is in view, and a ten-year daily history costs what a screenful costs.
//
// The list's rows are whatever the caller flattens its list into: a heading, a card, a tree
// row are one row each, so a grouped list (Structure's accounts under their group headings)
// windows as one run. `react-virtuoso` is the same library the registers' `RegisterVirtualList`
// uses; rows of any height are measured, so a card that wraps keeps the rows after it in place.

/** How far past each edge of the viewport rows stay in the DOM, in pixels: a margin so a fling
 *  does not show an empty edge. A viewport distance, not a count of rows. */
const OVERSCAN_PX = 400;

/**
 * The page's scroll container, for the windowed lists inside it. Put `scrollRef` on the one
 * element of the page that scrolls and hand `scrollParent` to each `WindowedList`: the list
 * scrolls with the page instead of in a box of its own, so a page's header, toolbar and
 * windowed list share one scrollbar. It is state, not a ref, so the list is drawn once the
 * container exists.
 */
export function useWindowedList() {
    const [scrollParent, setScrollParent] = useState<HTMLElement | null>(null);
    return { scrollParent, scrollRef: setScrollParent } as const;
}

export interface WindowedListProps<Row> {
    /** Every row, in order. Rows are the caller's: headings and cards alike. */
    rows: readonly Row[];
    /** A row's key: stable across renders and unique in the list. */
    getRowKey: (row: Row, index: number) => string;
    /** Draws one row; `index` is its place in `rows`. */
    renderRow: (row: Row, index: number) => ReactNode;
    /** The page's scroll container (`useWindowedList`). Nothing is drawn until it exists. */
    scrollParent: HTMLElement | null;
    /** Rows to draw without measuring, for the first paint and for a test that cannot lay out. */
    initialRowCount?: number;
}

/** A windowed list of `rows`. See the file's header. */
export function WindowedList<Row>({
    rows,
    getRowKey,
    renderRow,
    scrollParent,
    initialRowCount,
}: WindowedListProps<Row>) {
    if (scrollParent === null) return null;
    return createElement(Virtuoso<Row>, {
        customScrollParent: scrollParent,
        data: rows as Row[],
        computeItemKey: (index: number, row: Row) => getRowKey(row, index),
        itemContent: (index: number, row: Row) => renderRow(row, index),
        increaseViewportBy: { top: OVERSCAN_PX, bottom: OVERSCAN_PX },
        initialItemCount: initialRowCount,
    });
}
