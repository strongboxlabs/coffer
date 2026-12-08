import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import {
    createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider,
} from '@tanstack/react-router';

import { CategoriesPanel } from './CategoriesPanel';
import { PinnedReportsGroup } from '@/components/PinnedReportsGroup';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary, CategoryNode } from '@/lib/types';
import type { PinnedReport, ReportSpec } from '@/types/report';
import { LEDGER_ID, testQueryClient } from '../structure/structureTestFixtures';

/**
 * A category merge also repoints the saved reports that filtered on the merged-away
 * category (ADR-0104 D3). The confirmation says how many of the merging user's
 * followed, and the saved reports and the rail's pins, which carry each report's
 * spec, are read again. The server mocked at `fetch`. Every name and figure is
 * invented.
 */

const node = (id: string, name: string, transactionCount: number): CategoryNode => ({
    id, name, parentId: null, isSystem: false, isActive: true, categoryKind: 'expense',
    transactionCount, childCount: 0, total: 0,
} as CategoryNode);

const asAccount = (c: CategoryNode): AccountSummary => ({
    id: c.id, ledgerId: LEDGER_ID, parentId: c.parentId, name: c.name, accountType: 'category',
    categoryKind: c.categoryKind, currencyCode: 'USD', isActive: c.isActive, isSystem: c.isSystem,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, isTradeCommission: false,
    institutionName: null,
} as AccountSummary);

const A = node('cat-a', 'Category A', 4);
const B = node('cat-b', 'Category B', 9);

let stub: FetchStub;
let merged: boolean;
beforeEach(() => {
    merged = false;
    // The sections open, as a reader looking at their categories has them.
    for (const kind of ['income', 'expense', 'adjustment']) {
        window.localStorage.setItem(`coffer.categories.${LEDGER_ID}.${kind}.expanded`, 'true');
    }
    stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER_ID, name: 'Ledger', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /\/categories$/, () => ({ categories: merged ? [B] : [A, B], currencyCode: 'USD' }))
        .on('GET', /\/accounts$/, () => (merged ? [B] : [A, B]).map(asAccount));
});
afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
});

/** The panel with the real rail beside it, as the app lays them out. Only an invalidation renews a read. */
function renderWithRail() {
    const qc = testQueryClient();
    const root = createRootRoute({
        component: () => (
            <>
                <nav aria-label="Rail">
                    <PinnedReportsGroup ledgerId={LEDGER_ID} pathname={`/ledgers/${LEDGER_ID}/settings`} homeRef={{ current: null }} />
                </nav>
                <Outlet />
            </>
        ),
    });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/', component: () => <CategoriesPanel ledgerId={LEDGER_ID} /> }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports/view', component: () => <p>report</p> }),
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/accounts/$accountId', component: () => <p>register</p> }),
        ]),
        history: createMemoryHistory({ initialEntries: ['/'] }),
        context: { queryClient: qc },
    });
    render(
        <QueryClientProvider client={qc}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
    return qc;
}

/** Merge Category A into Category B from its row's menu; `seed` runs once the panel is drawn. */
async function mergeAIntoB(
    answer: { savedReportsRepointed: number; transactionsMoved?: number; childrenReparented?: number },
    seed: (qc: QueryClient) => void = () => {},
) {
    stub.on('POST', /\/categories\/cat-a\/merge$/, () => {
        merged = true;
        return {
            transactionsMoved: answer.transactionsMoved ?? 4, childrenReparented: answer.childrenReparented ?? 0,
            dryRun: false, budgetTargetsMoved: 0, budgetTargetsDropped: 0, savedReportsRepointed: answer.savedReportsRepointed,
        };
    });
    const qc = renderWithRail();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Category A' }));
    seed(qc);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Merge…' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: 'Category B' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    return qc;
}

describe('the merge confirmation', () => {
    it('says what moved and how many saved reports now filter on the surviving category', async () => {
        stub.on('GET', /\/reports\/pins$/, []);
        await mergeAIntoB({ savedReportsRepointed: 2 });

        expect(await screen.findByRole('status')).toHaveTextContent(
            'Merged “Category A” into “Category B”: 4 transactions moved; 2 saved reports now filter on “Category B”.',
        );
        expect(stub.callsTo('POST', /\/merge$/)[0]!.body).toEqual({ targetId: 'cat-b' });
    });

    it('names the sub-categories that moved too, and leaves the reports out when none followed', async () => {
        stub.on('GET', /\/reports\/pins$/, []);
        await mergeAIntoB({ savedReportsRepointed: 0, transactionsMoved: 1, childrenReparented: 1 });

        const status = await screen.findByRole('status');
        expect(status).toHaveTextContent('Merged “Category A” into “Category B”: 1 transaction and 1 sub-category moved.');
        expect(status).not.toHaveTextContent('saved report');
    });
});

describe('the saved reports and the rail after a merge', () => {
    const filteredOn = (categoryId: string): ReportSpec => ({
        measure: 'Spending', groupBy: 'Category', bucket: 'Month',
        dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true, categoryIds: [categoryId],
    });
    // The category filter is a list: the link carries it as the router writes an array.
    const categoryIdsOf = (link: HTMLElement): unknown =>
        JSON.parse(new URL(link.getAttribute('href')!, 'http://localhost').searchParams.get('categoryIds') ?? 'null');

    it('opens a pinned report filtered on the merged-away category on the surviving one', async () => {
        // The server repoints the saved report in the merge, and answers the pins from the
        // saved reports as they then are. A pin kept from before would open its report on
        // a category that no longer takes postings, and a Save from there would write it back.
        stub.on('GET', /\/reports\/pins$/, (): PinnedReport[] => [{
            savedReportId: 'rep-a', catalogKey: null, name: 'Report A',
            spec: filteredOn(merged ? 'cat-b' : 'cat-a'), sortOrder: 0,
        }]);
        const rail = () => screen.getByRole('navigation', { name: 'Rail' });
        const pin = async () => within(rail()).findByRole('link', { name: 'Report A' });

        await mergeAIntoB({ savedReportsRepointed: 1 });
        expect(await screen.findByRole('status')).toHaveTextContent('1 saved report now filters on “Category B”');

        await waitFor(async () => expect(categoryIdsOf(await pin())).toEqual(['cat-b']));
    });

    it('reads the saved reports again, which the Reports page and the home tiles share', async () => {
        stub.on('GET', /\/reports\/pins$/, []);
        let before: boolean | undefined;
        const qc = await mergeAIntoB({ savedReportsRepointed: 1 }, (client) => {
            client.setQueryData(['saved-reports', LEDGER_ID], []);
            before = client.getQueryState(['saved-reports', LEDGER_ID])?.isInvalidated;
        });

        await screen.findByRole('status');
        expect(before).toBe(false);
        expect(qc.getQueryState(['saved-reports', LEDGER_ID])?.isInvalidated).toBe(true);
    });
});
