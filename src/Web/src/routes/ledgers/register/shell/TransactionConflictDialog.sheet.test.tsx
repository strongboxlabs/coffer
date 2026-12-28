import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { TransactionConflictDialog } from './TransactionConflictDialog';

/**
 * The conflict dialog's two shapes. On the phone it is a bottom sheet with a grab bar and its
 * three choices in one row, the retreat the desktop's ghost button; on the desktop it is the centred
 * dialog with its right-aligned footer, as it was.
 */

const lines = [{ label: 'Memo', mine: 'new note', current: 'their note' }];

function renderDialog(placement: 'sheet' | 'centred', gone = false) {
    return render(
        <TransactionConflictDialog action="save" gone={gone} lines={lines} placement={placement} onChoose={() => {}} />,
    );
}

describe('the conflict dialog as a phone sheet', () => {
    it('draws a grab bar above its heading', () => {
        renderDialog('sheet');
        const dialog = screen.getByRole('dialog');
        const bar = dialog.firstElementChild as HTMLElement;
        expect(bar).toHaveAttribute('aria-hidden', 'true');
        expect(bar).toHaveClass('rounded-full', 'w-fixed-40px');
        expect(bar.compareDocumentPosition(screen.getByRole('heading')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('puts Cancel, Use current and Keep mine in one row of equal shares, in that order', () => {
        renderDialog('sheet');
        const buttons = screen.getAllByRole('button');
        expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Use current', 'Keep mine']);
        const row = buttons[0]!.parentElement!;
        expect(row).toHaveClass('flex');
        expect(row.className).not.toContain('flex-col');
        for (const button of buttons) {
            expect(button.parentElement).toBe(row);
            expect(button).toHaveClass('flex-1', 'h-control-48px');
        }
        // The retreat is the ghost button the desktop draws: the body text colour, no border.
        expect(buttons[0]).toHaveClass('text-text');
        expect(buttons[0]).not.toHaveClass('text-text-muted');
        expect(buttons[0]!.className).not.toContain('border-border');
        expect(buttons[2]).toHaveClass('bg-accent');
    });

    it('offers two choices, in the same row, when the transaction is gone', () => {
        renderDialog('sheet', true);
        expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Use current']);
    });
});

describe('the conflict dialog on the desktop', () => {
    it('draws no grab bar and keeps its right-aligned footer of small buttons', () => {
        renderDialog('centred');
        expect(screen.getByRole('dialog').firstElementChild).toHaveClass('flex', 'flex-col', 'gap-4', 'p-5');
        const buttons = screen.getAllByRole('button');
        expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Use current', 'Keep mine']);
        expect(buttons[0]!.parentElement).toHaveClass('justify-end', 'gap-2');
        for (const button of buttons) expect(button).toHaveClass('h-control-36px');
    });
});

describe('the conflict table as a phone sheet draws it', () => {
    const rows = [
        { label: 'Shares', mine: '12.5', current: '12' },
        { label: 'Memo', mine: '(none)', current: 'Rebalance' },
    ];
    const renderRows = (placement: 'sheet' | 'centred') =>
        render(
            <TransactionConflictDialog action="save" gone={false} lines={rows} placement={placement} onChoose={() => {}} />,
        );

    it('seats a 17px heading over rows 48px tall in 15px text, with a 13px header', () => {
        renderRows('sheet');

        expect(screen.getByRole('heading')).toHaveClass('text-[1.0625rem]');
        expect(screen.getByRole('table')).toHaveClass('text-[0.9375rem]', 'leading-5');
        for (const head of screen.getAllByRole('columnheader')) {
            expect(head).toHaveClass('font-medium');
            expect(head).not.toHaveClass('font-semibold');
            expect(head.parentElement).toHaveClass('text-[0.8125rem]', 'text-text-muted');
            expect(head.parentElement).not.toHaveClass('font-semibold');
        }
        const shares = screen.getByRole('rowheader', { name: 'Shares' });
        expect(shares).toHaveClass('w-fixed-84px', 'font-medium', 'h-fixed-48px', 'align-middle');
        expect(shares).not.toHaveClass('font-semibold');
        for (const cell of screen.getAllByRole('cell')) expect(cell).toHaveClass('h-fixed-48px', 'align-middle');
    });

    it('sets every value in the text face, figures too, as the desktop table does', () => {
        renderRows('sheet');

        for (const name of ['12.5', '12', 'Rebalance', '(none)']) {
            expect(screen.getByRole('cell', { name }).className).not.toContain('font-mono');
        }
    });

    it('uses the cells and headings the desktop table does, apart from the touch row height', () => {
        const classes = (el: HTMLElement) => el.className.split(/\s+/).filter((c) => c !== '');
        const face = (el: HTMLElement) => classes(el).filter((c) => /^(font-|text-text)/.test(c)).sort();
        const { unmount } = renderRows('centred');
        const desktop = {
            heads: screen.getAllByRole('columnheader').map(face),
            rowHead: face(screen.getByRole('rowheader', { name: 'Shares' })),
            cells: screen.getAllByRole('cell').map(face),
        };
        unmount();
        renderRows('sheet');

        expect(screen.getAllByRole('columnheader').map(face)).toEqual(desktop.heads);
        expect(face(screen.getByRole('rowheader', { name: 'Shares' }))).toEqual(desktop.rowHead);
        expect(screen.getAllByRole('cell').map(face)).toEqual(desktop.cells);
    });

    it('leaves the desktop table as it was', () => {
        renderRows('centred');

        expect(screen.getByRole('table')).toHaveClass('text-sm');
        expect(screen.getByRole('table').className).not.toContain('leading-5');
        expect(screen.getByRole('rowheader', { name: 'Shares' })).toHaveClass('py-1', 'pr-3', 'font-medium');
        for (const cell of screen.getAllByRole('cell')) {
            expect(cell).toHaveClass('py-1');
            expect(cell.className).not.toContain('font-mono');
            expect(cell.className).not.toContain('h-fixed-48px');
        }
    });
});
