import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
} from '@tanstack/react-router';
import { expect } from 'vitest';

/**
 * Test support for the public pages' hooks: runs a hook inside a memory router and a query client,
 * the way the page renders it, and hands back what it returned. The hook is rendered in the root,
 * so it outlives a navigation; `routes` are extra paths it may navigate to (each route draws its own
 * path as text, so a test can see where it landed).
 */
export async function renderHookInRouter<T>(
    useHook: () => T,
    options: { path?: string; routes?: readonly string[]; client?: QueryClient } = {},
) {
    const { path = '/', routes = [], client } = options;
    const queryClient = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const result = { current: undefined as T | undefined };

    function Probe() {
        result.current = useHook();
        return null;
    }

    // The probe sits in the root, so it stays mounted whichever route the hook navigates to.
    const root = createRootRoute({
        component: () => (
            <>
                <Probe />
                <Outlet />
            </>
        ),
    });
    const paths = [...new Set([path.split('?')[0]!, ...routes])];
    const children = paths.map((route) => createRoute({
        getParentRoute: () => root,
        path: route,
        component: () => <div>{`at ${route}`}</div>,
    }));
    const router = createRouter({
        routeTree: root.addChildren(children),
        history: createMemoryHistory({ initialEntries: [path] }),
        context: { queryClient },
    });
    const view = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    await waitFor(() => expect(result.current).toBeDefined());
    return {
        view,
        router,
        queryClient,
        /** What the hook returned on its latest render. */
        get current(): T {
            return result.current as T;
        },
    };
}
