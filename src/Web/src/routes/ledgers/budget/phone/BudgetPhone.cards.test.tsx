import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { missingRate } from '../../home/homeTestFixtures';
import { installBudgetHarness, LADDER, monthOf, renderBudget, row, serve } from './budgetPhoneTestKit';

// The By category panel of the phone Budget: the category cards, their tree, the over-target sentence
// and the Total. Every name and figure is synthetic.

installBudgetHarness();

/** The By category panel, once the month has been read. */
async function byCategory(): Promise<HTMLElement> {
    const heading = await screen.findByRole('heading', { level: 2, name: 'By category' });
    return heading.closest('div.bg-surface') as HTMLElement;
}

/** The card a category's open button sits in. */
const cardOf = (name: string) => screen.getByRole('button', { name }).parentElement as HTMLElement;

describe('the cards', () => {
    it('lists the roots in the API\'s order, with sub-categories hidden and counted beside a collapsed parent', async () => {
        serve();
        renderBudget('phone');
        const panel = within(await byCategory());

        const names = (await panel.findAllByRole('button', { name: /^(Food|Home|Health|Uncategorized|Groceries|Dining)$/ }))
            .map((b) => b.getAttribute('aria-label'));
        expect(names).toEqual(['Food', 'Home', 'Health', 'Uncategorized']);
        expect(within(cardOf('Food')).getByText('+2')).toBeInTheDocument();
        expect(within(cardOf('Home')).getByText('+2')).toBeInTheDocument();
        expect(within(cardOf('Health')).queryByText(/^\+\d/)).toBeNull();
        expect(panel.getByRole('button', { name: 'Show sub-categories of Food' })).toHaveAttribute('aria-expanded', 'false');
    });

    it('draws a 44px toggle for a parent and none for a leaf', async () => {
        serve();
        renderBudget('phone');
        const panel = within(await byCategory());

        const toggle = await panel.findByRole('button', { name: 'Show sub-categories of Food' });
        expect(toggle.className).toContain('size-control-44px');
        expect(toggle).toHaveTextContent('▸');
        expect(panel.queryByRole('button', { name: 'Show sub-categories of Health' })).toBeNull();
    });

    it('opens a parent in place, children by spend, and lets many be open at once', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');
        const panel = within(await byCategory());

        await user.click(await panel.findByRole('button', { name: 'Show sub-categories of Food' }));
        await user.click(panel.getByRole('button', { name: 'Show sub-categories of Home' }));

        const order = panel.getAllByRole('button', { name: /^(Food|Groceries|Dining|Home|Rent|Utilities|Health)$/ })
            .map((b) => b.getAttribute('aria-label'));
        // Largest spend first under each parent: Groceries before Dining; Rent before Utilities.
        expect(order).toEqual(['Food', 'Groceries', 'Dining', 'Home', 'Rent', 'Utilities', 'Health']);
        expect(panel.getByRole('button', { name: 'Hide sub-categories of Food' })).toHaveAttribute('aria-expanded', 'true');
        expect(panel.getByRole('button', { name: 'Hide sub-categories of Food' })).toHaveTextContent('▾');
        // An open parent no longer carries its +N.
        expect(within(cardOf('Food')).queryByText('+2')).toBeNull();

        await user.click(panel.getByRole('button', { name: 'Hide sub-categories of Food' }));
        expect(panel.queryByRole('button', { name: 'Groceries' })).toBeNull();
        expect(panel.getByRole('button', { name: 'Rent' })).toBeInTheDocument();
    });

    it('indents 12px per level with no cap', async () => {
        const deep = [
            row('a', 'Level A', { actual: 400, typical: 400, mark: 400 }),
            row('b', 'Level B', { parentId: 'a', actual: 300, typical: 300, mark: 300 }),
            row('c', 'Level C', { parentId: 'b', actual: 200, typical: 200, mark: 200 }),
            row('d', 'Level D', { parentId: 'c', actual: 100, typical: 100, mark: 100 }),
        ];
        serve({ month: monthOf(deep) });
        const user = userEvent.setup();
        renderBudget('phone');
        const panel = within(await byCategory());
        for (const name of ['Level A', 'Level B', 'Level C']) {
            await user.click(await panel.findByRole('button', { name: `Show sub-categories of ${name}` }));
        }

        const indent = (name: string) => (cardOf(name) as HTMLElement).style.paddingLeft;
        expect(['Level A', 'Level B', 'Level C', 'Level D'].map(indent)).toEqual(['0rem', '0.75rem', '1.5rem', '2.25rem']);
    });

    it('prints Target and the Difference in the desktop\'s faces: typed solid, derived muted italic, over in danger', async () => {
        serve();
        renderBudget('phone');
        await byCategory();

        const food = cardOf('Food'); // a derived mark, over
        expect(food).toHaveTextContent('Target $555.55 · +$111.11');
        const derived = within(food).getByText('$555.55');
        expect(derived.className).toContain('italic');
        expect(within(food).getByText('+$111.11').className).toContain('text-state-danger');

        const under = cardOf('Home');
        expect(under).toHaveTextContent('Target $1,555.56 · −$1,222.23');
        expect(within(under).getByText('−$1,222.23').className).toContain('text-text-muted');
        expect(within(under).getByText('−$1,222.23').className).not.toContain('text-state-danger');
    });

    it('prints a typed target solid', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');
        await user.click(await screen.findByRole('button', { name: 'Show sub-categories of Food' }));

        const groceries = cardOf('Groceries');
        expect(groceries).toHaveTextContent('Target $333.33 · +$111.11');
        expect(within(groceries).getByText('$333.33').className).not.toContain('italic');
    });

    it('prints "—" for no mark and "new" for a category with no history and no target, and a neutral dot for Uncategorized', async () => {
        serve();
        renderBudget('phone');
        await byCategory();

        const uncategorized = cardOf('Uncategorized');
        expect(uncategorized).toHaveTextContent('Target — · new');
        const dot = (name: string) => cardOf(name).querySelector('[aria-hidden="true"].rounded-full') as HTMLElement;
        expect(dot('Uncategorized').className).not.toBe(dot('Health').className);
        expect(dot('Food').className).toContain('size-fixed-8px');
    });

    it('prints "—" for a category exactly on its mark', async () => {
        serve({ month: monthOf([row('food', 'Food', { actual: 100, typical: 100, mark: 100 })]) });
        renderBudget('phone');
        await byCategory();

        expect(cardOf('Food')).toHaveTextContent('Target $100.00 · —');
    });

    it('reads "no rate" for a spend that needs a missing rate and draws the tick alone', async () => {
        const missing = missingRate('2026-12-22', 'EUR', 'USD');
        serve({
            month: monthOf([
                row('food', 'Food', { actual: null, typical: 555.55, mark: 555.55, rateUnavailable: [missing] }),
                row('health', 'Health', { actual: 123.45, typical: 111.11, mark: 111.11 }),
            ], { actualTotal: null, scheduledTotal: null, rateUnavailable: [missing] }),
        });
        renderBudget('phone');
        await byCategory();

        const food = cardOf('Food');
        expect(within(food).getAllByText('no rate').length).toBeGreaterThanOrEqual(1);
        // No run: the bar draws the mark's tick and nothing accent-coloured.
        expect(food.querySelector('.bg-accent')).toBeNull();
        expect(food.querySelector('.bg-border-strong')).not.toBeNull();
        // The run of a row with a spend is there.
        expect(cardOf('Health').querySelector('.bg-accent')).not.toBeNull();
    });

    it('never cuts Spent: the name gives way and the figure holds its width', async () => {
        const long = 'A category named at a length no phone could ever draw on one line without cutting it';
        serve({ month: monthOf([row('long', long, { actual: 12_345.67, typical: 10_000, mark: 10_000 })]) });
        renderBudget('phone');
        await byCategory();

        const card = cardOf(long);
        const name = within(card).getByText(long);
        expect(name.className).toContain('min-w-0');
        expect(name.className).toContain('truncate');
        const figure = within(card).getByText('$12,345.67');
        expect(figure.className).toContain('shrink-0');
        expect(figure.className).toContain('whitespace-nowrap');
    });
});

describe('over target', () => {
    it('says so in words with the full paths, as the desktop does', async () => {
        serve();
        renderBudget('phone');
        const panel = within(await byCategory());

        const sentence = await panel.findByText(/categories are over target/);
        expect(sentence.parentElement).toHaveTextContent('2 categories are over target — Food, Health.');
        expect(sentence.parentElement!.className).toContain('text-[0.8125rem]');
    });

    it('names at most three and counts the rest', async () => {
        const many = ['a', 'b', 'c', 'd', 'e'].map((id, i) =>
            row(id, `Category ${id.toUpperCase()}`, { actual: 200 - i, typical: 100, mark: 100 }));
        serve({ month: monthOf(many) });
        renderBudget('phone');

        expect(await screen.findByText(/5 categories are over target/)).toBeInTheDocument();
        expect(screen.getByText(/ and 2 more\./)).toBeInTheDocument();
    });

    it('draws no sentence when nothing is over', async () => {
        serve({ month: monthOf([row('food', 'Food', { actual: 50, typical: 100, mark: 100 })]) });
        renderBudget('phone');
        await byCategory();

        expect(screen.getByRole('button', { name: 'Food' })).toBeInTheDocument();
        expect(screen.queryByText(/over target/)).toBeNull();
    });
});

describe('the Total card', () => {
    it('prints Total, the month\'s spend, what is scheduled and what is usual, and cannot be tapped', async () => {
        serve({ month: monthOf(LADDER, { scheduledTotal: 123.45, typicalTotal: 2_222.22 }) });
        renderBudget('phone');
        const panel = within(await byCategory());

        const total = (await panel.findByText('Total')).parentElement!.parentElement as HTMLElement;
        expect(total).toHaveTextContent('Total$1,234.56');
        expect(total).toHaveTextContent('incl. $123.45 scheduled · usually $2,222.22');
        expect(within(total).queryByRole('button')).toBeNull();
    });

    it('says "no history" for a ledger with nothing to average', async () => {
        serve({ month: monthOf([row('food', 'Food', { actual: 40, typical: null, mark: null })], { typicalTotal: null }) });
        renderBudget('phone');
        const panel = within(await byCategory());

        expect(await panel.findByText('no history')).toBeInTheDocument();
    });

    it('reads "no rate" as a 44px button when the total needs a missing rate', async () => {
        const missing = missingRate('2026-12-22', 'EUR', 'USD');
        serve({
            month: monthOf([row('food', 'Food', { actual: null, rateUnavailable: [missing] })], {
                actualTotal: null, scheduledTotal: null, typicalTotal: 2_222.22, rateUnavailable: [missing],
            }),
        });
        renderBudget('phone');
        const panel = within(await byCategory());

        const total = (await panel.findByText('Total')).parentElement as HTMLElement;
        const button = within(total).getByRole('button', { name: 'no rate' });
        expect(button.className).toContain('min-h-control-44px');
    });
});
