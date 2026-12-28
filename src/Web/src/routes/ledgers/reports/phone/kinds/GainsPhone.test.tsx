import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { StubbedCall } from '@/lib/annotations/fetchStub';
import { formatCurrency, formatSignedChange } from '@/lib/money';
import type { GainSalesResult, GainsResult } from '@/types/report';

import { gainSalesCsv } from '../../gains/gainsModel';
import {
    BROKERAGE, RETIREMENT, figures, gainsByTreatment, gainsByTreatmentQuarterly, taxableSales,
} from '../../gains/gainsTestFixtures';
import { GainsTable } from '../../gains/GainsTable';
import { SALES_HINT } from '../../gains/GainsTable';
import { account } from '../../netWorth/viewTestHarness';
import { tapHint } from '../tapHint';
import { figuresOf, lossOf, MATRIX } from './boundaryKindFixtures';
import { GainsPhone } from './GainsPhone';
import { captureDownloads, installKindHarness, readBlob, renderKind } from './investmentTestKit';

installKindHarness();

const usd = (n: number) => formatCurrency(n, 'USD');
const signed = (n: number) => formatSignedChange(n, 'USD');
const YTD = 'dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';
const BY_TREATMENT = `kind=gains&grouping=TaxTreatment&bucket=None&${YTD}`;
const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];

function open(answer: GainsResult = gainsByTreatment(), sales: GainSalesResult | ((call: StubbedCall) => GainSalesResult) = taxableSales()) {
    return renderKind(GainsPhone, BY_TREATMENT, (stub) => {
        stub.on('GET', /\/reports\/gains$/, answer);
        stub.on('GET', /\/reports\/gains\/sales$/, sales);
    }, { accounts: ACCOUNTS });
}

/** The Taxable row's sales a page of one at a time, as the server pages them. */
function pageOfOne(call: StubbedCall): GainSalesResult {
    const all = taxableSales();
    const offset = Number(call.search.get('offset') ?? '0');
    return { ...all, sales: all.sales.slice(offset, offset + 1), offset, limit: 1, hasMore: offset + 1 < all.count };
}

const table = () => screen.findByRole('table', { name: 'Capital gains' });
const rowOf = (t: HTMLElement, name: RegExp) => within(t).getByRole('row', { name });
const cellsOf = (row: HTMLElement) => Array.from((row as HTMLTableRowElement).cells).map((c) => c.textContent);

describe('GainsPhone, by quarter', () => {
    const quarterly = `kind=gains&grouping=TaxTreatment&bucket=Quarter&${YTD}`;

    it('holds the first column at a width of its own, header, period rows, group rows and Total alike, so a period label does not break', async () => {
        renderKind(GainsPhone, quarterly, (stub) => {
            stub.on('GET', /\/reports\/gains$/, gainsByTreatmentQuarterly());
        }, { accounts: ACCOUNTS });
        const t = await table();

        const heads = within(t).getAllByRole('rowheader').concat(within(t).getAllByRole('columnheader').slice(0, 1));
        expect(heads.length).toBeGreaterThan(4);
        for (const head of heads) expect(head).toHaveClass('min-w-fixed-128px', 'max-w-fixed-176px');
        expect(within(t).getByRole('rowheader', { name: '2026-Q1' })).toHaveClass('sticky', 'left-0');
        expect(within(t).getByRole('rowheader', { name: 'Total' })).toHaveClass('min-w-fixed-128px');
    });

    it('draws the desktop table with no width on its first column', () => {
        const view = render(
            <GainsTable result={gainsByTreatmentQuarterly()} grouping="TaxTreatment" label="Gains" drilled={null} onOpen={() => {}} scrollClassName="" />,
        );
        for (const head of Array.from(view.container.querySelectorAll('th'))) expect(head.className).not.toContain('min-w-fixed-128px');
    });
});

describe('GainsPhone', () => {
    it('draws the desktop table in its touch drawing, with the tap hint worded as the desktop\'s hover hint', async () => {
        open();
        const t = await table();
        for (const row of within(t).getAllByRole('row')) expect(row).toHaveClass('h-control-44px');
        expect(screen.getByText('Tap for sales')).toBeInTheDocument();
        // The phone's hint is the desktop's hover hint with its verb changed, never another sentence.
        expect(tapHint(SALES_HINT)).toBe('Tap for sales');
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Tax treatment', 'Proceeds', 'Cost', 'Short-term', 'Long-term', 'Total gain']);
    });

    it('prints a loss as plain text, as the desktop does', async () => {
        open();
        const t = await table();
        expect(within(rowOf(t, /^Taxable/)).getByText(signed(-168))).toBeInTheDocument();
        expect(t.querySelector('.text-state-danger')).toBeNull();
    });

    it('opens a figure\'s sales as a sheet of sale cards with the count and Export CSV, and no report link', async () => {
        const { stub } = open();
        const t = await table();
        await userEvent.click(within(rowOf(t, /^Taxable/)).getByRole('button', { name: signed(236.85) }));

        const sheet = await screen.findByRole('dialog', { name: 'Taxable · total gain, year to date' });
        expect(await within(sheet).findByText(`2 sales · ${signed(236.85)}`)).toBeInTheDocument();
        expect(within(sheet).getByText('Showing all 2')).toBeInTheDocument();
        expect(within(sheet).getByText('International Index')).toBeInTheDocument();
        expect(within(sheet).getByText(/Lot acquired 2026-01-15 · 200 shares/)).toBeInTheDocument();
        expect(within(sheet).getByText('Total')).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
        expect(within(sheet).queryByText(/Open as/)).toBeNull();
        expect(sheet).toHaveClass('h-auto', 'max-h-sheet-tall');
        expect(sheet).not.toHaveClass('max-h-sheet-picker');
        const asked = stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search;
        expect(asked.get('drillGroupKey')).toBe('Taxable');
        expect(asked.get('grouping')).toBe('TaxTreatment');
    });

    it('reads the sales a page at a time: the count of every sale, Load more in the footer reading the next', async () => {
        const { stub } = open(gainsByTreatment(), pageOfOne);
        const t = await table();
        await userEvent.click(within(rowOf(t, /^Taxable/)).getByRole('button', { name: signed(236.85) }));
        const sheet = await screen.findByRole('dialog', { name: /total gain/ });

        expect(await within(sheet).findByText('Showing 1 of 2')).toBeInTheDocument();
        await userEvent.click(within(sheet).getByRole('button', { name: 'Load more' }));
        await within(sheet).findByText('Showing all 2');
        expect(stub.callsTo('GET', /\/reports\/gains\/sales$/).at(-1)!.search.get('offset')).toBe('1');
        expect(within(sheet).queryByRole('button', { name: 'Load more' })).toBeNull();
    });

    it('exports every sale, reading each page, as the desktop panel\'s CSV', async () => {
        const saved = captureDownloads();
        open(gainsByTreatment(), pageOfOne);
        const t = await table();
        await userEvent.click(within(rowOf(t, /^Taxable/)).getByRole('button', { name: signed(236.85) }));
        const sheet = await screen.findByRole('dialog', { name: /total gain/ });
        await userEvent.click(await within(sheet).findByRole('button', { name: 'Export CSV' }));

        await waitFor(() => expect(saved.blobs).toHaveLength(1));
        expect(await readBlob(saved.blobs[0]!)).toBe(gainSalesCsv(taxableSales()));
    });

    it('closes with Esc and with Close, focus back on the figure', async () => {
        open();
        const t = await table();
        const figure = within(rowOf(t, /^Tax-deferred/)).getByRole('button', { name: usd(17_270) });
        await userEvent.click(figure);
        const sheet = await screen.findByRole('dialog', { name: 'Tax-deferred · proceeds, year to date' });
        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(figure).toHaveFocus();

        await userEvent.click(figure);
        await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(sheet).not.toBeInTheDocument();
    });

    it('says a failed read of the sales, and an empty range, in the desktop\'s words', async () => {
        const { stub } = open();
        stub.on('GET', /\/reports\/gains\/sales$/, () => { throw new Error('refused'); });
        const t = await table();
        await userEvent.click(within(rowOf(t, /^Taxable/)).getByRole('button', { name: signed(236.85) }));
        expect(await within(await screen.findByRole('dialog')).findByRole('alert')).toBeInTheDocument();
    });

    it('says a range with no sales in the desktop\'s words', async () => {
        open(gainsByTreatment({ groupTotals: [], total: figures(0, 0, 0, 0, 0) }));
        expect(await screen.findByText('No sales in this range. Widen the range, or change the filters.')).toBeInTheDocument();
    });
});

/** The boundary matrix (engineering standards 5.2.1): every position and production shape in each currency's places. */
describe('the Gains table over the boundary matrix', () => {
    const resultFor = (f: ReturnType<typeof figuresOf>, code: string): GainsResult => {
        const fs = figures(f.value, f.cost, f.gain, 0, f.gain);
        return gainsByTreatment({
            currencyCode: code,
            groupTotals: [{
                groupId: null, groupKey: 'Taxable', groupName: 'Taxable', ticker: null, figures: fs, currencyCode: code, rateUnavailable: [],
            }],
            total: fs,
        });
    };
    const drawn = (touch: boolean, result: GainsResult) => {
        const view = render(<GainsTable result={result} grouping="TaxTreatment" label="Gains" drilled={null} onOpen={() => {}} touch={touch} />);
        const t = within(view.container).getByRole('table', { name: 'Gains' });
        return { view, cells: cellsOf(rowOf(t, /^Taxable/)) };
    };

    it.each(MATRIX)('prints $position.name in $code as the figures say, and as the desktop prints them', ({ position, code }) => {
        const f = figuresOf(position);
        const expected = [
            'Taxable', formatCurrency(f.value, code), formatCurrency(f.cost, code), formatSignedChange(f.gain, code),
            formatSignedChange(0, code), formatSignedChange(f.gain, code),
        ];
        const phone = drawn(true, resultFor(f, code));
        expect(phone.cells).toEqual(expected);
        phone.view.unmount();
        expect(drawn(false, resultFor(f, code)).cells).toEqual(expected);
    });

    it.each(MATRIX)('draws a loss of $position.name in $code plain', ({ position, code }) => {
        const f = lossOf(position);
        const { view } = drawn(true, resultFor(f, code));
        expect(view.container.querySelector('.text-state-danger')).toBeNull();
    });
});
