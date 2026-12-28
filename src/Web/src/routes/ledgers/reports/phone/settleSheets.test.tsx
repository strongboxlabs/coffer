import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { settleSheetsThen } from './settleSheets';

/**
 * A write that follows a sheet closing waits for the sheet's history entry to be given back, and never
 * does nothing: it runs at once with no sheet open, on the step back when one is, and at the guard else.
 */

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

const tick = (ms: number) => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, ms)); });

describe('settleSheetsThen', () => {
    it('runs at once when no sheet is open', () => {
        const then = vi.fn();
        settleSheetsThen(then);
        expect(then).toHaveBeenCalledTimes(1);
    });

    it('with a sheet open, waits for the step back and runs once', async () => {
        const { unmount } = render(<PhoneSheet title="A" onClose={() => {}}><p>Body A</p></PhoneSheet>);
        await tick(20);
        const then = vi.fn();
        settleSheetsThen(then);
        expect(then).not.toHaveBeenCalled();

        unmount();
        await tick(150);
        expect(then).toHaveBeenCalledTimes(1);
        await tick(50);
        expect(then).toHaveBeenCalledTimes(1);
    });

    it('runs at the guard when the step never arrives', async () => {
        render(<PhoneSheet title="A" onClose={() => {}}><p>Body A</p></PhoneSheet>);
        await tick(20);
        const then = vi.fn();
        settleSheetsThen(then);
        await tick(600);
        expect(then).not.toHaveBeenCalled();
        await tick(600);
        expect(then).toHaveBeenCalledTimes(1);
    });
});
