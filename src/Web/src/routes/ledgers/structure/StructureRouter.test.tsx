import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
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

import {
    LEDGER_ID, account, currentStub, installTagsHarness, serveTags, tag, line,
} from '../settings/phone/tagsPhoneTestKit';
import { AccountsRouter } from './AccountsRouter';
import { CategoriesRouter } from './CategoriesRouter';
import { StructureRouter } from './StructureRouter';
import { TagPageRouter } from './TagPageRouter';
import { TagsRouter } from './TagsRouter';

/**
 * Which Structure page the routers draw on which device (ADR-0132, ADR-0135): the phone frame with the
 * tab inside it for a phone device, the desktop layout and tab everywhere else, the stored Layout
 * preference over the device, and the layout held while a sheet is open. Mocked at `fetch`; every name
 * is synthetic.
 */

installTagsHarness();

type Tab = 'accounts' | 'categories' | 'tags';

/** What each tab says once it has read: a row only that tab has (Categories opens its groups folded). */
const ROW: Record<Tab, string> = { accounts: 'Checking A', categories: 'Expense', tags: 'household' };

function serve() {
    serveTags({
        tags: [tag('t1', { name: 'household', color: '#14b8a6', usageCount: 3, transactionCount: 2 })],
        accounts: [account('a1', 'Checking A')],
        lines: [line('1')],
    });
    currentStub().on('GET', /\/categories$/, {
        categories: [{
            id: 'e1', name: 'Food', parentId: null, isSystem: false, isActive: true, categoryKind: 'expense',
            version: 3, transactionCount: 2, childCount: 0, total: 12.34,
        }],
        currencyCode: 'USD',
    });
}

function renderAt(path: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute();
    const structure = createRoute({ getParentRoute: () => root, id: '_structure', component: StructureRouter });
    const leaf = (suffix: string, component: () => React.JSX.Element) =>
        createRoute({ getParentRoute: () => structure, path: `/ledgers/$ledgerId/${suffix}`, component });
    const marker = (suffix: string, text: string) =>
        createRoute({ getParentRoute: () => root, path: `/ledgers/$ledgerId/${suffix}`, component: () => <div>{text}</div> });
    const router = createRouter({
        routeTree: root.addChildren([
            structure.addChildren([
                leaf('accounts', AccountsRouter), leaf('categories', CategoriesRouter), leaf('tags', TagsRouter),
            ]),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/tags/$tagId', component: TagPageRouter }),
            marker('accounts/$accountId', 'register page'),
        ]),
        history: createMemoryHistory({ initialEntries: [path] }),
        context: { queryClient },
    });
    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

const at = (tab: Tab) => renderAt(`/ledgers/${LEDGER_ID}/${tab}`);

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    serve();
});

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
});

/** The phone frame: its Menu button and "Structure" region, with the tab's row inside the region. */
async function expectPhone(tab: Tab) {
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    const region = await screen.findByRole('region', { name: 'Structure' });
    expect((await within(region).findAllByText(ROW[tab])).length).toBeGreaterThan(0);
    const tabs = screen.getByRole('tablist', { name: 'Structure sections' });
    const selected = within(tabs).getAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true');
    expect(selected.map((t) => t.textContent?.toLowerCase())).toEqual([expect.stringContaining(tab)]);
}

/** The desktop layout: the Structure heading and the tab's row, with neither Menu nor the phone region. */
async function expectDesktop(tab: Tab) {
    expect(await screen.findByRole('heading', { level: 1, name: 'Structure' })).toBeInTheDocument();
    expect((await screen.findAllByText(ROW[tab])).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Structure' })).toBeNull();
}

describe.each(['accounts', 'categories', 'tags'] as const)('the %s tab, with the layout on Automatic', (tab) => {
    it('is drawn in the phone frame on a handset', async () => {
        installScreen(HANDSET);
        at(tab);
        await expectPhone(tab);
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn in the desktop layout on %s', async (_name, device) => {
        installScreen(device);
        at(tab);
        await expectDesktop(tab);
    });

    it('is drawn in the desktop layout where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        at(tab);
        await expectDesktop(tab);
    });
});

describe('the stored Layout preference over the device', () => {
    const cases: Array<[LayoutPreference, string, 'phone' | 'desktop', Screen]> = [
        ['desktop', 'a handset', 'desktop', HANDSET],
        ['phone', 'a desktop window', 'phone', DESKTOP],
        ['phone', 'a tablet', 'phone', TABLET],
        ['auto', 'a handset', 'phone', HANDSET],
    ];

    it.each(cases)('%s on %s draws the %s layout', async (preference, _name, expected, device) => {
        installScreen(device);
        writeLayoutPreference(preference);
        at('tags');
        if (expected === 'phone') await expectPhone('tags');
        else await expectDesktop('tags');
    });
});

describe('a window change', () => {
    it.each(['accounts', 'categories', 'tags'] as const)('follows the window at once when nothing is open: %s', async (tab) => {
        const setScreen = installScreen(HANDSET);
        at(tab);
        await expectPhone(tab);

        setScreen(TABLET);
        await expectDesktop(tab);

        setScreen(HANDSET);
        await expectPhone(tab);
    });

    // Each leaf's own create sheet, opened from its floating pill: the leaf keeps the phone layout and
    // its draft through a window change, then follows the window once the sheet closes.
    it.each([
        ['accounts', 'New account'],
        ['categories', 'New category'],
        ['tags', 'New tag'],
    ] as const)('keeps the phone %s tab while its %s sheet is open, then follows once it closes', async (tab, sheetName) => {
        const setScreen = installScreen(HANDSET);
        at(tab);
        await expectPhone(tab);
        await userEvent.click(await screen.findByRole('button', { name: sheetName }));
        const sheet = await screen.findByRole('dialog', { name: sheetName });
        await userEvent.type(within(sheet).getByLabelText('Name'), 'a draft');

        setScreen(TABLET);

        // The sheet, its draft and the frame all stay as they were.
        expect(screen.getByRole('dialog', { name: sheetName })).toBeInTheDocument();
        expect(within(sheet).getByLabelText('Name')).toHaveValue('a draft');
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktop(tab);
    });
});

describe('the tab a path names', () => {
    it('follows a tap on a tab: the frame stays, the tab inside it changes, and the marked tab moves', async () => {
        installScreen(HANDSET);
        at('tags');
        await expectPhone('tags');

        await userEvent.click(screen.getByRole('tab', { name: /Accounts/ }));
        await expectPhone('accounts');
        await userEvent.click(screen.getByRole('tab', { name: /Categories/ }));
        await expectPhone('categories');
    });
});

describe('the tag page router', () => {
    const page = () => renderAt(`/ledgers/${LEDGER_ID}/tags/t1`);

    it('is drawn as the phone page on a handset: its own title bar with a Back link, not the Structure frame', async () => {
        installScreen(HANDSET);
        page();

        expect(await screen.findByRole('heading', { level: 1, name: 'household' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', `/ledgers/${LEDGER_ID}/tags`);
        expect(screen.queryByRole('region', { name: 'Structure' })).toBeNull();
        expect(await screen.findByRole('region', { name: 'Tag transactions' })).toBeInTheDocument();
    });

    it.each([
        ['a tablet', TABLET],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        page();

        expect(await screen.findByRole('heading', { level: 1, name: 'household' })).toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Tag transactions' })).toBeNull();
        expect(screen.queryByRole('link', { name: 'Back' })).toBeNull();
    });

    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        page();
        await screen.findByRole('region', { name: 'Tag transactions' });

        setScreen(TABLET);
        await waitFor(() => expect(screen.queryByRole('region', { name: 'Tag transactions' })).toBeNull());
        expect(await screen.findByRole('heading', { level: 1, name: 'household' })).toBeInTheDocument();

        setScreen(HANDSET);
        expect(await screen.findByRole('region', { name: 'Tag transactions' })).toBeInTheDocument();
    });

    it('keeps the phone page while the Edit tag sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        page();
        await userEvent.click(await screen.findByRole('button', { name: 'Edit tag…' }));
        const sheet = await screen.findByRole('dialog', { name: 'Edit tag' });
        const name = within(sheet).getByLabelText('Name');
        await userEvent.clear(name);
        await userEvent.type(name, 'a draft');

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Edit tag' })).toBeInTheDocument();
        expect(within(sheet).getByLabelText('Name')).toHaveValue('a draft');
        expect(screen.getByRole('region', { name: 'Tag transactions' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(screen.queryByRole('region', { name: 'Tag transactions' })).toBeNull());
        expect(screen.getByRole('heading', { level: 1, name: 'household' })).toBeInTheDocument();
    });
});

