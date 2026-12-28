import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
    useParams,
} from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { POSITIONS, SHAPE_CURRENCIES, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import { LAST_LEDGER_STORAGE_KEY } from '@/lib/lastLedger';
import { LAUNCH_REGISTER_KEY, writeLaunchRegister } from '@/lib/launchRegister';
import type {
    AccountBalance, AccountFolder, AccountSummary, FeedConnectionSummary, LedgerSummary,
} from '@/lib/types';
import type { LedgerAttention, SystemAttention } from '@/lib/types/notification';
import { findCatalogReport } from '@/routes/ledgers/reports/catalog';
import type { PinnedReport } from '@/types/report';

import { GoToMenu } from './GoToMenu';
import { DESTINATIONS } from '@/components/railDestinations';
import { GO_TO_ENTRIES } from './goToEntries';

// The phone's Go to sheet (ADR-0134 D3 and D7), mocked at `fetch`:
// the rail's entries in the rail's order, the current one marked, and what each does.
// Every name and figure is synthetic.

const LEDGER_A = '00000000-0000-0000-0000-000000000010';
const LEDGER_B = '00000000-0000-0000-0000-000000000011';
const CHECKING = '00000000-0000-0000-0000-000000000101';
const SAVINGS = '00000000-0000-0000-0000-000000000102';
const CARD = '00000000-0000-0000-0000-000000000103';
const OLD = '00000000-0000-0000-0000-000000000104';
const FOLDER = '00000000-0000-0000-0000-000000000201';

const ledger = (id: string, name: string, role = 'owner'): LedgerSummary => ({ id, name, role, currencyCode: 'USD' });

const account = (over: Partial<AccountSummary> & Pick<AccountSummary, 'id' | 'name'>): AccountSummary => ({
    ledgerId: LEDGER_A, parentId: null, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, version: 1, ...over,
});

const ACCOUNTS: AccountSummary[] = [
    account({ id: CHECKING, name: 'Checking A' }),
    account({ id: SAVINGS, name: 'Savings A', needsReviewCount: 3 }),
    account({ id: CARD, name: 'Card B', accountType: 'credit_card' }),
    account({ id: OLD, name: 'Closed C', isActive: false }),
];
const BALANCES: AccountBalance[] = [
    { accountId: CHECKING, balance: 1234.5, currencyCode: 'USD' },
    { accountId: SAVINGS, balance: 2345.67, currencyCode: 'USD' },
    { accountId: CARD, balance: -123.45, currencyCode: 'USD' },
    { accountId: OLD, balance: 0, currencyCode: 'USD' },
];

const CONNECTION = [{ id: 'conn-1' }] as unknown as FeedConnectionSummary[];

interface World {
    ledgers?: LedgerSummary[];
    accounts?: AccountSummary[];
    balances?: AccountBalance[];
    folders?: AccountFolder[];
    pins?: PinnedReport[];
    connections?: FeedConnectionSummary[];
    attention?: LedgerAttention[];
    systemAttention?: SystemAttention;
    isAdmin?: boolean;
    logout?: unknown;
    syncAll?: unknown;
}

let stub: FetchStub;

function serve(world: World = {}): FetchStub {
    stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, world.ledgers ?? [ledger(LEDGER_A, 'Ledger A')])
        .on('GET', /^\/api\/auth\/me$/, {
            id: 'user-1', username: 'user-a', displayName: 'User A', isAdmin: world.isAdmin ?? false,
        })
        .on('GET', /^\/api\/ledgers\/attention$/, world.attention ?? [])
        .on('GET', /^\/api\/admin\/notifications\/attention$/, world.systemAttention ?? { worst: null, subjects: [], upgradeVersion: null })
        .on('GET', /\/accounts$/, world.accounts ?? ACCOUNTS)
        .on('GET', /\/accounts\/balances$/, world.balances ?? BALANCES)
        .on('GET', /\/account-folders$/, world.folders ?? [])
        .on('GET', /\/reports\/pins$/, world.pins ?? [])
        .on('GET', /\/feed-connections$/, world.connections ?? [])
        .on('POST', /\/sync-all$/, world.syncAll ?? { synced: 1 })
        .on('POST', /^\/api\/auth\/logout$/, world.logout);
    return stub;
}

/** The page the sheet is opened on: it names itself, its ledger and the account in its path. */
function Page({ name }: { name: string }) {
    const { ledgerId, accountId } = useParams({ strict: false }) as { ledgerId?: string; accountId?: string };
    return (
        <main>
            <h1>{name}</h1>
            {ledgerId ? <p>{`ledger:${ledgerId}`}</p> : null}
            {accountId ? <p>{`account:${accountId}`}</p> : null}
            <GoToMenu />
        </main>
    );
}

function mount(path: string, world: World = {}) {
    serve(world);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const page = (to: string, name: string) => createRoute({ getParentRoute: () => root, path: to, component: () => <Page name={name} /> });
    const L = '/ledgers/$ledgerId';
    const router = createRouter({
        routeTree: root.addChildren([
            page('/', 'Manage ledgers page'),
            page(L, 'Overview page'),
            page(`${L}/budget`, 'Budget page'),
            page(`${L}/accounts`, 'Structure page'),
            page(`${L}/categories`, 'Categories page'),
            page(`${L}/tags`, 'Tags page'),
            page(`${L}/reports`, 'Reports page'),
            page(`${L}/reports/view`, 'Report view page'),
            page(`${L}/securities`, 'Securities page'),
            page(`${L}/reminders`, 'Reminders page'),
            page(`${L}/settings`, 'Settings page'),
            page(`${L}/accounts/$accountId`, 'Register page'),
            page('/login', 'Login page'),
            page('/system', 'System page'),
            page('/account/security', 'Account security page'),
        ]),
        history: createMemoryHistory({ initialEntries: [path] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { queryClient, router };
}

async function openMenu() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Menu' }));
    const sheet = await screen.findByRole('dialog', { name: 'Go to' });
    return { user, sheet };
}

/** What a reader hears of an element: its text, minus what is hidden from assistive technology, a part at a time. */
function heard(el: Element): string {
    if (el.getAttribute('aria-hidden') === 'true') return '';
    if (el.children.length === 0) return (el.textContent ?? '').trim();
    return [...el.children].map(heard).filter((t) => t !== '').join(' ');
}

/** The sheet's controls by name, top to bottom. */
function controlNames(sheet: HTMLElement): string[] {
    return [...sheet.querySelectorAll<HTMLElement>('a, button')].map((el) => (
        el.getAttribute('aria-label')
        ?? (el.getAttribute('aria-labelledby')
            ? el.getAttribute('aria-labelledby')!.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
            : heard(el))
    ));
}

beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    window.scrollTo = vi.fn();
});

afterEach(() => {
    cleanup();
    // A request the test did not route would have rendered against nothing.
    expect(stub.unrouted).toEqual([]);
    vi.unstubAllGlobals();
});

describe('GoToMenu', () => {
    it('is a 44px Menu button that opens the Go to sheet, which its Close shuts', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const button = await screen.findByRole('button', { name: 'Menu' });
        expect(button).toHaveClass('size-control-44px');
        expect(button).toHaveAttribute('aria-haspopup', 'dialog');
        expect(screen.queryByRole('dialog')).toBeNull();

        const user = userEvent.setup();
        await user.click(button);
        const sheet = await screen.findByRole('dialog', { name: 'Go to' });
        expect(within(sheet).getByRole('button', { name: 'Close' })).toHaveClass('size-control-44px');

        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('asks the server for nothing until it is opened', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        await screen.findByRole('button', { name: 'Menu' });
        expect(stub.calls).toEqual([]);

        await openMenu();
        await waitFor(() => expect(stub.callsTo('GET', /\/accounts$/)).toHaveLength(1));
    });
});

describe('Go to entries', () => {
    it('lists the rail\'s entries in the rail\'s order, from one array', async () => {
        mount(`/ledgers/${LEDGER_A}`, {
            connections: CONNECTION,
            pins: [{ savedReportId: null, catalogKey: 'net-worth', name: null, spec: null, sortOrder: 0 }],
        });
        const { sheet } = await openMenu();
        await within(sheet).findByRole('link', { name: /^Checking A/ });

        expect(controlNames(sheet)).toEqual([
            'Close',
            'Ledger Ledger A',
            'Sync all bank connections',
            'Overview', 'Budget', 'Structure',
            'Reports', 'Show pinned reports',
            'Securities', 'Reminders', 'Settings',
            'Checking A $1,234.50',
            'Savings A 3 to review $2,345.67',
            'Card B -$123.45',
            // The owner's folder note and its link, under the account sections (ADR-0135 D6).
            'Change the layout in System, Appearance →',
            'System settings',
            'Account security',
            'Sign out',
        ]);
        // The sheet draws exactly what GO_TO_ENTRIES names, and its destinations are the rail's.
        expect(DESTINATIONS.map((d) => d.label)).toEqual([
            'Overview', 'Budget', 'Structure', 'Reports', 'Securities', 'Reminders', 'Settings',
        ]);
        expect(GO_TO_ENTRIES.filter((e) => e.kind === 'destination')).toHaveLength(DESTINATIONS.length);
    });

    it('marks the current destination as the rail marks it, and only that one', async () => {
        mount(`/ledgers/${LEDGER_A}/reminders`);
        const { sheet } = await openMenu();

        expect(within(sheet).getByRole('link', { name: 'Reminders' })).toHaveAttribute('aria-current', 'page');
        for (const other of ['Overview', 'Budget', 'Structure', 'Reports', 'Securities', 'Settings']) {
            expect(within(sheet).getByRole('link', { name: other })).not.toHaveAttribute('aria-current');
        }
    });

    it.each([
        ['', 'Overview'],
        ['/budget', 'Budget'],
        ['/categories', 'Structure'],
        ['/tags', 'Structure'],
        ['/settings', 'Settings'],
    ])('marks %s as %s', async (suffix, label) => {
        mount(`/ledgers/${LEDGER_A}${suffix}`);
        const { sheet } = await openMenu();
        expect(within(sheet).getByRole('link', { name: new RegExp(`^${label}`) })).toHaveAttribute('aria-current', 'page');
    });

    it('draws Settings with the dot this ledger carries, and no other entry with one', async () => {
        mount(`/ledgers/${LEDGER_A}`, {
            ledgers: [ledger(LEDGER_A, 'Ledger A'), ledger(LEDGER_B, 'Ledger B')],
            attention: [
                { ledgerId: LEDGER_A, severity: 'critical', count: 2 },
                { ledgerId: LEDGER_B, severity: 'warning', count: 5 },
            ],
        });
        const { sheet } = await openMenu();

        const settings = await within(sheet).findByRole('link', { name: /^Settings/ });
        await waitFor(() => expect(settings.textContent).toMatch(/^Settings\s*This ledger needs attention: 2 critical problems outstanding$/));
        expect(within(sheet).getByRole('link', { name: 'Overview' })).toBeInTheDocument();
        expect(within(sheet).getByRole('link', { name: 'Reminders' })).toBeInTheDocument();
    });

    it('draws Settings with no dot when the ledger has none', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { sheet } = await openMenu();
        const settings = within(sheet).getByRole('link', { name: 'Settings' });
        await waitFor(() => expect(stub.callsTo('GET', /\/ledgers\/attention$/)).toHaveLength(1));
        expect(settings).toHaveAccessibleName('Settings');
    });

    it('closes on a tap of the page it is open on, and goes nowhere', async () => {
        const { router } = mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();
        const entries = router.history.length;

        await user.click(within(sheet).getByRole('link', { name: 'Overview' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(router.history.length).toBe(entries);
        expect(screen.getByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
    });

    it('goes to another destination on a tap', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();

        await user.click(within(sheet).getByRole('link', { name: 'Reminders' }));

        expect(await screen.findByRole('heading', { name: 'Reminders page' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('draws no ledger entry, and only the way into Manage ledgers, when the reader has no ledger', async () => {
        mount('/', { ledgers: [] });
        const { sheet } = await openMenu();

        await waitFor(() => expect(within(sheet).getByRole('button', { name: /Manage ledgers/ })).toBeInTheDocument());
        expect(controlNames(sheet)).toEqual([
            'Close', 'Ledger Manage ledgers', 'System settings', 'Account security', 'Sign out',
        ]);
    });
});

describe('The ledger picker', () => {
    const TWO = [ledger(LEDGER_A, 'Ledger A'), ledger(LEDGER_B, 'Ledger B')];

    it('opens a ledger list with the current one checked, and Manage ledgers… last', async () => {
        mount(`/ledgers/${LEDGER_A}`, { ledgers: TWO });
        const { user, sheet } = await openMenu();

        const picker = await within(sheet).findByRole('button', { name: 'Ledger Ledger A' });
        expect(picker).toHaveAttribute('aria-haspopup', 'dialog');
        await user.click(picker);

        const list = await screen.findByRole('dialog', { name: 'Ledger' });
        const radios = within(list).getAllByRole('radio');
        expect(radios.map((r) => [r.firstElementChild!.textContent, r.getAttribute('aria-checked')])).toEqual([
            ['Ledger A', 'true'],
            ['Ledger B', 'false'],
        ]);
        const names = [...list.querySelectorAll<HTMLElement>('a, [role=radio]')].map((el) => el.textContent);
        expect(names.at(-1)).toBe('Manage ledgers…');
    });

    it('opens another ledger\'s Overview on a pick, and both sheets close', async () => {
        mount(`/ledgers/${LEDGER_A}/reminders`, { ledgers: TWO });
        const { user, sheet } = await openMenu();
        await user.click(await within(sheet).findByRole('button', { name: 'Ledger Ledger A' }));
        const list = await screen.findByRole('dialog', { name: 'Ledger' });

        await user.click(within(list).getByRole('radio', { name: 'Ledger B' }));

        expect(await screen.findByText(`ledger:${LEDGER_B}`)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Overview page' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(sessionStorage.getItem(LAST_LEDGER_STORAGE_KEY)).toBe(LEDGER_B);
    });

    it('stays on the ledger, closing only the list, when the current one is picked', async () => {
        mount(`/ledgers/${LEDGER_A}`, { ledgers: TWO });
        const { user, sheet } = await openMenu();
        await user.click(await within(sheet).findByRole('button', { name: 'Ledger Ledger A' }));
        const list = await screen.findByRole('dialog', { name: 'Ledger' });

        await user.click(within(list).getByRole('radio', { name: 'Ledger A' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ledger' })).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByText(`ledger:${LEDGER_A}`)).toBeInTheDocument();
    });

    it('opens the Manage ledgers page from the list', async () => {
        mount(`/ledgers/${LEDGER_A}`, { ledgers: TWO });
        const { user, sheet } = await openMenu();
        await user.click(await within(sheet).findByRole('button', { name: 'Ledger Ledger A' }));
        const list = await screen.findByRole('dialog', { name: 'Ledger' });

        await user.click(within(list).getByRole('link', { name: 'Manage ledgers…' }));

        expect(await screen.findByRole('heading', { name: 'Manage ledgers page' })).toBeInTheDocument();
    });

    it('closes both sheets on the Manage ledgers page itself, and goes nowhere', async () => {
        // The hub is Manage ledgers: the link to it is the current page's, so tapping it must not leave
        // both sheets open over the page (they leave through the leave-sheets step, which gives their
        // history entries back, so the page is not stacked on itself either). Held as a characterisation:
        // it is green at the code before this change.
        const { router } = mount('/', { ledgers: TWO });
        const { user, sheet } = await openMenu();
        await user.click(await within(sheet).findByRole('button', { name: 'Ledger Ledger A' }));
        const list = await screen.findByRole('dialog', { name: 'Ledger' });
        const entries = router.history.length;

        await user.click(within(list).getByRole('link', { name: 'Manage ledgers…' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(router.history.length).toBe(entries);
        expect(screen.getByRole('heading', { name: 'Manage ledgers page' })).toBeInTheDocument();
    });
});

describe('The folder note', () => {
    const NOTE = 'Manage folders on the desktop layout.';
    const NOTE_LINK = 'Change the layout in System, Appearance →';

    it.each([
        ['an owner', 'owner'],
        ['an editor', 'editor'],
    ])('is drawn under the account sections for %s, with a link to the Layout row', async (_who, role) => {
        mount(`/ledgers/${LEDGER_A}`, { ledgers: [ledger(LEDGER_A, 'Ledger A', role)] });
        const { user, sheet } = await openMenu();
        const banking = await within(sheet).findByRole('region', { name: 'Banking' });

        const note = within(sheet).getByText(NOTE);
        // After every section, before the System entry, and not inside any one section.
        expect(banking.contains(note)).toBe(false);
        const last = within(sheet).getByRole('region', { name: 'Credit cards' });
        expect(last.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        const system = within(sheet).getByRole('link', { name: 'System settings' });
        expect(note.compareDocumentPosition(system) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        const link = within(sheet).getByRole('link', { name: NOTE_LINK });
        expect(link).toHaveClass('min-h-control-44px');
        await user.click(link);
        expect(await screen.findByRole('heading', { name: 'System page' })).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('is not drawn for a viewer, who changes no folder', async () => {
        mount(`/ledgers/${LEDGER_A}`, { ledgers: [ledger(LEDGER_A, 'Ledger A', 'viewer')] });
        const { sheet } = await openMenu();
        await within(sheet).findByRole('region', { name: 'Banking' });

        expect(within(sheet).queryByText(NOTE)).toBeNull();
        expect(within(sheet).queryByRole('link', { name: NOTE_LINK })).toBeNull();
    });

    it.each([
        ['no account', []],
        ['only inactive accounts', [account({ id: OLD, name: 'Closed C', isActive: false })]],
    ])('is not drawn when the sheet draws no account section (%s)', async (_what, accounts) => {
        mount(`/ledgers/${LEDGER_A}`, { accounts, balances: [] });
        const { sheet } = await openMenu();
        await within(sheet).findByRole('link', { name: 'Overview' });
        await waitFor(() => expect(stub.callsTo('GET', /\/accounts$/)).toHaveLength(1));

        expect(within(sheet).queryByText(NOTE)).toBeNull();
        expect(within(sheet).queryByRole('region')).toBeNull();
    });

    it('is not drawn when the reader has no ledger at all', async () => {
        mount('/', { ledgers: [] });
        const { sheet } = await openMenu();
        await within(sheet).findByRole('button', { name: /Manage ledgers/ });

        expect(within(sheet).queryByText(NOTE)).toBeNull();
    });
});

describe('Account security, System settings and Sign out', () => {
    it('opens Account security', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();
        await user.click(within(sheet).getByRole('link', { name: 'Account security' }));
        expect(await screen.findByRole('heading', { name: 'Account security page' })).toBeInTheDocument();
    });

    it('opens System settings, named by what the install needs when it needs something', async () => {
        mount(`/ledgers/${LEDGER_A}`, {
            isAdmin: true,
            systemAttention: {
                worst: 'critical',
                subjects: [{ subject: 'backup', severity: 'critical', since: '2026-12-20T00:00:00Z' }],
                upgradeVersion: null,
            },
        });
        const { user, sheet } = await openMenu();

        const gear = await within(sheet).findByRole('link', { name: 'System settings: 1 problem outstanding on this install' });
        await user.click(gear);
        expect(await screen.findByRole('heading', { name: 'System page' })).toBeInTheDocument();
    });

    it('names System settings plainly for a reader it has nothing to tell', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { sheet } = await openMenu();
        expect(within(sheet).getByRole('link', { name: 'System settings' })).toBeInTheDocument();
        expect(stub.callsTo('GET', /\/admin\/notifications\/attention$/)).toHaveLength(0);
    });

    it('signs out with the same request as the rail, forgets what the browser held, and lands on the sign-in page', async () => {
        writeLaunchRegister(LEDGER_A, 'account-a');
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();
        await waitFor(() => expect(sessionStorage.getItem(LAST_LEDGER_STORAGE_KEY)).toBe(LEDGER_A));

        await user.click(within(sheet).getByRole('button', { name: 'Sign out' }));

        expect(await screen.findByRole('heading', { name: 'Login page' })).toBeInTheDocument();
        const calls = stub.callsTo('POST', /^\/api\/auth\/logout$/);
        expect(calls).toHaveLength(1);
        expect(calls[0]!.body).toBeUndefined();
        expect(localStorage.getItem(LAUNCH_REGISTER_KEY)).toBeNull();
        expect(sessionStorage.getItem(LAST_LEDGER_STORAGE_KEY)).toBeNull();
    });

    it('signs out all the same when the server refuses', async () => {
        mount(`/ledgers/${LEDGER_A}`, { logout: problem(500, 'Server error.') });
        const { user, sheet } = await openMenu();

        await user.click(within(sheet).getByRole('button', { name: 'Sign out' }));

        expect(await screen.findByRole('heading', { name: 'Login page' })).toBeInTheDocument();
        expect(stub.callsTo('POST', /^\/api\/auth\/logout$/)).toHaveLength(1);
    });

    it('sends one sign-out request, however often it is pressed while it is in flight', async () => {
        let release: (v: unknown) => void = () => {};
        const held = new Promise((resolve) => { release = resolve; });
        mount(`/ledgers/${LEDGER_A}`, { logout: held });
        const { user, sheet } = await openMenu();

        const button = within(sheet).getByRole('button', { name: 'Sign out' });
        await user.click(button);
        await user.click(button);
        await user.click(button);
        await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'));
        expect(stub.callsTo('POST', /^\/api\/auth\/logout$/)).toHaveLength(1);

        release(undefined);
        expect(await screen.findByRole('heading', { name: 'Login page' })).toBeInTheDocument();
    });
});

describe('The account list', () => {
    it('groups accounts by type, with the rail\'s figures, leaving out an inactive account', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { sheet } = await openMenu();

        const banking = await within(sheet).findByRole('region', { name: 'Banking' });
        expect(within(banking).getAllByRole('link').map((l) => l.textContent)).toEqual([
            'Checking A$1,234.50',
            'Savings A3 to review$2,345.67',
        ]);
        const cards = within(sheet).getByRole('region', { name: 'Credit cards' });
        expect(within(cards).getAllByRole('link').map((l) => l.textContent)).toEqual(['Card B-$123.45']);
        expect(within(sheet).queryByText('Closed C')).toBeNull();
    });

    it('draws a folder\'s name above the accounts it holds', async () => {
        mount(`/ledgers/${LEDGER_A}`, {
            accounts: [account({ id: CHECKING, name: 'Checking A' }), account({ id: SAVINGS, name: 'Savings A' })],
            balances: [],
            folders: [{ id: FOLDER, accountType: 'bank', parentId: null, name: 'Folder A', accountIds: [SAVINGS] }],
        });
        const { sheet } = await openMenu();

        const banking = await within(sheet).findByRole('region', { name: 'Banking' });
        const rows = within(banking).getAllByRole('listitem').map((li) => li.textContent);
        expect(rows).toEqual(['Folder A', 'Savings A', 'Checking A']);
    });

    it('says "Not in net worth" under the name of an account left out of net worth, as the rail does, and under no other', async () => {
        mount(`/ledgers/${LEDGER_A}`, {
            accounts: [
                account({ id: CHECKING, name: 'Checking A' }),
                account({ id: SAVINGS, name: 'Savings A', countsInNetWorth: false }),
                account({ id: CARD, name: 'Card B', countsInNetWorth: true }),
            ],
            balances: BALANCES,
        });
        const { sheet } = await openMenu();

        const flagged = await within(sheet).findByRole('link', { name: /^Savings A/ });
        const note = within(flagged).getByText('Not in net worth');
        expect(note).toHaveClass('text-text-subtle');
        expect(note).toHaveClass('text-[0.8125rem]');
        // The name stays over the note, and the balance stays the row's last element.
        expect(within(flagged).getByText('Savings A').nextElementSibling).toBe(note);
        expect(flagged.lastElementChild!.textContent).toBe('$2,345.67');
        expect(within(sheet).getAllByText('Not in net worth')).toHaveLength(1);
    });

    it('opens an account\'s register on a tap, 44px tall', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { user, sheet } = await openMenu();

        const link = await within(sheet).findByRole('link', { name: /^Savings A/ });
        expect(link).toHaveClass('min-h-control-44px');
        await user.click(link);

        expect(await screen.findByRole('heading', { name: 'Register page' })).toBeInTheDocument();
        expect(screen.getByText(`account:${SAVINGS}`)).toBeInTheDocument();
    });

    it('marks the account the reader is on', async () => {
        mount(`/ledgers/${LEDGER_A}/accounts/${CHECKING}`);
        const { sheet } = await openMenu();

        expect(await within(sheet).findByRole('link', { name: /^Checking A/ })).toHaveAttribute('aria-current', 'page');
        expect(within(sheet).getByRole('link', { name: /^Savings A/ })).not.toHaveAttribute('aria-current');
    });

    // The figure on each row is the account's own balance, printed to its currency's places:
    // the boundary matrix's magnitudes in each place count, where a double's sum is inexact.
    describe.each(POSITIONS)('a $name balance', (position) => {
        // The doubles' product, as the server's JSON would carry it: a float that differs from the exact decimal product in its last places.
        const balance = Number(position.quantity) * Number(position.buyPrice);
        const expected: Record<string, Record<ShapeCurrency, string>> = {
            typical: { JPY: '1,800', USD: '1,800.00', KWD: '1,800.000' },
            'large-fractional': { JPY: '1,000,000', USD: '999,999.99', KWD: '999,999.991' },
        };

        it.each(Object.keys(SHAPE_CURRENCIES) as ShapeCurrency[])('prints in %s', async (currency) => {
            mount(`/ledgers/${LEDGER_A}`, {
                accounts: [account({ id: CHECKING, name: 'Checking A', currencyCode: currency })],
                balances: [{ accountId: CHECKING, balance, currencyCode: currency }],
            });
            const { sheet } = await openMenu();

            const link = await within(sheet).findByRole('link', { name: /^Checking A/ });
            const figure = link.lastElementChild!.textContent!;
            // To the currency's own places, and never more: the figure ends where the expected text does.
            expect(figure.endsWith(expected[position.name]![currency])).toBe(true);
        });
    });
});

describe('The pinned reports', () => {
    const SAVED_ID = '00000000-0000-0000-0000-000000000301';
    const pins: PinnedReport[] = [
        { savedReportId: null, catalogKey: 'net-worth', name: null, spec: null, sortOrder: 0 },
        { savedReportId: SAVED_ID, catalogKey: null, name: 'Report A', spec: findCatalogReport('transactions')!.spec, sortOrder: 1 },
        { savedReportId: null, catalogKey: 'retired-report', name: null, spec: null, sortOrder: 2 },
    ];

    it('stay folded under Reports until the reader opens them, and that is remembered as the rail remembers it', async () => {
        mount(`/ledgers/${LEDGER_A}`, { pins });
        const { user, sheet } = await openMenu();

        const toggle = await within(sheet).findByRole('button', { name: 'Show pinned reports' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(toggle).toHaveClass('size-control-44px');
        expect(within(sheet).queryByRole('list', { name: 'Pinned reports' })).toBeNull();

        await user.click(toggle);

        expect(within(sheet).getByRole('button', { name: 'Hide pinned reports' })).toHaveAttribute('aria-expanded', 'true');
        expect(localStorage.getItem('coffer.sidebar.reportsOpen')).toBe('true');
    });

    it('list the catalog pins, then the saved ones under a label, each 44px, and drop a retired one', async () => {
        localStorage.setItem('coffer.sidebar.reportsOpen', 'true');
        mount(`/ledgers/${LEDGER_A}`, { pins });
        const { user, sheet } = await openMenu();

        const canned = await within(sheet).findByRole('list', { name: 'Pinned reports' });
        expect(within(canned).getAllByRole('link').map((l) => l.textContent)).toEqual([findCatalogReport('net-worth')!.name]);
        const saved = within(sheet).getByRole('list', { name: 'Pinned saved reports' });
        expect(within(saved).getAllByRole('link').map((l) => l.textContent)).toEqual(['Report A']);
        expect(within(sheet).getByText('Saved')).toBeInTheDocument();
        for (const link of [...within(canned).getAllByRole('link'), ...within(saved).getAllByRole('link')]) {
            expect(link).toHaveClass('min-h-control-44px');
        }
        // A saved report opens whole: its question and identity are in the address.
        expect(within(saved).getByRole('link')).toHaveAttribute('href', expect.stringContaining(`saved=${SAVED_ID}`));

        await user.click(within(canned).getByRole('link'));
        expect(await screen.findByRole('heading', { name: 'Report view page' })).toBeInTheDocument();
    });

    it('draw no disclosure when the reader has pinned nothing', async () => {
        mount(`/ledgers/${LEDGER_A}`);
        const { sheet } = await openMenu();
        await within(sheet).findByRole('link', { name: /^Checking A/ });
        expect(within(sheet).queryByRole('button', { name: /pinned reports/ })).toBeNull();
    });
});

describe('Sync all', () => {
    it('sends the rail\'s request (a bare POST) and holds against a second press while it runs', async () => {
        let release: (v: unknown) => void = () => {};
        const held = new Promise((resolve) => { release = resolve; });
        mount(`/ledgers/${LEDGER_A}`, { connections: CONNECTION, syncAll: held });
        const { user, sheet } = await openMenu();

        const row = await within(sheet).findByRole('button', { name: 'Sync all bank connections' });
        await user.click(row);
        await user.click(row);
        expect(await within(sheet).findByRole('button', { name: 'Syncing all connections…' })).toHaveAttribute('aria-busy', 'true');
        const calls = stub.callsTo('POST', new RegExp(`/api/ledgers/${LEDGER_A}/sync-all$`));
        expect(calls).toHaveLength(1);
        expect(calls[0]!.body).toBeUndefined();

        release({ synced: 1 });
        expect(await within(sheet).findByRole('button', { name: 'Sync all bank connections' })).not.toHaveAttribute('aria-busy');
    });

    it('says so when the server refuses', async () => {
        mount(`/ledgers/${LEDGER_A}`, { connections: CONNECTION, syncAll: problem(409, 'A sync is already running.') });
        const { user, sheet } = await openMenu();

        await user.click(await within(sheet).findByRole('button', { name: 'Sync all bank connections' }));

        expect(await within(sheet).findByRole('alert')).toHaveTextContent('A sync is already running.');
    });

    it.each([
        ['a viewer', { ledgers: [ledger(LEDGER_A, 'Ledger A', 'viewer')], connections: CONNECTION }],
        ['a ledger with no bank connection', { connections: [] }],
    ])('is not offered to %s', async (_who, world) => {
        mount(`/ledgers/${LEDGER_A}`, world);
        const { sheet } = await openMenu();
        await within(sheet).findByRole('link', { name: /^Checking A/ });
        await waitFor(() => expect(stub.callsTo('GET', /\/feed-connections$/)).toHaveLength(1));
        expect(within(sheet).queryByRole('button', { name: /Sync all/ })).toBeNull();
    });
});
