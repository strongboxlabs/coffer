import type { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
} from '@tanstack/react-router';
import { expect, vi } from 'vitest';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference } from '@/lib/layoutMode';

/**
 * Test support for the public pages' dispatchers and phone drawings (ADR-0135): mounts one page at
 * its own path in a memory router and a query client, the way the app does, with the paths it may
 * navigate to drawn as text (`at /`). Every name a test types in is synthetic.
 */
export function renderPublicPage(options: {
    /** The address opened, search string included. */
    path: string;
    /** The route's pattern (`/setup/$token`); the path's own when absent. */
    pattern?: string;
    component: () => ReactElement | null;
    /** Further paths the page may navigate to. */
    routes?: readonly string[];
}) {
    const { path, component, routes = ['/'] } = options;
    // jsdom has no scrollTo; the router asks for one on a navigation. A test that calls this unstubs
    // globals afterwards.
    vi.stubGlobal('scrollTo', () => {});
    const pattern = options.pattern ?? path.split('?')[0]!;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const page = createRoute({ getParentRoute: () => root, path: pattern, component });
    const others = routes
        .filter((route) => route !== pattern)
        .map((route) => createRoute({
            getParentRoute: () => root,
            path: route,
            component: () => <div>{`at ${route}`}</div>,
        }));
    const router = createRouter({
        routeTree: root.addChildren([page, ...others]),
        history: createMemoryHistory({ initialEntries: [path] }),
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

/** What a test leaves behind: the stored Layout preference and the stubbed globals. Call it from `afterEach`. */
export function resetLayoutPreference() {
    vi.unstubAllGlobals();
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
}

/** The page's one `<main>`. */
export function pageMain(): HTMLElement {
    return screen.getByRole('main');
}

/**
 * The phone frame is drawn: the page starts under the device's top inset and is not centred. The
 * desktop's shell is the reverse, so each is told apart from the other by its `<main>`.
 */
export function expectPhoneFrame() {
    const main = pageMain();
    expect(main).toHaveClass('pt-safe');
    expect(main.className).not.toMatch(/justify-center/);
}

/** The desktop's shell is drawn: a centred card, with no safe-area padding. */
export function expectDesktopShell() {
    const main = pageMain();
    expect(main.className).toMatch(/justify-center|max-w-xl/);
    expect(main).not.toHaveClass('pt-safe');
}
