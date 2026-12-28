import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
    FieldSizeContext, FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT,
} from '@/components/ui/fieldSize';

import { TaxDateField } from './TaxDateField';

/**
 * The Tax date block both phone editors draw. Synthetic dates only.
 */

const NOT_ENTERED = 'Blank = same as posted';
const field = () => screen.getByLabelText('Tax date (optional)') as HTMLInputElement;

function mount(value: string, pending = false) {
    const onChange = vi.fn();
    render(
        <FieldSizeContext.Provider value={PHONE_FIELD}>
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                <TaxDateField value={value} onChange={onChange} pending={pending} />
            </FieldTextContext.Provider>
        </FieldSizeContext.Provider>,
    );
    return onChange;
}

describe('an empty tax date', () => {
    it('says what blank means in the 13px note, and has no Clear to press', () => {
        mount('');

        expect(field().value).toBe('');
        const note = screen.getByText(NOT_ENTERED);
        expect(note).toHaveClass('text-[0.8125rem]');
        expect(screen.queryByRole('button', { name: 'Clear tax date' })).not.toBeInTheDocument();
    });

    it('is a 48px date input', () => {
        mount('');

        expect(field().type).toBe('date');
        expect(field()).toHaveClass('h-control-48px');
    });

    it('writes the date that is picked', () => {
        const onChange = mount('');

        fireEvent.change(field(), { target: { value: '2026-12-23' } });

        expect(onChange).toHaveBeenCalledWith('2026-12-23');
    });
});

describe('a tax date that is entered', () => {
    it('shows the date and a 48px Clear, and no note about blank', () => {
        mount('2026-12-23');

        expect(field().value).toBe('2026-12-23');
        expect(screen.getByRole('button', { name: 'Clear tax date' })).toHaveClass('h-control-48px');
        expect(screen.queryByText(NOT_ENTERED)).not.toBeInTheDocument();
    });

    it('is emptied by Clear, which writes the empty string and nothing else', async () => {
        const onChange = mount('2026-12-23');

        await userEvent.click(screen.getByRole('button', { name: 'Clear tax date' }));

        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledWith('');
    });

    it('goes back to the empty state once it is cleared', async () => {
        function Host() {
            const [value, setValue] = useState('2026-12-23');
            return <TaxDateField value={value} onChange={setValue} pending={false} />;
        }
        render(<Host />);

        await userEvent.click(screen.getByRole('button', { name: 'Clear tax date' }));

        expect(await screen.findByText(NOT_ENTERED)).toBeInTheDocument();
        expect(field().value).toBe('');
        expect(screen.queryByRole('button', { name: 'Clear tax date' })).not.toBeInTheDocument();
    });
});

describe('while a request is in flight', () => {
    it('refuses Clear and the date field\'s shortcuts, and keeps the date', async () => {
        const onChange = mount('2026-12-23', true);

        await userEvent.click(screen.getByRole('button', { name: 'Clear tax date' }));
        field().focus();
        await userEvent.keyboard('t');

        expect(onChange).not.toHaveBeenCalled();
        expect(field().value).toBe('2026-12-23');
        // Anchored: the control is there and marked, not absent.
        expect(screen.getByRole('button', { name: 'Clear tax date' })).toHaveAttribute('aria-disabled', 'true');
    });
});
