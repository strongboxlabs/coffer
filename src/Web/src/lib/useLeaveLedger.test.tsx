import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider,
} from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub, type StubProblem } from '@/lib/annotations/fetchStub';
import type { AccountSummary, LedgerSummary } from '@/lib/types';
import type { LedgerAttention } from '@/lib/types/notification';
import { useLeaveLedger } from '@/lib/useLeaveLedger';
import { createAppRouter } from '@/router';

// Leaving a ledger the reader can no longer open (useLeaveLedger): deleting it, or
// removing themselves from it. Through the whole app, its signed-in shell with the rail,
// the ledger's settings and the ledger list it lands on, the server mocked at fetch. Once
// the server has done it, the app asks nothing more of the ledger it left (the server
// refuses every such read, each one an error in its log), keeps nothing of it to draw
// again, and reads afresh what the ledger fed on the page it lands on. Every name is
// invented.

const LEFT = '00000000-0000-0000-0000-000000000010';
const OTHER = '00000000-0000-0000-0000-000000000020';
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false };

/** An account of the ledger to leave, drawn in the rail while the reader can open it. */
const ACCOUNT_A: AccountSummary = {
    id: '00000000-0000-0000-0000-000000000031',
    ledgerId: LEFT,
    parentId: null,
    name: 'Account A',
    accountType: 'bank',
    categoryKind: null,
    currencyCode: 'USD',
    isActive: true,
    isSystem: false,
    feedConnectionId: null,
    needsReviewCount: 0,
    holdingsAccountId: null,
    version: 1, isTradeCommission: false,
    institutionName: null,
    importProviderKey: null,
};

/** The ledger to leave needs attention, until the server no longer counts it for the reader. */
const LEFT_CRITICAL: LedgerAttention = { ledgerId: LEFT, severity: 'critical', count: 1 };

/** The server's answer to a read of a ledger the reader can no longer open (LedgerAuthorizer). */
const notVisible = () => problem(422, 'Ledger not found or not visible to this user.', 'ledger-not-visible');

/** Watches the page for the left ledger's name; disconnected after each test. */
let watching: MutationObserver | null = null;

beforeEach(() => {
    window.scrollTo = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    localStorage.clear();
});
afterEach(() => {
    watching?.disconnect();
    watching = null;
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
});

/** A read of the ledger to leave: `body` while the reader can open it, the server's refusal once they have left it. */
type WhileOpen = (body: unknown) => () => unknown;

/**
 * The app at `path`, the reader an owner of the ledger to leave and a viewer of one
 * other. `routes` routes the reads of the ledger's page, each through `whileOpen`, and
 * the request that leaves it, whose handler calls `left`; after that the server lists
 * the ledger no more, counts no attention for it, and refuses every read of it. A read
 * of the ledger list sent after that is held until `releaseList`, so a test can see what
 * the app offers while it is in flight.
 */
function renderApp(path: string, routes: (stub: FetchStub, whileOpen: WhileOpen, left: () => void) => void) {
    let visible: LedgerSummary[] = [
        { id: LEFT, name: 'Ledger A', role: 'owner', currencyCode: 'USD' },
        { id: OTHER, name: 'Ledger B', role: 'viewer', currencyCode: 'USD' },
    ];
    const state = { leftAt: null as number | null };
    const held: (() => void)[] = [];
    const releaseList = () => { for (const release of held.splice(0)) release(); };
    const whileOpen: WhileOpen = (body) => (): unknown | StubProblem => (state.leftAt === null ? body : notVisible());
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, () => (state.leftAt === null
            ? visible
            : new Promise((resolve) => { held.push(() => resolve(visible)); })))
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /^\/api\/ledgers\/attention$/, () => (state.leftAt === null ? [LEFT_CRITICAL] : []))
        .on('GET', /\/accounts$/, [])
        .on('GET', new RegExp(`^/api/ledgers/${LEFT}/accounts$`), whileOpen([ACCOUNT_A]))
        .on('GET', /\/reports\/pins$/, [])
        .on('GET', /\/notifications\/events$/, []);
    routes(stub, whileOpen, () => {
        // Every request from here on was sent once the server had done the leave.
        state.leftAt = stub.calls.length;
        visible = visible.filter((l) => l.id !== LEFT);
    });
    // As the app's client (main.tsx): a read within 30 seconds is fresh.
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 30_000 }, mutations: { retry: false } },
    });
    // Every text naming the left ledger put on the page once the server had done the
    // leave, however briefly it stayed there: a frame the reader could see.
    const namedAfterLeaving: string[] = [];
    watching = new MutationObserver((records) => {
        if (state.leftAt === null) return;
        for (const record of records) {
            const texts = record.type === 'characterData'
                ? [record.target.textContent ?? '']
                : [...record.addedNodes].map((node) => node.textContent ?? '');
            namedAfterLeaving.push(...texts.filter((text) => text.includes('Ledger A')));
        }
    });
    watching.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.history.replaceState(null, '', path);
    const router = createAppRouter(queryClient);
    render(
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
        </QueryClientProvider>,
    );
    /** Every request for the left ledger sent once the server had done the leave. */
    const askedOfLeft = () => (state.leftAt === null ? [] : stub.calls.slice(state.leftAt))
        .filter((c) => c.path.startsWith(`/api/ledgers/${LEFT}`))
        .map((c) => `${c.method} ${c.path}`);
    /** Every read of the left ledger the cache still holds, observed or not. */
    const cachedOfLeft = () => queryClient.getQueryCache().findAll()
        .filter((q) => JSON.stringify(q.queryKey).includes(LEFT))
        .map((q) => JSON.stringify(q.queryKey));
    /** The ledger list read from the server once the server had done the leave. */
    const listReadAfter = () => (state.leftAt === null ? [] : stub.calls.slice(state.leftAt))
        .filter((c) => c.method === 'GET' && c.path === '/api/ledgers');
    return { stub, router, queryClient, askedOfLeft, cachedOfLeft, listReadAfter, releaseList, state, namedAfterLeaving };
}

type App = ReturnType<typeof renderApp>;

/** The wordmark's, the switcher's and a ledger row's dot all say this, each with its own subject. */
const NEEDS_ATTENTION = /needs attention/;

/**
 * Landed on the ledger list. At no moment since the server did the leave has the page
 * named the left ledger: not on the way out, not while the list is read again from the
 * server (held in flight). Once it is read, the rail has moved on to the ledger the
 * reader can still open and read its accounts.
 */
async function landedOnTheList({ stub, router, askedOfLeft, listReadAfter, releaseList, namedAfterLeaving }: App) {
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    // Nothing was asked of it on the way out, while the route still named it.
    expect(askedOfLeft()).toEqual([]);
    await waitFor(() => expect(listReadAfter().length).toBeGreaterThan(0));
    releaseList();
    await waitFor(() => expect(screen.getByRole('button', { name: /switch ledger/i })).toHaveTextContent('Ledger B'));
    await waitFor(() => expect(stub.callsTo('GET', new RegExp(`^/api/ledgers/${OTHER}/accounts$`)).length).toBeGreaterThan(0));
    expect(namedAfterLeaving).toEqual([]);
}

/** Settled: every read the app sent has been answered. */
async function settled({ queryClient }: App) {
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
}

/** One way of leaving a ledger: where it starts, what its page reads, and the reader's steps. */
interface Leave {
    how: string;
    path: string;
    routes: (stub: FetchStub, whileOpen: WhileOpen, left: () => void) => void;
    /** What the ledger's page draws of it, beside the rail's account, before the leave. */
    drawn: string[];
    leave: (user: ReturnType<typeof userEvent.setup>) => Promise<void>;
}

const LEAVES: Leave[] = [
    {
        how: 'deleting it',
        path: `/ledgers/${LEFT}/settings`,
        routes: (s, _whileOpen, left) => {
            s.on('DELETE', new RegExp(`^/api/ledgers/${LEFT}$`), () => { left(); });
        },
        drawn: [],
        leave: async (user) => {
            await user.click(await screen.findByRole('button', { name: /delete ledger/i }));
            const dialog = await screen.findByRole('dialog');
            await user.type(within(dialog).getByRole('textbox'), 'Ledger A');
            await user.click(within(dialog).getByRole('button', { name: /^delete ledger$/i }));
        },
    },
    {
        how: 'removing oneself from it',
        path: `/ledgers/${LEFT}/settings?tab=members`,
        routes: (s, whileOpen, left) => {
            s.on('GET', new RegExp(`^/api/ledgers/${LEFT}/members$`), whileOpen([
                { userId: READER.id, displayName: READER.displayName, username: READER.username, role: 'owner' },
                { userId: 'user-3', displayName: 'Member C', username: 'member-c', role: 'owner' },
            ]))
                .on('GET', new RegExp(`^/api/ledgers/${LEFT}/invites$`), whileOpen([]))
                .on('DELETE', new RegExp(`^/api/ledgers/${LEFT}/members/${READER.id}$`), () => { left(); });
        },
        drawn: ['Member C'],
        leave: async (user) => {
            const removes = await screen.findAllByRole('button', { name: 'Remove' });
            await waitFor(() => expect(removes[0]!).toBeEnabled());
            await user.click(removes[0]!);
            const dialog = await screen.findByRole('dialog', { name: 'Remove yourself from this ledger?' });
            await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
        },
    },
];

/** The ledger's page as the reader sees it before leaving: the rail's account and what the page draws of it. */
async function shownBeforeLeaving(leave: Leave) {
    expect(await screen.findByText('Account A')).toBeInTheDocument();
    for (const text of leave.drawn) expect(await screen.findByText(text)).toBeInTheDocument();
}

describe.each(LEAVES)('leaving a ledger by $how', (leave) => {
    it('asks nothing more of the ledger, and keeps nothing of it', async () => {
        const user = userEvent.setup();
        const app = renderApp(leave.path, leave.routes);
        await shownBeforeLeaving(leave);

        await leave.leave(user);

        await landedOnTheList(app);
        await settled(app);
        expect(app.state.leftAt).not.toBeNull();
        expect(app.askedOfLeft()).toEqual([]);
        expect(app.cachedOfLeft()).toEqual([]);
    });

    it('takes the ledger\'s attention off the rail once it lands on the list', async () => {
        const user = userEvent.setup();
        const app = renderApp(leave.path, leave.routes);
        await shownBeforeLeaving(leave);
        // The wordmark says some ledger needs attention: the one about to be left.
        await waitFor(() => expect(screen.getByText('Coffer needs attention: critical problems outstanding')).toBeInTheDocument());

        await leave.leave(user);

        await landedOnTheList(app);
        await settled(app);
        expect(screen.queryByText(NEEDS_ATTENTION)).toBeNull();
    });

    it('draws nothing of the ledger when the reader goes back to it', async () => {
        const user = userEvent.setup();
        const app = renderApp(leave.path, leave.routes);
        await shownBeforeLeaving(leave);

        await leave.leave(user);
        await landedOnTheList(app);
        await settled(app);
        const accountReads = () => app.stub.callsTo('GET', new RegExp(`^/api/ledgers/${LEFT}/accounts$`)).length;
        const readBefore = accountReads();

        app.router.history.back();

        // Back on the ledger's settings, the rail on that ledger again: nothing it held of
        // the ledger before is drawn. It asks the server for the ledger, which refuses.
        await waitFor(() => expect(app.router.state.location.pathname).toBe(`/ledgers/${LEFT}/settings`));
        await waitFor(() => expect(screen.getByRole('link', { name: /^overview$/i })).toHaveAttribute('href', `/ledgers/${LEFT}`));
        const nothingDrawn = () => {
            expect(screen.queryByText('Account A')).toBeNull();
            for (const text of leave.drawn) expect(screen.queryByText(text)).toBeNull();
        };
        nothingDrawn();
        await waitFor(() => expect(accountReads()).toBeGreaterThan(readBefore));
        await settled(app);
        nothingDrawn();
    });
});

// The leave mounts the signed-in shell afresh once it has cleared the cache. Outside the
// shell it could not, and what is on screen would keep drawing what it held: it fails
// first instead, the ledger still listed and the page where it was.
describe('leaving a ledger outside the signed-in shell', () => {
    it('fails before it changes anything', async () => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const listed: LedgerSummary[] = [{ id: LEFT, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }];
        queryClient.setQueryData(['ledgers'], listed);
        const failures: string[] = [];
        const root = createRootRoute();
        const router = createRouter({
            routeTree: root.addChildren([
                createRoute({ getParentRoute: () => root, path: '/', component: () => <main>ledger list</main> }),
                createRoute({
                    getParentRoute: () => root,
                    path: '/ledgers/$ledgerId',
                    component: function LedgerPage() {
                        const leave = useLeaveLedger(LEFT);
                        return (
                            <button type="button" onClick={() => { leave().catch((e: Error) => { failures.push(e.message); }); }}>
                                Leave
                            </button>
                        );
                    },
                }),
            ]),
            history: createMemoryHistory({ initialEntries: [`/ledgers/${LEFT}`] }),
            context: { queryClient },
        });
        render(
            <QueryClientProvider client={queryClient}>
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <RouterProvider router={router as any} />
            </QueryClientProvider>,
        );
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Leave' }));

        await waitFor(() => expect(failures).toEqual([
            'Leaving a ledger runs inside the signed-in shell (ShellRemount), which mounts it afresh.',
        ]));
        expect(router.state.location.pathname).toBe(`/ledgers/${LEFT}`);
        expect(queryClient.getQueryData(['ledgers'])).toEqual(listed);
    });
});
