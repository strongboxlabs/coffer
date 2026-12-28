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
import { forwardRef, useImperativeHandle, type ReactNode } from 'react';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, InvestmentRow, LedgerSummary } from '@/lib/types';

import { RegisterRouter } from '../../RegisterRouter';
import { ensureRowFullyVisible } from '../../shell/ensureRowFullyVisible';

/**
 * An arrival's scroll on the phone page keeps the arrived row clear of the floating New
 * transaction button. Virtuoso is replaced by a list whose `scrollIntoView` finishes at
 * once, and the two rectangles that decide the clearance are supplied, since jsdom lays
 * nothing out. Every name and figure is synthetic.
 */

vi.mock('../../shell/ensureRowFullyVisible', () => ({ ensureRowFullyVisible: vi.fn() }));

vi.mock('react-virtuoso', () => ({
    Virtuoso: forwardRef(function FakeVirtuoso(
        { data, itemContent }: { data: unknown[]; itemContent: (index: number, row: unknown) => ReactNode },
        ref,
    ) {
        useImperativeHandle(ref, () => ({
            scrollIntoView: ({ done }: { done?: () => void }) => done?.(),
        }));
        return <div>{data.map((row, i) => <div key={i}>{itemContent(i, row)}</div>)}</div>;
    }),
}));

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE = '00000000-0000-0000-0000-000000000200';
const HOLDINGS = '00000000-0000-0000-0000-000000000201';

const ledger = (role: string): LedgerSummary => ({ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' });
const account: AccountSummary = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: HOLDINGS,
    version: 1, isTradeCommission: false, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment',
};

const rowOf = (headerId: string): InvestmentRow => ({
    ...NO_NOTES,
    kind: 'investment', version: 1, id: `leg-${headerId}`, accountId: BROKERAGE, payee: 'Payee One', amount: -420,
    postedAt: '2026-10-02T12:00:00Z', status: 'cleared', isHidden: false, balanceAfter: 100, origin: 'manual',
    isPending: false, investmentAction: 'buy', derivedAction: 'buy', currencyCode: 'USD',
    balanceCurrencyCode: 'USD', securityId: 'sec-1', securityTicker: 'IDX', securityName: 'Index Fund',
    quantity: 10, unitPrice: 42, tags: [], createdAt: '2026-10-02T12:00:00Z', needsReview: false,
    postingRole: 'security', headerId,
}) as unknown as InvestmentRow;

let stub: FetchStub;
let rects: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    window.localStorage.setItem('coffer.layout', 'phone');
    vi.mocked(ensureRowFullyVisible).mockClear();
    // The scroller ends at 700; the button's wrapper starts at 628, so it covers 72.
    rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const at = (top: number, bottom: number) => ({ top, bottom, height: bottom - top } as DOMRect);
        if (this.id === 'phone-register-scroll-region') return at(100, 700);
        if (this.className.includes('z-20')) return at(628, 700);
        return at(0, 0);
    });
});
afterEach(() => {
    rects.mockRestore();
    window.localStorage.removeItem('coffer.layout');
    vi.unstubAllGlobals();
});

function serve(role: string) {
    const rows = [rowOf('hdr-1'), rowOf('hdr-2')];
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger(role)])
        .on('GET', /\/accounts$/, [account])
        .on('GET', /\/securities$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, {
            entries: rows.map((txn) => ({ kind: 'txn', txn, groupId: null, legs: null })),
            cursorForOlder: null, cursorForNewer: null,
            focusAnchorHeaderId: 'hdr-2',
        })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, {
            all: 2, cleared: 2, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0,
        })
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: 'USD', positions: [],
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
        })
        .on('POST', /\/transactions\/balances$/, []);
}

function renderAt() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: RegisterRouter,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute]),
        history: createMemoryHistory({
            initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${BROKERAGE}?focus=hdr-2`],
        }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

describe('an arrival on the phone register', () => {
    it('brings the arrived row clear of the New transaction button as well as of the list\'s edge', async () => {
        serve('owner');
        renderAt();
        await screen.findByRole('button', { name: 'New transaction' });

        await waitFor(() => expect(ensureRowFullyVisible).toHaveBeenCalled());
        const [scroller, headerId, inset] = vi.mocked(ensureRowFullyVisible).mock.calls[0]!;
        expect((scroller as HTMLElement).id).toBe('phone-register-scroll-region');
        expect(headerId).toBe('hdr-2');
        expect(inset).toBe(72);
    });

    it('keeps only the list\'s edge for a reader who has no button', async () => {
        serve('viewer');
        renderAt();
        await screen.findByRole('heading', { level: 1, name: 'Brokerage A' });

        await waitFor(() => expect(ensureRowFullyVisible).toHaveBeenCalled());
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        expect(vi.mocked(ensureRowFullyVisible).mock.calls[0]![2]).toBe(0);
    });
});
