import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { StructureSearch } from './StructureSearch';

// The strip above a Structure list on a phone (ADR-0135, the phone Structure page): the desktop toolbar's search and
// "Show inactive" in a phone's sizes. New is the floating pill, not here.

function draw(props: Partial<Parameters<typeof StructureSearch>[0]> = {}) {
    return render(
        <PhoneFieldScope>
            <StructureSearch noun="accounts" query="" onQuery={() => {}} {...props} />
        </PhoneFieldScope>,
    );
}

describe('StructureSearch', () => {
    it('draws a 48px search box named and prompted as the desktop\'s, with its magnifier', () => {
        const { container } = draw();
        const box = screen.getByRole('searchbox', { name: 'Search accounts' });

        expect(box).toHaveAttribute('placeholder', 'Search accounts');
        expect(box.className).toContain('h-control-48px');
        expect(container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    });

    it('sends what is typed', async () => {
        const onQuery = vi.fn();
        draw({ onQuery });
        await userEvent.type(screen.getByRole('searchbox'), 'ab');

        expect(onQuery).toHaveBeenLastCalledWith('b');
        expect(onQuery).toHaveBeenCalledTimes(2);
    });

    it('draws Show inactive as a 44px row with a 20px box, and reports a change', async () => {
        const onShowInactive = vi.fn();
        draw({ showInactive: false, onShowInactive });
        const box = screen.getByRole('checkbox', { name: 'Show inactive' });

        expect(box.className).toContain('size-icon-lg');
        expect(box.closest('label')!.className).toContain('min-h-control-44px');
        await userEvent.click(box);
        expect(onShowInactive).toHaveBeenCalledWith(true);
    });

    it('draws no Show inactive for a list with nothing inactive', () => {
        draw();

        // Anchored on the settled strip: the search box is drawn.
        expect(screen.getByRole('searchbox')).toBeInTheDocument();
        expect(screen.queryByRole('checkbox')).toBeNull();
    });

    it('greys both controls when the list failed, and holds them while it loads', () => {
        const { rerender } = draw({ showInactive: false, onShowInactive: () => {}, disabled: true });

        expect(screen.getByRole('searchbox')).toBeDisabled();
        expect(screen.getByRole('checkbox')).toBeDisabled();
        rerender(
            <PhoneFieldScope>
                <StructureSearch noun="accounts" query="" onQuery={() => {}} showInactive={false}
                    onShowInactive={() => {}} pending />
            </PhoneFieldScope>,
        );

        expect(screen.getByRole('searchbox')).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByRole('checkbox')).toHaveAttribute('aria-disabled', 'true');
    });

    it('draws a slot of its own after the row, for a control particular to one list', () => {
        draw({ children: <button type="button">Remove unused</button> });

        expect(screen.getByRole('button', { name: 'Remove unused' })).toBeInTheDocument();
    });
});
