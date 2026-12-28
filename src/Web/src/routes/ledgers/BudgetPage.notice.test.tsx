import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import type { BudgetProgress } from '@/lib/types';

import { BudgetPage } from './BudgetPage';
import { budget, homeStub, LEDGER } from './home/homeTestFixtures';

// The status line a fill or a target write leaves belongs to the month it was written
// in: stepping to another month, pressing This month or Go to {Month} leaves it behind,
// and a fill that answers after the month moved never prints it on the new month. The
// real page and API client, the server mocked at fetch. Every name and figure is invented.

const FILL = /\/budget\/targets\/fill$/;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 12, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const row = (name: string) => ({
    categoryId: `cat-${name}`, name, parentId: null, actual: 10, typical: 30,
    target: null, targetCurrencyCode: null, mark: 30, targetVersion: 0,
});

/** What each month the page may read holds; a month not listed holds nothing (the copy's source reads one). */
function serve(months: Record<string, Partial<BudgetProgress>>) {
    const stub = homeStub();
    // A copy that finds nothing in the source month: the page prints "{Month} has no targets to copy."
    stub.on('POST', FILL, { applied: 0, skipped: [] });
    stub.on('GET', /\/budget\/progress$/, (call: { search: URLSearchParams }) => {
        const month = call.search.get('month') ?? '2026-03';
        return budget({ month, ...months[month] });
    });
    return stub;
}

function renderBudget(entry: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const route = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/budget',
        component: BudgetPage,
        validateSearch: (search: Record<string, unknown>): { month?: string } =>
            typeof search.month === 'string' && /^\d{4}-\d{2}$/.test(search.month) ? { month: search.month } : {},
    });
    const router = createRouter({
        routeTree: root.addChildren([route]),
        history: createMemoryHistory({ initialEntries: [entry] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

const MARCH = { actualTotal: 10, rows: [row('March food')] };
const APRIL = { month: '2026-04', actualTotal: 10, rows: [row('April food')] };
const FEBRUARY = { month: '2026-02', actualTotal: 10, rows: [row('February food')] };

/** The month's own category, which is on screen only once the month has loaded. */
const categoryOf = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) });

async function raiseNotice(user: ReturnType<typeof userEvent.setup>, text: string) {
    await user.click(await screen.findByRole('button', { name: 'Copy last month' }));
    expect(await screen.findByRole('status')).toHaveTextContent(text);
}

describe('the status line after a copy', () => {
    it('is gone when the month is stepped away from and back to', async () => {
        serve({ '2026-03': MARCH, '2026-04': APRIL });
        const user = userEvent.setup();
        renderBudget(`/ledgers/${LEDGER}/budget`);
        await categoryOf('March food');
        await raiseNotice(user, 'February 2026 has no targets to copy.');

        await user.click(screen.getByRole('button', { name: 'Next month' }));
        await categoryOf('April food');
        expect(screen.queryByRole('status')).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Previous month' }));
        await categoryOf('March food');
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('is gone after This month', async () => {
        serve({ '2026-03': MARCH, '2026-02': FEBRUARY });
        const user = userEvent.setup();
        renderBudget(`/ledgers/${LEDGER}/budget?month=2026-02`);
        await categoryOf('February food');
        await raiseNotice(user, 'January 2026 has no targets to copy.');

        await user.click(screen.getByRole('button', { name: 'This month' }));
        await categoryOf('March food');
        expect(screen.queryByRole('status')).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Previous month' }));
        await categoryOf('February food');
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('is gone after Go to the month that has spending', async () => {
        serve({
            '2026-03': MARCH,
            // Nothing in April, so the page offers the jump back to the month that has some.
            '2026-04': { month: '2026-04', actualTotal: 0, latestMonthWithSpending: '2026-03' },
        });
        const user = userEvent.setup();
        renderBudget(`/ledgers/${LEDGER}/budget`);
        await categoryOf('March food');
        await raiseNotice(user, 'February 2026 has no targets to copy.');

        await user.click(screen.getByRole('button', { name: 'Next month' }));
        await user.click(await screen.findByRole('button', { name: 'Go to March 2026' }));
        await categoryOf('March food');
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('is never printed on another month by a fill that answers after the month moved', async () => {
        const stub = serve({ '2026-03': MARCH, '2026-04': APRIL });
        // The copy's answer is held until the month has been stepped away from.
        const answer = globalThis.fetch;
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            if (FILL.test(new URL(raw, 'http://localhost').pathname)) await held;
            return answer(input, init);
        });
        const user = userEvent.setup();
        renderBudget(`/ledgers/${LEDGER}/budget`);
        await categoryOf('March food');

        await user.click(screen.getByRole('button', { name: 'Copy last month' }));
        await user.click(screen.getByRole('button', { name: 'Next month' }));
        await categoryOf('April food');

        release();
        await waitFor(() => expect(stub.callsTo('POST', FILL)).toHaveLength(1));
        // The fill has answered: April's own panel is on screen, and carries no line.
        await waitFor(() => expect(screen.getByRole('button', { name: 'Copy last month' })).not.toHaveAttribute('aria-busy'));
        expect(screen.queryByRole('status')).toBeNull();
    });
});
