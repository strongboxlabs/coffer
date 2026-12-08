import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider,
} from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';

import { ReportSidePanel } from './ReportSidePanel';

/**
 * The side panel the balance, investment and loan reports open a figure in
 * (ADR-0118 D4): a title, a figure or a line under it, the rows, and a footer of the count,
 * Export CSV and, where one fits, a link to open the rows as a report of their own.
 * Esc and its ✕ close it, and focus goes back to the figure that opened it, as PR 1's
 * DrillPanel does. Every name and figure is invented.
 */

const LEDGER = 'ledger-1';

let saved: { name: string; blob: Blob }[] = [];
beforeEach(() => {
    saved = [];
    const blobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => { blobs.push(b); return `blob:${blobs.length}`; } });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        if (this.download) saved.push({ name: this.download, blob: blobs[Number(this.getAttribute('href')!.slice('blob:'.length)) - 1]! });
    });
});
afterEach(() => {
    vi.restoreAllMocks();
});

const textOf = (blob: Blob) => new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.readAsText(blob);
});

/** A report with two figures, each opening the panel, as a view does. */
function Report({ panel }: { panel: (which: string, close: () => void) => ReactNode }) {
    const [open, setOpen] = useState<string | null>(null);
    return (
        <div className="relative">
            <button type="button" onClick={() => setOpen('2026-10-31')}>$323,795.13</button>
            <button type="button" onClick={() => setOpen('2026-09-30')}>$316,917.09</button>
            <button type="button">Range</button>
            {open !== null ? panel(open, () => setOpen(null)) : null}
        </div>
    );
}

function renderReport(panel: (which: string, close: () => void) => ReactNode) {
    const qc = new QueryClient();
    const root = createRootRoute();
    const router = createRouter({
        routeTree: root.addChildren([
            createRoute({ getParentRoute: () => root, path: '/ledgers/$ledgerId/reports/view', component: () => <Report panel={panel} /> }),
        ]),
        history: createMemoryHistory({ initialEntries: [`/ledgers/${LEDGER}/reports/view?kind=net-worth`] }),
        context: { queryClient: qc },
    });
    render(
        <QueryClientProvider client={qc}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

const balancesPanel = (day: string, close: () => void, csv: () => string | Promise<string> = () => 'Account,Balance\r\n') => (
    <ReportSidePanel
        title={`Balances on ${day}`}
        openKey={day}
        figure={{ label: 'Net worth', value: '$323,795.13' }}
        closeLabel="Close balances"
        onClose={close}
        count="8 accounts"
        exportCsv={{ fileName: `Net worth - balances ${day}.csv`, build: csv, failure: 'Could not export these balances.' }}
        openAs={{
            ledgerId: LEDGER,
            label: 'Open as Account balances report',
            search: { kind: 'balances', asOf: day, grouping: 'Type' },
        }}
    >
        <table aria-label="Balances">
            <tbody><tr><td>Everyday Checking</td><td>$3,902.15</td></tr></tbody>
        </table>
        <p>Bank subtotal includes Club Treasury, which net worth leaves out.</p>
    </ReportSidePanel>
);

describe('ReportSidePanel', () => {
    it('is a region named by its title, with its figure, its rows, and its footer', async () => {
        const user = userEvent.setup();
        renderReport(balancesPanel);

        await user.click(await screen.findByRole('button', { name: '$323,795.13' }));

        const panel = screen.getByRole('complementary', { name: 'Balances on 2026-10-31' });
        expect(within(panel).getByRole('heading', { level: 2, name: 'Balances on 2026-10-31' })).toBeInTheDocument();
        expect(within(panel).getByText('Net worth')).toBeInTheDocument();
        expect(within(panel).getByText('$323,795.13')).toBeInTheDocument();
        expect(within(panel).getByRole('table', { name: 'Balances' })).toBeInTheDocument();
        expect(within(panel).getByRole('status')).toHaveTextContent('8 accounts');
        expect(within(panel).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
        const openAs = within(panel).getByRole('link', { name: 'Open as Account balances report' });
        const href = new URL(openAs.getAttribute('href')!, 'http://x');
        expect(href.pathname).toBe(`/ledgers/${LEDGER}/reports/view`);
        expect(Object.fromEntries(href.searchParams)).toMatchObject({ kind: 'balances', asOf: '2026-10-31', grouping: 'Type' });
        // On paper the panel prints as the drill does; its controls do not.
        expect(panel).toHaveAttribute('data-print', 'drill');
    });

    it('says a line under its title where it has no one figure', async () => {
        const user = userEvent.setup();
        renderReport((day, close) => (
            <ReportSidePanel
                title="US Total Market Index · lots on 2026-10-31"
                subtitle="590 shares · value $87,438.00"
                openKey={day}
                closeLabel="Close lots"
                onClose={close}
                count="Showing all 4"
            >
                <p>rows</p>
            </ReportSidePanel>
        ));

        await user.click(await screen.findByRole('button', { name: '$323,795.13' }));

        const panel = screen.getByRole('complementary', { name: 'US Total Market Index · lots on 2026-10-31' });
        expect(within(panel).getByText('590 shares · value $87,438.00')).toBeInTheDocument();
        expect(within(panel).getByRole('status')).toHaveTextContent('Showing all 4');
        // No export and no report to open: neither is offered.
        expect(within(panel).queryByRole('button', { name: 'Export CSV' })).toBeNull();
        expect(within(panel).queryByRole('link')).toBeNull();
    });

    it('closes on its ✕ and on Esc, and hands focus back to the figure that opened it', async () => {
        const user = userEvent.setup();
        renderReport(balancesPanel);

        const figure = await screen.findByRole('button', { name: '$323,795.13' });
        await user.click(figure);
        await user.click(screen.getByRole('button', { name: 'Close balances' }));
        expect(screen.queryByRole('complementary')).toBeNull();
        expect(figure).toHaveFocus();

        await user.click(figure);
        screen.getByRole('button', { name: 'Close balances' }).focus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('complementary')).toBeNull();
        expect(figure).toHaveFocus();
    });

    it('closes on Esc from the page too', async () => {
        const user = userEvent.setup();
        renderReport(balancesPanel);

        await user.click(await screen.findByRole('button', { name: '$323,795.13' }));
        await user.click(screen.getByRole('button', { name: 'Range' }));
        await user.keyboard('{Escape}');

        expect(screen.queryByRole('complementary')).toBeNull();
    });

    it('goes back to the figure clicked last when another figure replaced what it shows', async () => {
        const user = userEvent.setup();
        renderReport(balancesPanel);

        await user.click(await screen.findByRole('button', { name: '$323,795.13' }));
        const second = screen.getByRole('button', { name: '$316,917.09' });
        await user.click(second);
        expect(screen.getByRole('complementary', { name: 'Balances on 2026-09-30' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Close balances' }));

        expect(second).toHaveFocus();
    });

    it('saves its rows as CSV under the file name it is given', async () => {
        const user = userEvent.setup();
        renderReport((day, close) => balancesPanel(day, close, () => 'Account,Balance\r\nEveryday Checking,3902.15\r\n'));

        await user.click(await screen.findByRole('button', { name: '$323,795.13' }));
        await user.click(screen.getByRole('button', { name: 'Export CSV' }));

        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Net worth - balances 2026-10-31.csv');
        expect(await textOf(saved[0]!.blob)).toContain('Everyday Checking,3902.15');
    });

    it('says a failed export in its footer', async () => {
        const user = userEvent.setup();
        renderReport((day, close) => balancesPanel(day, close, () => Promise.reject(new Error('offline'))));

        await user.click(await screen.findByRole('button', { name: '$323,795.13' }));
        await user.click(screen.getByRole('button', { name: 'Export CSV' }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/offline|Could not export these balances\./);
        expect(saved).toHaveLength(0);
    });
});
