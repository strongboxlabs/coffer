import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { createAppRouter } from '@/router';
import type { ReportResult, ReportRow, ReturnsSeriesResult } from '@/types/report';

import { ReportView } from './ReportView';
import {
    ACCOUNTS, CARD_B, DINING, EXPORT_TOO_LARGE_DETAIL, HOUSING, LEDGER, READER, RENT, exportTooLarge, page,
} from './reportLinesTestFixtures';
import { groupTotal } from './reportTestFixtures';

// The Export menu on each report (ADR-0117 D7 and D8): the table as CSV, built in the
// browser from the server's figures, every row whatever is folded; every
// transaction as the server's CSV; and Print, laid out by index.css. Through the
// real page and the app's own reading of the URL, the server mocked at fetch.
// Every name and figure is invented.

const cell = (period: string | null, groupId: string | null, path: string[], amount: number, over: Partial<ReportRow> = {}): ReportRow => ({
    period, groupId, groupName: path[path.length - 1]!, groupPath: path, parentId: null, amount, currencyCode: 'USD', ...over,
});

/** Year to date, quarterly, rolled up: a category, and a parent over its child. */
const SUMMARY: ReportResult = {
    rows: [
        cell('2026-Q3', DINING, ['Dining'], 61.75),
        cell('2026-Q3', HOUSING, ['Housing'], 300),
        cell('2026-Q3', RENT, ['Housing', 'Rent'], 300, { parentId: HOUSING }),
    ],
    total: 361.75,
    fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-11-26T00:00:00Z',
    periodTotals: ['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'].map((period) => ({ period, amount: period === '2026-Q3' ? 361.75 : 0 })),
    groupTotals: [
        groupTotal({ groupId: DINING, groupName: 'Dining', amount: 61.75, average: 15.44, percent: 17.1 }),
        groupTotal({ groupId: HOUSING, groupName: 'Housing', amount: 300, average: 75, percent: 82.9 }),
        groupTotal({ groupId: RENT, groupName: 'Rent', groupPath: ['Housing', 'Rent'], amount: 300, average: 75, percent: 82.9 }),
    ],
    currencyCode: 'USD', periodCount: 4, averageTotal: 90.44, previous: null,
};
/** What a chart is answered: cut to what it draws, the parent folded. */
const CHARTED: ReportResult = {
    ...SUMMARY,
    rows: [cell('2026-Q3', DINING, ['Dining'], 61.75, { drawn: true })],
    rest: { count: 1, total: 300, byPeriod: [{ period: '2026-Q3', amount: 300 }], only: null },
};

const YTD = 'measure=Spending&groupBy=Category&bucket=Quarter&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true&rollup=true';

let saved: { name: string; blob: Blob }[] = [];
beforeEach(() => {
    saved = [];
    const blobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => { blobs.push(b); return `blob:${blobs.length}`; } });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        saved.push({ name: this.download, blob: blobs[Number(this.getAttribute('href')!.slice('blob:'.length)) - 1]! });
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** A file's text as a spreadsheet would read it (the byte-order mark taken as the encoding). */
const textOf = (blob: Blob) => new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.readAsText(blob);
});

function appValidateSearch() {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'].options.validateSearch;
}

function renderView(
    search: string,
    extra: (stub: FetchStub) => void = () => {},
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
    const stub = stubFetch()
        .on('GET', /^\/api\/ledgers$/, [{ id: LEDGER, name: 'Synthetic', role: 'owner', currencyCode: 'USD' }])
        .on('GET', /^\/api\/auth\/me$/, READER)
        .on('GET', /\/accounts$/, ACCOUNTS)
        .on('GET', /\/tags$/, [])
        .on('GET', /\/payees$/, [])
        .on('GET', /\/reports\/saved$/, [])
        .on('GET', /\/reports\/summary$/, (call: StubbedCall) => (call.search.has('topN') ? CHARTED : SUMMARY))
        .on('GET', /\/reports\/lines$/, (call: StubbedCall) => page([], { count: 1084, offset: Number(call.search.get('offset')) }))
        .on('GET', /\/reports\/lines\.csv$/, 'csv');
    extra(stub);
    const root = createRootRoute();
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
    return stub;
}

async function choose(user: ReturnType<typeof userEvent.setup>, item: string) {
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(within(screen.getByRole('menu', { name: 'Export' })).getByRole('menuitem', { name: item }));
}

describe('the Export menu on Income and Expenses', () => {
    it('offers the table, every transaction (counted once the menu opens) and Print', async () => {
        const user = userEvent.setup();
        const stub = renderView(YTD);
        await screen.findByRole('table');
        // Nothing is counted before the menu is open.
        expect(stub.callsTo('GET', /\/reports\/lines$/)).toHaveLength(0);

        await user.click(screen.getByRole('button', { name: 'Export' }));
        const menu = screen.getByRole('menu', { name: 'Export' });
        expect(within(menu).getAllByRole('menuitem').map((i) => i.firstChild?.textContent)).toEqual(['Table as CSV', 'Transactions as CSV', 'Print']);
        expect(within(menu).getByText('as shown')).toBeInTheDocument();
        expect(await within(menu).findByText('all 1,084')).toBeInTheDocument();
        // One line read, for the count it comes with, of the report's whole question.
        const count = stub.callsTo('GET', /\/reports\/lines$/)[0]!.search;
        expect(count.get('limit')).toBe('1');
        expect([...count.keys()].some((k) => k.startsWith('drill'))).toBe(false);
    });

    it('saves the table as shown, from the server\'s figures, folded rows included, named for the report and its range', async () => {
        const user = userEvent.setup();
        renderView(`${YTD}&name=Report%20A`);
        await screen.findByRole('table');
        // Fold the parent away: its child is still in the file.
        await user.click(screen.getByRole('button', { name: 'Housing' }));
        expect(screen.queryByRole('rowheader', { name: 'Rent' })).toBeNull();

        await choose(user, 'Table as CSV');
        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Report A Year to date.csv');
        expect(saved[0]!.blob.type).toBe('text/csv;charset=utf-8');
        expect((await textOf(saved[0]!.blob)).split('\r\n')).toEqual([
            'Category,2026-Q1,2026-Q2,2026-Q3,2026-Q4,Total (USD),Average,% of total',
            'Dining,,,61.75,,61.75,15.44,17.1',
            'Housing,,,300.00,,300.00,75.00,82.9',
            'Housing/Rent,,,300.00,,300.00,75.00,82.9',
            'Total,0.00,0.00,361.75,0.00,361.75,90.44,100.0',
            '',
        ]);
    });

    it('on a chart, saves the table\'s own figures, not the chart\'s cut', async () => {
        const user = userEvent.setup();
        const stub = renderView(`${YTD}&view=chart`);
        await screen.findByRole('group', { name: /series/ });
        await choose(user, 'Table as CSV');
        await waitFor(() => expect(saved).toHaveLength(1));
        const text = await textOf(saved[0]!.blob);
        expect(text).toContain('Housing/Rent,');
        // The table's question was asked: no cut, rolled up.
        const table = stub.callsTo('GET', /\/reports\/summary$/).find((c) => !c.search.has('topN'))!;
        expect(table.search.get('rollup')).toBe('true');
    });

    // On a chart nothing on screen holds the table's answer, so the file reads it: the
    // answer kept while it is fresh, read again once it is out of date, as the chart's own
    // figures are, so the file never holds figures older than the ones drawn.
    it('on a chart, saves the table\'s figures as they are now, reading them again once they have changed', async () => {
        const user = userEvent.setup();
        // As the app's client (main.tsx): an answer read within 30 seconds is fresh.
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
        let table: ReportResult = SUMMARY;
        const stub = renderView(`${YTD}&view=chart`, (s) => {
            s.on('GET', /\/reports\/summary$/, (call: StubbedCall) => (call.search.has('topN') ? CHARTED : table));
        }, queryClient);
        const tableAsked = () => stub.callsTo('GET', /\/reports\/summary$/).filter((c) => !c.search.has('topN'));
        await screen.findByRole('group', { name: /series/ });

        await choose(user, 'Table as CSV');
        await waitFor(() => expect(saved).toHaveLength(1));
        expect(await textOf(saved[0]!.blob)).toContain('\r\nDining,,,61.75,');
        // Fresh, it is not read again.
        await choose(user, 'Table as CSV');
        await waitFor(() => expect(saved).toHaveLength(2));
        expect(tableAsked()).toHaveLength(1);

        // A figure changes (an amount fixed in the register, rates refreshed), and the
        // reads that hold it are marked out of date: the chart reads its own again.
        table = { ...SUMMARY, rows: SUMMARY.rows.map((r) => (r.groupId === DINING ? { ...r, amount: 70.25 } : r)) };
        await queryClient.invalidateQueries({ queryKey: ['report-summary', LEDGER] });

        await choose(user, 'Table as CSV');
        await waitFor(() => expect(saved).toHaveLength(3));
        expect(tableAsked()).toHaveLength(2);
        expect(await textOf(saved[2]!.blob)).toContain('\r\nDining,,,70.25,');
    });

    it('saves every transaction behind the report as the server\'s file', async () => {
        const user = userEvent.setup();
        const stub = renderView(`${YTD}&accountIds=${CARD_B}`);
        await screen.findByRole('table');
        await choose(user, 'Transactions as CSV');
        await waitFor(() => expect(saved.map((s) => s.name)).toEqual(['Income and Expenses Year to date transactions.csv']));
        const csv = stub.callsTo('GET', /\/reports\/lines\.csv$/)[0]!.search;
        expect(csv.get('measure')).toBe('Spending');
        expect(csv.getAll('accountIds')).toEqual([CARD_B]);
        expect(csv.get('filename')).toBe('Income and Expenses Year to date transactions.csv');
        expect([...csv.keys()].some((k) => k.startsWith('drill'))).toBe(false);
    });

    // The server holds the file in memory while it builds it, up to a cap, and refuses a
    // larger one before sending any of it. The menu says the server's words where it says
    // any export's failure, and saves nothing.
    it('says the server\'s refusal of a transactions file too large beside the menu, and saves nothing', async () => {
        const user = userEvent.setup();
        const stub = renderView(YTD, (s) => { s.on('GET', /\/reports\/lines\.csv$/, exportTooLarge()); });
        await screen.findByRole('table');
        await choose(user, 'Transactions as CSV');

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe(EXPORT_TOO_LARGE_DETAIL);
        expect(alert.parentElement).toContainElement(screen.getByRole('button', { name: 'Export' }));
        expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1);
        expect(saved).toEqual([]);
    });

    // The refusal asks the reader to narrow the range or the filters. Once they have, the
    // refusal was of another file, and the menu no longer says it.
    it('drops the server\'s refusal of a transactions file too large once the range is narrowed, as it asks', async () => {
        const user = userEvent.setup();
        const stub = renderView(YTD, (s) => { s.on('GET', /\/reports\/lines\.csv$/, exportTooLarge()); });
        await screen.findByRole('table');
        await choose(user, 'Transactions as CSV');
        expect((await screen.findByRole('alert')).textContent).toBe(EXPORT_TOO_LARGE_DETAIL);

        await user.click(screen.getByRole('button', { name: /^Range:/ }));
        await user.click(screen.getByRole('button', { name: 'Last month' }));

        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/summary$/).at(-1)!.search.get('windowUnit')).toBe('Month'));
        expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    // An export holds the button until it settles, whatever changes on screen meanwhile,
    // so one press is one file. Its failure is of the question it was asked of: one that
    // arrives once the reader has asked another is not said.
    it('keeps the Export button busy across a change of range until the file settles, and does not say a refusal of the range left', async () => {
        const user = userEvent.setup();
        let refuse: (() => void) | null = null;
        const stub = renderView(YTD, (s) => {
            s.on('GET', /\/reports\/lines\.csv$/, () => new Promise((resolve) => {
                refuse = () => resolve(exportTooLarge());
            }));
        });
        const exportButton = () => screen.getByRole('button', { name: 'Export' });
        await screen.findByRole('table');
        await choose(user, 'Transactions as CSV');
        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1));
        await waitFor(() => expect(exportButton()).toHaveAttribute('aria-busy', 'true'));

        await user.click(screen.getByRole('button', { name: /^Range:/ }));
        await user.click(screen.getByRole('button', { name: 'Last month' }));
        await waitFor(() => expect(stub.callsTo('GET', /\/reports\/summary$/).at(-1)!.search.get('windowUnit')).toBe('Month'));

        // The first file is still being built: the button is held, and a press opens nothing.
        expect(exportButton()).toHaveAttribute('aria-busy', 'true');
        expect(exportButton()).toHaveAttribute('aria-disabled', 'true');
        await user.click(exportButton());
        expect(screen.queryByRole('menu', { name: 'Export' })).toBeNull();

        act(() => refuse!());
        await waitFor(() => expect(exportButton()).not.toHaveAttribute('aria-busy'));
        // The refusal was of the year to date; the last month is on screen.
        expect(screen.queryByRole('alert')).toBeNull();
        expect(stub.callsTo('GET', /\/reports\/lines\.csv$/)).toHaveLength(1);
        expect(saved).toEqual([]);
    });

    it('prints the report alone: its title, describer and filters line, the whole table, no controls', async () => {
        const user = userEvent.setup();
        const print = vi.spyOn(window, 'print').mockImplementation(() => {});
        renderView(`${YTD}&accountIds=${CARD_B}`);
        const table = await screen.findByRole('table');
        const region = table.closest('[data-print="report"]') as HTMLElement;
        expect(region).not.toBeNull();
        expect(within(region).getByRole('heading', { level: 1, name: 'Income and Expenses' })).toBeInTheDocument();
        expect(within(region).getByText(/^Expenses · from Card B/)).toBeInTheDocument();
        expect(within(region).getByText('Filters: Account: Card B')).toHaveAttribute('data-print', 'only');
        for (const control of [screen.getByLabelText('Measure'), screen.getByRole('button', { name: 'Filter, 1 on' }), screen.getByRole('button', { name: 'Export' })]) {
            expect(control.closest('[data-print="hide"]')).not.toBeNull();
        }
        // The table is not inside anything hidden.
        expect(table.closest('[data-print="hide"]')).toBeNull();

        await choose(user, 'Print');
        expect(print).toHaveBeenCalledOnce();
    });
});

describe('the print rules (index.css)', () => {
    const css = readFileSync(join(import.meta.dirname, '..', '..', '..', 'index.css'), 'utf8');

    it('print the report region alone, whole, with the drill panel under it, and the paper-only line', () => {
        const print = css.slice(css.indexOf('[data-print="only"] { display: none; }'));
        expect(print).toContain('@media print');
        // Every branch that does not hold the report goes.
        expect(print).toMatch(/body:has\(\[data-print="report"\]\) :not\(\[data-print="report"\], \[data-print="report"\] \*, :has\(\[data-print="report"\]\)\)\s*\{\s*display: none !important;/);
        // What holds it, and what it holds, stop clipping it.
        expect(print).toMatch(/overflow: visible !important;/);
        expect(print).toMatch(/height: auto !important;/);
        expect(print).toMatch(/\[data-print="drill"\] \{[^}]*position: static !important;/);
        expect(print).toMatch(/\[data-print="report"\] \[data-print="only"\] \{ display: block; \}/);
    });

    it('wrap a line cut short on screen inside its own column on paper, never over the next one', () => {
        // Un-clipped, a one-line cell of the drill panel's fixed columns (an account, a
        // memo, a category) would run on over its neighbour; wrapped, it prints whole.
        const print = css.slice(css.indexOf('[data-print="only"] { display: none; }'));
        expect(print).toMatch(/\[data-print="report"\] \.truncate \{[^}]*white-space: normal !important;[^}]*overflow-wrap: anywhere;/);
    });

    // reportPrint measures a report's tables before the browser lays the page out for
    // paper, so while it measures, the region is marked and laid out by the paper's rules
    // that change a table's width. Each such rule is written twice, once for paper and once
    // for the measuring mark, and the two must say the same.
    it('measure a report\'s tables by the same layout rules the paper has', () => {
        /** The declarations of the rule whose selector starts its line, sorted. */
        const declarations = (selector: string) => {
            const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const rule = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
            expect(rule, selector).not.toBeNull();
            return rule![1]!.split(';').map((d) => d.trim()).filter((d) => d !== '').sort();
        };
        const measuring = '[data-print="report"][data-print-measure]';
        const pairs = [
            ['[data-print="report"] .truncate', `${measuring} .truncate`],
            ['[data-print="drill"] table', `${measuring} [data-print="drill"] table`],
            ['[data-print="hide"]', `${measuring} [data-print="hide"]`],
            // A path's parents and leaf print as one run of text, which wraps after a
            // separator (GroupName's <wbr>), not as two flex items each squeezed to a letter.
            ['[data-print="report"] [data-group-path]', `${measuring} [data-group-path]`],
            ['[data-print="report"] [data-group-path] > span', `${measuring} [data-group-path] > span`],
        ] as const;
        for (const [paper, measure] of pairs) {
            expect(declarations(measure), measure).toEqual(declarations(paper));
        }
        // The measuring rules are the screen's: reportPrint marks the region only while it measures.
        const measureAt = css.indexOf(`${measuring} .truncate`);
        expect(css.lastIndexOf('@media', measureAt)).toBeLessThan(css.lastIndexOf('}\n', measureAt));
    });

    it('put a report on a landscape page of its own, and zoom each of its tables by what reportPrint sets', () => {
        const print = css.slice(css.indexOf('[data-print="only"] { display: none; }'));
        // Named, so printing anything else keeps the paper's own orientation.
        expect(print).toMatch(/@page report \{[^}]*size: landscape;[^}]*margin: 10mm;/);
        expect(print).toMatch(/\[data-print="report"\] \{[^}]*page: report;/);
        expect(print).toMatch(/\[data-print="report"\] table \{[^}]*zoom: var\(--print-fit, 1\);/);
    });
});

describe('a report on paper', () => {
    // US Letter in landscape, the narrower of the two common papers, inside the margins
    // index.css gives the report's page: the width a table is fitted to.
    const PAGE_WIDTH = 11 * 96 - 2 * (10 / 25.4) * 96;
    /** The least width each table lays out at (its min-content), as the browser measures it. */
    let leastWidth: (table: HTMLTableElement) => number = () => 0;
    /** Whether the table is measured by the paper's rules: its region marked for measuring (index.css). */
    const byPaperRules = (table: HTMLTableElement) =>
        table.closest('[data-print="report"]')?.hasAttribute('data-print-measure') === true;
    beforeEach(() => {
        const measure = Element.prototype.getBoundingClientRect;
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            if (!(this instanceof HTMLTableElement)) return measure.call(this);
            return { width: this.style.width === 'min-content' ? leastWidth(this) : 0 } as DOMRect;
        });
    });
    afterEach(() => {
        document.documentElement.removeAttribute('data-theme');
    });

    it('zooms a table wider than the page down to the page\'s width while it prints, and puts it back after', async () => {
        const least = 2000;
        leastWidth = () => least;
        renderView(YTD);
        const table = await screen.findByRole('table');
        // The report's own padding is inside the page too.
        table.closest<HTMLElement>('[data-print="report"]')!.style.padding = '20px';

        window.dispatchEvent(new Event('beforeprint'));
        const fit = Number(table.style.getPropertyValue('--print-fit'));
        expect(fit).toBeLessThanOrEqual((PAGE_WIDTH - 40) / least);
        expect(fit).toBeCloseTo((PAGE_WIDTH - 40) / least, 2);
        // Measured, not resized: the table keeps its own width.
        expect(table.style.width).toBe('');

        window.dispatchEvent(new Event('afterprint'));
        expect(table.style.getPropertyValue('--print-fit')).toBe('');
    });

    it('leaves a table that fits the page at its own size', async () => {
        leastWidth = () => 600;
        renderView(YTD);
        const table = await screen.findByRole('table');
        window.dispatchEvent(new Event('beforeprint'));
        expect(table.style.getPropertyValue('--print-fit')).toBe('');
        window.dispatchEvent(new Event('afterprint'));
    });

    it('measures each table by the paper\'s rules, where a line cut short on screen wraps', async () => {
        // A long memo or category path is one line on screen and widens its column past the
        // page; on paper it wraps inside its column (index.css), and the table fits at full size.
        leastWidth = (table) => (byPaperRules(table) ? 700 : 2000);
        renderView(YTD);
        const table = await screen.findByRole('table');
        const region = table.closest<HTMLElement>('[data-print="report"]')!;

        window.dispatchEvent(new Event('beforeprint'));
        expect(table.style.getPropertyValue('--print-fit')).toBe('');
        // The screen's rules are back once it is measured.
        expect(region).not.toHaveAttribute('data-print-measure');
        window.dispatchEvent(new Event('afterprint'));
    });

    it('leaves a scrolled table where it was once it is measured', async () => {
        renderView(YTD);
        const table = await screen.findByRole('table');
        const scroller = table.parentElement!;
        // Narrower by the paper's rules, the table's content no longer reaches the offset the
        // reader scrolled to, and the browser's layout pulls the offset back inside it.
        let left = 320;
        Object.defineProperty(scroller, 'scrollLeft', { configurable: true, get: () => left, set: (v: number) => { left = v; } });
        leastWidth = (t) => {
            if (byPaperRules(t)) left = 0;
            return 700;
        };

        window.dispatchEvent(new Event('beforeprint'));
        expect(left).toBe(320);
        window.dispatchEvent(new Event('afterprint'));
    });

    it.each([
        ['Income and Expenses', YTD],
        ['Returns', 'kind=returns&returnsShow=index'],
    ])('prints %s in the light theme whatever the screen\'s, and puts the screen\'s back after', async (name, search) => {
        document.documentElement.setAttribute('data-theme', 'dark');
        renderView(search, (stub) => {
            stub.on('GET', /\/reports\/returns-series$/, { from: '2026-01-01T00:00:00Z', to: '2026-02-28T00:00:00Z', interval: 'month', benchmark: null, computedAt: '2026-03-01T00:00:00Z', engineVersion: 'test', series: [] })
                .on('GET', /\/benchmarks$/, []);
        });
        await screen.findByRole('heading', { level: 1, name });

        window.dispatchEvent(new Event('beforeprint'));
        expect(document.documentElement.getAttribute('data-theme')).toBe('light');
        window.dispatchEvent(new Event('afterprint'));
        expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
});

describe('the Export menu on Returns', () => {
    const RETURNS: ReturnsSeriesResult = {
        from: '2026-01-01T00:00:00Z', to: '2026-02-28T00:00:00Z', interval: 'month', benchmark: null,
        computedAt: '2026-03-01T00:00:00Z', engineVersion: 'test', summary: null,
        series: [{
            scope: 'ledger', accountIds: null, accountId: null, accountName: null, currencyCode: 'USD',
            points: [{
                periodEnd: '2026-01-31T00:00:00Z', index: 100, indexUnavailableReason: null, periodReturn: null,
                periodReturnUnavailableReason: 'before_first_funding', coveredDays: 31, gain: 0, gainUnavailableReason: null,
                mwrTrailingYear: null, mwrUnavailableReason: 'under_a_year_covered', rateUnavailable: [],
                benchmark: null, benchmarkUnavailableReason: null, benchmarkUnavailableDate: null, benchmarkRateUnavailable: [],
            }],
        }],
    };

    it('offers its table and Print, no transactions, and saves the table whichever view is on screen', async () => {
        const user = userEvent.setup();
        renderView('kind=returns&returnsShow=index&view=chart', (stub) => {
            stub.on('GET', /\/reports\/returns-series$/, RETURNS).on('GET', /\/benchmarks$/, []);
        });
        await screen.findByRole('heading', { level: 1, name: 'Returns' });
        await waitFor(() => expect(screen.queryByText('Running…')).toBeNull());

        await user.click(screen.getByRole('button', { name: 'Export' }));
        expect(within(screen.getByRole('menu', { name: 'Export' })).getAllByRole('menuitem').map((i) => i.firstChild?.textContent))
            .toEqual(['Table as CSV', 'Print']);
        await user.click(screen.getByRole('menuitem', { name: 'Table as CSV' }));
        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Returns Since inception.csv');
        expect((await textOf(saved[0]!.blob)).split('\r\n').slice(0, 2)).toEqual([
            'Series,Currency,Period end,Index,Period return (%),Days covered,Gain,"Money-weighted, 12 mo (%)",Note',
            'All accounts (ledger),USD,2026-01-31,100.0,,31,0.00,under a year covered,First invested point.',
        ]);
        // The Returns page prints the same way.
        expect(screen.getByRole('heading', { level: 1, name: 'Returns' }).closest('[data-print="report"]')).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Export' }).closest('[data-print="hide"]')).not.toBeNull();
    });
});
