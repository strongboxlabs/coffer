import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { GainSalesResult, GainsResult } from '@/types/report';

import { widgetDomId } from '../../home/homeContext';
import { homeStub, layoutWithTiles, renderHome } from '../../home/homeTestFixtures';
import { account, renderReportView } from '../netWorth/viewTestHarness';
import { gainSalesCsv, gainsTableCsv } from './gainsModel';
import {
    BROKERAGE,
    gainsByTreatment,
    gainsByTreatmentQuarterly,
    gainsTaxableBySecurity,
    INTERNATIONAL,
    LARGE_CAP,
    RETIREMENT,
    taxableSales,
} from './gainsTestFixtures';

// The Capital gains report (ADR-0118 D8) through the real view, the server mocked at
// fetch with the server's wire shapes. Every name and figure is invented. Today is
// 2026-11-28.

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 15, 0, 0));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
});

const usd = (n: number) => formatCurrency(n, 'USD');
const signed = (n: number) => formatSignedChange(n, 'USD');
const YTD = 'dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
/** What the catalog's Capital gains card opens (ADR-0118 D1). */
const CATALOG_GAINS = `kind=gains&grouping=TaxTreatment&bucket=None&${YTD}`;
const TAXABLE_BY_SECURITY = `kind=gains&grouping=Security&bucket=None&taxTreatments=Taxable&${YTD}&name=Taxable%20gains%20this%20year`;
const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];

function open(search = CATALOG_GAINS, answer: GainsResult | ((call: StubbedCall) => GainsResult) = gainsByTreatment()) {
    const { stub } = renderReportView(search, ACCOUNTS);
    stub.on('GET', /\/securities$/, []);
    stub.on('GET', /\/reports\/gains$/, answer);
    stub.on('GET', /\/reports\/gains\/sales$/, taxableSales());
    return stub;
}

/** The Taxable row's sales a page of one at a time, as the server pages them. */
function pageOfOne(call: StubbedCall): GainSalesResult {
    const all = taxableSales();
    const offset = Number(call.search.get('offset') ?? '0');
    return { ...all, sales: all.sales.slice(offset, offset + 1), offset, limit: 1, hasMore: offset + 1 < all.count };
}

const table = () => screen.findByRole('table', { name: 'Capital gains' });
const rowTexts = (t: HTMLElement) => within(t).getAllByRole('row').slice(1).map((r) => r.textContent);
const rowOf = (t: HTMLElement, name: RegExp) => within(t).getByRole('row', { name });

describe('Capital gains', () => {
    it('keeps its notes directly under the table, whose box does not stretch to the page foot', async () => {
        open();
        const box = (await table()).closest('.overflow-auto')!;
        expect(box).not.toBeNull();
        expect(box).not.toHaveClass('flex-1');
    });

    it('asks for the range, the grouping and the period by name, and says what it is', async () => {
        const stub = open();
        await table();
        const asked = stub.callsTo('GET', /\/reports\/gains$/).at(-1)!.search;
        expect(asked.get('grouping')).toBe('TaxTreatment');
        expect(asked.get('bucket')).toBe('None');
        expect(asked.get('dateMode')).toBe('Sliding');
        expect(asked.get('windowCount')).toBe('1');
        expect(asked.get('windowUnit')).toBe('Year');
        expect(asked.get('today')).toBe('2026-11-28');
        expect(asked.has('taxTreatments')).toBe(false);
        expect(await screen.findByText('Capital gains · by tax treatment · year to date')).toBeInTheDocument();
        expect(screen.getByLabelText('Group by')).toHaveValue('TaxTreatment');
        expect(screen.getByLabelText('Period')).toHaveValue('None');
        // A table only: no Table | Chart switch (ADR-0118, call 11).
        expect(screen.queryByRole('button', { name: 'Chart' })).toBeNull();
    });

    it('keeps each column header on one line', async () => {
        open();
        const t = await table();
        for (const h of within(t).getAllByRole('columnheader')) expect(h).toHaveClass('whitespace-nowrap');
    });

    it('lists each tax treatment with its proceeds, cost, short-term, long-term and total gain, and the total', async () => {
        open();
        const t = await table();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Tax treatment', 'Proceeds', 'Cost', 'Short-term', 'Long-term', 'Total gain']);
        expect(rowTexts(t)).toEqual([
            `Taxable${usd(9_125)}${usd(8_888.15)}${signed(-168)}${signed(404.85)}${signed(236.85)}`,
            `Tax-deferred${usd(17_270)}${usd(15_250)}${signed(0)}${signed(2_020)}${signed(2_020)}`,
            `Total${usd(26_395)}${usd(24_138.15)}${signed(-168)}${signed(2_424.85)}${signed(2_256.85)}`,
        ]);
    });

    it('prints a loss in the plain text colour: gains and losses are not spending', async () => {
        open();
        const t = await table();
        const loss = within(rowOf(t, /^Taxable/)).getByText(signed(-168));
        for (const el of [loss, ...ancestorsUpTo(loss, t)]) {
            expect(el.className).not.toMatch(/danger|success|money-(in|out)|tone/);
        }
    });

    it('splits the rows into a block per period when a period is chosen', async () => {
        const stub = open(`kind=gains&grouping=TaxTreatment&bucket=Quarter&${YTD}`, gainsByTreatmentQuarterly());
        const t = await table();
        expect(stub.callsTo('GET', /\/reports\/gains$/).at(-1)!.search.get('bucket')).toBe('Quarter');
        expect(rowTexts(t)).toEqual([
            `2026-Q1${usd(2_985)}${usd(2_580.15)}${signed(0)}${signed(404.85)}${signed(404.85)}`,
            `Taxable${usd(2_985)}${usd(2_580.15)}${signed(0)}${signed(404.85)}${signed(404.85)}`,
            `2026-Q2${usd(9_920)}${usd(10_200)}${signed(0)}${signed(-280)}${signed(-280)}`,
            `Tax-deferred${usd(9_920)}${usd(10_200)}${signed(0)}${signed(-280)}${signed(-280)}`,
            `2026-Q3${usd(13_490)}${usd(11_358)}${signed(-168)}${signed(2_300)}${signed(2_132)}`,
            `Taxable${usd(6_140)}${usd(6_308)}${signed(-168)}${signed(0)}${signed(-168)}`,
            `Tax-deferred${usd(7_350)}${usd(5_050)}${signed(0)}${signed(2_300)}${signed(2_300)}`,
            `2026-Q4${usd(0)}${usd(0)}${signed(0)}${signed(0)}${signed(0)}`,
            `Total${usd(26_395)}${usd(24_138.15)}${signed(-168)}${signed(2_424.85)}${signed(2_256.85)}`,
        ]);
    });

    it('says when no sale falls in the range', async () => {
        open(CATALOG_GAINS, gainsByTreatment({ groupTotals: [], total: { proceeds: 0, cost: 0, shortTerm: 0, longTerm: 0, gain: 0 } }));
        expect(await screen.findByText('No sales in this range. Widen the range, or change the filters.')).toBeInTheDocument();
        expect(screen.queryByRole('table', { name: 'Capital gains' })).toBeNull();
    });
});

describe('Capital gains, a saved report kept to taxable accounts', () => {
    it('sends the tax treatment filter, shows its chip and groups by security', async () => {
        const stub = open(TAXABLE_BY_SECURITY, gainsTaxableBySecurity());
        const t = await table();
        const asked = stub.callsTo('GET', /\/reports\/gains$/).at(-1)!.search;
        expect(asked.getAll('taxTreatments')).toEqual(['Taxable']);
        expect(asked.get('grouping')).toBe('Security');
        expect(screen.getByText('Tax treatment: Taxable')).toBeInTheDocument();
        expect(screen.getByText('Capital gains · taxable accounts · by security · year to date')).toBeInTheDocument();
        expect(within(t).getAllByRole('columnheader')[0]).toHaveTextContent('Security');
        expect(rowTexts(t)).toEqual([
            `Large-Cap Stock B${usd(2_985)}${usd(2_580.15)}${signed(0)}${signed(404.85)}${signed(404.85)}`,
            `International Index${usd(6_140)}${usd(6_308)}${signed(-168)}${signed(0)}${signed(-168)}`,
            `Total${usd(9_125)}${usd(8_888.15)}${signed(-168)}${signed(404.85)}${signed(236.85)}`,
        ]);
    });

    it('offers the five treatments in the Filter, with the note on accounts', async () => {
        open(TAXABLE_BY_SECURITY, gainsTaxableBySecurity());
        await table();
        await userEvent.setup().click(screen.getByRole('button', { name: /^Filter/ }));
        const box = await screen.findByRole('group', { name: 'Tax treatment' });
        expect(within(box).getAllByRole('checkbox').map((c) => c.closest('label')!.textContent))
            .toEqual(['Taxable', 'Tax-deferred', 'Tax-free', 'Other', 'Not set']);
        expect(within(box).getByRole('checkbox', { name: 'Taxable' })).toBeChecked();
        expect(screen.getByText('Each sale counts under its account\'s tax treatment.')).toBeInTheDocument();
    });
});

describe('Capital gains, the sales behind a figure', () => {
    it('opens a treatment\'s sales from its total gain: each sale, its lot and term, adding to the row', async () => {
        const stub = open();
        const t = await table();
        const user = userEvent.setup();
        await user.click(within(rowOf(t, /^Taxable/)).getByRole('button', { name: signed(236.85) }));

        const panel = await screen.findByRole('complementary', { name: 'Taxable · total gain, year to date' });
        const asked = stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search;
        expect(asked.get('drillGroupKey')).toBe('Taxable');
        expect(asked.has('drillGroupId')).toBe(false);
        expect(asked.has('drillPeriod')).toBe(false);
        expect(asked.get('grouping')).toBe('TaxTreatment');
        expect(asked.get('today')).toBe('2026-11-28');

        expect(await within(panel).findByText(`2 sales · ${signed(236.85)}`)).toBeInTheDocument();
        const sales = within(panel).getByRole('table', { name: 'Sales' });
        expect(within(sales).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Sold', 'Security', 'Proceeds', 'Cost', 'Gain']);
        // Shares print as the investment register's Holdings view prints them (formatShares).
        expect(rowTexts(sales)).toEqual([
            `2026-08-21International IndexBrokerage200 shares${usd(6_140)}${usd(6_308)}${signed(-168)}Short-term`,
            `Lot acquired 2026-01-15 · 200 shares · cost ${usd(6_308)} · short-term`,
            `2026-03-12Large-Cap Stock BBrokerage15 shares${usd(2_985)}${usd(2_580.15)}${signed(404.85)}Long-term`,
            `Lot acquired 2022-04-08 · 15 shares · cost ${usd(2_580.15)} · long-term`,
            `Total${usd(9_125)}${usd(8_888.15)}${signed(236.85)}`,
        ]);
        expect(within(panel).getByRole('status')).toHaveTextContent('Showing all 2');
        expect(within(panel).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
        expect(within(panel).queryByRole('link')).toBeNull();
        // The opened figure stays marked.
        expect(within(rowOf(t, /^Taxable/)).getByRole('button', { name: signed(236.85) })).toHaveAttribute('aria-current', 'true');
    });

    it('names the figure clicked: proceeds of a security asks for that security', async () => {
        const stub = open(TAXABLE_BY_SECURITY, gainsTaxableBySecurity());
        const t = await table();
        await userEvent.setup().click(within(rowOf(t, /^International Index/)).getByRole('button', { name: usd(6_140) }));
        await screen.findByRole('complementary', { name: 'International Index · proceeds, year to date' });
        const asked = stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search;
        expect(asked.get('drillGroupId')).toBe(INTERNATIONAL);
        expect(asked.getAll('taxTreatments')).toEqual(['Taxable']);
        expect(asked.has('drillGroupKey')).toBe(false);
        // A security other than the one clicked is not asked for.
        expect(asked.get('drillGroupId')).not.toBe(LARGE_CAP);
    });

    it('in a period block asks for the group in that period, and a period\'s row for every sale in it', async () => {
        const stub = open(`kind=gains&grouping=TaxTreatment&bucket=Quarter&${YTD}`, gainsByTreatmentQuarterly());
        const t = await table();
        const user = userEvent.setup();
        const q3 = within(t).getAllByRole('row', { name: /^Taxable/ })[1]!;
        // Short-term and the total gain are both the loss; the total gain is the last.
        await user.click(within(q3).getAllByRole('button', { name: signed(-168) }).at(-1)!);
        await screen.findByRole('complementary', { name: 'Taxable · total gain, 2026-Q3' });
        let asked = stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search;
        expect(asked.get('drillGroupKey')).toBe('Taxable');
        expect(asked.get('drillPeriod')).toBe('2026-Q3');

        await user.click(within(rowOf(t, /^2026-Q3/)).getByRole('button', { name: usd(13_490) }));
        await screen.findByRole('complementary', { name: '2026-Q3 · proceeds' });
        asked = stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search;
        expect(asked.has('drillGroupKey')).toBe(false);
        expect(asked.get('drillPeriod')).toBe('2026-Q3');
        // A period with no sales opens nothing.
        expect(within(rowOf(t, /^2026-Q4/)).queryAllByRole('button')).toHaveLength(0);
    });

    it('opens every sale from the Total row', async () => {
        const stub = open();
        const t = await table();
        await userEvent.setup().click(within(rowOf(t, /^Total/)).getByRole('button', { name: signed(2_424.85) }));
        await screen.findByRole('complementary', { name: 'All sales · long-term gain, year to date' });
        const asked = stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search;
        expect(asked.has('drillGroupKey')).toBe(false);
        expect(asked.has('drillGroupId')).toBe(false);
        expect(asked.has('drillPeriod')).toBe(false);
    });

    it('moves between figures with the arrow keys, one tab stop for the table', async () => {
        open();
        const t = await table();
        const user = userEvent.setup();
        const buttons = within(t).getAllByRole('button');
        expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
        buttons[0]!.focus();
        await user.keyboard('{ArrowRight}');
        expect(within(rowOf(t, /^Taxable/)).getByRole('button', { name: usd(8_888.15) })).toHaveFocus();
        await user.keyboard('{ArrowDown}');
        expect(within(rowOf(t, /^Tax-deferred/)).getByRole('button', { name: usd(15_250) })).toHaveFocus();
        await user.keyboard('{End}');
        expect(within(rowOf(t, /^Tax-deferred/)).getAllByRole('button').at(-1)).toHaveFocus();
    });

    it('reads the sales a page at a time, the subtitle every sale\'s, and Load more reads the next', async () => {
        const stub = open();
        // A page of one: the server's page, count and total are every sale's.
        stub.on('GET', /\/reports\/gains\/sales$/, pageOfOne);
        const t = await table();
        const user = userEvent.setup();
        await user.click(within(rowOf(t, /^Taxable/)).getByRole('button', { name: signed(236.85) }));
        const panel = await screen.findByRole('complementary', { name: 'Taxable · total gain, year to date' });

        expect(await within(panel).findByText(`2 sales · ${signed(236.85)}`)).toBeInTheDocument();
        expect(within(panel).getByRole('status')).toHaveTextContent('Showing 1 of 2');
        expect(within(within(panel).getByRole('table', { name: 'Sales' })).getAllByText(/^2026-/)).toHaveLength(1);
        expect(stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search.get('offset')).toBe('0');

        await user.click(within(panel).getByRole('button', { name: 'Load more' }));
        await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('Showing all 2'));
        expect(stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search.get('offset')).toBe('1');
        expect(within(within(panel).getByRole('table', { name: 'Sales' })).getAllByText(/^2026-0[38]-/)).toHaveLength(2);
        expect(within(panel).queryByRole('button', { name: 'Load more' })).toBeNull();
    });

    it('exports every sale, reading each page, not only those shown', async () => {
        const all = taxableSales();
        const stub = open();
        stub.on('GET', /\/reports\/gains\/sales$/, pageOfOne);
        const built: Blob[] = [];
        Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (b: Blob) => { built.push(b); return 'blob:1'; } });
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
        const t = await table();
        const user = userEvent.setup();
        await user.click(within(rowOf(t, /^Taxable/)).getByRole('button', { name: signed(236.85) }));
        const panel = await screen.findByRole('complementary', { name: 'Taxable · total gain, year to date' });
        await within(panel).findByText('Showing 1 of 2');

        await user.click(within(panel).getByRole('button', { name: 'Export CSV' }));
        await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
        const text = await new Promise<string>((resolve) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result as string);
            r.readAsText(built[0]!);
        });
        // The file the whole result writes (the reader may keep the file's byte-order mark).
        const withoutMark = (s: string) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
        expect(withoutMark(text)).toBe(withoutMark(gainSalesCsv(all)));
        click.mockRestore();
    });

    it('closes with Esc, focus back on the figure', async () => {
        open();
        const t = await table();
        const user = userEvent.setup();
        const figure = within(rowOf(t, /^Tax-deferred/)).getByRole('button', { name: usd(17_270) });
        await user.click(figure);
        await screen.findByRole('complementary', { name: 'Tax-deferred · proceeds, year to date' });
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        expect(figure).toHaveFocus();
    });
});

describe('Capital gains as CSV', () => {
    it('lists each group with its figures and the total', () => {
        const lines = gainsTableCsv(gainsByTreatment(), 'TaxTreatment').trimEnd().split('\r\n');
        expect(lines).toEqual([
            'Tax treatment,Proceeds,Cost,Short-term,Long-term,Total gain,Currency',
            'Taxable,9125.00,8888.15,-168.00,404.85,236.85,USD',
            'Tax-deferred,17270.00,15250.00,0.00,2020.00,2020.00,USD',
            'Total,26395.00,24138.15,-168.00,2424.85,2256.85,USD',
        ]);
    });

    it('by period, names each row\'s period and each period\'s total', () => {
        const lines = gainsTableCsv(gainsByTreatmentQuarterly(), 'TaxTreatment').trimEnd().split('\r\n');
        expect(lines[0]).toBe('Period,Tax treatment,Proceeds,Cost,Short-term,Long-term,Total gain,Currency');
        expect(lines[1]).toBe('2026-Q1,Taxable,2985.00,2580.15,0.00,404.85,404.85,USD');
        expect(lines[2]).toBe('2026-Q1,Total,2985.00,2580.15,0.00,404.85,404.85,USD');
        expect(lines).toContain('2026-Q3,Tax-deferred,7350.00,5050.00,0.00,2300.00,2300.00,USD');
        expect(lines).toContain('2026-Q4,Total,0.00,0.00,0.00,0.00,0.00,USD');
        expect(lines.at(-1)).toBe(',Total,26395.00,24138.15,-168.00,2424.85,2256.85,USD');
    });

    it('lists each sale and the lots it sold from, then the total', () => {
        const lines = gainSalesCsv(taxableSales()).trimEnd().split('\r\n');
        expect(lines).toEqual([
            'Row,Sold,Account,Security,Ticker,Tax treatment,Acquired,Shares,Proceeds,Cost,Short-term,Long-term,Gain,Term,Currency',
            'Sale,2026-08-21,Brokerage,International Index,,Taxable,,200,6140.00,6308.00,-168.00,0.00,-168.00,Short,USD',
            'Lot,2026-08-21,Brokerage,International Index,,Taxable,2026-01-15,200,,6308.00,,,,Short,USD',
            'Sale,2026-03-12,Brokerage,Large-Cap Stock B,,Taxable,,15,2985.00,2580.15,0.00,404.85,404.85,Long,USD',
            'Lot,2026-03-12,Brokerage,Large-Cap Stock B,,Taxable,2022-04-08,15,,2580.15,,,,Long,USD',
            'Total,,,,,,,,9125.00,8888.15,-168.00,404.85,236.85,,USD',
        ]);
    });

    it('writes a sale and a lot of a fraction of a share in plain digits', () => {
        const all = taxableSales();
        const tiny = { ...all, sales: [{ ...all.sales[0]!, quantity: 0.0000005, lots: [{ ...all.sales[0]!.lots[0]!, quantity: 0.0000005 }] }] };
        const lines = gainSalesCsv(tiny).trimEnd().split('\r\n');
        expect(lines[1]!.split(',')[7]).toBe('0.0000005');
        expect(lines[2]!.split(',')[7]).toBe('0.0000005');
    });
});

describe('the Capital gains tile', () => {
    const ID = 'report:catalog:gains';

    it('shows the total gain over its range, split short- and long-term, and opens nothing', async () => {
        const s = homeStub({ prefs: layoutWithTiles([{ id: ID }]) });
        s.on('GET', /\/reports\/gains$/, gainsByTreatment());
        renderHome();

        const panel = await waitFor(() => {
            const frame = document.getElementById(widgetDomId(ID));
            expect(frame).not.toBeNull();
            return frame!;
        });
        expect(await within(panel).findByRole('heading', { level: 2, name: 'Capital gains · year to date' })).toBeInTheDocument();
        expect(await within(panel).findByText(signed(2_256.85))).toBeInTheDocument();
        expect(within(panel).getByText('Total gain')).toBeInTheDocument();
        expect(within(panel).getByText(`Short-term ${signed(-168)} · long-term ${signed(2_424.85)}`)).toBeInTheDocument();
        expect(within(panel).getAllByRole('link').map((l) => l.textContent)).toEqual(['Open report →']);
        expect(within(panel).queryAllByRole('button', { name: signed(236.85) })).toHaveLength(0);
    });
});

/** Every element from `el`'s parent up to (not including) `stop`. */
function ancestorsUpTo(el: HTMLElement, stop: HTMLElement): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (let p = el.parentElement; p !== null && p !== stop; p = p.parentElement) out.push(p);
    return out;
}
