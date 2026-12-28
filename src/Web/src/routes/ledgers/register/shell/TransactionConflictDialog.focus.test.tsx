import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { TransactionConflictDialog, type ConflictChoice } from './TransactionConflictDialog';

/**
 * Where focus goes when the conflict dialog opens. On the phone's sheet it is the heading,
 * which draws no ring, as every other phone sheet opens; the choices are reached with Tab.
 * The desktop dialog keeps opening on its first choice.
 */

const TITLE = 'This transaction changed while you were editing.';
const lines = [{ label: 'Memo', mine: 'new note', current: 'their note' }];

function Host({ placement, onChoose = () => {} }: {
    placement: 'sheet' | 'centred';
    onChoose?: (choice: ConflictChoice) => void;
}) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>Save</button>
            {open ? (
                <TransactionConflictDialog
                    action="save"
                    gone={false}
                    lines={lines}
                    placement={placement}
                    onChoose={(choice) => { setOpen(false); onChoose(choice); }}
                />
            ) : null}
        </>
    );
}

describe('the conflict dialog as a phone sheet', () => {
    it('opens with focus on its heading, not on Cancel, so no ring is drawn on open', async () => {
        render(<Host placement="sheet" />);
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        const heading = await screen.findByRole('heading', { name: TITLE });
        expect(heading).toHaveFocus();
        expect(heading).toHaveAttribute('tabindex', '-1');
        expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveFocus();
    });

    it('keeps Tab inside the sheet from its heading, in both directions', async () => {
        // The trap skips what has no offsetParent, which is every element under jsdom.
        const laidOut = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get')
            .mockImplementation(function (this: HTMLElement) { return this.parentElement; });
        try {
            render(<Host placement="sheet" />);
            await userEvent.click(screen.getByRole('button', { name: 'Save' }));
            const heading = await screen.findByRole('heading', { name: TITLE });

            await userEvent.tab();
            expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();

            // Back from the heading goes round to the last choice, never out to the page.
            heading.focus();
            await userEvent.tab({ shift: true });
            expect(screen.getByRole('button', { name: 'Keep mine' })).toHaveFocus();
        } finally {
            laidOut.mockRestore();
        }
    });

    it('gives focus back to the control that opened it', async () => {
        render(<Host placement="sheet" />);
        const opener = screen.getByRole('button', { name: 'Save' });
        await userEvent.click(opener);
        await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(opener).toHaveFocus();
    });
});

describe('the conflict dialog on the desktop', () => {
    it('still opens on its first choice', async () => {
        render(<Host placement="centred" />);
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        expect(await screen.findByRole('button', { name: 'Cancel' })).toHaveFocus();
    });
});
