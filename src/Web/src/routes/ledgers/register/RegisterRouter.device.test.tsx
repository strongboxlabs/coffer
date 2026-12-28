import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import {
    LAYOUT_STORAGE_KEY,
    PHONE_DEVICE_QUERY,
    writeLayoutPreference,
    type LayoutPreference,
} from '@/lib/layoutMode';
import type { AccountSummary, LedgerSummary } from '@/lib/types';

import { RegisterRouter } from './RegisterRouter';

/**
 * Which register the router draws on which device (ADR-0132): the phone drawing of an
 * investment account for a phone device (a coarse pointer and a short side under 600 px), the
 * desktop pages everywhere else, and the stored Layout preference over the device. The device
 * is described by its pointer and size; the rule's own query is evaluated against it. Mocked at
 * `fetch`; every name is synthetic.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE = '00000000-0000-0000-0000-000000000200';
const CHECKING = '00000000-0000-0000-0000-000000000100';
const CARD = '00000000-0000-0000-0000-000000000102';
const LOAN = '00000000-0000-0000-0000-000000000103';
const HOUSE = '00000000-0000-0000-0000-000000000104';
const FOOD = '00000000-0000-0000-0000-000000000301';

const ledger: LedgerSummary = { id: LEDGER_ID, name: 'Ledger A', role: 'owner', currencyCode: 'USD' };

const base = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
} satisfies Omit<AccountSummary, 'id' | 'name' | 'accountType'>;

const accounts: AccountSummary[] = [
    { ...base, id: BROKERAGE, name: 'Brokerage A', accountType: 'investment' },
    { ...base, id: CHECKING, name: 'Checking A', accountType: 'bank' },
    { ...base, id: CARD, name: 'Card B', accountType: 'credit_card' },
    { ...base, id: LOAN, name: 'Loan C', accountType: 'loan' },
    { ...base, id: HOUSE, name: 'House D', accountType: 'asset' },
    { ...base, id: FOOD, name: 'Food', accountType: 'category', categoryKind: 'expense' },
];

interface Screen {
    pointer: 'coarse' | 'fine';
    width: number;
    height: number;
}

const HANDSET: Screen = { pointer: 'coarse', width: 390, height: 844 };
const HANDSET_SIDEWAYS: Screen = { pointer: 'coarse', width: 844, height: 390 };
const TABLET: Screen = { pointer: 'coarse', width: 820, height: 1180 };
const NARROW_DESKTOP_WINDOW: Screen = { pointer: 'fine', width: 400, height: 900 };
const DESKTOP: Screen = { pointer: 'fine', width: 1440, height: 900 };

/**
 * Evaluates the rule's query on a described screen; it knows only the features the rule uses.
 * The returned function changes the screen and fires `change` on every list, as a browser does
 * when a window is resized, a foldable opens or a tablet enters split view.
 */
function installScreen(initial: Screen): (next: Screen) => void {
    let screenShape = initial;
    const matches = (query: string): boolean =>
        query.split(',').some((alternative) =>
            alternative.split(' and ').every((clause) => {
                const feature = /^\s*\(([a-z-]+):\s*([a-z]+|[0-9]+)(?:px)?\)\s*$/.exec(clause);
                if (feature === null) throw new Error(`unsupported media clause: ${clause}`);
                const [, name, value] = feature;
                if (name === 'pointer') return screenShape.pointer === value;
                if (name === 'max-width') return screenShape.width <= Number(value);
                if (name === 'max-height') return screenShape.height <= Number(value);
                throw new Error(`unsupported media feature: ${name}`);
            }),
        );
    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) => {
        expect(query).toBe(PHONE_DEVICE_QUERY);
        return {
            matches: matches(query),
            media: query,
            addEventListener: (_type: string, listener: () => void) => { listeners.add(listener); },
            removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
        };
    }) as unknown as typeof window.matchMedia;
    return (next) => {
        screenShape = next;
        act(() => { for (const listener of [...listeners]) listener(); });
    };
}

let stub: FetchStub;

function serve() {
    stub
        .on('GET', /^\/api\/ledgers$/, [ledger])
        .on('GET', /\/accounts$/, accounts)
        .on('GET', /\/securities$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/transactions$/, { entries: [], cursorForOlder: null, cursorForNewer: null })
        .on('GET', /\/transactions\/index-buckets$/, [])
        .on('GET', /\/transactions\/status-counts$/, {
            all: 0, cleared: 0, uncleared: 0, reconciling: 0, scheduled: 0, needsReview: 0, hidden: 0,
        })
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE, accountName: 'Brokerage A', currencyCode: 'USD',
            summary: {
                portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0,
            },
            positions: [],
        })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', /\/transactions\/balances$/, [])
        .on('POST', /\/transactions\/selection-summary$/, { count: 0, totalCount: 0, readOnlyCount: 0, sumOnAccount: 0 });
}

function renderAt(accountId: string) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute();
    const registerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId/accounts/$accountId',
        component: RegisterRouter,
    });
    const ledgerRoute = createRoute({
        getParentRoute: () => root,
        path: '/ledgers/$ledgerId',
        component: () => <main>ledger</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([registerRoute, ledgerRoute]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER_ID}/accounts/${accountId}`] }),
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
    stub = stubFetch();
    vi.stubGlobal('scrollTo', () => {});
    serve();
});

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    vi.unstubAllGlobals();
});

/** The phone page names its account in a level-1 heading and has no column headers. */
async function expectPhoneInvestment() {
    expect(await screen.findByRole('heading', { level: 1, name: 'Brokerage A' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader')).toBeNull();
}

/** The desktop investment page has a "Security" column; the bank page has "Payee" and none. */
async function expectDesktopInvestment() {
    expect(await screen.findByRole('columnheader', { name: /Security/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Brokerage A' })).toBeNull();
}

describe('an investment account, with the layout on Automatic', () => {
    it.each([
        ['a handset held upright', HANDSET],
        ['a handset held sideways', HANDSET_SIDEWAYS],
    ])('is drawn as the phone page on %s', async (_name, device) => {
        installScreen(device);
        renderAt(BROKERAGE);
        await expectPhoneInvestment();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderAt(BROKERAGE);
        await expectDesktopInvestment();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderAt(BROKERAGE);
        await expectDesktopInvestment();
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
        renderAt(BROKERAGE);
        if (expected === 'phone') await expectPhoneInvestment();
        else await expectDesktopInvestment();
    });
});

/** The bank register's phone page names its account in a level-1 heading and has no column headers. */
async function expectPhoneBank(name: string) {
    expect(await screen.findByRole('heading', { level: 1, name })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader')).toBeNull();
}

/** The desktop bank register has a "Payee" column and no level-1 heading of the account's name. */
async function expectDesktopBank(name: string) {
    expect(await screen.findByRole('columnheader', { name: /Payee/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name })).toBeNull();
}

// Rewritten on purpose (ADR-0134): until the bank register had a phone drawing, every other
// account type kept the desktop register on a phone, whatever the preference.
describe('every other account type on a phone device', () => {
    const types: Array<[string, string, string]> = [
        ['a bank account', CHECKING, 'Checking A'],
        ['a credit card', CARD, 'Card B'],
        ['a loan', LOAN, 'Loan C'],
        ['an asset', HOUSE, 'House D'],
        ['a category', FOOD, 'Food'],
    ];

    it.each(types)('draws %s as the phone bank register, on Automatic and on Phone', async (_type, id, name) => {
        for (const preference of ['auto', 'phone'] as const) {
            installScreen(HANDSET);
            writeLayoutPreference(preference);
            const { unmount } = renderAt(id);
            await expectPhoneBank(name);
            unmount();
        }
    });

    it('draws the desktop bank register when the preference is Desktop', async () => {
        installScreen(HANDSET);
        writeLayoutPreference('desktop');
        renderAt(CHECKING);
        await expectDesktopBank('Checking A');
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('draws the desktop bank register on %s, on Automatic', async (_name, device) => {
        installScreen(device);
        renderAt(CHECKING);
        await expectDesktopBank('Checking A');
    });

    it('draws the phone bank register on a desktop window when the preference is Phone', async () => {
        installScreen(DESKTOP);
        writeLayoutPreference('phone');
        renderAt(CHECKING);
        await expectPhoneBank('Checking A');
    });

    it('draws the phone page, not the desktop one, while the accounts load, so no page swaps under the person', async () => {
        installScreen(HANDSET);
        // Hold the account list back: the type is unknown until it arrives.
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => { release = resolve; });
        stub.on('GET', /\/accounts$/, async () => { await held; return accounts; });
        renderAt(CHECKING);
        // The phone's waiting state is the anchor: it is drawn, so neither register is yet.
        expect(await screen.findByText('Loading…')).toBeInTheDocument();
        expect(screen.queryByRole('columnheader')).toBeNull();
        expect(screen.queryByRole('heading', { level: 1, name: 'Checking A' })).toBeNull();
        release();
        await expectPhoneBank('Checking A');
    });
});

describe('a window change while an editor or a sheet is open', () => {
    // A foldable opens or closes, a tablet enters or leaves split view, a browser shrinks its
    // viewport for the on-screen keyboard: the device rule reads the window, so it can change
    // under an open editor. The layout holds still until the editor closes, so the draft survives.

    it('keeps the phone editor and its draft when the window grows past the phone size, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderAt(BROKERAGE);
        await expectPhoneInvestment();
        await userEvent.click(await screen.findByRole('button', { name: 'New transaction' }));
        const dialog = await screen.findByRole('dialog', { name: 'New investment transaction' });
        await userEvent.type(within(dialog).getByLabelText('Memo'), 'kept draft');

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'New investment transaction' })).toBeInTheDocument();
        expect(within(screen.getByRole('dialog', { name: 'New investment transaction' })).getByLabelText('Memo'))
            .toHaveValue('kept draft');

        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        await expectDesktopInvestment();
    });

    it('keeps the desktop editor and its draft when the window shrinks to the phone size, then follows once it closes', async () => {
        const setScreen = installScreen(TABLET);
        renderAt(BROKERAGE);
        await expectDesktopInvestment();
        await userEvent.click(await screen.findByRole('button', { name: /\+ New transaction/i }));
        const memo = await screen.findByLabelText('Memo');
        await userEvent.type(memo, 'kept draft');

        setScreen(HANDSET);

        expect(screen.getByLabelText('Memo')).toHaveValue('kept draft');
        expect(screen.queryByRole('heading', { level: 1, name: 'Brokerage A' })).toBeNull();

        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByLabelText('Memo')).toBeNull());
        await expectPhoneInvestment();
    });

    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderAt(BROKERAGE);
        await expectPhoneInvestment();

        setScreen(TABLET);
        await expectDesktopInvestment();

        setScreen(HANDSET);
        await expectPhoneInvestment();
    });
});

describe('a window change while a bank account\'s editor is open', () => {
    // The bank register's mirror of the investment tests above: the draft survives a window
    // change in either direction, and the layout follows once the editor closes.

    it('keeps the phone editor and its draft when the window grows past the phone size, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderAt(CHECKING);
        await expectPhoneBank('Checking A');
        await userEvent.click(await screen.findByRole('button', { name: 'New transaction' }));
        const dialog = await screen.findByRole('dialog', { name: 'New transaction' });
        await userEvent.type(within(dialog).getByLabelText('Memo'), 'kept draft');

        setScreen(TABLET);

        expect(within(screen.getByRole('dialog', { name: 'New transaction' })).getByLabelText('Memo'))
            .toHaveValue('kept draft');

        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        await expectDesktopBank('Checking A');
    });

    it('keeps the desktop editor and its draft when the window shrinks to the phone size, then follows once it closes', async () => {
        const setScreen = installScreen(TABLET);
        renderAt(CHECKING);
        await expectDesktopBank('Checking A');
        await userEvent.click(await screen.findByRole('button', { name: /\+ New transaction/i }));
        const memo = await screen.findByLabelText('Memo');
        await userEvent.type(memo, 'kept draft');

        setScreen(HANDSET);

        expect(screen.getByLabelText('Memo')).toHaveValue('kept draft');
        expect(screen.queryByRole('heading', { level: 1, name: 'Checking A' })).toBeNull();

        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByLabelText('Memo')).toBeNull());
        await expectPhoneBank('Checking A');
    });

    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderAt(CHECKING);
        await expectPhoneBank('Checking A');

        setScreen(TABLET);
        await expectDesktopBank('Checking A');

        setScreen(HANDSET);
        await expectPhoneBank('Checking A');
    });
});
