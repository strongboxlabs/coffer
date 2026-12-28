import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
    cards, installPhoneRegisterHarness, isSheet, renderAt, row, serve,
} from './phoneRegisterTestKit';

/** Create reminder from a row's sheet on the phone: the phone series sheet (ReminderEditorSheet), a
 *  full-height editor sheet with the investment fields in fire mode. (It was the desktop dialog's
 *  content seated in a sheet; the series editor has its own phone drawing now.) */

installPhoneRegisterHarness();

describe('the reminder from a row', () => {
    it('opens as the phone series sheet: an editor frame with Account fixed, Schedule and the investment fields', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const [card] = await cards();

        await userEvent.click(card!);
        const actions = await screen.findByRole('dialog', { name: /^Actions for / });
        await userEvent.click(within(actions).getByRole('button', { name: 'Create reminder' }));

        // Settled anchor: the reads are in and the Schedule section has drawn (the sheet that said
        // "Loading…" is replaced by the editor's own). Its controls are the phone's, not the desktop's.
        const frequency = await screen.findByRole('group', { name: 'Frequency' });
        const dialog = screen.getByRole('dialog', { name: 'New reminder' });
        expect(isSheet(dialog)).toBe(true);
        expect(dialog).toHaveClass('h-full');
        expect(dialog).not.toHaveClass('max-w-5xl');
        // The frame's header: the source account under the title, and a 44 px Close.
        expect(within(dialog).getByText('Brokerage A')).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveClass('size-control-44px');
        expect(within(frequency).getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
        expect(within(dialog).queryByRole('combobox', { name: 'Frequency' })).not.toBeInTheDocument();
        // The source is fixed (it came from the row): no Account section.
        expect(within(dialog).queryByText('Account')).not.toBeInTheDocument();
        // The transaction's fields are the investment phone editor's (an Action picker row), and
        // the footer holds Cancel and Save, outside the scrolling body.
        expect(within(dialog).getByRole('button', { name: /^Action/ })).toHaveAttribute('aria-haspopup', 'dialog');
        const body = within(dialog).getByText('Schedule').closest('div[class*="overflow-y-auto"]');
        expect(body).not.toBeNull();
        const save = within(dialog).getByRole('button', { name: 'Save' });
        expect(body).not.toContainElement(save);
        expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });
});
