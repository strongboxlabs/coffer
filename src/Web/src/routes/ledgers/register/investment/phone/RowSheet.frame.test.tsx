import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';

import { RowSheetFrame, SheetItemList } from './RowSheet';

/**
 * The row sheet's frame and its item list, shared by the investment row sheet, the bank row sheet
 * and the actions sheet. The investment row sheet's own behaviour is
 * InvestmentRegisterPhone.rowSheet.test.tsx. Synthetic words only.
 */

const item = (id: string, over: Partial<ContextMenuItem> = {}): ContextMenuItem => ({
    id, label: id[0]!.toUpperCase() + id.slice(1), onSelect: () => {}, ...over,
});

describe('SheetItemList', () => {
    it('lists the items in the menu\'s order, each at least 52px tall', () => {
        render(<SheetItemList items={[item('edit'), item('duplicate'), item('delete', { danger: true })]} onChoose={() => {}} />);

        const buttons = screen.getAllByRole('button');
        expect(buttons.map((b) => b.textContent)).toEqual(['Edit', 'Duplicate', 'Delete']);
        for (const b of buttons) expect(b).toHaveClass('min-h-fixed-52px');
        expect(buttons[2]).toHaveClass('text-state-danger');
        expect(buttons[0]).toHaveClass('text-text');
    });

    it('hands a chosen item to the caller', async () => {
        const onChoose = vi.fn();
        const edit = item('edit');
        render(<SheetItemList items={[edit]} onChoose={onChoose} />);

        await userEvent.click(screen.getByRole('button', { name: 'Edit' }));

        expect(onChoose).toHaveBeenCalledExactlyOnceWith(edit);
    });

    it('marks an item it cannot take aria-disabled, faded, with its reason beneath, and does nothing on a tap', async () => {
        const onChoose = vi.fn();
        const accept = item('accept', { disabled: true, title: 'Posting 1: pick a counterparty.' });
        render(<SheetItemList items={[accept]} onChoose={onChoose} />);

        const button = screen.getByRole('button', { name: /Accept/ });
        expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(button).not.toBeDisabled();
        expect(button).toHaveClass('opacity-50');
        expect(button).toHaveTextContent('Posting 1: pick a counterparty.');
        await userEvent.click(button);
        expect(onChoose).not.toHaveBeenCalled();
    });

    it('shows no reason under an item that can be taken, whatever its title', () => {
        render(<SheetItemList items={[item('edit', { title: 'Edit this row' })]} onChoose={() => {}} />);

        expect(screen.getByRole('button', { name: 'Edit' })).not.toHaveTextContent('Edit this row');
    });
});

describe('RowSheetFrame', () => {
    it('draws a header the caller makes, named by its label, over the items, with the sheet\'s Close', async () => {
        const onClose = vi.fn();
        render(
            <RowSheetFrame
                ariaLabel="Actions for Dec 22, 2026"
                header={<span>header facts</span>}
                items={[item('edit')]}
                onChoose={() => {}}
                onClose={onClose}
            />,
        );

        const dialog = screen.getByRole('dialog', { name: 'Actions for Dec 22, 2026' });
        expect(dialog).toHaveTextContent('header facts');
        expect(within(dialog).getByRole('button', { name: 'Edit' })).toBeTruthy();
        // The grab bar every partial-height sheet carries.
        expect(dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('draws a plain title when the caller gives one in place of a header', () => {
        render(<RowSheetFrame title="Payee 1" items={[item('edit')]} onChoose={() => {}} onClose={() => {}} />);

        expect(screen.getByRole('dialog', { name: 'Payee 1' })).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Payee 1' })).toBeTruthy();
    });
});
