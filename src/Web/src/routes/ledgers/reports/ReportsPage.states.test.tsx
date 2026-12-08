import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { problem, requestLine, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { SavedReport } from '@/types/report';

import { ReportsPage } from './ReportsPage';

/**
 * The Reports landing's saved reports: what it says while they are on their
 * way and when they cannot be read, what a failed delete says, and which cards
 * offer their ⋯ menu (Edit details…, Delete). Mocked at `fetch`. Every name is
 * invented.
 */

const LEDGER = 'ledger-1';
const EMPTY = 'Open a report, adjust it, and save it to keep it.';
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };

function report(id: string, name: string, over: Partial<SavedReport> = {}): SavedReport {
    return {
        id,
        name,
        description: null,
        spec: { measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true },
        visibility: 'private',
        ownerUserId: READER.id,
        ownerName: READER.displayName,
        createdAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-01T00:00:00Z',
        ...over,
    };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

/** The routes every landing reads, with the saved reports answered by `saved`. */
function stubLanding(saved: unknown): FetchStub {
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/reports\/saved$/, saved)
        .on('GET', /\/reports\/pins$/, []);
}

function renderPage() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: ReportsPage }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => <main>ledger</main> }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/reports`] }),
        context: { queryClient: qc },
    });
    render(
        <QueryClientProvider client={qc}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

const savedRegion = () => screen.getByRole('group', { name: 'Saved reports' });

describe('the saved reports, before they are read', () => {
    it('show they are loading, and never say there are none', async () => {
        stubLanding([]);
        // The saved reports' request never answers; everything else is routed.
        const routed = globalThis.fetch;
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const { method, raw } = requestLine(input, init);
            return method === 'GET' && /\/reports\/saved$/.test(new URL(raw, 'http://localhost').pathname)
                ? new Promise<Response>(() => {})
                : routed(input, init);
        });
        renderPage();

        // Anchored on the loading state, which only this region draws.
        expect(await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByLabelText('Loading saved reports')).toHaveAttribute('aria-busy', 'true');
        expect(screen.queryByText(EMPTY)).toBeNull();
    });
});

describe('saved reports that cannot be read', () => {
    it('say so with Try again, never the empty copy, and Try again reads them', async () => {
        let failing = true;
        stubLanding(() => (failing ? problem(500, 'The saved reports could not be read.') : [report('rep-1', 'Spending by month')]));
        const user = userEvent.setup();
        renderPage();

        const alert = await within(await screen.findByRole('group', { name: 'Saved reports' })).findByRole('alert');
        expect(alert).toHaveTextContent('The saved reports could not be read.');
        expect(screen.queryByText(EMPTY)).toBeNull();

        failing = false;
        await user.click(within(savedRegion()).getByRole('button', { name: 'Try again' }));

        expect(await within(savedRegion()).findByRole('link', { name: /Spending by month/ })).toBeInTheDocument();
        expect(within(savedRegion()).queryByRole('alert')).toBeNull();
    });
});

describe('a delete the server refuses', () => {
    it('is said in the confirm, which stays open, and is gone when the confirm opens again', async () => {
        const stub = stubLanding([report('rep-1', 'Spending by month')]);
        stub.on('DELETE', /\/reports\/saved\/rep-1$/, problem(500, 'The report could not be deleted.'));
        const user = userEvent.setup();
        renderPage();

        await user.click(await screen.findByRole('button', { name: 'More actions for Spending by month' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('The report could not be deleted.');
        expect(screen.getByRole('dialog')).toBe(dialog);
        expect(stub.callsTo('DELETE', /\/reports\/saved\/rep-1$/)).toHaveLength(1);

        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        await user.click(screen.getByRole('button', { name: 'More actions for Spending by month' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete' }));

        // Anchored on the confirm's own body, drawn in the same render as any alert in it.
        const again = await screen.findByRole('dialog');
        expect(within(again).getByText(/"Spending by month" will be removed\./)).toBeInTheDocument();
        expect(within(again).queryByRole('alert')).toBeNull();
    });
});

describe('a report shared by someone else', () => {
    it('offers no actions menu on its card, while the reader\'s own report does', async () => {
        stubLanding([
            report('rep-own', 'Own spending'),
            report('rep-shared', 'Household spending', { visibility: 'ledger', ownerUserId: 'user-2' }),
        ]);
        renderPage();

        // The reader's own ⋯ (Edit details…, Delete) is drawn once both the
        // reader and the reports are known, in the same render as the shared
        // report's card.
        expect(await screen.findByRole('button', { name: 'More actions for Own spending' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Household spending/ })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More actions for Household spending' })).toBeNull();
        // Pinning is the reader's own rail, so it stays on every card.
        expect(screen.getByRole('button', { name: 'Pin Household spending to sidebar' })).toBeInTheDocument();
    });
});
