import { afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet, createBrowserHistory, createRootRoute, createRoute, createRouter, RouterProvider,
} from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { AccountSummary } from '@/lib/types';
import type { ReportSpec, SavedReport } from '@/types/report';

import { FrameHarness, type FrameOptions } from './frameHarness';

export type { FrameOptions };

/**
 * What the report frame's tests share: one synthetic ledger, a reader, a server holding saved reports
 * and the lists the Filter reads, mocked at `fetch`, and a router on the browser's own history (the one
 * the sheets push their entries to) mounting a view that does what a report view does: it reads its spec
 * from the URL (`useReportSpec`) and hands the frame its patch. Every name and figure is invented.
 * A test file calls `installFrameHarness()` once at its top.
 */

export const LEDGER = 'ledger-1';
export const OWNER = { id: 'user-1', username: 'owner', displayName: 'Owner A', isAdmin: false };
export const MEMBER = { id: 'user-2', username: 'member', displayName: 'Member B', isAdmin: false };

export const SPARSE = { measure: 'Spending', groupBy: 'Category', bucket: 'Month', rollup: true } as unknown as ReportSpec;

/** The saved report opened as its card opens it, every default spelled out as a control writes them. */
export const OPENED = 'saved=rep-1&name=Report%20A&measure=Spending&groupBy=Category&bucket=Month&dateMode=Sliding'
    + '&windowCount=12&windowUnit=Month&windowAlign=true&rollup=true&view=table&chartStack=stacked';

export function installFrameHarness(): void {
    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        window.scrollTo = vi.fn();
    });
    afterEach(async () => {
        cleanup();
        // Let what the sheets gave back arrive before the next test reads the history.
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 60)); });
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });
}

export function savedReport(over: Partial<SavedReport> = {}): SavedReport {
    return {
        id: 'rep-1', name: 'Report A', description: 'What report A is for.', spec: SPARSE, visibility: 'ledger',
        ownerUserId: OWNER.id, ownerName: OWNER.displayName,
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...over,
    };
}

/** A real account of the ledger. */
export function bank(id: string, name: string, currencyCode: string): AccountSummary {
    return {
        id, ledgerId: LEDGER, name, parentId: null, accountType: 'bank', categoryKind: null, currencyCode,
        isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
        isTradeCommission: false, version: 1,
    };
}

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

/** The server: saved reports with PATCH and POST, the ledger's reads, and what the Filter lists. */
export function serve(opts: FrameOptions): FetchStub {
    const reports = opts.reports ?? [];
    const currency = opts.currency ?? 'USD';
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Household A', role: opts.role ?? 'owner', currencyCode: currency }])
        .on('GET', /^\/api\/auth\/me$/, opts.reader ?? OWNER)
        .on('GET', /\/accounts$/, opts.accounts ?? [bank('acct-a', 'Checking A', currency)])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/securities$/, [])
        .on('GET', /\/benchmarks$/, opts.benchmarks ?? [])
        .on('GET', /\/reports\/saved$/, () => reports)
        .on('GET', /\/reports\/pins$/, () => reports.map((r, i) => ({
            savedReportId: r.id, catalogKey: null, name: r.name, spec: r.spec, sortOrder: i,
        })))
        .on('PATCH', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => {
            const body = call.body as Partial<SavedReport>;
            if (opts.taken !== undefined && body.name === opts.taken) {
                return problem(422, `You already have a report named ${opts.taken}.`, 'saved-report-name-taken');
            }
            const at = reports.findIndex((r) => r.id === call.path.split('/').at(-1));
            reports[at] = { ...reports[at]!, ...body };
            return reports[at];
        })
        .on('POST', /\/reports\/saved$/, (call: StubbedCall) => {
            const body = call.body as { name: string; spec: ReportSpec; visibility: SavedReport['visibility']; description: string | null };
            if (opts.taken !== undefined && body.name === opts.taken) {
                return problem(422, `You already have a report named ${opts.taken}.`, 'saved-report-name-taken');
            }
            const made = savedReport({
                id: 'rep-new', name: body.name, spec: body.spec, visibility: body.visibility, description: body.description,
            });
            reports.push(made);
            return made;
        });
}

/**
 * The frame at `search`, over the browser's history, with the server of `opts`. Returns the stub, the
 * router, and `navigate`, a spy on the router's navigation: every write the frame makes to the spec is one
 * call of it.
 */
export function renderFrame(opts: FrameOptions = {}, body?: ReactNode) {
    const stub = serve(opts);
    window.history.replaceState(null, '', `/ledgers/${LEDGER}/reports/view${opts.search ? `?${opts.search}` : ''}`);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({
                getParentRoute: () => root,
                path: '/ledgers/$ledgerId/reports/view',
                component: () => <FrameHarness opts={opts}>{body}</FrameHarness>,
                validateSearch: appValidateSearch(),
            }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: () => <main>Reports list</main> }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/settings', component: () => <main>Settings page</main> }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => <main>Overview page</main> }),
        ]),
        history: createBrowserHistory(),
        context: { queryClient },
    });
    const navigate = vi.spyOn(router, 'navigate');
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    const searchOf = () => router.state.location.search as Record<string, unknown>;
    return { stub, router, navigate, searchOf, queryClient };
}

/**
 * Where the page sits in the browser's session history. A sheet that gave its entry back and then wrote
 * the address leaves it where it was; one that wrote while its entry was on top leaves it one further on, so
 * the reader's Back would only undo the write instead of leaving the report.
 */
export const historyIndex = (): number => (window.history.state as { __TSR_index: number }).__TSR_index;

/** Lets what the sheets gave back arrive: a `go` is delivered a task later. */
export const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 150)); });
