import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PhoneTextButton } from './phoneParts';

/**
 * The phone's 44px text action: 12px by default (the Overview's widgets), 13px where a page asks
 * for the note size (the public pages' links). Synthetic words only.
 */

describe('PhoneTextButton text size', () => {
    it('is 12px by default, as it always was', () => {
        render(<PhoneTextButton>Retry</PhoneTextButton>);

        const button = screen.getByRole('button', { name: 'Retry' });
        expect(button).toHaveClass('text-xs', 'min-h-control-44px', 'min-w-control-44px');
        expect(button.className).not.toContain('text-[0.8125rem]');
    });

    it('is 13px, still a 44px target, when asked for the note size', () => {
        render(<PhoneTextButton textSize="note">Use a recovery code</PhoneTextButton>);

        const button = screen.getByRole('button', { name: 'Use a recovery code' });
        expect(button).toHaveClass('text-[0.8125rem]', 'min-h-control-44px', 'min-w-control-44px', 'text-accent');
        expect(button).not.toHaveClass('text-xs');
    });

    it('keeps its click and its pending behaviour at the larger size', async () => {
        const onClick = vi.fn();
        render(<PhoneTextButton textSize="note" onClick={onClick}>Use a recovery code</PhoneTextButton>);

        await userEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
        expect(onClick).toHaveBeenCalledTimes(1);
    });
});
