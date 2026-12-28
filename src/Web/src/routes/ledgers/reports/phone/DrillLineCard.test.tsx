import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { DrillFigures, DrillLineCard } from './DrillLineCard';

// A sale's or a payment's card in an investment drill sheet (ADR-0135): a heading line, the security under
// it with its note, the figures in one row, a footnote. The Total card is the same frame on the muted ground.

describe('DrillLineCard', () => {
    it('draws the heading and aside on one line, the security and its note under them, then the figures in one row', () => {
        const { container } = render(
            <DrillLineCard
                heading="Sold 2026-03-02"
                aside="Short-term"
                title="Fund A"
                detail="Brokerage A · 10 shares"
                cells={[
                    { label: 'Proceeds', value: '1.00' },
                    { label: 'Cost', value: '2.00' },
                    { label: 'Gain', value: '3.00' },
                ]}
                footnote="Lot acquired 2026-01-20"
            />,
        );

        const card = container.firstElementChild as HTMLElement;
        const heading = screen.getByText('Sold 2026-03-02');
        const aside = screen.getByText('Short-term');
        expect(heading.parentElement!.parentElement).toBe(aside.parentElement!.parentElement);
        const title = screen.getByText('Fund A');
        expect(title).toHaveClass('text-[0.9375rem]', 'leading-5');
        expect(screen.getByText('Brokerage A · 10 shares')).toHaveClass('text-[0.8125rem]', 'text-text-muted');
        const [first, second, third] = [...container.querySelectorAll('.font-mono')];
        expect(first!.parentElement!.parentElement).toBe(third!.parentElement!.parentElement);
        expect(second!.parentElement!.parentElement).toBe(first!.parentElement!.parentElement);
        expect(first!.parentElement!.parentElement).toHaveClass('grid');
        expect(first!.parentElement!.parentElement!.className).toContain('minmax(6.5rem,1fr)');
        expect([...card.querySelectorAll('span.font-mono')].map((s) => s.textContent)).toEqual(['1.00', '2.00', '3.00']);
        expect(card).toHaveClass('bg-surface');
        expect(screen.getByText('Lot acquired 2026-01-20')).toBeInTheDocument();
    });

    it('draws its figures at 15px in regular weight, and a Total card\'s in semibold', () => {
        const cells = [{ label: 'Proceeds', value: '1.00' }, { label: 'Cost', value: '2.00' }];
        const { container } = render(
            <>
                <DrillLineCard heading="Sold" cells={cells} />
                <DrillLineCard total heading="Total" cells={cells} />
            </>,
        );

        const [card, total] = Array.from(container.children);
        for (const figure of Array.from(card!.querySelectorAll('.font-mono'))) {
            expect(figure).toHaveClass('text-[0.9375rem]', 'leading-5');
            expect(figure).not.toHaveClass('font-semibold');
        }
        for (const figure of Array.from(total!.querySelectorAll('.font-mono'))) expect(figure).toHaveClass('font-semibold');
    });

    it('draws its two-column figures as a two-by-two grid when asked', () => {
        const { container } = render(
            <DrillFigures
                columns="two"
                cells={[
                    { label: 'Shares', value: '1' }, { label: 'Cost', value: '2' }, { label: 'Value', value: '3' }, { label: 'Unrealized', value: '4' },
                ]}
            />,
        );

        const grid = container.firstElementChild!;
        expect(grid).toHaveClass('grid', 'grid-cols-2', 'gap-y-2', 'pt-2');
        expect(grid.className).not.toContain('minmax');
        expect(grid.children).toHaveLength(4);
    });

    it('draws no figures row for a card without figures, and the Total on the muted ground', () => {
        const { container } = render(<DrillLineCard total heading="Total" aside="1.00" />);

        const card = container.firstElementChild as HTMLElement;
        expect(card).toHaveClass('bg-surface-muted');
        expect(card.querySelector('.grid')).toBeNull();
        expect(screen.getByText('Total')).toHaveClass('font-semibold');
    });
});
