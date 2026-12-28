import { render, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { LAST_LEDGER_STORAGE_KEY } from '@/lib/lastLedger';

import { RailProbe } from './RailProbe';

/**
 * Test support for the phone pages that hide the rail: whether a reload keeps the ledger the
 * reader was in. The rail is what remembers the last ledger on the desktop (it mounts
 * `useEffectiveLedger`), so a page that hides it must write the same memory itself; a reload then
 * starts at a surface with no ledger in its route (`/system`) and a fresh query cache, and the
 * rail's own hook answers for whichever ledger the tab remembered.
 *
 * `ledgers` are served by the test's fetch stub (`GET /api/ledgers`), the one the page under test
 * was shown against, with another ledger FIRST: a reload that forgot the ledger would land on that.
 */

/** What the tab remembers now (the same sessionStorage key the rail reads). */
export const rememberedLedger = (): string | null => window.sessionStorage.getItem(LAST_LEDGER_STORAGE_KEY);

/** One page load on `/system`: a fresh query cache and router, nothing kept but what the tab's storage holds. */
export function renderReloadedRail() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const system = createRoute({ getParentRoute: () => root, path: '/system', component: RailProbe });
    const router = createRouter({
        routeTree: root.addChildren([system]),
        history: createMemoryHistory({ initialEntries: ['/system'] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

/** The ledger the reloaded rail answers for, once its list has arrived and the probe has drawn. */
export async function ledgerAfterReload(): Promise<string> {
    // The hook answers nothing until the ledger list has arrived; the answer after it is the one that counts.
    await waitFor(() => expect(screen.getByTestId('effective-ledger')).not.toHaveTextContent('none'));
    return screen.getByTestId('effective-ledger').textContent ?? '';
}
