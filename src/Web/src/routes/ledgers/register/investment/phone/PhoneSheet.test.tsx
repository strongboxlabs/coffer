import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PhoneSheet } from './PhoneSheet';

describe('PhoneSheet', () => {
    it('is a dialog named by its title, with a 44px Close that closes it', async () => {
        const onClose = vi.fn();
        render(<PhoneSheet title="Sort" onClose={onClose}><p>body</p></PhoneSheet>);

        const dialog = screen.getByRole('dialog', { name: 'Sort' });
        expect(dialog).toHaveTextContent('body');
        const close = screen.getByRole('button', { name: 'Close' });
        expect(close).toHaveClass('size-control-44px');

        await userEvent.click(close);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('is named by the label a caller gives when it draws its own header', () => {
        render(<PhoneSheet header={<span>facts</span>} ariaLabel="Actions for a day" onClose={() => {}}>x</PhoneSheet>);

        expect(screen.getByRole('dialog', { name: 'Actions for a day' })).toHaveTextContent('facts');
    });

    it('opens with focus on its header, not on Close, so no ring is drawn on open', () => {
        render(<PhoneSheet title="Sort" onClose={() => {}}><button type="button">inside</button></PhoneSheet>);

        const header = screen.getByRole('heading', { name: 'Sort' }).parentElement!;
        expect(header).toHaveFocus();
        expect(header).toHaveAttribute('tabindex', '-1');
        expect(screen.getByRole('button', { name: 'Close' })).not.toHaveFocus();
    });

    it('keeps Tab inside the sheet from its header, in both directions', async () => {
        // The trap skips what has no offsetParent, which is every element under jsdom.
        const laidOut = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get')
            .mockImplementation(function (this: HTMLElement) { return this.parentElement; });
        try {
            render(<PhoneSheet title="Sort" onClose={() => {}}><button type="button">inside</button></PhoneSheet>);

            await userEvent.tab();
            expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();

            // Back from the header goes round to the last control, never out to the page.
            screen.getByRole('heading', { name: 'Sort' }).parentElement!.focus();
            await userEvent.tab({ shift: true });
            expect(screen.getByRole('button', { name: 'inside' })).toHaveFocus();
        } finally {
            laidOut.mockRestore();
        }
    });

    it('gives focus back to the control that opened it', async () => {
        function Host() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <button type="button" onClick={() => setOpen(true)}>Open</button>
                    {open ? <PhoneSheet title="Sort" onClose={() => setOpen(false)}>x</PhoneSheet> : null}
                </>
            );
        }
        render(<Host />);

        await userEvent.click(screen.getByRole('button', { name: 'Open' }));
        await userEvent.click(screen.getByRole('button', { name: 'Close' }));

        expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
    });

    it('closes on Escape and on a press on the backdrop, not on a press inside', async () => {
        const onClose = vi.fn();
        render(<PhoneSheet title="Show" onClose={onClose}><button type="button">inside</button></PhoneSheet>);

        await userEvent.click(screen.getByRole('button', { name: 'inside' }));
        expect(onClose).not.toHaveBeenCalled();

        await userEvent.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledTimes(1);

        await userEvent.click(screen.getByRole('dialog').parentElement!.parentElement!);
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it('has no Close, and neither the backdrop nor Escape closes it, when it is not dismissible', async () => {
        const onClose = vi.fn();
        render(
            <PhoneSheet title="Draft" dismissible={false} onClose={onClose}>
                <button type="button">inside</button>
            </PhoneSheet>,
        );

        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
        await userEvent.click(screen.getByRole('dialog').parentElement!.parentElement!);
        await userEvent.click(screen.getByRole('button', { name: 'inside' }));
        await userEvent.keyboard('{Escape}');

        expect(onClose).not.toHaveBeenCalled();
    });

    it('seats a tall sheet below the top of the screen: full height, capped by the named length', () => {
        render(<PhoneSheet tall title="Filter" footer={<span>footer</span>} onClose={() => {}}>x</PhoneSheet>);

        const dialog = screen.getByRole('dialog');
        // The cap sits beside the sheet's own h-full, so neither is merged away.
        expect(dialog).toHaveClass('h-full', 'max-h-sheet-tall');
        expect(screen.getByText('footer').closest('div[class*="pb-safe"]')).not.toBeNull();
    });

    it('keeps a toolbar in view between the header and the scrolling body', () => {
        render(
            <PhoneSheet tall title="Security" toolbar={<input aria-label="Search" />} onClose={() => {}}>
                <p>rows</p>
            </PhoneSheet>,
        );

        const toolbar = screen.getByRole('textbox', { name: 'Search' }).parentElement!;
        const body = screen.getByText('rows').parentElement!;
        expect(toolbar).toHaveClass('flex-none', 'border-b');
        expect(body).toHaveClass('overflow-y-auto');
        // After the heading, before the body.
        expect(screen.getByRole('heading', { name: 'Security' }).compareDocumentPosition(toolbar))
            .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(toolbar.compareDocumentPosition(body)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('moves its Close to the footer, and still closes on Escape, when it has none in the header', async () => {
        const onClose = vi.fn();
        render(
            <PhoneSheet
                ariaLabel="Edit" header={<span>facts</span>} headerClose={false} onClose={onClose}
                footer={<button type="button" onClick={onClose}>Close</button>}
            >
                x
            </PhoneSheet>,
        );

        expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);
        await userEvent.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    describe('above the keyboard', () => {
        function stubVisualViewport(height: number) {
            const viewport = Object.assign(new EventTarget(), { height, offsetTop: 0 });
            Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
            return viewport;
        }
        const covered = () => document.querySelector('[style*="padding-bottom: 300px"]');

        it('rises over what the keyboard covers when it holds a field to type in', async () => {
            const viewport = stubVisualViewport(window.innerHeight);
            try {
                render(<PhoneSheet tall aboveKeypad title="Search" onClose={() => {}}>x</PhoneSheet>);
                expect(covered()).toBeNull();

                viewport.height = window.innerHeight - 300;
                act(() => { viewport.dispatchEvent(new Event('resize')); });

                await waitFor(() => expect(covered()).not.toBeNull());
            } finally {
                Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
            }
        });

        it('stays where it is when it has no field to type in, whatever the keyboard does', async () => {
            const viewport = stubVisualViewport(window.innerHeight - 300);
            try {
                render(<PhoneSheet tall title="Action" onClose={() => {}}>x</PhoneSheet>);
                act(() => { viewport.dispatchEvent(new Event('resize')); });
                await new Promise((resolve) => setTimeout(resolve, 0));

                expect(covered()).toBeNull();
            } finally {
                Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
            }
        });
    });

    it('leaves a short sheet to its content', () => {
        render(<PhoneSheet title="Show" onClose={() => {}}>x</PhoneSheet>);

        const dialog = screen.getByRole('dialog');
        expect(dialog).not.toHaveClass('h-full');
        expect(dialog).not.toHaveClass('max-h-sheet-tall');
    });
});

describe('PhoneSheet as a picker', () => {
    it('is as high as its content, capped to leave the screen\'s top 112px, and scrolls its body', () => {
        render(
            <PhoneSheet picker title="Security" toolbar={<input aria-label="Search" />} onClose={() => {}}>
                <p>rows</p>
            </PhoneSheet>,
        );

        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveClass('max-h-sheet-picker', 'h-auto');
        expect(dialog).not.toHaveClass('max-h-sheet-tall');
        expect(screen.getByText('rows').parentElement).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto');
    });
});

describe('PhoneSheet as a partial sheet', () => {
    it('is as high as its content, capped at the tall sheet\'s height, and scrolls its body', () => {
        render(
            <PhoneSheet partial title="Lots" onClose={() => {}}>
                <p>rows</p>
            </PhoneSheet>,
        );

        const dialog = screen.getByRole('dialog');
        expect(dialog).toHaveClass('max-h-sheet-tall', 'h-auto');
        expect(dialog).not.toHaveClass('h-full', 'max-h-sheet-picker');
        expect(screen.getByText('rows').parentElement).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto');
    });
});
