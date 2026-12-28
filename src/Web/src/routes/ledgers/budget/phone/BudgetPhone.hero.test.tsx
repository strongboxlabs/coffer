import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PROJECTION_LEGEND } from '../cumulative';
import { fxPair, missingRate } from '../../home/homeTestFixtures';
import { installBudgetHarness, LADDER, monthOf, renderBudget, row, serve } from './budgetPhoneTestKit';

// The "All categories" panel of the phone Budget: figures first, then the chart, and the five
// states of the hero. Every name and figure is synthetic.

installBudgetHarness();

/** The All categories panel, once the month has been read. */
async function allCategories(): Promise<HTMLElement> {
    const heading = await screen.findByRole('heading', { level: 2, name: 'All categories' });
    return heading.closest('div.bg-surface') as HTMLElement;
}

/** The curve: the one `img` of the panel. */
const chartOf = () => screen.getByRole('img', { name: /spent/ });

describe('the figures and the chart', () => {
    it('prints Spent, the ceiling, the projection and the crossing sentence before the chart', async () => {
        // This month has spent a great deal early and usually spends more by the 28th: it will cross.
        serve({
            month: monthOf(LADDER, {
                dailyActual: [{ categoryId: 'food', day: 3, amount: 2_000 }],
                dailyNormal: [{ categoryId: 'food', day: 3, amount: 1_000 }, { categoryId: 'food', day: 28, amount: 1_500 }],
            }),
        });
        renderBudget('phone');

        const panel = within(await allCategories());
        const spent = await panel.findByText('$1,234.56');
        expect(spent.className).toContain('font-mono');
        expect(panel.getByText('of $2,222.22')).toBeInTheDocument();
        expect(panel.getByText('on track for, by month end')).toBeInTheDocument();
        expect(panel.getByText('If the rest of the month goes as usual, you cross it on the 28th.')).toBeInTheDocument();
        // Divergence from the desktop (the chart first below its wide breakpoint): the figure leads.
        expect(spent.compareDocumentPosition(chartOf()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(panel.getByText('on track for, by month end').compareDocumentPosition(chartOf()) & Node.DOCUMENT_POSITION_FOLLOWING)
            .toBeTruthy();
    });

    it('draws the chart at the desktop\'s 176px with the desktop\'s axis numerals', async () => {
        serve();
        renderBudget('phone');
        const panel = within(await allCategories());
        await panel.findByText('$1,234.56');

        expect(document.querySelector('.h-fixed-176px')).not.toBeNull();
        const axis = panel.getByText('16').parentElement as HTMLElement;
        expect(axis.textContent).toBe('11631');
        expect(chartOf().getAttribute('aria-label')).toContain('$1,234.56 spent');
    });

    it('names the band at 13px in the head, and the legend when a bill or refund is scheduled', async () => {
        serve({
            month: monthOf(LADDER, {
                scheduledTotal: 123.45,
                dailyActual: [{ categoryId: 'food', day: 3, amount: 1_111.11 }, { categoryId: 'food', day: 28, amount: 123.45 }],
            }),
        });
        renderBudget('phone');

        const band = await screen.findByText('shaded band = your last 3 months, same days');
        expect(band.className).toContain('text-[0.8125rem]');
        const legend = screen.getByText(PROJECTION_LEGEND);
        expect(legend.className).toContain('text-[0.8125rem]');
        expect(screen.getByText('of $2,222.22 · incl. $123.45 scheduled')).toBeInTheDocument();
    });

    it('prints the projection in danger once it is past the ceiling', async () => {
        serve({
            month: monthOf([row('food', 'Food', { actual: 1_800, typical: 1_000, mark: 1_000 })], {
                typicalTotal: 1_000,
                dailyActual: [{ categoryId: 'food', day: 3, amount: 1_800 }],
                dailyNormal: [{ categoryId: 'food', day: 3, amount: 1_000 }],
            }),
        });
        renderBudget('phone');

        const projected = (await screen.findByText('on track for, by month end')).previousElementSibling as HTMLElement;
        expect(projected.className).toContain('text-state-danger');
    });
});

describe('the five figure states', () => {
    it('month over: no projection, no crossing and no legend', async () => {
        serve({ month: monthOf(LADDER, { elapsedDays: 31, scheduledTotal: 0 }) });
        renderBudget('phone');

        const panel = within(await allCategories());
        await panel.findByText('$1,234.56');
        expect(panel.queryByText('on track for, by month end')).toBeNull();
        expect(panel.queryByText(PROJECTION_LEGEND)).toBeNull();
        expect(panel.getByText(/^Finished inside it\.$|^Past the ceiling since/)).toBeInTheDocument();
    });

    it('month not started: no projection, no crossing and no legend', async () => {
        serve({
            month: monthOf([row('food', 'Food', { actual: 0, typical: 1_000, mark: 1_000 })], {
                elapsedDays: 0, actualTotal: 0, typicalTotal: 1_000, latestMonthWithSpending: null,
                dailyActual: [], dailyNormal: [{ categoryId: 'food', day: 3, amount: 1_000 }],
            }),
        });
        renderBudget('phone');

        expect(await screen.findByText('of $1,000.00')).toBeInTheDocument();
        expect(screen.queryByText('on track for, by month end')).toBeNull();
        expect(screen.queryByText(PROJECTION_LEGEND)).toBeNull();
        expect(screen.queryByText(/you cross it|Past the ceiling|inside it/)).toBeNull();
    });

    it('no ceiling: the caption reads "spent"', async () => {
        serve({
            month: monthOf([row('food', 'Food', { actual: 40, typical: null, mark: null })], {
                typicalTotal: null,
                dailyActual: [{ categoryId: 'food', day: 3, amount: 40 }], dailyNormal: [],
            }),
        });
        renderBudget('phone');

        const panel = within(await allCategories());
        expect((await panel.findAllByText('$40.00'))[0]).toBeInTheDocument();
        expect(panel.getByText('spent')).toBeInTheDocument();
        expect(panel.queryByText(/^of \$/)).toBeNull();
    });

    describe('a missing rate', () => {
        const missing = missingRate('2026-12-22', 'EUR', 'USD');
        const serveMissing = () => serve({
            fxRates: {
                reportingCurrency: 'USD',
                pairs: [fxPair({ fromCurrency: 'EUR', toCurrency: 'USD', fetchedThroughDate: '2026-12-24', coveredThroughDate: '2026-12-24' })],
            },
            month: monthOf([
                row('food', 'Food', { actual: null, rateUnavailable: [missing] }),
                row('health', 'Health', { actual: 123.45, typical: 111.11, mark: 111.11 }),
            ], { actualTotal: null, scheduledTotal: null, rateUnavailable: [missing] }),
        });

        it('draws no chart: Spent is a 44px "no rate" button and the note names the pair and day', async () => {
            serveMissing();
            renderBudget('phone');

            const panel = (await screen.findByRole('heading', { level: 2, name: 'All categories' })).closest('div.bg-surface') as HTMLElement;
            const button = await within(panel).findByRole('button', { name: 'no rate' });
            expect(button.className).toContain('min-h-control-44px');
            expect(screen.queryByRole('img', { name: /spent/ })).toBeNull();
            expect(await within(panel).findByText(/No EUR to USD rate for Dec 22, 2026\./)).toBeInTheDocument();
            expect(within(panel).getByText(/Rates are fetched through Dec 24\./)).toBeInTheDocument();
            expect(within(panel).getByRole('link', { name: 'Exchange rates →' })).toBeInTheDocument();
        });

        it('opens the sheet that names the missing pair and day, and Back closes only it', async () => {
            serveMissing();
            renderBudget('phone');
            const user = userEvent.setup();
            const panel = (await screen.findByRole('heading', { level: 2, name: 'All categories' })).closest('div.bg-surface') as HTMLElement;

            await user.click(await within(panel).findByRole('button', { name: 'no rate' }));

            const sheet = await screen.findByRole('dialog', { name: 'No rate' });
            expect(within(sheet).getByText(/No EUR to USD rate for Dec 22, 2026/)).toBeInTheDocument();
            await user.click(within(sheet).getByRole('button', { name: 'Close' }));
            expect(screen.queryByRole('dialog')).toBeNull();
        });
    });
});
