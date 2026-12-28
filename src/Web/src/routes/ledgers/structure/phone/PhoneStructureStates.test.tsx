import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ListError, ListLoading, ListNoMatches } from '../StructureStates';
import { PhoneListError, PhoneListLoading, PhoneListNoMatches } from './PhoneStructureStates';

// The states of a Structure list on a phone besides showing rows (ADR-0135, the phone Structure page): the desktop's words
// at a phone's sizes. Each is held word for word against the desktop's own component.

/** The text of everything a drawing prints, buttons included. */
function words(ui: ReactElement): string {
    const { container, unmount } = render(ui);
    const text = container.textContent ?? '';
    unmount();
    return text;
}

describe('PhoneListLoading', () => {
    it('is six 64px skeleton cards in a busy region named for the list', () => {
        render(<PhoneListLoading noun="accounts" />);
        const region = screen.getByLabelText('Loading accounts');

        expect(region).toHaveAttribute('aria-busy', 'true');
        expect(region.children).toHaveLength(6);
        expect([...region.children].every((c) => c.className.includes('h-fixed-64px'))).toBe(true);
    });

    it('names the list as the desktop skeleton does', () => {
        const { unmount } = render(<ListLoading noun="tags" />);
        const desktop = screen.getByLabelText('Loading tags').getAttribute('aria-label');
        unmount();
        render(<PhoneListLoading noun="tags" />);

        expect(screen.getByLabelText('Loading tags').getAttribute('aria-label')).toBe(desktop);
    });
});

describe('PhoneListNoMatches', () => {
    it('says what the desktop says, with a 48px Clear search that clears', async () => {
        const onClear = vi.fn();
        const phone = words(<PhoneListNoMatches query=" zzz " noun="account" onClear={onClear} />);
        const desktop = words(<ListNoMatches query=" zzz " noun="account" onClear={onClear} />);

        expect(phone).toBe(desktop);
        expect(phone).toBe('Nothing matches “zzz”Check the spelling, or clear the search to see every account.Clear search');
        render(<PhoneListNoMatches query="zzz" noun="account" onClear={onClear} />);
        const clear = screen.getByRole('button', { name: 'Clear search' });
        expect(clear.className).toContain('h-control-48px');
        await userEvent.click(clear);
        expect(onClear).toHaveBeenCalledTimes(1);
    });
});

describe('PhoneListError', () => {
    it('says what the desktop says, with a 48px Try again that retries', async () => {
        const onRetry = vi.fn();
        const phone = words(<PhoneListError message="Could not load accounts." onRetry={onRetry} />);
        const desktop = words(<ListError message="Could not load accounts." onRetry={onRetry} />);

        expect(phone).toBe(desktop);
        render(<PhoneListError message="Could not load accounts." onRetry={onRetry} />);
        expect(screen.getByRole('alert')).toHaveTextContent('Could not load accounts.');
        const retry = screen.getByRole('button', { name: 'Try again' });
        expect(retry.className).toContain('h-control-48px');
        await userEvent.click(retry);
        expect(onRetry).toHaveBeenCalledTimes(1);
    });
});
