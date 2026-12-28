import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PageFooterDock } from './PageFooterDock';

// The page's docked footer (ADR-0135): the stacked ActionFooter at the bottom of a page, the note
// at 13px over Cancel and Save in equal halves at 48px. The words are synthetic.

describe('PageFooterDock', () => {
    it('draws the note over two equal 48px halves, Cancel then the commit', () => {
        render(
            <PageFooterDock
                note="Not saved yet."
                cancel={{ label: 'Cancel', onClick: () => {} }}
                confirm={{ label: 'Save', onClick: () => {} }}
            />,
        );

        const cancel = screen.getByRole('button', { name: 'Cancel' });
        const save = screen.getByRole('button', { name: 'Save' });
        for (const button of [cancel, save]) expect(button).toHaveClass('h-control-48px', 'flex-1');
        expect(cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.getByText('Not saved yet.')).toHaveClass('text-[0.8125rem]');
        // The note is over the buttons, not beside them.
        expect(screen.getByText('Not saved yet.').compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('is a block of its own with a top rule and the device\'s bottom inset under the buttons', () => {
        const { container } = render(<PageFooterDock confirm={{ label: 'Save', onClick: () => {} }} />);

        const dock = container.firstElementChild!;
        expect(dock).toHaveClass('flex-none', 'border-t', 'pb-safe');
        expect(dock).toContainElement(screen.getByRole('button', { name: 'Save' }));
    });

    it('passes the slots on whole: a pending label, an unavailable commit, a press', async () => {
        const onSave = vi.fn();
        const { rerender } = render(
            <PageFooterDock cancel={{ label: 'Cancel' }} confirm={{ label: 'Save', onClick: onSave, pending: true, pendingLabel: 'Saving…' }} />,
        );
        expect(screen.getByRole('button', { name: /Saving…/ })).toHaveAttribute('aria-disabled', 'true');

        rerender(<PageFooterDock cancel={{ label: 'Cancel' }} confirm={{ label: 'Save', onClick: onSave }} />);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save' }));

        expect(onSave).toHaveBeenCalledTimes(1);
    });

    it('draws no note line when it has none', () => {
        render(<PageFooterDock confirm={{ label: 'Save', onClick: () => {} }} />);

        expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
        expect(document.querySelector('.text-text-muted')).toBeNull();
    });
});
