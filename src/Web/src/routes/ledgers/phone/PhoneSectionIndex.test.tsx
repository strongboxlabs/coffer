import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Cog } from 'lucide-react';

import { PhoneSectionIndex, type SectionRow } from './PhoneSectionIndex';

// The index of sections (ADR-0135 D1): 44px rows in the desktop's order, the desktop's attention dot
// or count with its sentence in the row's name, a chevron at the right. Every label is synthetic.

const ROWS: SectionRow[] = [
    { id: 'appearance', label: 'Appearance', icon: <Cog data-testid="icon-appearance" /> },
    { id: 'about', label: 'About' },
    { id: 'upgrade', label: 'Upgrade', attention: { kind: 'dot', sentence: 'Update available: 9.9.9' } },
    {
        id: 'notifications',
        label: 'Notifications',
        attention: { kind: 'count', count: 2, severity: 'critical', sentence: 'Notifications needs attention: 2 critical problems outstanding' },
    },
];

describe('PhoneSectionIndex', () => {
    it('lists a 44px row for each section, in the order given, in a labelled navigation', () => {
        render(<PhoneSectionIndex title="Synthetic" rows={ROWS} onOpen={() => {}} />);

        const nav = screen.getByRole('navigation', { name: 'Synthetic sections' });
        const rows = within(nav).getAllByRole('button');
        expect(rows).toHaveLength(4);
        expect(rows.map((r) => r.textContent?.trim().split(/\s/)[0])).toEqual(['Appearance', 'About', 'Upgrade', 'Notifications']);
        for (const row of rows) expect(row).toHaveClass('min-h-control-44px', 'w-full');
    });

    it('draws the icon where a row has one, and a hidden chevron on every row', () => {
        render(<PhoneSectionIndex title="Synthetic" rows={ROWS} onOpen={() => {}} />);

        const appearance = screen.getByRole('button', { name: 'Appearance' });
        expect(within(appearance).getByTestId('icon-appearance')).toBeInTheDocument();
        expect(within(screen.getByRole('button', { name: 'About' })).queryByTestId('icon-appearance')).toBeNull();
        for (const row of screen.getAllByRole('button')) {
            const chevron = row.querySelector('svg.lucide-chevron-right');
            expect(chevron).not.toBeNull();
            expect(chevron).toHaveAttribute('aria-hidden', 'true');
        }
    });

    it('names a row with attention by its label and then the sentence', () => {
        render(<PhoneSectionIndex title="Synthetic" rows={ROWS} onOpen={() => {}} />);

        expect(screen.getByRole('button', { name: 'Upgrade Update available: 9.9.9' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Notifications Notifications needs attention: 2 critical problems outstanding' }))
            .toBeInTheDocument();
        // A row with none keeps its bare label.
        expect(screen.getByRole('button', { name: 'About' })).toBeInTheDocument();
    });

    it('draws a warning as the desktop\'s outlined dot and a critical one filled, with the count beside it', () => {
        render(<PhoneSectionIndex title="Synthetic" rows={ROWS} onOpen={() => {}} />);

        const warning = screen.getByRole('button', { name: /^Upgrade/ });
        expect(warning.querySelector('.border-mark-warning')).not.toBeNull();
        expect(warning.querySelector('.bg-mark-danger')).toBeNull();
        // A dot has no number.
        expect(within(warning).queryByText('2')).toBeNull();

        const critical = screen.getByRole('button', { name: /^Notifications/ });
        expect(critical.querySelector('.bg-mark-danger')).not.toBeNull();
        expect(within(critical).getByText('2')).toHaveClass('text-state-danger');
    });

    it('prints a number only for a count, whatever a dot was handed', () => {
        render(
            <PhoneSectionIndex
                title="Synthetic"
                rows={[{ id: 'a', label: 'Section A', attention: { kind: 'dot', count: 3, sentence: 'Needs a look' } }]}
                onOpen={() => {}}
            />,
        );

        const row = screen.getByRole('button', { name: 'Section A Needs a look' });
        expect(row.querySelector('.border-mark-warning')).not.toBeNull();
        expect(within(row).queryByText('3')).toBeNull();
    });

    it('opens the section by its id', async () => {
        const onOpen = vi.fn();
        render(<PhoneSectionIndex title="Synthetic" rows={ROWS} onOpen={onOpen} />);

        await userEvent.setup().click(screen.getByRole('button', { name: 'About' }));

        expect(onOpen).toHaveBeenCalledTimes(1);
        expect(onOpen).toHaveBeenCalledWith('about');
    });
});
