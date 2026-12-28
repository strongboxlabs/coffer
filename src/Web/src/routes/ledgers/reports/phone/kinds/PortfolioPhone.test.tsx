import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { formatCurrency, formatPrice, formatShares, formatSignedChange } from '@/lib/money';
import type { PortfolioResult } from '@/types/report';

import { account } from '../../netWorth/viewTestHarness';
import { portfolioLotsCsv } from '../../portfolio/portfolioModel';
import { PortfolioTable } from '../../portfolio/PortfolioTable';
import {
    BROKERAGE, RETIREMENT, US_TOTAL, figures, portfolioBySecurity, security, usTotalLots,
} from '../../portfolio/portfolioTestFixtures';
import { formatChangePercent, formatShare } from '../../reportTableModel';
import { figuresOf, lossOf, MATRIX } from './boundaryKindFixtures';
import { captureDownloads, installKindHarness, readBlob, renderKind } from './investmentTestKit';
import { PortfolioPhone } from './PortfolioPhone';

installKindHarness();

const BY_SECURITY = `kind=portfolio&asOf=EndOfLastMonth&grouping=Security&accountIds=${BROKERAGE}&accountIds=${RETIREMENT}`;
const ACCOUNTS = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: RETIREMENT, name: 'Retirement Account', accountType: 'investment' }),
];
const usd = (n: number) => formatCurrency(n, 'USD');

function open(answer: PortfolioResult = portfolioBySecurity()) {
    return renderKind(PortfolioPhone, BY_SECURITY, (stub) => {
        stub.on('GET', /\/reports\/portfolio$/, answer);
        stub.on('GET', /\/reports\/portfolio\/lots$/, usTotalLots());
    }, { accounts: ACCOUNTS });
}

const table = () => screen.findByRole('table', { name: 'Portfolio' });
const cellsOf = (row: HTMLElement) => Array.from((row as HTMLTableRowElement).cells).map((c) => c.textContent);
const rowNamed = (t: HTMLElement, name: string) =>
    within(t).getAllByRole('row').find((r) => (r as HTMLTableRowElement).cells[0]?.textContent === name)!;

describe('PortfolioPhone', () => {
    it('draws the desktop table in its touch drawing under the report frame, with the tap hint', async () => {
        open();
        const t = await table();
        for (const row of within(t).getAllByRole('row')) expect(row).toHaveClass('h-control-44px');
        expect(screen.getByText('Tap for lots')).toBeInTheDocument();
        expect(screen.queryByText(/Click for/)).toBeNull();
        expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
        expect(within(t).getAllByRole('columnheader').map((h) => h.textContent))
            .toEqual(['Security', 'Shares', 'Price', 'Value', 'Cost basis', 'Unrealized', 'Gain %', '% of portfolio']);
    });

    it('colours a loss in Unrealized and Gain % red, and a gain plain', async () => {
        open();
        const t = await table();
        const bond = rowNamed(t, 'Bond Index');
        expect(within(bond).getByText(formatSignedChange(-1_303.5, 'USD'))).toHaveClass('text-state-danger');
        expect(within(bond).getByText(formatChangePercent(-3.2))).toHaveClass('text-state-danger');
        const us = rowNamed(t, 'US Total Market Index');
        expect(within(us).getByText(formatSignedChange(21_278, 'USD'))).not.toHaveClass('text-state-danger');
        expect(within(us).getByText(formatChangePercent(32.2))).not.toHaveClass('text-state-danger');
    });

    it('opens a holding\'s lots as a sheet of lot cards with the count and Export CSV in the footer, and no report link', async () => {
        const { stub } = open();
        const t = await table();
        await userEvent.click(within(rowNamed(t, 'US Total Market Index')).getByRole('button', { name: usd(87_438) }));

        const sheet = await screen.findByRole('dialog', { name: 'US Total Market Index · lots on 2026-10-31' });
        expect(await within(sheet).findByText('Showing all 4')).toBeInTheDocument();
        expect(within(sheet).getAllByText('Retirement Account')).toHaveLength(2);
        expect(within(sheet).getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
        expect(within(sheet).queryByText(/Open as/)).toBeNull();
        expect(within(sheet).queryByRole('link')).toBeNull();
        const asked = stub.callsTo('GET', /\/reports\/portfolio\/lots$/).at(-1)!.search;
        expect(asked.get('securityId')).toBe(US_TOTAL);
        expect(asked.get('asOf')).toBe('EndOfLastMonth');
    });

    it('draws a lot card as drawn: the acquired date a bold 15px figure, a two-by-two grid of 15px figures, the Total\'s in semibold', async () => {
        open();
        const t = await table();
        await userEvent.click(within(rowNamed(t, 'US Total Market Index')).getByRole('button', { name: usd(87_438) }));
        const sheet = await screen.findByRole('dialog', { name: /lots on/ });
        await within(sheet).findByText('Showing all 4');

        const lots = usTotalLots().lots;
        const date = within(sheet).getAllByText(lots[0]!.acquiredOn)[0]!;
        expect(date).toHaveClass('font-mono', 'font-semibold');
        expect(date.closest('div')).toHaveClass('text-[0.9375rem]', 'leading-5');
        expect(within(sheet).getAllByText('Acquired')[0]).toHaveClass('text-text-muted');
        const card = date.closest('div.rounded')!;
        const grid = card.querySelector('.grid')!;
        expect(grid).toHaveClass('grid-cols-2');
        expect(grid.children).toHaveLength(4);
        for (const figure of Array.from(grid.querySelectorAll<HTMLElement>('.font-mono'))) {
            expect(figure).toHaveClass('text-[0.9375rem]', 'leading-5');
            expect(figure).not.toHaveClass('font-semibold');
        }
        const total = within(sheet).getByText('Total').closest('div.rounded')!;
        for (const figure of Array.from(total.querySelectorAll<HTMLElement>('.grid .font-mono'))) {
            expect(figure).toHaveClass('font-semibold');
        }
    });

    it('is a sheet as high as its cards up to the tall sheet\'s cap, its body scrolling inside it', async () => {
        open();
        const t = await table();
        await userEvent.click(within(rowNamed(t, 'US Total Market Index')).getByRole('button', { name: usd(87_438) }));
        const sheet = await screen.findByRole('dialog', { name: /lots on/ });

        expect(sheet).toHaveClass('h-auto', 'max-h-sheet-tall');
        expect(sheet).not.toHaveClass('h-full');
        expect(sheet).not.toHaveClass('max-h-sheet-picker');
    });

    it('saves the lots as the desktop panel\'s own CSV', async () => {
        const saved = captureDownloads();
        open();
        const t = await table();
        await userEvent.click(within(rowNamed(t, 'US Total Market Index')).getByRole('button', { name: usd(87_438) }));
        const sheet = await screen.findByRole('dialog', { name: /lots on/ });
        await userEvent.click(await within(sheet).findByRole('button', { name: 'Export CSV' }));

        await waitFor(() => expect(saved.blobs).toHaveLength(1));
        expect(await readBlob(saved.blobs[0]!)).toBe(portfolioLotsCsv(usTotalLots()));
        expect(saved.names[0]).toMatch(/lots/i);
    });

    it('says a failed lots read in the panel\'s words and still offers no export', async () => {
        renderKind(PortfolioPhone, BY_SECURITY, (stub) => {
            stub.on('GET', /\/reports\/portfolio$/, portfolioBySecurity());
            stub.on('GET', /\/reports\/portfolio\/lots$/, () => { throw new Error('refused'); });
        }, { accounts: ACCOUNTS });
        const t = await table();
        await userEvent.click(within(rowNamed(t, 'US Total Market Index')).getByRole('button', { name: usd(87_438) }));

        const sheet = await screen.findByRole('dialog');
        expect(await within(sheet).findByRole('alert')).toBeInTheDocument();
        expect(within(sheet).queryByRole('button', { name: 'Export CSV' })).toBeNull();
    });

    it('says an empty portfolio in the desktop\'s words', async () => {
        open(portfolioBySecurity({ groups: [], total: figures(0, 0, 0, null, null) }));
        expect(await screen.findByText('Nothing was held on 2026-10-31.')).toBeInTheDocument();
        expect(screen.queryByRole('table', { name: 'Portfolio' })).toBeNull();
    });

    it('says a failed report with a 48px Try again that asks again', async () => {
        let calls = 0;
        renderKind(PortfolioPhone, BY_SECURITY, (stub) => {
            stub.on('GET', /\/reports\/portfolio$/, () => {
                calls += 1;
                if (calls === 1) throw new Error('refused');
                return portfolioBySecurity();
            });
        }, { accounts: ACCOUNTS });
        const retry = await screen.findByRole('button', { name: 'Try again' });
        expect(retry).toHaveClass('h-control-48px');
        await userEvent.click(retry);
        await table();
        expect(calls).toBe(2);
    });
});

/** The boundary matrix (engineering standards 5.2.1): every position and production shape in each currency's places. */
describe('the Portfolio table over the boundary matrix', () => {
    const resultFor = (row: ReturnType<typeof figuresOf>, code: string): PortfolioResult => portfolioBySecurity({
        currencyCode: code,
        groups: [{
            groupId: null, groupName: null, subtotal: null, currencyCode: code, rateUnavailable: [],
            rows: [security('sec-a', 'Fund A', row.quantity, row.price,
                figures(row.value, row.cost, row.gain, row.gainPercent, 100), { currencyCode: code })],
        }],
        total: figures(row.value, row.cost, row.gain, row.gainPercent, 100),
    });
    const drawn = (touch: boolean, result: PortfolioResult) => {
        const view = render(<PortfolioTable result={result} label="Portfolio" drilled={null} onOpen={() => {}} touch={touch} />);
        const t = within(view.container).getByRole('table', { name: 'Portfolio' });
        return { view, cells: cellsOf(rowNamed(t, 'Fund A')) };
    };

    it.each(MATRIX)('prints $position.name in $code as the figures say, and as the desktop prints them', ({ position, code }) => {
        const f = figuresOf(position);
        const expected = [
            'Fund A', formatShares(f.quantity), formatPrice(f.price, code), formatCurrency(f.value, code),
            formatCurrency(f.cost, code), formatSignedChange(f.gain, code), formatChangePercent(f.gainPercent), formatShare(100),
        ];
        const phone = drawn(true, resultFor(f, code));
        expect(phone.cells).toEqual(expected);
        phone.view.unmount();
        expect(drawn(false, resultFor(f, code)).cells).toEqual(expected);
    });

    it.each(MATRIX)('draws a loss of $position.name in $code red in both figures and nothing else', ({ position, code }) => {
        const f = lossOf(position);
        const { view } = drawn(true, resultFor(f, code));
        const t = within(view.container).getByRole('table', { name: 'Portfolio' });
        const row = rowNamed(t, 'Fund A');
        const red = Array.from(row.querySelectorAll('.text-state-danger')).map((e) => e.textContent);
        expect(red).toEqual([formatSignedChange(f.gain, code), formatChangePercent(f.gainPercent)]);
    });

    it('prints twelve-point-three-four-five-six shares whole', () => {
        const row = figuresOf({ name: 'four-place', quantity: '12.3456', buyPrice: '45.67' });
        const phone = drawn(true, resultFor(row, 'USD'));
        expect(phone.cells[1]).toBe('12.3456');
    });
});

it('keeps a figure that opens lots a 44px target', async () => {
    open();
    const t = await table();
    const button = within(rowNamed(t, 'US Total Market Index')).getByRole('button', { name: usd(87_438) });
    expect(button.className).toContain('h-control-44px');
    fireEvent.click(button);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
});
