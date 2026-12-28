import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    createBrowserHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
    useParams,
} from '@tanstack/react-router';

import { stubFetch } from '@/lib/annotations/fetchStub';
import type { AccountSummary, LedgerSummary } from '@/lib/types';

import { GoToMenu } from './GoToMenu';

// Following a link out of the phone's Go to sheet leaves the browser's history as a plain
// navigation would: the sheet's own history entry is given back, so the next Back returns to
// the page the sheet was opened on in one step and a Forward returns to where the link went.
// Run on the browser's own history (jsdom's), the one the sheets push to, with the router on
// it. Mocked at `fetch`; every name is synthetic.

const LEDGER_A = '00000000-0000-0000-0000-000000000010';
const LEDGER_B = '00000000-0000-0000-0000-000000000011';
const CHECKING = '00000000-0000-0000-0000-000000000101';

const ledger = (id: string, name: string): LedgerSummary => ({ id, name, role: 'owner', currencyCode: 'USD' });

const ACCOUNTS: AccountSummary[] = [{
    id: CHECKING, ledgerId: LEDGER_A, name: 'Checking A', parentId: null, accountType: 'bank', categoryKind: null,
    currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0,
    holdingsAccountId: null, isTradeCommission: false, version: 1,
}];

function Page({ name }: { name: string }) {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId?: string };
    return (
        <main>
            <h1>{name}</h1>
            {ledgerId ? <p>{`ledger:${ledgerId}`}</p> : null}
            <GoToMenu />
        </main>
    );
}

function mount(path: string) {
    stubFetch()
        .on('GET', /^\/api\/ledgers$/, [ledger(LEDGER_A, 'Ledger A'), ledger(LEDGER_B, 'Ledger B')])
        .on('GET', /^\/api\/auth\/me$/, { id: 'user-1', username: 'user-a', displayName: 'User A', isAdmin: false })
        .on('GET', /^\/api\/ledgers\/attention$/, [])
        .on('GET', /^\/api\/admin\/notifications\/attention$/, { worst: null, subjects: [], upgradeVersion: null })
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/accounts\/balances$/, [])
        .on('GET', /\/account-folders$/, [])
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/feed-connections$/, []);
    window.history.replaceState(null, '', path);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const page = (to: string, name: string) => createRoute({ getParentRoute: () => root, path: to, component: () => <Page name={name} /> });
    const L = '/ledgers/$ledgerId';
    const history = createBrowserHistory();
    const router = createRouter({
        routeTree: root.addChildren([
            page('/', 'Manage ledgers page'),
            page(L, 'Overview page'),
            page(`${L}/reminders`, 'Reminders page'),
            page(`${L}/accounts/$accountId`, 'Register page'),
            page('/system', 'System page'),
        ]),
        history,
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { history };
}

/** Lets what the sheets gave back arrive: a `go` is delivered a task later. */
const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 150)); });

/** Presses the browser's Back or Forward, then counts the `popstate` events it took to settle. */
async function press(direction: 'back' | 'forward'): Promise<number> {
    let pops = 0;
    const count = () => { pops += 1; };
    window.addEventListener('popstate', count);
    try {
        await act(async () => {
            if (direction === 'back') window.history.back(); else window.history.forward();
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        });
        await settle();
    } finally {
        window.removeEventListener('popstate', count);
    }
    return pops;
}

async function openMenu() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Menu' }));
    const sheet = await screen.findByRole('dialog', { name: 'Go to' });
    return { user, sheet };
}

beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    window.scrollTo = vi.fn();
});

afterEach(async () => {
    cleanup();
    await settle();
    vi.restoreAllMocks();
});

describe('following a link out of the Go to sheet', () => {
    it('leaves no spare entry: Back returns to the page the sheet was opened on in one step, and Forward comes back', async () => {
        const { history } = mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();

        await user.click(within(sheet).getByRole('link', { name: 'Reminders' }));
        expect(await screen.findByRole('heading', { name: 'Reminders page' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await settle();

        expect(await press('back')).toBe(1);
        expect(await screen.findByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
        expect(history.location.pathname).toBe(`/ledgers/${LEDGER_A}`);

        expect(await press('forward')).toBe(1);
        expect(await screen.findByRole('heading', { name: 'Reminders page' })).toBeInTheDocument();
        expect(history.location.pathname).toBe(`/ledgers/${LEDGER_A}/reminders`);
    });

    it('leaves no spare entry when the link is an account', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();

        await user.click(await within(sheet).findByRole('link', { name: /Checking A/ }));
        expect(await screen.findByRole('heading', { name: 'Register page' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await settle();

        expect(await press('back')).toBe(1);
        expect(await screen.findByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
    });

    it('leaves no spare entry when another ledger is chosen from the ledger list over the sheet', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();

        await user.click(await within(sheet).findByRole('button', { name: 'Ledger Ledger A' }));
        const list = await screen.findByRole('dialog', { name: 'Ledger' });
        await user.click(within(list).getByRole('radio', { name: 'Ledger B' }));
        expect(await screen.findByText(`ledger:${LEDGER_B}`)).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await settle();

        expect(await press('back')).toBe(1);
        expect(await screen.findByText(`ledger:${LEDGER_A}`)).toBeInTheDocument();
    });

    it('leaves no spare entry when Manage ledgers is followed from the ledger list over the sheet', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();

        await user.click(await within(sheet).findByRole('button', { name: 'Ledger Ledger A' }));
        const list = await screen.findByRole('dialog', { name: 'Ledger' });
        await user.click(within(list).getByRole('link', { name: 'Manage ledgers…' }));
        expect(await screen.findByRole('heading', { name: 'Manage ledgers page' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await settle();

        expect(await press('back')).toBe(1);
        expect(await screen.findByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
    });

    it('steps back once, not twice, when the link is tapped twice before the page changes', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { sheet } = await openMenu();
        const link = within(sheet).getByRole('link', { name: 'Reminders' });

        // Two taps in one task: the second arrives before the first Back has.
        act(() => { link.click(); link.click(); });
        expect(await screen.findByRole('heading', { name: 'Reminders page' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await settle();

        expect(await press('back')).toBe(1);
        expect(await screen.findByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
    });

    it('leaves a modified tap to the browser: nothing is stepped back and the sheet stays', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();
        const before = window.history.length;

        // jsdom has no tabs: it prints that it cannot navigate, which is the browser's part of the tap.
        await user.keyboard('{Control>}');
        await user.click(within(sheet).getByRole('link', { name: 'Reminders' }));
        await user.keyboard('{/Control}');
        await settle();

        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
        expect(window.history.length).toBe(before);
    });

    it('leaves a link that opens elsewhere to the browser too', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();
        const before = window.history.length;
        within(sheet).getByRole('link', { name: 'Reminders' }).setAttribute('target', '_blank');

        await user.click(within(sheet).getByRole('link', { name: 'Reminders' }));
        await settle();

        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
        expect(window.history.length).toBe(before);
    });

    it('still closes on Back with the sheet open, and stays on the page', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        await openMenu();

        expect(await press('back')).toBe(1);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
    });
});
