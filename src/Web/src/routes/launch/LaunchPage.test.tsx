import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
    useParams,
} from '@tanstack/react-router';

import { LaunchPage } from './LaunchPage';
import { stubFetch, problem, type FetchStub } from '@/lib/annotations/fetchStub';
import { LAUNCH_REGISTER_KEY, writeLaunchRegister } from '@/lib/launchRegister';
import type { AccountSummary, LedgerSummary } from '@/lib/types';

// /launch is where an installed Coffer opens (the manifest's start_url). It reads the
// per-browser memory of the last investment register and goes there, or to the ledger
// list when that register cannot be opened. Answers come through fetch (stubFetch), so
// the real API client builds the requests.

const LEDGER_A = '00000000-0000-0000-0000-00000000000a';
const OTHER_LEDGER = '00000000-0000-0000-0000-00000000000b';
const BROKERAGE_A = '00000000-0000-0000-0000-0000000000a1';
const CHECKING_A = '00000000-0000-0000-0000-0000000000a2';

const LEDGERS: LedgerSummary[] = [
    { id: LEDGER_A, name: 'Ledger A', role: 'owner', currencyCode: 'USD' },
];

function account(overrides: Partial<AccountSummary> & { id: string }): AccountSummary {
    return {
        ledgerId: LEDGER_A,
        parentId: null,
        name: 'Brokerage A',
        accountType: 'investment',
        categoryKind: null,
        currencyCode: 'USD',
        isActive: true,
        isSystem: false,
        feedConnectionId: null,
        needsReviewCount: 0,
        holdingsAccountId: null,
        isTradeCommission: false,
        version: 1,
        ...overrides,
    };
}

function RegisterStub() {
    const { ledgerId, accountId } = useParams({ strict: false }) as { ledgerId: string; accountId: string };
    return <main>{`register ${ledgerId} ${accountId}`}</main>;
}

/** Opens /launch (with /before behind it in history) against the fetch stub. */
function renderLaunch(stub: FetchStub) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const launchRoute = createRoute({ getParentRoute: () => root, path: '/launch', component: LaunchPage });
    const landingRoute = createRoute({ getParentRoute: () => root, path: '/', component: () => <main>landing</main> });
    const otherRoute = createRoute({ getParentRoute: () => root, path: '/before', component: () => <main>before</main> });
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: RegisterStub,
    });
    const history = createMemoryHistory({ initialEntries: ['/before', '/launch'], initialIndex: 1 });
    const router = createRouter({
        routeTree: root.addChildren([launchRoute, landingRoute, otherRoute, registerRoute]),
        history,
        context: { queryClient },
    });
    const view = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { router, history, view, stub };
}

function stubApi(opts: { ledgers?: unknown; accounts?: unknown } = {}): FetchStub {
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, opts.ledgers ?? LEDGERS)
        .on('GET', /^\/api\/ledgers\/[^/]+\/accounts$/, opts.accounts ?? [account({ id: BROKERAGE_A })]);
}

describe('LaunchPage', () => {
    beforeEach(() => {
        localStorage.clear();
        window.scrollTo = vi.fn();
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('opens the remembered investment register', async () => {
        writeLaunchRegister(LEDGER_A, BROKERAGE_A);
        const stub = stubApi();
        renderLaunch(stub);

        expect(await screen.findByText(`register ${LEDGER_A} ${BROKERAGE_A}`)).toBeInTheDocument();
        // It asked for the account list the register itself reads, inactive ones included,
        // so the cache the register opens on is the one it just filled.
        expect(stub.callsTo('GET', /\/accounts$/)[0]!.search.get('includeInactive')).toBe('true');
    });

    it('replaces the launch entry: Back leaves Coffer for where the reader was, not to /launch', async () => {
        writeLaunchRegister(LEDGER_A, BROKERAGE_A);
        const { history } = renderLaunch(stubApi());
        await screen.findByText(`register ${LEDGER_A} ${BROKERAGE_A}`);

        expect(history.length).toBe(2);
        history.back();
        expect(await screen.findByText('before')).toBeInTheDocument();
    });

    it('replaces the launch entry when it falls back to the ledger list too', async () => {
        const { history } = renderLaunch(stubApi());
        await screen.findByText('landing');

        expect(history.length).toBe(2);
        history.back();
        expect(await screen.findByText('before')).toBeInTheDocument();
    });

    it('shows no content of its own that could be mistaken for an answer while it decides', async () => {
        writeLaunchRegister(LEDGER_A, BROKERAGE_A);
        let release: (v: unknown) => void = () => {};
        const held = new Promise((resolve) => { release = resolve; });
        const stub = stubFetch()
            .on('GET', /^\/api\/ledgers$/, () => held)
            .on('GET', /^\/api\/ledgers\/[^/]+\/accounts$/, [account({ id: BROKERAGE_A })]);
        renderLaunch(stub);

        expect(await screen.findByRole('status')).toHaveTextContent('Loading');
        expect(screen.queryByText('landing')).not.toBeInTheDocument();
        expect(screen.queryByText(/^register /)).not.toBeInTheDocument();

        release(LEDGERS);
        expect(await screen.findByText(`register ${LEDGER_A} ${BROKERAGE_A}`)).toBeInTheDocument();
    });

    describe('goes to the ledger list when', () => {
        it('nothing is remembered (and asks for nothing)', async () => {
            const stub = stubApi();
            renderLaunch(stub);
            expect(await screen.findByText('landing')).toBeInTheDocument();
            expect(stub.callsTo('GET', /\/accounts$/)).toHaveLength(0);
        });

        it('what is remembered is not usable', async () => {
            localStorage.setItem(LAUNCH_REGISTER_KEY, '{not json');
            renderLaunch(stubApi());
            expect(await screen.findByText('landing')).toBeInTheDocument();
        });

        it('the remembered ledger is not in the visible list (and its accounts are not asked for)', async () => {
            writeLaunchRegister(OTHER_LEDGER, BROKERAGE_A);
            const stub = stubApi();
            renderLaunch(stub);
            expect(await screen.findByText('landing')).toBeInTheDocument();
            expect(stub.callsTo('GET', /\/accounts$/)).toHaveLength(0);
        });

        it('the account is gone from the ledger', async () => {
            writeLaunchRegister(LEDGER_A, BROKERAGE_A);
            renderLaunch(stubApi({ accounts: [account({ id: CHECKING_A, accountType: 'bank' })] }));
            expect(await screen.findByText('landing')).toBeInTheDocument();
        });

        it('the account is not an investment account', async () => {
            writeLaunchRegister(LEDGER_A, CHECKING_A);
            renderLaunch(stubApi({ accounts: [account({ id: CHECKING_A, name: 'Checking A', accountType: 'bank' })] }));
            expect(await screen.findByText('landing')).toBeInTheDocument();
        });

        it('the account is closed (inactive), as the rail hides it', async () => {
            writeLaunchRegister(LEDGER_A, BROKERAGE_A);
            renderLaunch(stubApi({ accounts: [account({ id: BROKERAGE_A, isActive: false })] }));
            expect(await screen.findByText('landing')).toBeInTheDocument();
        });

        it('the account is a system row, which the rail never lists', async () => {
            writeLaunchRegister(LEDGER_A, BROKERAGE_A);
            renderLaunch(stubApi({ accounts: [account({ id: BROKERAGE_A, isSystem: true })] }));
            expect(await screen.findByText('landing')).toBeInTheDocument();
        });

        it('the ledger list cannot be fetched', async () => {
            writeLaunchRegister(LEDGER_A, BROKERAGE_A);
            renderLaunch(stubApi({ ledgers: problem(500, 'Boom.') }));
            expect(await screen.findByText('landing')).toBeInTheDocument();
        });

        it('the account list cannot be fetched', async () => {
            writeLaunchRegister(LEDGER_A, BROKERAGE_A);
            renderLaunch(stubApi({ accounts: problem(500, 'Boom.') }));
            expect(await screen.findByText('landing')).toBeInTheDocument();
        });
    });

    it('leaves the memory alone when it cannot use it, so a later launch can', async () => {
        writeLaunchRegister(LEDGER_A, BROKERAGE_A);
        renderLaunch(stubApi({ accounts: problem(500, 'Boom.') }));
        await screen.findByText('landing');
        await waitFor(() => {
            expect(JSON.parse(localStorage.getItem(LAUNCH_REGISTER_KEY)!)).toEqual({
                ledgerId: LEDGER_A,
                accountId: BROKERAGE_A,
            });
        });
    });
});
