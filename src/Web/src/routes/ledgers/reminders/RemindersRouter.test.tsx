import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { LEDGER_ID, SERIES_ROUTES, SCHEDULE, DECEMBER } from './phone/remindersPhoneTestKit';
import { RemindersRouter } from './RemindersRouter';
import { validateRemindersSearch } from './remindersSearch';

/**
 * Which Reminders page the router draws on which device (ADR-0132, ADR-0134): the phone drawing
 * for a phone device (a coarse pointer and a short side under 600 px), the desktop page everywhere
 * else, and the stored Layout preference over the device. Mocked at `fetch`; every name is
 * synthetic.
 */

function serve() {
    stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', SERIES_ROUTES.list, [])
        .on('GET', SERIES_ROUTES.upcoming, DECEMBER)
        .on('GET', SERIES_ROUTES.schedule, SCHEDULE);
}

function renderAtReminders() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const reminders = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/reminders',
        component: RemindersRouter,
        validateSearch: validateRemindersSearch,
    });
    const others = ['/', '/ledgers/$ledgerId', '/system'].map((path) => (
        createRoute({ getParentRoute: () => root, path, component: () => <main>elsewhere</main> })
    ));
    const router = createRouter({
        routeTree: root.addChildren([reminders, ...others]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/reminders`] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 24, 12, 0, 0));
    vi.stubGlobal('scrollTo', () => {});
    serve();
});

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

/** The phone page has a Menu button (the Go to sheet); the desktop page has its subtitle and no Menu. */
async function expectPhoneReminders() {
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Reminders' })).toBeInTheDocument();
    expect(screen.queryByText('Recurring transactions that post on a schedule.')).toBeNull();
}

async function expectDesktopReminders() {
    expect(await screen.findByText('Recurring transactions that post on a schedule.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Reminders' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
}

describe('Reminders, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        renderAtReminders();
        await expectPhoneReminders();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderAtReminders();
        await expectDesktopReminders();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderAtReminders();
        await expectDesktopReminders();
    });
});

describe('the stored Layout preference over the device', () => {
    const cases: Array<[LayoutPreference, string, 'phone' | 'desktop', Screen]> = [
        ['desktop', 'a handset', 'desktop', HANDSET],
        ['phone', 'a desktop window', 'phone', DESKTOP],
        ['phone', 'a tablet', 'phone', TABLET],
        ['auto', 'a handset', 'phone', HANDSET],
    ];

    it.each(cases)('%s on %s draws the %s page', async (preference, _name, expected, device) => {
        installScreen(device);
        writeLayoutPreference(preference);
        renderAtReminders();
        if (expected === 'phone') await expectPhoneReminders();
        else await expectDesktopReminders();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtReminders();
        await expectPhoneReminders();

        setScreen(TABLET);
        await expectDesktopReminders();

        setScreen(HANDSET);
        await expectPhoneReminders();
    });

    it('keeps the phone page while its Go to sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtReminders();
        await expectPhoneReminders();
        await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
        const sheet = await screen.findByRole('dialog', { name: 'Go to' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopReminders();
    });
});
