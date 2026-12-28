import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';

import { installBudgetHarness, renderBudget, serve } from './budgetPhoneTestKit';

// The phone Budget's spacing (ADR-0135, "Budget on a phone"): 16px under the title bar, between the note,
// the month control and the panels, and the month control's text at the phone's size. Every name and
// figure is synthetic.

installBudgetHarness();

describe('the page spacing', () => {
    it('starts 16px under the title bar and puts 16px between the note, the month control and the panels', async () => {
        serve();
        renderBudget('phone');

        const note = await screen.findByText('What you spent this month, beside what you usually spend.');
        const page = note.closest('.pt-4');
        expect(page).toHaveClass('space-y-4', 'px-4');

        const panels = (await screen.findByRole('heading', { level: 2, name: 'All categories' })).closest('.space-y-4');
        expect(panels).not.toBeNull();
        expect(panels).not.toBe(page);
    });

    it('draws the month label at 15px and This month at 14px', async () => {
        serve();
        renderBudget('phone');

        expect(await screen.findByText('December 2026')).toHaveClass('text-[0.9375rem]');
        expect(screen.getByRole('button', { name: 'This month' })).toHaveClass('text-sm');
    });
});
