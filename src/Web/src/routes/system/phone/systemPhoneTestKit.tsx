import type { ComponentType } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
    type RouteComponent,
} from '@tanstack/react-router';

import { stubFetch, problem, type FetchStub } from '@/lib/annotations/fetchStub';
import type { SystemAttention } from '@/lib/types';

import { coerceSystemTab, type SystemTab } from '../useSystemTabs';

// What the System phone tests share: the page drawn at `/system` in a memory-history router, with
// `fetch` stood in for, so every request goes through the real API client. Every name is synthetic.

export const NOTHING_OUTSTANDING: SystemAttention = { worst: null, subjects: [], upgradeVersion: null };

export const SINCE = '2026-03-01T00:00:00Z';

export type Who = 'admin' | 'member' | 'failed' | 'pending';

export interface RenderSystemOptions {
    who?: Who;
    attention?: SystemAttention;
    /** Where the memory history starts (and what is behind it). */
    entries?: string[];
    component: ComponentType;
}

/**
 * Draws `component` at `/system` with the route's own search rule (an absent tab stays absent, an
 * unknown one is coerced). The stub answers who is signed in as `who` says: `failed` refuses the
 * read, `pending` never answers it.
 */
export function renderSystem({ who = 'admin', attention = NOTHING_OUTSTANDING, entries, component }: RenderSystemOptions) {
    window.scrollTo = (() => {}) as typeof window.scrollTo;
    const stub = stubFetch();
    const me = (isAdmin: boolean) => ({
        id: '00000000-0000-0000-0000-000000000001',
        username: 'user-a',
        displayName: 'User A',
        isAdmin,
    });
    // `pending` holds the sign-in read until the test lets it answer (as an admin).
    let releaseMe: () => void = () => {};
    const meGate = new Promise<void>((resolve) => { releaseMe = resolve; });
    if (who === 'admin' || who === 'member') {
        stub.on('GET', /^\/api\/auth\/me$/, me(who === 'admin'));
    } else if (who === 'failed') {
        stub.on('GET', /^\/api\/auth\/me$/, problem(500, 'Could not read the sign-in.'));
    } else {
        stub.on('GET', /^\/api\/auth\/me$/, () => meGate.then(() => me(true)));
    }
    stub.on('GET', /^\/api\/admin\/notifications\/attention$/, attention);
    stub.on('GET', /^\/api\/meta\/version$/, {
        api: { version: '1.0.0', build: 42, commit: 'abc1234', commitDate: '2026-06-23' },
        db: { schemaVersion: 139, script: '139_global_scheduled_jobs.sql' },
    });

    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const root = createRootRoute({ component: Outlet });
    const system = createRoute({
        getParentRoute: () => root,
        path: '/system',
        component: component as RouteComponent,
        validateSearch: (search: Record<string, unknown>): { tab?: SystemTab } =>
            search.tab === undefined ? {} : { tab: coerceSystemTab(search.tab) },
    });
    const elsewhere = ['/', '/settings', '/ledgers/$ledgerId'].map((path) => (
        createRoute({ getParentRoute: () => root, path, component: () => <main>elsewhere</main> })
    ));
    const router = createRouter({
        routeTree: root.addChildren([system, ...elsewhere]),
        history: createMemoryHistory({ initialEntries: entries ?? ['/system'] }),
        context: { queryClient },
    });
    const rendered = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { ...rendered, router, queryClient, stub: stub as FetchStub, releaseMe };
}

/** The address the router is at now, as `/system?tab=about`. */
export function here(router: { state: { location: { pathname: string; searchStr: string } } }): string {
    return `${router.state.location.pathname}${router.state.location.searchStr}`;
}
