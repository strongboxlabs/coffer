import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider,
} from '@tanstack/react-router';

import { PinnedReportsGroup } from '@/components/PinnedReportsGroup';
import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { ReportResult, ReportSpec, SavedReport } from '@/types/report';

import { ReportView } from './ReportView';
import { groupTotalsOf } from './reportTestFixtures';

/**
 * A saved report's header (ADR-0104 D3): "Edited" and Revert when the open
 * report differs from the saved one, its description under the title, Save for its
 * owner, and the owner's ⋯ with Edit details. Through the real page and the app's
 * own reading of the URL, the server mocked at fetch. Every name and figure is
 * invented.
 */

const LEDGER = 'ledger-1';
const OWNER = { id: 'user-1', username: 'owner', displayName: 'Owner A', isAdmin: false };

afterEach(() => {
    vi.unstubAllGlobals();
});

/** A parent and its child over one month, rolled up. */
const ROWS: ReportResult['rows'] = [
    { period: '2026-03', groupId: 'cat-p', groupName: 'Parent A', groupPath: ['Parent A'], parentId: null, amount: 90, currencyCode: 'USD' },
    { period: '2026-03', groupId: 'cat-c', groupName: 'Child A', groupPath: ['Parent A', 'Child A'], parentId: 'cat-p', amount: 60, currencyCode: 'USD' },
];
const SUMMARY: ReportResult = {
    rows: ROWS, total: 90, fromUtc: '2026-03-01T00:00:00Z', toUtc: '2026-04-01T00:00:00Z',
    periodTotals: [{ period: '2026-03', amount: 90 }], groupTotals: groupTotalsOf(ROWS), currencyCode: 'USD',
    periodCount: 1, averageTotal: 90, previous: null,
};

/** The stored spec as an older save or the Demo writes it: only what it set. */
const SPARSE = { measure: 'Spending', groupBy: 'Category', bucket: 'Month', rollup: true } as unknown as ReportSpec;

function saved(over: Partial<SavedReport> = {}): SavedReport {
    return {
        id: 'rep-1', name: 'Report A', description: 'What report A is for.', spec: SPARSE, visibility: 'ledger',
        ownerUserId: OWNER.id, ownerName: OWNER.displayName,
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...over,
    };
}

/** The report view route's own reading of the URL, as the app's router has it. */
function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

/**
 * The view at `search`, with `reports` the server's saved reports. A PATCH changes
 * the stored report as the server would and answers it; `taken` is a name a PATCH
 * or a POST is refused for, as one the owner already uses.
 */
function renderView(search: string, reports: SavedReport[], opts: { taken?: string; reader?: typeof OWNER } = {}) {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Household A', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, opts.reader ?? OWNER)
        .on('GET', /\/accounts$/, [])
        .on('GET', /\/reports\/summary$/, SUMMARY)
        .on('GET', /\/reports\/saved$/, () => reports)
        // Every saved report pinned, each pin carrying its report's name as the server's join does.
        .on('GET', /\/reports\/pins$/, () => reports.map((r, i) => ({
            savedReportId: r.id, catalogKey: null, name: r.name, spec: r.spec, sortOrder: i,
        })))
        .on('PATCH', /\/reports\/saved\/[^/]+$/, (call: StubbedCall) => {
            const body = call.body as Partial<SavedReport>;
            if (opts.taken !== undefined && body.name === opts.taken) {
                return problem(422, `You already have a report named ${opts.taken}.`, 'saved-report-name-taken');
            }
            const at = reports.findIndex((r) => r.id === call.path.split('/').at(-1));
            reports[at] = { ...reports[at]!, ...body };
            return reports[at];
        })
        .on('POST', /\/reports\/saved$/, problem(
            422, `You already have a report named ${opts.taken}.`, 'saved-report-name-taken',
        ));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    // The rail beside the view, as the app lays them out.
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
            createRoute({
                getParentRoute: () => root,
                path: '/ledgers/$ledgerId/reports/view',
                component: ReportView,
                validateSearch: appValidateSearch(),
            }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/reports/view?${search}`] }),
        context: { queryClient },
    });
    render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return { stub, router };
}

/** The saved report opened as its card opens it, with every default spelled out, as a control writes them. */
const OPENED = 'saved=rep-1&name=Report%20A&measure=Spending&groupBy=Category&bucket=Month&dateMode=Sliding'
    + '&windowCount=12&windowUnit=Month&windowAlign=true&rollup=true&view=table&chartStack=stacked';
const searchOf = (router: { state: { location: { search: unknown } } }) => router.state.location.search as Record<string, unknown>;
const title = () => screen.getByRole('heading', { level: 1 });
const rail = () => screen.getByRole('navigation', { name: 'Rail' });
/** Save as…'s own Save, in its form, beside the owner's Save. */
const saveAsSave = () => within(screen.getByLabelText('Name').closest('form')!).getByRole('button', { name: 'Save' });
const reads = (stub: FetchStub, path: RegExp) => stub.callsTo('GET', path).length;

describe('a saved report opened as it was saved', () => {
    it('reads as not edited, though its stored spec is sparse and the link spells out every default', async () => {
        renderView(OPENED, [saved()]);

        // Anchored on what the saved report's read draws: its description and the owner's Save.
        expect(await screen.findByText('What report A is for.')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(screen.queryByText('Edited')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Revert' })).toBeNull();
    });

    it('reads as not edited when its stored spec has the legacy one-tag filter the link opens as a list', async () => {
        // A tab older than the tags list saved `tagId`; its card's link carries it, and the
        // router reads it as `tagIds`.
        const legacy = { ...SPARSE, tagId: 'tag-a' } as unknown as ReportSpec;
        renderView(`${OPENED}&tagId=tag-a`, [saved({ spec: legacy })]);

        expect(await screen.findByText('What report A is for.')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(screen.queryByText('Edited')).toBeNull();
    });

    it('puts the description under the title, then the sentence saying what it asks', async () => {
        renderView(OPENED, [saved()]);

        const description = await screen.findByText('What report A is for.');
        const describer = screen.getByText(/^Expenses · by category/);
        expect(title().compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(description.compareDocumentPosition(describer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});

describe('a saved report whose controls have moved', () => {
    it('is Edited, and Revert puts the saved question back whole', async () => {
        const user = userEvent.setup();
        // Grouped by payee and filtered on an account since it was saved.
        const { router } = renderView(OPENED.replace('groupBy=Category', 'groupBy=Payee') + '&accountIds=acct-a', [saved()]);

        // On screen, not on paper: a printout is the report, not the state of the page.
        expect(await screen.findByText('Edited')).toHaveAttribute('data-print', 'hide');
        await user.click(screen.getByRole('button', { name: 'Revert' }));

        await waitFor(() => expect(searchOf(router).groupBy).toBe('Category'));
        expect(searchOf(router).accountIds).toBeUndefined();
        expect(searchOf(router).saved).toBe('rep-1');
        expect(screen.queryByText('Edited')).toBeNull();
        // Revert went with the difference; focus went on to Export, not to the page.
        expect(screen.queryByRole('button', { name: 'Revert' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Export' })).toHaveFocus();
    });

    it('counts Table or Chart and the sort; a folded row is not a change', async () => {
        const user = userEvent.setup();
        renderView(OPENED, [saved()]);
        await screen.findByText('What report A is for.');
        await screen.findByRole('table');

        await user.click(screen.getByRole('button', { name: 'Collapse all' }));
        // Folded: the child's row is gone, and the report is still the saved one.
        await waitFor(() => expect(screen.queryByRole('rowheader', { name: 'Child A' })).toBeNull());
        expect(screen.queryByText('Edited')).toBeNull();

        await user.click(within(screen.getByRole('columnheader', { name: 'Total' })).getByRole('button'));
        expect(await screen.findByText('Edited')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Revert' }));
        await waitFor(() => expect(screen.queryByText('Edited')).toBeNull());

        await user.click(screen.getByRole('button', { name: 'Chart' }));
        expect(await screen.findByText('Edited')).toBeInTheDocument();
    });

    it('is the saved report again once saved: Edited goes', async () => {
        const user = userEvent.setup();
        const reports = [saved()];
        const { stub } = renderView(OPENED.replace('groupBy=Category', 'groupBy=Payee'), reports);

        expect(await screen.findByText('Edited')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)).toHaveLength(1));
        await waitFor(() => expect(screen.queryByText('Edited')).toBeNull());
        expect(reports[0]!.spec.groupBy).toBe('Payee');
    });

    it('can be reverted by a reader it was shared with, who has no Save and no ⋯', async () => {
        const user = userEvent.setup();
        const { router } = renderView(
            OPENED.replace('groupBy=Category', 'groupBy=Payee'),
            [saved({ ownerUserId: 'user-2', ownerName: 'Member B' })],
        );

        expect(await screen.findByText('Edited')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Save as…' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Revert' }));
        await waitFor(() => expect(searchOf(router).groupBy).toBe('Category'));
    });
});

describe('Edit details from the header', () => {
    it('renames, describes and shares the report, and the title, the saved reports and the pins follow', async () => {
        const user = userEvent.setup();
        const reports = [saved({ visibility: 'private' })];
        const { stub, router } = renderView(OPENED, reports);

        await user.click(await screen.findByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Edit details…' }));
        const dialog = screen.getByRole('dialog', { name: 'Edit details' });
        expect(within(dialog).getByLabelText('Name')).toHaveValue('Report A');
        expect(within(dialog).getByLabelText('Description')).toHaveValue('What report A is for.');
        expect(within(dialog).getByText('Optional, up to 500 characters.')).toBeInTheDocument();
        expect(within(dialog).getByText('Everyone in Household A can open it; only you can change it.')).toBeInTheDocument();
        expect(within(dialog).getByRole('checkbox', { name: 'Share with this ledger' })).not.toBeChecked();
        expect(await within(rail()).findByRole('link', { name: 'Report A' })).toBeInTheDocument();
        const savedReads = reads(stub, /\/reports\/saved$/);
        const pinReads = reads(stub, /\/reports\/pins$/);

        await user.clear(within(dialog).getByLabelText('Name'));
        await user.type(within(dialog).getByLabelText('Name'), 'Report B');
        await user.clear(within(dialog).getByLabelText('Description'));
        await user.type(within(dialog).getByLabelText('Description'), 'Now report B.');
        await user.click(within(dialog).getByRole('checkbox', { name: 'Share with this ledger' }));
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/).map((c) => c.body)).toEqual([
            { name: 'Report B', description: 'Now report B.', visibility: 'ledger' },
        ]);
        // Both read again (ADR-0104 D3): the pins carry each saved report's name,
        // so the rail says the new one.
        expect(reads(stub, /\/reports\/saved$/)).toBeGreaterThan(savedReads);
        expect(reads(stub, /\/reports\/pins$/)).toBeGreaterThan(pinReads);
        expect(within(rail()).getByRole('link', { name: 'Report B' })).toBeInTheDocument();
        await waitFor(() => expect(title()).toHaveTextContent('Report B'));
        expect(searchOf(router).name).toBe('Report B');
        expect(screen.getByText('Now report B.')).toBeInTheDocument();
    });

    it('says a name already used under Name, keeps Save pressable, and drops the message with the name', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(OPENED, [saved()], { taken: 'Report Z' });

        await user.click(await screen.findByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Edit details…' }));
        const dialog = screen.getByRole('dialog', { name: 'Edit details' });
        const name = within(dialog).getByLabelText('Name');
        await user.clear(name);
        await user.type(name, 'Report Z');
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        const alert = await within(dialog).findByRole('alert');
        expect(alert).toHaveTextContent('You already have a report named Report Z.');
        expect(name).toHaveAttribute('aria-invalid', 'true');
        expect(name).toHaveAccessibleDescription('You already have a report named Report Z.');
        expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled();
        // The dialog stays, the name kept, the title unchanged.
        expect(screen.getByRole('dialog', { name: 'Edit details' })).toBe(dialog);
        expect(title()).toHaveTextContent('Report A');

        await user.type(name, ' 2');
        expect(within(dialog).queryByRole('alert')).toBeNull();
        expect(name).not.toHaveAttribute('aria-invalid');

        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)).toHaveLength(2);
        await waitFor(() => expect(title()).toHaveTextContent('Report Z 2'));
    });

    it('clears the description when its field is emptied', async () => {
        const user = userEvent.setup();
        const reports = [saved()];
        const { stub } = renderView(OPENED, reports);

        await user.click(await screen.findByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Edit details…' }));
        const dialog = screen.getByRole('dialog', { name: 'Edit details' });
        await user.clear(within(dialog).getByLabelText('Description'));
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect((stub.callsTo('PATCH', /\/reports\/saved\/rep-1$/)[0]!.body as { description: unknown }).description).toBeNull();
        // The title stays as the anchor the description's absence is read beside.
        expect(title()).toHaveTextContent('Report A');
        await waitFor(() => expect(screen.queryByText('What report A is for.')).toBeNull());
    });

    it('holds no more description than the server keeps', async () => {
        const user = userEvent.setup();
        renderView(OPENED, [saved({ description: null })]);

        await user.click(await screen.findByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Edit details…' }));
        const field = within(screen.getByRole('dialog', { name: 'Edit details' })).getByLabelText('Description');
        expect(field).toHaveAttribute('maxlength', '500');
    });

    it('sends nothing on Cancel, and gives focus back to the ⋯', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(OPENED, [saved()]);

        const more = await screen.findByRole('button', { name: 'More actions' });
        await user.click(more);
        await user.click(screen.getByRole('menuitem', { name: 'Edit details…' }));
        await user.type(within(screen.getByRole('dialog', { name: 'Edit details' })).getByLabelText('Name'), ' changed');
        await user.click(screen.getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('PATCH', /\/reports\/saved\//)).toHaveLength(0);
        expect(title()).toHaveTextContent('Report A');
        await waitFor(() => expect(more).toHaveFocus());
    });
});

describe('Save as… with a name already used', () => {
    it('says so, marks the name, and keeps Save pressable', async () => {
        const user = userEvent.setup();
        renderView(OPENED, [saved()], { taken: 'Report A (copy)' });

        await user.click(await screen.findByRole('button', { name: 'Save as…' }));
        const name = screen.getByLabelText('Name');
        // Seeded as a copy of the open report.
        expect(name).toHaveValue('Report A (copy)');
        await user.click(saveAsSave());

        expect(await screen.findByRole('alert')).toHaveTextContent('You already have a report named Report A (copy).');
        expect(name).toHaveAttribute('aria-invalid', 'true');
        expect(name).toHaveAccessibleDescription('You already have a report named Report A (copy).');
        expect(saveAsSave()).toBeEnabled();
    });

    it('carries the open report\'s description to the copy', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(OPENED, [saved()], { taken: 'none' });
        stub.on('POST', /\/reports\/saved$/, (call: StubbedCall) => ({ ...saved({ id: 'rep-2' }), ...(call.body as object) }));

        await user.click(await screen.findByRole('button', { name: 'Save as…' }));
        await user.click(saveAsSave());

        await waitFor(() => expect(stub.callsTo('POST', /\/reports\/saved$/)).toHaveLength(1));
        expect(stub.callsTo('POST', /\/reports\/saved$/)[0]!.body).toMatchObject({
            name: 'Report A (copy)', description: 'What report A is for.',
        });
    });
});

describe('the Transactions report, saved', () => {
    const TRANSACTIONS = {
        kind: 'transactions', measure: 'Spending', groupBy: 'Category', bucket: 'Month',
        dateMode: 'Sliding', windowCount: 3, windowUnit: 'Month', windowAlign: true,
    } as ReportSpec;
    const LINES = {
        lines: [], count: 0, total: null, currencyCode: 'USD', moneyIn: 0, moneyOut: 0, net: 0,
        fromUtc: '2026-08-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z', offset: 0, limit: 100, hasMore: false,
    };
    const opened = 'saved=rep-t&name=List%20A&kind=transactions&dateMode=Sliding&windowCount=3&windowUnit=Month'
        + '&windowAlign=true&sortBy=Date&sortDir=desc';

    it('reads its spelled-out default sort as no change, and a new sort as Edited', async () => {
        const user = userEvent.setup();
        const { stub } = renderView(opened, [saved({ id: 'rep-t', name: 'List A', spec: TRANSACTIONS, description: 'Every line, newest first.' })]);
        stub.on('GET', /\/reports\/lines$/, LINES);

        expect(await screen.findByText('Every line, newest first.')).toBeInTheDocument();
        expect(screen.queryByText('Edited')).toBeNull();

        await user.selectOptions(screen.getByLabelText('Sort'), 'Amount:desc');
        expect(await screen.findByText('Edited')).toBeInTheDocument();
    });
});
