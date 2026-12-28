import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { LAYOUT_STORAGE_KEY } from '@/lib/layoutMode';

import { SETTINGS_TABS } from '../settingsTabs';
import { LEDGER_ID, SETTINGS_PATH, currentStub, installHarness, serve, type Role } from './generalMembersTestKit';
import { SettingsIndex } from './SettingsIndex';

// The Settings index on a phone (ADR-0135 D1): nine 44px rows in the desktop's order and words, not
// filtered by role, the desktop's attention dot and count on Notifications, and a tap that hands the
// section to the page. Every name is synthetic.

installHarness();

async function renderIndex({ role = 'owner', attention = [] as Array<Record<string, unknown>> } = {}, onOpen = vi.fn()) {
    serve({ role: role as Role });
    currentStub().on('GET', /^\/api\/ledgers\/attention$/, attention);
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'phone');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const settings = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/settings',
        component: () => <SettingsIndex onOpen={onOpen} />,
    });
    const router = createRouter({
        routeTree: root.addChildren([settings]),
        history: createMemoryHistory({ initialEntries: [SETTINGS_PATH] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    await screen.findByRole('navigation', { name: 'Settings sections' });
    return { onOpen };
}

describe('SettingsIndex', () => {
    it('lists the nine sections in the desktop\'s order and words, each a 44px row', async () => {
        await renderIndex();

        const rows = within(screen.getByRole('navigation', { name: 'Settings sections' })).getAllByRole('button');
        expect(rows.map((r) => r.textContent)).toEqual(SETTINGS_TABS.map((t) => t.label));
        expect(rows.map((r) => r.textContent)).toEqual([
            'General', 'Members', 'Snapshots', 'Bank feeds', 'Quotes',
            'Exchange rates', 'Notifications', 'Activity', 'Import layouts',
        ]);
        for (const row of rows) expect(row.className).toMatch(/min-h-control-44px/);
        expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
        expect(screen.getByText('Per-ledger administration.')).toBeInTheDocument();
    });

    it.each(['owner', 'editor', 'viewer'] as const)('is not filtered by role: a %s sees every row', async (role) => {
        await renderIndex({ role });
        expect(within(screen.getByRole('navigation', { name: 'Settings sections' })).getAllByRole('button')).toHaveLength(9);
    });

    it('hands the section to the page on a tap, by the desktop\'s tab id', async () => {
        const { onOpen } = await renderIndex();

        await userEvent.setup().click(screen.getByRole('button', { name: 'Bank feeds' }));
        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onOpen).toHaveBeenCalledWith('feeds');
        await userEvent.setup().click(screen.getByRole('button', { name: 'Exchange rates' }));
        expect(onOpen).toHaveBeenLastCalledWith('rates');
        await userEvent.setup().click(screen.getByRole('button', { name: 'Import layouts' }));
        expect(onOpen).toHaveBeenLastCalledWith('layouts');
    });

    it('marks Notifications with the ledger\'s attention dot and count, and no other row', async () => {
        await renderIndex({ attention: [{ ledgerId: LEDGER_ID, severity: 'critical', count: 2 }] });

        const notifications = await screen.findByRole('button', { name: /^Notifications Ledger A needs attention: 2 critical problems outstanding$/ });
        expect(notifications).toHaveTextContent('2');
        // The anchor: every other row is its bare label.
        for (const label of ['General', 'Members', 'Snapshots', 'Bank feeds', 'Quotes', 'Exchange rates', 'Activity', 'Import layouts']) {
            expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
        }
    });

    it('says one problem in the singular, as the desktop tab does', async () => {
        await renderIndex({ attention: [{ ledgerId: LEDGER_ID, severity: 'warning', count: 1 }] });
        expect(await screen.findByRole('button', { name: /^Notifications Ledger A needs attention: 1 problem outstanding$/ })).toBeInTheDocument();
    });

    it('draws no dot where the ledger has no outstanding problem', async () => {
        await renderIndex({ attention: [{ ledgerId: 'another-ledger', severity: 'critical', count: 4 }] });
        // Settled: the attention read has been made and has had time to land.
        await waitFor(() => expect(currentStub().callsTo('GET', /\/attention$/)).toHaveLength(1));
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
        expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
        expect(screen.queryByText(/needs attention/)).toBeNull();
    });
});
