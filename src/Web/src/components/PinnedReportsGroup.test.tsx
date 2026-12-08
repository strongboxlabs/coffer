import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { PinnedReport, ReportSpec } from '@/types/report';

import { PinnedReportsGroup } from './PinnedReportsGroup';

/**
 * The reader's pinned reports in the rail (ADR-0104 D2 and D3): dragged to a new
 * place in their own list, or moved with Move up / Move down in the open report's
 * ⋯ menu; unpinned from the same menu. The rail shows a new order at once, sends
 * the whole list, and puts the old order back with a notice when the server
 * refuses it. The real rail, the server mocked at `fetch`. Every name is invented.
 */

const LEDGER = 'ledger-1';
const SPEC: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true,
};

const savedPin = (id: string, name: string): PinnedReport =>
    ({ savedReportId: id, catalogKey: null, name, spec: SPEC, sortOrder: 0 });
const catalogPin = (key: string): PinnedReport =>
    ({ savedReportId: null, catalogKey: key, name: null, spec: null, sortOrder: 0 });

/** The server's detail when an order does not name exactly the reader's pins (`report-pins-order-stale`). */
const STALE_ORDER = 'Your pinned reports changed since this list was read. Here they are as they are now.';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
});

/** A server holding `pins` in order: a reorder puts them in the order sent, an unpin drops one. */
function serve(pins: PinnedReport[]): FetchStub {
    const stub = stubFetch().on('GET', /\/reports\/pins$/, () => pins.map((p, i) => ({ ...p, sortOrder: i })));
    stub.on('PUT', /\/reports\/pins\/order$/, (call: StubbedCall) => {
        const order = (call.body as { pins: { savedReportId?: string; catalogKey?: string }[] }).pins;
        const next = order.map((o) => pins.find((p) => (o.savedReportId ?? null) === p.savedReportId && (o.catalogKey ?? null) === p.catalogKey)!);
        pins.splice(0, pins.length, ...next);
        return undefined;
    });
    stub.on('DELETE', /\/reports\/pins\/saved\/[^/]+$/, (call: StubbedCall) => {
        const id = call.path.split('/').at(-1);
        pins.splice(pins.findIndex((p) => p.savedReportId === id), 1);
        return undefined;
    });
    return stub;
}

/**
 * The rail beside the Reports destination, with `open` the saved report whose view
 * is open (the rail reads which one from the page's own address), or none.
 */
function renderRail(open: string | null) {
    const pathname = open === null ? `/ledgers/${LEDGER}/reports` : `/ledgers/${LEDGER}/reports/view`;
    window.history.replaceState(null, '', open === null ? pathname : `${pathname}?saved=${open}`);
    const home = createRef<HTMLAnchorElement>();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const root = createRootRoute({
        component: () => (
            <nav aria-label="Rail">
                <a ref={home} href={`/ledgers/${LEDGER}/reports`}>Reports</a>
                <PinnedReportsGroup ledgerId={LEDGER} pathname={pathname} homeRef={home} />
            </nav>
        ),
    });
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports', component: () => null }),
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
    return { home };
}

const savedList = () => screen.getByRole('list', { name: 'Pinned saved reports' });
/** The saved pins as the rail draws them, in order. */
const savedEntries = () => within(savedList()).getAllByRole('link').map((l) => l.textContent);
const link = (name: string) => within(screen.getByRole('navigation', { name: 'Rail' })).getByRole('link', { name });
const sentOrder = (stub: FetchStub) => stub.callsTo('PUT', /\/reports\/pins\/order$/)
    .map((c) => (c.body as { pins: { savedReportId?: string; catalogKey?: string }[] }).pins
        .map((p) => p.savedReportId ?? p.catalogKey));
const dataTransfer = () => ({ setData: vi.fn(), effectAllowed: '', dropEffect: '' });

describe('the open report\'s pin', () => {
    it('carries the ⋯ menu; the other pins reserve its place', async () => {
        serve([savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B')]);
        renderRail('rep-b');

        expect(await screen.findByRole('button', { name: 'More actions for Report B' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More actions for Report A' })).toBeNull();
    });

    it('moves down one place with Move down, at once, and keeps focus on its ⋯', async () => {
        // A browser drops focus to the page when the element holding it is moved in
        // the page (the focus fixup rule); jsdom keeps it. Modelled here, since the
        // row React moves on a Move down is the one whose ⋯ holds focus: the row is
        // moved, not drawn anew, so React gives the focus back.
        for (const method of ['insertBefore', 'appendChild'] as const) {
            const original = Node.prototype[method] as (this: Node, ...args: Node[]) => Node;
            vi.spyOn(Node.prototype, method).mockImplementation(function (this: Node, ...args: Node[]) {
                const active = document.activeElement;
                if (active instanceof HTMLElement && args[0]!.isConnected && args[0]!.contains(active)) active.blur();
                return original.apply(this, args);
            } as never);
        }
        let land!: () => void;
        const held = new Promise<void>((resolve) => { land = resolve; });
        const stub = serve([savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B'), savedPin('rep-c', 'Report C')]);
        stub.on('PUT', /\/reports\/pins\/order$/, () => held.then(() => undefined));
        const user = userEvent.setup();
        renderRail('rep-a');

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        await user.click(screen.getByRole('menuitem', { name: 'Move down' }));

        // Drawn in the new order while the server has not yet answered.
        await waitFor(() => expect(savedEntries()).toEqual(['Report B', 'Report A', 'Report C']));
        expect(sentOrder(stub)).toEqual([['rep-b', 'rep-a', 'rep-c']]);
        await waitFor(() => expect(screen.getByRole('button', { name: 'More actions for Report A' })).toHaveFocus());

        await act(async () => { land(); await held; });
    });

    it('moves up one place with Move up, the keyboard\'s way', async () => {
        const stub = serve([savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B'), savedPin('rep-c', 'Report C')]);
        const user = userEvent.setup();
        renderRail('rep-c');

        const kebab = await screen.findByRole('button', { name: 'More actions for Report C' });
        kebab.focus();
        await user.keyboard('{Enter}');
        // Move up is the first choice: Enter takes it.
        expect(screen.getByRole('menuitem', { name: 'Move up' })).toBeEnabled();
        await user.keyboard('{Enter}');

        await waitFor(() => expect(savedEntries()).toEqual(['Report A', 'Report C', 'Report B']));
        expect(sentOrder(stub)).toEqual([['rep-a', 'rep-c', 'rep-b']]);
        await waitFor(() => expect(screen.getByRole('button', { name: 'More actions for Report C' })).toHaveFocus());
    });

    it('offers no Move up at the top of its list', async () => {
        serve([savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B')]);
        const user = userEvent.setup();
        renderRail('rep-a');

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        expect(screen.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
        expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeEnabled();
    });

    it('offers no Move down at the bottom of its list', async () => {
        serve([savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B')]);
        const user = userEvent.setup();
        renderRail('rep-b');

        await user.click(await screen.findByRole('button', { name: 'More actions for Report B' }));
        expect(screen.getByRole('menuitem', { name: 'Move up' })).toBeEnabled();
        expect(screen.getByRole('menuitem', { name: 'Move down' })).toBeDisabled();
    });

    it('never moves a saved pin past a catalog one: each list moves within itself', async () => {
        const stub = serve([catalogPin('transactions'), savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B')]);
        const user = userEvent.setup();
        renderRail('rep-a');

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        // Report A is the first SAVED pin, whatever catalog pins sit above it.
        expect(screen.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
        await user.click(screen.getByRole('menuitem', { name: 'Move down' }));

        await waitFor(() => expect(savedEntries()).toEqual(['Report B', 'Report A']));
        // The whole list goes, the catalog pin in its place.
        expect(sentOrder(stub)).toEqual([['transactions', 'rep-b', 'rep-a']]);
    });

    it('puts the old order back at once, says the server\'s reason and reads the pins again when the order is refused', async () => {
        const pins = [savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B')];
        const stub = serve(pins);
        // A rail read before a pin was added or removed elsewhere: the server's business-rule refusal.
        stub.on('PUT', /\/reports\/pins\/order$/, problem(422, STALE_ORDER, 'report-pins-order-stale'));
        // The pins are read once; the read after the refusal is still on its way, so
        // only the rail's own copy of the old order can put it back.
        let reads = 0;
        stub.on('GET', /\/reports\/pins$/, () => (reads++ === 0
            ? pins.map((p, i) => ({ ...p, sortOrder: i }))
            : new Promise<never>(() => {})));
        const user = userEvent.setup();
        renderRail('rep-a');

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        await user.click(screen.getByRole('menuitem', { name: 'Move down' }));

        expect(await screen.findByRole('alert')).toHaveTextContent(`Could not move Report A: ${STALE_ORDER}`);
        expect(savedEntries()).toEqual(['Report A', 'Report B']);
        // And the pins as they now are are asked for.
        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/pins$/)).toHaveLength(2));
    });

    it('leaves the rail with Unpin, and focus goes to the next pin', async () => {
        const stub = serve([savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B'), savedPin('rep-c', 'Report C')]);
        const user = userEvent.setup();
        renderRail('rep-b');

        await user.click(await screen.findByRole('button', { name: 'More actions for Report B' }));
        await user.click(screen.getByRole('menuitem', { name: 'Unpin' }));

        await waitFor(() => expect(savedEntries()).toEqual(['Report A', 'Report C']));
        expect(stub.callsTo('DELETE', /\/reports\/pins\/saved\/rep-b$/)).toHaveLength(1);
        await waitFor(() => expect(link('Report C')).toHaveFocus());
    });

    it('gives focus to Reports when the last pin is unpinned', async () => {
        serve([savedPin('rep-a', 'Report A')]);
        const user = userEvent.setup();
        const { home } = renderRail('rep-a');

        await user.click(await screen.findByRole('button', { name: 'More actions for Report A' }));
        await user.click(screen.getByRole('menuitem', { name: 'Unpin' }));

        await waitFor(() => expect(screen.queryByRole('list', { name: 'Pinned saved reports' })).toBeNull());
        await waitFor(() => expect(home.current).toHaveFocus());
    });
});

describe('any pin', () => {
    it('opens the same menu on a right-click, the accelerator', async () => {
        const stub = serve([savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B')]);
        const user = userEvent.setup();
        renderRail(null);

        fireEvent.contextMenu(await screen.findByRole('link', { name: 'Report B' }));
        await user.click(screen.getByRole('menuitem', { name: 'Move up' }));

        await waitFor(() => expect(savedEntries()).toEqual(['Report B', 'Report A']));
        expect(sentOrder(stub)).toEqual([['rep-b', 'rep-a']]);
    });

    it('is dragged onto another pin of its list and takes its place, the line showing where', async () => {
        const stub = serve([savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B'), savedPin('rep-c', 'Report C')]);
        renderRail(null);
        await screen.findByRole('link', { name: 'Report A' });
        const row = (name: string) => link(name).closest('li')!;

        fireEvent.dragStart(link('Report A'), { dataTransfer: dataTransfer() });
        fireEvent.dragOver(link('Report C'), { dataTransfer: dataTransfer() });
        // Coming from above, it lands below Report C: the line is drawn at its foot.
        expect(row('Report C').querySelector('.bottom-0 .bg-accent')).not.toBeNull();
        fireEvent.drop(link('Report C'), { dataTransfer: dataTransfer() });

        await waitFor(() => expect(savedEntries()).toEqual(['Report B', 'Report C', 'Report A']));
        expect(sentOrder(stub)).toEqual([['rep-b', 'rep-c', 'rep-a']]);
    });

    it('is not taken by a pin of the other list', async () => {
        const stub = serve([catalogPin('transactions'), savedPin('rep-a', 'Report A'), savedPin('rep-b', 'Report B')]);
        renderRail(null);
        await screen.findByRole('link', { name: 'Report A' });

        fireEvent.dragStart(link('Report A'), { dataTransfer: dataTransfer() });
        // A row that refuses a drop leaves dragover alone, so the browser shows
        // no-drop; a row of its own list takes it (dispatch answers false).
        expect(fireEvent.dragOver(link('Transactions'), { dataTransfer: dataTransfer() })).toBe(true);
        expect(fireEvent.dragOver(link('Report B'), { dataTransfer: dataTransfer() })).toBe(false);
        fireEvent.drop(link('Transactions'), { dataTransfer: dataTransfer() });
        // The drop on a row of its own list, after, is the anchor for the refusal above.
        fireEvent.dragStart(link('Report A'), { dataTransfer: dataTransfer() });
        fireEvent.drop(link('Report B'), { dataTransfer: dataTransfer() });

        await waitFor(() => expect(sentOrder(stub)).toEqual([['transactions', 'rep-b', 'rep-a']]));
    });
});
