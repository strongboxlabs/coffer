import { afterEach, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    type AnyRoute,
    Outlet,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY } from '@/lib/layoutMode';
import type { TagDto, TagTransactionLine, TagTransactionPage } from '@/lib/types';

import { PhoneStructureFrame } from '../../structure/phone/PhoneStructureFrame';
import { TagPagePhone } from '../../structure/phone/TagPagePhone';
import { StructureLayout } from '../../structure/StructureLayout';
import { TaggedTransactionsPage } from '../../structure/TaggedTransactionsPage';
import { TagsTab } from '../../structure/TagsTab';
import { TagsPhone } from './TagsPhone';

/**
 * What the phone Tags tab's and tag page's tests share: one synthetic ledger (Ledger A), tags and lines
 * to give it, and a router mounting either the desktop drawing or the phone drawing (the tab inside its
 * frame), mocked at `fetch`. A test file calls `installTagsHarness()` once at its top. Every name and
 * figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
export const TAG_ID = 't1';

export type Role = 'owner' | 'editor' | 'viewer';
export type Layout = 'desktop' | 'phone';

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** Registers a fresh stub per test and takes it down after, with the layout preference. */
export function installTagsHarness(): void {
    beforeEach(() => {
        stub = stubFetch();
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(() => {
        window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
        vi.unstubAllGlobals();
    });
}

export const tag = (id: string, over: Partial<TagDto> = {}): TagDto => ({
    id, name: `Tag ${id.toUpperCase()}`, color: null, version: 2, usageCount: 0, transactionCount: 0, ...over,
});

/** Tags in a spread of states: coloured, grey, one transaction, none, and two unused. */
export const SAMPLE_TAGS: TagDto[] = [
    tag('t1', { name: 'household', color: '#14b8a6', usageCount: 16, transactionCount: 14 }),
    tag('t2', { name: 'weekly', color: '#64748b', usageCount: 7, transactionCount: 6 }),
    tag('t3', { name: 'gifts', usageCount: 1, transactionCount: 1 }),
    tag('t4', { name: 'one-off' }),
    tag('t5', { name: 'travel', color: '#ec4899' }),
];

export const line = (id: string, over: Partial<TagTransactionLine> = {}): TagTransactionLine => ({
    headerId: `h${id}`, postedAt: '2026-12-22T00:00:00Z', payee: `Payee ${id}`, accountId: 'a1',
    accountName: 'Checking A', counterpartyAccountId: 'c1', counterpartyAccountName: 'Food/Groceries',
    amount: -123.45, memo: null, status: 'cleared', transactionMemo: null, tags: ['household'],
    legId: `leg-${id}`, currencyCode: 'USD', ...over,
});

export const page = (lines: TagTransactionLine[], over: Partial<TagTransactionPage> = {}): TagTransactionPage => ({
    lines, limit: 50, offset: 0, hasMore: false, ...over,
});

export const ROUTES = {
    ledgers: /^\/api\/ledgers$/,
    tags: /\/tags$/,
    tag: /\/tags\/[^/]+$/,
    tagMerge: /\/tags\/[^/]+\/merge$/,
    tagUnused: /\/tags\/unused$/,
    tagLines: /\/tags\/[^/]+\/transactions$/,
    accounts: /\/accounts$/,
    overview: /\/overview$/,
} as const;

/** Answers every read the Tags tab, the tag page and the Structure frame make. */
export function serveTags({
    role = 'owner', tags = SAMPLE_TAGS, lines = [line('1')], accounts = [],
}: {
    role?: Role;
    tags?: TagDto[];
    lines?: TagTransactionLine[];
    accounts?: Array<Record<string, unknown>>;
} = {}): FetchStub {
    return stub
        .on('GET', ROUTES.ledgers, [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', ROUTES.tags, tags)
        .on('GET', ROUTES.accounts, accounts)
        .on('GET', ROUTES.overview, { currencyCode: 'USD', accountGroups: [] })
        .on('GET', ROUTES.tagLines, page(lines));
}

/** A refusal the tag endpoints answer: a name another tag has. */
export const nameExists = () => problem(422, 'A tag with that name exists.', 'tag-name-exists');

export const account = (id: string, name: string, accountType = 'bank') => ({
    id, ledgerId: LEDGER_ID, parentId: null, name, accountType, categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, version: 1, feedConnectionId: null, needsReviewCount: 0,
    holdingsAccountId: null, isTradeCommission: false, institutionName: null,
});

function newClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

function markers(root: AnyRoute, skip: string[]) {
    const marker = (path: string, text: string) =>
        createRoute({ getParentRoute: () => root, path, component: () => <div>{text}</div> });
    return [
        ['/ledgers/$ledgerId/accounts/$accountId', 'register page'],
        ['/ledgers/$ledgerId/accounts', 'accounts page'],
        ['/ledgers/$ledgerId/categories', 'categories page'],
        ['/ledgers/$ledgerId/tags', 'tags page'],
        ['/ledgers/$ledgerId/tags/$tagId', 'tag page'],
    ].filter(([path]) => !skip.includes(path!)).map(([path, text]) => marker(path!, text!));
}

/**
 * The Tags tab at `/ledgers/:ledgerId/tags`: the desktop tab inside its layout, or the phone tab in its
 * frame, with markers at the places a tag, an account and the other tabs lead to.
 */
export function renderTags(layout: Layout): { queryClient: QueryClient } {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
    const queryClient = newClient();
    const root = createRootRoute();
    const structure = createRoute({
        getParentRoute: () => root, id: '_structure',
        component: layout === 'phone'
            ? () => <PhoneStructureFrame active="tags"><Outlet /></PhoneStructureFrame>
            : StructureLayout,
    });
    const tags = createRoute({
        getParentRoute: () => structure, path: '/ledgers/$ledgerId/tags',
        component: layout === 'phone' ? TagsPhone : TagsTab,
    });
    const router = createRouter({
        routeTree: root.addChildren([
            structure.addChildren([tags]),
            ...markers(root, ['/ledgers/$ledgerId/tags']),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/tags`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { queryClient };
}

/** A tag's page at `/ledgers/:ledgerId/tags/:tagId`, drawn by either layout. */
export function renderTagPage(layout: Layout, { tagId = TAG_ID }: { tagId?: string } = {}): { queryClient: QueryClient } {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
    const queryClient = newClient();
    const root = createRootRoute();
    const tagPage = createRoute({
        getParentRoute: () => root, path: '/ledgers/$ledgerId/tags/$tagId',
        component: layout === 'phone' ? TagPagePhone : TaggedTransactionsPage,
    });
    const router = createRouter({
        routeTree: root.addChildren([tagPage, ...markers(root, ['/ledgers/$ledgerId/tags/$tagId'])]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/tags/${tagId}`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { queryClient };
}

