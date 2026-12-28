import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { Benchmark } from '@/lib/types';

import { installFrameHarness, renderFrame } from './frameTestKit';

/**
 * The As of and Benchmark sheets are partial sheets over the Settings sheet (ADR-0135 D4): as high as
 * their content, capped under the page's own header so the Settings sheet under them stays in view,
 * with their lists scrolling inside. A full-height sheet would cover it. The server mocked at fetch;
 * every name is invented.
 */

installFrameHarness();

const FUND_A: Benchmark = {
    id: 'bm-1', symbol: 'AAA', name: 'Fund A', currencyCode: 'USD', position: 1,
    availability: { unavailableReason: null, noRatesInto: [] },
};

async function openNested(user: ReturnType<typeof userEvent.setup>, row: RegExp, name: string) {
    await screen.findByRole('heading', { level: 1 });
    await user.click(screen.getByRole('button', { name: /^Settings/ }));
    const settings = await screen.findByRole('dialog', { name: 'Settings' });
    await user.click(within(settings).getByRole('button', { name: row }));
    return screen.findByRole('dialog', { name });
}

describe('the nested sheets over Settings', () => {
    it('draws As of as a partial sheet, as high as its content', async () => {
        const user = userEvent.setup();
        renderFrame({ kind: 'balances', search: 'kind=balances' });

        const sheet = await openNested(user, /As of/, 'As of');

        expect(sheet).toHaveClass('max-h-sheet-picker', 'h-auto');
        expect(sheet).not.toHaveClass('max-h-sheet-tall', 'h-full');
    });

    it('draws Benchmark as a partial sheet, as high as its list', async () => {
        const user = userEvent.setup();
        renderFrame({ kind: 'returns', search: 'kind=returns', benchmarks: [FUND_A], context: { seriesCurrency: 'USD' } });

        const sheet = await openNested(user, /Benchmark/, 'Benchmark');

        expect(sheet).toHaveClass('max-h-sheet-picker', 'h-auto');
        expect(sheet).not.toHaveClass('max-h-sheet-tall', 'h-full');
    });
});
