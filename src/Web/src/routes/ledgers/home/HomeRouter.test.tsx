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

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { homeStub, LEDGER } from './homeTestFixtures';
import { HomeRouter } from './HomeRouter';

/**
 * Which Overview the router draws on which device (ADR-0132, ADR-0134): the phone drawing for a
 * phone device (a coarse pointer and a short side under 600 px), the desktop page everywhere
 * else, and the stored Layout preference over the device. Mocked at `fetch`; every name is
 * synthetic.
 */

function renderAtHome() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const home = createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: HomeRouter });
    const others = ['/', '/ledgers/$ledgerId/settings', '/system'].map((path) => (
        createRoute({ getParentRoute: () => root, path, component: () => <main>elsewhere</main> })
    ));
    const router = createRouter({
        routeTree: root.addChildren([home, ...others]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}`] }),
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
    // Only the date is faked; timers stay real so queries settle.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 12, 15, 0, 0));
    vi.stubGlobal('scrollTo', () => {});
    homeStub();
});

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

/** The phone Overview has a Menu button (the Go to sheet) and no Customise; the desktop page is the reverse. */
async function expectPhoneOverview() {
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Customise' })).toBeNull();
}

async function expectDesktopOverview() {
    expect(await screen.findByRole('button', { name: 'Customise' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
}

describe('the Overview, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        renderAtHome();
        await expectPhoneOverview();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderAtHome();
        await expectDesktopOverview();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderAtHome();
        await expectDesktopOverview();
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
        renderAtHome();
        if (expected === 'phone') await expectPhoneOverview();
        else await expectDesktopOverview();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtHome();
        await expectPhoneOverview();

        setScreen(TABLET);
        await expectDesktopOverview();

        setScreen(HANDSET);
        await expectPhoneOverview();
    });

    it('keeps the phone page while its Go to sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtHome();
        await expectPhoneOverview();
        await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
        const sheet = await screen.findByRole('dialog', { name: 'Go to' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopOverview();
    });
});
