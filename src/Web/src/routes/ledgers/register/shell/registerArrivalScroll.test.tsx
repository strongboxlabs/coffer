import { createElement, forwardRef, useImperativeHandle, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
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
import type { AccountSummary, BankRow, InvestmentRow, LedgerSummary } from '@/lib/types';

import { BankRegisterPage } from '../bank/BankRegisterPage';
import { InvestmentRegisterPage } from '../investment/InvestmentRegisterPage';

/**
 * A register arrival (`?focus=`) scrolls the arrived row into view where the rows put it
 * when the scroll runs, however the rows changed in the short beat before it. Mocked at
 * `fetch`; the one list component is wrapped only to record the scrolls it is asked for,
 * and the beat's timer is held so the test, not the clock, decides when it fires. Every
 * name and figure is invented.
 */

const scrolls: { index: number }[] = [];

// The suite's list stand-in (vitest.setup.ts) renders every row and ignores scrolls; this
// one is the same list and records the row each scroll is asked for.
vi.mock('react-virtuoso', () => {
    type Props = {
        data?: readonly unknown[];
        itemContent?: (index: number, item: unknown) => ReactNode;
        computeItemKey?: (index: number, item: unknown) => string | number;
    };
    const Virtuoso = forwardRef<unknown, Props>((props, ref) => {
        useImperativeHandle(ref, () => ({
            scrollIntoView: (location: { index: number }) => { scrolls.push({ index: location.index }); },
            scrollToIndex: () => {},
        }));
        const { data = [], itemContent, computeItemKey } = props;
        return createElement(
            'div',
            { 'data-testid': 'virtuoso-mock' },
            data.map((item, index) => createElement(
                'div',
                { key: computeItemKey ? computeItemKey(index, item) : index },
                itemContent ? itemContent(index, item) : null,
            )),
        );
    });
    return { Virtuoso };
});

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BANK = '00000000-0000-0000-0000-000000000100';
const BROKERAGE = '00000000-0000-0000-0000-000000000200';
const HOLDINGS = '00000000-0000-0000-0000-000000000201';
const CATEGORY = '00000000-0000-0000-0000-000000000302';
const ARRIVED = '00000000-0000-0000-0000-000000000e01';
const LATE = '00000000-0000-0000-0000-000000000e02';

const LEDGER: LedgerSummary = { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' };

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

const ACCOUNTS: AccountSummary[] = [
    { ...base, id: BANK, name: 'Account A', accountType: 'bank' },
    { ...base, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment', holdingsAccountId: HOLDINGS },
    { ...base, id: CATEGORY, name: 'Category A', accountType: 'category', categoryKind: 'expense' },
];

const bankRow = (over: Partial<BankRow>): BankRow => ({
    ...NO_NOTES,
    kind: 'bank', version: 1, id: 'leg-1', accountId: BANK, payee: 'Payee One', amount: -10,
    postedAt: '2026-10-02T12:00:00Z', transactedAt: null, status: 'uncleared', isHidden: false,
    balanceAfter: 90, currencyCode: 'USD', balanceCurrencyCode: 'USD', origin: 'manual', isPending: false,
    externalId: null, checkNumber: null, counterpartyId: 'cp-1', txnGroupId: null, legIndex: 0,
    counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Category A', counterpartyAccountType: 'category',
    headerId: ARRIVED, clearedAt: null, clearedByUserId: null,
    createdAt: '2026-10-02T12:00:00Z', onlineMatchFitid: null, onlineMatchFiId: null, needsReview: false,
    providerRawPayload: null, headerAccountNetAmount: null, providerKey: null, isMergeWinner: false,
    importSource: null, derivedAction: null, accountPostingsOnHeader: 1, headerTotalPostings: 1,
    ...over,
});

const investmentRow = (over: Partial<InvestmentRow>): InvestmentRow => ({
    ...NO_NOTES,
    kind: 'investment', version: 1, id: 'leg-1', accountId: BROKERAGE, payee: 'Payee One', amount: -10,
    postedAt: '2026-10-02T12:00:00Z', transactedAt: null, status: 'uncleared', isHidden: false,
    balanceAfter: 90, origin: 'manual', isPending: false, investmentAction: 'deposit',
    currencyCode: 'USD', balanceCurrencyCode: 'USD',
    externalId: null, checkNumber: null, counterpartyId: 'cp-1', txnGroupId: null, legIndex: 0,
    counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Category A', counterpartyAccountType: 'category',
    headerId: ARRIVED, clearedAt: null, clearedByUserId: null,
    createdAt: '2026-10-02T12:00:00Z', onlineMatchFitid: null, onlineMatchFiId: null, needsReview: false,
    securityId: null, securityTicker: null, securityName: null, quantity: null, unitPrice: null,
    postingRole: null, ingestActionHint: null, ingestSecurityId: null, ingestShares: null,
    ingestUnitPrice: null, ingestFee: null, ingestAmount: null, ingestSecurityTickerHint: null,
    categoryAccountId: null, categoryAccountName: null, categoryAccountType: null, transferAccountId: null,
    transferAccountName: null, transferAccountType: null, feeAmount: null, feeCategoryId: null,
    feeCategoryName: null, providerRawPayload: null, headerAccountNetAmount: null, providerKey: null,
    isMergeWinner: false, importSource: null, derivedAction: null, accountPostingsOnHeader: 1,
    headerTotalPostings: 2,
    ...over,
});

/** The first read returns the arrived row alone; every later read returns it with a row beside it. */
function serve(arrived: BankRow | InvestmentRow, late: BankRow | InvestmentRow) {
    let reads = 0;
    stub
        .on('GET', /^\/api\/ledgers$/, [LEDGER])
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/securities$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, () => {
            reads += 1;
            return {
                entries: (reads === 1 ? [arrived] : [late, arrived])
                    .map((txn) => ({ kind: 'txn', txn, groupId: null, legs: null })),
                cursorForOlder: null,
                cursorForNewer: null,
            };
        })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, {
            all: 2, cleared: 0, uncleared: 2, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0,
        })
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: 'USD',
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        })
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, {
            count: 0, totalCount: 0, readOnlyCount: 0, sumOnAccount: 0, currencyCode: 'USD',
        });
    return { reads: () => reads };
}

function renderAt(page: typeof BankRegisterPage | typeof InvestmentRegisterPage, url: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: page,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute]),
        history: createMemoryHistory({ initialEntries: [url] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return queryClient;
}

/** The arrival's beat: its timer is held until the test fires it, and a cleared one is dropped. */
const BEAT_MS = 100;
const held = new Map<number, () => void>();
let nextHandle = 1_000_000;

const headerOrder = () =>
    Array.from(document.querySelectorAll('[data-headerid]')).map((el) => el.getAttribute('data-headerid'));

const realSetTimeout = window.setTimeout;
const realClearTimeout = window.clearTimeout;

let stub: FetchStub;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    scrolls.length = 0;
    held.clear();
    // Plain functions, not spies: the testing library reads a mock `setTimeout` as fake timers.
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
        if (ms !== BEAT_MS || typeof fn !== 'function') return realSetTimeout(fn, ms, ...args);
        const handle = nextHandle++;
        held.set(handle, () => fn(...args));
        return handle;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((handle?: number) => {
        if (handle !== undefined && held.delete(handle)) return;
        realClearTimeout(handle);
    }) as typeof window.clearTimeout;
});

afterEach(() => {
    window.setTimeout = realSetTimeout;
    window.clearTimeout = realClearTimeout;
    vi.unstubAllGlobals();
});

describe.each([
    ['bank', BankRegisterPage, BANK,
        () => bankRow({ id: 'leg-a', payee: 'Payee Arrived' }),
        () => bankRow({ id: 'leg-b', headerId: LATE, payee: 'Payee Late' })],
    ['investment', InvestmentRegisterPage, BROKERAGE,
        () => investmentRow({ id: 'leg-a', payee: 'Payee Arrived' }),
        () => investmentRow({ id: 'leg-b', headerId: LATE, payee: 'Payee Late' })],
] as const)('a %s register arrival', (_name, page, accountId, arrivedRow, lateRow) => {
    it('scrolls to the arrived row where the rows put it when they change before the beat ends', async () => {
        const served = serve(arrivedRow(), lateRow());
        const queryClient = renderAt(page, `/ledgers/${LEDGER_ID}/accounts/${accountId}?focus=${ARRIVED}`);

        await screen.findByText('Payee Arrived');
        // The arrival has taken focus: its beat is running.
        await waitFor(() => {
            expect(document.querySelector(`[data-headerid="${ARRIVED}"]`)?.getAttribute('data-focused')).toBe('true');
        });

        // A refresh lands inside the beat and puts another row beside the arrived one.
        void queryClient.invalidateQueries();
        await screen.findByText('Payee Late');
        expect(served.reads()).toBeGreaterThan(1);

        act(() => { [...held.values()].forEach((fire) => fire()); held.clear(); });

        expect(scrolls).toEqual([{ index: headerOrder().indexOf(ARRIVED) }]);
    });
});
