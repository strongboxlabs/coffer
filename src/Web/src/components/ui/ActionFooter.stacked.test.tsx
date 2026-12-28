import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { ActionFooter } from './ActionFooter';

// ActionFooter's stacked layout (the phone's footer): a summary line over one row of
// equal-width buttons at the touch size, 12px apart. The inline layout is every desktop footer, and stays as it was.

describe('ActionFooter inline (default)', () => {
    it('is one right-aligned row of small buttons, the note to the left, in the same order', () => {
        const { container } = render(
            <ActionFooter
                note="Unsaved"
                tertiary={{ label: 'Back' }}
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Save' }}
            />,
        );
        const root = container.firstElementChild as HTMLElement;
        expect(root.className).toBe('flex items-center justify-end gap-2');
        const note = screen.getByText('Unsaved');
        expect(note.className).toBe('mr-auto text-xs text-text-muted');
        expect(note.parentElement).toBe(root);
        const labels = screen.getAllByRole('button').map((b) => b.textContent);
        expect(labels).toEqual(['Back', 'Cancel', 'Save']);
        for (const button of screen.getAllByRole('button')) {
            expect(button.parentElement).toBe(root);
            expect(button).toHaveClass('h-control-36px');
            expect(button.className).not.toContain('flex-1');
        }
    });

    it('ignores a summary', () => {
        render(<ActionFooter summary="Ignored line" confirm={{ label: 'Save' }} />);
        expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(screen.queryByText('Ignored line')).toBeNull();
    });

    it('ignores a narrow cancel', () => {
        render(<ActionFooter narrowCancel cancel={{ label: 'Cancel' }} confirm={{ label: 'Save' }} />);
        expect(screen.getByRole('button', { name: 'Cancel' }).className).not.toContain('w-fixed-96px');
    });

    it('gives dialog footers the narrow-dialog height and nothing else', () => {
        render(<ActionFooter dialog confirm={{ label: 'Save' }} />);
        const save = screen.getByRole('button', { name: 'Save' });
        expect(save).toHaveClass('h-control-36px', '@max-3xl/dialog:h-control-44px');
    });
});

describe('ActionFooter stacked', () => {
    it('puts the summary over equal-width touch buttons', () => {
        const { container } = render(
            <ActionFooter
                layout="stacked"
                summary="Buy 10 shares"
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Save' }}
            />,
        );
        const root = container.firstElementChild as HTMLElement;
        const summary = screen.getByText('Buy 10 shares');
        expect(root.children[0]).toBe(summary);
        const row = root.children[1] as HTMLElement;
        expect(row.className).toBe('flex gap-3');
        const buttons = screen.getAllByRole('button');
        expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Save']);
        for (const button of buttons) {
            expect(button.parentElement).toBe(row);
            expect(button).toHaveClass('h-control-48px', 'flex-1');
            expect(button.className).not.toContain('h-control-36px');
        }
        expect(row.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    });

    it('keeps the variants: secondary cancel, primary or danger commit', () => {
        render(
            <ActionFooter
                layout="stacked"
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Delete', variant: 'danger' }}
            />,
        );
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('border-border');
        expect(screen.getByRole('button', { name: 'Delete' })).toHaveClass('bg-state-danger');
    });

    it('draws no summary line when there is none', () => {
        const { container } = render(
            <ActionFooter layout="stacked" cancel={{ label: 'Cancel' }} confirm={{ label: 'Save' }} />,
        );
        const root = container.firstElementChild as HTMLElement;
        expect(root.children).toHaveLength(1);
        expect(screen.getAllByRole('button')).toHaveLength(2);
    });

    it('puts three slots in one row 8px apart, the retreat a plain text button, the commit last', () => {
        const { container } = render(
            <ActionFooter
                layout="stacked"
                tertiary={{ label: 'Cancel' }}
                cancel={{ label: 'Use current' }}
                confirm={{ label: 'Keep mine' }}
            />,
        );
        const root = container.firstElementChild as HTMLElement;
        const row = root.lastElementChild as HTMLElement;
        expect(row.className).toBe('flex gap-2');
        const [retreat, middle, commit] = screen.getAllByRole('button');
        expect([retreat, middle, commit].map((b) => b.textContent)).toEqual(['Cancel', 'Use current', 'Keep mine']);
        // Equal shares of the row at the touch height, with room for a long label in a narrow share.
        for (const button of [retreat, middle, commit]) {
            expect(button.parentElement).toBe(row);
            expect(button).toHaveClass('h-control-48px', 'flex-1', 'min-w-0', 'px-3');
            expect(button.className).not.toContain('px-6');
        }
        // The retreat has no fill and no border, in the ghost button's text colour as the
        // desktop's is; the choices keep theirs.
        expect(retreat).toHaveClass('text-text');
        expect(retreat).not.toHaveClass('text-text-muted');
        expect(retreat.className).not.toContain('border-border');
        expect(retreat.className).not.toContain('bg-surface ');
        expect(middle).toHaveClass('border-border');
        expect(commit).toHaveClass('bg-accent');
    });

    it('keeps a narrow cancel at a fixed share and gives the commit the rest, when asked', () => {
        render(
            <ActionFooter
                layout="stacked"
                narrowCancel
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Fold into selected →' }}
            />,
        );
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('w-fixed-96px', 'flex-none');
        expect(screen.getByRole('button', { name: 'Cancel' }).className).not.toContain('flex-1');
        expect(screen.getByRole('button', { name: /Fold into selected/ })).toHaveClass('flex-1');
    });

    it('shares the row equally when it is not asked for a narrow cancel', () => {
        render(<ActionFooter layout="stacked" cancel={{ label: 'Cancel' }} confirm={{ label: 'Save' }} />);
        expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('flex-1');
        expect(screen.getByRole('button', { name: 'Cancel' }).className).not.toContain('w-fixed-96px');
    });

    it('presses the same slots as the inline footer', () => {
        const onCancel = vi.fn();
        const onSave = vi.fn();
        render(
            <ActionFooter
                layout="stacked"
                cancel={{ label: 'Cancel', onClick: onCancel }}
                confirm={{ label: 'Save', onClick: onSave }}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onSave).toHaveBeenCalledTimes(1);
    });

    it('refuses a press while pending and reads the pending label', () => {
        const onSave = vi.fn();
        render(
            <ActionFooter
                layout="stacked"
                confirm={{ label: 'Save', pendingLabel: 'Saving…', pending: true, onClick: onSave }}
            />,
        );
        const save = screen.getByRole('button', { name: /Sav/ });
        expect(save).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(save);
        expect(onSave).not.toHaveBeenCalled();
    });

    // A long pending label ("Tap your authenticator…") sizes a flex item to its content unless the item may
    // shrink below it: min-w-0 lets the label give way, so one half never widens the row past the screen.
    it('lets each of two equal buttons shrink below its label, so a long pending label cannot widen one half', () => {
        render(
            <ActionFooter
                layout="stacked"
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Continue', pending: true, pendingLabel: 'Tap your authenticator…' }}
            />,
        );
        for (const button of screen.getAllByRole('button')) {
            expect(button).toHaveClass('flex-1', 'min-w-0');
        }
    });

    it('lets a lone commit and a narrow-cancel commit shrink below their labels too', () => {
        const { unmount } = render(<ActionFooter layout="stacked" confirm={{ label: 'Save' }} />);
        expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('flex-1', 'min-w-0');
        unmount();
        render(<ActionFooter layout="stacked" narrowCancel cancel={{ label: 'Cancel' }} confirm={{ label: 'Fold into selected →' }} />);
        expect(screen.getByRole('button', { name: /Fold into selected/ })).toHaveClass('flex-1', 'min-w-0');
    });

    it('leaves the inline footer without min-w-0', () => {
        render(<ActionFooter cancel={{ label: 'Cancel' }} confirm={{ label: 'Save' }} />);
        for (const button of screen.getAllByRole('button')) {
            expect(button.className).not.toContain('min-w-0');
        }
    });

    it('does not stack its buttons with justify-end', () => {
        const { container } = render(<ActionFooter layout="stacked" confirm={{ label: 'Save' }} />);
        expect(container.innerHTML).toContain('flex-1');
        expect(container.innerHTML).not.toContain('justify-end');
    });
});
