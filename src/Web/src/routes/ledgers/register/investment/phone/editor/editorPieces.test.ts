import { describe, expect, it } from 'vitest';

import { MAX_REASONS, reasonLines } from './reasonLines';
import { keypadInset } from './useKeypadInset';

describe('reasonLines', () => {
    const reasons = (n: number) => Array.from({ length: n }, (_, i) => `Reason ${i + 1}.`);

    it('prints nothing when there is no reason', () => {
        expect(reasonLines([])).toEqual([]);
    });

    it.each([1, 2, MAX_REASONS])('prints all %i reasons when there are no more than the cap', (n) => {
        expect(reasonLines(reasons(n))).toEqual(reasons(n));
    });

    it('caps at three and counts the rest', () => {
        expect(MAX_REASONS).toBe(3);
        expect(reasonLines(reasons(4))).toEqual(['Reason 1.', 'Reason 2.', 'Reason 3.', 'and 1 more']);
        expect(reasonLines(reasons(10))).toEqual(['Reason 1.', 'Reason 2.', 'Reason 3.', 'and 7 more']);
    });
});

describe('keypadInset', () => {
    it('is what the visual viewport leaves of the layout viewport below it', () => {
        expect(keypadInset(800, { height: 500, offsetTop: 0 })).toBe(300);
    });

    it('does not count the part of the page scrolled off above the visual viewport', () => {
        expect(keypadInset(800, { height: 500, offsetTop: 120 })).toBe(180);
    });

    it('is zero when the visual viewport fills the window, as where the browser resizes the layout itself', () => {
        expect(keypadInset(800, { height: 800, offsetTop: 0 })).toBe(0);
    });

    it('is never negative, and is a whole number of pixels', () => {
        expect(keypadInset(800, { height: 810, offsetTop: 0 })).toBe(0);
        expect(keypadInset(800, { height: 499.6, offsetTop: 0 })).toBe(300);
    });
});
