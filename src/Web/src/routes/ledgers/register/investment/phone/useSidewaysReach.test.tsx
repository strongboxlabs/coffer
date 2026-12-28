import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { useSidewaysReach } from './useSidewaysReach';

/**
 * How far a sideways-scrolling element has gone and how much it holds. jsdom lays nothing out,
 * so the element's widths are set by hand.
 */

function scroller(held: number, shown: number): HTMLDivElement {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => held });
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => shown });
    return el;
}

afterEach(() => {
    document.body.innerHTML = '';
});

describe('useSidewaysReach', () => {
    it('says there is nothing more, and the whole is shown, before there is an element', () => {
        const { result } = renderHook(() => useSidewaysReach(null, 0));

        expect(result.current).toEqual({ more: false, start: 0, span: 1 });
    });

    it('says there is more to the right from the first paint of an element wider than it shows', () => {
        const el = scroller(600, 300);

        const { result } = renderHook(() => useSidewaysReach(el, 0));

        expect(result.current).toEqual({ more: true, start: 0, span: 0.5 });
    });

    it('follows the scroll to the end, where there is no more to the right', () => {
        const el = scroller(600, 300);
        const { result } = renderHook(() => useSidewaysReach(el, 0));

        el.scrollLeft = 150;
        act(() => { el.dispatchEvent(new Event('scroll')); });
        expect(result.current).toEqual({ more: true, start: 0.25, span: 0.5 });

        el.scrollLeft = 300;
        act(() => { el.dispatchEvent(new Event('scroll')); });
        expect(result.current).toEqual({ more: false, start: 0.5, span: 0.5 });
    });

    it('takes a sub-pixel remainder at the end for the end', () => {
        const el = scroller(600.4, 300);
        el.scrollLeft = 300;

        const { result } = renderHook(() => useSidewaysReach(el, 0));

        expect(result.current.more).toBe(false);
    });

    it('measures again when what the element holds changes', () => {
        const el = scroller(300, 300);
        const { result, rerender } = renderHook(({ watch }) => useSidewaysReach(el, watch), { initialProps: { watch: 1 } });
        expect(result.current).toEqual({ more: false, start: 0, span: 1 });

        Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => 900 });
        rerender({ watch: 2 });

        expect(result.current.more).toBe(true);
        expect(result.current.span).toBeCloseTo(1 / 3);
    });

    it('measures again when the window is resized', () => {
        const el = scroller(600, 300);
        const { result } = renderHook(() => useSidewaysReach(el, 0));

        Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => 600 });
        act(() => { window.dispatchEvent(new Event('resize')); });

        expect(result.current).toEqual({ more: false, start: 0, span: 1 });
    });
});
