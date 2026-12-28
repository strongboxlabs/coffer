import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

import { problem } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { InvestmentLotDto, LedgerInvestmentAction } from '@/lib/types';

import { draftOf, installEditorHarness, mountEditor, stubbed } from './editorSheetFixtures';

/**
 * The lot card of the phone editor: the lots a Sell, SellXfr or Transfer shares takes, oldest
 * first, and the basis closed or carried. The figures and sentences are the lot plan's
 * (`useFifoPreview`); here they are held to what the card shows: over the boundary matrix, the
 * shortfall sentence, a part of a lot on one line, a hundred lots in a region that scrolls
 * inside the card, the sideways scroll's fade and bar, and the basis a transfer carries in the
 * footer. Mocked at `fetch`. Every name and figure is synthetic.
 */

installEditorHarness();

const lot = (lotId: string, acquiredAt: string, quantity: number, unitCost: number): InvestmentLotDto => ({
    lotId, acquiredAt, quantity, unitCost,
});
const serve = (lots: InvestmentLotDto[], mayDiffer = false) =>
    stubbed().on('GET', /\/lots$/, { lots, mayDiffer });

const sheet = () => screen.getByRole('dialog', { name: 'New investment transaction' });
const open = (action: LedgerInvestmentAction, over = {}, currency: ShapeCurrency = 'USD') =>
    mountEditor('phone', currency, {
        mode: { kind: 'new', initialDraft: draftOf(action, over), onCreated: vi.fn() },
    });
const saleCard = () => within(sheet()).findByRole('region', { name: 'FIFO lot consumption preview' });
const plain = (s: string | null | undefined) => s?.replace(/\u00a0/g, ' ') ?? '';

// The basis each position's lot closes, at the currency's places, written out.
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, string]> = [
    [TYPICAL, 'JPY', '1,800'],
    [TYPICAL, 'USD', '1,800.00'],
    [TYPICAL, 'KWD', '1,800.000'],
    [LARGE_FRACTIONAL, 'JPY', '1,000,000'],
    [LARGE_FRACTIONAL, 'USD', '999,999.99'],
    [LARGE_FRACTIONAL, 'KWD', '999,999.991'],
];
const NAMED = CASES.map(([p, c, basis]) => [p.name, c, p, basis] as const);

describe('the lot card of a sale', () => {
    it.each(NAMED)('%s position in %s: one lot closed, its basis the total', async (_n, currency, position, basis) => {
        serve([lot('l1', '2026-01-02T00:00:00Z', Number(position.quantity), Number(position.buyPrice))]);
        open('sell', { shares: -Number(position.quantity), price: Number(position.buyPrice) }, currency);

        const card = await saleCard();
        await within(card).findByText('Will close 1 lot');

        expect(within(card).getByText('Total basis closed')).toBeInTheDocument();
        expect(plain(card.textContent)).toContain(basis);
        expect(within(card).getByText('2026-01-02')).toBeInTheDocument();
        expect(within(card).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('asks for the lots on the sale\'s date, without the sale itself', async () => {
        serve([lot('l1', '2026-01-02T00:00:00Z', 10, 100)]);
        open('sell', { shares: -5, price: 110 });

        await saleCard();
        await waitFor(() => expect(stubbed().callsTo('GET', /\/lots$/)).toHaveLength(1));
        const [call] = stubbed().callsTo('GET', /\/lots$/);

        expect(call!.search.get('as_of')).toBe('2026-05-03T00:00:00.000Z');
        expect(call!.search.get('transfer')).toBeNull();
    });

    it('says in an alert that the sale exceeds the position, and by how much', async () => {
        serve([lot('l1', '2026-01-02T00:00:00Z', 4, 100)]);
        open('sell', { shares: -10, price: 110 });

        const card = await saleCard();
        const alert = await within(card).findByRole('alert');

        expect(alert).toHaveTextContent('Exceeds the position held on this date by 6 sh. Save will be refused.');
    });

    it('says "No open lots" when there are none, and still warns of the shortfall', async () => {
        serve([]);
        open('sell', { shares: -3, price: 110 });

        const card = await saleCard();

        await within(card).findByText('No open lots');
        expect(within(card).getByRole('alert')).toHaveTextContent('by 3 sh');
        expect(within(card).queryByRole('table')).not.toBeInTheDocument();
    });

    it('sets a part of a lot as the count taken, then "of" the count open, on one line', async () => {
        serve([
            lot('l1', '2026-01-02T00:00:00Z', 5, 100),
            lot('l2', '2026-02-02T00:00:00Z', 10, 120),
        ]);
        open('sell', { shares: -9, price: 130 });

        const card = await saleCard();
        const rows = await within(card).findAllByRole('row');
        // Heading row, then the whole lot and the part of the second.
        expect(rows).toHaveLength(3);
        const part = within(rows[2]!).getAllByRole('cell')[1]!;

        expect(plain(part.textContent)).toBe('4 of 10');
        expect(within(rows[1]!).getAllByRole('cell')[1]).toHaveTextContent(/^5$/);
    });

    // The design draws "10 of 25" on one line (frame 11). When the card is too narrow for every
    // column on one line the Shares cell breaks, and only between the count taken and "of"; when
    // even that is not enough the table scrolls sideways under the fixed Acquired column (frame
    // 14b). The words are kept whole by nowrap spans, and the table takes the card's width, not
    // its own widest, so the browser narrows it before it scrolls.
    it.each(NAMED)('%s position in %s: a part of a lot breaks only between the count taken and "of"', async (_n, currency, position) => {
        serve([lot('l1', '2026-01-02T00:00:00Z', Number(position.quantity), Number(position.buyPrice))]);
        open('sell', { shares: -1, price: Number(position.buyPrice) }, currency);

        const card = await saleCard();
        const rows = await within(card).findAllByRole('row');
        const cell = within(rows[1]!).getAllByRole('cell')[1]!;
        const [taken, open_] = Array.from(cell.children);

        expect(cell.children).toHaveLength(2);
        expect(taken).toHaveClass('whitespace-nowrap');
        expect(open_).toHaveClass('whitespace-nowrap');
        expect(taken!.textContent).toMatch(/^\S+$/);
        expect(open_!.textContent).toMatch(/^of \S+$/);
        expect(plain(cell.textContent)).toBe(`${taken!.textContent} ${open_!.textContent}`);
        expect(cell).not.toHaveClass('whitespace-nowrap');
        expect(cell.querySelector('.flex-col')).toBeNull();

        const table = within(card).getByRole('table');
        expect(table).toHaveClass('w-full', 'min-w-full');
        expect(table).not.toHaveClass('w-max');
    });

    it('keeps a whole lot\'s count, its dates and its figures each on one line', async () => {
        serve([lot('l1', '2026-01-02T00:00:00Z', 5, 100)]);
        open('sell', { shares: -5, price: 130 });

        const card = await saleCard();
        const rows = await within(card).findAllByRole('row');

        for (const cell of within(rows[1]!).getAllByRole('cell')) expect(cell).toHaveClass('whitespace-nowrap');
    });

    it('draws the design\'s sizes: 13px headings in the desktop table\'s capitals, 15px headline and total, 30px rows', async () => {
        serve([lot('l1', '2026-01-02T00:00:00Z', 5, 100)]);
        open('sell', { shares: -3, price: 110 });

        const card = await saleCard();
        const headline = await within(card).findByText('Will close 1 lot');

        expect(headline).toHaveClass('text-[0.9375rem]', 'font-semibold');
        // The total under its caption.
        expect(within(card).getByText('Total basis closed').nextElementSibling).toHaveClass('text-[0.9375rem]', 'font-semibold');
        const headings = within(card).getAllByRole('columnheader');
        expect(headings.map((h) => h.textContent)).toEqual(['Acquired', 'Shares', 'Unit cost', 'Basis']);
        for (const h of headings) {
            expect(h).toHaveClass('font-semibold');
            expect(h.closest('tr')).toHaveClass('uppercase', 'tracking-wider');
            expect(h.closest('tr')).toHaveClass('h-control-24px');
        }
        expect(within(card).getAllByRole('row')[1]).toHaveClass('h-control-30px');
    });

    it('says the lots could not be read, and that Save still checks them', async () => {
        stubbed().on('GET', /\/lots$/, problem(500, 'Down.'));
        open('sell', { shares: -3, price: 110 });

        const card = await saleCard();

        expect(await within(card).findByRole('alert')).toHaveTextContent(
            'The lots held on this date could not be read, so this sale cannot be previewed. Save still checks them.',
        );
    });

    it('draws no card, and asks for no lots, for an action that takes none', async () => {
        serve([lot('l1', '2026-01-02T00:00:00Z', 4, 100)]);
        open('buy', { shares: 5, price: 110, amount: 550 });

        await screen.findByRole('button', { name: 'Save' });

        expect(within(sheet()).queryByRole('region', { name: /lot/i })).not.toBeInTheDocument();
        expect(stubbed().callsTo('GET', /\/lots$/)).toHaveLength(0);
    });
});

describe('a hundred lots', () => {
    it('scroll inside the card with the headings held, and the Acquired column fixed', async () => {
        const lots = Array.from({ length: 100 }, (_, i) => lot(
            `l${i}`, `2026-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z`, 1, 100 + i,
        ));
        serve(lots);
        open('sell', { shares: -100, price: 300 });

        const card = await saleCard();
        await within(card).findByText('Will close 100 lots');
        const region = within(card).getByRole('region', { name: 'Lots the sale closes, oldest first' });
        const table = within(region).getByRole('table');

        expect(within(table).getAllByRole('row')).toHaveLength(101);
        // Its own scroll region, not the sheet's: a tall box with the headings held.
        expect(region).toHaveClass('overflow-auto', 'max-h-fixed-256px');
        expect(region).toHaveAttribute('tabindex', '0');
        expect(table.querySelector('thead')).toHaveClass('sticky', 'top-0');
        expect(within(table).getByRole('columnheader', { name: 'Acquired' })).toHaveClass('sticky', 'left-0');
        expect(within(table).getAllByRole('row')[1]!.querySelector('td')).toHaveClass('sticky', 'left-0');
        // 100 of 100 shares: no shortfall.
        expect(within(card).queryByRole('alert')).not.toBeInTheDocument();
    });
});

describe('the sideways scroll', () => {
    afterEach(() => {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
        Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    });

    /** What jsdom does not lay out: the table is 600 wide in a region 300 wide. */
    function overflow(held: number, shown: number) {
        Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => held });
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => shown });
    }

    it('fades the right edge and draws a position bar while there is more to the right, and not once at the end', async () => {
        overflow(600, 300);
        serve([lot('l1', '2026-01-02T00:00:00Z', 10, 100)]);
        open('sell', { shares: -5, price: 110 });

        const card = await saleCard();
        const region = await within(card).findByRole('region', { name: 'Lots the sale closes, oldest first' });
        const bar = await within(card).findByTestId('lot-card-position');

        expect(within(card).getByTestId('lot-card-fade')).toBeInTheDocument();
        expect(bar.firstElementChild).toHaveStyle({ left: '0%', width: '50%' });

        region.scrollLeft = 300;
        fireEvent.scroll(region);

        await waitFor(() => expect(within(card).queryByTestId('lot-card-fade')).not.toBeInTheDocument());
        expect(bar.firstElementChild).toHaveStyle({ left: '50%', width: '50%' });
    });

    it('draws neither while the columns fit', async () => {
        overflow(300, 300);
        serve([lot('l1', '2026-01-02T00:00:00Z', 10, 100)]);
        open('sell', { shares: -5, price: 110 });

        const card = await saleCard();
        await within(card).findByRole('table');

        expect(within(card).queryByTestId('lot-card-fade')).not.toBeInTheDocument();
        expect(within(card).queryByTestId('lot-card-position')).not.toBeInTheDocument();
    });
});

describe('a transfer of shares', () => {
    it('names its card for the transfer, asks for the lots as a transfer takes them, and carries the basis into the footer', async () => {
        serve([lot('l1', '2026-01-02T00:00:00Z', 10, 20.5)]);
        open('transfer_shares', { shares: -4 });

        const card = await within(sheet()).findByRole('region', { name: 'In-kind lot transfer preview' });
        await within(card).findByText('Will move 1 lot');

        expect(within(card).getByText('Total basis carried')).toBeInTheDocument();
        expect(plain(card.textContent)).toContain('$82.00');
        const [call] = stubbed().callsTo('GET', /\/lots$/);
        expect(call!.search.get('transfer')).toBe('true');
        // The footer's summary prints the same figure under its own label.
        const footer = screen.getByRole('button', { name: 'Save' }).closest('div.flex-none')!;
        await waitFor(() => expect(plain(footer.textContent)).toContain('Total basis carried'));
        expect(plain(footer.textContent)).toContain('$82.00');
    });
});
