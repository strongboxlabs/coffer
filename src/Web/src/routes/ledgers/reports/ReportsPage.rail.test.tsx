import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
} from '@tanstack/react-router';

import { PinnedReportsGroup } from '@/components/PinnedReportsGroup';
import { stubFetch, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { ReportSpec, SavedReport } from '@/types/report';

import { ReportsPage } from './ReportsPage';
import { ReportView } from './ReportView';

/**
 * The rail's pinned saved reports follow a delete and a save made on the
 * Reports pages (ADR-0104 D2 and Consequences). The rail reads its pins, each
 * carrying its report's name and spec, and the server answers them from the
 * saved reports as they now are: a pin whose report is gone is dropped, and a
 * re-saved report's pin carries the new spec. The real landing, view and rail,
 * mocked at `fetch`. Every name is invented.
 */

const LEDGER = 'ledger-1';
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };
const BY_CATEGORY: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true,
};

function report(id: string, name: string): SavedReport {
    return {
        id, name, description: null, spec: BY_CATEGORY, visibility: 'private', ownerUserId: READER.id,
        ownerName: READER.displayName,
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
    };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

/**
 * A server holding `reports`, every one pinned. Pins are answered from the
 * reports as they are at the time of asking, as the server's join does.
 */
function serve(reports: SavedReport[]) {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/reports\/saved$/, () => reports)
        .on('GET', /\/reports\/pins$/, () => reports.map((r, i) => ({
            savedReportId: r.id, catalogKey: null, name: r.name, spec: r.spec, sortOrder: i,
        })))
        .on('GET', /\/reports\/summary$/, {
            rows: [], total: 0, fromUtc: '2025-11-01T00:00:00Z', toUtc: '2026-11-01T00:00:00Z',
            currencyCode: 'USD', periodTotals: [], groupTotals: [],
        });
    stub.on('DELETE', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => {
        const id = call.path.split('/').at(-1);
        reports.splice(reports.findIndex((r) => r.id === id), 1);
        return undefined;
    });
    stub.on('PATCH', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => {
        const id = call.path.split('/').at(-1);
        const at = reports.findIndex((r) => r.id === id);
        reports[at] = { ...reports[at]!, spec: (call.body as { spec: ReportSpec }).spec };
        return reports[at];
    });
    return stub;
}

/** The rail beside whichever Reports page the URL names, as the app lays them out. */
function renderApp(initial: string) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute({
        component: () => (
            <>
                <nav aria-label="Rail">
                    <PinnedReportsGroup ledgerId={LEDGER} pathname={`/ledgers/${LEDGER}/reports`} homeRef={{ current: null }} />
                </nav>
                <Outlet />
            </>
        ),
    });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: ReportsPage }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports/view', component: ReportView }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => <main>ledger</main> }),
        ]),
        history: createMemoryHistory({ initialEntries: [initial] }),
        context: { queryClient: qc },
    });
    render(
        <QueryClientProvider client={qc}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

const rail = () => screen.getByRole('navigation', { name: 'Rail' });
/** The rail's entries, in order: the whole list, read at once. */
const railEntries = () => within(rail()).queryAllByRole('link').map((l) => l.textContent);
const groupByOf = (link: HTMLElement) =>
    new URL(link.getAttribute('href')!, 'http://localhost').searchParams.get('groupBy');

describe('the rail after a saved report is deleted', () => {
    it('drops the deleted report\'s entry and keeps the others', async () => {
        serve([report('rep-a', 'Groceries by month'), report('rep-b', 'Travel by month')]);
        const user = userEvent.setup();
        renderApp(`/ledgers/${LEDGER}/reports`);

        await waitFor(() => expect(railEntries()).toEqual(['Groceries by month', 'Travel by month']));

        await user.click(await screen.findByRole('button', { name: 'More actions for Groceries by month' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));

        // The whole list at once: the kept entry anchors the read the deleted one is missing from.
        await waitFor(() => expect(railEntries()).toEqual(['Travel by month']));
    });
});

describe('the rail after a saved report is saved again', () => {
    it('opens the report as it was saved, not as it was before', async () => {
        serve([report('rep-a', 'Groceries by month')]);
        const user = userEvent.setup();
        // The stored report groups by category; the view has been changed to payee.
        const adjusted = new URLSearchParams({
            saved: 'rep-a', name: 'Groceries by month', measure: 'Spending', groupBy: 'Payee', bucket: 'Month',
            dateMode: 'Sliding', windowCount: '12', windowUnit: 'Month', windowAlign: 'true',
        });
        renderApp(`/ledgers/${LEDGER}/reports/view?${adjusted.toString()}`);

        const nav = await screen.findByRole('navigation', { name: 'Rail' });
        const before = await within(nav).findByRole('link', { name: 'Groceries by month' });
        expect(groupByOf(before)).toBe('Category');

        await user.click(await screen.findByRole('button', { name: 'Save' }));

        await waitFor(() => expect(groupByOf(within(rail()).getByRole('link', { name: 'Groceries by month' }))).toBe('Payee'));
    });
});
