import { describe, expect, it } from 'vitest';

import { ensureRowFullyVisible } from './ensureRowFullyVisible';

// As ensureRowFullyVisible.test.ts: jsdom has no layout, so the rects are stubbed and
// the arithmetic from two rectangles, an inset and a scrollTop to a new scrollTop is
// the thing under test.

function scrollerWith(
    { viewTop = 100, viewBottom = 500, rowTop, rowBottom, scrollTop = 0 }:
    { viewTop?: number; viewBottom?: number; rowTop: number; rowBottom: number; scrollTop?: number },
) {
    const row = document.createElement('div');
    row.setAttribute('data-headerid', 'h-1');
    row.getBoundingClientRect = () => ({
        top: rowTop, bottom: rowBottom, height: rowBottom - rowTop,
        left: 0, right: 0, width: 0, x: 0, y: rowTop, toJSON: () => ({}),
    });

    const scroller = document.createElement('div');
    scroller.append(row);
    scroller.getBoundingClientRect = () => ({
        top: viewTop, bottom: viewBottom, height: viewBottom - viewTop,
        left: 0, right: 0, width: 0, x: 0, y: viewTop, toJSON: () => ({}),
    });
    scroller.scrollTop = scrollTop;
    return scroller;
}

describe('ensureRowFullyVisible with a bottom inset', () => {
    it('pushes a row clear of what covers the bottom edge', () => {
        // 48px of floating button over the bottom: the row ends at 480, inside the
        // scroller (500) but behind the button, which starts at 452.
        const scroller = scrollerWith({ rowTop: 444, rowBottom: 480, scrollTop: 400 });

        ensureRowFullyVisible(scroller, 'h-1', 48);

        // 480 - (500 - 48) + 6px gap.
        expect(scroller.scrollTop).toBe(400 + 34);
    });

    it('is unchanged without an inset: the same row is already visible', () => {
        const scroller = scrollerWith({ rowTop: 444, rowBottom: 480, scrollTop: 400 });

        ensureRowFullyVisible(scroller, 'h-1');
        expect(scroller.scrollTop).toBe(400);

        const explicitZero = scrollerWith({ rowTop: 444, rowBottom: 480, scrollTop: 400 });
        ensureRowFullyVisible(explicitZero, 'h-1', 0);
        expect(explicitZero.scrollTop).toBe(400);
    });

    it('leaves a row that clears the covered edge where it is', () => {
        const scroller = scrollerWith({ rowTop: 250, rowBottom: 286, scrollTop: 400 });

        ensureRowFullyVisible(scroller, 'h-1', 84);

        expect(scroller.scrollTop).toBe(400);
    });

    it('does not move a row clipped at the top by the inset', () => {
        // The inset is at the bottom; the top edge's correction is the scroller's own.
        const scroller = scrollerWith({ rowTop: 92, rowBottom: 128, scrollTop: 400 });

        ensureRowFullyVisible(scroller, 'h-1', 48);

        expect(scroller.scrollTop).toBe(400 - 14);
    });

    it('aligns the top of a row taller than what can be seen above the inset', () => {
        // The scroller is 100px tall, 60px of it covered: a 50px row cannot be fully
        // visible in the 40px left, so its top is aligned.
        const scroller = scrollerWith({
            viewTop: 100, viewBottom: 200, rowTop: 130, rowBottom: 180, scrollTop: 400,
        });

        ensureRowFullyVisible(scroller, 'h-1', 60);

        expect(scroller.scrollTop).toBe(400 + 30 - 6);
    });

    it('does nothing when the row is not in the DOM', () => {
        const scroller = scrollerWith({ rowTop: 444, rowBottom: 480, scrollTop: 400 });

        ensureRowFullyVisible(scroller, 'h-missing', 48);

        expect(scroller.scrollTop).toBe(400);
    });
});
