import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { fxPair, missingRate } from '../../home/homeTestFixtures';
import { installBudgetHarness, LADDER, monthOf, renderBudget, row, serve } from './budgetPhoneTestKit';

// The category sheet of the phone Budget: what a card opens, who may set a target in it, and how it
// stacks and leaves. Every name and figure is synthetic.

installBudgetHarness();

const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

/** Taps a card (its overlay button) and returns the sheet that opens. */
async function openSheet(user: ReturnType<typeof userEvent.setup>, name: string): Promise<HTMLElement> {
    await user.click(await screen.findByRole('button', { name }));
    return screen.findByRole('dialog', { name });
}

/** Lets what a Back gave back arrive, as the browser's history delivers it a task later. */
const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 150)); });

/** Presses the browser's Back and counts the `popstate` events it took to settle. */
async function pressBack(): Promise<number> {
    let pops = 0;
    const count = () => { pops += 1; };
    window.addEventListener('popstate', count);
    try {
        await act(async () => {
            window.history.back();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        });
        await settle();
    } finally {
        window.removeEventListener('popstate', count);
    }
    return pops;
}

describe('opening the sheet', () => {
    it('opens as a tall sheet with the grab bar, the leaf as its title and the full path under it', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');
        await user.click(await screen.findByRole('button', { name: 'Show sub-categories of Food' }));

        const sheet = await openSheet(user, 'Groceries');

        expect(grabBarOf(sheet)).not.toBeNull();
        expect(within(sheet).getByRole('heading', { level: 2, name: 'Groceries' })).toBeInTheDocument();
        expect(within(sheet).getByText('Food/Groceries')).toBeInTheDocument();
        expect(sheet.className).toContain('max-h-sheet-tall');
    });

    it('titles a root with its own name under it', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');

        const sheet = await openSheet(user, 'Health');

        expect(within(sheet).getByRole('heading', { level: 2, name: 'Health' })).toBeInTheDocument();
        expect(within(sheet).getAllByText('Health')).toHaveLength(2);
    });

    it('prints Spent, the Difference as the card prints it, and the bar', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');

        const sheet = await openSheet(user, 'Health');

        const spent = within(sheet).getByText('Spent').parentElement as HTMLElement;
        expect(spent).toHaveTextContent('Spent$123.45');
        // A read row takes the drawn 44px; the 48px is for the field and the two buttons.
        expect(spent).toHaveClass('min-h-control-44px');
        expect(spent).not.toHaveClass('min-h-control-48px');
        const difference = within(sheet).getByText('Difference').parentElement as HTMLElement;
        expect(difference).toHaveTextContent('Difference+$12.34');
        expect(within(difference).getByText('+$12.34').className).toContain('text-state-danger');
        expect(sheet.querySelector('.bg-state-danger.min-w-fixed-6px')).not.toBeNull();
    });

    it('opens on a tap anywhere on the card but its toggle, which only shows the sub-categories', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');

        await user.click(await screen.findByRole('button', { name: 'Show sub-categories of Food' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(await screen.findByRole('button', { name: 'Groceries' })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Food' }));
        expect(await screen.findByRole('dialog', { name: 'Food' })).toBeInTheDocument();
    });

    it('is closed by its Close button, which leaves the page as it was', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        await user.click(within(sheet).getByRole('button', { name: 'Close' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('heading', { level: 1, name: 'Budget' })).toBeInTheDocument();
    });
});

describe('who may set a target', () => {
    it('gives an owner the field and both buttons on a stored target, with the desktop\'s words under it', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');
        await user.click(await screen.findByRole('button', { name: 'Show sub-categories of Food' }));

        const sheet = await openSheet(user, 'Groceries');

        const field = within(sheet).getByRole('spinbutton', { name: 'Target for Groceries' });
        expect(field).toHaveValue(333.33);
        expect(field.className).toContain('h-control-48px');
        expect(field.className).toContain('text-base');
        expect(within(sheet).getByText('Your target. Clear it to go back to the usual.')).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Save target' }).className).toContain('h-control-48px');
        expect(within(sheet).getByRole('button', { name: 'Clear target' }).className).toContain('h-control-48px');
        expect(within(sheet).getByRole('button', { name: 'Save target' })).toBeDisabled();
    });

    it('stacks Save target over Clear target, each full width, in the body', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');
        await user.click(await screen.findByRole('button', { name: 'Show sub-categories of Food' }));
        const sheet = await openSheet(user, 'Groceries');

        const save = within(sheet).getByRole('button', { name: 'Save target' });
        const clear = within(sheet).getByRole('button', { name: 'Clear target' });

        expect(save.className).toContain('w-full');
        expect(clear.className).toContain('w-full');
        expect(save.parentElement).toBe(clear.parentElement);
        expect(save.compareDocumentPosition(clear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // The body's: not the sheet's docked footer (a footer would sit after the scrolling body).
        expect(save.closest('.border-t.bg-surface.pb-safe')).toBeNull();
    });

    it('draws an owner the field on an unset row, empty, with no Clear target and the usual words', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');

        const sheet = await openSheet(user, 'Health');

        expect(within(sheet).getByRole('spinbutton', { name: 'Target for Health' })).toHaveValue(null);
        expect(within(sheet).queryByRole('button', { name: 'Clear target' })).toBeNull();
        expect(within(sheet).getByText('unset = average of the 3 months before December 2026')).toBeInTheDocument();
    });

    it('draws an editor the same sheet', async () => {
        serve({ role: 'editor' });
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        expect(await within(sheet).findByRole('spinbutton', { name: 'Target for Health' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Save target' })).toBeInTheDocument();
    });

    it('draws a viewer every figure and no field, no button and no "Clear it" words', async () => {
        const stub = serve({ role: 'viewer' });
        const user = userEvent.setup();
        renderBudget('phone');
        await user.click(await screen.findByRole('button', { name: 'Show sub-categories of Food' }));
        // The role comes from the ledger list: an absence means something only once it has answered.
        await waitFor(() => expect(stub.callsTo('GET', /^\/api\/ledgers$/).length).toBeGreaterThan(0));
        await settle();
        const sheet = await openSheet(user, 'Groceries');

        expect(within(sheet).getByText('Spent').parentElement).toHaveTextContent('Spent$444.44');
        expect(within(sheet).getByText('Target').parentElement).toHaveTextContent('Target$333.33');
        expect(within(sheet).getByText('Difference').parentElement).toHaveTextContent('Difference+$111.11');
        expect(within(sheet).queryByRole('spinbutton')).toBeNull();
        expect(within(sheet).queryByRole('button', { name: /Save target|Clear target/ })).toBeNull();
        expect(within(sheet).queryByText(/Clear it to go back to the usual/)).toBeNull();
        expect(within(sheet).queryByText(/on the desktop layout/)).toBeNull();
    });

    it('tells a viewer what an italic figure is', async () => {
        const stub = serve({ role: 'viewer' });
        const user = userEvent.setup();
        renderBudget('phone');
        await waitFor(() => expect(stub.callsTo('GET', /^\/api\/ledgers$/).length).toBeGreaterThan(0));
        await settle();

        const sheet = await openSheet(user, 'Health');

        expect(within(sheet).getByText('unset = average of the 3 months before December 2026')).toBeInTheDocument();
        expect(within(sheet).getByText('$111.11').className).toContain('italic');
    });
});

describe('a row another target blocks', () => {
    it('prints the desktop\'s sentence naming the BLOCKER and draws no field and no button', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');
        // Food has no target of its own, but its child Groceries holds one, and one target covers everything beneath it.
        const sheet = await openSheet(user, 'Food');

        expect(await within(sheet).findByText(
            '“Groceries” already has a target for this month, and one target covers everything beneath it. Clear that one to set this.',
        )).toBeInTheDocument();
        expect(within(sheet).queryByRole('spinbutton')).toBeNull();
        expect(within(sheet).queryByRole('button', { name: /Save target|Clear target/ })).toBeNull();
        // The figure is in the subtle disabled face.
        expect(within(sheet).getByText('$555.55').parentElement!.className).toContain('text-text-subtle');
    });

    it('draws the same row for a viewer with no sentence', async () => {
        const stub = serve({ role: 'viewer' });
        const user = userEvent.setup();
        renderBudget('phone');
        await waitFor(() => expect(stub.callsTo('GET', /^\/api\/ledgers$/).length).toBeGreaterThan(0));
        await settle();

        const sheet = await openSheet(user, 'Food');

        expect(within(sheet).getByText('Target').parentElement).toHaveTextContent('Target$555.55');
        expect(within(sheet).queryByText(/already has a target/)).toBeNull();
    });
});

describe('a target stored in a currency with no rate', () => {
    const missing = missingRate('2026-12-31', 'EUR', 'USD');
    const unconverted = () => serve({
        fxRates: { reportingCurrency: 'USD', pairs: [fxPair({ fromCurrency: 'EUR', toCurrency: 'USD' })] },
        month: monthOf([
            row('health', 'Health', {
                actual: 123.45, typical: 111.11, target: null, targetCurrencyCode: 'EUR', mark: null,
                targetVersion: 2, rateUnavailable: [missing],
            }),
            row('home', 'Home', { actual: 200, typical: 200, mark: 200 }),
        ], { rateUnavailable: [missing] }),
    });

    it('opens empty with the desktop\'s words for it, offers Clear target and keeps Save off', async () => {
        unconverted();
        const user = userEvent.setup();
        renderBudget('phone');

        const sheet = await openSheet(user, 'Health');

        expect(within(sheet).getByRole('spinbutton', { name: 'Target for Health' })).toHaveValue(null);
        expect(within(sheet).getByText('This target is in EUR and has no rate for this month.')).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Clear target' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Save target' })).toBeDisabled();
        // The old placeholder's words are gone.
        expect(within(sheet).getByRole('spinbutton', { name: 'Target for Health' })).not.toHaveAttribute('placeholder', 'Enter clears');
    });

    it('opens the sheet that names the pair from the figure that needs it', async () => {
        unconverted();
        const user = userEvent.setup();
        renderBudget('phone');
        const sheet = await openSheet(user, 'Health');

        await user.click(within(sheet).getAllByRole('button', { name: 'no rate' })[0]!);

        const noRate = await screen.findByRole('dialog', { name: 'No rate' });
        expect(within(noRate).getByText(/No EUR to USD rate for Dec 31, 2026/)).toBeInTheDocument();
        // It stacks over the category's sheet.
        expect(screen.getByRole('dialog', { name: 'Health' })).toBeInTheDocument();
    });
});

describe('the sheets stack and leave', () => {
    const missing = missingRate('2026-12-22', 'EUR', 'USD');
    const withMissing = () => serve({
        month: monthOf([
            row('health', 'Health', { actual: null, typical: 111.11, mark: 111.11, rateUnavailable: [missing] }),
            row('home', 'Home', { actual: 200, typical: 200, mark: 200 }),
        ], { actualTotal: null, rateUnavailable: [missing] }),
    });

    it('closes only the top sheet on Back', async () => {
        withMissing();
        const user = userEvent.setup();
        renderBudget('phone', { browserHistory: true });
        const sheet = await openSheet(user, 'Health');
        await user.click(within(sheet).getAllByRole('button', { name: 'no rate' })[0]!);
        await screen.findByRole('dialog', { name: 'No rate' });

        expect(await pressBack()).toBe(1);

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'No rate' })).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Health' })).toBeInTheDocument();

        expect(await pressBack()).toBe(1);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('heading', { level: 1, name: 'Budget' })).toBeInTheDocument();
    });

    it('closes the sheet of a row that is gone after a refetch', async () => {
        const state = { rows: LADDER };
        serve({ month: () => monthOf(state.rows) });
        const user = userEvent.setup();
        const { queryClient } = renderBudget('phone');
        await openSheet(user, 'Health');

        state.rows = LADDER.filter((r) => r.categoryId !== 'health');
        await queryClient.invalidateQueries({ queryKey: ['budget-progress'] });

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByRole('button', { name: 'Health' })).toBeNull();
        // And it stays closed if the row comes back.
        state.rows = LADDER;
        await queryClient.invalidateQueries({ queryKey: ['budget-progress'] });
        expect(await screen.findByRole('button', { name: 'Health' })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('follows the figures of a refetch while it is open', async () => {
        const state = { rows: LADDER };
        serve({ month: () => monthOf(state.rows) });
        const user = userEvent.setup();
        const { queryClient } = renderBudget('phone');
        const sheet = await openSheet(user, 'Health');
        expect(within(sheet).getByText('Spent').parentElement).toHaveTextContent('Spent$123.45');

        state.rows = LADDER.map((r) => (r.categoryId === 'health' ? { ...r, actual: 200 } : r));
        await queryClient.invalidateQueries({ queryKey: ['budget-progress'] });

        await waitFor(() => expect(within(screen.getByRole('dialog', { name: 'Health' })).getByText('Spent').parentElement)
            .toHaveTextContent('Spent$200.00'));
    });
});

describe('the register link', () => {
    it('opens the category\'s register with its sub-categories and leaves no spare history entry', async () => {
        serve({
            transactions: () => ({ lines: [{
                headerId: 'h1', postedAt: '2026-12-23T00:00:00Z', payee: 'Payee 1', accountId: 'a', accountName: 'Checking A',
                counterpartyAccountId: null, counterpartyAccountName: null, amount: 12.34, memo: null, status: null,
                legId: 'l1', currencyCode: 'USD',
            }] }),
        });
        const user = userEvent.setup();
        const { router } = renderBudget('phone', { browserHistory: true });
        const sheet = await openSheet(user, 'Health');
        const link = await within(sheet).findByRole('link', { name: 'Open the register' });
        expect(link.className).toContain('min-h-control-44px');
        expect(link.getAttribute('href')).toContain('/accounts/health');
        expect(link.getAttribute('href')).toContain('subcategories=true');

        await user.click(link);

        expect(await screen.findByRole('heading', { name: /Elsewhere .*accounts/ })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await settle();
        expect(router.state.location.search).toEqual({ subcategories: true });

        // One Back returns to the budget: the sheet left no entry of its own between the two pages.
        expect(await pressBack()).toBe(1);
        expect(await screen.findByRole('heading', { level: 1, name: 'Budget' })).toBeInTheDocument();
        expect(router.state.location.pathname).toMatch(/\/budget$/);
    });
});
