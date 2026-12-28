import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import { DeactivateConfirm } from './DeactivateConfirm';

// ADR-0135, sheet placement: the Deactivate question for an account or a category is the
// same words in both layouts, and on the phone it is a bottom sheet. `placement` defaults to
// the desktop's centred dialog, so every desktop host is unchanged.

/** The sheet's grab bar: the decorative bar every partial-height sheet draws at its top edge. */
const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

const base = { name: 'Checking A', isConfirming: false, error: null, onConfirm: () => {}, onCancel: () => {} };

describe('DeactivateConfirm placement', () => {
    it('is the centred dialog by default: no grab bar', () => {
        render(<DeactivateConfirm kind="account" {...base} />);
        const dialog = screen.getByRole('dialog', { name: 'Deactivate “Checking A”?' });
        expect(within(dialog).getByRole('heading')).toBeInTheDocument();
        expect(grabBarOf(dialog)).toBeNull();
    });

    it.each(['account', 'category'] as const)('draws the %s question as a sheet with its grab bar', (kind) => {
        render(<DeactivateConfirm kind={kind} {...base} placement="sheet" />);
        const dialog = screen.getByRole('dialog', { name: 'Deactivate “Checking A”?' });
        expect(within(dialog).getByRole('heading')).toBeInTheDocument();
        expect(grabBarOf(dialog)).not.toBeNull();
        // The words are the desktop's, for the account and for the category.
        expect(within(dialog).getByText(/Turn on Show inactive to find it again\./)).toBeInTheDocument();
    });
});
