import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PhoneChoiceSheet } from './PhoneChoiceSheet';

/**
 * One choice from a short list, as a sheet: the rows, the picked one marked, a tap picks and
 * the optional detail line, and the reason an option cannot be taken. Synthetic words only.
 */

const BASE = [
    { value: 'a', label: 'Option A' },
    { value: 'b', label: 'Option B' },
    { value: 'c', label: 'Option C' },
];

function renderSheet(options: Parameters<typeof PhoneChoiceSheet>[0]['options'], over: { value?: string; onPick?: (v: string) => void } = {}) {
    const onPick = over.onPick ?? vi.fn();
    render(
        <PhoneChoiceSheet title="Choose one" options={options} value={over.value ?? 'a'} onPick={onPick} onClose={() => {}} />,
    );
    return { onPick, dialog: screen.getByRole('dialog', { name: 'Choose one' }) };
}

describe('PhoneChoiceSheet', () => {
    it('draws a row per option, marks the picked one, and picks on a tap', async () => {
        const { onPick, dialog } = renderSheet(BASE, { value: 'b' });

        const rows = within(dialog).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') !== null);
        // The picked row alone carries the mark.
        expect(rows.map((r) => r.textContent)).toEqual(['Option A', 'Option B✓', 'Option C']);
        expect(rows.map((r) => r.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
        for (const r of rows) expect(r).toHaveClass('min-h-fixed-52px');

        await userEvent.click(screen.getByRole('button', { name: 'Option C' }));
        expect(onPick).toHaveBeenCalledWith('c');
    });

    it('prints an option\'s detail under its label, as a 13px muted line, and still picks it', async () => {
        const { onPick } = renderSheet([
            { value: 'a', label: 'Option A', detail: 'Today, Friday Dec 25' },
            { value: 'b', label: 'Option B' },
        ]);

        const row = screen.getByRole('button', { name: /Option A/ });
        const detail = within(row).getByText('Today, Friday Dec 25');
        expect(detail).toHaveClass('text-[0.8125rem]', 'text-text-muted');
        expect(row.textContent?.indexOf('Option A')).toBeLessThan(row.textContent?.indexOf('Today, Friday Dec 25') ?? -1);
        // An option with no detail draws no second line.
        expect(screen.getByRole('button', { name: 'Option B' }).querySelectorAll('span.block')).toHaveLength(0);

        await userEvent.click(row);
        expect(onPick).toHaveBeenCalledWith('a');
    });

    it('does nothing for an option that cannot be taken, and prints why under it', async () => {
        const { onPick, dialog } = renderSheet([
            { value: 'a', label: 'Option A' },
            { value: 'b', label: 'Option B', disabled: true, reason: 'Needs a second account.' },
        ]);

        const row = within(dialog).getByRole('button', { name: /Option B/ });
        // Heard but inert: aria-disabled, not the native attribute.
        expect(row).toHaveAttribute('aria-disabled', 'true');
        expect(row).not.toBeDisabled();
        expect(row).toHaveTextContent('Needs a second account.');
        expect(within(row).getByText('Needs a second account.')).toHaveClass('text-[0.8125rem]');

        await userEvent.click(row);
        expect(onPick).not.toHaveBeenCalled();

        // An option that can be taken is not marked and prints no reason.
        const taken = within(dialog).getByRole('button', { name: 'Option A' });
        expect(taken).not.toHaveAttribute('aria-disabled');
    });

    it('prints a reason only while its option cannot be taken', () => {
        const { dialog } = renderSheet([
            { value: 'a', label: 'Option A', reason: 'Not shown when the option can be taken.' },
        ]);

        expect(within(dialog).getByRole('button', { name: 'Option A' })).toBeTruthy();
        expect(within(dialog).queryByText('Not shown when the option can be taken.')).toBeNull();
    });

    it('prints the detail and the reason together, the detail first', () => {
        const { dialog } = renderSheet([
            { value: 'a', label: 'Option A', detail: 'Detail line', disabled: true, reason: 'Reason line' },
        ]);

        const row = within(dialog).getByRole('button', { name: /Option A/ });
        const text = row.textContent ?? '';
        expect(text.indexOf('Detail line')).toBeGreaterThan(text.indexOf('Option A'));
        expect(text.indexOf('Reason line')).toBeGreaterThan(text.indexOf('Detail line'));
    });

    it('keeps the picked mark on a picked option that is also disabled', () => {
        const { dialog } = renderSheet(
            [{ value: 'a', label: 'Option A', disabled: true, reason: 'Reason line' }],
            { value: 'a' },
        );

        const row = within(dialog).getByRole('button', { name: /Option A/ });
        expect(row).toHaveAttribute('aria-pressed', 'true');
        expect(row).toHaveTextContent('✓');
    });
});
