import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { VirtuosoHandle } from 'react-virtuoso';

import { rowHasHeader, type DisplayRow } from '@/lib/splitCollapse';
import type { RegisterRow } from '@/lib/types';

import { ensureRowFullyVisible } from './ensureRowFullyVisible';

export interface UseArrivalScrollArgs<R extends RegisterRow> {
    /** The anchor the window reports it placed, or null. */
    anchorHeaderId: string | null;
    /** The rows the list shows, in order. */
    displayRows: readonly DisplayRow<R>[];
    /** False while the list is not on the page; a scroll still waiting then is dropped. */
    active: boolean;
    virtuosoRef: RefObject<VirtuosoHandle | null>;
    scrollParent: HTMLElement | null;
    /**
     * Pixels at the scroller's bottom that something floating covers, read when the
     * scroll settles (see `ensureRowFullyVisible`); the arrived row is brought clear of
     * it. Omitted, the scroller's own edge is the limit.
     */
    bottomInset?: (scroller: HTMLElement) => number;
}

/**
 * The scroll half of a register's arrival: after a beat, bring the arrived row into view.
 * The caller decides WHEN an arrival starts (it seeds focus) and calls the returned
 * `schedule` once per arrival.
 *
 * The scroll runs against the rows and scroller as they are THEN, not as they were when
 * it was scheduled: the rows can change inside that beat (balances arriving, a refresh, a
 * row added above), and an index taken earlier would point at the wrong row. The row is
 * found by header id, never by index, because the window counts entries while the list
 * renders rows. One timer per arrival, so there is nothing to retry and nothing
 * unbounded; the pending scroll ends with the anchor changing or clearing, the list
 * leaving the page, or the unmount, never with the rows changing, and a row that is gone
 * by then is given up quietly.
 *
 * No `align` means virtuoso's "smart" mode: a no-op when the row is already in the
 * viewport, otherwise the minimum scroll to bring it in; `align: 'start'` would yank a
 * saved row to the top after every save-refresh. A row clipped by a pixel at the top edge
 * passes smart mode's test, so the correction after it settles the row from the DOM.
 */
export function useArrivalScroll<R extends RegisterRow>({
    anchorHeaderId,
    displayRows,
    active,
    virtuosoRef,
    scrollParent,
    bottomInset,
}: UseArrivalScrollArgs<R>): { schedule: (headerId: string) => void } {
    const latestRef = useRef({ displayRows, scrollParent, bottomInset });
    useEffect(() => {
        latestRef.current = { displayRows, scrollParent, bottomInset };
    });

    const timerRef = useRef<number | null>(null);
    const cancel = useCallback(() => {
        if (timerRef.current === null) return;
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
    }, []);

    useEffect(() => cancel, [cancel, anchorHeaderId, active]);

    const schedule = useCallback((headerId: string) => {
        cancel();
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            const latest = latestRef.current;
            const index = latest.displayRows.findIndex((r) => rowHasHeader(r, headerId));
            if (index < 0) return;
            virtuosoRef.current?.scrollIntoView({
                index,
                done: () => {
                    const { scrollParent: scroller, bottomInset: insetOf } = latestRef.current;
                    // The two-argument call is the desktop's, which has nothing floating there.
                    if (scroller === null || insetOf === undefined) {
                        ensureRowFullyVisible(scroller, headerId);
                    } else {
                        ensureRowFullyVisible(scroller, headerId, insetOf(scroller));
                    }
                },
            });
        }, 100);
    }, [cancel, virtuosoRef]);

    return { schedule };
}
