import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { cn } from '@/lib/cn';
import type { IndexBucketDto } from '@/lib/types/register';

import { bucketIndexAtOffset, formatYearMonthLong } from '../../bucketSeek';
import { SCROLL_ACTIVE_MARK_CLASS, SCROLL_PILL_CLASS } from '../../shell/registerCues';

/** How long the thumb stays on screen after the list stops moving. */
export const THUMB_LINGER_MS = 1200;

/** Where the thumb (and the pill beside it) sits: the fraction of the travel, which is the
 *  track less the thumb's own target (the touch-height token). Written as the fraction of
 *  the track less the same fraction of the target, which is the same length. */
const thumbTop = (fraction: number) =>
    `calc(${(fraction * 100).toFixed(4)}% - var(--spacing-control-44px) * ${fraction})`;

/**
 * The phone's date rail: a thumb at the right edge that appears while the list scrolls
 * and says where in the history the screen is. It is not a track the whole edge answers
 * to: only the thumb can be grabbed (a 44px target, held with pointer capture), so the
 * list's own scrolling and the cards' taps keep the rest of the edge. Dragging it names
 * the month under it in a pill, and letting go seeks there (the register re-seeds on that
 * month's first entry, as the desktop rail's click does).
 *
 * `buckets` come in the order the list runs (oldest first for an ascending date sort).
 * It is drawn only for two or more months; one has nowhere to go.
 */
export function DateThumb({
    buckets,
    currentYearMonth,
    scrollParent,
    onSeek,
}: {
    buckets: readonly IndexBucketDto[];
    currentYearMonth: string | null;
    scrollParent: HTMLElement | null;
    onSeek: (sampleHeaderId: string) => void;
}) {
    const trackRef = useRef<HTMLDivElement | null>(null);
    const [scrolling, setScrolling] = useState(false);
    // The month index under the thumb while it is held, else null.
    const [drag, setDrag] = useState<number | null>(null);

    useEffect(() => {
        if (scrollParent === null) return;
        let timer: number | undefined;
        const onScroll = () => {
            setScrolling(true);
            window.clearTimeout(timer);
            timer = window.setTimeout(() => setScrolling(false), THUMB_LINGER_MS);
        };
        scrollParent.addEventListener('scroll', onScroll, { passive: true });
        return () => {
            scrollParent.removeEventListener('scroll', onScroll);
            window.clearTimeout(timer);
        };
    }, [scrollParent]);

    const indexByYearMonth = useMemo(() => {
        const m = new Map<string, number>();
        buckets.forEach((b, i) => m.set(b.yearMonth, i));
        return m;
    }, [buckets]);

    if (buckets.length < 2) return null;
    const activeIndex = currentYearMonth !== null ? (indexByYearMonth.get(currentYearMonth) ?? 0) : 0;
    const shownIndex = drag ?? activeIndex;
    if (!scrolling && drag === null) return null;

    const indexAt = (clientY: number): number => {
        const el = trackRef.current;
        if (el === null) return 0;
        const rect = el.getBoundingClientRect();
        return bucketIndexAtOffset(clientY - rect.top, rect.height, buckets.length);
    };

    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(indexAt(e.clientY));
    };
    const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (drag !== null) setDrag(indexAt(e.clientY));
    };
    const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (drag === null) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        const target = buckets[indexAt(e.clientY)];
        setDrag(null);
        if (target !== undefined) onSeek(target.sampleHeaderId);
    };

    // The thumb's top as a share of the room it has (the track less its own height).
    const fraction = shownIndex / (buckets.length - 1);
    const label = formatYearMonthLong(buckets[shownIndex]?.yearMonth ?? '');
    return (
        <div ref={trackRef} className="pointer-events-none absolute inset-y-0 right-0 w-control-44px">
            <div
                role="scrollbar"
                aria-label="Scroll to a month"
                aria-orientation="vertical"
                aria-controls="phone-register-scroll-region"
                aria-valuemin={0}
                aria-valuemax={buckets.length - 1}
                aria-valuenow={shownIndex}
                aria-valuetext={label}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => setDrag(null)}
                style={{ top: thumbTop(fraction) }}
                className="pointer-events-auto absolute right-0 flex h-control-44px w-control-44px touch-none select-none items-center justify-end pr-0.5"
            >
                {/* The desktop rail's mark for where the list is now, in its colour (no ticks). */}
                <span aria-hidden className={cn('h-control-44px w-fixed-6px rounded-full', SCROLL_ACTIVE_MARK_CLASS)} />
            </div>
            {drag !== null ? (
                <div
                    aria-hidden
                    style={{ top: thumbTop(fraction) }}
                    className="pointer-events-none absolute right-12 flex h-control-44px items-center"
                >
                    <span className={cn('px-2.5 py-1 text-sm', SCROLL_PILL_CLASS)}>
                        {label}
                    </span>
                </div>
            ) : null}
        </div>
    );
}
