import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

// What the page pieces' tests share: a page drawn inside a router that knows the routes its links
// name, so each link has its real address. Functions only; every name is synthetic.

/** The routes the pieces link to, and `/here`, where the piece under test is drawn. */
const LINKED = ['/system', '/ledgers/$ledgerId', '/settings'];

/**
 * Draws `ui` as the page at `/here` and resolves once the router has put it on screen. The memory
 * history leaves the browser's own history alone: a test of the sheets' history entries builds its
 * own router on the browser's.
 */
export async function renderPage(ui: ReactNode) {
    // The router scrolls to the top on a navigation; jsdom has no scroll.
    window.scrollTo = (() => {}) as typeof window.scrollTo;
    const root = createRootRoute();
    const here = createRoute({ getParentRoute: () => root, path: '/here', component: () => <>{ui}</> });
    const linked = LINKED.map((path) => (
        createRoute({ getParentRoute: () => root, path, component: () => <main>linked: {path}</main> })
    ));
    const router = createRouter({
        routeTree: root.addChildren([here, ...linked]),
        history: createMemoryHistory({ initialEntries: ['/here'] }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rendered = render(<RouterProvider router={router as any} />);
    await router.load();
    return { ...rendered, router };
}
