import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { StructurePill } from './StructurePill';
import { StructureScrollContext } from './StructureScroll';

// The floating "+ New ..." button of a Structure tab (ADR-0135, the phone Structure page), seated as the Reminders pill is.

describe('StructurePill', () => {
    it('is named by its label alone, at the touch height, and calls onPress', async () => {
        const onPress = vi.fn();
        render(<StructurePill label="New account" onPress={onPress} />);
        const pill = screen.getByRole('button', { name: 'New account' });

        expect(pill.className).toContain('h-control-48px');
        expect(pill.className).toContain('rounded-full');
        expect(within(pill).getByText('+')).toHaveAttribute('aria-hidden', 'true');
        await userEvent.click(pill);
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('is pinned bottom right over the scroll area, above the safe-area inset, taking no touches of its own', () => {
        render(<StructurePill label="New account" onPress={() => {}} />);
        const pill = screen.getByRole('button', { name: 'New account' });
        const wrapper = pill.parentElement!.parentElement!;

        expect(wrapper.className).toContain('absolute');
        expect(wrapper.className).toContain('bottom-0');
        expect(wrapper.className).toContain('pb-safe');
        expect(wrapper.className).toContain('pointer-events-none');
        expect(pill.className).toContain('ml-auto');
        expect(pill.className).toContain('pointer-events-auto');
    });

    it('is drawn into the frame\'s pill slot when it has one, so it floats over the list and does not scroll with it', () => {
        const slot = document.createElement('div');
        slot.setAttribute('data-testid', 'slot');
        document.body.appendChild(slot);
        render(
            <StructureScrollContext.Provider value={{ scrollParent: null, pillSlot: slot }}>
                <div data-testid="list"><StructurePill label="New account" onPress={() => {}} /></div>
            </StructureScrollContext.Provider>,
        );

        expect(within(slot).getByRole('button', { name: 'New account' })).toBeInTheDocument();
        expect(within(screen.getByTestId('list')).queryByRole('button')).toBeNull();
        slot.remove();
    });

    it('refuses a press while pending, keeping focus, and while disabled', async () => {
        const onPress = vi.fn();
        const { rerender } = render(<StructurePill label="New account" onPress={onPress} pending />);
        const pending = screen.getByRole('button', { name: 'New account' });

        expect(pending).toHaveAttribute('aria-disabled', 'true');
        await userEvent.click(pending);
        rerender(<StructurePill label="New account" onPress={onPress} disabled />);
        await userEvent.click(screen.getByRole('button', { name: 'New account' }));

        expect(screen.getByRole('button', { name: 'New account' })).toBeDisabled();
        expect(onPress).not.toHaveBeenCalled();
    });
});
