import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from 'react';

/** How long a press must be held to count as a long one. */
export const LONG_PRESS_MS = 500;

/** How far a press may drift, in CSS pixels, before it is a drag (a scroll) and not a hold. */
const DRIFT_PX = 10;

export interface LongPressHandlers<E extends HTMLElement> {
    onPointerDown: (event: PointerEvent<E>) => void;
    onPointerMove: (event: PointerEvent<E>) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onPointerLeave: () => void;
    /** Swallows the click that ends a long press, so the hold does not also tap. */
    onClickCapture: (event: MouseEvent<E>) => void;
}

/**
 * A press held for LONG_PRESS_MS, from pointer events and a timer. Pointer events and not
 * `contextmenu`: a phone's browsers do not all fire it for a hold (iOS never does), and
 * listening for it would put a right-click handler on a surface that has no right-click.
 *
 * The hold ends if the pointer leaves, is cancelled (the browser took the gesture to
 * scroll) or drifts past DRIFT_PX. When it fires, the click that follows the release is
 * swallowed, so the card that was held is not also tapped. `enabled` false hands back
 * handlers that do nothing.
 */
export function useLongPress<E extends HTMLElement>(
    onLongPress: () => void,
    enabled: boolean,
): LongPressHandlers<E> {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const origin = useRef<{ x: number; y: number } | null>(null);
    const fired = useRef(false);
    // The latest callback, so a hold that began before a re-render still calls the current one.
    const latest = useRef(onLongPress);
    useEffect(() => {
        latest.current = onLongPress;
    });

    const cancel = useCallback(() => {
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = null;
        origin.current = null;
    }, []);
    useEffect(() => cancel, [cancel]);

    return {
        onPointerDown: (event) => {
            // Every new press starts clear, before the `enabled` check: once a hold has fired the
            // card is selecting and `enabled` is false, and a hold that ended with no click would
            // otherwise leave this set and swallow the next tap.
            fired.current = false;
            if (!enabled) return;
            // Only the primary press: a second finger or a right button is not a hold.
            if (event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return;
            cancel();
            origin.current = { x: event.clientX, y: event.clientY };
            timer.current = setTimeout(() => {
                timer.current = null;
                origin.current = null;
                fired.current = true;
                latest.current();
            }, LONG_PRESS_MS);
        },
        onPointerMove: (event) => {
            const from = origin.current;
            if (from === null) return;
            if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > DRIFT_PX) cancel();
        },
        onPointerUp: cancel,
        // A cancelled gesture sends no click, so there is nothing left to swallow.
        onPointerCancel: () => {
            fired.current = false;
            cancel();
        },
        onPointerLeave: cancel,
        onClickCapture: (event) => {
            if (!fired.current) return;
            fired.current = false;
            event.preventDefault();
            event.stopPropagation();
        },
    };
}
