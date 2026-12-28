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

import { LEDGER } from '../home/homeTestFixtures';
import { BudgetRouter } from './BudgetRouter';
import { serve } from './phone/budgetPhoneTestKit';

/**
 * Which Budget the router draws on which device (ADR-0132, ADR-0135): the phone drawing for a phone
 * device (a coarse pointer and a short side under 600 px), the desktop page everywhere else, and the
 * stored Layout preference over the device. Mocked at `fetch`; every name is synthetic.
 */

function renderAtBudget() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const budget = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/budget',
        component: BudgetRouter,
        validateSearch: (search: Record<string, unknown>): { month?: string } =>
            typeof search.month === 'string' && /^\d{4}-\d{2}$/.test(search.month) ? { month: search.month } : {},
    });
    const others = ['/', '/ledgers/$ledgerId', '/system'].map((path) => (
        createRoute({ getParentRoute: () => root, path, component: () => <main>elsewhere</main> })
    ));
    const router = createRouter({
        routeTree: root.addChildren([budget, ...others]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/budget`] }),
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
    vi.setSystemTime(new Date(2026, 11, 25, 12, 0, 0));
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

/** The phone page has a Menu button (the Go to sheet) and the title and subtitle both layouts share. */
async function expectPhoneBudget() {
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Budget' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Budget' })).toBeInTheDocument();
}

async function expectDesktopBudget() {
    expect(await screen.findByRole('heading', { level: 1, name: 'Budget' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Budget' })).toBeNull();
}

describe('Budget, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        renderAtBudget();
        await expectPhoneBudget();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderAtBudget();
        await expectDesktopBudget();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderAtBudget();
        await expectDesktopBudget();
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
        renderAtBudget();
        if (expected === 'phone') await expectPhoneBudget();
        else await expectDesktopBudget();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtBudget();
        await expectPhoneBudget();

        setScreen(TABLET);
        await expectDesktopBudget();

        setScreen(HANDSET);
        await expectPhoneBudget();
    });

    it('keeps the phone page while its Go to sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtBudget();
        await expectPhoneBudget();
        await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
        const sheet = await screen.findByRole('dialog', { name: 'Go to' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopBudget();
    });

    it('keeps the phone page while a category sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtBudget();
        await expectPhoneBudget();
        await userEvent.click(await screen.findByRole('button', { name: 'Health' }));
        const sheet = await screen.findByRole('dialog', { name: 'Health' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Health' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopBudget();
    });
});
