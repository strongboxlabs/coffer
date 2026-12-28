import { useCallback, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createBrowserHistory,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
    useBlocker,
} from '@tanstack/react-router';

import { findConflictCentred, findConflictSheet } from '@/components/conflict/conflictSheetFixtures';
import { popsDuring, pressBack } from '@/components/ui/sheetHistoryTestKit';
import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { formatLedgerDate } from '@/lib/dates';
import { formatSignedAmount } from '@/lib/money';
import type { AccountSummary, BankRow, InvestmentRow, RegisterEntry } from '@/lib/types';

import { ReviewDialog, type ReviewDialogItem } from './ReviewDialog';

/**
 * The home screen's Review… on the phone layout: an investment row opens the phone editor
 * sheet and a bank row the bank editor sheet, with the host's states (a read in flight, a failed
 * read, a row gone, a row read-only here, a row accepted meanwhile) as sheets in the same frame.
 * The request an Accept or a Fold sends is the desktop's, over the boundary matrix. Mocked at
 * `fetch`. Every name and figure is synthetic.
 */

const LEDGER = '00000000-0000-0000-0000-0000000000aa';
const CHECKING = '00000000-0000-0000-0000-0000000000c1';
const BROKERAGE = '00000000-0000-0000-0000-0000000000b1';
const HOLDINGS = '00000000-0000-0000-0000-0000000000b2';
const CATEGORY = '00000000-0000-0000-0000-0000000000d1';
const HEADER = '00000000-0000-0000-0000-000000000e01';

const base = {
    ledgerId: LEDGER, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

const accountsIn = (currency: string): AccountSummary[] => [
    { ...base, id: CHECKING, name: 'Account A', accountType: 'bank', needsReviewCount: 1, currencyCode: currency },
    { ...base, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment', holdingsAccountId: HOLDINGS, currencyCode: currency },
    { ...base, id: CATEGORY, name: 'Category A', accountType: 'category', categoryKind: 'expense', currencyCode: currency },
];

const rowBase = {
    ...NO_NOTES,
    id: 'leg-1', payee: 'Payee One', amount: -12.75,
    postedAt: '2026-03-10T00:00:00.000Z', transactedAt: null,
    status: 'uncleared' as const, isHidden: false, balanceAfter: 100, origin: 'simplefin',
    currencyCode: 'USD', balanceCurrencyCode: 'USD',
    isPending: false, externalId: null, checkNumber: null, counterpartyId: 'cp-1', txnGroupId: null,
    legIndex: 0, counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Category A',
    counterpartyAccountType: 'category', headerId: HEADER, clearedAt: null, clearedByUserId: null,
    createdAt: '2026-03-10T00:00:00.000Z', onlineMatchFitid: null, onlineMatchFiId: null,
    needsReview: true, providerRawPayload: null, headerAccountNetAmount: null, providerKey: 'simplefin',
    isMergeWinner: false, importSource: null, derivedAction: null, accountPostingsOnHeader: 1,
    headerTotalPostings: 2, version: 1,
};

const bankRow = (over: Partial<BankRow> = {}): BankRow => ({ ...rowBase, kind: 'bank', accountId: CHECKING, ...over });

const invRow = (over: Partial<InvestmentRow> = {}): InvestmentRow => ({
    ...rowBase, kind: 'investment', accountId: BROKERAGE, investmentAction: 'misc',
    securityId: null, securityTicker: null, securityName: null, quantity: null, unitPrice: null,
    postingRole: 'income', ingestActionHint: null, ingestSecurityId: null, ingestShares: null,
    ingestUnitPrice: null, ingestFee: null, ingestAmount: null, ingestSecurityTickerHint: null,
    categoryAccountId: null, categoryAccountName: null, categoryAccountType: null,
    transferAccountId: null, transferAccountName: null, transferAccountType: null,
    feeAmount: null, feeCategoryId: null, feeCategoryName: null,
    ...over,
});

const txnEntry = (txn: BankRow | InvestmentRow): RegisterEntry => ({ kind: 'txn', txn, groupId: null, legs: null });
const page = (...entries: RegisterEntry[]) => ({ entries, cursorForOlder: null, cursorForNewer: null });
const itemOf = (row: InvestmentRow, currencyCode = 'USD'): ReviewDialogItem =>
    ({ accountId: BROKERAGE, currencyCode, entry: txnEntry(row) });

const REGISTER_PAGE = /\/transactions$/;
const LEGS = /\/transactions\/[^/]+\/legs$/;
const INV_PATCH = /\/investment-transactions\/[^/]+$/;
const MERGE_CANDIDATES = /\/investment-transactions\/[^/]+\/merge-candidates$/;

let stub: FetchStub;

/** The reads the investment editor makes for a misc event: the brokerage leg and its category's. */
function serveInvestment(fresh: InvestmentRow, currency = 'USD') {
    stub
        .on('GET', /\/accounts$/, accountsIn(currency))
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', REGISTER_PAGE, page(txnEntry(fresh)))
        .on('GET', LEGS, [fresh, invRow({ id: 'leg-2', accountId: CATEGORY, amount: -fresh.amount, legIndex: 1 })])
        .on('GET', /\/securities$/, [])
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: currency,
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/transactions\/[^/]+\/similar-payees$/, [])
        .on('GET', MERGE_CANDIDATES, [])
        .on('PATCH', INV_PATCH, { entries: [] });
}

/** The home screen's place for the dialog: it takes the dialog away when it asks to close. */
function ClosingHost({ item, onClose }: { item: ReviewDialogItem; onClose: () => void }) {
    const [open, setOpen] = useState(true);
    const close = useCallback(() => {
        onClose();
        setOpen(false);
    }, [onClose]);
    return open ? <ReviewDialog ledgerId={LEDGER} item={item} onClose={close} /> : null;
}

function renderDialog(item: ReviewDialogItem, host: 'stays' | 'closes' = 'stays') {
    const onClose = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const home = createRoute({
        getParentRoute: () => root,
        path: '/',
        component: () => (host === 'closes'
            ? <ClosingHost item={item} onClose={onClose} />
            : <ReviewDialog ledgerId={LEDGER} item={item} onClose={onClose} />),
    });
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: () => <main>register</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([home, registerRoute]),
        history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { onClose };
}

const writes = () => stub.calls.filter((c) => c.method !== 'GET');
/** How many sheets hold a history entry now: the phone's sheets do, the desktop's dialog does not. */
const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;
const TITLE = 'Review: Payee One';
const sheet = () => screen.findByRole('dialog', { name: TITLE });
const named = (scope: HTMLElement, name: string) => within(scope).getAllByRole('button', { name });

beforeEach(() => {
    stub = stubFetch();
    window.localStorage.setItem('coffer.layout', 'phone');
});
afterEach(() => {
    window.localStorage.removeItem('coffer.layout');
    vi.unstubAllGlobals();
});

describe('Review on the phone layout: an investment row', () => {
    it('opens the phone editor sheet, titled as the dialog is, with the row\'s date, amount and account under it', async () => {
        const row = invRow();
        serveInvestment(row);
        renderDialog(itemOf(row));

        // The sheet that waits for the reads is replaced by the editor's: look again once it is up.
        await screen.findByRole('button', { name: 'Accept' });
        const dialog = await sheet();
        expect(depth()).toBe(1);
        expect(within(dialog).getByRole('heading', { name: TITLE })).toBeInTheDocument();
        expect(dialog).toHaveTextContent(
            `${formatLedgerDate(row.postedAt)} · ${formatSignedAmount(row.amount, 'USD')} · Brokerage A`,
        );
        // The phone's fields: Action is a row that opens a sheet, not a select.
        expect(within(dialog).getByText('Action')).toBeInTheDocument();
        expect(stub.unrouted).toEqual([]);
    });

    it('closes on Back with no question and sends nothing', async () => {
        const row = invRow();
        serveInvestment(row);
        const { onClose } = renderDialog(itemOf(row));
        await screen.findByRole('button', { name: 'Accept' });

        await pressBack();

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });

    it('says a row accepted meanwhile is a plain edit, first in the form, with no strips', async () => {
        const row = invRow({ needsReview: false });
        serveInvestment(row);
        renderDialog(itemOf(invRow()));

        const note = await screen.findByText('Already accepted. Changes save as a normal edit.');
        const dialog = await sheet();
        const form = note.parentElement!;
        expect(form.firstElementChild).toBe(note);
        // The phone's sheet: its own history entry, and the note inside the sheet's scrolling body.
        expect(depth()).toBe(1);
        expect(dialog).toContainElement(note.closest('.overflow-y-auto') as HTMLElement);
        expect(within(dialog).getByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: 'Accept' })).toBeNull();
        expect(stub.callsTo('GET', MERGE_CANDIDATES)).toEqual([]);
        expect(stub.callsTo('GET', /\/similar-payees$/)).toEqual([]);
    });
});

describe('Review on the phone layout: the states without an editor', () => {
    it('says Loading… with Close alone while the row is read, and Close sends nothing', async () => {
        const row = invRow();
        serveInvestment(row);
        // The row read never answers.
        const answered = globalThis.fetch;
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
            new URL(String(input), 'http://localhost').pathname.endsWith('/transactions')
                ? new Promise<Response>(() => {})
                : answered(input, init));
        const { onClose } = renderDialog(itemOf(row));

        const dialog = await sheet();
        expect(within(dialog).getByText('Loading…')).toBeInTheDocument();
        expect(depth()).toBe(1);
        expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
        const close = named(dialog, 'Close');
        expect(close).toHaveLength(2);
        await userEvent.click(close[1]!);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });

    it('a failed read says so with Close and Retry, and Retry opens the editor once the read answers', async () => {
        const row = invRow();
        serveInvestment(row);
        let failing = true;
        stub.on('GET', REGISTER_PAGE, () => (failing
            ? problem(500, 'The register could not be read.')
            : page(txnEntry(row))));
        renderDialog(itemOf(row));

        const dialog = await sheet();
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not load this transaction.');
        expect(depth()).toBe(1);
        expect(named(dialog, 'Close')).toHaveLength(2);
        expect(within(dialog).getByRole('button', { name: 'Retry' })).toHaveClass('flex-1');

        failing = false;
        await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
        expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument();
        expect(stub.callsTo('GET', REGISTER_PAGE)).toHaveLength(2);
        expect(stub.unrouted).toEqual([]);
    });

    it('a row whose legs are gone says it is no longer in its register, with Close and no retry', async () => {
        const row = invRow();
        serveInvestment(row);
        stub.on('GET', LEGS, []);
        renderDialog(itemOf(row));

        const dialog = await sheet();
        expect(await within(dialog).findByText('This row is no longer in its register.')).toBeInTheDocument();
        expect(depth()).toBe(1);
        expect(within(dialog).queryByRole('alert')).toBeNull();
        expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(within(dialog).queryByText('Action')).toBeNull();
        expect(named(dialog, 'Close')[1]).toHaveClass('flex-1');
    });

    it('a row read-only here names the account it was entered from and links there', async () => {
        const row = invRow({ isReadOnly: true, counterpartyAccountId: CHECKING, counterpartyAccountName: 'Account A' });
        serveInvestment(row);
        const { onClose } = renderDialog(itemOf(row));

        const dialog = await sheet();
        expect(await within(dialog).findByText(
            'This row is read-only here: it belongs to a transaction entered from Account A.',
        )).toBeInTheDocument();
        const open = within(dialog).getByRole('link', { name: 'Open in Account A →' });
        expect(open).toHaveAttribute('href', `/ledgers/${LEDGER}/accounts/${CHECKING}?focus=${HEADER}`);
        expect(depth()).toBe(1);
        expect(open).toHaveClass('min-h-control-44px');
        // The weight and colour of the desktop dialog's link to the same page.
        expect(open).toHaveClass('font-medium', 'text-accent');
        expect(open).not.toHaveClass('font-semibold');
        expect(named(dialog, 'Close')[1]).toHaveClass('flex-1');
        expect(within(dialog).queryByText('Action')).toBeNull();
        await userEvent.click(named(dialog, 'Close')[1]!);
        expect(onClose).toHaveBeenCalled();
        expect(writes()).toEqual([]);
    });
});

/**
 * The page's real history (not a memory one), so the router's pushes and the sheet's own entry
 * meet in `window.history`. `blocking` adds a blocker to the page, as the Overview has one: the
 * router then pushes through its asynchronous path.
 */
function renderOnBrowserHistory(item: ReviewDialogItem, blocking: boolean) {
    window.history.replaceState({}, '', '/');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    function Page() {
        useBlocker({ shouldBlockFn: () => false, withResolver: true });
        return <ReviewDialog ledgerId={LEDGER} item={item} onClose={() => {}} />;
    }
    const home = createRoute({
        getParentRoute: () => root,
        path: '/',
        component: blocking ? Page : () => <ReviewDialog ledgerId={LEDGER} item={item} onClose={() => {}} />,
    });
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: () => <main>register</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([home, registerRoute]),
        history: createBrowserHistory(),
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return router;
}

describe('Review on the phone layout: leaving the sheet for the account it links to', () => {
    it.each([['with a blocker on the page', true], ['with none', false]] as const)(
        'the link replaces the sheet\'s history entry with the account\'s, %s',
        async (_label, blocking) => {
            const row = invRow({ isReadOnly: true, counterpartyAccountId: CHECKING, counterpartyAccountName: 'Account A' });
            serveInvestment(row);
            const router = renderOnBrowserHistory(itemOf(row), blocking);
            try {
                const dialog = await sheet();
                const open = await within(dialog).findByRole('link', { name: 'Open in Account A →' });
                expect(depth()).toBe(1);
                const length = window.history.length;

                await userEvent.click(open);

                expect(await screen.findByText('register')).toBeInTheDocument();
                // Let any queued history work land.
                await new Promise((resolve) => setTimeout(resolve, 50));
                expect(window.location.pathname).toBe(`/ledgers/${LEDGER}/accounts/${CHECKING}`);
                expect(router.state.location.pathname).toBe(`/ledgers/${LEDGER}/accounts/${CHECKING}`);
                expect(depth()).toBe(0);
                expect(window.history.length).toBe(length);
            } finally {
                cleanup();
                router.history.destroy();
            }
        },
    );
});

const SURVIVOR = '00000000-0000-0000-0000-000000000e02';
const BANK_PATCH = /\/transactions\/[^/]+$/;
const BANK_MERGE = /\/transactions\/[^/]+\/merge$/;
const BANK_CANDIDATES = /\/transactions\/[^/]+\/merge-candidates$/;
const SIMILAR_PAYEES = /\/transactions\/[^/]+\/similar-payees$/;

const CANDIDATE = {
    headerId: SURVIVOR, version: 4, payee: 'Payee Two', postedAt: '2026-03-09T00:00:00.000Z',
    postings: [{ counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Category A' }],
    origin: 'manual',
};
const SIMILAR = [{
    payee: 'Payee Two', counterpartyAccountId: CATEGORY, counterpartyAccountName: 'Category A',
    useCount: 3, lastUsedAt: '2026-03-01T00:00:00.000Z',
}];

/** A bank row, or the entry (a split's) it is already. */
const asEntry = (row: BankRow | RegisterEntry): RegisterEntry => (row.kind === 'bank' ? txnEntry(row) : row);
const bankItemOf = (row: BankRow | RegisterEntry, currencyCode = 'USD'): ReviewDialogItem =>
    ({ accountId: CHECKING, currencyCode, entry: asEntry(row) });

/** The reads a bank row's review makes, and the bank editor's side reads. */
function serveBank(fresh: BankRow | RegisterEntry, currency = 'USD', extra: { candidates?: unknown[]; similar?: unknown[] } = {}) {
    stub
        .on('GET', /\/accounts$/, accountsIn(currency))
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', REGISTER_PAGE, page(asEntry(fresh)))
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', SIMILAR_PAYEES, extra.similar ?? [])
        .on('GET', BANK_CANDIDATES, extra.candidates ?? [])
        .on('PATCH', BANK_PATCH, { entries: [] })
        .on('POST', BANK_MERGE, { entries: [] });
}

describe('Review on the phone layout: a bank row', () => {
    it('opens the bank editor sheet, titled as the dialog is, with the row\'s date, amount and account under it', async () => {
        const row = bankRow();
        serveBank(row);
        renderDialog(bankItemOf(row));

        // The sheet that waits for the reads is replaced by the editor's: look again once it is up.
        await screen.findByRole('button', { name: 'Accept' });
        const dialog = await sheet();
        expect(depth()).toBe(1);
        expect(within(dialog).getByRole('heading', { name: TITLE })).toBeInTheDocument();
        expect(dialog).toHaveTextContent(
            `${formatLedgerDate(row.postedAt)} · ${formatSignedAmount(row.amount, 'USD')} · Account A`,
        );
        // The phone's fields: Category is a row that opens a sheet, and the sheet's footer
        // holds Cancel beside Accept.
        expect(within(dialog).getByRole('button', { name: /^Category/ })).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect((within(dialog).getByLabelText('Payee') as HTMLInputElement).value).toBe('Payee One');
        expect(stub.unrouted).toEqual([]);
    });

    it('closes on Back with no question and sends nothing', async () => {
        const row = bankRow();
        serveBank(row);
        const { onClose } = renderDialog(bankItemOf(row));
        await screen.findByRole('button', { name: 'Accept' });

        await pressBack();

        expect(onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });

    it('Cancel and the header\'s Close each close it and send nothing', async () => {
        const row = bankRow();
        serveBank(row);
        const { onClose } = renderDialog(bankItemOf(row), 'stays');
        await screen.findByRole('button', { name: 'Accept' });
        const dialog = await sheet();

        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        await userEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]!);

        expect(onClose).toHaveBeenCalledTimes(2);
        expect(writes()).toEqual([]);
    });

    it('draws the Similar chips and takes one as the payee and the category it names', async () => {
        const row = bankRow();
        serveBank(row, 'USD', { similar: SIMILAR });
        renderDialog(bankItemOf(row));

        await screen.findByRole('button', { name: 'Accept' });
        const dialog = await sheet();
        const chip = await within(dialog).findByRole('button', { name: /^Payee Two.*Category A/ });
        expect(within(dialog).getByText('Similar:')).toBeInTheDocument();
        await userEvent.click(chip);

        expect((within(dialog).getByLabelText('Payee') as HTMLInputElement).value).toBe('Payee Two');
        expect(within(dialog).getByRole('button', { name: /^Category/ })).toHaveTextContent('Category A');
        expect(writes()).toEqual([]);
    });

    it('draws a Merge candidate card; one tap arms it, says which row survives, and turns Accept into Fold into selected →', async () => {
        const row = bankRow();
        serveBank(row, 'USD', { candidates: [CANDIDATE] });
        renderDialog(bankItemOf(row));

        await screen.findByRole('button', { name: 'Accept' });
        const dialog = await sheet();
        const card = await within(dialog).findByTitle(/^Folds this feed row into your manual row of 2026-03-09,/);
        expect(within(dialog).getByText('Merge candidates:')).toBeInTheDocument();
        expect(card).toHaveAttribute('aria-pressed', 'false');
        expect(card.className).toContain('min-h-fixed-64px');
        await userEvent.click(card);

        expect(card).toHaveAttribute('aria-pressed', 'true');
        expect(within(dialog).getByText(/Tap again to cancel\.$/)).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Fold into selected →' })).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: 'Accept' })).toBeNull();
        expect(writes()).toEqual([]);
    });

    it('a picked candidate folds the row into it, with no PATCH, and closes', async () => {
        const row = bankRow();
        serveBank(row, 'USD', { candidates: [CANDIDATE] });
        const { onClose } = renderDialog(bankItemOf(row));

        await screen.findByRole('button', { name: 'Accept' });
        const dialog = await sheet();
        await userEvent.click(await within(dialog).findByTitle(/^Folds this feed row into your manual row of 2026-03-09,/));
        await userEvent.click(within(dialog).getByRole('button', { name: 'Fold into selected →' }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        const merges = stub.callsTo('POST', BANK_MERGE);
        expect(merges).toHaveLength(1);
        expect(merges[0]!.path).toBe(`/api/ledgers/${LEDGER}/transactions/${HEADER}/merge`);
        expect(merges[0]!.body).toEqual({ fromHeaderId: SURVIVOR, fromVersion: 4, version: 1 });
        expect(stub.callsTo('PATCH', BANK_PATCH)).toEqual([]);
        expect(stub.unrouted).toEqual([]);
    });

    it('Accept sends the PATCH with approve, names the version the editor was seeded from, and closes', async () => {
        const row = bankRow();
        serveBank(row);
        const { onClose } = renderDialog(bankItemOf(row));
        const accept = await screen.findByRole('button', { name: 'Accept' });
        await waitFor(() => expect(accept).toBeEnabled());

        await userEvent.click(accept);

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        const read = stub.callsTo('GET', REGISTER_PAGE)[0]!;
        expect(read.search.get('account_id')).toBe(CHECKING);
        expect(read.search.get('starting_at')).toBe(HEADER);
        expect(read.search.get('limit')).toBe('1');
        const patches = stub.callsTo('PATCH', BANK_PATCH);
        expect(patches).toHaveLength(1);
        expect(patches[0]!.path).toBe(`/api/ledgers/${LEDGER}/transactions/${HEADER}`);
        expect(patches[0]!.body).toMatchObject({ approve: true, version: 1 });
        expect(stub.callsTo('POST', BANK_MERGE)).toEqual([]);
        expect(stub.unrouted).toEqual([]);
    });

    it('a refused save keeps the sheet open with the server\'s reason in its footer', async () => {
        const row = bankRow();
        serveBank(row);
        stub.on('PATCH', BANK_PATCH, problem(422, 'Not allowed on this row.', 'transaction-not-in-ledger'));
        const { onClose } = renderDialog(bankItemOf(row));
        const accept = await screen.findByRole('button', { name: 'Accept' });
        await waitFor(() => expect(accept).toBeEnabled());

        await userEvent.click(accept);

        const dialog = await sheet();
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Not allowed on this row.');
        expect(onClose).not.toHaveBeenCalled();
        expect(depth()).toBe(1);
        expect(within(dialog).getByLabelText('Payee')).toBeInTheDocument();
        expect(stub.unrouted).toEqual([]);
    });

    it('says a row accepted meanwhile is a plain edit, first in the form, with Save and neither strip', async () => {
        const fresh = bankRow({ needsReview: false });
        serveBank(fresh, 'USD', { candidates: [CANDIDATE], similar: SIMILAR });
        // The list still had it awaiting review.
        renderDialog(bankItemOf(bankRow()));

        const note = await screen.findByText('Already accepted. Changes save as a normal edit.');
        const dialog = await sheet();
        expect(note.parentElement!.firstElementChild).toBe(note);
        // The phone's sheet: its own history entry, and the note inside the sheet's scrolling body.
        expect(depth()).toBe(1);
        expect(dialog).toContainElement(note.closest('.overflow-y-auto') as HTMLElement);
        expect(within(dialog).getByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: 'Accept' })).toBeNull();
        expect(within(dialog).queryByText('Merge candidates:')).toBeNull();
        expect(within(dialog).queryByText('Similar:')).toBeNull();
        expect(stub.callsTo('GET', BANK_CANDIDATES)).toEqual([]);
        expect(stub.callsTo('GET', SIMILAR_PAYEES)).toEqual([]);
    });

    describe('a row rounded at import (ADR-0114 D15)', () => {
        const NOTE = 'Rounded from 1,234.5 as sent by the bank';
        const yenRow = (over: Partial<BankRow> = {}) => bankRow({
            amount: 1235, currencyCode: 'JPY', balanceCurrencyCode: 'JPY', ...over,
        });

        it('gives Amount the bank\'s figure as its description and draws it under the field', async () => {
            const row = yenRow({ originalAmount: '1234.5', roundedAtImport: true });
            serveBank(row, 'JPY');
            renderDialog(bankItemOf(row, 'JPY'));

            await screen.findByRole('button', { name: 'Accept' });
            const dialog = await sheet();
            const amount = within(dialog).getByLabelText('Amount');
            expect(amount).toHaveAccessibleDescription(NOTE);
            expect(within(dialog).getByText(NOTE)).toBeInTheDocument();
            expect(stub.unrouted).toEqual([]);
        });

        it('describes Amount with what the bank cleared, in place of the row\'s own rounding', async () => {
            const row = bankRow({
                amount: -42.51, origin: 'online_import', providerKey: 'simplefin', isMergeWinner: true,
                originalAmount: '-42.505', roundedAtImport: true, reviewClearedAmount: '-45.00', reviewClearedByMatch: true,
            });
            serveBank(row);
            renderDialog(bankItemOf(row));

            await screen.findByRole('button', { name: 'Accept' });
            const dialog = await sheet();
            expect(within(dialog).getByLabelText('Amount'))
                .toHaveAccessibleDescription('The bank cleared a matched transaction at -45.00');
            expect(within(dialog).queryByText(/Rounded from/)).toBeNull();
        });

        it.each([
            ['not rounded', { originalAmount: '1235', roundedAtImport: false }],
            ['rounded and accepted since the list was drawn', { originalAmount: '1234.5', roundedAtImport: true, needsReview: false }],
        ] as const)('describes Amount with nothing on a row %s', async (_how, over) => {
            serveBank(yenRow(over), 'JPY');
            renderDialog(bankItemOf(yenRow({ originalAmount: '1234.5', roundedAtImport: true }), 'JPY'));

            // The Accept or Save button is the anchor: the editor is drawn by then.
            await screen.findByRole('button', { name: /^(Accept|Save)$/ });
            const dialog = await sheet();
            expect(within(dialog).getByLabelText('Amount')).not.toHaveAccessibleDescription();
            expect(within(dialog).queryByText(/Rounded from/)).toBeNull();
        });
    });
});

describe('Review on the phone layout: the bank row\'s states without an editor', () => {
    it('says Loading… with Close alone while the row is read, and Close sends nothing', async () => {
        const row = bankRow();
        serveBank(row);
        // The row read never answers.
        const answered = globalThis.fetch;
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
            new URL(String(input), 'http://localhost').pathname.endsWith('/transactions')
                ? new Promise<Response>(() => {})
                : answered(input, init));
        const { onClose } = renderDialog(bankItemOf(row));

        const dialog = await sheet();
        expect(within(dialog).getByText('Loading…')).toBeInTheDocument();
        expect(depth()).toBe(1);
        expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
        const close = named(dialog, 'Close');
        expect(close).toHaveLength(2);
        await userEvent.click(close[1]!);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });

    it('a failed read says so with Close and Retry, and Retry opens the bank editor once the read answers', async () => {
        const row = bankRow();
        serveBank(row);
        let failing = true;
        stub.on('GET', REGISTER_PAGE, () => (failing
            ? problem(500, 'The register could not be read.')
            : page(txnEntry(row))));
        renderDialog(bankItemOf(row));

        const dialog = await sheet();
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not load this transaction.');
        expect(depth()).toBe(1);
        expect(named(dialog, 'Close')).toHaveLength(2);
        expect(within(dialog).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
        expect(within(dialog).queryByLabelText('Payee')).toBeNull();

        failing = false;
        await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
        expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument();
        expect(stub.callsTo('GET', REGISTER_PAGE)).toHaveLength(2);
        expect(stub.unrouted).toEqual([]);
    });

    it('a failed read of the accounts offers the same Retry', async () => {
        const row = bankRow();
        serveBank(row);
        let failing = true;
        stub.on('GET', /\/accounts$/, () => (failing ? problem(500, 'The accounts could not be read.') : accountsIn('USD')));
        renderDialog(bankItemOf(row));

        const dialog = await sheet();
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not load this transaction.');

        failing = false;
        await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
        expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument();
    });

    it('a row its register no longer shows says so, with Close and no retry', async () => {
        // The register's read starts at a different row: this one is gone.
        serveBank(bankRow({ headerId: SURVIVOR, payee: 'Payee Two' }));
        const { onClose } = renderDialog(bankItemOf(bankRow()));

        const dialog = await sheet();
        expect(await within(dialog).findByText('This row is no longer in its register.')).toBeInTheDocument();
        expect(depth()).toBe(1);
        expect(within(dialog).queryByRole('alert')).toBeNull();
        expect(within(dialog).queryByRole('button', { name: 'Retry' })).toBeNull();
        expect(within(dialog).queryByLabelText('Payee')).toBeNull();
        await userEvent.click(named(dialog, 'Close')[1]!);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(writes()).toEqual([]);
    });

    it('a row read-only here names the account it was entered from and links there', async () => {
        const row = bankRow({ isReadOnly: true, counterpartyAccountId: BROKERAGE, counterpartyAccountName: 'Brokerage A' });
        serveBank(row);
        renderDialog(bankItemOf(row));

        const dialog = await sheet();
        expect(await within(dialog).findByText(
            'This row is read-only here: it belongs to a transaction entered from Brokerage A.',
        )).toBeInTheDocument();
        const open = within(dialog).getByRole('link', { name: 'Open in Brokerage A →' });
        expect(open).toHaveAttribute('href', `/ledgers/${LEDGER}/accounts/${BROKERAGE}?focus=${HEADER}`);
        expect(depth()).toBe(1);
        expect(open).toHaveClass('min-h-control-44px');
        expect(within(dialog).queryByLabelText('Payee')).toBeNull();
        expect(writes()).toEqual([]);
    });
});

// What an Accept sends is the hook's, so the sheet's body is the dialog's whatever the figure:
// each case runs on both layouts, and the two bodies are held equal whole. Each position's
// amount at the currency's places (a 0-, 2- and 3-place currency).
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number]> = [
    [TYPICAL, 'JPY', 1800],
    [TYPICAL, 'USD', 1800],
    [TYPICAL, 'KWD', 1800],
    [LARGE_FRACTIONAL, 'JPY', 1000000],
    [LARGE_FRACTIONAL, 'USD', 999999.99],
    [LARGE_FRACTIONAL, 'KWD', 999999.991],
];

describe('Review on the phone layout: what Accept sends', () => {
    async function accept(layout: 'desktop' | 'phone', currency: ShapeCurrency, amount: number) {
        window.localStorage.setItem('coffer.layout', layout);
        stub = stubFetch();
        const row = invRow({ amount: -amount, currencyCode: currency, balanceCurrencyCode: currency });
        serveInvestment(row, currency);
        const { onClose } = renderDialog(itemOf(row, currency));
        const button = await screen.findByRole('button', { name: 'Accept' });
        await waitFor(() => expect(button).toBeEnabled());
        const sheets = depth();
        fireEvent.click(button);
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        const sent = stub.callsTo('PATCH', INV_PATCH);
        expect(sent).toHaveLength(1);
        expect(stub.unrouted).toEqual([]);
        cleanup();
        return { body: sent[0]!.body, sheets };
    }

    it.each(CASES.map(([p, c, a]) => [p.name, c, a] as const))(
        'a %s figure in %s is sent as the desktop sends it',
        async (_name, currency, amount) => {
            const desktop = await accept('desktop', currency, amount);
            const phone = await accept('phone', currency, amount);

            expect(desktop.sheets).toBe(0);
            expect(phone.sheets).toBe(1);
            expect(phone.body).toEqual(desktop.body);
            expect(phone.body).toMatchObject({ approve: true, amount: -amount });
        },
    );
});

// A write refused for a stale version asks in the layout's own frame: the phone's sheet, as the
// register asks (design frame 30), over the editor sheet whose Accept it answers; the desktop's
// centred dialog on the desktop.
describe('Review on the phone layout: a version conflict', () => {
    const CONFLICT_TITLE = 'This transaction changed while you were editing.';

    /** Accepts the row while its transaction has moved to version 9. */
    async function acceptRefused(
        layout: 'desktop' | 'phone',
        tap: 'click' | 'focusing tap' = 'click',
        host: 'stays' | 'closes' = 'stays',
    ) {
        window.localStorage.setItem('coffer.layout', layout);
        const row = invRow();
        serveInvestment(row);
        stub.on('PATCH', INV_PATCH, problem(409, 'The row changed.', 'transaction-version-conflict', {
            headerId: HEADER, currentVersion: 9, currentEntries: [txnEntry({ ...row, version: 9 })],
        }));
        const { onClose } = renderDialog(itemOf(row), host);
        const button = await screen.findByRole('button', { name: 'Accept' });
        await waitFor(() => expect(button).toBeEnabled());
        // A tap puts focus on the button it presses; a bare click event does not.
        if (tap === 'click') fireEvent.click(button);
        else await userEvent.click(button);
        return { onClose, accept: button };
    }

    it('draws the conflict as the phone sheet, over the editor sheet, with focus on its heading and its choices in one row', async () => {
        await acceptRefused('phone');

        const conflict = await findConflictSheet(CONFLICT_TITLE);

        const editor = screen.getByRole('dialog', { name: TITLE });
        // Overlays share one z-index, so the later one in the document is the one drawn on top.
        expect(editor.compareDocumentPosition(conflict) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(depth()).toBe(2);
    });

    it('closes the conflict alone on Back, leaving the editor sheet open and unsent', async () => {
        const { onClose } = await acceptRefused('phone');
        await findConflictSheet(CONFLICT_TITLE);

        await pressBack();

        await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFLICT_TITLE })).toBeNull());
        expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
        expect(depth()).toBe(1);
        expect(onClose).not.toHaveBeenCalled();
        expect(stub.callsTo('PATCH', INV_PATCH)).toHaveLength(1);
    });

    it('gives back exactly one history entry when Cancel answers it, and the editor sheet and its Accept keep their place', async () => {
        const { onClose, accept } = await acceptRefused('phone', 'focusing tap');
        const conflict = await findConflictSheet(CONFLICT_TITLE);
        expect(depth()).toBe(2);

        const pops = await popsDuring(async () => {
            await userEvent.click(within(conflict).getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFLICT_TITLE })).toBeNull());
        });

        expect(pops).toBe(1);
        expect(depth()).toBe(1);
        expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
        expect(accept).toHaveFocus();
        expect(stub.callsTo('PATCH', INV_PATCH)).toHaveLength(1);
    });

    it('gives back both entries once Keep mine resends and the editor sheet closes on success', async () => {
        const { onClose } = await acceptRefused('phone', 'focusing tap', 'closes');
        const conflict = await findConflictSheet(CONFLICT_TITLE);
        stub.on('PATCH', INV_PATCH, { entries: [] });

        await userEvent.click(within(conflict).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(depth()).toBe(0));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(stub.callsTo('PATCH', INV_PATCH)).toHaveLength(2);
    });

    it('keeps the centred dialog on the desktop layout', async () => {
        await acceptRefused('desktop');

        await findConflictCentred(CONFLICT_TITLE);

        expect(depth()).toBe(0);
    });
});

// A bank row's Accept and Fold: what is sent is the hook's, so the sheet's body is the dialog's
// whatever the figure. Each case runs on both layouts and the two bodies are held equal whole.
describe('Review on the phone layout: what a bank row\'s Accept and Fold send', () => {
    const FOLD_CARD = /^Folds this feed row into your manual row of 2026-03-09,/;

    async function send(
        how: 'accept' | 'fold',
        layout: 'desktop' | 'phone',
        row: BankRow | RegisterEntry,
        currency: ShapeCurrency | string,
        /** Retypes Amount (a figure the seed does not hold) and adds a memo before the press. */
        retype?: string,
    ) {
        window.localStorage.setItem('coffer.layout', layout);
        stub = stubFetch();
        serveBank(row, currency, { candidates: how === 'fold' ? [CANDIDATE] : [] });
        const { onClose } = renderDialog(bankItemOf(row, currency));
        if (how === 'fold') fireEvent.click(await screen.findByTitle(FOLD_CARD));
        if (retype !== undefined) {
            const amount = await screen.findByLabelText('Amount');
            await userEvent.clear(amount);
            // The desktop's field types its minus; the phone's sign key already holds the seed's.
            await userEvent.type(amount, layout === 'phone' ? retype : `-${retype}`);
            const memo = screen.getByLabelText('Memo');
            await userEvent.type(memo, 'note');
        }
        const button = await screen.findByRole('button', { name: how === 'fold' ? 'Fold into selected →' : 'Accept' });
        await waitFor(() => expect(button).toBeEnabled());
        const sheets = depth();
        fireEvent.click(button);
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        const sent = how === 'fold' ? stub.callsTo('POST', BANK_MERGE) : stub.callsTo('PATCH', BANK_PATCH);
        expect(sent).toHaveLength(1);
        // The other write is not sent.
        expect(how === 'fold' ? stub.callsTo('PATCH', BANK_PATCH) : stub.callsTo('POST', BANK_MERGE)).toEqual([]);
        expect(stub.unrouted).toEqual([]);
        cleanup();
        return { body: sent[0]!.body, path: sent[0]!.path, sheets };
    }

    const bankRowOf = (currency: ShapeCurrency, amount: number) =>
        bankRow({ amount: -amount, currencyCode: currency, balanceCurrencyCode: currency });

    it.each(CASES.map(([p, c, a]) => [p.name, c, a] as const))(
        'Accept of a %s figure in %s is sent as the desktop sends it',
        async (_name, currency, amount) => {
            const desktop = await send('accept', 'desktop', bankRowOf(currency, amount), currency);
            const phone = await send('accept', 'phone', bankRowOf(currency, amount), currency);

            expect(desktop.sheets).toBe(0);
            expect(phone.sheets).toBe(1);
            expect(phone.path).toBe(desktop.path);
            expect(phone.body).toEqual(desktop.body);
            expect(phone.body).toMatchObject({ approve: true, version: 1 });
        },
    );

    // What the person retypes, at each currency's places (a 0-, 2- and 3-place currency).
    const RETYPED: Record<ShapeCurrency, [string, number]> = {
        JPY: ['1500', -1500], USD: ['15.25', -15.25], KWD: ['15.255', -15.255],
    };

    it.each(CASES.map(([p, c, a]) => [p.name, c, a] as const))(
        'an edited Accept of a %s figure in %s sends the retyped figure, as the desktop sends it',
        async (_name, currency, amount) => {
            const [typed, figure] = RETYPED[currency];
            const desktop = await send('accept', 'desktop', bankRowOf(currency, amount), currency, typed);
            const phone = await send('accept', 'phone', bankRowOf(currency, amount), currency, typed);

            expect(phone.body).toEqual(desktop.body);
            expect(phone.body).toMatchObject({ approve: true, version: 1, notes: expect.anything() });
            expect(JSON.stringify(phone.body)).toContain(String(figure));
        },
    );

    it.each(CASES.map(([p, c, a]) => [p.name, c, a] as const))(
        'Fold of a %s figure in %s is sent as the desktop sends it',
        async (_name, currency, amount) => {
            const desktop = await send('fold', 'desktop', bankRowOf(currency, amount), currency);
            const phone = await send('fold', 'phone', bankRowOf(currency, amount), currency);

            expect(desktop.sheets).toBe(0);
            expect(phone.sheets).toBe(1);
            expect(phone.path).toBe(desktop.path);
            expect(phone.body).toEqual(desktop.body);
            expect(phone.body).toEqual({ fromHeaderId: SURVIVOR, fromVersion: 4, version: 1 });
        },
    );
});

// A split awaiting review, whose lines' sums are inexact in floating point (three of the same
// tenth): the sheet seeds and sends it as the dialog does.
describe('Review on the phone layout: a split bank row', () => {
    const splitEntry = (lines: number, each: number): RegisterEntry => ({
        kind: 'group', txn: null, groupId: 'group-1',
        legs: Array.from({ length: lines }, (_, i) => bankRow({
            id: `leg-${i + 1}`, legIndex: i, amount: each, txnGroupId: 'group-1',
            accountPostingsOnHeader: lines, headerTotalPostings: lines + 1,
        })),
    });

    async function accept(layout: 'desktop' | 'phone', entry: RegisterEntry) {
        window.localStorage.setItem('coffer.layout', layout);
        stub = stubFetch();
        serveBank(entry);
        const { onClose } = renderDialog(bankItemOf(entry));
        const button = await screen.findByRole('button', { name: 'Accept' });
        await waitFor(() => expect(button).toBeEnabled());
        fireEvent.click(button);
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        const sent = stub.callsTo('PATCH', BANK_PATCH);
        expect(sent).toHaveLength(1);
        cleanup();
        return sent[0]!.body;
    }

    it.each([[3, -0.1], [25, -0.1], [2, -999999.99]] as const)(
        'Accept of %i lines of %f is sent as the desktop sends it',
        async (lines, each) => {
            const entry = splitEntry(lines, each);
            const desktop = await accept('desktop', entry);
            const phone = await accept('phone', entry);

            expect(phone).toEqual(desktop);
            expect(phone).toMatchObject({ approve: true });
        },
    );

    it('opens the sheet on the split, one card per line, with Accept in the footer', async () => {
        const entry = splitEntry(3, -0.1);
        serveBank(entry);
        renderDialog(bankItemOf(entry));

        await screen.findByRole('button', { name: 'Accept' });
        const dialog = await sheet();
        expect(depth()).toBe(1);
        expect(within(dialog).getByRole('button', { name: /^Split line 3,/ })).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: /^Split line 4,/ })).toBeNull();
    });
});

// A write refused for a stale version asks in the layout's own frame, over the bank editor sheet
// whose Accept it answers: the phone's sheet, the desktop's centred dialog.
describe('Review on the phone layout: a bank row\'s version conflict', () => {
    const CONFLICT_TITLE = 'This transaction changed while you were editing.';

    async function acceptRefused(
        layout: 'desktop' | 'phone',
        tap: 'click' | 'focusing tap' = 'click',
        host: 'stays' | 'closes' = 'stays',
    ) {
        window.localStorage.setItem('coffer.layout', layout);
        const row = bankRow();
        serveBank(row);
        stub.on('PATCH', BANK_PATCH, problem(409, 'The row changed.', 'transaction-version-conflict', {
            headerId: HEADER, currentVersion: 9, currentEntries: [txnEntry({ ...row, version: 9, payee: 'Payee Three' })],
        }));
        const { onClose } = renderDialog(bankItemOf(row), host);
        const button = await screen.findByRole('button', { name: 'Accept' });
        await waitFor(() => expect(button).toBeEnabled());
        if (tap === 'click') fireEvent.click(button);
        else await userEvent.click(button);
        return { onClose, accept: button };
    }

    it('draws the conflict as the phone sheet over the editor sheet, naming the field that changed', async () => {
        await acceptRefused('phone');

        const conflict = await findConflictSheet(CONFLICT_TITLE);

        const editor = screen.getByRole('dialog', { name: TITLE });
        expect(editor.compareDocumentPosition(conflict) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(depth()).toBe(2);
        expect(within(conflict).getByText('Payee')).toBeInTheDocument();
        expect(stub.callsTo('PATCH', BANK_PATCH)).toHaveLength(1);
    });

    it('closes the conflict alone on Back, leaving the editor sheet open and unsent', async () => {
        const { onClose } = await acceptRefused('phone');
        await findConflictSheet(CONFLICT_TITLE);

        await pressBack();

        await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFLICT_TITLE })).toBeNull());
        expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
        expect(depth()).toBe(1);
        expect(onClose).not.toHaveBeenCalled();
        expect(stub.callsTo('PATCH', BANK_PATCH)).toHaveLength(1);
    });

    it('gives back exactly one history entry when Cancel answers it, and Accept keeps its place', async () => {
        const { onClose, accept } = await acceptRefused('phone', 'focusing tap');
        const conflict = await findConflictSheet(CONFLICT_TITLE);
        expect(depth()).toBe(2);

        const pops = await popsDuring(async () => {
            await userEvent.click(within(conflict).getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFLICT_TITLE })).toBeNull());
        });

        expect(pops).toBe(1);
        expect(depth()).toBe(1);
        expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
        expect(accept).toHaveFocus();
        expect(stub.callsTo('PATCH', BANK_PATCH)).toHaveLength(1);
    });

    it('gives back both entries once Keep mine resends and the editor sheet closes on success', async () => {
        const { onClose } = await acceptRefused('phone', 'focusing tap', 'closes');
        const conflict = await findConflictSheet(CONFLICT_TITLE);
        stub.on('PATCH', BANK_PATCH, { entries: [] });

        await userEvent.click(within(conflict).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(depth()).toBe(0));
        expect(screen.queryByRole('dialog')).toBeNull();
        const sent = stub.callsTo('PATCH', BANK_PATCH);
        expect(sent).toHaveLength(2);
        expect((sent[1]!.body as { version: number }).version).toBe(9);
    });

    it('keeps the centred dialog on the desktop layout', async () => {
        await acceptRefused('desktop');

        await findConflictCentred(CONFLICT_TITLE);

        expect(depth()).toBe(0);
    });
});
