import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

// Modal as a bottom sheet (placement="sheet"): the same focus, Escape, backdrop and
// stacking contract as the centred dialog, seated at the bottom edge.

const overlayOf = (dialog: HTMLElement) => dialog.parentElement!.parentElement!;
const wrapperOf = (dialog: HTMLElement) => dialog.parentElement!;

describe('Modal placement', () => {
    it('keeps the centred output as it was', () => {
        render(
            <Modal open onClose={() => {}} ariaLabel="Centred">
                <p>body</p>
            </Modal>,
        );
        const dialog = screen.getByRole('dialog', { name: 'Centred' });
        expect(overlayOf(dialog).className).toBe('fixed inset-0 z-50 m-0 overflow-y-auto bg-black/40');
        expect(wrapperOf(dialog).className).toBe('flex min-h-full items-center justify-center p-4');
        expect(dialog.className).toBe(
            'w-full rounded-lg border border-border bg-surface shadow-xl focus-visible:outline-none max-w-md',
        );
    });

    it('ignores fullHeight when centred', () => {
        render(
            <Modal open onClose={() => {}} ariaLabel="Centred" fullHeight>
                <p>body</p>
            </Modal>,
        );
        const dialog = screen.getByRole('dialog', { name: 'Centred' });
        expect(dialog.className).not.toContain('h-full');
        expect(wrapperOf(dialog).className).toContain('items-center');
    });

    it('seats a sheet at the bottom edge, full width, top corners rounded', () => {
        render(
            <Modal open onClose={() => {}} ariaLabel="Sheet" placement="sheet">
                <p>body</p>
            </Modal>,
        );
        const dialog = screen.getByRole('dialog', { name: 'Sheet' });
        expect(wrapperOf(dialog).className).toBe('flex items-end justify-center min-h-full');
        expect(wrapperOf(dialog).className).not.toContain('p-4');
        expect(dialog.className).toContain('w-full');
        expect(dialog.className).toContain('rounded-t-lg');
        expect(dialog.className).not.toMatch(/(^|\s)rounded-lg(\s|$)/);
        expect(dialog.className).not.toContain('max-w-md');
        // The overlay keeps the app-wide backdrop and still scrolls a sheet taller than the window.
        expect(overlayOf(dialog).className).toBe('fixed inset-0 z-50 m-0 bg-black/40 overflow-y-auto');
    });

    it('keeps a sheet\'s content clear of the side insets, its surface running under them', () => {
        render(
            <Modal open onClose={() => {}} ariaLabel="Sheet" placement="sheet">
                <p>body</p>
            </Modal>,
        );
        expect(screen.getByRole('dialog', { name: 'Sheet' })).toHaveClass('pl-safe', 'pr-safe');
    });

    it('lets a caller size a sheet panel', () => {
        render(
            <Modal open onClose={() => {}} ariaLabel="Sheet" placement="sheet" className="max-w-lg">
                <p>body</p>
            </Modal>,
        );
        expect(screen.getByRole('dialog', { name: 'Sheet' }).className).toContain('max-w-lg');
    });

    it('makes a full-height sheet scroll inside the panel, not the overlay', () => {
        render(
            <Modal open onClose={() => {}} ariaLabel="Editor" placement="sheet" fullHeight>
                <div data-testid="body" className="min-h-0 flex-1 overflow-y-auto">body</div>
            </Modal>,
        );
        const dialog = screen.getByRole('dialog', { name: 'Editor' });
        expect(screen.getByTestId('body')).toBeInTheDocument();
        expect(overlayOf(dialog).className).toContain('overflow-hidden');
        expect(overlayOf(dialog).className).not.toContain('overflow-y-auto');
        expect(wrapperOf(dialog).className).toContain('h-full');
        expect(dialog.className).toContain('flex');
        expect(dialog.className).toContain('h-full');
        expect(dialog.className).toContain('flex-col');
        expect(dialog.className).toContain('overflow-hidden');
    });
});

describe('Modal as a sheet: dismissal and focus', () => {
    it('closes on a backdrop click and not on a click inside the panel', async () => {
        const onClose = vi.fn();
        render(
            <Modal open onClose={onClose} ariaLabel="Sheet" placement="sheet">
                <button type="button">Inside</button>
            </Modal>,
        );
        await userEvent.click(screen.getByRole('button', { name: 'Inside' }));
        expect(onClose).not.toHaveBeenCalled();

        await userEvent.click(overlayOf(screen.getByRole('dialog', { name: 'Sheet' })));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('stays open on a backdrop click when dismissal is turned off', async () => {
        const onClose = vi.fn();
        render(
            <Modal open onClose={onClose} ariaLabel="Sheet" placement="sheet" dismissOnBackdrop={false}>
                <button type="button">Inside</button>
            </Modal>,
        );
        await userEvent.click(overlayOf(screen.getByRole('dialog', { name: 'Sheet' })));
        expect(screen.getByRole('dialog', { name: 'Sheet' })).toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('closes only the newest when a sheet is stacked over another', async () => {
        const closeUnder = vi.fn();
        const closeOver = vi.fn();
        render(
            <Modal open onClose={closeUnder} ariaLabel="Editor sheet" placement="sheet" fullHeight>
                <button type="button">Editor field</button>
                <Modal open onClose={closeOver} ariaLabel="Picker sheet" placement="sheet">
                    <input aria-label="Picker search" />
                </Modal>
            </Modal>,
        );
        await userEvent.click(screen.getByLabelText('Picker search'));
        await userEvent.keyboard('{Escape}');

        expect(closeOver).toHaveBeenCalledTimes(1);
        expect(closeUnder).not.toHaveBeenCalled();
    });

    it('closes the newest alone when the key arrives with focus outside every dialog', async () => {
        const closeUnder = vi.fn();
        const closeOver = vi.fn();
        render(
            <>
                <Modal open onClose={closeUnder} ariaLabel="Under" placement="sheet">
                    <button type="button">Under</button>
                </Modal>
                <Modal open onClose={closeOver} ariaLabel="Over" placement="sheet">
                    <button type="button">Over</button>
                </Modal>
            </>,
        );
        (document.activeElement as HTMLElement).blur();
        await userEvent.keyboard('{Escape}');

        expect(closeOver).toHaveBeenCalledTimes(1);
        expect(closeUnder).not.toHaveBeenCalled();
    });

    it('returns focus to the control that opened it', async () => {
        function Host() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOpen(true)}>Open sheet</button>
                    <Modal open={open} onClose={() => setOpen(false)} ariaLabel="Sheet" placement="sheet" fullHeight>
                        <button type="button">Inside</button>
                    </Modal>
                </>
            );
        }
        render(<Host />);
        const opener = screen.getByRole('button', { name: 'Open sheet' });
        await userEvent.click(opener);
        expect(screen.getByRole('button', { name: 'Inside' })).toHaveFocus();

        await userEvent.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(opener).toHaveFocus();
    });
});

describe('ConfirmDialog placement', () => {
    it('is centred, with its width cap, by default', () => {
        render(<ConfirmDialog open title="Delete it?" onConfirm={() => {}} onCancel={() => {}} />);
        const dialog = screen.getByRole('dialog', { name: 'Delete it?' });
        expect(dialog.className).toContain('max-w-md');
        expect(wrapperOf(dialog).className).toContain('items-center');
    });

    it('opens as a full-width sheet when asked', () => {
        render(<ConfirmDialog open title="Delete it?" placement="sheet" onConfirm={() => {}} onCancel={() => {}} />);
        const dialog = screen.getByRole('dialog', { name: 'Delete it?' });
        expect(dialog.className).toContain('rounded-t-lg');
        expect(dialog.className).not.toContain('max-w-md');
        expect(wrapperOf(dialog).className).toContain('items-end');
    });
});
