import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import { BudgetPage } from './BudgetPage';
import { budget, homeStub, LEDGER } from './home/homeTestFixtures';

// Edit versions on the budget (FU-100, ADR-0126 D3): a cell's set and clear name the cell's
// version, a fill names every cell it writes, and a refusal for a stale one opens the shared
// dialog (a cell) or says so in the page's notice (a fill). The server is mocked at fetch.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 12, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function renderBudget() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const route = createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/budget', component: BudgetPage });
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

const TARGETS = /\/budget\/targets$/;
const CELL_A = /\/budget\/targets\/cat-a$/;
const FILL = /\/budget\/targets\/fill$/;
const PROGRESS = /\/budget\/progress$/;
const CONFLICT = 'budget-targets-version-conflict';

const row = (over: Record<string, unknown> = {}) => ({
    categoryId: 'cat-a', name: 'Category A', parentId: null, actual: 10, typical: 30, mark: 30,
    target: null, targetCurrencyCode: null, targetVersion: 0, ...over,
});
/** A row with a stored target at a version. */
const stored = (categoryId: string, name: string, version: number, over: Record<string, unknown> = {}) =>
    row({ categoryId, name, target: 300, targetCurrencyCode: 'USD', mark: 300, targetVersion: version, ...over });

const cellOf = (amount: number, version: number) => ({
    categoryId: 'cat-a', month: '2026-03', amount, currencyCode: 'USD', version,
});
const conflictOf = (current: unknown, currentVersion: number) => problem(
    409, 'This target was changed by someone else.', CONFLICT,
    { entity: 'budget-targets', entityId: 'cat-a', currentVersion, month: '2026-03', current },
);

/** The page with this month's rows served from `state`, so a re-read after a write sees what the test set. */
function serve(state: { rows: unknown[] }, over: { source?: unknown[] } = {}): FetchStub {
    const stub = homeStub();
    stub.on('GET', PROGRESS, (c: { search: URLSearchParams }) => budget({
        month: c.search.get('month') ?? '2026-03',
        rows: (c.search.get('month') === '2026-02' ? over.source ?? [] : state.rows) as never,
    }));
    return stub;
}

/** Opens the cell reading `shown`, types `value` and commits it with Enter. */
async function typeTarget(user: ReturnType<typeof userEvent.setup>, opener: HTMLElement, value: string) {
    await user.click(opener);
    const input = screen.getByRole('spinbutton', { name: 'Target for Category A' });
    await user.clear(input);
    await user.type(input, `${value}{Enter}`);
}

const conflictDialog = () => screen.findByRole('dialog', { name: /changed while you were editing/i });

describe('setting and clearing a cell', () => {
    it('sends the version the row shows in the body, and 0 for a cell with no row', async () => {
        const state = { rows: [row()] };
        const stub = serve(state);
        stub.on('PUT', TARGETS, () => undefined);
        renderBudget();
        const user = userEvent.setup();

        await typeTarget(user, await screen.findByTitle('Set a target'), '120');

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1));
        expect(stub.callsTo('PUT', TARGETS)[0]!.body).toEqual({
            categoryId: 'cat-a', month: '2026-03', amount: 120, version: 0,
        });
    });

    it('sends the stored cell\'s version, and the next edit the one the re-read showed', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 3)] };
        const stub = serve(state);
        stub.on('PUT', TARGETS, () => { state.rows = [stored('cat-a', 'Category A', 4, { target: 350, mark: 350 })]; });
        renderBudget();
        const user = userEvent.setup();

        await typeTarget(user, await screen.findByRole('button', { name: '$300.00' }), '350');
        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1));
        expect((stub.callsTo('PUT', TARGETS)[0]!.body as { version: number }).version).toBe(3);

        await typeTarget(user, await screen.findByRole('button', { name: '$350.00' }), '360');
        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(2));
        expect((stub.callsTo('PUT', TARGETS)[1]!.body as { version: number }).version).toBe(4);
    });

    it('names the version the field opened on, not one a refetch brought in while it was open', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 3)] };
        const stub = serve(state);
        stub.on('PUT', TARGETS, () => undefined);
        const { queryClient } = renderBudget();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: '$300.00' }));
        const input = screen.getByRole('spinbutton', { name: 'Target for Category A' });
        // Another writer sets the cell while the field is open, and the month is read again.
        state.rows = [stored('cat-a', 'Category A', 5, { target: 280, mark: 280 })];
        const reads = stub.callsTo('GET', PROGRESS).length;
        await queryClient.invalidateQueries({ queryKey: ['budget-progress'] });
        await waitFor(() => expect(stub.callsTo('GET', PROGRESS).length).toBeGreaterThan(reads));
        await user.clear(input);
        await user.type(input, '350{Enter}');

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1));
        expect((stub.callsTo('PUT', TARGETS)[0]!.body as { version: number }).version).toBe(3);
    });

    it('clears with the cell\'s version in If-Match', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 3)] };
        const stub = serve(state);
        stub.on('DELETE', CELL_A, () => undefined);
        renderBudget();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: '$300.00' }));
        const input = screen.getByRole('spinbutton', { name: 'Target for Category A' });
        await user.clear(input);
        await user.keyboard('{Enter}');

        await waitFor(() => expect(stub.callsTo('DELETE', CELL_A)).toHaveLength(1));
        const call = stub.callsTo('DELETE', CELL_A)[0]!;
        expect(call.headers.get('If-Match')).toBe('"3"');
        expect(call.search.get('month')).toBe('2026-03');
    });
});

describe('a cell changed meanwhile', () => {
    async function openConflict(stub: FetchStub, current: unknown, currentVersion: number) {
        stub.on('PUT', TARGETS, conflictOf(current, currentVersion));
        renderBudget();
        const user = userEvent.setup();
        await typeTarget(user, await screen.findByRole('button', { name: '$300.00' }), '350');
        return { user, dialog: await conflictDialog() };
    }

    it('lists only the target amount, mine beside the current one', async () => {
        const stub = serve({ rows: [stored('cat-a', 'Category A', 3)] });
        const { dialog } = await openConflict(stub, cellOf(280, 5), 5);

        expect(within(dialog).getAllByRole('rowheader')).toHaveLength(1);
        expect(within(dialog).getByRole('rowheader', { name: 'Target amount' })).toBeInTheDocument();
        expect(within(dialog).getByText('$350.00')).toBeInTheDocument();
        expect(within(dialog).getByText('$280.00')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Use current' })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Keep mine' })).toBeInTheDocument();
    });

    it('Use current sends nothing more and reads the month again', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 3)] };
        const stub = serve(state);
        const { user, dialog } = await openConflict(stub, cellOf(280, 5), 5);
        const reads = stub.callsTo('GET', PROGRESS).length;
        state.rows = [stored('cat-a', 'Category A', 5, { target: 280, mark: 280 })];

        await user.click(within(dialog).getByRole('button', { name: 'Use current' }));

        expect(await screen.findByRole('button', { name: '$280.00' })).toBeInTheDocument();
        expect(stub.callsTo('GET', PROGRESS).length).toBeGreaterThan(reads);
        expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('Keep mine sends the same amount at the current version', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 3)] };
        const stub = serve(state);
        const { user, dialog } = await openConflict(stub, cellOf(280, 5), 5);
        stub.on('PUT', TARGETS, () => undefined);

        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(2));
        expect(stub.callsTo('PUT', TARGETS)[1]!.body).toEqual({
            categoryId: 'cat-a', month: '2026-03', amount: 350, version: 5,
        });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('asks again when Keep mine meets another change', async () => {
        const stub = serve({ rows: [stored('cat-a', 'Category A', 3)] });
        const { user, dialog } = await openConflict(stub, cellOf(280, 5), 5);
        stub.on('PUT', TARGETS, conflictOf(cellOf(270, 6), 6));

        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        const again = await waitFor(async () => {
            const d = await conflictDialog();
            expect(within(d).getByText('$270.00')).toBeInTheDocument();
            return d;
        });
        stub.on('PUT', TARGETS, () => undefined);
        await user.click(within(again).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(3));
        expect((stub.callsTo('PUT', TARGETS)[2]!.body as { version: number }).version).toBe(6);
    });

    it('Cancel changes nothing and says why in the notice', async () => {
        const stub = serve({ rows: [stored('cat-a', 'Category A', 3)] });
        const { user, dialog } = await openConflict(stub, cellOf(280, 5), 5);

        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

        expect(await screen.findByText('This target was changed by someone else.')).toBeInTheDocument();
        expect(stub.callsTo('PUT', TARGETS)).toHaveLength(1);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('a cell cleared meanwhile is not a deleted one: the amount is listed against none and Keep mine sets it again at version 0', async () => {
        const stub = serve({ rows: [stored('cat-a', 'Category A', 3)] });
        const { user, dialog } = await openConflict(stub, null, 0);

        expect(within(dialog).getByText(/It was cleared since you loaded it/)).toBeInTheDocument();
        expect(within(dialog).queryByText(/It was deleted/)).toBeNull();
        expect(within(dialog).getByRole('rowheader', { name: 'Target amount' })).toBeInTheDocument();
        expect(within(dialog).getByText('$350.00')).toBeInTheDocument();
        expect(within(dialog).getByText('(none)')).toBeInTheDocument();
        stub.on('PUT', TARGETS, () => undefined);

        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(2));
        expect(stub.callsTo('PUT', TARGETS)[1]!.body).toEqual({
            categoryId: 'cat-a', month: '2026-03', amount: 350, version: 0,
        });
    });

    it('a first set that lost the race to another first set offers Keep mine at the new version', async () => {
        const stub = serve({ rows: [row()] });
        stub.on('PUT', TARGETS, conflictOf(cellOf(280, 1), 1));
        renderBudget();
        const user = userEvent.setup();
        await typeTarget(user, await screen.findByTitle('Set a target'), '350');
        const dialog = await conflictDialog();
        stub.on('PUT', TARGETS, () => undefined);

        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('PUT', TARGETS)).toHaveLength(2));
        expect((stub.callsTo('PUT', TARGETS)[1]!.body as { version: number }).version).toBe(1);
    });

    it('prints a cell stored in another currency in its own, and lists it though the numbers are alike', async () => {
        const stub = serve({ rows: [stored('cat-a', 'Category A', 3)] });
        const { dialog } = await openConflict(stub, { ...cellOf(350, 5), currencyCode: 'EUR' }, 5);

        expect(within(dialog).getByRole('rowheader', { name: 'Target amount' })).toBeInTheDocument();
        expect(within(dialog).getByText('$350.00')).toBeInTheDocument();
        expect(within(dialog).getByText('€350.00')).toBeInTheDocument();
    });

    it('a clear that meets a changed cell asks, with no fields to compare, and Keep mine clears at the current version', async () => {
        const stub = serve({ rows: [stored('cat-a', 'Category A', 3)] });
        stub.on('DELETE', CELL_A, conflictOf(cellOf(280, 5), 5));
        renderBudget();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: '$300.00' }));
        await user.clear(screen.getByRole('spinbutton', { name: 'Target for Category A' }));
        await user.keyboard('{Enter}');
        const dialog = await conflictDialog();
        expect(within(dialog).queryAllByRole('rowheader')).toHaveLength(0);
        stub.on('DELETE', CELL_A, () => undefined);

        await user.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(stub.callsTo('DELETE', CELL_A)).toHaveLength(2));
        expect(stub.callsTo('DELETE', CELL_A)[1]!.headers.get('If-Match')).toBe('"5"');
    });
});

describe('a fill', () => {
    it('Fill from average names exactly the cells it writes, at the versions the rows show', async () => {
        const state = {
            rows: [
                stored('cat-a', 'Category A', 3, { typical: 30 }),
                row({ categoryId: 'cat-b', name: 'Category B', typical: 40, mark: 40 }),
                // Nothing to propose for it: no cell, no key.
                row({ categoryId: 'cat-c', name: 'Category C', typical: null, mark: null }),
            ],
        };
        const stub = serve(state);
        stub.on('POST', FILL, { applied: 2, skipped: [] });
        renderBudget();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: /^Fill from/ }));
        await user.click(await screen.findByRole('button', { name: 'Replace' }));

        await waitFor(() => expect(stub.callsTo('POST', FILL)).toHaveLength(1));
        expect(stub.callsTo('POST', FILL)[0]!.body).toEqual({
            month: '2026-03',
            entries: [{ categoryId: 'cat-a', amount: 30 }, { categoryId: 'cat-b', amount: 40 }],
            versions: { 'cat-a:2026-03': 3, 'cat-b:2026-03': 0 },
        });
    });

    it('Copy last month names the cells of last month\'s stored targets, in this month at their versions', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 3)] };
        const source = [
            stored('cat-a', 'Category A', 2),
            stored('cat-b', 'Category B', 7),
            // Spent last month but no stored target there: the copy writes nothing for it.
            row({ categoryId: 'cat-c', name: 'Category C' }),
        ];
        const stub = serve(state, { source });
        stub.on('POST', FILL, { applied: 2, skipped: [] });
        renderBudget();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Copy last month' }));
        await user.click(await screen.findByRole('button', { name: 'Replace' }));

        await waitFor(() => expect(stub.callsTo('POST', FILL)).toHaveLength(1));
        expect(stub.callsTo('POST', FILL)[0]!.body).toEqual({
            month: '2026-03',
            copyFromMonth: '2026-02',
            // cat-a has a cell here at 3; cat-b has none here, so 0.
            versions: { 'cat-a:2026-03': 3, 'cat-b:2026-03': 0 },
        });
    });

    it('a fill refused for stale cells says how many, writes nothing and reads the month again', async () => {
        const state = { rows: [stored('cat-a', 'Category A', 3)] };
        const stub = serve(state);
        stub.on('POST', FILL, problem(409, 'Cells changed.', 'bulk-version-conflict', {
            entity: 'budget-targets', staleCount: 2, staleKeys: ['cat-a:2026-03', 'cat-b:2026-03'],
        }));
        renderBudget();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: /^Fill from/ }));
        const reads = stub.callsTo('GET', PROGRESS).length;
        await user.click(await screen.findByRole('button', { name: 'Replace' }));

        expect(await screen.findByText('2 of the cells changed since you loaded them. Nothing was changed.'))
            .toBeInTheDocument();
        await waitFor(() => expect(stub.callsTo('GET', PROGRESS).length).toBeGreaterThan(reads));
        expect(stub.callsTo('POST', FILL)).toHaveLength(1);
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
