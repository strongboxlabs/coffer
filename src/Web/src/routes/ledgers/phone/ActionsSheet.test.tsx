import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ContextMenuItem } from '@/components/ui/ContextMenu';

import { ActionsSheet } from './ActionsSheet';

/**
 * The phone's stand-in for a kebab's menu: a plain-titled sheet over the menu's own items.
 * Synthetic words only.
 */

const item = (id: string, label: string, over: Partial<ContextMenuItem> = {}): ContextMenuItem => ({
    id, label, onSelect: () => {}, ...over,
});

describe('ActionsSheet', () => {
    it('is a sheet titled for what the menu is of, with the grab bar and a 44px Close', () => {
        render(<ActionsSheet title="Payee 1" items={[item('edit', 'Edit')]} onClose={() => {}} />);

        const dialog = screen.getByRole('dialog', { name: 'Payee 1' });
        expect(dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px')).not.toBeNull();
        expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveClass('size-control-44px');
    });

    it('lists the menu\'s items in its order and words, each at least 52px tall', () => {
        render(
            <ActionsSheet
                title="Payee 1"
                items={[
                    item('edit', 'Edit'),
                    item('skip', 'Skip next'),
                    item('disable', 'Disable'),
                ]}
                onClose={() => {}}
            />,
        );

        const buttons = within(screen.getByRole('dialog')).getAllByRole('button').filter((b) => b.textContent !== '');
        expect(buttons.map((b) => b.textContent)).toEqual(['Edit', 'Skip next', 'Disable']);
        for (const b of buttons) expect(b).toHaveClass('min-h-fixed-52px');
    });

    it('closes the sheet, then runs the item chosen', async () => {
        const order: string[] = [];
        const onClose = vi.fn(() => { order.push('close'); });
        render(
            <ActionsSheet
                title="Payee 1"
                items={[item('skip', 'Skip next', { onSelect: () => { order.push('select'); } })]}
                onClose={onClose}
            />,
        );

        await userEvent.click(screen.getByRole('button', { name: 'Skip next' }));

        expect(order).toEqual(['close', 'select']);
    });

    it('runs nothing and stays open on an item that cannot be taken, and says why', async () => {
        const onSelect = vi.fn();
        const onClose = vi.fn();
        render(
            <ActionsSheet
                title="Payee 1"
                items={[item('post', 'Post or skip…', { disabled: true, title: 'This series has nothing to post.', onSelect })]}
                onClose={onClose}
            />,
        );

        const button = screen.getByRole('button', { name: /Post or skip…/ });
        expect(button).toHaveTextContent('This series has nothing to post.');
        await userEvent.click(button);

        expect(onSelect).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('prints a footer note under the items, after the last of them, in the sheet\'s body', () => {
        render(
            <ActionsSheet
                title="Dec 24, 2026"
                items={[item('unpin', 'Unpin'), item('delete', 'Delete', { danger: true })]}
                footerNote={<p>Download backups on the desktop layout.</p>}
                onClose={() => {}}
            />,
        );

        const dialog = screen.getByRole('dialog', { name: 'Dec 24, 2026' });
        const note = within(dialog).getByText('Download backups on the desktop layout.');
        const last = within(dialog).getByRole('button', { name: 'Delete' });
        expect(last.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // The note is not an item: it is not a button, and the items are still only the two.
        expect(note.closest('button')).toBeNull();
        const items = within(dialog).getAllByRole('button').filter((b) => b.textContent !== '');
        expect(items.map((b) => b.textContent)).toEqual(['Unpin', 'Delete']);
    });

    it('draws nothing under the items when no footer note is given', () => {
        render(<ActionsSheet title="Payee 1" items={[item('edit', 'Edit')]} onClose={() => {}} />);

        // Anchored on the settled items first: the dialog holds the title and its one item, and no note.
        const dialog = screen.getByRole('dialog', { name: 'Payee 1' });
        expect(within(dialog).getByRole('button', { name: 'Edit' })).toBeTruthy();
        expect(dialog.querySelectorAll('p')).toHaveLength(0);
    });

    it('draws a danger item in the danger colour', () => {
        render(<ActionsSheet title="Payee 1" items={[item('delete', 'Delete', { danger: true })]} onClose={() => {}} />);

        expect(screen.getByRole('button', { name: 'Delete' })).toHaveClass('text-state-danger');
    });
});
