import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    Outlet,
    RouterProvider,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
} from '@tanstack/react-router';

import { stubFetch } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { ImportRouter } from './ImportRouter';

/**
 * Which Import from Moneydance page the router draws on which device (ADR-0135 D6): the message page
 * on a phone layout, the wizard everywhere else, and the stored Layout preference over the device. The
 * wizard's own behaviour is `ImportLedgerPage.test.tsx`'s. Mocked at `fetch`; every name is synthetic.
 */

function renderAtImport() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const root = createRootRoute({ component: Outlet });
    const page = createRoute({ getParentRoute: () => root, path: '/imports/moneydance', component: ImportRouter });
    const others = ['/', '/system'].map((path) => (
        createRoute({ getParentRoute: () => root, path, component: () => <div>{`at ${path}`}</div> })
    ));
    const router = createRouter({
        routeTree: root.addChildren([page, ...others]),
        history: createMemoryHistory({ initialEntries: ['/imports/moneydance'] }),
        context: { queryClient },
    });
    const view = render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { view, router };
}

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    vi.stubGlobal('scrollTo', () => {});
    stubFetch().on('GET', /^\/api\/ledgers$/, []).on('GET', /^\/api\/ledgers\/attention$/, []);
});

afterEach(() => {
    cleanup();
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    vi.unstubAllGlobals();
});

/** The phone page is a message: the sentence and no file field. */
async function expectPhonePage() {
    expect(await screen.findByText('Importing needs the export file from the computer that runs Moneydance.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Moneydance export (.json)')).toBeNull();
}

/** The desktop page is the wizard: the file field. */
async function expectWizard() {
    expect(await screen.findByLabelText('Moneydance export (.json)')).toBeInTheDocument();
    expect(screen.queryByText('Importing needs the export file from the computer that runs Moneydance.')).toBeNull();
}

describe('Import from Moneydance, with the layout on Automatic', () => {
    it('is the message page on a handset', async () => {
        installScreen(HANDSET);
        renderAtImport();
        await expectPhonePage();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is the wizard on %s', async (_name, device) => {
        installScreen(device);
        renderAtImport();
        await expectWizard();
    });

    it('is the wizard where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderAtImport();
        await expectWizard();
    });
});

describe('the stored Layout preference over the device', () => {
    const cases: Array<[LayoutPreference, string, 'phone' | 'desktop', Screen]> = [
        ['desktop', 'a handset', 'desktop', HANDSET],
        ['phone', 'a desktop window', 'phone', DESKTOP],
        ['auto', 'a handset', 'phone', HANDSET],
    ];

    it.each(cases)('%s on %s draws the %s page', async (preference, _name, expected, device) => {
        installScreen(device);
        writeLayoutPreference(preference);
        renderAtImport();
        if (expected === 'phone') await expectPhonePage();
        else await expectWizard();
    });
});

describe('the message page', () => {
    it('is titled "Import from Moneydance" with Back and the Manage ledgers crumb, and the card says what the wizard is', async () => {
        installScreen(HANDSET);
        const { router } = renderAtImport();
        await expectPhonePage();

        expect(screen.getByRole('heading', { level: 1, name: 'Import from Moneydance' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 2, name: 'New ledger from Moneydance' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Manage ledgers' })).toHaveAttribute('href', '/');
        expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/');
        expect(router.state.location.pathname).toBe('/imports/moneydance');
    });

    it('says where the wizard is, and its link opens System, Appearance', async () => {
        installScreen(HANDSET);
        const { router } = renderAtImport();
        await expectPhonePage();

        expect(screen.getByText('Import a Moneydance export on the desktop layout.')).toHaveClass('text-[0.8125rem]');
        const link = screen.getByRole('link', { name: 'Change the layout in System, Appearance →' });
        expect(link.className).toContain('min-h-control-44px');
        await userEvent.click(link);

        expect(await screen.findByText('at /system')).toBeInTheDocument();
        expect(router.state.location.search).toMatchObject({ tab: 'appearance' });
    });

    it('has no upload and no button that starts an import', async () => {
        installScreen(HANDSET);
        renderAtImport();
        await expectPhonePage();

        expect(screen.getByRole('heading', { level: 1, name: 'Import from Moneydance' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /import|upload|choose/i })).toBeNull();
    });
});

describe('a window change', () => {
    it('follows the window at once', async () => {
        const setScreen = installScreen(HANDSET);
        renderAtImport();
        await expectPhonePage();

        setScreen(TABLET);
        await expectWizard();

        setScreen(HANDSET);
        await expectPhonePage();
    });
});

/**
 * The wizard keeps a chosen file, a typed name and a running import in its own state, so it holds
 * the layout (ADR-0135 D6): a tablet put into split view mid-wizard counts as a phone, and swapping
 * the wizard for the message would drop the file and the name, and hide the result of an import
 * that still completes on the server. Mocked at `fetch`; every name is synthetic.
 */
describe('the wizard holds the layout while it has something to lose', () => {
    const PREVIEW = {
        exporter: 'Exporter A', build: 1, exportDate: 20260101, totalItems: 12,
        baseCurrencyCode: 'USD', counts: [{ objType: 'txn', count: 12 }],
    };
    const RUNNING = {
        jobId: 'job-a', state: 'running', completed: 1, total: 4, step: null,
        ledgerId: null, error: null, warnings: [], skippedTransactions: [], skippedTransactionsNotListed: 0,
    };

    beforeEach(() => {
        const json = (body: unknown) =>
            new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            if (url.endsWith('/api/imports/moneydance/preview')) return json(PREVIEW);
            if (url.endsWith('/api/imports/moneydance') && init?.method === 'POST') return json(RUNNING);
            if (url.endsWith('/api/imports/moneydance/job-a')) return json(RUNNING);
            return json([]);
        }));
    });

    const exportFile = () => new File(['{"metadata":{},"all_items":[]}'], 'export.json', { type: 'application/json' });

    it('stays the wizard, with its file, when the tablet enters split view after a file is chosen', async () => {
        const setScreen = installScreen(TABLET);
        renderAtImport();
        await userEvent.upload(await screen.findByLabelText('Moneydance export (.json)'), exportFile());
        expect(screen.getByRole('button', { name: /analyze export/i })).toBeEnabled();

        setScreen(HANDSET);

        expect(screen.queryByText('Importing needs the export file from the computer that runs Moneydance.')).toBeNull();
        expect(screen.getByLabelText('Moneydance export (.json)')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /analyze export/i })).toBeEnabled();
    });

    it('stays the wizard, with the typed name, after the export has been read', async () => {
        const setScreen = installScreen(TABLET);
        renderAtImport();
        const user = userEvent.setup();
        await user.upload(await screen.findByLabelText('Moneydance export (.json)'), exportFile());
        await user.click(screen.getByRole('button', { name: /analyze export/i }));
        await user.type(await screen.findByLabelText('New ledger name'), 'Ledger A');

        setScreen(HANDSET);

        expect(screen.queryByText('Importing needs the export file from the computer that runs Moneydance.')).toBeNull();
        expect(screen.getByLabelText('New ledger name')).toHaveValue('Ledger A');
    });

    it('stays the wizard while the import runs, so its result is shown', async () => {
        const setScreen = installScreen(TABLET);
        renderAtImport();
        const user = userEvent.setup();
        await user.upload(await screen.findByLabelText('Moneydance export (.json)'), exportFile());
        await user.click(screen.getByRole('button', { name: /analyze export/i }));
        await user.type(await screen.findByLabelText('New ledger name'), 'Ledger A');
        await user.click(screen.getByRole('button', { name: /create ledger/i }));
        expect(await screen.findByText(/Importing…/)).toBeInTheDocument();

        setScreen(HANDSET);

        expect(screen.queryByText('Importing needs the export file from the computer that runs Moneydance.')).toBeNull();
        expect(screen.getByText(/Importing…/)).toBeInTheDocument();
    });

    it('follows the window again once the person starts over with nothing chosen', async () => {
        const setScreen = installScreen(TABLET);
        renderAtImport();
        const user = userEvent.setup();
        await user.upload(await screen.findByLabelText('Moneydance export (.json)'), exportFile());
        await user.click(screen.getByRole('button', { name: /analyze export/i }));
        await user.click(await screen.findByRole('button', { name: 'Choose a different file' }));
        await screen.findByLabelText('Moneydance export (.json)');

        setScreen(HANDSET);

        await expectPhonePage();
    });
});
