import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
} from '@tanstack/react-router';
import { afterEach, beforeEach, vi } from 'vitest';

import { ShellChromeContext } from '@/lib/shellChrome';

import { LEDGER } from '../homeTestFixtures';
import { HomePhone } from './HomePhone';

// The phone Overview's render helpers (re-exported by `homePhoneTestKit`, which tests import):
// the harness and a router with the phone page and every route its links reach. This file
// exports functions only. Every name and figure is synthetic.

/** The fixture's today is 2026-03-12 (`TODAY`): only the date is faked, timers stay real so queries settle. */
export function installHomePhoneHarness(): void {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 2, 12, 15, 0, 0));
        vi.stubGlobal('scrollTo', () => {});
        window.localStorage.setItem('coffer.layout', 'phone');
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        window.localStorage.removeItem('coffer.layout');
    });
}

/** The phone Overview at /ledgers/<fixture ledger>, with every route its links reach. */
export function renderHomePhone(options: { chrome?: { hideRail: () => () => void } } = {}) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const stubPage = () => <main>elsewhere</main>;
    const paths = [
        '/', '/ledgers/$ledgerId/settings', '/ledgers/$ledgerId/reminders', '/ledgers/$ledgerId/accounts',
        '/ledgers/$ledgerId/accounts/$accountId', '/ledgers/$ledgerId/budget', '/ledgers/$ledgerId/reports',
        '/ledgers/$ledgerId/reports/view', '/ledgers/$ledgerId/securities', '/ledgers/$ledgerId/categories',
        '/ledgers/$ledgerId/structure', '/imports/moneydance', '/system', '/account',
    ];
    const home = createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: HomePhone });
    const others = paths.map((path) => createRoute({ getParentRoute: () => root, path, component: stubPage }));
    const router = createRouter({
        routeTree: root.addChildren([home, ...others]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}`] }),
        context: { queryClient },
    });
    const rendered = render(
        <ShellChromeContext.Provider value={options.chrome ?? null}>
            <QueryClientProvider client={queryClient}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <RouterProvider router={router as any} />
            </QueryClientProvider>
        </ShellChromeContext.Provider>,
    );
    return { ...rendered, queryClient, router };
}
