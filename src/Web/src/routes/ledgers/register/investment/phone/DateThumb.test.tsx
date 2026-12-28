import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import type { IndexBucketDto } from '@/lib/types/register';

import { formatYearMonthLong } from '../../bucketSeek';
import { DateThumb, THUMB_LINGER_MS } from './DateThumb';

/**
 * The phone's date rail: it shows while the list scrolls, only its thumb takes the pointer,
 * and letting go of a drag seeks to the month under it. Every month is synthetic.
 */

const bucket = (yearMonth: string): IndexBucketDto => ({ yearMonth, count: 2, sampleHeaderId: `h-${yearMonth}` });
// Four months, newest first, as the list runs under a descending date sort.
const BUCKETS = ['2026-10', '2026-07', '2026-03', '2025-11'].map(bucket);

/** A 400px track at the top of the page: each of the four months owns 100px. */
function sizeTrack(track: HTMLElement) {
    track.getBoundingClientRect = () => ({
        top: 0, height: 400, bottom: 400, left: 0, right: 44, width: 44, x: 0, y: 0, toJSON: () => ({}),
    });
}

function renderThumb(over: Partial<Parameters<typeof DateThumb>[0]> = {}) {
    const scrollParent = document.createElement('div');
    document.body.appendChild(scrollParent);
    const onSeek = vi.fn();
    const utils = render(
        <DateThumb
            buckets={BUCKETS}
            currentYearMonth="2026-10"
            scrollParent={scrollParent}
            onSeek={onSeek}
            {...over}
        />,
    );
    return { ...utils, scrollParent, onSeek };
}

beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
});
afterEach(() => {
    vi.useRealTimers();
    // @ts-expect-error the stubs are test-only
    delete Element.prototype.setPointerCapture;
    // @ts-expect-error the stubs are test-only
    delete Element.prototype.releasePointerCapture;
});

describe('DateThumb', () => {
    it('is not there until the list scrolls, and leaves after it stops', () => {
        const { scrollParent } = renderThumb();
        expect(screen.queryByRole('scrollbar')).toBeNull();

        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });
        expect(screen.getByRole('scrollbar', { name: 'Scroll to a month' })).toBeInTheDocument();

        act(() => { vi.advanceTimersByTime(THUMB_LINGER_MS - 1); });
        expect(screen.getByRole('scrollbar')).toBeInTheDocument();
        act(() => { vi.advanceTimersByTime(2); });
        expect(screen.queryByRole('scrollbar')).toBeNull();
    });

    it('is not drawn for a single month, which has nowhere to go', () => {
        const { scrollParent } = renderThumb({ buckets: [BUCKETS[0]!] });

        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });

        expect(screen.queryByRole('scrollbar')).toBeNull();
        // The same scroll shows the thumb when there are months to move between.
        cleanup();
        const again = renderThumb();
        act(() => { again.scrollParent.dispatchEvent(new Event('scroll')); });
        expect(screen.getByRole('scrollbar')).toBeInTheDocument();
    });

    it('says the month the screen is in, and sits at that month\'s share of the track', () => {
        const { scrollParent } = renderThumb({ currentYearMonth: '2026-03' });

        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });

        const thumb = screen.getByRole('scrollbar');
        expect(thumb).toHaveAttribute('aria-valuenow', '2');
        expect(thumb).toHaveAttribute('aria-valuemax', '3');
        expect(thumb).toHaveAttribute('aria-valuetext', formatYearMonthLong('2026-03'));
        // Two thirds of the room the thumb has (the style engine rewrites the calc's terms).
        expect(thumb.style.top).toContain('66.6667%');
    });

    it('takes pointer events on the thumb alone, not on the rest of the edge', () => {
        const { scrollParent, container } = renderThumb();

        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });

        expect(container.firstElementChild).toHaveClass('pointer-events-none');
        expect(screen.getByRole('scrollbar')).toHaveClass('pointer-events-auto', 'touch-none');
    });

    it('names the month under the thumb while it is dragged, and seeks there on release', () => {
        const { scrollParent, container, onSeek } = renderThumb();
        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });
        sizeTrack(container.firstElementChild as HTMLElement);
        const thumb = screen.getByRole('scrollbar');

        fireEvent.pointerDown(thumb, { pointerId: 1, button: 0, clientY: 10 });
        expect(screen.getByText(formatYearMonthLong('2026-10'))).toBeInTheDocument();

        fireEvent.pointerMove(thumb, { pointerId: 1, clientY: 250 });
        expect(screen.getByText(formatYearMonthLong('2026-03'))).toBeInTheDocument();
        expect(onSeek).not.toHaveBeenCalled();

        fireEvent.pointerUp(thumb, { pointerId: 1, clientY: 390 });
        expect(onSeek).toHaveBeenCalledTimes(1);
        expect(onSeek).toHaveBeenCalledWith('h-2025-11');
    });

    it('seeks nowhere when the drag is cancelled', () => {
        const { scrollParent, container, onSeek } = renderThumb();
        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });
        sizeTrack(container.firstElementChild as HTMLElement);
        const thumb = screen.getByRole('scrollbar');

        fireEvent.pointerDown(thumb, { pointerId: 1, button: 0, clientY: 10 });
        fireEvent.pointerCancel(thumb, { pointerId: 1 });
        fireEvent.pointerUp(thumb, { pointerId: 1, clientY: 390 });

        expect(onSeek).not.toHaveBeenCalled();
    });

    it('stays on screen while held, past the time it lingers after a scroll', () => {
        const { scrollParent, container } = renderThumb();
        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });
        sizeTrack(container.firstElementChild as HTMLElement);

        fireEvent.pointerDown(screen.getByRole('scrollbar'), { pointerId: 1, button: 0, clientY: 10 });
        act(() => { vi.advanceTimersByTime(THUMB_LINGER_MS * 3); });

        expect(screen.getByRole('scrollbar')).toBeInTheDocument();
    });
});

describe('DateThumb\'s cues', () => {
    it('marks where the list is in the accent, as the desktop rail\'s active mark is, at the touch size', () => {
        const { scrollParent } = renderThumb();

        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });

        const mark = screen.getByRole('scrollbar').firstElementChild as HTMLElement;
        expect(mark).toHaveClass('bg-accent', 'h-control-44px');
        expect(mark).not.toHaveClass('bg-text-muted');
    });

    it('names the month in the rail pill\'s medium weight, not a heavier one, on its opaque surface', () => {
        const { scrollParent, container } = renderThumb();
        act(() => { scrollParent.dispatchEvent(new Event('scroll')); });
        sizeTrack(container.firstElementChild as HTMLElement);

        fireEvent.pointerDown(screen.getByRole('scrollbar'), { pointerId: 1, button: 0, clientY: 10 });

        const pill = screen.getByText(formatYearMonthLong('2026-10'));
        expect(pill).toHaveClass('font-medium', 'tabular-nums', 'text-text', 'bg-surface', 'border', 'shadow-md');
        expect(pill).not.toHaveClass('font-semibold');
    });
});
