import { useLayoutEffect, useState } from 'react';

/**
 * How far a sideways-scrolling element has gone and how much it holds: `more` is true from
 * the first paint of an element that overflows until it is scrolled to its end (a fade at its
 * right edge says so, and goes when there is nothing left, as it would hide the last edge);
 * `start` and `span` are the visible part as fractions of the whole (a thin bar under the
 * element draws them). `watch` is whatever changes what the element holds, so the answer is
 * taken again.
 */
export interface SidewaysReach {
    more: boolean;
    /** Where the visible part begins, 0 to 1 of the width held. */
    start: number;
    /** How much of the width held is visible, 0 to 1 (1 when it all fits). */
    span: number;
}

const FITS: SidewaysReach = { more: false, start: 0, span: 1 };

export function useSidewaysReach(el: HTMLElement | null, watch: unknown): SidewaysReach {
    const [reach, setReach] = useState<SidewaysReach>(FITS);
    useLayoutEffect(() => {
        if (el === null) {
            setReach(FITS);
            return;
        }
        const measure = () => {
            const held = el.scrollWidth;
            setReach((was) => {
                const next: SidewaysReach = held <= 0
                    ? FITS
                    : {
                        more: el.scrollLeft + el.clientWidth < held - 1,
                        start: Math.min(1, el.scrollLeft / held),
                        span: Math.min(1, el.clientWidth / held),
                    };
                return was.more === next.more && was.start === next.start && was.span === next.span ? was : next;
            });
        };
        measure();
        el.addEventListener('scroll', measure, { passive: true });
        window.addEventListener('resize', measure);
        return () => {
            el.removeEventListener('scroll', measure);
            window.removeEventListener('resize', measure);
        };
    }, [el, watch]);
    return reach;
}
