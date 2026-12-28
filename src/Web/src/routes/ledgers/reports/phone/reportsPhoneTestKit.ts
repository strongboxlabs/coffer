import { afterEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet, createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider,
    type RouteComponent,
} from '@tanstack/react-router';
import { createElement, type ComponentType } from 'react';

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { ReportSpec, SavedReport } from '@/types/report';

/**
 * What the phone Reports catalog's tests share: one synthetic ledger, a reader, a server holding saved
 * reports mocked at `fetch`, and a router mounting the desktop page, the phone page or the dispatcher.
 * Every name is synthetic. A test file calls `installReportsHarness()` once at its top. A module of
 * helpers and fixtures, not a component file, so it is a `.ts` and draws its one stand-in page with
 * `createElement`.
 */

export const LEDGER = 'ledger-1';
export const READER = { id: 'user-1', username: 'reader', displayName: 'Reader A', isAdmin: false };
export const SPEC: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Quarter', dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', windowAlign: true,
};

export function installReportsHarness(): void {
    afterEach(() => {
        vi.unstubAllGlobals();
    });
}

/** A saved report, the reader's own and private unless it says otherwise. */
export function report(id: string, name: string, over: Partial<SavedReport> = {}): SavedReport {
    return {
        id, name, description: null, spec: SPEC, visibility: 'private', ownerUserId: READER.id, ownerName: READER.displayName,
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...over,
    };
}

/** Report A (shared, described, the reader's), Report B (shared by someone else), Report C (private, the reader's). */
export const THREE = (): SavedReport[] => [
    report('rep-c', 'Report C'),
    report('rep-a', 'Report A', { description: 'What report A is for.', visibility: 'ledger' }),
    report('rep-b', 'Report B', { visibility: 'ledger', ownerUserId: 'user-2', ownerName: 'Member B' }),
];

export interface ServeOptions {
    /** A name the server refuses as one the owner already uses. */
    taken?: string;
    /** Makes the saved list fail. */
    listFails?: boolean;
}

/**
 * A server holding `reports`, listed by name as the server lists them, each pinned. A PATCH changes one, a DELETE
 * removes one; `taken` is a name it refuses as one the owner already uses.
 */
export function serve(reports: SavedReport[], options: ServeOptions = {}): FetchStub {
    const byName = () => [...reports].sort((a, b) => a.name.localeCompare(b.name));
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/reports\/saved$/, () => (
            options.listFails === true ? problem(500, 'The saved reports could not be read.', 'server-error') : byName()
        ))
        .on('GET', /\/reports\/pins$/, () => reports.map((r, i) => ({
            savedReportId: r.id, catalogKey: null, name: r.name, spec: r.spec, sortOrder: i,
        })))
        .on('PATCH', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => {
            const body = call.body as Partial<SavedReport>;
            if (options.taken !== undefined && body.name === options.taken) {
                return problem(422, `You already have a report named ${options.taken}.`, 'saved-report-name-taken');
            }
            const at = reports.findIndex((r) => r.id === call.path.split('/').at(-1));
            reports[at] = { ...reports[at]!, ...body };
            return reports[at];
        })
        .on('DELETE', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => {
            const at = reports.findIndex((r) => r.id === call.path.split('/').at(-1));
            if (at >= 0) reports.splice(at, 1);
            return undefined;
        });
}

/** Mounts `Component` at the Reports catalog's path, with the ledger's other paths standing by. */
export function renderAtReports(Component: ComponentType) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const reports = createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: Component as RouteComponent });
    const others = ['/', '/ledgers/$ledgerId', '/system', '/ledgers/$ledgerId/reports/view'].map((path) => (
        createRoute({ getParentRoute: () => root, path, component: () => createElement('main', null, 'elsewhere') })
    ));
    const router = createRouter({
        routeTree: root.addChildren([reports, ...others]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/reports`] }),
        context: { queryClient },
    });
    return render(
        createElement(QueryClientProvider, { client: queryClient },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            createElement(RouterProvider, { router: router as any })),
    );
}
