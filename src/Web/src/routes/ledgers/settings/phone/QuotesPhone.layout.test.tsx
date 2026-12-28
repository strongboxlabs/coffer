import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';

import { installSettingsHarness, renderSection, serveSettings } from './settingsPhoneFixtures';

// The phone's Quotes section, Add a benchmark (ADR-0135, "Settings sections"): the Add button reserves room
// for its "Checking…" label (a button never changes size while it waits), so it takes 16px of side padding
// and not the touch size's 24px, which leaves the symbol field its room. Every symbol here is invented.

installSettingsHarness();

describe('QuotesPhone layout', () => {
    it('gives the Add button 16px of side padding, at the 48px touch height', async () => {
        serveSettings({ benchmarks: [] });
        renderSection('phone', 'quotes');
        await screen.findByRole('group', { name: 'Benchmarks' });

        const add = await screen.findByRole('button', { name: 'Add' });
        expect(add).toHaveClass('h-control-48px', 'px-4');
        expect(add).not.toHaveClass('px-6');
    });

    it('draws the symbol field\'s placeholder at 14px so the desktop\'s words fit beside Add', async () => {
        serveSettings({ benchmarks: [] });
        renderSection('phone', 'quotes');
        await screen.findByRole('group', { name: 'Benchmarks' });

        const field = await screen.findByPlaceholderText('Fund or ETF symbol, e.g. VT');
        expect(field).toHaveClass('placeholder:text-sm', 'text-base');
    });
});
