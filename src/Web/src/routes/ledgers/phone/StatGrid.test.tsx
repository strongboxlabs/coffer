import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { SummaryStrip, type SummaryCell } from '../reports/SummaryStrip';
import { StatGrid } from './StatGrid';

// The stat grid takes the desktop strip's own model (`SummaryCell`) and draws it as two columns.
// `PortfolioPhone`'s suites hold its unframed drawing byte for byte; these hold the rest.
// Synthetic captions and patterned figures only.

const CELLS: readonly SummaryCell[] = [
    { label: 'Start value', value: '$12,345.67', note: 'on 2025-12-25' },
    { label: 'Net contributions', value: '$1,234.56', note: 'in $2,222.22 · out $987.66' },
    { label: 'Gain', value: '+$1,111.11' },
    { label: 'End value', value: '$12,345.67', note: 'on 2026-12-25' },
    { label: 'Money-weighted', value: '9.3%', suffix: 'a year' },
    { label: 'Total return', value: '+9.0%', note: 'over 365 days invested' },
    { label: 'Time-weighted', value: '9.0%', suffix: 'a year' },
];

describe('StatGrid', () => {
    it('draws every cell the desktop strip is given: its caption over its figure, in two columns', () => {
        const { container } = render(<StatGrid cells={CELLS} />);

        for (const cell of CELLS) expect(screen.getByText(cell.label)).toBeInTheDocument();
        const grid = container.firstElementChild!;
        expect(grid).toHaveClass('grid', 'grid-cols-2');
        expect(grid.children).toHaveLength(CELLS.length);
        // The figure is the caption's next element, the unframed bar's own shape.
        expect(screen.getByText('Gain').nextElementSibling).toHaveTextContent('+$1,111.11');
    });

    it('prints the same captions and figures as the desktop strip given the same cells', () => {
        const strip = render(<SummaryStrip label="Summary of the range" cells={CELLS} />);
        const desktop = Array.from(strip.container.querySelectorAll('dt')).map((dt) => [
            dt.textContent,
            dt.nextElementSibling!.textContent,
        ]);
        strip.unmount();

        const { container } = render(<StatGrid cells={CELLS} />);
        const phone = Array.from(container.firstElementChild!.children).map((cell) => [
            cell.children[0]!.textContent,
            // The strip's figure line carries the figure, its suffix and its note in one dd; the
            // grid prints them as the figure (with its suffix) and the note beside it.
            Array.from(cell.children).slice(1).map((c) => c.textContent).join(''),
        ]);

        expect(phone).toEqual(desktop);
    });

    it('says a suffix after its figure in the muted sans, and a note under it at 13px', () => {
        render(<StatGrid cells={CELLS} />);

        const figure = screen.getByText('Money-weighted').nextElementSibling as HTMLElement;
        expect(figure).toHaveTextContent('9.3% a year');
        expect(within(figure).getByText('a year')).toHaveClass('text-text-muted', 'font-sans');
        const note = screen.getByText('on 2025-12-25');
        expect(note).toHaveClass('text-text-muted', 'text-[0.8125rem]');
        expect(note.previousElementSibling).toHaveTextContent('$12,345.67');
    });

    it('lets a long figure wrap inside its column and never widens a column', () => {
        render(<StatGrid cells={[{ label: 'Gain', value: '+$1,234,567,890.12' }]} />);

        const cell = screen.getByText('Gain').parentElement!;
        expect(cell).toHaveClass('min-w-0');
        expect(cell.children[1]).not.toHaveClass('whitespace-nowrap');
        expect(cell.children[1]).not.toHaveClass('truncate');
    });

    it('draws unframed and regular weight by default, and a strong cell in semibold', () => {
        const { container } = render(
            <StatGrid cells={[{ label: 'Total', value: '$1.00', strong: true }, { label: 'Cash', value: '$2.00' }]} />,
        );

        expect(container.firstElementChild!.className).toBe('grid grid-cols-2 gap-x-4 gap-y-2 py-2');
        expect(screen.getByText('Total').nextElementSibling).toHaveClass('font-semibold');
        expect(screen.getByText('Cash').nextElementSibling).toHaveClass('font-mono', 'text-base', 'tabular-nums');
        expect(screen.getByText('Cash').nextElementSibling).not.toHaveClass('font-semibold');
    });

    it('draws framed as a report\'s or a security\'s: its own box, every figure semibold, named as a group', () => {
        render(<StatGrid framed label="Summary of the range" cells={CELLS.slice(0, 2)} />);

        const group = screen.getByRole('group', { name: 'Summary of the range' });
        expect(group).toHaveClass('rounded', 'border', 'bg-surface', 'p-4');
        for (const label of ['Start value', 'Net contributions']) {
            expect(screen.getByText(label).nextElementSibling).toHaveClass('font-semibold');
        }
    });

    it('is no group without a label', () => {
        render(<StatGrid cells={CELLS.slice(0, 1)} />);

        expect(screen.getByText('Start value')).toBeInTheDocument();
        expect(screen.queryByRole('group')).toBeNull();
    });

    it('holds a figure that is a node, as the portfolio bar\'s Unrealized is', () => {
        render(
            <StatGrid
                cells={[{
                    label: 'Unrealized',
                    value: <span className="flex flex-col"><span>-$200.00</span><span className="text-sm">(-11.11%)</span></span>,
                }]}
            />,
        );

        expect(screen.getByText('Unrealized').nextElementSibling).toHaveTextContent('-$200.00(-11.11%)');
    });
});
