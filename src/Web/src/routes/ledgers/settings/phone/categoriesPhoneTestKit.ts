import { createElement } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { AccountSummary, CategoryNode } from '@/lib/types';

import { PhoneStructureFrame } from '../../structure/phone/PhoneStructureFrame';
import { CategoriesTab } from '../../structure/CategoriesTab';
import { LEDGER_ID } from '../../structure/structureTestFixtures';
import { CategoriesPhone } from './CategoriesPhone';

/**
 * What the phone Categories tab's tests share: one synthetic ledger (Ledger A) with a small tree of
 * categories (Income, Expense with sub-categories, an Adjustment and a system category), the
 * server mocked at `fetch`, and a router mounting either the desktop tab or the phone tab inside
 * its frame. A test file calls `installCategoriesHarness()` once at its top. Every name and figure
 * is synthetic.
 *
 * A `.ts` module, not a `.tsx` one: it exports no component, and the elements it renders are made
 * with `createElement`, so the fast-refresh rule has nothing to object to.
 */

export { LEDGER_ID };

export type Role = 'owner' | 'editor' | 'viewer';
export type Layout = 'desktop' | 'phone';

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** Registers a fresh stub per test and takes it down after, with the browser's storage emptied. */
export function installCategoriesHarness(): void {
    beforeEach(() => {
        window.localStorage.clear();
        stub = stubFetch();
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        window.localStorage.clear();
    });
}

export const node = (id: string, name: string, over: Partial<CategoryNode> = {}): CategoryNode => ({
    id, name, parentId: null, isSystem: false, isActive: true, categoryKind: 'expense', version: 3,
    transactionCount: 2, childCount: 0, total: 12.34, ...over,
} as CategoryNode);

const asAccount = (c: CategoryNode): AccountSummary => ({
    id: c.id, ledgerId: LEDGER_ID, parentId: c.parentId, name: c.name, accountType: 'category',
    categoryKind: c.categoryKind, currencyCode: 'USD', isActive: c.isActive, isSystem: c.isSystem,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false,
    institutionName: null, version: c.version,
} as AccountSummary);

const bank = (id: string, name: string, currencyCode: string): AccountSummary => ({
    id, ledgerId: LEDGER_ID, parentId: null, name, accountType: 'bank', categoryKind: null, currencyCode,
    isActive: true, isSystem: false, version: 1, feedConnectionId: null, needsReviewCount: 0,
    holdingsAccountId: null, isTradeCommission: false, institutionName: null,
} as AccountSummary);

/**
 * The sample tree. Income: Salary A and Bonus A. Expense: Food (with Groceries and Dining, whose total
 * needs a missing rate) and Home (with Rent and an inactive Utilities). Adjustment: Revaluation A. And
 * the system category Uncategorized. Income totals are stored negative, as the server sends them.
 */
export const SAMPLE: CategoryNode[] = [
    node('i1', 'Salary A', { categoryKind: 'income', total: -2345.67, transactionCount: 4 }),
    node('i2', 'Bonus A', { categoryKind: 'income', total: -100, transactionCount: 1 }),
    node('e1', 'Food', { childCount: 2, total: 12.34, transactionCount: 2 }),
    node('e2', 'Groceries', { parentId: 'e1', total: 1234.56, transactionCount: 14 }),
    node('e3', 'Dining', {
        parentId: 'e1', total: null, transactionCount: 6,
        rateUnavailable: [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-12-24', reason: 'rate_unavailable' }],
    } as Partial<CategoryNode>),
    node('e4', 'Home', { childCount: 2, total: 111.11, transactionCount: 1 }),
    node('e5', 'Rent', { parentId: 'e4', total: 2345.67, transactionCount: 12 }),
    node('e6', 'Utilities', { parentId: 'e4', isActive: false, total: 1111.11, transactionCount: 12 }),
    node('e7', 'Uncategorized', { isSystem: true, total: 0, transactionCount: 3 }),
    node('a1', 'Revaluation A', { categoryKind: 'adjustment', total: 50, transactionCount: 0 }),
];

export const ROUTES = {
    categories: /\/categories$/,
    accounts: /\/accounts$/,
    tags: /\/tags$/,
    rename: (id: string) => new RegExp(`/accounts/${id}$`),
    active: (id: string) => new RegExp(`/accounts/${id}/active$`),
    parent: (id: string) => new RegExp(`/categories/${id}/parent$`),
    merge: (id: string) => new RegExp(`/categories/${id}/merge$`),
    remove: (id: string) => new RegExp(`/categories/${id}$`),
} as const;

export interface Served {
    stub: FetchStub;
    /** The categories the server holds now; a test may replace the array to change what the next read answers. */
    state: { nodes: CategoryNode[] };
}

/** Answers every read the Categories tab, its frame and the rail make, from `state.nodes`. */
export function serve({
    role = 'owner', nodes = SAMPLE, currency = 'USD', otherCurrency = 'EUR',
}: {
    role?: Role;
    nodes?: CategoryNode[];
    currency?: string;
    /** An account in this currency is given the ledger, so the conversion note has something to say. */
    otherCurrency?: string | null;
} = {}): Served {
    const state = { nodes };
    const accountsOf = (includeInactive: boolean) => [
        ...(otherCurrency === null ? [] : [bank('b1', 'Savings E', otherCurrency)]),
        ...state.nodes.filter((c) => includeInactive || c.isActive).map(asAccount),
    ];
    stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: currency }])
        .on('GET', ROUTES.categories, ({ search }: StubbedCall) => ({
            categories: search.get('includeInactive') === 'true' ? state.nodes : state.nodes.filter((c) => c.isActive),
            currencyCode: currency,
        }))
        .on('GET', ROUTES.accounts, ({ search }: StubbedCall) => accountsOf(search.get('includeInactive') === 'true'))
        .on('GET', ROUTES.tags, [
            { id: 't0', ledgerId: LEDGER_ID, name: 'Tag 1', color: null, version: 1 },
        ]);
    return { stub, state };
}

export interface Rendered {
    queryClient: QueryClient;
}

/** The Categories tab at `/ledgers/:ledgerId/categories`: the desktop tab alone, or the phone tab in its frame. */
export function renderCategories(layout: Layout): Rendered {
    window.localStorage.setItem('coffer.layout', layout);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute();
    const page = layout === 'phone'
        ? () => createElement(PhoneStructureFrame, { active: 'categories', children: createElement(CategoriesPhone) })
        : CategoriesTab;
    const marker = (path: string, text: string) =>
        createRoute({ getParentRoute: () => root, path, component: () => createElement('div', null, text) });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/categories', component: page }),
            marker('/ledgers/$ledgerId/accounts/$accountId', 'register page'),
            marker('/ledgers/$ledgerId/accounts', 'accounts page'),
            marker('/ledgers/$ledgerId/tags', 'tags page'),
            marker('/ledgers/$ledgerId/settings', 'settings page'),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/categories`] }),
        context: { queryClient },
    });
    render(
        createElement(
            QueryClientProvider,
            { client: queryClient },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            createElement(RouterProvider, { router: router as any }),
        ),
    );
    return { queryClient };
}

/** The storage key of a kind's section, as the desktop writes it. */
export const sectionKey = (kind: string): string => `coffer.categories.${LEDGER_ID}.${kind}.expanded`;

/** Opens the sections as a reader who has opened them before has them. */
export function openSections(...kinds: string[]): void {
    for (const kind of kinds) window.localStorage.setItem(sectionKey(kind), 'true');
}

/** The phone page once its title and a section heading (Income, unless said) have arrived. */
export async function settledPhone(section = 'Income'): Promise<void> {
    await screen.findByRole('heading', { level: 1, name: 'Structure' });
    await screen.findByRole('button', { name: new RegExp(`^${section}`) });
}
