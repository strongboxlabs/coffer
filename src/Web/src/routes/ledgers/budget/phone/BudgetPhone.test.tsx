import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import { account, CHECKING, LEDGER } from '../../home/homeTestFixtures';
import { installBudgetHarness, LADDER, monthOf, PROGRESS, renderBudget, serve } from './budgetPhoneTestKit';

// The phone Budget page: its title bar, subtitle, month control and the ladder of states, through the
// real page and API client with the server mocked at fetch. Every name and figure is synthetic.

installBudgetHarness();

/** The class list of the element holding `text`. */
const classesOf = (text: string | RegExp) => screen.getByText(text).className;

describe('the page chrome', () => {
    it('has the Menu button and the title "Budget", under the desktop subtitle at 13px', async () => {
        serve();
        renderBudget('phone');

        expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
        expect(await screen.findByRole('heading', { level: 1, name: 'Budget' })).toBeInTheDocument();
        expect(classesOf('What you spent this month, beside what you usually spend.')).toContain('text-[0.8125rem]');
    });

    it('draws the ledger conversion note at 13px when an account is in another currency', async () => {
        serve({
            accounts: [
                account({ id: CHECKING, name: 'Checking A', accountType: 'bank' }),
                account({ id: 'acct-eur', name: 'Savings E', accountType: 'bank', currencyCode: 'EUR' }),
            ],
        });
        renderBudget('phone');

        const note = await screen.findByText(/converted at the rate for each figure's date/);
        expect(note.className).toContain('text-[0.8125rem]');
        expect(note.className).not.toContain('text-xs');
        expect(within(note).getByRole('link', { name: 'Exchange rates →' })).toBeInTheDocument();
    });

    it('draws no conversion note when every account is in the reporting currency', async () => {
        serve();
        renderBudget('phone');

        await screen.findByRole('heading', { level: 2, name: 'All categories' });
        expect(screen.queryByText(/converted at the rate for each figure's date/)).toBeNull();
    });
});

describe('the month control', () => {
    it('is a 44px row: Previous month, the month, Next month and This month, which is off on the current month', async () => {
        serve();
        renderBudget('phone');

        const previous = await screen.findByRole('button', { name: 'Previous month' });
        const next = screen.getByRole('button', { name: 'Next month' });
        const thisMonth = screen.getByRole('button', { name: 'This month' });
        expect(screen.getByText('December 2026')).toBeInTheDocument();
        for (const control of [previous, next]) expect(control.className).toContain('size-control-44px');
        expect(thisMonth.className).toContain('h-control-44px');
        expect(thisMonth).toBeDisabled();
    });

    it('steps with replace and drops the param for the current month, so Back never walks months', async () => {
        serve();
        const { router } = renderBudget('phone', { browserHistory: true });
        const user = userEvent.setup();
        await screen.findByRole('heading', { level: 2, name: 'All categories' });
        const entries = window.history.length;

        await user.click(screen.getByRole('button', { name: 'Previous month' }));
        await screen.findByText('November 2026');
        expect(router.state.location.search).toEqual({ month: '2026-11' });
        expect(window.history.length).toBe(entries);

        await user.click(screen.getByRole('button', { name: 'Next month' }));
        await screen.findByText('December 2026');
        expect(router.state.location.search).toEqual({});
        expect(window.history.length).toBe(entries);
        expect(screen.getByRole('button', { name: 'This month' })).toBeDisabled();
    });

    it('returns to the current month with This month, which is then off', async () => {
        serve();
        const { router } = renderBudget('phone', { search: '?month=2026-09' });
        const user = userEvent.setup();
        await screen.findByText('September 2026');

        await user.click(screen.getByRole('button', { name: 'This month' }));

        await screen.findByText('December 2026');
        expect(router.state.location.search).toEqual({});
    });

    it('closes what the month had open when the month changes: expanded cards and the open sheet', async () => {
        serve();
        const user = userEvent.setup();
        renderBudget('phone');
        await user.click(await screen.findByRole('button', { name: 'Show sub-categories of Food' }));
        expect(await screen.findByRole('button', { name: 'Groceries' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Health' }));
        expect(await screen.findByRole('dialog', { name: 'Health' })).toBeInTheDocument();
        await user.click(within(screen.getByRole('dialog', { name: 'Health' })).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await user.click(screen.getByRole('button', { name: 'Previous month' }));
        await screen.findByText('November 2026');
        await user.click(screen.getByRole('button', { name: 'Next month' }));
        await screen.findByText('December 2026');

        // Food is closed again: its children are not listed.
        expect(await screen.findByRole('button', { name: 'Show sub-categories of Food' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Groceries' })).toBeNull();
    });

    it('resets the expanded cards when a link changes the month while the page stays mounted', async () => {
        serve();
        const user = userEvent.setup();
        const { router } = renderBudget('phone');
        await user.click(await screen.findByRole('button', { name: 'Show sub-categories of Food' }));
        expect(await screen.findByRole('button', { name: 'Groceries' })).toBeInTheDocument();

        await router.navigate({ to: '/ledgers/$ledgerId/budget', params: { ledgerId: LEDGER }, search: { month: '2026-11' } });
        await screen.findByText('November 2026');

        await waitFor(() => expect(screen.queryByRole('button', { name: 'Groceries' })).toBeNull());
        expect(await screen.findByRole('button', { name: 'Show sub-categories of Food' })).toBeInTheDocument();
    });
});

describe('the states', () => {
    it('reads "Loading…" in a plain panel while the month is read', async () => {
        const stub = serve();
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        stub.on('GET', PROGRESS, async () => { await held; return monthOf(LADDER); });
        renderBudget('phone');

        expect(await screen.findByText('Loading…')).toBeInTheDocument();
        release();
        expect(await screen.findByRole('heading', { level: 2, name: 'All categories' })).toBeInTheDocument();
    });

    it('says the read failed, with no Retry, and keeps the month control', async () => {
        const stub = serve();
        stub.on('GET', PROGRESS, problem(500, 'Boom.'));
        renderBudget('phone');

        expect(await screen.findByRole('alert')).toHaveTextContent('Could not load spending for December 2026.');
        expect(screen.queryByRole('button', { name: /retry|try again/i })).toBeNull();
        expect(screen.getByRole('button', { name: 'Previous month' })).toBeInTheDocument();
    });

    it('offers the month that has spending when this one has none, at 48px, and goes there', async () => {
        serve({ month: monthOf([], { actualTotal: 0, latestMonthWithSpending: '2026-11' }) });
        const user = userEvent.setup();
        const { router } = renderBudget('phone');

        expect(await screen.findByText('Nothing spent in December 2026')).toBeInTheDocument();
        expect(screen.getByText('The most recent month with spending is November 2026.')).toBeInTheDocument();
        const go = screen.getByRole('button', { name: 'Go to November 2026' });
        expect(go.className).toContain('h-control-48px');

        await user.click(go);

        await screen.findByText('November 2026');
        expect(router.state.location.search).toEqual({ month: '2026-11' });
    });

    it('says categorised spending shows up here when there is none anywhere', async () => {
        serve({ month: monthOf([], { actualTotal: 0, latestMonthWithSpending: null }) });
        renderBudget('phone');

        expect(await screen.findByText('Nothing spent in December 2026')).toBeInTheDocument();
        expect(screen.getByText('Categorised spending shows up here as soon as there is some.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Go to/ })).toBeNull();
    });
});

describe('the fills note', () => {
    it.each(['owner', 'editor'] as const)('tells %s the fills are on the desktop layout, in the desktop\'s words', async (role) => {
        serve({ role });
        renderBudget('phone');

        expect(await screen.findByText('Copy last month and Fill from 3-month average on the desktop layout.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Change the layout in System, Appearance →' })).toBeInTheDocument();
    });

    it('follows a young ledger\'s words, as the desktop\'s button does', async () => {
        serve({ month: monthOf(LADDER, { historyFrom: '2026-10-15' }) });
        renderBudget('phone');

        expect(await screen.findByText(/^Copy last month and Fill from average since .* on the desktop layout\.$/)).toBeInTheDocument();
    });

    it('draws no note, no fill and no button for a viewer', async () => {
        const stub = serve({ role: 'viewer' });
        renderBudget('phone');

        await screen.findByRole('heading', { level: 2, name: 'By category' });
        // The role comes from the ledger list: an absence means something only once it has answered
        // (the owner and editor cases above draw the note from the same read).
        await waitFor(() => expect(stub.callsTo('GET', /^\/api\/ledgers$/).length).toBeGreaterThan(0));
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); });
        expect(screen.queryByText(/on the desktop layout/)).toBeNull();
        expect(screen.queryByRole('link', { name: /Change the layout in System/ })).toBeNull();
    });
});
