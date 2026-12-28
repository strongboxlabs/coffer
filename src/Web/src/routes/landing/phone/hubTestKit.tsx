import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    RouterProvider,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
} from '@tanstack/react-router';
import { vi } from 'vitest';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { DemoJob } from '@/lib/api';
import type { LedgerSummary } from '@/lib/types';
import type { LedgerAttention } from '@/lib/types/notification';

/**
 * Test support for the hub's phone drawing and its dispatcher (ADR-0135): the reads the hub makes
 * answered at `fetch`, and the page mounted in a memory router with the places it links to drawn as
 * text (`at /imports/moneydance`). Every name is synthetic.
 */

export const LEDGER_A = '00000000-0000-0000-0000-0000000000a1';
export const LEDGER_B = '00000000-0000-0000-0000-0000000000a2';
export const LEDGER_C = '00000000-0000-0000-0000-0000000000a3';
export const DEMO_NOTE_KEY = 'coffer.demoJob';

export const ledger = (
    id: string, name: string, role: LedgerSummary['role'] = 'owner', over: Partial<LedgerSummary> = {},
): LedgerSummary => ({ id, name, role, currencyCode: 'USD', ...over });

export function demoJob(over: Partial<DemoJob> = {}): DemoJob {
    return {
        jobId: 'job-1', state: 'running', completed: 3, total: 5, step: 'accounts',
        ledgerId: null, error: null, warnings: [], skippedTransactions: [], skippedTransactionsNotListed: 0,
        ledgerName: 'Demo', phase: 'import', stepNumber: 2, stepLabel: 'Adding accounts',
        ...over,
    };
}

export interface HubWorld {
    /** The list; 'failed' answers 500, and a promise holds the read in flight. */
    ledgers?: LedgerSummary[] | 'failed' | Promise<LedgerSummary[]>;
    attention?: LedgerAttention[];
    /** The caller's latest Demo build; none by default. */
    job?: DemoJob | null;
    /** What POST /api/ledgers/demo answers. */
    startDemo?: unknown;
    /** What POST /api/ledgers answers; a promise holds it in flight. */
    createLedger?: unknown;
}

/** The hub's reads, and the two writes it can make, answered at `fetch`. */
export function serveHub(world: HubWorld = {}): FetchStub {
    sessionStorage.clear();
    const ledgers = world.ledgers ?? [ledger(LEDGER_A, 'Ledger A')];
    const createAnswer = world.createLedger ?? ledger(LEDGER_C, 'Ledger C');
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, ledgers === 'failed'
            ? () => new Response(JSON.stringify({ title: 'Failed', detail: 'Failed.' }), {
                status: 500, headers: { 'Content-Type': 'application/problem+json' },
            })
            : ledgers instanceof Promise ? () => ledgers : ledgers)
        .on('GET', /^\/api\/ledgers\/attention$/, world.attention ?? [])
        .on('GET', /^\/api\/ledgers\/demo\/job$/, world.job ?? undefined)
        .on('POST', /^\/api\/ledgers\/demo$/, world.startDemo ?? demoJob())
        .on('POST', /^\/api\/ledgers$/, createAnswer instanceof Promise ? () => createAnswer : createAnswer);
}

/** Mounts one page at `/`, with the places the hub links to drawn as text. */
export function renderHub(component: () => ReactElement | null) {
    // jsdom has no scrollTo; the router asks for one on a navigation.
    vi.stubGlobal('scrollTo', () => {});
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const hub = createRoute({ getParentRoute: () => root, path: '/', component });
    const others = ['/imports/moneydance', '/ledgers/$ledgerId', '/system'].map((path) => createRoute({
        getParentRoute: () => root,
        path,
        component: () => <div>{`at ${path}`}</div>,
    }));
    const router = createRouter({
        routeTree: root.addChildren([hub, ...others]),
        history: createMemoryHistory({ initialEntries: ['/'] }),
        context: { queryClient },
    });
    const view = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { view, router, queryClient };
}
