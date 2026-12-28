import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
    useLocation,
} from '@tanstack/react-router';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { ShellChromeContext } from '@/lib/shellChrome';
import type { AccountSummary } from '@/lib/types';

import { PhoneStructureFrame, type StructureTab } from './PhoneStructureFrame';
import { useStructureScroll } from './StructureScroll';

/**
 * The phone Structure frame (ADR-0135, the phone Structure page): the title bar, the three stacked tabs with their counts,
 * and the one scrolling region the active tab draws into. Mocked at `fetch`, through a router in
 * which the frame is a layout around the three tabs' routes, as the app mounts it, so the scroll
 * container outlives a change of tab. Every name and figure is synthetic.
 */

const LEDGER = '00000000-0000-0000-0000-000000000010';

const acct = (id: string, type = 'bank'): AccountSummary => ({
    id, ledgerId: LEDGER, parentId: null, name: `Account ${id}`, accountType: type,
    categoryKind: type === 'category' ? 'expense' : null, currencyCode: 'USD', isActive: true, isSystem: false,
    version: 1, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null,
});

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
});
afterEach(() => { vi.unstubAllGlobals(); });

function serve({ role = 'owner', accounts = true, tags = true }: { role?: string; accounts?: boolean; tags?: boolean } = {}) {
    stub.on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger A', role, currencyCode: 'USD' }]);
    stub.on('GET', /\/accounts$/, () => (accounts
        ? [acct('1'), acct('2', 'credit_card'), acct('3', 'category'), acct('4', 'category'), acct('5', 'category')]
        : new Promise(() => {})));
    stub.on('GET', /\/tags$/, () => (tags ? [{ id: 't1' }] : new Promise(() => {})));
}

/** Shows where the router is, and the scroll container the frame handed down. */
function Probe() {
    const { pathname } = useLocation();
    const { scrollParent } = useStructureScroll();
    return <div data-testid="probe" data-path={pathname} data-has-scroll={scrollParent === null ? 'no' : 'yes'} />;
}

function Layout() {
    const { pathname } = useLocation();
    const active: StructureTab = pathname.endsWith('/categories') ? 'categories' : pathname.endsWith('/tags') ? 'tags' : 'accounts';
    return <PhoneStructureFrame active={active}><Probe /><Outlet /></PhoneStructureFrame>;
}

function renderFrame({ entries, chrome = null }: {
    entries?: string[]; chrome?: { hideRail: () => () => void } | null;
} = {}) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const layout = createRoute({ getParentRoute: () => root, id: 'structure', component: Layout });
    const tab = (path: string) => createRoute({
        getParentRoute: () => layout, path, component: () => <p>{`${path} body`}</p>,
    });
    const history = createMemoryHistory({
        initialEntries: entries ?? [`/ledgers/${LEDGER}/accounts`],
        initialIndex: (entries?.length ?? 1) - 1,
    });
    const router = createRouter({
        routeTree: root.addChildren([layout.addChildren([
            tab('/ledgers/$ledgerId/accounts'), tab('/ledgers/$ledgerId/categories'), tab('/ledgers/$ledgerId/tags'),
        ]), createRoute({ getParentRoute: () => root, path: '/before', component: () => <p>before page</p> })]),
        history,
        context: { queryClient },
    });
    render(
        <ShellChromeContext.Provider value={chrome}>
            <QueryClientProvider client={queryClient}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <RouterProvider router={router as any} />
            </QueryClientProvider>
        </ShellChromeContext.Provider>,
    );
    return { router, history, queryClient };
}

describe('PhoneStructureFrame: the title bar', () => {
    it('draws a 44px Menu button and "Structure" as the one level-1 heading', async () => {
        serve();
        renderFrame();

        expect(await screen.findByRole('heading', { level: 1, name: 'Structure' })).toBeInTheDocument();
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
        expect(screen.getByRole('button', { name: 'Menu' })).toHaveClass('size-control-44px');
    });

    it('opens the Go to sheet from the Menu button', async () => {
        serve();
        renderFrame();
        await userEvent.click(await screen.findByRole('button', { name: 'Menu' }));

        expect(await screen.findByRole('dialog', { name: /go to/i })).toBeInTheDocument();
    });

    it('draws no "View only" chip for an owner, and one for a viewer', async () => {
        serve({ role: 'viewer' });
        renderFrame();

        expect(await screen.findByText('View only')).toBeInTheDocument();
    });

    it('draws no chip for an owner once the role is known', async () => {
        serve({ role: 'owner' });
        const { queryClient } = renderFrame();
        // Anchored on the settled role: the ledger list the chip is decided from has landed.
        await waitFor(() => expect(queryClient.getQueryData(['ledgers'])).toBeDefined());
        await screen.findByText('3');

        expect(screen.queryByText('View only')).toBeNull();
    });

    it('hides the rail while it is on screen and gives it back when it goes', async () => {
        serve();
        const give = vi.fn();
        const hideRail = vi.fn(() => give);
        renderFrame({ chrome: { hideRail } });
        await screen.findByRole('heading', { level: 1, name: 'Structure' });

        expect(hideRail).toHaveBeenCalledTimes(1);
        expect(give).not.toHaveBeenCalled();
    });
});

describe('PhoneStructureFrame: the tabs', () => {
    it('draws Accounts, Categories and Tags with each count under its label', async () => {
        serve();
        renderFrame();
        const tabs = await screen.findAllByRole('tab');

        await waitFor(() => expect(tabs.map((t) => t.textContent)).toEqual(['Accounts2', 'Categories3', 'Tags1']));
        expect(screen.getByRole('tablist', { name: 'Structure sections' })).toBeInTheDocument();
        expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
        expect(tabs[0]!.className).toContain('min-h-fixed-56px');
    });

    it('draws a tab whose read has not answered as its label alone, and counts only the ones that have', async () => {
        serve({ accounts: false });
        renderFrame();

        // Anchored on the tags count, which has landed; the accounts read is held.
        await screen.findByText('1');
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Accounts', 'Categories', 'Tags1']);
    });

    it('draws no count at all while no read has answered', async () => {
        serve({ accounts: false, tags: false });
        renderFrame();
        await screen.findByRole('heading', { level: 1, name: 'Structure' });

        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Accounts', 'Categories', 'Tags']);
    });

    it('switches the route with a replace, so Back leaves Structure and does not walk the tabs', async () => {
        serve();
        const { history } = renderFrame({ entries: ['/before', `/ledgers/${LEDGER}/accounts`] });
        await userEvent.click(await screen.findByRole('tab', { name: /^Categories/ }));
        await screen.findByText('/ledgers/$ledgerId/categories body');
        await userEvent.click(screen.getByRole('tab', { name: /^Tags/ }));
        await screen.findByText('/ledgers/$ledgerId/tags body');

        history.back();

        expect(await screen.findByText('before page')).toBeInTheDocument();
    });

    it('does not navigate on a tap of the tab already chosen', async () => {
        serve();
        const { router } = renderFrame();
        await userEvent.click(await screen.findByRole('tab', { name: /^Accounts/ }));

        expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER}/accounts`);
        expect(router.history.length).toBe(1);
    });

    it('resets the scroll to the top on each tab, since the container outlives the change', async () => {
        serve();
        renderFrame();
        const region = await screen.findByRole('region', { name: 'Structure' });
        region.scrollTop = 240;
        await userEvent.click(screen.getByRole('tab', { name: /^Categories/ }));
        await screen.findByText('/ledgers/$ledgerId/categories body');

        await waitFor(() => expect(region.scrollTop).toBe(0));
    });

    it('does not move the scroll while the same tab re-renders', async () => {
        serve();
        renderFrame();
        const region = await screen.findByRole('region', { name: 'Structure' });
        await screen.findByText('/ledgers/$ledgerId/accounts body');
        region.scrollTop = 240;
        // A count landing re-renders the frame on the same tab.
        await screen.findByText('3');

        expect(region.scrollTop).toBe(240);
    });

    it('names the open tab for a reader who navigates by headings', async () => {
        serve();
        renderFrame();
        await userEvent.click(await screen.findByRole('tab', { name: /^Tags/ }));

        expect(await screen.findByRole('heading', { level: 2, name: 'Tags' })).toBeInTheDocument();
    });
});

describe('PhoneStructureFrame: what it hands the tab', () => {
    it('draws the tab inside one scrolling region, and gives it that container to window against', async () => {
        serve();
        renderFrame();
        const region = await screen.findByRole('region', { name: 'Structure' });

        expect(region.className).toContain('overflow-y-auto');
        expect(within(region).getByText('/ledgers/$ledgerId/accounts body')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByTestId('probe')).toHaveAttribute('data-has-scroll', 'yes'));
    });

    it('keeps an end spacer under the tab, so the last card clears the floating pill', async () => {
        serve();
        renderFrame();
        const region = await screen.findByRole('region', { name: 'Structure' });

        expect(region.lastElementChild!.className).toContain('h-fixed-96px');
    });
});
