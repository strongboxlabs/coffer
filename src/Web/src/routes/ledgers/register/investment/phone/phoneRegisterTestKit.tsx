import { afterEach, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type {
    AccountSummary,
    HoldingsViewDto,
    InvestmentRow,
    LedgerSummary,
    SecuritySummary,
} from '@/lib/types';

import { RegisterRouter } from '../../RegisterRouter';

/**
 * What the phone register's page tests share: a ledger with one brokerage, a category and
 * a euro account, rows to give it, and the router, mocked at `fetch`, with the stored
 * layout `phone`. A test file calls `installPhoneRegisterHarness()` once at its top.
 * Every name and figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
export const BROKERAGE = '00000000-0000-0000-0000-000000000200';
export const HOLDINGS = '00000000-0000-0000-0000-000000000201';
export const CATEGORY = '00000000-0000-0000-0000-000000000302';
export const EURO = '00000000-0000-0000-0000-000000000303';

export const LONG_NAME = 'Total World Stock Market Index Fund Institutional Select Shares';

export const SECURITIES = [
    { id: 'sec-1', ticker: 'IDX', name: 'Index Fund' },
    { id: 'sec-2', ticker: 'TWSM', name: LONG_NAME },
    { id: 'sec-3', ticker: null, name: 'Unlisted Note' },
] as SecuritySummary[];

const ledger = (role: string): LedgerSummary => ({ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' });

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

/** A category account to add to the ledger's own (`serve`'s `moreAccounts`). */
export const categoryAccount = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    ...base, id, name, accountType: 'category', categoryKind: 'expense', ...over,
});

const accountsIn = (currency: string): AccountSummary[] => [
    { ...base, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment', currencyCode: currency, holdingsAccountId: HOLDINGS },
    { ...base, id: CATEGORY, name: 'Dividends', accountType: 'category', categoryKind: 'income' },
    { ...base, id: EURO, name: 'Euro Savings', accountType: 'bank', currencyCode: 'EUR' },
];

let seq = 0;
export const row = (over: Partial<InvestmentRow> = {}): InvestmentRow => {
    seq += 1;
    return {
        ...NO_NOTES,
        kind: 'investment', version: 1, id: `leg-${seq}`, accountId: BROKERAGE, payee: 'Payee One', amount: -420,
        postedAt: '2026-10-02T12:00:00Z', transactedAt: null, status: 'cleared', isHidden: false,
        balanceAfter: 6750.55, origin: 'manual', isPending: false, investmentAction: 'buy',
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        externalId: null, checkNumber: null, counterpartyId: 'cp-1', txnGroupId: null, legIndex: 0,
        counterpartyAccountId: null, counterpartyAccountName: null, counterpartyAccountType: null,
        headerId: `hdr-${seq}`,
        clearedAt: null, clearedByUserId: null, createdAt: '2026-10-02T12:00:00Z',
        onlineMatchFitid: null, onlineMatchFiId: null, needsReview: false, securityId: 'sec-1',
        securityTicker: 'IDX', securityName: 'Index Fund', quantity: 10, unitPrice: 42, postingRole: 'security',
        ingestActionHint: null, ingestSecurityId: null, ingestShares: null, ingestUnitPrice: null,
        ingestFee: null, ingestAmount: null, ingestSecurityTickerHint: null, categoryAccountId: null,
        categoryAccountName: null, categoryAccountType: null, transferAccountId: null,
        transferAccountName: null, transferAccountType: null, feeAmount: null, feeCategoryId: null,
        feeCategoryName: null, providerRawPayload: null, headerAccountNetAmount: null, providerKey: null,
        isMergeWinner: false, importSource: null, derivedAction: 'buy', accountPostingsOnHeader: 1,
        headerTotalPostings: 2,
        ...over,
    };
};

const holdings: HoldingsViewDto = {
    accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: 'USD',
    summary: {
        portfolioValue: 2000, costBasis: 1800, unrealizedGain: 200, percentChange: 11.11,
        cashBalance: 50, total: 2050,
    },
    positions: [],
};

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** Registers the fetch stub and the stored layout around each test of the calling file. */
export function installPhoneRegisterHarness(): void {
    beforeEach(() => {
        stub = stubFetch();
        vi.stubGlobal('scrollTo', () => {});
        window.localStorage.setItem('coffer.layout', 'phone');
    });
    afterEach(() => {
        window.localStorage.removeItem('coffer.layout');
        vi.unstubAllGlobals();
    });
}

/** Answers every read the page makes with `rows` and a ledger in `currency`. */
export function serve({
    rows = [row()], currency = 'USD', moreAccounts = [],
}: { rows?: InvestmentRow[]; currency?: string; moreAccounts?: AccountSummary[] } = {}) {
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger('owner')])
        .on('GET', /\/accounts$/, [...accountsIn(currency), ...moreAccounts])
        .on('GET', /\/securities$/, SECURITIES)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, {
            entries: rows.map((r) => ({ kind: 'txn', txn: r, groupId: null, legs: null })),
            cursorForOlder: null, cursorForNewer: null,
        })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, {
            all: rows.length, cleared: rows.length, uncleared: 0, reconciling: 0, scheduled: 0,
            needsReview: 0, hidden: 0,
        })
        .on('GET', /\/transactions\/[^/]+\/legs$/, rows.slice(0, 1))
        .on('GET', /\/holdings$/, holdings)
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, {
            count: 1, totalCount: 1, readOnlyCount: 0, sumOnAccount: -420, currencyCode: currency,
        });
}

export function renderAt() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: RegisterRouter,
    });
    const ledgerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId',
        component: () => <main>ledger</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute, ledgerRoute]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${BROKERAGE}`] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

/** Every card's button, once the cards are drawn. */
export const cards = () => screen.findAllByRole('button', { name: /^Actions for / });

/** Wait for the phone page and its cards; resolves to each card's element. */
export async function settled(): Promise<HTMLElement[]> {
    await screen.findByRole('heading', { level: 1, name: 'Brokerage A' });
    await cards();
    return Array.from(document.querySelectorAll<HTMLElement>('[data-headerid]'));
}

/** A bottom sheet: the same Modal the desktop's dialogs use, seated at the foot of the screen. */
export const isSheet = (dialog: HTMLElement) => dialog.className.includes('rounded-t-lg');

/** The one element whose own text is `text`, with a currency's no-break space read as a space. */
export function leaf(root: HTMLElement, text: string): HTMLElement {
    const plain = (t: string | null) => (t ?? '').replace(/\u00a0/g, ' ');
    return within(root).getByText((_, el) => el !== null && el.children.length === 0 && plain(el.textContent) === plain(text));
}
