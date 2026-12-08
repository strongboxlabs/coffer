import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { SummaryStrip } from './SummaryStrip';

/**
 * The strip of figures above a report (Returns, Loan schedule): each figure named by
 * its caption, a word after it where the report has one, and a note under it.
 * Every figure is invented.
 */

describe('SummaryStrip', () => {
    it('says each figure under its caption, in order, with its note', () => {
        render(
            <SummaryStrip
                label="Summary of the range"
                cells={[
                    { label: 'Start value', value: '$108,450.20', note: 'on 2023-11-28' },
                    { label: 'Net contributions', value: '+$24,000.00', note: 'in +$27,500.00 · out −$3,500.00', weight: 1.35 },
                    { label: 'Gain', value: '+$20,266.33' },
                    { label: 'End value', value: '$152,716.53', note: 'on 2026-11-28' },
                    { label: 'Money-weighted', value: '5.3%', suffix: 'a year' },
                    { label: 'Time-weighted', value: '5.6%', suffix: 'a year' },
                ]}
            />,
        );

        const strip = screen.getByRole('group', { name: 'Summary of the range' });
        const terms = within(strip).getAllByRole('term').map((t) => t.textContent);
        expect(terms).toEqual(['Start value', 'Net contributions', 'Gain', 'End value', 'Money-weighted', 'Time-weighted']);
        const values = within(strip).getAllByRole('definition').map((d) => d.textContent);
        expect(values).toEqual([
            '$108,450.20on 2023-11-28',
            '+$24,000.00in +$27,500.00 · out −$3,500.00',
            '+$20,266.33',
            '$152,716.53on 2026-11-28',
            '5.3% a year',
            '5.6% a year',
        ]);
        // The given proportions: the contributions cell is the wider one.
        expect(strip.querySelector('dl')!.style.gridTemplateColumns).toBe('1fr 1.35fr 1fr 1fr 1fr 1fr');
    });

    it('takes any node as a figure, as the loan\'s next payment and its date', () => {
        render(
            <SummaryStrip
                label="Loan summary"
                cells={[
                    { label: 'Balance today', value: '$212,430.55' },
                    {
                        label: 'Next payment', value: '$1,737.33', suffix: <>on <span>2026-12-01</span></>,
                        note: 'principal and interest $1,325.33 + escrow $412.00', weight: 1.7,
                    },
                    { label: 'Payments left', value: '273', weight: 0.8 },
                    { label: 'Paid off', value: '2049-08-01' },
                    { label: 'Interest still to pay', value: '$149,177.48' },
                ]}
            />,
        );

        const strip = screen.getByRole('group', { name: 'Loan summary' });
        expect(within(strip).getAllByRole('definition')[1]).toHaveTextContent(
            '$1,737.33 on 2026-12-01principal and interest $1,325.33 + escrow $412.00',
        );
        expect(strip.querySelector('dl')!.style.gridTemplateColumns).toBe('1fr 1.7fr 0.8fr 1fr 1fr');
    });
});
