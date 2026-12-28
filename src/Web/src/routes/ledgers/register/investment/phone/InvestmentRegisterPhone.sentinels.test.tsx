import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, InvestmentRow, LedgerSummary } from '@/lib/types';

import { RegisterRouter } from '../../RegisterRouter';
import { buildTimelineSentinels } from '../../shell/registerSentinels';
import { PhoneSentinel } from './PhoneSentinel';

/**
 * The list's edge markers on the phone page. Virtuoso lays out no Header or Footer under
 * jsdom, so it is replaced by a list that draws the components the page hands it; what is
 * asserted is that the page draws the register's own markers, at the phone's size. Every
 * name and figure is synthetic.
 */

vi.mock('react-virtuoso', () => ({
    Virtuoso: ({ data, itemContent, components }: {
        data: unknown[];
        itemContent: (index: number, row: unknown) => ReactNode;
        components?: { Header?: () => ReactNode; Footer?: () => ReactNode };
    }) => (
        <div>
            {components?.Header?.()}
            {data.map((row, i) => <div key={i}>{itemContent(i, row)}</div>)}
            {components?.Footer?.()}
        </div>
    ),
}));

/** The register's own "Oldest transaction" marker, as its default renderer draws it. */
function desktopOldest(label: string): ReactNode {
    const { Footer } = buildTimelineSentinels<unknown>({ atTimelineHead: false, atTimelineTail: true, oldestLabel: label });
    return Footer === undefined ? null : <Footer context={undefined} />;
}

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE = '00000000-0000-0000-0000-000000000200';
const HOLDINGS = '00000000-0000-0000-0000-000000000201';

const ledger: LedgerSummary = { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' };
const account: AccountSummary = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: HOLDINGS,
    version: 1, isTradeCommission: false, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment',
};
const txn = { ...NO_NOTES, kind: 'investment', id: 'leg-1', headerId: 'hdr-1' } as unknown as InvestmentRow;

let stub: FetchStub;

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    window.localStorage.setItem('coffer.layout', 'phone');
});
afterEach(() => {
    window.localStorage.removeItem('coffer.layout');
    vi.unstubAllGlobals();
});

function serve(posted: string) {
    const row = {
        ...txn, accountId: BROKERAGE, payee: 'Payee One', amount: -420, postedAt: posted, status: 'cleared',
        isHidden: false, balanceAfter: 100, origin: 'manual', isPending: false, investmentAction: 'buy',
        derivedAction: 'buy', currencyCode: 'USD', balanceCurrencyCode: 'USD', securityId: 'sec-1',
        securityTicker: 'IDX', securityName: 'Index Fund', quantity: 10, unitPrice: 42, tags: [],
        createdAt: posted, version: 1, needsReview: false, postingRole: 'security',
    };
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger])
        .on('GET', /\/accounts$/, [account])
        .on('GET', /\/securities$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, {
            entries: [{ kind: 'txn', txn: row, groupId: null, legs: null }],
            cursorForOlder: null, cursorForNewer: null,
        })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, {
            all: 1, cleared: 1, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0,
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

describe('PhoneSentinel', () => {
    it('is the register\'s marker: box-drawing rules, small capitals, its band, at 13px', () => {
        const desktop = render(desktopOldest('Oct 2, 2026')).container.firstElementChild!;
        const { container } = render(<PhoneSentinel text="Oldest transaction · Oct 2, 2026" />);

        const marker = container.firstElementChild as HTMLElement;
        expect(marker.textContent).toBe('─── Oldest transaction · Oct 2, 2026 ───');
        expect(marker.textContent).toBe(desktop.textContent);
        // Every class of the register's marker but its 10px size.
        for (const c of Array.from(desktop.classList).filter((c) => !c.startsWith('text-['))) {
            expect(marker).toHaveClass(c);
        }
        expect(marker).toHaveClass('uppercase', 'tracking-wider', 'text-text-subtle', 'text-[0.8125rem]');
        expect(marker).not.toHaveClass('text-[0.625rem]');
    });
});

describe('the phone register\'s edge markers', () => {
    it('draws the register\'s markers at both ends of the list', async () => {
        serve('2026-10-02T12:00:00Z');
        renderAt();

        const newest = await screen.findByText('─── Newest transaction ───');
        const oldest = await screen.findByText(/^─── Oldest transaction/);
        for (const marker of [newest, oldest]) {
            expect(marker).toHaveClass('text-[0.8125rem]', 'uppercase', 'tracking-wider');
        }
    });

    it('ends the list with a spacer the pill\'s height, after the oldest marker, while New transaction floats', async () => {
        serve('2026-10-02T12:00:00Z');
        renderAt();

        const oldest = await screen.findByText(/^─── Oldest transaction/);
        await screen.findByRole('button', { name: 'New transaction' });
        const spacer = document.querySelector('[data-end-spacer]');
        expect(spacer).not.toBeNull();
        expect(spacer).toHaveClass('h-fixed-60px');
        expect(oldest.compareDocumentPosition(spacer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});
