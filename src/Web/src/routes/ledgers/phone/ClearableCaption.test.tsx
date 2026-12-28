import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PhoneFieldScope } from './PhoneFieldScope';
import { ClearableCaption } from './ClearableCaption';

// The one place a phone field's Clear sits (ADR-0135, the account editor sheet): at the right end of
// the caption's line. Every label is synthetic.

describe('ClearableCaption', () => {
    it('names the field with its caption and draws Clear on the caption line, as a 44px target', async () => {
        const onClear = vi.fn();
        render(
            <PhoneFieldScope>
                <ClearableCaption htmlFor="opened" clearLabel="Clear Opened on" onClear={onClear} pending={false}>
                    Opened on
                </ClearableCaption>
                <input id="opened" type="date" />
            </PhoneFieldScope>,
        );

        const caption = screen.getByText('Opened on');
        const clear = screen.getByRole('button', { name: 'Clear Opened on' });
        expect(caption.parentElement).toBe(clear.parentElement);
        expect(caption.parentElement).toHaveClass('flex', 'items-center', 'justify-between');
        // The target is 44px tall and reaches over the line's own height, so the line is not taller for it.
        expect(clear).toHaveClass('min-h-control-44px', 'absolute', 'right-0', '-translate-y-1/2');
        expect(clear).toHaveTextContent('Clear');

        await userEvent.setup().click(clear);
        expect(onClear).toHaveBeenCalledTimes(1);
        expect(screen.getByLabelText('Opened on')).toBe(document.getElementById('opened'));
    });

    it('draws no Clear while there is nothing to empty', () => {
        render(
            <PhoneFieldScope>
                <ClearableCaption htmlFor="opened" clearLabel="Clear Opened on" pending={false}>
                    Opened on
                </ClearableCaption>
                <input id="opened" type="date" />
            </PhoneFieldScope>,
        );

        expect(screen.getByText('Opened on')).toBeInTheDocument();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('holds Clear while the sheet\'s request is in flight, and keeps it focusable', async () => {
        const onClear = vi.fn();
        render(
            <PhoneFieldScope>
                <ClearableCaption htmlFor="opened" clearLabel="Clear Opened on" onClear={onClear} pending>
                    Opened on
                </ClearableCaption>
                <input id="opened" type="date" />
            </PhoneFieldScope>,
        );

        const clear = screen.getByRole('button', { name: 'Clear Opened on' });
        expect(clear).toHaveAttribute('aria-disabled', 'true');
        expect(clear).not.toBeDisabled();
        await userEvent.setup().click(clear);
        expect(onClear).not.toHaveBeenCalled();
    });
});
