import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider,
} from '@tanstack/react-router';

import { TagsPanel } from './TagsPanel';
import { mergeSummaryText } from './mergeSummary';
import { PinnedReportsGroup } from '@/components/PinnedReportsGroup';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { PinnedReport, ReportSpec, SavedReport } from '@/types/report';
import { ReportsPage } from '../reports/ReportsPage';
import { renderInRouter, testQueryClient } from '../structure/structureTestFixtures';

/**
 * A tag merge also repoints the saved reports that filtered on the merged-away
 * tag. The confirmation reads the count from the response, which counts only
 * the reports the merging user can see. Mocked at `fetch`: the response field
 * is not built on the server yet.
 */

const LEDGER = 'ledger-1';

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    // The reader's role: the row menu is only drawn for someone who can edit.
    stub.on('GET', /\/api\/ledgers$/, [{ id: LEDGER, name: 'Ledger', role: 'owner' }]);
    stub.on('GET', /\/tags$/, [
        { id: 'tag-a', name: 'Holiday', color: null, usageCount: 4, transactionCount: 4 },
        { id: 'tag-b', name: 'Travel', color: null, usageCount: 9, transactionCount: 9 },
    ]);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

async function mergeHolidayIntoTravel() {
    const qc = testQueryClient();
    renderInRouter(<TagsPanel ledgerId={LEDGER} />, qc);
    const row = (await screen.findByText('Holiday')).closest('li')!;
    // The row only answers a right-click once the role has been read.
    await waitFor(() => expect(qc.getQueryState(['ledgers'])?.status).toBe('success'));
    fireEvent.contextMenu(row);
    await userEvent.click(await screen.findByRole('menuitem', { name: /merge/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.selectOptions(within(dialog).getByLabelText('Merge into'), 'tag-b');
    await userEvent.click(within(dialog).getByRole('button', { name: /^merge$/i }));
}

describe('the merge dialog', () => {
    it('says how many assignments it moves, the figure the confirmation afterwards repeats', async () => {
        // "Holiday" is on 4 pairings; a register might show it on fewer transactions. The merge
        // repoints every pairing, so the dialog must name those, not the narrower count.
        stub.on('GET', /\/tags$/, [
            { id: 'tag-a', name: 'Holiday', color: null, usageCount: 4, transactionCount: 2 },
            { id: 'tag-b', name: 'Travel', color: null, usageCount: 9, transactionCount: 9 },
        ]);
        const qc = testQueryClient();
        renderInRouter(<TagsPanel ledgerId={LEDGER} />, qc);
        const row = (await screen.findByText('Holiday')).closest('li')!;
        await waitFor(() => expect(qc.getQueryState(['ledgers'])?.status).toBe('success'));
        fireEvent.contextMenu(row);
        await userEvent.click(await screen.findByRole('menuitem', { name: /merge/i }));
        const dialog = await screen.findByRole('dialog');
        await userEvent.selectOptions(within(dialog).getByLabelText('Merge into'), 'tag-b');

        expect(within(dialog).getByText('4 tag assignments')).toBeInTheDocument();
        expect(within(dialog).queryByText(/2 transactions/)).not.toBeInTheDocument();
    });
});

describe('the merge confirmation', () => {
    it('says how many saved reports now filter on the surviving tag', async () => {
        stub.on('POST', /\/tags\/tag-a\/merge$/, { transactionsRepointed: 4, savedReportsRepointed: 2 });
        await mergeHolidayIntoTravel();

        expect(await screen.findByRole('status')).toHaveTextContent(
            'Merged “Holiday” into “Travel”: 4 tag assignments moved; 2 saved reports now filter on “Travel”.',
        );
        expect(stub.callsTo('POST', /\/merge$/)[0]!.body).toEqual({ intoTagId: 'tag-b' });
    });

    it('leaves the reports out when none of the user\'s followed the merge', async () => {
        stub.on('POST', /\/tags\/tag-a\/merge$/, { transactionsRepointed: 1, savedReportsRepointed: 0 });
        await mergeHolidayIntoTravel();

        const status = await screen.findByRole('status');
        expect(status).toHaveTextContent('Merged “Holiday” into “Travel”: 1 tag assignment moved.');
        expect(status).not.toHaveTextContent('saved report');
    });

    it('waits for the response before confirming', async () => {
        // A fetch that holds the merge's response until released.
        let release: (v: unknown) => void = () => {};
        vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
            const path = new URL(String(input), 'http://localhost').pathname;
            if (path.endsWith('/api/ledgers')) {
                return new Response(JSON.stringify([{ id: LEDGER, name: 'Ledger', role: 'owner' }]), {
                    status: 200, headers: { 'Content-Type': 'application/json' },
                });
            }
            if (path.endsWith('/tags')) {
                return new Response(JSON.stringify([
                    { id: 'tag-a', name: 'Holiday', color: null, usageCount: 4, transactionCount: 4 },
                    { id: 'tag-b', name: 'Travel', color: null, usageCount: 9, transactionCount: 9 },
                ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
            }
            await new Promise((r) => { release = r; });
            return new Response(JSON.stringify({ transactionsRepointed: 4, savedReportsRepointed: 1 }), {
                status: 200, headers: { 'Content-Type': 'application/json' },
            });
        }));
        await mergeHolidayIntoTravel();

        // The list is on screen and the merge is in flight: no confirmation yet.
        expect(screen.getByText('Holiday')).toBeInTheDocument();
        expect(screen.queryByRole('status')).not.toBeInTheDocument();
        release(undefined);
        expect(await screen.findByRole('status')).toHaveTextContent('1 saved report now filters on “Travel”');
    });
});

describe('the rail after a merge', () => {
    // The Tags panel with the real rail beside it, as the app lays them out. The query
    // client never refetches on its own, so only an invalidation renews the rail's pins.
    function renderWithRail() {
        const qc = testQueryClient();
        const root = createRootRoute({
            component: () => (
                <>
                    <nav aria-label="Rail">
                        <PinnedReportsGroup ledgerId={LEDGER} pathname={`/ledgers/${LEDGER}/settings`} homeRef={{ current: null }} />
                    </nav>
                    <Outlet />
                </>
            ),
        });
        const router = createRouter({
            routeTree: root.addChildren([
                createRoute({ getParentRoute: () => root, path: '/', component: () => <TagsPanel ledgerId={LEDGER} /> }),
                createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports/view', component: () => <p>report</p> }),
                createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/tags/$tagId', component: () => <p>tag page</p> }),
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

    // The tags filter is a list: the link carries it as the router writes an array.
    const tagIdsOf = (link: HTMLElement): unknown =>
        JSON.parse(new URL(link.getAttribute('href')!, 'http://localhost').searchParams.get('tagIds') ?? 'null');

    it('opens a pinned report filtered on the merged-away tag on the surviving one', async () => {
        // The server repoints the saved report in the merge, and answers the pins from the
        // saved reports as they then are.
        let merged = false;
        const filteredOn = (tagId: string): ReportSpec => ({
            measure: 'Spending', groupBy: 'Category', bucket: 'Month',
            dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true, tagIds: [tagId],
        });
        stub.on('GET', /\/reports\/pins$/, (): PinnedReport[] => [{
            savedReportId: 'rep-a', catalogKey: null, name: 'Holiday spending',
            spec: filteredOn(merged ? 'tag-b' : 'tag-a'), sortOrder: 0,
        }]);
        stub.on('GET', /\/tags$/, () => [
            ...(merged ? [] : [{ id: 'tag-a', name: 'Holiday', color: null, usageCount: 4, transactionCount: 4 }]),
            { id: 'tag-b', name: 'Travel', color: null, usageCount: merged ? 13 : 9, transactionCount: merged ? 13 : 9 },
        ]);
        stub.on('POST', /\/tags\/tag-a\/merge$/, () => {
            merged = true;
            return { transactionsRepointed: 4, savedReportsRepointed: 1 };
        });
        const qc = renderWithRail();
        const rail = () => screen.getByRole('navigation', { name: 'Rail' });

        // The anchor: the pin opens its report on the tag it was saved with.
        const nav = await screen.findByRole('navigation', { name: 'Rail' });
        expect(tagIdsOf(await within(nav).findByRole('link', { name: 'Holiday spending' }))).toEqual(['tag-a']);

        const row = (await screen.findByText('Holiday')).closest('li')!;
        await waitFor(() => expect(qc.getQueryState(['ledgers'])?.status).toBe('success'));
        fireEvent.contextMenu(row);
        await userEvent.click(await screen.findByRole('menuitem', { name: /merge/i }));
        const dialog = await screen.findByRole('dialog');
        await userEvent.selectOptions(within(dialog).getByLabelText('Merge into'), 'tag-b');
        await userEvent.click(within(dialog).getByRole('button', { name: /^merge$/i }));
        expect(await screen.findByRole('status')).toHaveTextContent('1 saved report now filters on “Travel”');

        await waitFor(() => expect(
            tagIdsOf(within(rail()).getByRole('link', { name: 'Holiday spending' })),
        ).toEqual(['tag-b']));
    });
});

describe('the saved reports after a merge', () => {
    // The Tags panel with the real Reports landing beside it, both at a ledger's path so
    // the landing reads its ledger from the URL as it does in the app. The query client
    // never refetches on its own, so only an invalidation renews the landing's saved
    // reports, which the home tiles read under the same key.
    function renderWithLanding() {
        const qc = testQueryClient();
        const root = createRootRoute();
        const router = createRouter({
            routeTree: root.addChildren([
                createRoute({
                    getParentRoute: () => root,
                    path: '/ledgers/$ledgerId/settings',
                    component: () => (
                        <>
                            <section aria-label="Tags tab"><TagsPanel ledgerId={LEDGER} /></section>
                            <ReportsPage />
                        </>
                    ),
                }),
                createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId', component: () => <p>ledger</p> }),
                createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports/view', component: () => <p>report</p> }),
                createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/tags/$tagId', component: () => <p>tag page</p> }),
            ]),
            history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/settings`] }),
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

    // The tags filter is a list: the link carries it as the router writes an array.
    const tagIdsOf = (link: HTMLElement): unknown =>
        JSON.parse(new URL(link.getAttribute('href')!, 'http://localhost').searchParams.get('tagIds') ?? 'null');

    it('opens a saved report filtered on the merged-away tag on the surviving one', async () => {
        // The server repoints the saved report in the merge, and answers the saved reports
        // as they then are. A card read before the merge and kept would open the report on
        // a tag that no longer exists, and a Save from there would write that tag back.
        let merged = false;
        const saved = (): SavedReport[] => [{
            id: 'rep-a', name: 'Holiday spending', description: null,
            spec: {
                measure: 'Spending', groupBy: 'Category', bucket: 'Month',
                dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true,
                tagIds: [merged ? 'tag-b' : 'tag-a'],
            },
            visibility: 'private', ownerUserId: 'user-1', ownerName: 'Reader',
            createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
        }];
        stub.on('GET', /^\/api\/auth\/me$/, { id: 'user-1', username: 'reader', displayName: 'Reader', isAdmin: false });
        stub.on('GET', /\/reports\/saved$/, saved);
        stub.on('GET', /\/reports\/pins$/, []);
        stub.on('GET', /\/tags$/, () => [
            ...(merged ? [] : [{ id: 'tag-a', name: 'Holiday', color: null, usageCount: 4, transactionCount: 4 }]),
            { id: 'tag-b', name: 'Travel', color: null, usageCount: merged ? 13 : 9, transactionCount: merged ? 13 : 9 },
        ]);
        stub.on('POST', /\/tags\/tag-a\/merge$/, () => {
            merged = true;
            return { transactionsRepointed: 4, savedReportsRepointed: 1 };
        });
        const qc = renderWithLanding();
        const savedCards = () => screen.getByRole('group', { name: 'Saved reports' });

        // The anchor: the card opens its report on the tag it was saved with.
        const card = await within(await screen.findByRole('group', { name: 'Saved reports' }))
            .findByRole('link', { name: /Holiday spending/ });
        expect(tagIdsOf(card)).toEqual(['tag-a']);

        const tagsTab = screen.getByRole('region', { name: 'Tags tab' });
        const row = (await within(tagsTab).findByText('Holiday')).closest('li')!;
        await waitFor(() => expect(qc.getQueryState(['ledgers'])?.status).toBe('success'));
        fireEvent.contextMenu(row);
        await userEvent.click(await screen.findByRole('menuitem', { name: /merge/i }));
        const dialog = await screen.findByRole('dialog');
        await userEvent.selectOptions(within(dialog).getByLabelText('Merge into'), 'tag-b');
        await userEvent.click(within(dialog).getByRole('button', { name: /^merge$/i }));
        expect(await within(tagsTab).findByRole('status')).toHaveTextContent('1 saved report now filters on “Travel”');

        await waitFor(() => expect(
            tagIdsOf(within(savedCards()).getByRole('link', { name: /Holiday spending/ })),
        ).toEqual(['tag-b']));
    });
});

describe('mergeSummaryText', () => {
    it('agrees in number', () => {
        expect(mergeSummaryText({ from: 'a', into: 'b', assignmentsMoved: 1, savedReportsRepointed: 1 }))
            .toBe('Merged “a” into “b”: 1 tag assignment moved; 1 saved report now filters on “b”.');
    });
});
