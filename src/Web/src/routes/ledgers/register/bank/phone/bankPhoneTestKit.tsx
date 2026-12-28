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
import type { ReactElement } from 'react';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type {
    AccountSummary,
    BankRow,
    LedgerSummary,
    RegisterEntry,
    SelectionSummary,
} from '@/lib/types';

import { BankRegisterPhone } from './BankRegisterPhone';

/**
 * What the bank register's phone tests share: a ledger with a checking account, a euro
 * savings account, a card, a loan, an asset and a category tree, rows to give them, and the
 * router, mocked at `fetch`, with the stored layout `phone`. A test file calls
 * `installBankPhoneHarness()` once at its top. The kit exports no component (a file that draws one
 * and exports more trips react-refresh/only-export-components): a test that compares the desktop page
 * imports `BankRegisterPage` itself. The router does not route a phone to the bank
 * register yet, so the page is rendered directly on the register's own path. Every name and
 * figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
export const CHECKING = '00000000-0000-0000-0000-000000000100';
export const SAVINGS = '00000000-0000-0000-0000-000000000101';
export const CARD = '00000000-0000-0000-0000-000000000102';
export const LOAN = '00000000-0000-0000-0000-000000000103';
export const HOUSE = '00000000-0000-0000-0000-000000000104';
export const FOOD = '00000000-0000-0000-0000-000000000301';
export const GROCERIES = '00000000-0000-0000-0000-000000000302';
export const SALARY = '00000000-0000-0000-0000-000000000303';
export const UNCATEGORIZED = '00000000-0000-0000-0000-000000000304';
export const FEED = '00000000-0000-0000-0000-000000000401';

const ledger = (role: string): LedgerSummary => ({ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' });

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

const account = (
    id: string,
    name: string,
    accountType: string,
    over: Partial<AccountSummary> = {},
): AccountSummary => ({ ...base, id, name, accountType, ...over }) as AccountSummary;

/** A category account to add to the ledger's own (`serve`'s `accounts`, after `accountsIn`). */
export const categoryAccount = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary =>
    account(id, name, 'category', { categoryKind: 'expense', ...over });

export const LONG_NAME = 'Household Supplies And Maintenance Including Seasonal Garden Equipment Repairs';

/** The ledger's accounts; the register's own is in `currency` and, when `feed`, on a feed. */
export function accountsIn(currency: string, feed: boolean): AccountSummary[] {
    return [
        account(CHECKING, 'Checking A', 'bank', { currencyCode: currency, feedConnectionId: feed ? FEED : null }),
        account(SAVINGS, 'Savings A', 'bank', { currencyCode: 'EUR' }),
        account(CARD, 'Card B', 'credit_card'),
        account(LOAN, 'Loan C', 'loan'),
        account(HOUSE, 'House D', 'asset'),
        account(FOOD, 'Food', 'category', { categoryKind: 'expense' }),
        account(GROCERIES, 'Groceries', 'category', { categoryKind: 'expense', parentId: FOOD }),
        account(SALARY, 'Salary', 'category', { categoryKind: 'income' }),
        account(UNCATEGORIZED, 'Uncategorized', 'category', { categoryKind: 'expense', isSystem: true }),
    ];
}

let seq = 0;
/** A bank row on Checking A: a cleared, manual debit to Groceries, in USD. */
export const row = (over: Partial<BankRow> = {}): BankRow => {
    seq += 1;
    return {
        ...NO_NOTES,
        kind: 'bank', version: 7, id: `leg-${seq}`, accountId: CHECKING, payee: 'Payee 1', amount: -12.34,
        postedAt: '2026-10-02T12:00:00Z', transactedAt: null, status: 'cleared', isHidden: false,
        balanceAfter: 1234.56, origin: 'manual', isPending: false, externalId: null,
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        checkNumber: null, counterpartyId: 'cp-1', txnGroupId: null, legIndex: 0,
        counterpartyAccountId: GROCERIES, counterpartyAccountName: 'Groceries',
        counterpartyAccountType: 'category', headerId: `hdr-${seq}`, clearedAt: null, clearedByUserId: null,
        createdAt: '2026-10-02T12:00:00Z', onlineMatchFitid: null, onlineMatchFiId: null,
        needsReview: false, providerRawPayload: null, headerAccountNetAmount: null,
        providerKey: null, isMergeWinner: false, importSource: null, derivedAction: null,
        accountPostingsOnHeader: 1, headerTotalPostings: 2,
        ...over,
    };
};

/** The window entry of one flat row, as the server sends it. */
export const txnEntry = (txn: BankRow): RegisterEntry =>
    ({ kind: 'txn', txn, groupId: null, legs: null }) as unknown as RegisterEntry;

/** The window entry of a split's lines, as the server sends it for the owning account. */
export const groupEntry = (groupId: string, legs: BankRow[]): RegisterEntry =>
    ({ kind: 'group', txn: null, groupId, legs }) as unknown as RegisterEntry;

/**
 * A split of `amounts`, one line each (memo Line 1, Line 2, ...), on one header: the lines
 * share the transaction's header and group, and alternate between Groceries and Salary.
 */
export function splitLegs(
    groupId: string,
    headerId: string,
    amounts: readonly number[],
    over: Partial<BankRow> = {},
): BankRow[] {
    return amounts.map((amount, i) => row({
        id: `${groupId}-leg-${i}`, headerId, txnGroupId: groupId, legIndex: i, amount,
        memo: `Line ${i + 1}`, notesKind: 'splitSide', accountPostingsOnHeader: amounts.length,
        headerTotalPostings: amounts.length,
        counterpartyAccountId: i % 2 === 0 ? GROCERIES : SALARY,
        counterpartyAccountName: i % 2 === 0 ? 'Groceries' : 'Salary',
        ...over,
    }));
}

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** Registers the fetch stub and the stored layout around each test of the calling file. */
export function installBankPhoneHarness(): void {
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

export interface Serve {
    role?: string;
    rows?: BankRow[];
    /** The window's entries, where a test wants groups; overrides `rows`. */
    entries?: RegisterEntry[];
    currency?: string;
    feed?: boolean;
    accounts?: AccountSummary[];
    summary?: Partial<SelectionSummary>;
    buckets?: { yearMonth: string; count: number; sampleHeaderId: string }[];
    counts?: Partial<Record<'all' | 'cleared' | 'uncleared' | 'reconciling' | 'scheduled' | 'needsReview' | 'hidden', number>>;
}

/** Answers every read the page makes with the rows and a ledger in `currency`. */
export function serve({
    role = 'owner', rows = [row()], entries, currency = 'USD', feed = false, accounts,
    summary = {}, buckets = [], counts = {},
}: Serve = {}) {
    const list = entries ?? rows.map(txnEntry);
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger(role)])
        .on('GET', /\/accounts$/, accounts ?? accountsIn(currency, feed))
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, { entries: list, cursorForOlder: null, cursorForNewer: null })
        .on('GET', /\/transactions\/index-buckets$/, buckets)
        .on('GET', /\/transactions\/status-counts$/, {
            all: list.length, cleared: list.length, uncleared: 0, reconciling: 0, scheduled: 0,
            needsReview: rows.filter((r) => r.needsReview).length, hidden: 0, ...counts,
        })
        .on('GET', /\/transactions\/[^/]+\/legs$/, rows.slice(0, 1))
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, {
            count: 1, totalCount: 1, readOnlyCount: 0, sumOnAccount: rows[0]?.amount ?? 0,
            currencyCode: currency, ...summary,
        });
}

/**
 * Renders the register of `accountId` (Checking A unless said) in a memory router: the
 * phone page, or the desktop's (`page`) for a test that compares the two at `fetch`.
 * `search` is the URL's query string (`?subcategories=true`, `?focus=hdr-1`).
 */
export function renderAt({
    accountId = CHECKING,
    search = '',
    page = BankRegisterPhone,
}: { accountId?: string; search?: string; page?: () => ReactElement | null } = {}) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: page,
    });
    const ledgerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId',
        component: () => <main>ledger</main>,
    });
    const categoriesRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/categories',
        component: () => <main>categories</main>,
    });
    const reportRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/reports/view',
        component: () => <main>report</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute, ledgerRoute, categoriesRoute, reportRoute]),
        history: createMemoryHistory({
            initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${accountId}${search}`],
        }),
        context: { queryClient },
    });
    const rendered = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { ...rendered, router, queryClient };
}

/** Every card's button, once the cards are drawn. */
export const cards = () => screen.findAllByRole('button', { name: /^Actions for / });

/** Wait for the phone page (titled `name`) and its cards; resolves to each card's element. */
export async function settled(name = 'Checking A'): Promise<HTMLElement[]> {
    await screen.findByRole('heading', { level: 1, name });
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
