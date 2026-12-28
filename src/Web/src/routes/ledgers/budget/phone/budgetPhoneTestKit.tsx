import { afterEach, beforeEach, vi } from 'vitest';
import { createElement } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    createBrowserHistory,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { sheetEntriesOpen } from '@/components/ui/sheetHistory';
import type { FetchStub, StubbedCall } from '@/lib/annotations/fetchStub';
import type { BudgetCategoryRow, BudgetProgress, BudgetTransactionLine } from '@/lib/types';

import { BudgetPage } from '../../BudgetPage';
import { account, budget, CHECKING, homeStub, LEDGER, type HomeFixture } from '../../home/homeTestFixtures';
import { BudgetRouter } from '../BudgetRouter';
import { BudgetPhone } from './BudgetPhone';

/**
 * What the phone Budget's tests share: one synthetic ledger, the month of December 2026 with the
 * clock held on Fri Dec 25 (day 25 of 31), a ladder of categories to read, and a router mounting the
 * desktop page, the phone page or the dispatcher, mocked at `fetch`. A test file calls
 * `installBudgetHarness()` once at its top. Every name and figure is synthetic.
 */

export type Layout = 'desktop' | 'phone';
export type Role = 'owner' | 'editor' | 'viewer';

export const PROGRESS = /\/budget\/progress$/;
export const TARGETS = /\/budget\/targets$/;
export const targetOf = (categoryId: string) => new RegExp(`/budget/targets/${categoryId}$`);
export const TRANSACTIONS = /\/budget\/transactions$/;

/**
 * Unmounts the page and returns once the history entries its open sheets gave back have been
 * popped (ADR-0132). A sheet that is open when a test ends gives its entries back with
 * `history.go(-n)`, and jsdom delivers that `popstate` a task later: left to arrive on its own,
 * it lands in the next test, and a router on the browser's history follows it to a stale entry
 * and leaves the Budget. Under load that is a test that waits its whole timeout for a card.
 */
export async function settleSheetHistory(): Promise<void> {
    cleanup();
    await waitFor(() => {
        if (sheetEntriesOpen() !== 0) throw new Error('a sheet entry is still on the history');
    });
    // The handlers the pop ran (the router's among them) finish in a task of their own.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Holds the clock on Dec 25, 2026 (the Date alone, so promises and timers run). */
export function installBudgetHarness(): void {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 11, 25, 12, 0, 0));
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(async () => {
        await settleSheetHistory();
        window.localStorage.removeItem('coffer.layout');
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
}

/** One category's row. */
export const row = (categoryId: string, name: string, over: Partial<BudgetCategoryRow> = {}): BudgetCategoryRow => ({
    categoryId, name, parentId: null, actual: 100, typical: 100, target: null, targetCurrencyCode: null,
    mark: 100, targetVersion: 0, ...over,
});

/** A row with a target a person typed, at a version. */
export const stored = (
    categoryId: string, name: string, amount: number, version: number, over: Partial<BudgetCategoryRow> = {},
): BudgetCategoryRow => row(categoryId, name, {
    target: amount, targetCurrencyCode: 'USD', mark: amount, targetVersion: version, ...over,
});

/** Food (over its mark, a parent holding a typed child), Home (collapsed, under), Health, Uncategorized. */
export const LADDER: BudgetCategoryRow[] = [
    row('food', 'Food', { actual: 666.66, typical: 555.55, mark: 555.55 }),
    stored('groceries', 'Groceries', 333.33, 3, { parentId: 'food', actual: 444.44, typical: 300 }),
    row('dining', 'Dining', { parentId: 'food', actual: 222.22, typical: 222.22, mark: 222.22 }),
    row('home', 'Home', { actual: 333.33, typical: 1555.56, mark: 1555.56 }),
    row('rent', 'Rent', { parentId: 'home', actual: 222.22, typical: 1111.11, mark: 1111.11 }),
    row('utilities', 'Utilities', { parentId: 'home', actual: 111.11, typical: 444.45, mark: 444.45 }),
    row('health', 'Health', { actual: 123.45, typical: 111.11, mark: 111.11 }),
    row('uncat', 'Uncategorized', { actual: 111.12, typical: null, mark: null }),
];

/** The ledger's accounts: one bank account and the ladder's categories, Uncategorized the system one. */
export const ACCOUNTS = [
    account({ id: CHECKING, name: 'Checking A', accountType: 'bank' }),
    ...LADDER.map((r) => account({
        id: r.categoryId, name: r.name, accountType: 'category', parentId: r.parentId,
        categoryKind: 'expense', isSystem: r.categoryId === 'uncat',
    })),
];

/** The month the ladder is the answer for, with enough daily cells for a chart. */
export function monthOf(rows: BudgetCategoryRow[], over: Partial<BudgetProgress> = {}): BudgetProgress {
    const actualTotal = rows.filter((r) => r.parentId === null).reduce((sum, r) => sum + (r.actual ?? 0), 0);
    return budget({
        month: '2026-12', rows, actualTotal, typicalTotal: 2222.22, elapsedDays: 25, daysInMonth: 31,
        dailyActual: [{ categoryId: 'food', day: 3, amount: 123.45 }, { categoryId: 'food', day: 20, amount: 543.21 }],
        dailyNormal: [{ categoryId: 'food', day: 3, amount: 100 }, { categoryId: 'food', day: 20, amount: 400 }],
        ...over,
    });
}

/** A transaction line behind a row. */
export const line = (legId: string, over: Partial<BudgetTransactionLine> = {}): BudgetTransactionLine => ({
    headerId: `hdr-${legId}`, postedAt: '2026-12-23T00:00:00Z', payee: 'Payee 1', accountId: 'acct-a',
    accountName: 'Checking A', counterpartyAccountId: null, counterpartyAccountName: null, amount: 12.34, memo: null,
    status: null, legId, currencyCode: 'USD', ...over,
});

export interface Served {
    /** The month's rows, or a function of the requested month. */
    month?: BudgetProgress | ((monthKey: string) => BudgetProgress);
    /** What each category's transactions read. */
    transactions?: (categoryId: string) => { lines: BudgetTransactionLine[]; hasMore?: boolean };
}

/** Answers every read the Budget makes. */
export function serve(f: HomeFixture & Served = {}): FetchStub {
    const stub = homeStub({ accounts: ACCOUNTS, ...f });
    stub.on('GET', PROGRESS, (c: StubbedCall) => {
        const monthKey = c.search.get('month') ?? '2026-12';
        const answer = typeof f.month === 'function' ? f.month(monthKey) : f.month ?? monthOf(LADDER);
        return { ...answer, month: monthKey };
    });
    stub.on('GET', TRANSACTIONS, (c: StubbedCall) => {
        const none = (): { lines: BudgetTransactionLine[]; hasMore?: boolean } => ({ lines: [] });
        const page = (f.transactions ?? none)(c.search.get('categoryId') ?? '');
        return { lines: page.lines, limit: 200, offset: 0, hasMore: page.hasMore ?? false };
    });
    return stub;
}

export interface RenderOptions {
    search?: string;
    /** The browser's own history, for a test that counts the entries a sheet leaves behind. */
    browserHistory?: boolean;
    /** The dispatcher instead of one drawing. */
    dispatcher?: boolean;
}

/** The Budget at `/ledgers/:ledgerId/budget`: the desktop page, the phone page or the dispatcher. */
export function renderBudget(layout: Layout, options: RenderOptions = {}) {
    window.localStorage.setItem('coffer.layout', layout);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const component = options.dispatcher === true ? BudgetRouter : layout === 'phone' ? BudgetPhone : BudgetPage;
    const budgetRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/budget',
        component,
        validateSearch: (search: Record<string, unknown>): { month?: string } =>
            typeof search.month === 'string' && /^\d{4}-\d{2}$/.test(search.month) ? { month: search.month } : {},
    });
    const others = ['/', '/ledgers/$ledgerId', '/ledgers/$ledgerId/accounts/$accountId', '/ledgers/$ledgerId/settings', '/system']
        .map((path) => createRoute({
            getParentRoute: () => root,
            path,
            component: () => createElement('h1', null, `Elsewhere ${path}`),
        }));
    const initial = `/ledgers/${LEDGER}/budget${options.search ?? ''}`;
    if (options.browserHistory === true) window.history.replaceState(null, '', initial);
    const history = options.browserHistory === true
        ? createBrowserHistory()
        : createMemoryHistory({ initialEntries: [initial] });
    const router = createRouter({
        routeTree: root.addChildren([budgetRoute, ...others]),
        history,
        context: { queryClient },
    });
    render(createElement(
        QueryClientProvider,
        { client: queryClient },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        createElement(RouterProvider, { router: router as any }),
    ));
    return { queryClient, router, history };
}
