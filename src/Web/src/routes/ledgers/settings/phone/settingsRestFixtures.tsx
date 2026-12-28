import { afterEach, beforeEach, expect, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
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

import { ShellRemount } from '@/components/ShellRemount';
import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY } from '@/lib/layoutMode';
import type {
    CsvMapping, FeedConnectionAccountDto, FeedConnectionSummary, LedgerNotificationSettings, LedgerOperationSummary,
    NotificationProvider, NotificationSubscriber, SyncAllResultDto, SyncResultDto, SyncRunDetail, SystemEvent,
} from '@/lib/types';

import { ActivityPanel } from '../ActivityPanel';
import { FeedConnectionsPanel } from '../FeedConnectionsPanel';
import { ImportLayoutsPanel } from '../ImportLayoutsPanel';
import { NotificationsPanel } from '../NotificationsPanel';
import { SettingsRouter } from '../SettingsRouter';
import { coerceSettingsTab } from '../settingsTabs';
import { ActivityPhone } from './ActivityPhone';
import { BankFeedsPhone } from './BankFeedsPhone';
import { ImportLayoutsPhone } from './ImportLayoutsPhone';
import { NotificationsPhone } from './NotificationsPhone';

/**
 * What the Settings tests of Bank feeds, Notifications, Activity, Import layouts and the registry share:
 * one synthetic ledger (Ledger A), the records to give it, one answer for every read and write those
 * sections make, mocked at `fetch`, and routers mounting either the desktop panel or the phone section
 * (`renderSection`), or the Settings page the app's route draws (`renderSettings`). A test file calls
 * `installRestHarness()` once at its top. Every name and figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-0000000000c1';
export const SETTINGS_PATH = `/ledgers/${LEDGER_ID}/settings`;

export type Role = 'owner' | 'editor' | 'viewer';
export type Layout = 'desktop' | 'phone';
export type Section = 'feeds' | 'notifications' | 'activity' | 'layouts';

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** A fresh stub per test, taken down after it with the layout preference. */
export function installRestHarness(): void {
    beforeEach(() => {
        stub = stubFetch();
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(async () => {
        window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
        vi.unstubAllGlobals();
        // A closed sheet gives its history entry back a moment later.
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
        window.history.replaceState(null, '', '/');
    });
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

// ---- Bank feeds -----------------------------------------------------------------------------------

export const CONNECTION: FeedConnectionSummary = {
    id: 'conn-1', ledgerId: LEDGER_ID, provider: 'simplefin', institutionName: 'Bank feed A',
    status: 'active', lastSyncedAt: hoursAgo(3), createdAt: '2026-10-01T00:00:00Z',
};

export const SECOND_CONNECTION: FeedConnectionSummary = {
    ...CONNECTION, id: 'conn-2', institutionName: 'Bank feed B', status: 'needs_reauth', lastSyncedAt: null,
};

/** Three feed accounts: one mapped with a sync-from day, one mapped on the full window, one not mapped. */
export const FEED_ACCOUNTS: FeedConnectionAccountDto[] = [
    {
        simpleFinAccountId: 'fa-1', name: 'Feed account 1', orgName: 'Institution A', currency: 'USD', balance: null,
        lastSeenAt: hoursAgo(3), boundLedgerAccountId: 'acct-1', boundLedgerAccountName: 'Checking A',
        boundLedgerAccountSyncFrom: '2026-11-01T00:00:00Z',
    },
    {
        simpleFinAccountId: 'fa-2', name: 'Feed account 2', orgName: 'Institution A', currency: 'USD', balance: null,
        lastSeenAt: hoursAgo(3), boundLedgerAccountId: 'acct-2', boundLedgerAccountName: 'Card B',
        boundLedgerAccountSyncFrom: null,
    },
    {
        simpleFinAccountId: 'fa-3', name: 'Feed account 3', orgName: 'Institution A', currency: 'USD', balance: null,
        lastSeenAt: hoursAgo(24 * 10), boundLedgerAccountId: null, boundLedgerAccountName: null,
        boundLedgerAccountSyncFrom: null,
    },
];

export const SYNC_RESULT: SyncResultDto = {
    accountsDiscovered: 3, transactionsForReview: 4, transactionsStillPending: 2, alreadyKnown: 12,
    connectionStatus: 'active', errors: [],
};

export const SYNC_ALL_RESULT: SyncAllResultDto = {
    connections: [{ connectionId: 'conn-1', result: SYNC_RESULT, failureCode: null }],
    hadAnyFailure: false,
};

// ---- Notifications --------------------------------------------------------------------------------

export const MESSAGE: NotificationProvider = {
    subscriberKey: 'webhook', displayName: 'Message provider A', detectsAbsence: false, monitors: [],
};
export const HEARTBEAT: NotificationProvider = {
    subscriberKey: 'heartbeat', displayName: 'Heartbeat provider A', detectsAbsence: true,
    monitors: ['snapshot', 'quote-refresh'],
};

export const target = (id: string, over: Partial<NotificationSubscriber> = {}): NotificationSubscriber => ({
    id, subscriberKey: 'webhook', displayName: `Message target ${id}`, isEnabled: true, minSeverity: 'warning',
    topics: null, lastSuccessAt: null, lastFailureAt: null, lastError: null, consecutiveFailures: 0, monitors: null,
    ...over,
});

export const NOTIFICATION_SETTINGS: LedgerNotificationSettings = {
    subscribers: [target('t1')],
    monitorCoverage: { 'quote-refresh': false, snapshot: true },
    monitorsWatchingNothing: [],
};

export const problemEvent = (id: string, over: Partial<SystemEvent> = {}): SystemEvent => ({
    id, occurredAt: '2026-12-24T19:00:00Z', severity: 'warning', topic: 'consistency',
    eventKey: 'consistency.drift', summary: `Drift ${id}.`, resolvedAt: null, ...over,
});

// ---- Activity -------------------------------------------------------------------------------------

export const run = (id: string, over: Partial<LedgerOperationSummary> = {}): LedgerOperationSummary => ({
    id, family: 'ingest', providerKey: 'simplefin', triggeredVia: 'scheduled', status: 'completed',
    startedAt: hoursAgo(3), completedAt: hoursAgo(3), triggeredByUserId: null,
    details: { txns_inserted: 4, txns_already_known: 12 }, errorCount: 0, feedConnectionId: 'conn-1', ...over,
});

/** A clean feed sync, and a partial quote refresh with one error (the only one with detail behind it). */
export const RUNS: LedgerOperationSummary[] = [
    run('run-ok'),
    run('run-err', {
        family: 'quote', providerKey: 'quote-refresh', status: 'partial', errorCount: 1,
        details: { prices_inserted: 12 }, feedConnectionId: null,
    }),
];

export const RUN_DETAIL: SyncRunDetail = {
    summary: {
        id: 'run-err', feedConnectionId: null, status: 'partial', txnsFetched: 0, txnsInserted: 0, txnsPromoted: 0,
        txnsAlreadyKnown: 0, txnsStillPending: 0, errorMessage: null, startedAt: hoursAgo(5), completedAt: hoursAgo(5),
        triggeredByUserId: null, errorCount: 1, promotionCount: 0,
    },
    errors: [{
        code: 'ticker-not-resolved', message: 'no symbol found', simpleFinConnectionId: null,
        simpleFinAccountId: null, providerKey: 'yahoo', accountLabel: 'Fund B',
    }],
    promotions: [],
};

// ---- Import layouts -------------------------------------------------------------------------------

export const YAML_A = 'name: Layout A\n# the wizard wrote this\ncolumns:\n  date: 1\n  amount: 2\n';

export const layout = (id: string, name: string, over: Partial<CsvMapping> = {}): CsvMapping => ({
    id, name, definitionYaml: YAML_A.replace('Layout A', name), schemaVersion: 1,
    createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-12-10T12:00:00Z', ...over,
});

export const LAYOUTS: CsvMapping[] = [layout('l1', 'Layout A'), layout('l2', 'Layout B', { updatedAt: '2026-11-02T12:00:00Z' })];

// ---- The server -----------------------------------------------------------------------------------

const ledgerPath = String.raw`^/api/ledgers/${LEDGER_ID}`;
export const ROUTES = {
    ledgers: /^\/api\/ledgers$/,
    attention: /^\/api\/ledgers\/attention$/,
    me: /^\/api\/auth\/me$/,
    connections: new RegExp(`${ledgerPath}/feed-connections$`),
    connection: new RegExp(`${ledgerPath}/feed-connections/[^/]+$`),
    feedAccounts: new RegExp(`${ledgerPath}/feed-connections/[^/]+/accounts$`),
    sync: new RegExp(`${ledgerPath}/feed-connections/[^/]+/sync$`),
    syncAll: new RegExp(`${ledgerPath}/sync-all$`),
    accounts: new RegExp(`${ledgerPath}/accounts$`),
    schedule: new RegExp(`${ledgerPath}/schedules/[^/]+$`),
    notifications: new RegExp(`${ledgerPath}/notifications$`),
    providers: new RegExp(`${ledgerPath}/notifications/providers$`),
    events: new RegExp(`${ledgerPath}/notifications/events$`),
    subscribers: new RegExp(`${ledgerPath}/notifications/subscribers$`),
    subscriber: new RegExp(`${ledgerPath}/notifications/subscribers/[^/]+$`),
    operations: new RegExp(`${ledgerPath}/ledger-operations$`),
    runDetail: new RegExp(`${ledgerPath}/sync-runs/[^/]+$`),
    layouts: new RegExp(`${ledgerPath}/csv-mappings$`),
    layoutOne: new RegExp(`${ledgerPath}/csv-mappings/[^/]+$`),
    members: new RegExp(`${ledgerPath}/members$`),
    invites: new RegExp(`${ledgerPath}/invites$`),
    consistency: new RegExp(`${ledgerPath}/balances/consistency$`),
} as const;

export interface Served {
    role?: Role;
    connections?: FeedConnectionSummary[];
    feedAccounts?: FeedConnectionAccountDto[];
    notifications?: LedgerNotificationSettings;
    providers?: NotificationProvider[];
    events?: SystemEvent[];
    runs?: LedgerOperationSummary[];
    layouts?: CsvMapping[];
    attention?: Array<Record<string, unknown>>;
}

/** Answers every read the four sections and the registry make, and the writes with the shape the server answers. */
export function serveRest({
    role = 'owner', connections = [CONNECTION], feedAccounts = FEED_ACCOUNTS,
    notifications = NOTIFICATION_SETTINGS, providers = [MESSAGE, HEARTBEAT], events = [],
    runs = RUNS, layouts = LAYOUTS, attention = [],
}: Served = {}): FetchStub {
    // A rename is read back by the list the next time it is fetched, as the server would answer it.
    const live = connections.map((c) => ({ ...c }));
    return stub
        .on('GET', ROUTES.ledgers, [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', ROUTES.attention, attention)
        .on('GET', ROUTES.me, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false })
        .on('GET', ROUTES.connections, () => live)
        .on('PATCH', ROUTES.connection, (call: StubbedCall) => {
            live[0]!.institutionName = (call.body as { name: string }).name;
            return live[0]!;
        })
        .on('DELETE', ROUTES.connection, undefined)
        .on('GET', ROUTES.feedAccounts, feedAccounts)
        .on('POST', ROUTES.sync, SYNC_RESULT)
        .on('POST', ROUTES.syncAll, SYNC_ALL_RESULT)
        .on('GET', ROUTES.accounts, [])
        .on('GET', ROUTES.schedule, (call: StubbedCall) => schedule(call.path, false))
        .on('PUT', ROUTES.schedule, (call: StubbedCall) => schedule(call.path, true, call.body as Record<string, unknown>))
        .on('GET', ROUTES.notifications, notifications)
        .on('GET', ROUTES.providers, providers)
        .on('GET', ROUTES.events, events)
        .on('POST', ROUTES.subscribers, undefined)
        .on('DELETE', ROUTES.subscriber, undefined)
        .on('GET', ROUTES.operations, runs)
        .on('GET', ROUTES.runDetail, RUN_DETAIL)
        .on('GET', ROUTES.layouts, layouts)
        .on('PUT', ROUTES.layoutOne, (call: StubbedCall) => ({ ...layouts[0]!, name: (call.body as { name: string }).name }))
        .on('DELETE', ROUTES.layoutOne, undefined)
        .on('GET', ROUTES.members, [{ userId: 'u1', displayName: 'User A', role, username: 'user-a' }])
        .on('GET', ROUTES.invites, [])
        .on('POST', ROUTES.consistency, {
            healthy: true, projections: [], unbackedPrices: [], oversold: [],
        });
}

function schedule(path: string, saved: boolean, body: Record<string, unknown> = {}) {
    return {
        enabled: saved ? body.enabled ?? false : false,
        hourLocal: saved ? body.hourLocal ?? 3 : 3,
        minuteLocal: saved ? body.minuteLocal ?? 1 : 1,
        timezone: 'UTC', lastRunAt: null, nextRunAt: null, consecutiveFailures: 0,
        lastError: null, lastFailureAt: null, disabledReason: null,
        jobType: path.split('/').pop(),
    };
}

// ---- Rendering ------------------------------------------------------------------------------------

function newClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

const DESKTOP_PANEL = {
    feeds: () => <FeedConnectionsPanel ledgerId={LEDGER_ID} />,
    notifications: () => <NotificationsPanel ledgerId={LEDGER_ID} />,
    activity: () => <ActivityPanel ledgerId={LEDGER_ID} />,
    layouts: () => <ImportLayoutsPanel ledgerId={LEDGER_ID} />,
} as const;
const PHONE_SECTION = {
    feeds: BankFeedsPhone,
    notifications: NotificationsPhone,
    activity: ActivityPhone,
    layouts: ImportLayoutsPhone,
} as const;

const marker = (root: AnyRoute, path: string, text: string): AnyRoute =>
    createRoute({ getParentRoute: () => root, path, component: () => <div>{text}</div> });

/**
 * One section at `/ledgers/:ledgerId/settings`: the desktop panel or the phone section, in a router with a
 * marker at the places a link in it leads to. `search` is the address search, as `?check=1`.
 */
export function renderSection(layoutName: Layout, section: Section, { search = '' }: { search?: string } = {}) {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, layoutName);
    const queryClient = newClient();
    const root = createRootRoute();
    const settings = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/settings',
        validateSearch: (s: Record<string, unknown>): { tab?: string; check?: true } => ({
            ...(s.tab === undefined ? {} : { tab: coerceSettingsTab(s.tab) }),
            ...(s.check === true || s.check === '1' ? { check: true as const } : {}),
        }),
        component: layoutName === 'phone' ? PHONE_SECTION[section] : DESKTOP_PANEL[section],
    });
    const router = createRouter({
        routeTree: root.addChildren([settings]),
        history: createMemoryHistory({ initialEntries: [`${SETTINGS_PATH}${search}`] }),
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

/**
 * The Settings page the app's route draws: `SettingsRouter` at the ledger's Settings address with the
 * route's own search rule (`router.ts`), a ShellRemount shell, and a marker at the places a link leads to.
 * `at` is the address search, as `?tab=feeds`. The layout is the stored preference.
 */
export function renderSettings(
    layoutName: Layout | 'auto',
    { at = '', entries }: { at?: string; entries?: string[] } = {},
) {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, layoutName);
    const queryClient = newClient();
    const root = createRootRoute({ component: () => <ShellRemount><Outlet /></ShellRemount> });
    const settings = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/settings',
        validateSearch: (s: Record<string, unknown>): { tab?: string; check?: true } => ({
            ...(s.tab === undefined ? {} : { tab: coerceSettingsTab(s.tab) }),
            ...(s.check === true || s.check === '1' ? { check: true as const } : {}),
        }),
        component: SettingsRouter,
    });
    const router = createRouter({
        routeTree: root.addChildren([
            settings,
            marker(root, '/', 'ledger list'),
            marker(root, '/ledgers/$ledgerId', 'overview page'),
            marker(root, '/ledgers/$ledgerId/accounts/$accountId', 'register page'),
            marker(root, '/ledgers/$ledgerId/securities/$securityId', 'security page'),
            marker(root, '/system', 'system page'),
        ]),
        history: createMemoryHistory({ initialEntries: entries ?? [`${SETTINGS_PATH}${at}`] }),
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

/**
 * Waits until the reader's role has been read and drawn: the ledger list is what every role gate reads, and
 * its controls appear with it. A test that asserts something is NOT offered to a viewer or editor anchors here,
 * or the control's absence would only be the moment before the role arrived.
 */
export async function roleSettled(queryClient: QueryClient): Promise<void> {
    await waitFor(() => expect(queryClient.getQueryData(['ledgers'])).toBeDefined());
    await act(async () => { await Promise.resolve(); });
}

/** The writes the stub saw, in order: method, path (the ledger id shortened) and body. */
export function writes(s: FetchStub): Array<{ method: string; path: string; body: unknown }> {
    return s.calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({ method: c.method, path: c.path.replace(LEDGER_ID, ':ledger'), body: c.body }));
}

/** The address the router is at now, as `/ledgers/<id>/settings?tab=feeds`. */
export function here(router: { state: { location: { pathname: string; searchStr: string } } }): string {
    return `${router.state.location.pathname}${router.state.location.searchStr}`;
}
