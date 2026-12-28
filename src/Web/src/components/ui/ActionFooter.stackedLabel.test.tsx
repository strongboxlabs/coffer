import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { ActionFooter } from './ActionFooter';
import { PendingLabel } from './PendingLabel';

// A two-slot stacked footer (the phone's Cancel and commit) gives each button half the row. A long
// pending label ("Tap your authenticator…") is wider than half of a 360px or 412px phone, so the button
// keeps a 12px side padding, as a share of three does, and lets the label wrap onto a second line inside
// the touch height instead of running to the button's edge or past it (ADR-0135).

describe('ActionFooter stacked, two slots', () => {
    it('keeps a 12px side padding, not the touch button\'s 24px, on both halves', () => {
        render(
            <ActionFooter
                layout="stacked"
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Add', pending: true, pendingLabel: <PendingLabel pending label="Starting…" pendingLabel="Tap your authenticator…" /> }}
            />,
        );
        for (const button of screen.getAllByRole('button')) {
            expect(button).toHaveClass('px-3', 'min-w-0', 'flex-1');
            expect(button.className).not.toContain('px-6');
        }
    });

    it('lets a label wrap, centred, inside the 48px touch height', () => {
        render(
            <ActionFooter
                layout="stacked"
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Add' }}
            />,
        );
        for (const button of screen.getAllByRole('button')) {
            expect(button).toHaveClass('whitespace-normal', 'text-center', 'leading-tight', 'h-control-48px');
            expect(button.className).not.toContain('whitespace-nowrap');
        }
    });

    it('fitLabels keeps the long label on one line: no-wrap, a 6px padding, 12px growing to 13px and 14px with the row', () => {
        render(
            <ActionFooter
                layout="stacked"
                fitLabels
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Add', pending: true, pendingLabel: <PendingLabel pending label="Starting…" pendingLabel="Tap your authenticator…" /> }}
            />,
        );
        for (const button of screen.getAllByRole('button')) {
            expect(button).toHaveClass(
                'min-w-0', 'flex-1', 'whitespace-nowrap', 'px-1.5', 'text-xs',
                '@[21.75rem]:text-[0.8125rem]', '@[23.25rem]:text-sm',
            );
            expect(button.className).not.toContain('whitespace-normal');
            expect(button.className).not.toContain('px-6');
            expect(button.className).not.toContain('text-base');
        }
        // The row is the container the size is asked of.
        expect(screen.getAllByRole('button')[0]!.parentElement).toHaveClass('@container');
    });

    it('fitLabels is for two slots: a share of three keeps its own padding and the row is no container', () => {
        render(
            <ActionFooter
                layout="stacked"
                fitLabels
                tertiary={{ label: 'Back' }}
                cancel={{ label: 'Cancel' }}
                confirm={{ label: 'Save' }}
            />,
        );
        for (const button of screen.getAllByRole('button')) {
            expect(button).toHaveClass('px-3');
            expect(button.className).not.toContain('text-xs');
        }
        expect(screen.getAllByRole('button')[0]!.parentElement).not.toHaveClass('@container');
    });

    it('leaves the inline footer\'s buttons on one line', () => {
        render(<ActionFooter cancel={{ label: 'Cancel' }} confirm={{ label: 'Save' }} />);
        for (const button of screen.getAllByRole('button')) {
            expect(button).toHaveClass('whitespace-nowrap');
            expect(button.className).not.toContain('whitespace-normal');
        }
    });
});
