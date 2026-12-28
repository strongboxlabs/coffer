import { describe, expect, it } from 'vitest';

import { pillCoverage } from './pillCoverage';

/** jsdom lays nothing out, so each element reports the rectangle a test gives it. */
function boxed(top: number, bottom: number): HTMLElement {
    const el = document.createElement('div');
    el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top }) as DOMRect;
    return el;
}

describe('pillCoverage', () => {
    it('is the height from the top of the button\'s wrapper to the bottom of the scroller', () => {
        expect(pillCoverage(boxed(100, 700), boxed(628, 700))).toBe(72);
    });

    it('counts a device inset the wrapper includes', () => {
        expect(pillCoverage(boxed(100, 700), boxed(594, 700))).toBe(106);
    });

    it('is zero when no button is drawn', () => {
        expect(pillCoverage(boxed(100, 700), null)).toBe(0);
    });

    it('is zero for a wrapper that sits below the scroller\'s foot', () => {
        expect(pillCoverage(boxed(100, 700), boxed(720, 760))).toBe(0);
    });
});
