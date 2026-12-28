import { describe, expect, it } from 'vitest';
import { within } from '@testing-library/react';

import {
    CATEGORY, installPhoneRegisterHarness, renderAt, row, serve, settled,
} from './phoneRegisterTestKit';

/** The phone card's vertical rhythm, as the approved drawing sets it. jsdom has no layout,
 *  so a length is asserted as the classes that fix it. */

installPhoneRegisterHarness();

describe('a card\'s rhythm', () => {
    it('spaces the date line the same whether or not a chips row sits above it', async () => {
        serve({
            rows: [
                row({ payee: 'Plain' }),
                row({
                    payee: 'Chipped', categoryAccountId: CATEGORY, categoryAccountName: 'Dividends',
                    categoryAccountType: 'category', tags: ['Q4'],
                }),
            ],
        });
        renderAt();
        const [plain, chipped] = await settled();

        const dateLine = (card: HTMLElement) =>
            within(card).getByText('Balance').closest('div[class*="justify-between"]') as HTMLElement;
        for (const card of [plain!, chipped!]) {
            // 6px before the date line, which is 18px tall (13px text at 1.4).
            expect(dateLine(card)).toHaveClass('mt-1.5', 'text-[0.8125rem]', 'leading-[1.4]');
        }
        // The text lines are 22px tall with 2px between them, and the chips are 6px below.
        expect(within(plain!).getByText('Plain').parentElement).toHaveClass('mt-0.5', 'min-h-control-22px');
        expect(within(chipped!).getByText('Dividends').closest('div[class*="flex-wrap"]')).toHaveClass('mt-1.5');
        // The Balance figure is 13px like the date, not the body's 14px.
        expect(within(plain!).getByText('$6,750.55')).not.toHaveClass('text-sm');
    });

    it('seats the title line at 24px and the shares line at 22px, 2px below it', async () => {
        serve({ rows: [row({ payee: 'Plain' })] });
        renderAt();
        const [card] = await settled();

        const title = within(card!).getByText('Buy').closest('div[class*="min-h-control-24px"]');
        expect(title).not.toBeNull();
        expect(title).toHaveClass('flex', 'items-center', 'gap-2');
        const shares = within(card!).getByText(/@/).parentElement as HTMLElement;
        expect(shares).toHaveClass('mt-0.5', 'min-h-control-22px', 'items-center', 'gap-x-2');
    });
});
