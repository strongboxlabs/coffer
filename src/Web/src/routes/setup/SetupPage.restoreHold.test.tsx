import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import * as authModule from '@/lib/auth';

import { SetupPage } from './SetupPage';

// The desktop's restore step holds the layout while it is mounted: a chosen file, a typed
// passphrase, an upload in flight and an accepted attempt would all be dropped by a window that
// flips to the phone, whose chooser starts over (ADR-0135). The chooser holds nothing.

const held = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/layoutMode', async (importOriginal) => {
    const { useEffect } = await import('react');
    return {
        ...(await importOriginal<typeof import('@/lib/layoutMode')>()),
        // A live count of the holds in force: taken on mount, given back on unmount.
        useLayoutHold: (active = true) => {
            useEffect(() => {
                if (!active) return undefined;
                held.count += 1;
                return () => { held.count -= 1; };
            }, [active]);
        },
    };
});

function renderSetup() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const setup = createRoute({ getParentRoute: () => root, path: '/setup/$token', component: SetupPage });
    const router = createRouter({
        routeTree: root.addChildren([setup]),
        history: createMemoryHistory({ initialEntries: ['/setup/tok-1'] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    held.count = 0;
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.spyOn(authModule, 'fetchSetupInfo').mockResolvedValue({ restorePartSizeBytes: 1000 });
});

describe('SetupPage: the restore step', () => {
    it('holds the layout from the moment it opens until Back', async () => {
        renderSetup();
        const user = userEvent.setup();
        await screen.findByText('Welcome to Coffer');
        expect(held.count).toBe(0);

        await user.click(screen.getByRole('button', { name: /restore from a backup/i }));
        await screen.findByText('Backup file');
        expect(held.count).toBe(1);

        await user.click(screen.getByRole('button', { name: /back/i }));
        await screen.findByText('Welcome to Coffer');
        expect(held.count).toBe(0);
    });

    it('holds nothing at the create form until something is typed', async () => {
        renderSetup();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: /set up a new install/i }));
        const username = await screen.findByLabelText(/username/i);
        expect(held.count).toBe(0);

        await user.type(username, 'u');
        expect(held.count).toBe(1);
    });
});
