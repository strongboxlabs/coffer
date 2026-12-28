import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference } from '@/lib/layoutMode';
import { LAUNCH_REGISTER_KEY, readLaunchRegister, writeLaunchRegister } from '@/lib/launchRegister';
import type { AccountSummary, LedgerSummary } from '@/lib/types';

import { RegisterRouter } from './RegisterRouter';

/**
 * The investment register remembers itself, so an installed Coffer can open on it
 * (lib/launchRegister.ts): written whenever one is shown, in either layout; a bank register
 * leaves the memory as it was. Mocked at `fetch`; every name is synthetic.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE = '00000000-0000-0000-0000-000000000200';
const CHECKING = '00000000-0000-0000-0000-000000000100';
const CLOSED_BROKERAGE = '00000000-0000-0000-0000-000000000201';
const ELSEWHERE = { ledgerId: '00000000-0000-0000-0000-0000000000ff', accountId: '00000000-0000-0000-0000-0000000000fe' };

const ledger: LedgerSummary = { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' };

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

const accounts: AccountSummary[] = [
    { ...base, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment' },
    { ...base, id: CHECKING, name: 'Checking A', accountType: 'bank' },
    { ...base, id: CLOSED_BROKERAGE, name: 'Brokerage B', accountType: 'investment', isActive: false },
];

function serve() {
    stubFetch()
        .on('GET', /^\/api\/ledgers$/, [ledger])
        .on('GET', /\/accounts$/, accounts)
        .on('GET', /\/securities$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, { entries: [], cursorForOlder: null, cursorForNewer: null })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, {
            all: 0, cleared: 0, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0,
        })
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: 'USD',
            summary: {
                portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0,
            },
            positions: [],
        })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, { count: 0, totalCount: 0, readOnlyCount: 0, sumOnAccount: 0 });
}

function renderAt(accountId: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: RegisterRouter,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${accountId}`] }),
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
    localStorage.clear();
    vi.stubGlobal('scrollTo', () => {});
    serve();
});

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    vi.unstubAllGlobals();
});

describe('the investment register remembers itself for the launch', () => {
    it('on the desktop page', async () => {
        writeLayoutPreference('desktop');
        renderAt(BROKERAGE);
        expect(await screen.findByRole('columnheader', { name: /Security/i })).toBeInTheDocument();
        expect(readLaunchRegister()).toEqual({ ledgerId: LEDGER_ID, accountId: BROKERAGE });
    });

    it('on the phone page', async () => {
        writeLayoutPreference('phone');
        renderAt(BROKERAGE);
        expect(await screen.findByRole('heading', { level: 1, name: 'Brokerage A' })).toBeInTheDocument();
        expect(readLaunchRegister()).toEqual({ ledgerId: LEDGER_ID, accountId: BROKERAGE });
    });

    it('replacing what another register left', async () => {
        writeLaunchRegister(ELSEWHERE.ledgerId, ELSEWHERE.accountId);
        renderAt(BROKERAGE);
        await screen.findByRole('columnheader', { name: /Security/i });
        expect(readLaunchRegister()).toEqual({ ledgerId: LEDGER_ID, accountId: BROKERAGE });
    });
});

describe('a closed investment register', () => {
    // /launch will not open a closed account (the rail hides it), so remembering one would
    // replace a register the launch could have opened with one it always refuses.
    it('leaves what an open register remembered as it was', async () => {
        writeLaunchRegister(LEDGER_ID, BROKERAGE);
        renderAt(CLOSED_BROKERAGE);
        expect(await screen.findByRole('columnheader', { name: /Security/i })).toBeInTheDocument();
        await waitFor(() => expect(readLaunchRegister()).toEqual({ ledgerId: LEDGER_ID, accountId: BROKERAGE }));
    });

    it('writes nothing when there was no memory', async () => {
        renderAt(CLOSED_BROKERAGE);
        expect(await screen.findByRole('columnheader', { name: /Security/i })).toBeInTheDocument();
        expect(localStorage.getItem(LAUNCH_REGISTER_KEY)).toBeNull();
    });
});

describe('a bank register', () => {
    it('writes nothing', async () => {
        renderAt(CHECKING);
        expect(await screen.findByRole('columnheader', { name: /Payee/i })).toBeInTheDocument();
        expect(localStorage.getItem(LAUNCH_REGISTER_KEY)).toBeNull();
    });

    it('leaves what an investment register remembered as it was', async () => {
        writeLaunchRegister(ELSEWHERE.ledgerId, ELSEWHERE.accountId);
        renderAt(CHECKING);
        await screen.findByRole('columnheader', { name: /Payee/i });
        await waitFor(() => expect(readLaunchRegister()).toEqual(ELSEWHERE));
    });

    it('writes nothing on a phone either', async () => {
        writeLayoutPreference('phone');
        renderAt(CHECKING);
        // The phone page for a bank account (ADR-0134): it names its account in a level-1 heading.
        expect(await screen.findByRole('heading', { level: 1, name: 'Checking A' })).toBeInTheDocument();
        expect(localStorage.getItem(LAUNCH_REGISTER_KEY)).toBeNull();
    });
});
