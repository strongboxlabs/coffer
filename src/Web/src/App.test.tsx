import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import {
    createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider,
} from '@tanstack/react-router';

import { RootLayout } from './App';

/**
 * The root layout runs once for the whole app, so what has to hold at every boot is held here:
 * a history entry left by a sheet that was open when the page reloaded is given back on
 * whatever route the page reloads to, not only on the screen that opens sheets.
 */

const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;

afterEach(async () => {
    await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
    });
});

describe('the root layout', () => {
    it('gives back the entry a sheet left behind, on any route', async () => {
        window.history.pushState({ __cofferSheet: 1 }, '');
        const root = createRootRoute({ component: RootLayout });
        const router = createRouter({
            routeTree: root.addChildren([
                createRoute({ getParentRoute: () => root, path: '/', component: () => <main>a page that opens no sheet</main> }),
            ]),
            history: createMemoryHistory({ initialEntries: ['/'] }),
        });

        render(<RouterProvider router={router} />);

        expect(await screen.findByText('a page that opens no sheet')).toBeInTheDocument();
        await waitFor(() => expect(depth()).toBe(0));
    });

    it('keeps every route clear of the side insets a turned phone has under viewport-fit=cover', async () => {
        const root = createRootRoute({ component: RootLayout });
        const router = createRouter({
            routeTree: root.addChildren([
                createRoute({ getParentRoute: () => root, path: '/', component: () => <main>a page</main> }),
            ]),
            history: createMemoryHistory({ initialEntries: ['/'] }),
        });

        render(<RouterProvider router={router} />);

        const shell = (await screen.findByText('a page')).parentElement!;
        expect(shell).toHaveClass('pl-safe', 'pr-safe');
    });
});
