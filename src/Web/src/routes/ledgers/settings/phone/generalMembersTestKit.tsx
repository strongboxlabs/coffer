import { afterEach, beforeEach, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { ShellRemount } from '@/components/ShellRemount';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { LedgerMember } from '@/lib/api';
import { LAYOUT_STORAGE_KEY } from '@/lib/layoutMode';
import type { LedgerConsistencyReport } from '@/lib/types';

import { GeneralPanel } from '../GeneralPanel';
import { MembersPanel } from '../MembersPanel';
import { coerceSettingsTab } from '../settingsTabs';
import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { GeneralPhone } from './GeneralPhone';
import { MembersPhone } from './MembersPhone';

/**
 * What the Settings General and Members phone tests share: one synthetic ledger (Ledger A), the reads
 * both drawings make, and a router that mounts either the desktop panel or the phone section at the
 * ledger's Settings address with the route's own search rule, mocked at `fetch`. A test file calls
 * `installHarness()` once at its top. Functions and constants only; every name and figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
export const SETTINGS_PATH = `/ledgers/${LEDGER_ID}/settings`;
export const LEDGER_URL = `/api/ledgers/${LEDGER_ID}`;

export type Role = 'owner' | 'editor' | 'viewer';
export type Layout = 'desktop' | 'phone';

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** Registers a fresh stub per test and takes it down after, with the layout preference. */
export function installHarness(): void {
    beforeEach(() => {
        stub = stubFetch();
        window.scrollTo = vi.fn();
    });
    afterEach(async () => {
        window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
        vi.unstubAllGlobals();
        // A closed sheet gives its history entry back a moment later.
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
        window.history.replaceState(null, '', '/');
    });
}

export const ME = { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false };

export const member = (userId: string, displayName: string, role: string, username: string | null): LedgerMember =>
    ({ userId, displayName, role, username });

/** Three members, one of each role: the reader (User A) is the only owner. */
export const MEMBERS: LedgerMember[] = [
    member('u1', 'User A', 'owner', 'user-a'),
    member('u2', 'User B', 'editor', 'user-b'),
    member('u3', 'User C', 'viewer', 'user-c'),
];

export const projection = (name: string, over: Record<string, unknown> = {}) => ({
    projection: name, healthy: true, checked: 12, mismatchedCount: 0, mismatches: [], ...over,
});

/** A report with every projection healthy. */
export const CLEAN: LedgerConsistencyReport = {
    healthy: true,
    projections: [projection('balances'), projection('holdings'), projection('realized_gains')],
    unbackedPrices: [],
    oversold: [],
} as unknown as LedgerConsistencyReport;

/** A report with one projection out of step, 3 of 12, and the oversold finding. */
export const DRIFT: LedgerConsistencyReport = {
    healthy: false,
    projections: [
        projection('balances'),
        projection('realized_gains', {
            healthy: false,
            mismatchedCount: 3,
            mismatches: [
                { scope: 'Brokerage A / Fund A', field: 'realized_gain', stored: 10, expected: 12, diff: 2, accountId: 'a1', headerId: 'h1', securityId: 's1' },
                { scope: 'Brokerage A / Fund B', field: 'realized_gain', stored: 1, expected: 3, diff: 2, securityId: 's2' },
                { scope: 'Brokerage B / Fund A', field: 'realized_gain', stored: 5, expected: 7, diff: 2, securityId: 's1' },
            ],
        }),
    ],
    unbackedPrices: [],
    oversold: [{ account: 'Brokerage A', accountId: 'a1', security: 'Fund A', securityId: 's1', sharesShort: 12.3456 }],
} as unknown as LedgerConsistencyReport;

/** Answers every read the General and Members sections make, for a reader of this role. */
export function serve({
    role = 'owner',
    members = MEMBERS,
    events = [],
    reportingCurrency = 'USD',
}: {
    role?: Role;
    members?: LedgerMember[];
    events?: Array<Record<string, unknown>>;
    reportingCurrency?: string;
} = {}): FetchStub {
    return stub
        .on('GET', /^\/api\/ledgers$/, () => [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: reportingCurrency }])
        .on('GET', /^\/api\/auth\/me$/, ME)
        .on('GET', /\/notifications\/events$/, events)
        .on('GET', /\/members$/, members)
        .on('GET', /\/invites$/, []);
}

export function driftEvent(resolvedAt: string | null = null) {
    return {
        id: 'evt-1',
        occurredAt: '2026-09-26T04:00:00Z',
        severity: 'warning',
        topic: 'consistency',
        eventKey: 'consistency.drift',
        summary: 'realized_gains: 3 of 12 disagree with the transactions.',
        resolvedAt,
    };
}

type Section = 'general' | 'members';

function sectionOf(section: Section, layout: Layout) {
    if (section === 'general') {
        return layout === 'phone'
            ? () => <PhoneFieldScope><GeneralPhone /></PhoneFieldScope>
            : () => <GeneralPanel ledgerId={LEDGER_ID} />;
    }
    return layout === 'phone'
        ? () => <PhoneFieldScope><MembersPhone /></PhoneFieldScope>
        : () => <MembersPanel ledgerId={LEDGER_ID} />;
}

/**
 * One Settings section at the ledger's Settings address, drawn by the desktop panel or the phone
 * section. The route keeps `tab` and `check` as the app's own route does (`router.ts`), and the shell
 * is the app's (`ShellRemount`), which leaving a deleted ledger needs. `at` is the address search, as
 * `?check=true`.
 */
export function renderSection(
    layout: Layout,
    section: Section,
    { at = '' }: { at?: string } = {},
) {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, layout);
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 30_000 }, mutations: { retry: false } },
    });
    const root = createRootRoute({ component: () => <ShellRemount><Outlet /></ShellRemount> });
    const settings = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/settings',
        validateSearch: (search: Record<string, unknown>): { tab?: string; check?: true } => ({
            ...(search.tab === undefined ? {} : { tab: coerceSettingsTab(search.tab) }),
            ...(search.check === true || search.check === '1' ? { check: true as const } : {}),
        }),
        component: sectionOf(section, layout),
    });
    const marker = (path: string, text: string) =>
        createRoute({ getParentRoute: () => root, path, component: () => <main>{text}</main> });
    const router = createRouter({
        routeTree: root.addChildren([
            settings,
            marker('/', 'ledger list'),
            marker('/ledgers/$ledgerId/accounts/$accountId', 'register page'),
            marker('/ledgers/$ledgerId/accounts', 'accounts page'),
            marker('/ledgers/$ledgerId/securities/$securityId', 'security page'),
        ]),
        history: createMemoryHistory({ initialEntries: [`${SETTINGS_PATH}${at}`] }),
        context: { queryClient },
    });
    const rendered = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { ...rendered, queryClient, router };
}

/** The address the router is at now, as `/ledgers/<id>/settings?tab=general`. */
export function here(router: { state: { location: { pathname: string; searchStr: string } } }): string {
    return `${router.state.location.pathname}${router.state.location.searchStr}`;
}
