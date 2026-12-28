import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatSignedAmount, roundToMinorUnits } from '@/lib/money';
import type {
    AccountSummary,
    HoldingsViewDto,
    InvestmentRow,
    LedgerSummary,
    SelectionSummary,
} from '@/lib/types';

import { RegisterRouter } from '../../RegisterRouter';
import { INVESTMENT_BULK_REFUSALS } from '../../shell/bulkRefusals';
import { singleDeleteCopy } from '../../shell/registerDeleteCopy';
import { LONG_PRESS_MS } from './useLongPress';

/**
 * The investment register on a phone, write side: rendered through the router with the
 * stored layout `phone`, mocked at `fetch`. The writes are the desktop's own mutations
 * (their requests are what is asserted), so what is tested here is that the phone reaches
 * them, gates them as the desktop does, and says the desktop's words in sheets. Every name
 * and figure is synthetic.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE = '00000000-0000-0000-0000-000000000200';
const HOLDINGS = '00000000-0000-0000-0000-000000000201';
const CATEGORY = '00000000-0000-0000-0000-000000000302';
const EURO = '00000000-0000-0000-0000-000000000303';
const FEED = '00000000-0000-0000-0000-000000000401';
const CURRENCIES = Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[];
const MATRIX = POSITIONS.flatMap((p) => CURRENCIES.map((c) => [`${p.name} in ${c}`, p, c] as const));

const ledger = (role: string): LedgerSummary => ({ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' });

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

function accountsIn(currency: string, feedConnectionId: string | null): AccountSummary[] {
    return [
        {
            ...base, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment', currencyCode: currency,
            holdingsAccountId: HOLDINGS, feedConnectionId,
        },
        { ...base, id: CATEGORY, name: 'Dividends', accountType: 'category', categoryKind: 'income' },
        { ...base, id: EURO, name: 'Euro Savings', accountType: 'bank', currencyCode: 'EUR' },
    ];
}

let seq = 0;
const row = (over: Partial<InvestmentRow> = {}): InvestmentRow => {
    seq += 1;
    return {
        ...NO_NOTES,
        kind: 'investment', version: 7, id: `leg-${seq}`, accountId: BROKERAGE, payee: 'Payee One', amount: -420,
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
    positions: [{
        securityId: 'sec-1', ticker: 'IDX', name: 'Index Fund', assetClass: null, quantity: 10,
        costBasis: 1800, costPerShare: 180, currentPrice: 200, priceAsOf: '2026-05-15',
        currentValue: 2000, unrealizedGain: 200, percentChange: 11.11,
    }],
};

interface Serve {
    role?: string;
    rows?: InvestmentRow[];
    currency?: string;
    feed?: boolean;
    summary?: Partial<SelectionSummary>;
    buckets?: { yearMonth: string; count: number; sampleHeaderId: string }[];
}

let stub: FetchStub;

function serve({ role = 'owner', rows = [row()], currency = 'USD', feed = false, summary = {}, buckets = [] }: Serve = {}) {
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger(role)])
        .on('GET', /\/accounts$/, accountsIn(currency, feed ? FEED : null))
        .on('GET', /\/securities$/, [{ id: 'sec-1', ticker: 'IDX', name: 'Index Fund' }])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, {
            entries: rows.map((r) => ({ kind: 'txn', txn: r, groupId: null, legs: null })),
            cursorForOlder: null, cursorForNewer: null,
        })
        .on('GET', /\/transactions\/index-buckets$/, buckets)
        .on('GET', /\/transactions\/status-counts$/, {
            all: rows.length, cleared: rows.length, uncleared: 0, reconciling: 0, scheduled: 0,
            needsReview: rows.filter((r) => r.needsReview).length, hidden: 0,
        })
        .on('GET', /\/transactions\/[^/]+\/legs$/, rows.slice(0, 1))
        .on('GET', /\/holdings$/, holdings)
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, {
            count: 1, totalCount: 1, readOnlyCount: 0, sumOnAccount: -420, currencyCode: currency, ...summary,
        });
}

function renderAt() {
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

/** Wait for the phone page and its first card; resolves to the card's element. */
async function settled(): Promise<HTMLElement> {
    await screen.findByRole('heading', { level: 1, name: 'Brokerage A' });
    const [card] = await screen.findAllByRole('button', { name: /^Actions for / });
    return card!.parentElement as HTMLElement;
}

const cards = () => screen.findAllByRole('button', { name: /^Actions for / });
const boxes = () => screen.findAllByRole('checkbox', { name: /^Select transaction / });
const bar = () => screen.findByRole('region', { name: 'Bulk actions' });
const selectedTitle = (text: string) => screen.findByRole('heading', { level: 1, name: text });

/** A bottom sheet: the same Modal the desktop's dialogs use, seated at the foot of the screen. */
const isSheet = (dialog: HTMLElement) => dialog.className.includes('rounded-t-lg');

/** A finger's pointer: primary, of the kind a phone sends. */
const TOUCH = { isPrimary: true, pointerType: 'touch' } as const;

async function startSelecting() {
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await selectedTitle('0 selected');
}

beforeEach(() => {
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    window.localStorage.setItem('coffer.layout', 'phone');
});
afterEach(() => {
    window.localStorage.removeItem('coffer.layout');
    vi.unstubAllGlobals();
});

describe('the status glyph', () => {
    it('cycles the status through the desktop\'s own request', async () => {
        serve({ rows: [row({ headerId: 'hdr-1', status: 'cleared' })] });
        stub.on('PUT', /\/transactions\/hdr-1\/recon-status$/, undefined);
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'Cycle reconciliation status (currently cleared)' }));

        await waitFor(() => expect(stub.callsTo('PUT', /\/recon-status$/)).toHaveLength(1));
        expect(stub.callsTo('PUT', /\/recon-status$/)[0]!.body).toEqual({ status: 'uncleared', accountId: BROKERAGE });
        // The tap on the glyph does not also open the card's sheet.
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('draws New transaction in the register\'s words, as text at its weight, with no icon', async () => {
        serve();
        renderAt();
        await settled();

        const button = screen.getByRole('button', { name: 'New transaction' });
        expect(button.textContent).toBe('+New transaction');
        expect(button.querySelector('svg')).toBeNull();
        expect(button).toHaveClass('font-medium');
        expect(button).not.toHaveClass('font-semibold');
    });

    it('is a picture for a viewer, who also has no New transaction button', async () => {
        serve({ role: 'viewer' });
        renderAt();
        await settled();

        expect(screen.getByRole('button', { name: /^Actions for / })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Cycle reconciliation status/ })).toBeNull();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
    });
});

describe('selecting', () => {
    it('starts with Select, toggles a card by a tap, and ends with the X', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' }), row({ headerId: 'hdr-2', payee: 'Payee Two' })] });
        renderAt();
        await settled();

        await startSelecting();
        expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull();
        const [first] = await boxes();
        await userEvent.click(first!);
        await selectedTitle('1 selected');
        expect(first).toHaveAttribute('aria-checked', 'true');

        await userEvent.click(first!);
        await selectedTitle('0 selected');

        await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
        expect(screen.queryByRole('checkbox', { name: /^Select transaction / })).toBeNull();
        expect(await screen.findByRole('heading', { level: 1, name: 'Brokerage A' })).toBeInTheDocument();
        expect((await cards())).toHaveLength(2);
    });

    it('starts from a held card, with that card chosen, and the release does not tap it', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        fireEvent.pointerDown(card!, TOUCH);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 150));
        });
        await selectedTitle('1 selected');
        fireEvent.pointerUp(card!);
        fireEvent.click(card!);

        // The click that ends the hold is swallowed: the card is still chosen, no sheet opened.
        const [held] = await boxes();
        expect(held).toHaveAttribute('aria-checked', 'true');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('lets the next tap on a held card untick it when the hold ended without a click', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        fireEvent.pointerDown(card!, TOUCH);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 150));
        });
        await selectedTitle('1 selected');
        // The browser took the gesture for a scroll: a cancel, and no click follows.
        fireEvent.pointerCancel(card!, TOUCH);

        const [held] = await boxes();
        expect(held).toHaveAttribute('aria-checked', 'true');
        fireEvent.pointerDown(held!, TOUCH);
        fireEvent.pointerUp(held!, TOUCH);
        fireEvent.click(held!);

        await waitFor(() => expect(held).toHaveAttribute('aria-checked', 'false'), { timeout: 1000 });
        await selectedTitle('0 selected');
    });

    it('does not start from a press that ends before the hold', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        fireEvent.pointerDown(card!, TOUCH);
        fireEvent.pointerUp(card!, TOUCH);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 150));
        });

        expect(screen.queryByRole('checkbox', { name: /^Select transaction / })).toBeNull();
        expect(screen.getByRole('heading', { level: 1, name: 'Brokerage A' })).toBeInTheDocument();
    });

    it('does not start from a second finger', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        fireEvent.pointerDown(card!, { ...TOUCH, isPrimary: false });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 150));
        });

        expect(screen.getByRole('button', { name: /^Actions for / })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /^Select transaction / })).toBeNull();
    });

    it('does not start from a press that is a scroll', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        fireEvent.pointerDown(card!, { ...TOUCH, clientX: 10, clientY: 10 });
        fireEvent.pointerMove(card!, { ...TOUCH, clientX: 10, clientY: 80 });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 150));
        });

        expect(screen.getByRole('button', { name: /^Actions for / })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /^Select transaction / })).toBeNull();
    });

    it('chooses every row with the select-all box', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' }), row({ headerId: 'hdr-2', payee: 'Payee Two' })] });
        renderAt();
        await settled();

        await startSelecting();
        await userEvent.click(screen.getByRole('checkbox', { name: /select all/i }));

        await waitFor(() => {
            for (const box of screen.getAllByRole('checkbox', { name: /^Select transaction / })) {
                expect(box).toHaveAttribute('aria-checked', 'true');
            }
        });
    });

    it('pins the select-all box under the title, outside the scrolling Transactions region', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' }), row({ headerId: 'hdr-2', payee: 'Payee Two' })] });
        renderAt();
        await settled();

        await startSelecting();
        const selectAll = screen.getByRole('checkbox', { name: /select all/i });

        expect(within(screen.getByRole('region', { name: 'Transactions' })).queryByRole('checkbox', { name: /select all/i })).toBeNull();
        expect(selectAll).toBeInTheDocument();
    });

    it('ends when the view changes to Holdings, and starts clear when it comes back', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        await settled();

        await startSelecting();
        const [first] = await boxes();
        await userEvent.click(first!);
        await selectedTitle('1 selected');

        await userEvent.click(screen.getByRole('button', { name: /^Holdings/ }));
        await screen.findByRole('heading', { level: 1, name: 'Brokerage A' });
        expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull();

        await userEvent.click(await screen.findByRole('button', { name: /Activity/ }));
        await settled();
        expect(screen.queryByRole('checkbox', { name: /^Select transaction / })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull();
    });

    it('offers a viewer the count and the Σ and no action', async () => {
        serve({ role: 'viewer', rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        await settled();

        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        const region = await bar();
        await waitFor(() => expect(region.textContent).toContain(formatSignedAmount(-420, 'USD')));
        expect(within(region).queryAllByRole('button')).toHaveLength(0);
    });
});

describe('a selection that includes a read-only row', () => {
    const readOnly = row({ headerId: 'hdr-2', payee: 'Payee Two', isReadOnly: true });

    async function selectBoth() {
        serve({
            rows: [row({ headerId: 'hdr-1' }), readOnly],
            summary: { count: 2, totalCount: 2, readOnlyCount: 1, sumOnAccount: -840 },
        });
        renderAt();
        await settled();
        await startSelecting();
        for (const box of await boxes()) await userEvent.click(box);
        await selectedTitle('2 selected · 1 read-only');
        return bar();
    }

    it('draws the refused actions aria-disabled and leaves the statuses live', async () => {
        const region = await selectBoth();

        for (const name of ['Accept', 'Delete', 'Move to account…', 'Edit ▾']) {
            expect(within(region).getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
        }
        for (const name of ['✓ Cleared', '· Reconciling', '○ Uncleared']) {
            expect(within(region).getByRole('button', { name })).not.toHaveAttribute('aria-disabled');
        }
    });

    it('keeps Delete in danger red when it is refused, as the desktop bar draws it', async () => {
        const region = await selectBoth();

        const refused = within(region).getByRole('button', { name: 'Delete' });
        expect(refused).toHaveClass('text-state-danger');
        // The other refused buttons stay neutral.
        expect(within(region).getByRole('button', { name: 'Accept' })).not.toHaveClass('text-state-danger');
    });

    it('draws a refused action as the desktop draws a disabled one: dimmed, with no dashed border and no lock', async () => {
        const region = await selectBoth();

        for (const name of ['Accept', 'Delete', 'Move to account…', 'Edit ▾']) {
            const refused = within(region).getByRole('button', { name });
            // The Button's own aria-disabled look (opacity-50) applies; nothing overrides it.
            expect(refused).toHaveClass('aria-disabled:opacity-50');
            expect(refused).not.toHaveClass('aria-disabled:opacity-100');
            expect(refused).not.toHaveClass('border-dashed');
            expect(refused.querySelector('svg')).toBeNull();
        }
    });

    it.each([
        ['Delete', INVESTMENT_BULK_REFUSALS.delete],
        ['Accept', INVESTMENT_BULK_REFUSALS.accept],
        ['Move to account…', INVESTMENT_BULK_REFUSALS.move],
        ['Edit ▾', INVESTMENT_BULK_REFUSALS.edit],
    ])('says why in a toast when %s is tapped, and sends nothing', async (name, sentence) => {
        const region = await selectBoth();

        await userEvent.click(within(region).getByRole('button', { name }));

        expect(await screen.findByRole('alert')).toHaveTextContent(sentence);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(stub.calls.filter((c) => c.method !== 'GET' && !/selection-summary|balances/.test(c.path))).toEqual([]);
    });
});

describe('a bulk action', () => {
    it('sends the bulk status change the desktop sends', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        stub.on('POST', /\/transactions\/bulk-recon-status$/, undefined);
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        await userEvent.click(within(await bar()).getByRole('button', { name: '✓ Cleared' }));

        await waitFor(() => expect(stub.callsTo('POST', /\/bulk-recon-status$/)).toHaveLength(1));
        expect(stub.callsTo('POST', /\/bulk-recon-status$/)[0]!.body)
            .toMatchObject({ status: 'cleared', selection: { kind: 'explicit', headerIds: ['hdr-1'] } });
    });

    it('asks in a sheet before a bulk delete, then sends it', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        stub.on('POST', /\/transactions\/bulk-delete$/, { deleted: 1, hidden: 0 });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        await userEvent.click(within(await bar()).getByRole('button', { name: 'Delete' }));

        const dialog = await screen.findByRole('dialog', { name: /^Delete 1 transaction/ });
        expect(isSheet(dialog)).toBe(true);
        expect(stub.callsTo('POST', /\/bulk-delete$/)).toHaveLength(0);
        await userEvent.click(within(dialog).getByRole('button', { name: /^Delete/ }));
        await waitFor(() => expect(stub.callsTo('POST', /\/bulk-delete$/)).toHaveLength(1));
    });

    it('says the selection is out of date, in a sheet, when a bulk delete meets a changed row', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        stub.on('POST', /\/transactions\/bulk-delete$/, problem(
            409, 'Rows changed.', 'bulk-version-conflict', { staleCount: 1, staleHeaderIds: ['hdr-1'] }));
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);
        await userEvent.click(within(await bar()).getByRole('button', { name: 'Delete' }));
        const confirm = await screen.findByRole('dialog', { name: /^Delete 1 transaction/ });
        await userEvent.click(within(confirm).getByRole('button', { name: /^Delete/ }));

        const notice = await screen.findByRole('dialog', { name: /selection is out of date/i });
        expect(isSheet(notice)).toBe(true);
        expect(notice).toHaveTextContent('1 of the selected rows changed since you loaded them. Nothing was changed.');
        await userEvent.click(within(notice).getByRole('button', { name: 'OK' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /selection is out of date/i })).toBeNull());
    });

    it('says what an Accept left in the queue, in a sheet, and writes nothing for a row that is not ready', async () => {
        const unclassified = row({
            headerId: 'hdr-1', origin: 'simplefin', needsReview: true, investmentAction: null, derivedAction: null,
            postingRole: null, transferAccountId: null, transferAccountName: null, transferAccountType: null,
        });
        serve({ rows: [unclassified] });
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, [
            unclassified,
            { ...unclassified, id: 'leg-unc', accountId: EURO, legIndex: 1 },
        ]);
        stub.on('POST', /\/bulk-approve$/, { approved: 0 });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        await userEvent.click(within(await bar()).getByRole('button', { name: 'Accept' }));

        const notice = await screen.findByRole('dialog', { name: /^Accept$/ });
        expect(isSheet(notice)).toBe(true);
        expect(notice).toHaveTextContent('0 accepted.');
        expect(notice).toHaveTextContent('Payee One (Pick an action.)');
        expect(stub.callsTo('POST', /\/bulk-approve$/)).toHaveLength(0);
    });

    it('opens the move and the edit dialogs as sheets', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        await userEvent.click(within(await bar()).getByRole('button', { name: 'Move to account…' }));
        const move = await screen.findByRole('dialog', { name: /move/i });
        expect(isSheet(move)).toBe(true);
        await userEvent.click(within(move).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /move/i })).toBeNull());

        await userEvent.click(within(await bar()).getByRole('button', { name: 'Edit ▾' }));
        const list = await screen.findByRole('dialog', { name: 'Edit the selection' });
        await userEvent.click(within(list).getByRole('button', { name: 'Memo…' }));
        const edit = await screen.findByRole('dialog', { name: /memo/i });
        expect(isSheet(edit)).toBe(true);
    });

    it.each(MATRIX)('prints the Σ at the currency\'s places: %s', async (_, p, currency) => {
        const sum = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        serve({
            currency,
            rows: [row({ headerId: 'hdr-1', currencyCode: currency, balanceCurrencyCode: currency, amount: sum })],
            summary: { sumOnAccount: sum, currencyCode: currency },
        });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        const region = await bar();
        // Matched on the figure's exact characters: a currency's symbol may carry a no-break space.
        await waitFor(() => expect(region.textContent).toContain(formatSignedAmount(sum, currency)));
    });

    // The register's footer prints "Σ <figure>" in mono, muted, at normal weight.
    it.each(MATRIX)('prints the Σ and its figure in mono, muted and at normal weight, as the register does: %s', async (_, p, currency) => {
        const sum = -roundToMinorUnits(Number(p.quantity) * Number(p.buyPrice), currency);
        serve({
            currency,
            rows: [row({ headerId: 'hdr-1', currencyCode: currency, balanceCurrencyCode: currency, amount: sum })],
            summary: { sumOnAccount: sum, currencyCode: currency },
        });
        renderAt();
        await settled();
        await startSelecting();
        await userEvent.click((await boxes())[0]!);

        const region = await bar();
        const sigma = await within(region).findByText('Σ');
        const figure = sigma.nextElementSibling as HTMLElement;
        await waitFor(() => expect(figure.textContent).toBe(formatSignedAmount(sum, currency)));
        for (const el of [sigma, figure]) {
            expect(el).toHaveClass('font-mono');
            expect(el).not.toHaveClass('font-semibold');
        }
        expect(figure).not.toHaveClass('text-text');
        expect(sigma.parentElement).toHaveClass('text-text-muted');
    });
});

describe('the row sheet', () => {
    it.each([{ role: 'editor' }, { role: 'owner' }])(
        'offers the row menu\'s items, in its order, to an $role',
        async ({ role }) => {
            serve({ role, rows: [row({ headerId: 'hdr-1', counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Dividends' })] });
            renderAt();
            const [card] = await cards();

            await userEvent.click(card!);

            const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
            const names = within(sheet).getAllByRole('button').map((b) => b.textContent?.trim());
            expect(names).toEqual(['', 'Edit', 'Duplicate', 'Create reminder', 'Show other side', 'Show raw data', 'Delete']);
        },
    );

    it('says why Accept is not offered for a row the editor would not accept', async () => {
        const unclassified = row({
            headerId: 'hdr-1', origin: 'simplefin', needsReview: true, investmentAction: null, derivedAction: null,
            postingRole: null, transferAccountId: null, transferAccountName: null, transferAccountType: null,
        });
        serve({ rows: [unclassified] });
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, [
            unclassified,
            { ...unclassified, id: 'leg-unc', accountId: EURO, legIndex: 1 },
        ]);
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);

        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        const accept = within(sheet).getByRole('button', { name: /^Accept/ });
        await waitFor(() => expect(accept).toHaveTextContent('Pick an action.'));
        expect(accept).toHaveAttribute('aria-disabled', 'true');
        await userEvent.click(accept);
        expect(stub.callsTo('POST', /\/approve$/)).toHaveLength(0);
        expect(screen.getByRole('dialog', { name: /^Actions for / })).toBeInTheDocument();
    });

    it('accepts a ready row through the desktop\'s approve request', async () => {
        const pending = row({ headerId: 'hdr-1', origin: 'simplefin', needsReview: true });
        serve({ rows: [pending] });
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, [
            pending,
            { ...pending, id: 'leg-cash', accountId: EURO, legIndex: 1, amount: 420 },
        ]);
        stub.on('POST', /\/investment-transactions\/hdr-1\/approve$/, { entries: [{ kind: 'txn', txn: { ...pending, needsReview: false, version: 8 }, groupId: null, legs: null }] });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });
        const accept = within(sheet).getByRole('button', { name: /^Accept/ });
        await waitFor(() => expect(accept).not.toHaveAttribute('aria-disabled'));
        await userEvent.click(accept);

        await waitFor(() => expect(stub.callsTo('POST', /\/investment-transactions\/hdr-1\/approve$/)).toHaveLength(1));
        expect(screen.queryByRole('dialog', { name: /^Actions for / })).toBeNull();
    });

    it('asks, in a sheet and in the desktop\'s words, before it deletes a manual row', async () => {
        const target = row({ headerId: 'hdr-1', externalId: null });
        serve({ rows: [target] });
        stub.on('DELETE', /\/investment-transactions\/hdr-1$/, { kind: 'hard-deleted' });
        renderAt();
        const [card] = await cards();
        const copy = singleDeleteCopy(target);

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Delete' }));

        const dialog = await screen.findByRole('dialog', { name: copy.title });
        expect(isSheet(dialog)).toBe(true);
        expect(dialog).toHaveTextContent(copy.body);
        expect(stub.callsTo('DELETE', /\/investment-transactions\//)).toHaveLength(0);
        await userEvent.click(within(dialog).getByRole('button', { name: copy.confirmLabel }));
        await waitFor(() => expect(stub.callsTo('DELETE', /\/investment-transactions\/hdr-1$/)).toHaveLength(1));
    });

    it('says Hide, not Delete, for a row a feed brought in', async () => {
        const target = row({ headerId: 'hdr-1', externalId: 'feed-1', origin: 'simplefin' });
        serve({ rows: [target] });
        renderAt();
        const [card] = await cards();
        const copy = singleDeleteCopy(target);

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Delete' }));

        const dialog = await screen.findByRole('dialog', { name: copy.title });
        expect(copy.confirmLabel).toBe('Hide');
        expect(dialog).toHaveTextContent(copy.body);
        expect(within(dialog).getByRole('button', { name: 'Hide' })).toBeInTheDocument();
    });

    it('says why a refused delete came to nothing, in a sheet', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        stub.on('DELETE', /\/investment-transactions\/hdr-1$/, problem(422, 'This row cannot be deleted.', 'delete-refused'));
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Delete' }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Delete "Payee One"\?/ })).getByRole('button', { name: 'Delete' }));

        const notice = await screen.findByRole('dialog', { name: /couldn't delete this row/i });
        expect(isSheet(notice)).toBe(true);
        expect(notice).toHaveTextContent('This row cannot be deleted.');
    });
});

describe('the editor', () => {
    it('opens New transaction in a full-height sheet from the button, and closes with Cancel', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'New transaction' }));

        const dialog = await screen.findByRole('dialog', { name: 'New investment transaction' });
        expect(isSheet(dialog)).toBe(true);
        await userEvent.click(await within(dialog).findByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New investment transaction' })).toBeNull());
        // The button is back.
        expect(screen.getByRole('button', { name: 'New transaction' })).toBeInTheDocument();
    });

    it('opens Edit from the row sheet', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));

        const dialog = await screen.findByRole('dialog', { name: 'Edit investment transaction' });
        expect(isSheet(dialog)).toBe(true);
        expect(await within(dialog).findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });

    it('opens Duplicate from the row sheet as a new transaction', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Duplicate' }));

        expect(await screen.findByRole('dialog', { name: 'New investment transaction' })).toBeInTheDocument();
    });

    it('says so, with a Close, when the row\'s legs cannot be read', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, problem(500, 'The legs are not available.'));
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));

        const dialog = await screen.findByRole('dialog', { name: 'Edit investment transaction' });
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('The transaction could not be read.');
        expect(within(dialog).queryByText('Loading…')).toBeNull();
        expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();

        // No draft is held, so the sheet closes as any other does.
        await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit investment transaction' })).toBeNull());
    });

    it('keeps the editor\'s frame while the legs load or fail: its heading, the account and currency, and a Close in the footer', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, problem(500, 'The legs are not available.'));
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));

        const dialog = await screen.findByRole('dialog', { name: 'Edit investment transaction' });
        await within(dialog).findByRole('alert');
        expect(within(dialog).getByRole('heading', { name: 'Edit investment transaction' })).toBeInTheDocument();
        expect(within(dialog).getByText('Brokerage A · USD')).toBeInTheDocument();
        // One Close, in the footer beside Retry; the header has none.
        const close = within(dialog).getByRole('button', { name: 'Close' });
        const retry = within(dialog).getByRole('button', { name: 'Retry' });
        expect(close.parentElement).toBe(retry.parentElement);
    });

    it('reads the legs again on Retry and opens the editor once they arrive', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        let asked = 0;
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, () => (asked++ === 0
            ? problem(500, 'The legs are not available.')
            : [row({ headerId: 'hdr-1' })]));
        renderAt();
        const [card] = await cards();
        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));
        const dialog = await screen.findByRole('dialog', { name: 'Edit investment transaction' });
        await within(dialog).findByRole('alert');

        await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));

        // The editor, with its own Cancel and Save, replaces the failure frame.
        expect(await within(await screen.findByRole('dialog', { name: 'Edit investment transaction' })).findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(asked).toBe(2);
        expect(screen.queryByText('The transaction could not be read.')).toBeNull();
    });

    it('keeps the failure and says Retrying… while the legs are read again', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        let asked = 0;
        let release: (legs: InvestmentRow[]) => void = () => {};
        const held = new Promise<InvestmentRow[]>((resolve) => { release = resolve; });
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, () => (asked++ === 0
            ? problem(500, 'The legs are not available.')
            : held));
        renderAt();
        const [card] = await cards();
        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));
        const dialog = await screen.findByRole('dialog', { name: 'Edit investment transaction' });
        await within(dialog).findByRole('alert');

        await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));

        // The second read is held: the sheet still tells the failure, and its button says so.
        await waitFor(() => expect(asked).toBe(2));
        expect(within(dialog).getByRole('button', { name: 'Retrying…' })).toBeInTheDocument();
        expect(within(dialog).getByRole('alert')).toHaveTextContent('The transaction could not be read.');
        expect(within(dialog).queryByText('Loading…')).toBeNull();

        await act(async () => { release([row({ headerId: 'hdr-1' })]); });
        expect(await within(await screen.findByRole('dialog', { name: 'Edit investment transaction' })).findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });

    it('offers no Retry where the row does not open in this editor at all', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, [
            row({ headerId: 'hdr-1', investmentAction: null, derivedAction: null, origin: 'manual', ingestActionHint: null }),
        ]);
        renderAt();
        const [card] = await cards();
        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));

        const dialog = await screen.findByRole('dialog', { name: 'Edit investment transaction' });
        await within(dialog).findByRole('alert');

        expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    });

    it('says so when the row does not open in this register\'s editor', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        // A bank-shaped leg set: manual, with no investment action and no classifier hint.
        stub.on('GET', /\/transactions\/hdr-1\/legs$/, [
            row({ headerId: 'hdr-1', investmentAction: null, derivedAction: null, origin: 'manual', ingestActionHint: null }),
        ]);
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));

        const dialog = await screen.findByRole('dialog', { name: 'Edit investment transaction' });
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('This transaction cannot be edited here.');
        expect(within(dialog).queryByText('Loading…')).toBeNull();
    });

    it('shows the changed-while-editing sheet above the editor sheet, not under it', async () => {
        const target = row({ headerId: 'hdr-1' });
        serve({ rows: [target] });
        stub.on('PATCH', /\/investment-transactions\/hdr-1$/, problem(
            409, 'The row changed.', 'transaction-version-conflict', {
                headerId: 'hdr-1', currentVersion: 9,
                currentEntries: [{ kind: 'txn', txn: { ...target, memo: 'their note', version: 9 }, groupId: null, legs: null }],
            }));
        renderAt();
        const [card] = await cards();
        await userEvent.click(card!);
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Edit' }));
        const editor = await screen.findByRole('dialog', { name: 'Edit investment transaction' });
        const memo = await within(editor).findByLabelText('Memo');
        await userEvent.clear(memo);
        await userEvent.type(memo, 'new note');

        await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));

        const conflict = await screen.findByRole('dialog', { name: 'This transaction changed while you were editing.' });
        // Overlays share one z-index, so the later one in the document is the one drawn on top.
        expect(editor.compareDocumentPosition(conflict) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('holds a draft against the backdrop: Cancel, the header\'s Close and Escape are the ways out', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'New transaction' }));
        const dialog = await screen.findByRole('dialog', { name: 'New investment transaction' });
        await within(dialog).findByRole('button', { name: 'Cancel' });
        expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();

        // A press on the strip above the sheet does not drop it.
        await userEvent.click(dialog.parentElement!.parentElement!);
        expect(screen.getByRole('dialog', { name: 'New investment transaction' })).toBeInTheDocument();

        // Escape in the editor is the editor's own, which is Cancel.
        act(() => within(dialog).getByRole('button', { name: 'Cancel' }).focus());
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New investment transaction' })).toBeNull());
    });
});

describe('More', () => {
    it('offers Sync account only for an account on a feed, and runs the desktop\'s sync', async () => {
        serve({ feed: true });
        stub.on('POST', /\/accounts\/[^/]+\/sync$/, {
            accountsDiscovered: 0, transactionsForReview: 0, transactionsStillPending: 0,
            alreadyKnown: 0, connectionStatus: 'active', errors: [],
        });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');
        await userEvent.click(within(sheet).getByRole('button', { name: /Sync account/ }));

        await waitFor(() => expect(stub.callsTo('POST', /\/accounts\/[^/]+\/sync$/)).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('turns the sync arrows while the sync runs, as the register\'s button does', async () => {
        serve({ feed: true });
        stub.on('POST', /\/accounts\/[^/]+\/sync$/, () => new Promise(() => {}));
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');
        const sync = within(sheet).getByRole('button', { name: /Sync account/ });
        expect(sync.querySelector('svg.lucide-refresh-cw')).not.toHaveClass('animate-spin');

        await userEvent.click(sync);

        await waitFor(() => expect(within(sheet).getByRole('button', { name: /Syncing/ }).querySelector('svg.lucide-refresh-cw'))
            .toHaveClass('animate-spin'));
    });

    it('keeps the sheet open and says so when the sync fails', async () => {
        serve({ feed: true });
        stub.on('POST', /\/accounts\/[^/]+\/sync$/, problem(502, 'The feed did not answer.', 'feed-unavailable'));
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');
        await userEvent.click(within(sheet).getByRole('button', { name: /Sync account/ }));

        expect(await within(sheet).findByRole('alert')).toHaveTextContent('The feed did not answer.');
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('has no More for an account that is not on a feed and has no dates to jump to', async () => {
        serve({ feed: false });
        renderAt();
        await settled();
        expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });

    it('has no Sync account for a viewer', async () => {
        serve({ role: 'viewer', feed: true });
        renderAt();
        await settled();
        expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });

    it('offers Jump to date beside Sync account', async () => {
        serve({
            feed: true,
            buckets: [
                { yearMonth: '2026-10', count: 1, sampleHeaderId: 'hdr-1' },
                { yearMonth: '2026-09', count: 1, sampleHeaderId: 'hdr-2' },
            ],
        });
        renderAt();
        await settled();

        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        const sheet = await screen.findByRole('dialog');
        const names = within(sheet).getAllByRole('button').map((b) => b.textContent?.trim());
        expect(names.some((n) => n?.startsWith('Jump to date'))).toBe(true);
        expect(names.some((n) => n?.startsWith('Sync account'))).toBe(true);
    });
});
