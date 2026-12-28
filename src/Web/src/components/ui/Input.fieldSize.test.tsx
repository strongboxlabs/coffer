import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { FieldSizeContext, NARROW_DIALOG_FIELD, PHONE_FIELD, READ_ONLY_VALUE_CLASS } from './fieldSize';
import { Input } from './Input';

/**
 * ADR-0135, the phone field scope: a text field inside the phone's field scope (`PHONE_FIELD`) is the phone's 48 px,
 * 16 px field. `h-control-*` tokens do not merge in tailwind-merge, so the base height and text
 * size are replaced in the phone scope, not appended to. Outside the scope the class string is
 * exactly the desktop's.
 */

const DESKTOP_CLASSES =
    'flex h-control-40px w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text '
    + 'placeholder:text-text-subtle '
    + 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-accent '
    + 'disabled:cursor-not-allowed disabled:opacity-50 '
    + 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 '
    + 'aria-invalid:border-state-danger aria-invalid:focus-visible:ring-state-danger';

describe('Input and the field size around it', () => {
    it('draws exactly the desktop classes outside any field scope', () => {
        render(<Input aria-label="Field" />);
        expect(screen.getByLabelText('Field').className).toBe(DESKTOP_CLASSES);
    });

    it('draws exactly the desktop classes under an empty field size', () => {
        render(<FieldSizeContext.Provider value=""><Input aria-label="Field" /></FieldSizeContext.Provider>);
        expect(screen.getByLabelText('Field').className).toBe(DESKTOP_CLASSES);
    });

    it('replaces the 40 px height and the 14 px text with 48 px and 16 px inside the phone scope', () => {
        render(<FieldSizeContext.Provider value={PHONE_FIELD}><Input aria-label="Field" /></FieldSizeContext.Provider>);
        const field = screen.getByLabelText('Field');
        expect(field).toHaveClass('h-control-48px', 'text-base', 'w-full', 'px-3');
        expect(field).not.toHaveClass('h-control-40px');
        expect(field).not.toHaveClass('text-sm');
    });

    it('draws a read-only value grey-filled at full strength, replacing the fill and the dimming', () => {
        render(
            <FieldSizeContext.Provider value={PHONE_FIELD}>
                <Input aria-label="Field" value="Loan" readOnly disabled className={READ_ONLY_VALUE_CLASS} />
            </FieldSizeContext.Provider>,
        );
        const field = screen.getByLabelText('Field');
        expect(field).toHaveClass('bg-surface-muted', 'text-text', 'disabled:opacity-100', 'text-base');
        expect(field).not.toHaveClass('bg-surface');
        expect(field).not.toHaveClass('disabled:opacity-50');
        expect(field).not.toHaveClass('text-text-muted');
    });

    it('keeps the rest of the treatment inside the phone scope', () => {
        render(<FieldSizeContext.Provider value={PHONE_FIELD}><Input aria-label="Field" /></FieldSizeContext.Provider>);
        expect(screen.getByLabelText('Field')).toHaveClass(
            'rounded-md', 'border', 'bg-surface', 'text-text', 'aria-invalid:border-state-danger',
            'disabled:opacity-50', 'focus-visible:ring-accent',
        );
    });

    it('leaves a field in a narrow desktop dialog unchanged: only the phone scope resizes it', () => {
        render(<FieldSizeContext.Provider value={NARROW_DIALOG_FIELD}><Input aria-label="Field" /></FieldSizeContext.Provider>);
        expect(screen.getByLabelText('Field').className).toBe(DESKTOP_CLASSES);
    });

    it('lets a caller class still land after the scope classes', () => {
        render(
            <FieldSizeContext.Provider value={PHONE_FIELD}>
                <Input aria-label="Field" className="font-mono" />
            </FieldSizeContext.Provider>,
        );
        const field = screen.getByLabelText('Field');
        expect(field).toHaveClass('font-mono', 'h-control-48px');
        expect(field.className.endsWith('font-mono')).toBe(true);
    });
});
