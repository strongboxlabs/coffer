import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import type { ModalPlacement } from '@/components/ui/Modal';
import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import { budget, homeStub, LEDGER } from '../home/homeTestFixtures';
import { useBudgetMonth } from './useBudgetMonth';

// The hook the Budget screen's two layouts share, driven by a bare host at the real router and
// API client, the server mocked at fetch: where its version-conflict dialog sits, which month a
// fill's answer refreshes, and which month a target write names. Every name and figure is invented.

const TARGETS = /\/budget\/targets$/;
const FILL = /\/budget\/targets\/fill$/;
const PROGRESS = /\/budget\/progress$/;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 12, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

/** The sheet's grab bar: the decorative bar every partial-height sheet draws at its top edge. */
const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

function Host({ placement }: { placement?: ModalPlacement }) {
    const month = useBudgetMonth(placement === undefined ? undefined : { conflictPlacement: placement });
    return (
        <>
            <p>{`month ${month.monthKey}`}</p>
            <p>{`rows ${month.data?.rows.length ?? 'none'}`}</p>
            <p>{`fill ${month.fills.pending ? 'pending' : 'idle'}`}</p>
            <button type="button" onClick={() => month.step(1)}>next</button>
            <button type="button" onClick={() => month.fills.start('copy')}>copy</button>
            <button type="button" onClick={() => month.setTarget('cat-a', 120, 3)}>set</button>
            {month.conflict.dialog}
        </>
    );
}

function renderHost(placement?: ModalPlacement) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute();
    const route = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/budget',
        component: () => <Host placement={placement} />,
        validateSearch: (search: Record<string, unknown>): { month?: string } =>
            typeof search.month === 'string' && /^\d{4}-\d{2}$/.test(search.month) ? { month: search.month } : {},
    });
    const router = createRouter({
        routeTree: root.addChildren([route]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/budget`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { queryClient };
}

const row = {
    categoryId: 'cat-a', name: 'Category A', parentId: null, actual: 10, typical: 30,
    target: null, targetCurrencyCode: null, mark: 30, targetVersion: 0,
};

/** Every month the host may read holds one row with no target. */
function serve(): FetchStub {
    const stub = homeStub();
    stub.on('GET', PROGRESS, (c: { search: URLSearchParams }) =>
        budget({ month: c.search.get('month') ?? '2026-03', rows: [row] }));
    return stub;
}

describe('useBudgetMonth: where the conflict dialog sits', () => {
    const staleCell = problem(
        409, 'This target was changed by someone else.', 'budget-targets-version-conflict',
        {
            entity: 'budget-targets', entityId: 'cat-a', currentVersion: 5, month: '2026-03',
            current: { categoryId: 'cat-a', month: '2026-03', amount: 80, currencyCode: 'USD', version: 5 },
        },
    );

    async function openConflict(placement?: ModalPlacement) {
        const stub = serve();
        stub.on('PUT', TARGETS, staleCell);
        renderHost(placement);
        const user = userEvent.setup();
        await screen.findByText('rows 1');
        await user.click(screen.getByRole('button', { name: 'set' }));
        return screen.findByRole('dialog', { name: /changed while you were editing/i });
    }

    it('opens it centred by default', async () => {
        expect(grabBarOf(await openConflict())).toBeNull();
    });

    it('opens it as a sheet when the host asks for one', async () => {
        expect(grabBarOf(await openConflict('sheet'))).not.toBeNull();
    });
});

describe('useBudgetMonth: a fill that answers after the month moved', () => {
    it('refreshes the month it was asked in, not the one showing when it answers', async () => {
        const stub = serve();
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        stub.on('POST', FILL, async () => { await held; return { applied: 2, skipped: [] }; });
        const { queryClient } = renderHost();
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
        const user = userEvent.setup();
        await screen.findByText('rows 1');

        await user.click(screen.getByRole('button', { name: 'copy' }));
        await waitFor(() => expect(stub.callsTo('POST', FILL)).toHaveLength(1));
        await user.click(screen.getByRole('button', { name: 'next' }));
        await screen.findByText('month 2026-04');

        release();
        await screen.findByText('fill idle');

        const refreshed = invalidate.mock.calls
            .map(([filters]) => filters?.queryKey)
            .filter((key) => key?.[0] === 'budget-progress');
        expect(refreshed).toEqual([['budget-progress', LEDGER, '2026-03']]);
    });
});

describe('useBudgetMonth: a target write', () => {
    it('names the month showing when it was made', async () => {
        const stub = serve();
        stub.on('PUT', TARGETS, () => undefined);
        renderHost();
        const user = userEvent.setup();
        await screen.findByText('rows 1');

        await user.click(screen.getByRole('button', { name: 'next' }));
        await screen.findByText('month 2026-04');
        await screen.findByText('rows 1');
        await user.click(screen.getByRole('button', { name: 'set' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1));
        expect(stub.callsTo('PUT', TARGETS)[0]!.body).toEqual({
            categoryId: 'cat-a', month: '2026-04', amount: 120, version: 3,
        });
    });
});
