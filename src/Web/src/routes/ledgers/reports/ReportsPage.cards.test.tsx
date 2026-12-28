import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider,
} from '@tanstack/react-router';

import { PinnedReportsGroup } from '@/components/PinnedReportsGroup';
import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { ReportSpec, SavedReport } from '@/types/report';

import { ReportsPage } from './ReportsPage';

/**
 * The Reports page's cards (ADR-0104 D3): each saved card says its name, the
 * owner's description, what it asks and who shared it; the reader's own cards carry
 * a ⋯ with Edit details… and Delete, and a card someone else shared shows only its
 * pin. The saved cards stay alphabetical, and the catalog lists Transactions. The
 * real page and rail, the server mocked at `fetch`. Every name is invented.
 */

const LEDGER = 'ledger-1';
const READER = { id: 'user-1', username: 'reader', displayName: 'Reader A', isAdmin: false };
const SPEC: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Quarter', dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', windowAlign: true,
};

function report(id: string, name: string, over: Partial<SavedReport> = {}): SavedReport {
    return {
        id, name, description: null, spec: SPEC, visibility: 'private', ownerUserId: READER.id, ownerName: READER.displayName,
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...over,
    };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

/**
 * A server holding `reports`, listed by name as the server lists them, each pinned.
 * A PATCH changes one; `taken` is a name it refuses as one the owner already uses.
 */
function serve(reports: SavedReport[], taken?: string): FetchStub {
    const byName = () => [...reports].sort((a, b) => a.name.localeCompare(b.name));
    return stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/reports\/saved$/, byName)
        .on('GET', /\/reports\/pins$/, () => reports.map((r, i) => ({
            savedReportId: r.id, catalogKey: null, name: r.name, spec: r.spec, sortOrder: i,
        })))
        .on('PATCH', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => {
            const body = call.body as Partial<SavedReport>;
            if (body.name === taken) {
                return problem(422, `You already have a report named ${taken}.`, 'saved-report-name-taken');
            }
            const at = reports.findIndex((r) => r.id === call.path.split('/').at(-1));
            reports[at] = { ...reports[at]!, ...body };
            return reports[at];
        });
}

function renderPage() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute({
        component: () => (
            <>
                <nav aria-label="Rail">
                    <PinnedReportsGroup ledgerId={LEDGER} pathname={`/ledgers/${LEDGER}/reports`} homeRef={{ current: null }} />
                </nav>
                <Outlet />
            </>
        ),
    });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: ReportsPage }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => <main>ledger</main> }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/reports`] }),
        context: { queryClient: qc },
    });
    render(
        <QueryClientProvider client={qc}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

const savedRegion = () => screen.getByRole('group', { name: 'Saved reports' });
/** A saved report's card: its link (everything it says) and the controls over its corner. */
const card = (name: string) => within(savedRegion()).getByRole('link', { name: new RegExp(`^${name}`) }).parentElement!;
const cardNames = () => within(savedRegion()).getAllByRole('link').map((l) => l.firstElementChild!.textContent);
const rail = () => screen.getByRole('navigation', { name: 'Rail' });

const THREE = [
    report('rep-c', 'Report C'),
    report('rep-a', 'Report A', { description: 'What report A is for.', visibility: 'ledger' }),
    report('rep-b', 'Report B', { visibility: 'ledger', ownerUserId: 'user-2', ownerName: 'Member B' }),
];

describe('a saved report\'s card', () => {
    it('says its name, the owner\'s description, what it asks, and whose it is', async () => {
        serve([...THREE]);
        renderPage();

        await screen.findByRole('button', { name: 'More actions for Report A' });
        const mine = within(card('Report A'));
        expect(mine.getByText('What report A is for.')).toBeInTheDocument();
        expect(mine.getByText('Expenses · by category · quarterly · year to date')).toBeInTheDocument();
        expect(mine.getByText('Shared')).toBeInTheDocument();

        expect(within(card('Report B')).getByText('Shared by Member B')).toBeInTheDocument();

        // Private and undescribed: its name and its question, nothing else to say.
        const plain = card('Report C');
        expect(within(plain).getByText('Expenses · by category · quarterly · year to date')).toBeInTheDocument();
        expect(within(plain).queryByText(/^Shared/)).toBeNull();
        expect(within(plain).queryByText('What report A is for.')).toBeNull();
    });

    it('stays in alphabetical order, whatever order the reader pinned them in', async () => {
        serve([...THREE]);
        renderPage();

        await screen.findByRole('button', { name: 'More actions for Report A' });
        expect(cardNames()).toEqual(['Report A', 'Report B', 'Report C']);
        // The rail keeps the reader's own order.
        expect(within(rail()).getAllByRole('link').map((l) => l.textContent)).toEqual(['Report C', 'Report A', 'Report B']);
    });

    it('of the reader\'s own carries a ⋯ with Edit details… and Delete; another\'s shows only its pin', async () => {
        serve([...THREE]);
        const user = userEvent.setup();
        renderPage();

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Edit details…', 'Delete']);
        await user.keyboard('{Escape}');

        const others = within(card('Report B'));
        expect(others.getByRole('button', { name: /Report B/ })).toHaveAccessibleName('Unpin Report B');
        expect(others.getAllByRole('button')).toHaveLength(1);
    });

    it('is renamed with Edit details, and the cards and the rail read it again', async () => {
        const reports = [...THREE];
        const stub = serve(reports);
        const user = userEvent.setup();
        renderPage();

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        await user.click(screen.getByRole('menuitem', { name: 'Edit details…' }));
        const dialog = screen.getByRole('dialog', { name: 'Edit details' });
        expect(within(dialog).getByRole('checkbox', { name: 'Share with this ledger' })).toBeChecked();
        await user.clear(within(dialog).getByLabelText('Name'));
        await user.type(within(dialog).getByLabelText('Name'), 'Report D');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-a$/)[0]!.body).toEqual({
            name: 'Report D', description: 'What report A is for.', visibility: 'ledger',
        });
        // Alphabetical again, under its new name.
        expect(cardNames()).toEqual(['Report B', 'Report C', 'Report D']);
        expect(within(rail()).getByRole('link', { name: 'Report D' })).toBeInTheDocument();
    });

    it('says a name already used in the dialog, and keeps the card as it was', async () => {
        serve([...THREE], 'Report C');
        const user = userEvent.setup();
        renderPage();

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        await user.click(screen.getByRole('menuitem', { name: 'Edit details…' }));
        const dialog = screen.getByRole('dialog', { name: 'Edit details' });
        await user.clear(within(dialog).getByLabelText('Name'));
        await user.type(within(dialog).getByLabelText('Name'), 'Report C');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent('You already have a report named Report C.');
        expect(within(dialog).getByLabelText('Name')).toHaveAttribute('aria-invalid', 'true');
        expect(cardNames()).toEqual(['Report A', 'Report B', 'Report C']);
    });
});

describe('a saved report of its own kind', () => {
    const BROKERAGE = 'acct-0000-f1';
    const RETIREMENT = 'acct-0000-f2';
    const MORTGAGE = 'acct-0000-f3';
    const STOCK_B = 'sec-0000-a5';
    const YTD = { dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', windowAlign: true } as const;
    const PLACEHOLDERS = { measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding' } as const;
    const ACCOUNT_ROWS = [
        { id: BROKERAGE, name: 'Brokerage', accountType: 'investment' },
        { id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' },
        { id: MORTGAGE, name: 'Home Mortgage', accountType: 'loan' },
    ].map((a) => ({
        ...a, ledgerId: LEDGER, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
        feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false,
    }));
    const SECURITY_ROWS = [{
        id: STOCK_B, ticker: 'LCSB', cusip: null, name: 'Large-Cap Stock B', assetClass: null, exchange: null, isActive: true,
        totalQuantity: 45, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD',
    }];

    afterEach(() => {
        vi.useRealTimers();
    });

    it('says what it asks in its report\'s own words, its accounts and securities named, its as-of resolved today', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 10, 28, 12, 0, 0));
        const stub = serve([
            report('rep-nw', 'Net worth, monthly', { visibility: 'ledger', spec: { kind: 'net-worth', ...PLACEHOLDERS, ...YTD } }),
            report('rep-tg', 'Taxable gains this year', {
                description: 'For the tax return. Retirement account sales are left out.',
                spec: { kind: 'gains', ...PLACEHOLDERS, bucket: 'None', ...YTD, grouping: 'Security', taxTreatments: ['Taxable'] },
            }),
            report('rep-pf', 'Held last month', {
                spec: {
                    kind: 'portfolio', ...PLACEHOLDERS, asOf: 'EndOfLastMonth', grouping: 'Security',
                    accountIds: [BROKERAGE, RETIREMENT], securityIds: [STOCK_B],
                },
            }),
            report('rep-rt', 'Both brokerages', {
                spec: {
                    kind: 'returns', measure: 'Net', groupBy: 'Account', bucket: 'Month', dateMode: 'Sliding',
                    windowCount: 3, windowUnit: 'Year', windowAlign: true, accountIds: [BROKERAGE, RETIREMENT], showEachAccount: false,
                    returnsShow: 'index', view: 'chart',
                },
            }),
            report('rep-ln', 'Mortgage', { spec: { kind: 'loan-schedule', ...PLACEHOLDERS, loanAccountId: MORTGAGE } }),
        ])
            .on('GET', /\/accounts$/, ACCOUNT_ROWS)
            .on('GET', /\/securities$/, SECURITY_ROWS);
        renderPage();

        await screen.findByRole('button', { name: 'More actions for Net worth, monthly' });
        expect(within(card('Net worth, monthly')).getByText('Net worth · monthly · year to date')).toBeInTheDocument();
        expect(within(card('Taxable gains this year')).getByText('Capital gains · taxable accounts · by security · year to date'))
            .toBeInTheDocument();
        expect(await within(card('Held last month')).findByText(
            'Portfolio · Brokerage and Retirement Account · Large-Cap Stock B · by security · as of end of last month (2026-10-31)',
        )).toBeInTheDocument();
        // Returns names its accounts now that it has a filter of them.
        expect(within(card('Both brokerages')).getByText('Returns · Brokerage and Retirement Account · monthly · last 3 years'))
            .toBeInTheDocument();
        expect(within(card('Mortgage')).getByText('Loan schedule · Home Mortgage')).toBeInTheDocument();
        // Read once each, under the keys the reports read them by.
        expect(stub.callsTo('GET', /\/accounts$/)).toHaveLength(1);
        expect(stub.callsTo('GET', /\/securities$/)).toHaveLength(1);
    });

    it('opens the report it describes, its kind and its keys in the link', async () => {
        serve([report('rep-tg', 'Taxable gains this year', {
            spec: { kind: 'gains', ...PLACEHOLDERS, bucket: 'None', ...YTD, grouping: 'Security', taxTreatments: ['Taxable'] },
        })]);
        renderPage();

        await screen.findByRole('button', { name: 'More actions for Taxable gains this year' });
        const href = new URL(within(savedRegion()).getByRole('link', { name: /^Taxable gains this year/ }).getAttribute('href')!, 'http://x');
        expect(href.searchParams.get('kind')).toBe('gains');
        expect(href.searchParams.get('grouping')).toBe('Security');
        expect(href.searchParams.get('saved')).toBe('rep-tg');
    });

    it('reads no securities when no card names one', async () => {
        const stub = serve([report('rep-nw', 'Net worth, monthly', { spec: { kind: 'net-worth', ...PLACEHOLDERS, ...YTD } })]);
        renderPage();

        await screen.findByRole('button', { name: 'More actions for Net worth, monthly' });
        expect(stub.callsTo('GET', /\/securities$/)).toHaveLength(0);
        expect(stub.callsTo('GET', /\/accounts$/)).toHaveLength(0);
    });
});

describe('the catalog', () => {
    it('no longer says that net worth, balances and gains are not in Reports', async () => {
        serve([]);
        renderPage();

        await screen.findByRole('heading', { name: 'Reports', level: 2 });
        expect(screen.queryByText(/not in Reports yet/)).toBeNull();
    });

    it('lists every report of the catalog, in its order', async () => {
        serve([]);
        renderPage();

        const catalog = (await screen.findByRole('heading', { name: 'Reports', level: 2 })).closest('section')!;
        expect(within(catalog).getAllByRole('link').map((l) => l.firstElementChild!.textContent)).toEqual([
            'Income and Expenses', 'Transactions', 'Net worth', 'Account balances', 'Portfolio', 'Asset allocation',
            'Capital gains', 'Investment income', 'Returns', 'Holdings performance', 'Loan schedule',
        ]);
        expect(within(catalog).getByText('Every transaction in a range, filtered and sorted, ready to export.')).toBeInTheDocument();
    });
});
