import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { PhoneDataTable, TouchFrame } from './PhoneDataTable';

/**
 * The phone's report table card (ADR-0135 D2): a sideways scroller with a fade at its right edge and a
 * position bar while there is more to the right, a Tab stop and a named region only while it overflows,
 * and nothing at all drawn around a table that fits. Every name is invented.
 */

/** What jsdom does not lay out: the table is `held` wide in a scroller `shown` wide. */
function overflow(held: number, shown: number) {
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => held });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => shown });
}

afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
    Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

const TABLE = (
    <table>
        <thead><tr><th scope="col" className="sticky left-0">Name</th><th scope="col">Q1</th></tr></thead>
        <tbody><tr><th scope="row" className="sticky left-0">Row 1</th><td>12.34</td></tr></tbody>
    </table>
);

describe('a table that overflows', () => {
    it('is a named region and a Tab stop, with a fade and a position bar while there is more to the right', () => {
        overflow(600, 300);
        render(<PhoneDataTable label="Spending by quarter">{TABLE}</PhoneDataTable>);

        const region = screen.getByRole('region', { name: 'Spending by quarter' });
        expect(region).toHaveAttribute('tabindex', '0');
        expect(within(region).getByRole('table')).toBeInTheDocument();
        expect(screen.getByTestId('phone-data-table-fade')).toBeInTheDocument();
        expect(screen.getByTestId('phone-data-table-position').firstElementChild).toHaveStyle({ left: '0%', width: '50%' });
    });

    it('loses the fade at the end, and its bar moves to the end', async () => {
        overflow(600, 300);
        render(<PhoneDataTable label="Spending by quarter">{TABLE}</PhoneDataTable>);

        const region = screen.getByRole('region', { name: 'Spending by quarter' });
        expect(screen.getByTestId('phone-data-table-fade')).toBeInTheDocument();

        region.scrollLeft = 300;
        fireEvent.scroll(region);

        await waitFor(() => expect(screen.queryByTestId('phone-data-table-fade')).toBeNull());
        expect(screen.getByTestId('phone-data-table-position').firstElementChild).toHaveStyle({ left: '50%', width: '50%' });
    });

    it('keeps the fade and the bar out of what a screen reader reads', () => {
        overflow(600, 300);
        render(<PhoneDataTable label="Spending by quarter">{TABLE}</PhoneDataTable>);

        expect(screen.getByTestId('phone-data-table-fade')).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByTestId('phone-data-table-position')).toHaveAttribute('aria-hidden', 'true');
    });
});

describe('a table that fits', () => {
    it('is no region, no Tab stop and draws neither a fade nor a bar', () => {
        overflow(300, 300);
        render(<PhoneDataTable label="Spending by quarter">{TABLE}</PhoneDataTable>);

        // Anchored on the table drawn in the same render.
        const table = screen.getByRole('table');
        expect(screen.queryByRole('region')).toBeNull();
        expect(screen.queryByTestId('phone-data-table-fade')).toBeNull();
        expect(screen.queryByTestId('phone-data-table-position')).toBeNull();
        expect(table.closest('[tabindex]')).toBeNull();
    });
});

describe('a table drawn inside another', () => {
    it('makes no second scroller, so the outer one holds the sideways scroll', () => {
        overflow(600, 300);
        render(
            <PhoneDataTable label="Outer">
                <PhoneDataTable label="Inner">{TABLE}</PhoneDataTable>
            </PhoneDataTable>,
        );

        expect(screen.getByRole('region', { name: 'Outer' })).toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Inner' })).toBeNull();
        expect(screen.getAllByTestId('phone-data-table-position')).toHaveLength(1);
        expect(screen.getAllByRole('table')).toHaveLength(1);
    });
});

describe('the frame a report table wears', () => {
    it('is the scroller under touch', () => {
        overflow(600, 300);
        render(<TouchFrame touch label="Spending by quarter">{TABLE}</TouchFrame>);

        expect(screen.getByRole('region', { name: 'Spending by quarter' })).toBeInTheDocument();
    });

    it('is nothing at all without touch: the table is drawn bare', () => {
        overflow(600, 300);
        const { container } = render(<TouchFrame touch={false} label="Spending by quarter">{TABLE}</TouchFrame>);

        expect(screen.getByRole('table')).toBeInTheDocument();
        expect(container.firstElementChild).toBe(screen.getByRole('table'));
        expect(screen.queryByRole('region')).toBeNull();
        expect(screen.queryByTestId('phone-data-table-position')).toBeNull();
    });
});

describe('the first column and the header row', () => {
    it('are the table\'s own sticky cells, and the card does not take them off', () => {
        overflow(600, 300);
        render(<PhoneDataTable label="Spending by quarter">{TABLE}</PhoneDataTable>);

        expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveClass('sticky', 'left-0');
        expect(screen.getByRole('rowheader', { name: 'Row 1' })).toHaveClass('sticky', 'left-0');
        // The scroller clips only sideways: a card's `overflow-hidden` is on the outside, so the sticky cells
        // hold against the scroller and not the card.
        const region = screen.getByRole('region', { name: 'Spending by quarter' });
        expect(region).toHaveClass('overflow-x-auto');
    });
});
