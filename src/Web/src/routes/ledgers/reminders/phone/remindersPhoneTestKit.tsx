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
import type { ReminderSummary, Schedule, UpcomingOccurrence } from '@/lib/types';

import { RemindersPage } from '../RemindersPage';
import { validateRemindersSearch } from '../remindersSearch';
import type { RemindersPhoneHosts } from './hosts';
import { RemindersPhone } from './RemindersPhone';

/**
 * What the phone Reminders page's tests share: one synthetic ledger (Ledger A), series and
 * occurrences to give it, and a router mounting either the desktop page or the phone page, mocked
 * at `fetch`, with the stored layout `phone` and the clock held at Thu Dec 24, 2026. A test file
 * calls `installRemindersHarness()` once at its top. Every name and figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
export const TODAY = '2026-12-24';

export type Role = 'owner' | 'editor' | 'viewer';
export type Layout = 'desktop' | 'phone';

let stub: FetchStub;

/** The fetch stub of the running test, for a test that adds an answer of its own. */
export const currentStub = (): FetchStub => stub;

/** Holds the clock at Dec 24, 2026 (the Date alone, so promises and timers run) and registers the stub. */
export function installRemindersHarness(): void {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 11, 24, 12, 0, 0));
        stub = stubFetch();
        vi.stubGlobal('scrollTo', () => {});
    });
    afterEach(() => {
        window.localStorage.removeItem('coffer.layout');
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
}

export const series = (id: string, over: Partial<ReminderSummary> = {}): ReminderSummary => ({
    id, version: 1, payee: `Payee ${id.replace('series-', '')}`, memo: null, amount: -123.45,
    rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', startDate: '2026-01-01', endDate: null, nextDueDate: '2027-01-01',
    autoCommitDaysBefore: null, isActive: true, isLoanReminder: false, origin: 'manual',
    currencyCode: 'USD', ...over,
});

export const occ = (
    reminderId: string, date: string, over: Partial<UpcomingOccurrence> = {},
): UpcomingOccurrence => ({
    date, kind: 'reminder', reminderId, headerId: null, payee: `Payee ${reminderId.replace('series-', '')}`,
    memo: null, amount: -12.34, seriesNextDue: null, currencyCode: 'USD', ...over,
});

/** A synthetic set of occurrences in December 2026. */
export const DECEMBER: UpcomingOccurrence[] = [
    occ('series-1', '2026-12-01'),
    occ('series-7', '2026-12-01', { amount: -23.45 }),
    occ('series-2', '2026-12-11', { amount: 2345.67 }),
    occ('series-3', '2026-12-15', { kind: 'scheduled', headerId: 'hdr-3', amount: -123.45 }),
    occ('series-5', '2026-12-18', { kind: 'scheduled', headerId: 'hdr-5', amount: -12.34 }),
    occ('series-6', '2026-12-20', { kind: 'skipped', amount: -45.67 }),
    occ('series-8', '2026-12-24'),
    occ('series-9', '2026-12-24', { kind: 'scheduled', headerId: 'hdr-9', amount: -123.45 }),
    occ('series-2', '2026-12-25', { amount: 2345.67 }),
    occ('series-1', '2027-01-01', { amount: -1234.56 }),
];

export const SCHEDULE: Schedule = {
    enabled: true, hourLocal: 19, minuteLocal: 0, timezone: 'UTC', lastRunAt: null,
    nextRunAt: '2026-12-24T19:00:00Z', consecutiveFailures: 0, lastError: null, lastFailureAt: null,
    disabledReason: null, lastSuccessAt: '2026-12-23T19:00:00Z',
};

export const SERIES_ROUTES = {
    list: /\/reminders$/,
    upcoming: /\/reminders\/upcoming$/,
    schedule: /\/schedules\/reminder-auto-post$/,
    active: /\/reminders\/[^/]+\/active$/,
    skip: /\/reminders\/[^/]+\/skip$/,
    detail: /\/reminders\/(?!upcoming$)[^/]+$/,
} as const;

/** Answers every read the Reminders page makes. The upcoming read answers the window it is asked for. */
export function serve({
    role = 'owner', reminders = [], occurrences = DECEMBER,
}: { role?: Role; reminders?: ReminderSummary[]; occurrences?: UpcomingOccurrence[] } = {}): FetchStub {
    return stub
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_ID, name: 'Ledger A', role, currencyCode: 'USD' }])
        .on('GET', SERIES_ROUTES.list, reminders)
        .on('GET', SERIES_ROUTES.upcoming, ({ search }: StubbedCall) => {
            const from = search.get('from') ?? '';
            const to = search.get('to') ?? '';
            return occurrences.filter((o) => o.date >= from && o.date <= to);
        })
        .on('GET', SERIES_ROUTES.schedule, SCHEDULE)
        .on('PUT', SERIES_ROUTES.schedule, ({ body }: StubbedCall) => ({ ...SCHEDULE, ...(body as object) }))
        .on('GET', SERIES_ROUTES.detail, ({ path }: StubbedCall) => {
            const id = path.split('/').pop()!;
            return { ...(reminders.find((r) => r.id === id) ?? series(id)), version: 7 };
        });
}

export interface Rendered {
    queryClient: QueryClient;
}

/** The page at `/ledgers/:ledgerId/reminders`: the desktop page, or the phone page with `hosts`. */
export function renderReminders(
    layout: Layout,
    { hosts, search = '' }: { hosts?: RemindersPhoneHosts; search?: string } = {},
): Rendered {
    window.localStorage.setItem('coffer.layout', layout);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const page = layout === 'phone' ? () => <RemindersPhone hosts={hosts} /> : RemindersPage;
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({
                getParentRoute: () => root, path: '/ledgers/$ledgerId/reminders',
                component: page, validateSearch: validateRemindersSearch,
            }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/reminders${search}`] }),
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

/** The phone page once its title and the reader's role have both arrived. */
export async function settledPhone(role: Role = 'owner'): Promise<void> {
    await screen.findByRole('heading', { level: 1, name: 'Reminders' });
    // The auto-post card is drawn once the role is known, for a reader who may write.
    if (MAY_WRITE[role]) await screen.findByText('Due reminders post automatically each day');
}

/** Which roles may write (a test's own table: the app asks `useLedgerRole`). */
const MAY_WRITE: Record<Role, boolean> = { owner: true, editor: true, viewer: false };

/** A bottom sheet: the same Modal the desktop's dialogs use, seated at the foot of the screen. */
export const isSheet = (dialog: HTMLElement) => dialog.className.includes('rounded-t-lg');
