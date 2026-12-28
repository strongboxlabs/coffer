import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { RegisterStates } from './RegisterStates';

/**
 * The empty state's one button, Include sub-categories: 36px on the desktop (the default) and the
 * phone's 44px target when the host says `touch` (ADR-0134 divergence 3). The panel's
 * words are the same on both.
 */

function parentCategoryRegister(size?: 'sm' | 'touch', onInclude = () => {}) {
    return render(
        <RegisterStates
            initialLoaded
            initialError={null}
            isEmpty
            isCategory
            hasSubcategories
            onIncludeSubcategories={onInclude}
            size={size}
        >
            <p>rows</p>
        </RegisterStates>,
    );
}

describe('RegisterStates\' Include sub-categories button', () => {
    it('is the desktop\'s 36px small button by default', () => {
        parentCategoryRegister();

        const button = screen.getByRole('button', { name: 'Include sub-categories' });
        expect(button).toHaveClass('h-control-36px');
        expect(button).not.toHaveClass('h-control-44px');
    });

    it('is a 44px target on a phone', async () => {
        const onInclude = vi.fn();
        parentCategoryRegister('touch', onInclude);

        const button = screen.getByRole('button', { name: 'Include sub-categories' });
        expect(button).toHaveClass('h-control-44px');
        expect(button).not.toHaveClass('h-control-36px');
        await userEvent.click(button);
        expect(onInclude).toHaveBeenCalledTimes(1);
    });

    it('says the same words on both sizes', () => {
        const { unmount } = parentCategoryRegister('touch');
        const touch = screen.getByText('Nothing is filed directly under this category.').closest('div')!.textContent;
        unmount();
        parentCategoryRegister('sm');

        expect(screen.getByText('Nothing is filed directly under this category.').closest('div')!.textContent).toBe(touch);
    });

    it('draws no button at all where nothing is to be widened, whatever the size', () => {
        render(
            <RegisterStates initialLoaded initialError={null} isEmpty size="touch">
                <p>rows</p>
            </RegisterStates>,
        );

        expect(screen.getByText('No transactions in this account.')).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
    });
});
