import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { PhoneListError, PhoneListLoading } from './PhoneStructureStates';

// The loading and error states are drawn in the frame the desktop's are (ADR-0135, the phone Structure page):
// the skeleton cards inside the panel with its padding, so they sit where the loaded cards will; the
// error as one row, the message at the left and the 48px Try again at the right.

describe('PhoneListLoading frame', () => {
    it('draws the six skeletons inside a bordered panel with 16px padding', () => {
        render(<PhoneListLoading noun="accounts" />);
        const region = screen.getByLabelText('Loading accounts');
        const panel = region.parentElement as HTMLElement;

        expect(region).toHaveClass('space-y-2', 'p-4');
        expect(panel).toHaveClass('bg-surface', 'border', 'border-border');
        expect(panel.children).toHaveLength(1);
        expect(region.children).toHaveLength(6);
    });
});

describe('PhoneListError row', () => {
    it('puts the message at the left and Try again at the right, not stacked over a full-width button', () => {
        render(<PhoneListError message="Could not load accounts." onRetry={() => undefined} />);
        const message = screen.getByRole('alert');
        const retry = screen.getByRole('button', { name: 'Try again' });
        const row = message.parentElement as HTMLElement;

        expect(row).toHaveClass('flex', 'items-center', 'justify-between', 'gap-3', 'p-4');
        expect(retry.parentElement).toBe(row);
        expect(message).toHaveClass('min-w-0', 'flex-1');
        expect(retry).toHaveClass('h-control-48px', 'flex-none');
        expect(retry.className).not.toContain('w-full');
    });
});
