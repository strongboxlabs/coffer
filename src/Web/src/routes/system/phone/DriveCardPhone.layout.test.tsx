import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';

import { renderPhoneBackups, stubBackups } from './backupsTestKit';

/**
 * The Drive card's Disconnect on a phone (ADR-0135, "System sections on a phone"): the desktop's is a neutral
 * ghost button, so the phone's is too; the confirm sheet it opens carries the danger. Synthetic data only.
 */

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
    window.history.replaceState(null, '', '/');
});

describe('DriveCardPhone layout', () => {
    it('draws Disconnect neutral at 48px, as the desktop draws it, not in the danger colour', async () => {
        stubBackups({});
        await renderPhoneBackups();
        const disconnect = await screen.findByRole('button', { name: 'Disconnect' });

        expect(disconnect).toHaveClass('h-control-48px');
        expect(disconnect.className).not.toMatch(/state-danger/);
    });
});
