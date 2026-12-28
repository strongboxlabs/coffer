import { describe, expect, it } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { sheetEntriesOpen } from '@/components/ui/sheetHistory';

import { missingRate } from '../../home/homeTestFixtures';
import { installBudgetHarness, monthOf, renderBudget, row, serve, settleSheetHistory } from './budgetPhoneTestKit';

// The harness's own contract: a test that ends with sheets open leaves no history pop behind for the
// next test (ADR-0132). Every name and figure is synthetic.

installBudgetHarness();

describe('settleSheetHistory', () => {
    it('returns only once the entries two stacked sheets gave back have been popped', async () => {
        const missing = missingRate('2026-12-22', 'EUR', 'USD');
        serve({
            month: monthOf([
                row('health', 'Health', { actual: null, typical: 111.11, mark: 111.11, rateUnavailable: [missing] }),
                row('home', 'Home', { actual: 200, typical: 200, mark: 200 }),
            ], { actualTotal: null, rateUnavailable: [missing] }),
        });
        const user = userEvent.setup();
        renderBudget('phone');
        await user.click(await screen.findByRole('button', { name: 'Health' }));
        const sheet = await screen.findByRole('dialog', { name: 'Health' });
        await user.click(within(sheet).getAllByRole('button', { name: 'no rate' })[0]!);
        await screen.findByRole('dialog', { name: 'No rate' });
        expect(sheetEntriesOpen()).toBe(2);

        await settleSheetHistory();

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(sheetEntriesOpen()).toBe(0);
        // Nothing is still on its way: a pop that arrives after the settle is the next test's to fight.
        let late = 0;
        const count = () => { late += 1; };
        window.addEventListener('popstate', count);
        try {
            await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 150)); });
        } finally {
            window.removeEventListener('popstate', count);
        }
        expect(late).toBe(0);
    });
});
