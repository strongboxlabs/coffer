import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { POSITIONS } from '@/lib/boundaryTestFixtures';
import type { Benchmark } from '@/lib/types';
import type { HoldingsPerformanceResult } from '@/types/report';

import { account, renderReportView } from '../netWorth/viewTestHarness';
import {
    ALPHA, BETA, BROKERAGE, DATES, DELTA, GAMMA, holdingsResult, RETIREMENT, VT_REMOVED, withBenchmark,
} from './holdingsPerformanceTestFixtures';

// The Holdings performance report through the real page, the server mocked at fetch with
// its wire shapes. Every name and figure is invented. Today is 2026-11-28.

let saved: { name: string; blob: Blob }[] = [];
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
    saved = [];
    const blobs: Blob[] = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => { blobs.push(b); return `blob:${blobs.length}`; } });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        saved.push({ name: this.download, blob: blobs[Number(this.getAttribute('href')!.slice('blob:'.length)) - 1]! });
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
});

const textOf = (blob: Blob) => new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.readAsText(blob);
});

const DRAWABLE = { unavailableReason: null, noRatesInto: [] };
const BENCHMARKS: Benchmark[] = [
    { id: 'bm-1', symbol: 'VT', name: 'Total World Fund', currencyCode: 'USD', position: 1, availability: DRAWABLE },
];
const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];
const SINCE_INCEPTION = 'kind=holdings-performance';

function open(search = SINCE_INCEPTION, answer: HoldingsPerformanceResult = holdingsResult()) {
    const { stub, router } = renderReportView(search, ACCOUNTS);
    stub.on('GET', /\/securities$/, []);
    stub.on('GET', /\/benchmarks$/, BENCHMARKS);
    stub.on('GET', /\/reports\/holdings-performance$/, answer);
    return { stub, router };
}

const table = () => screen.findByRole('table', { name: 'Holdings performance' });
const rowOf = (t: HTMLElement, id: string) => t.querySelector<HTMLElement>(`[data-holding="${id}"]`)!;
const cellTexts = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent);
const lines = () => Array.from(document.querySelectorAll('[data-line]')).map((g) => g.getAttribute('data-line'));
const asked = (stub: ReturnType<typeof open>['stub']) => stub.callsTo('GET', /\/reports\/holdings-performance$/).at(-1)!.search;

describe('Holdings performance, what it asks', () => {
    it('asks since inception by default: the month interval, today, and no date mode, no dates', async () => {
        const { stub } = open();
        await table();
        const q = asked(stub);
        expect(q.get('interval')).toBe('month');
        expect(q.get('today')).toBe('2026-11-28');
        for (const k of ['dateMode', 'from', 'to', 'windowComplete', 'accountIds', 'securityIds', 'benchmark']) {
            expect(q.has(k), k).toBe(false);
        }
        expect(await screen.findByText('Holdings performance · monthly · since inception')).toBeInTheDocument();
    });

    it('sends the interval, both filters and the benchmark by name', async () => {
        const { stub } = open(`${SINCE_INCEPTION}&bucket=Quarter&accountIds=${BROKERAGE}&securityIds=${ALPHA}&securityIds=${BETA}&benchmark=VT`);
        await table();
        const q = asked(stub);
        expect(q.get('interval')).toBe('quarter');
        expect(q.getAll('accountIds')).toEqual([BROKERAGE]);
        expect(q.getAll('securityIds')).toEqual([ALPHA, BETA]);
        expect(q.get('benchmark')).toBe('VT');
    });

    it('keeps the ticks to the browser: no request, no URL change, no key sent', async () => {
        const user = userEvent.setup();
        const { stub, router } = open();
        const t = await table();
        const before = stub.callsTo('GET', /\/reports\/holdings-performance$/).length;
        const url = router.state.location.href;
        await user.click(within(t).getByRole('checkbox', { name: 'Plot ALP Alpha Index Fund' }));
        await user.click(within(t).getByRole('checkbox', { name: 'Plot all holdings' }));
        expect(stub.callsTo('GET', /\/reports\/holdings-performance$/)).toHaveLength(before);
        expect(router.state.location.href).toBe(url);
        expect(Array.from(asked(stub).keys()).sort()).toEqual(['interval', 'today']);
    });

    it('changing the period asks again with the new interval and says so', async () => {
        const user = userEvent.setup();
        const { stub } = open();
        await table();
        await user.selectOptions(screen.getByLabelText('Period'), 'Year');
        await waitFor(() => expect(asked(stub).get('interval')).toBe('year'));
        expect(await screen.findByText('Holdings performance · yearly · since inception')).toBeInTheDocument();
    });

    it('offers Since inception and no complete periods in the range picker', async () => {
        const user = userEvent.setup();
        open();
        await table();
        const range = screen.getByRole('button', { name: /Since inception/ });
        await user.click(range);
        expect(screen.queryByText(/Complete periods/i)).toBeNull();
    });
});

describe('Holdings performance, the table', () => {
    it('lists the holdings in the server order and ends on All holdings', async () => {
        open();
        const t = await table();
        const heads = within(t).getAllByRole('rowheader').map((h) => h.textContent);
        expect(heads).toHaveLength(5);
        expect(heads[0]).toContain('Alpha Index Fund');
        expect(heads[1]).toContain('Beta Stock');
        expect(heads[2]).toContain('Delta Fund');
        expect(heads[3]).toContain('Gamma Bond');
        expect(heads[4]).toBe('All holdings');
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Holding', 'Shares', 'Value', 'Income', 'Gain', 'Total return', 'A year', 'Covered']);
    });

    it('gives a held holding its shares, value, income, signed gain, return, yearly rate and days', async () => {
        open();
        const cells = cellTexts(rowOf(await table(), ALPHA));
        expect(cells.slice(0, 7)).toEqual(['120.5', '$15,000.25', '$210.40', expect.stringMatching(/^\+\$1,790\.25$/), '+12.3%', '8.1%', expect.stringMatching(/^667 days/)]);
    });

    it('tags a sold, an added and an at-cost holding, and dashes a sold holding\'s shares and value', async () => {
        open();
        const t = await table();
        const gamma = rowOf(t, GAMMA);
        expect(within(gamma).getByText('Sold 2026-05-04')).toBeInTheDocument();
        const gammaCells = cellTexts(gamma);
        expect(gammaCells[0]).toBe('—');
        expect(gammaCells[1]).toBe('—');
        expect(within(rowOf(t, BETA)).getByText('Added 2026-03-02')).toBeInTheDocument();
        expect(within(rowOf(t, DELTA)).getByText('at cost')).toBeInTheDocument();
        // The long name is cut in the name cell, never a figure.
        const name = within(rowOf(t, DELTA)).getByTitle(/Delta Fund With A Very Long Name/);
        expect(name).toHaveClass('truncate');
    });

    it('says why a yearly rate is missing, in a title and for a screen reader, and has no colour on gains', async () => {
        open();
        const t = await table();
        const beta = rowOf(t, BETA);
        const yearly = within(beta).getAllByRole('cell')[5]!;
        expect(yearly.textContent).toContain('—');
        expect(yearly).toHaveAttribute('title', 'under a year covered');
        expect(within(yearly).getByText('under a year covered')).toHaveClass('sr-only');
        for (const id of [ALPHA, GAMMA]) {
            for (const c of within(rowOf(t, id)).getAllByRole('cell')) expect(c.className).not.toMatch(/(red|green|danger|success)/);
        }
    });

    it('totals the holdings as All holdings from the server\'s combined figures', async () => {
        open();
        const t = await table();
        const total = within(t).getByRole('rowheader', { name: 'All holdings' }).closest('tr')!;
        const cells = within(total).getAllByRole('cell').map((c) => c.textContent);
        expect(cells.slice(0, 6)).toEqual(['', '$22,900.75', '$222.90', expect.stringMatching(/^\+\$2,042\.75$/), '+9.8%', '5.7%']);
    });

    it('adds the versus column, in points, only with a drawable benchmark', async () => {
        open(`${SINCE_INCEPTION}&benchmark=VT`, withBenchmark());
        const t = await table();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Holding', 'Shares', 'Value', 'Income', 'Gain', 'Total return', 'A year', 'vs VT, percentage points', 'Covered']);
        expect(cellTexts(rowOf(t, ALPHA))[6]).toBe('+2.1');
        expect(cellTexts(rowOf(t, GAMMA))[6]).toBe('−7.0');
    });

    it('drops the versus column when the benchmark left the ledger, and says so', async () => {
        open(`${SINCE_INCEPTION}&benchmark=VT`, holdingsResult({ benchmark: VT_REMOVED }));
        const t = await table();
        expect(within(t).queryByRole('columnheader', { name: /^vs / })).toBeNull();
        expect(screen.getAllByText(/VT/, { selector: 'p' }).length).toBeGreaterThan(0);
    });

    it('names "no rate" in a figure the server could not convert, not a zero', async () => {
        const result = holdingsResult();
        result.holdings[0] = {
            ...result.holdings[0]!, endValue: null, income: null, gain: null, timeWeightedCumulative: null,
            timeWeightedAnnualized: null, reason: 'rate_unavailable',
            rateUnavailable: [{ fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-11-28', reason: 'rate_unavailable' }],
        };
        open(SINCE_INCEPTION, result);
        const t = await table();
        const alpha = rowOf(t, ALPHA);
        expect(within(alpha).getAllByText('no rate').length).toBeGreaterThanOrEqual(4);
        expect(cellTexts(alpha).join('')).not.toContain('$0.00');
        expect(screen.getByRole('link', { name: /Exchange rates/ })).toBeInTheDocument();
    });

    it.each(POSITIONS)('shows the $name position\'s exact shares and the server\'s rounded value', async (p) => {
        const result = holdingsResult();
        result.holdings[0] = { ...result.holdings[0]!, endShares: Number(p.quantity), endValue: p.name === 'typical' ? 1800 : 999999.99 };
        open(SINCE_INCEPTION, result);
        const cells = cellTexts(rowOf(await table(), ALPHA));
        expect(cells[0]).toBe(p.name === 'typical' ? '10' : '123,456.789012');
        expect(cells[1]).toBe(p.name === 'typical' ? '$1,800.00' : '$999,999.99');
    });

    it('shows an inexact float sum as the cents it is', async () => {
        const result = holdingsResult();
        result.holdings[0] = { ...result.holdings[0]!, income: 0.1 + 0.2, endValue: 0.1 + 0.2 };
        open(SINCE_INCEPTION, result);
        const cells = cellTexts(rowOf(await table(), ALPHA));
        expect(cells[1]).toBe('$0.30');
        expect(cells[2]).toBe('$0.30');
    });
});

describe('Holdings performance, the summary and the notes', () => {
    it('summarises the combined figures and says over how many days', async () => {
        open();
        const strip = await screen.findByRole('group', { name: 'Summary of the range' }).catch(() => screen.findByLabelText('Summary of the range'));
        const text = strip.textContent!;
        for (const part of ['Start value', '$15,800.00', 'Net bought', 'Income', '$222.90', 'Gain', 'End value', '$22,900.75', 'on 2026-11-28', 'Total return', '+9.8%', 'over 667 days invested', 'Time-weighted', '5.7%']) {
            expect(text, part).toContain(part);
        }
    });

    it('says it counts holdings only, that income and price compound, and when a benchmark starts', async () => {
        open(`${SINCE_INCEPTION}&benchmark=VT`, withBenchmark());
        await table();
        expect(screen.getByText(/holdings only/i)).toBeInTheDocument();
        expect(screen.getByText(/Returns report/)).toBeInTheDocument();
        expect(screen.getByText(/compound/i)).toBeInTheDocument();
        expect(screen.getByText(/starts from 0%/i)).toBeInTheDocument();
    });

    it('names what is not attributed to a holding only when there is some', async () => {
        open();
        await table();
        expect(document.querySelector('[data-unattributed]')).toBeNull();
        cleanup();
        open(SINCE_INCEPTION, holdingsResult({ unattributed: { income: 12.5, fees: 3, rateUnavailable: [] } }));
        await table();
        const note = document.querySelector('[data-unattributed]')!;
        expect(note.textContent).toContain('$12.50');
        expect(note.textContent).toContain('$3.00');
    });
});

describe('Holdings performance, the chart and the ticks', () => {
    it('draws only the combined line, with nothing ticked, and no plotted chip', async () => {
        open();
        await table();
        expect(new Set(lines())).toEqual(new Set(['combined']));
        expect(screen.queryByTestId('plotted-chip')).toBeNull();
    });

    it('draws a holding when its row is ticked, then counts it in the Plotted chip, and Clear lets it go', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        await user.click(within(t).getByRole('checkbox', { name: 'Plot ALP Alpha Index Fund' }));
        expect(lines()).toContain(`sec:${ALPHA}`);
        const chip = screen.getByTestId('plotted-chip');
        expect(chip.textContent).toContain('Plotted: 1 of 4');
        await user.click(within(chip).getByRole('button', { name: 'Clear' }));
        expect(lines()).not.toContain(`sec:${ALPHA}`);
        expect(screen.queryByTestId('plotted-chip')).toBeNull();
        // The chip held the focus and is gone: it moves to the Filter button, not to the page.
        expect(document.activeElement).not.toBe(document.body);
        expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Filter/ }));
    });

    it('ticks every holding from the header checkbox, and unticks them again', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        const all = within(t).getByRole('checkbox', { name: 'Plot all holdings' });
        await user.click(all);
        expect(new Set(lines())).toEqual(new Set(['combined', `sec:${ALPHA}`, `sec:${BETA}`, `sec:${DELTA}`, `sec:${GAMMA}`]));
        expect(screen.getByTestId('plotted-chip').textContent).toContain('Plotted: 4 of 4');
        await user.click(all);
        expect(new Set(lines())).toEqual(new Set(['combined']));
    });

    it('shows the header checkbox part-ticked when some are plotted', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        await user.click(within(t).getByRole('checkbox', { name: 'Plot ALP Alpha Index Fund' }));
        expect((within(t).getByRole('checkbox', { name: 'Plot all holdings' }) as HTMLInputElement).indeterminate).toBe(true);
    });

    it('draws the benchmark dashed beside the combined line and lists the latest values in the legend', async () => {
        open(`${SINCE_INCEPTION}&benchmark=VT`, withBenchmark());
        await table();
        expect(new Set(lines())).toEqual(new Set(['combined', 'benchmark']));
        const legend = document.querySelector('[data-holdings-legend]')!;
        expect(within(legend as HTMLElement).getAllByText(/%$/).map((e) => e.textContent)).toEqual(['+9.8%', '+8.6%']);
        expect(legend.textContent).toContain('Benchmark');
    });

    it('lights a holding\'s line when its row is hovered, and lets it go', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        await user.click(within(t).getByRole('checkbox', { name: 'Plot BET Beta Stock' }));
        await user.hover(rowOf(t, BETA));
        expect(document.querySelector(`[data-lit-copy="sec:${BETA}"]`)).not.toBeNull();
        await user.unhover(rowOf(t, BETA));
        expect(document.querySelector('[data-lit-copy]')).toBeNull();
    });

    it('draws a holding that stops after one period as a line of one point with its end dot', async () => {
        open();
        const t = await table();
        fireEvent.click(within(t).getByRole('checkbox', { name: 'Plot GAM Gamma Bond' }));
        expect(lines()).toContain(`sec:${GAMMA}`);
        expect(document.querySelector(`[data-point="end"][data-series="sec:${GAMMA}"]`)).not.toBeNull();
    });

    it('breaks a line at a period it has no value for: two runs, an open dot at each edge of the gap', async () => {
        const result = holdingsResult();
        result.series.holdings = result.series.holdings.map((h) => (
            h.securityId === BETA ? { ...h, values: [0.01, 0.02, null, 0.03, 0.04, 0.045] } : h));
        open(SINCE_INCEPTION, result);
        const t = await table();
        fireEvent.click(within(t).getByRole('checkbox', { name: 'Plot BET Beta Stock' }));
        expect(lines().filter((k) => k === `sec:${BETA}`)).toHaveLength(2);
        expect(document.querySelectorAll(`[data-point="gap-edge"][data-series="sec:${BETA}"]`)).toHaveLength(2);
        // One run, no break, for a line with a value at every period end.
        expect(lines().filter((k) => k === 'combined')).toHaveLength(1);
    });

    it('lights a line from its legend entry, by hover and by focus, and dims the rest', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        fireEvent.click(within(t).getByRole('checkbox', { name: 'Plot BET Beta Stock' }));
        const legend = document.querySelector<HTMLElement>('[data-holdings-legend]')!;
        const entry = (name: string) => within(legend).getByText(name).closest<HTMLElement>('[data-legend-entry]')!;
        const dimmed = (key: string) => Array.from(document.querySelectorAll(`[data-line="${key}"]`)).every((g) => g.classList.contains('opacity-25'));

        expect(document.querySelector('[data-lit-copy]')).toBeNull();
        await user.hover(entry('BET'));
        expect(document.querySelector(`[data-lit-copy="sec:${BETA}"]`)).not.toBeNull();
        expect(dimmed('combined')).toBe(true);
        expect(dimmed(`sec:${BETA}`)).toBe(false);
        await user.unhover(entry('BET'));
        expect(document.querySelector('[data-lit-copy]')).toBeNull();

        act(() => entry('All holdings').focus());
        expect(document.querySelector('[data-lit-copy="combined"]')).not.toBeNull();
        expect(dimmed(`sec:${BETA}`)).toBe(true);
        act(() => entry('All holdings').blur());
        expect(document.querySelector('[data-lit-copy]')).toBeNull();
    });

    it('offers no tick on a holding that has no line', async () => {
        const result = holdingsResult();
        result.series.holdings = result.series.holdings.map((h) => (h.securityId === DELTA ? { ...h, values: DATES.map(() => null) } : h));
        open(SINCE_INCEPTION, result);
        const t = await table();
        expect(within(t).getByRole('checkbox', { name: 'Plot Delta Fund With A Very Long Name That Must Be Cut Short Before The Figures' })).toBeDisabled();
    });
});

describe('Holdings performance, states', () => {
    it('says so for a range with no period end', async () => {
        open(SINCE_INCEPTION, holdingsResult({ series: { ...holdingsResult().series, dates: [] } }));
        expect(await screen.findByText('Nothing in this range. Widen the range.')).toBeInTheDocument();
    });

    it('says so when no holding was held, naming the filters when there are some', async () => {
        open(`${SINCE_INCEPTION}&accountIds=${BROKERAGE}`, holdingsResult({ holdings: [], series: { ...holdingsResult().series, holdings: [] } }));
        expect(await screen.findByRole('heading', { name: 'No holdings in this window' })).toBeInTheDocument();
        expect(screen.getByText(/matches the filters/)).toBeInTheDocument();
    });

    it('says a server failure and offers a retry', async () => {
        const { stub } = renderReportView(SINCE_INCEPTION, ACCOUNTS);
        stub.on('GET', /\/securities$/, []);
        stub.on('GET', /\/benchmarks$/, BENCHMARKS);
        stub.on('GET', /\/reports\/holdings-performance$/, problem(500, 'The report could not be computed.'));
        expect(await screen.findByRole('alert')).toHaveTextContent('The report could not be computed.');
        expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });
});

describe('Holdings performance, Show inactive securities', () => {
    const securities = (inactive: string[]) => [ALPHA, BETA, GAMMA, DELTA].map((id) => ({ id, name: id, ticker: null, isActive: !inactive.includes(id) }));
    const openWith = (inactive: string[], search = SINCE_INCEPTION, answer: HoldingsPerformanceResult = holdingsResult()) => {
        const { stub, router } = renderReportView(search, ACCOUNTS);
        stub.on('GET', /\/securities$/, securities(inactive));
        stub.on('GET', /\/benchmarks$/, BENCHMARKS);
        stub.on('GET', /\/reports\/holdings-performance$/, answer);
        return { stub, router };
    };
    const box = () => screen.findByRole('checkbox', { name: 'Show inactive securities' });

    it('is ticked by default, sends no key, and sits in the filter row beside Filter', async () => {
        const { stub } = openWith([]);
        const b = await box();
        expect(b).toBeChecked();
        await table();
        expect(asked(stub).has('showInactive')).toBe(false);
        const row = b.closest('[data-print="hide"]')!;
        expect(within(row as HTMLElement).getByRole('button', { name: /^Filter/ })).toBeInTheDocument();
        expect(b.closest('label')).toHaveClass('whitespace-nowrap', 'text-sm');
    });

    it('unticked asks again with showInactive=false, writes it to the URL and says so; ticked removes the key', async () => {
        const user = userEvent.setup();
        const { stub, router } = openWith([]);
        await table();
        await user.click(await box());
        await waitFor(() => expect(asked(stub).get('showInactive')).toBe('false'));
        expect(router.state.location.search).toMatchObject({ showInactive: false });
        expect(await screen.findByText('Holdings performance · monthly · since inception · inactive securities hidden')).toBeInTheDocument();
        expect(await box()).not.toBeChecked();
        await user.click(await box());
        await waitFor(() => expect(asked(stub).has('showInactive')).toBe(false));
        expect(router.state.location.search).not.toHaveProperty('showInactive');
        expect(await screen.findByText('Holdings performance · monthly · since inception')).toBeInTheDocument();
    });

    it('opens unticked from a link that carries showInactive=false', async () => {
        const { stub } = openWith([], `${SINCE_INCEPTION}&showInactive=false`);
        expect(await box()).not.toBeChecked();
        await table();
        expect(asked(stub).get('showInactive')).toBe('false');
    });

    it.each(POSITIONS)('renders an inactive holding\'s row like an active one (not greyed) with its $name figures exact', async (p) => {
        const result = holdingsResult();
        result.holdings[0] = { ...result.holdings[0]!, endShares: Number(p.quantity), endValue: p.name === 'typical' ? 1800 : 999999.99 };
        const classesOf = (row: HTMLElement) => [row.className, ...within(row).getAllByRole('rowheader').map((h) => h.className),
            ...within(row).getAllByRole('cell').map((c) => c.className)];
        // Filtering by securities makes the view read the catalogue, which marks the security inactive
        // in the first render and active in the second; the rows are read once it has landed.
        const filtered = `${SINCE_INCEPTION}&securityIds=${ALPHA}&securityIds=${BETA}`;
        const landed = async (stub: ReturnType<typeof openWith>['stub']) => {
            const t = await table();
            await waitFor(() => expect(stub.callsTo('GET', /\/securities$/).length).toBeGreaterThan(0));
            await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
            return t;
        };
        const first = openWith([ALPHA], filtered, result);
        const inactiveRow = rowOf(await landed(first.stub), ALPHA);
        const inactiveClasses = classesOf(inactiveRow);
        expect(inactiveRow).not.toHaveAttribute('data-inactive');
        expect(cellTexts(inactiveRow).slice(0, 2)).toEqual(p.name === 'typical' ? ['10', '$1,800.00'] : ['123,456.789012', '$999,999.99']);
        cleanup();
        const second = openWith([], filtered, result);
        expect(classesOf(rowOf(await landed(second.stub), ALPHA))).toEqual(inactiveClasses);
    });

    it('keeps the box outside the Filter: no count on the button, no chip, no Clear all', async () => {
        const user = userEvent.setup();
        openWith([ALPHA], `${SINCE_INCEPTION}&showInactive=false`);
        await table();
        expect(await box()).not.toBeChecked();
        expect(screen.getByRole('button', { name: /^Filter/ })).toHaveAccessibleName('Filter');
        expect(screen.queryByRole('button', { name: 'Clear all' })).not.toBeInTheDocument();
        expect(screen.queryByRole('group', { name: /filter/i })).not.toBeInTheDocument();
        // A real filter makes Clear all appear; it clears that filter and leaves the box as it was.
        cleanup();
        const { router } = openWith([ALPHA], `${SINCE_INCEPTION}&showInactive=false&accountIds=${BROKERAGE}`);
        await table();
        await user.click(await screen.findByRole('button', { name: 'Clear all' }));
        await waitFor(() => expect(router.state.location.search).not.toHaveProperty('accountIds'));
        expect(router.state.location.search).toMatchObject({ showInactive: false });
        expect(await box()).not.toBeChecked();
    });

    const emptied = (extra: Partial<HoldingsPerformanceResult> = {}) => holdingsResult({
        holdings: [], series: { ...holdingsResult().series, holdings: [] }, ...extra,
    });

    it.each([
        [1, '1 inactive security is hidden. Tick Show inactive securities to list them.'],
        [3, '3 inactive securities are hidden. Tick Show inactive securities to list them.'],
    ])('says what the server hid when it left no holding (%i hidden)', async (count, text) => {
        openWith([ALPHA], `${SINCE_INCEPTION}&showInactive=false`, emptied({ hiddenInactive: count }));
        expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it('says it of a pick made only of inactive securities, not "widen the range"', async () => {
        openWith([ALPHA], `${SINCE_INCEPTION}&showInactive=false&securityIds=${ALPHA}`, emptied({ hiddenInactive: 1 }));
        expect(await screen.findByText(/1 inactive security is hidden/)).toBeInTheDocument();
        expect(screen.queryByText(/matches the filters/)).not.toBeInTheDocument();
    });

    it('keeps the no-period-end wording ahead of the hidden count', async () => {
        openWith([ALPHA], `${SINCE_INCEPTION}&showInactive=false`, emptied({
            hiddenInactive: 1, series: { ...holdingsResult().series, dates: [], holdings: [] },
        }));
        expect(await screen.findByText('Nothing in this range. Widen the range.')).toBeInTheDocument();
        expect(screen.queryByText(/inactive security is hidden/)).not.toBeInTheDocument();
    });

    it('does not blame the box for a window that is empty for another reason, whatever the ledger holds inactive', async () => {
        // The ledger has an inactive security, the box is unticked, the answer is empty and the
        // server reports nothing hidden: the ordinary wording stands.
        openWith([ALPHA], `${SINCE_INCEPTION}&showInactive=false`, emptied());
        expect(await screen.findByText(/needs shares held in an investment account/)).toBeInTheDocument();
        expect(screen.queryByText(/(security is|securities are) hidden\./)).not.toBeInTheDocument();
        cleanup();
        openWith([ALPHA], `${SINCE_INCEPTION}&showInactive=false&accountIds=${BROKERAGE}`, emptied());
        expect(await screen.findByText(/matches the filters/)).toBeInTheDocument();
    });
});

describe('Holdings performance, layout', () => {
    it('lets only the table scroll: no scroller around the summary and chart, the table\'s own scroller with a floor', async () => {
        open();
        const t = await table();
        const scroller = t.parentElement!;
        expect(scroller).toHaveClass('overflow-auto', 'min-h-fixed-160px');
        const body = scroller.parentElement!;
        expect(body).not.toHaveClass('overflow-auto');
        // The chart's share has a floor, so it is never squeezed to a strip, and the summary keeps its height.
        expect(body.querySelector('figure')!.parentElement).toHaveClass('min-h-fixed-176px', 'flex-[3_1_0%]');
        expect(body.firstElementChild).toHaveClass('shrink-0');
        // The chart fills its share rather than keeping a fixed height.
        expect(body.querySelector('figure')).toHaveClass('h-full');
        // Its plot is marked, so a printout can give it back a height (index.css, print).
        expect(body.querySelector('figure [data-chart-fit]')).not.toBeNull();
    });

    it('lets the name column give way to the figures: capped cell, truncating name, tags that keep their width', async () => {
        open();
        const t = await table();
        const name = within(rowOf(t, DELTA)).getByTitle(/Delta Fund With A Very Long Name/);
        expect(name).toHaveClass('min-w-0', 'flex-1', 'truncate');
        expect(name.className).not.toMatch(/max-w-fixed/);
        // Clipped, so tags that cannot shrink never paint over the Shares column.
        expect(name.closest('th')).toHaveClass('w-full', 'max-w-0', 'overflow-hidden');
        expect(within(t).getAllByRole('columnheader')[0]).toHaveClass('w-full', 'max-w-0', 'overflow-hidden');
        expect(within(rowOf(t, GAMMA)).getByText('Sold 2026-05-04')).toHaveClass('shrink-0', 'whitespace-nowrap');
    });

    it('pads the first column the same in the header, the rows and the total, so the checkboxes line up', async () => {
        open();
        const t = await table();
        const head = within(t).getAllByRole('columnheader')[0]!;
        expect(head).toHaveClass('px-2');
        for (const h of within(t).getAllByRole('rowheader')) expect(h).toHaveClass('pl-2');
        expect(head.className).not.toMatch(/\bpl-/);
    });

    it('wears the Securities page\'s look: header band, hairline dividers, hover', async () => {
        open();
        const t = await table();
        expect(t.querySelector('thead')).toHaveClass('uppercase', 'tracking-wider', 'text-text-muted', 'text-[0.6875rem]');
        expect(t.querySelector('tbody')).toHaveClass('divide-y', 'divide-border/60');
        expect(rowOf(t, ALPHA)).toHaveClass('hover:bg-surface-hover');
    });
});

describe('Holdings performance, export and print', () => {
    it('offers its table and Print, no transactions, and saves the table with no ticks in it', async () => {
        const user = userEvent.setup();
        open();
        const t = await table();
        await user.click(within(t).getByRole('checkbox', { name: 'Plot ALP Alpha Index Fund' }));
        await user.click(screen.getByRole('button', { name: 'Export' }));
        expect(within(screen.getByRole('menu', { name: 'Export' })).getAllByRole('menuitem').map((i) => i.firstChild?.textContent))
            .toEqual(['Table as CSV', 'Print']);
        await user.click(screen.getByRole('menuitem', { name: 'Table as CSV' }));
        await waitFor(() => expect(saved).toHaveLength(1));
        expect(saved[0]!.name).toBe('Holdings performance Since inception.csv');
        const rows = (await textOf(saved[0]!.blob)).split('\r\n');
        expect(rows[0]).toContain('Holding,Ticker,Shares,Value,Income,Gain,Total return (%),A year (%)');
        expect(rows[1]).toContain('Alpha Index Fund');
        expect(rows.filter(Boolean).at(-1)).toContain('All holdings');
    });

    it('prints the report region and hides its controls', async () => {
        open();
        await table();
        expect(screen.getByRole('heading', { level: 1, name: 'Holdings performance' }).closest('[data-print="report"]')).not.toBeNull();
        expect(screen.getByRole('button', { name: 'Export' }).closest('[data-print="hide"]')).not.toBeNull();
        expect(screen.getByLabelText('Period').closest('[data-print="hide"]')).not.toBeNull();
    });
});
