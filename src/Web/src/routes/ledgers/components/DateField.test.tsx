import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { DateField } from './DateField';

/**
 * Unit tests for the date input shared by the transaction editors. Testing the
 * keyboard shortcuts here rather than by driving the whole editor is the point
 * of the component: `t` / `y` / `+` / `-` are the behaviour, and this is where
 * they live.
 *
 * `fireEvent.change` rather than `userEvent.type`: native `type="date"` inputs do
 * not accept synthetic per-character typing reliably, so a typed value can arrive
 * empty.
 */

function setup(initial = '') {
    const onChange = vi.fn();
    const { rerender } = render(
        <DateField label="Date" value={initial} onChange={onChange} />,
    );
    const input = screen.getByLabelText('Date');
    return { input, onChange, rerender };
}

describe('DateField', () => {
    it('renders the input alone when bare, still named and still keyed', () => {
        const onChange = vi.fn();
        const { container } = render(
            <DateField bare label="Tax date" id="tax" value="2026-03-04" onChange={onChange} />,
        );
        const input = screen.getByLabelText('Tax date');
        expect(container.firstChild).toBe(input);
        expect(container.querySelector('label')).toBeNull();
        expect(input).toHaveAttribute('id', 'tax');
        fireEvent.keyDown(input, { key: '+' });
        expect(onChange).toHaveBeenLastCalledWith('2026-03-05');
    });

    it('keeps the same focused input when an error appears and clears', () => {
        const onChange = vi.fn();
        const { rerender } = render(<DateField label="Date" value="2026-03-04" onChange={onChange} />);
        const input = screen.getByLabelText('Date');
        input.focus();

        rerender(<DateField label="Date" value="" onChange={onChange} error="Date is required." />);
        expect(screen.getByLabelText('Date')).toBe(input);
        expect(input).toHaveFocus();
        expect(input).toHaveAttribute('aria-invalid', 'true');
        const message = screen.getByText('Date is required.');
        expect(input.getAttribute('aria-describedby')).toBe(message.id);

        rerender(<DateField label="Date" value="2026-03-04" onChange={onChange} />);
        expect(screen.getByLabelText('Date')).toBe(input);
        expect(input).toHaveFocus();
        expect(input).not.toHaveAttribute('aria-describedby');
    });

    it('shows no message and marks nothing invalid when bare, whatever error it is given', () => {
        render(<DateField bare label="Tax date" id="tax" value="" onChange={vi.fn()} error="Date is required." />);
        const input = screen.getByLabelText('Tax date');
        expect(screen.queryByText('Date is required.')).toBeNull();
        expect(input).not.toHaveAttribute('aria-invalid');
        expect(input).not.toHaveAttribute('aria-describedby');
    });

    it('reports typed dates through onChange', () => {
        const { input, onChange } = setup();
        fireEvent.change(input, { target: { value: '2026-03-04' } });
        expect(onChange).toHaveBeenCalledWith('2026-03-04');
    });

    it('shifts a day forward on + and back on -', () => {
        const { input, onChange } = setup('2026-03-04');

        fireEvent.keyDown(input, { key: '+' });
        expect(onChange).toHaveBeenLastCalledWith('2026-03-05');

        fireEvent.keyDown(input, { key: '-' });
        expect(onChange).toHaveBeenLastCalledWith('2026-03-03');
    });

    it('crosses a month boundary correctly', () => {
        const { input, onChange } = setup('2026-02-28');
        fireEvent.keyDown(input, { key: '+' });
        // 2026 is not a leap year, so the 28th is the last day of February.
        expect(onChange).toHaveBeenLastCalledWith('2026-03-01');
    });

    it('jumps to today on t and yesterday on y', () => {
        const { input, onChange } = setup('2020-01-01');

        fireEvent.keyDown(input, { key: 't' });
        const today = onChange.mock.calls.at(-1)![0] as string;
        expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

        fireEvent.keyDown(input, { key: 'y' });
        const yesterday = onChange.mock.calls.at(-1)![0] as string;
        expect(Date.parse(today) - Date.parse(yesterday)).toBe(86_400_000);
    });

    it('shifts from today when the value is empty', () => {
        const { input, onChange } = setup('');
        // The tax-date field starts empty, so +/- must not produce NaN dates.
        fireEvent.keyDown(input, { key: '+' });
        expect(onChange.mock.calls.at(-1)![0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('is labelled for assistive tech and for tests', () => {
        setup();
        // aria-label is what lets both a screen reader and getByLabelText find
        // it; the visible <span> is decorative styling, not a bound label.
        expect(screen.getByLabelText('Date')).toHaveAttribute('type', 'date');
    });
});
