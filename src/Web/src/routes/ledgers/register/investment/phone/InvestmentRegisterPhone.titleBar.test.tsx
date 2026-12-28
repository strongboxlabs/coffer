import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';

import { installPhoneRegisterHarness, renderAt, serve, settled } from './phoneRegisterTestKit';

/** The phone register's title bar at a narrow width. jsdom has no layout, so a length is
 *  asserted as the classes that fix it. */

installPhoneRegisterHarness();

describe('the title bar', () => {
    it('shrinks the ledger\'s crumb first and gives the account\'s name the room', async () => {
        serve();
        renderAt();
        await settled();

        const crumb = screen.getByRole('link', { name: 'Ledger A' }).parentElement as HTMLElement;
        const name = screen.getByRole('heading', { level: 1, name: 'Brokerage A' });
        // The crumb may shrink (to nothing) and is capped by a token; a squeezed crumb clips
        // its slash instead of drawing it over the name. The name does not shrink and is cut
        // only by the width of the whole row.
        expect(crumb).toHaveClass('min-w-0', 'max-w-crumb-max', 'overflow-hidden');
        expect(crumb).not.toHaveClass('flex-none', 'shrink-0');
        // The clip would hide an outside ring, so the crumb link's ring sits inside its box.
        expect(screen.getByRole('link', { name: 'Ledger A' })).toHaveClass('focus-visible:ring-inset');
        expect(name).toHaveClass('shrink-0', 'max-w-full', 'truncate');
    });

    it('makes the ledger\'s crumb a 44 px touch target, its text cut inside it', async () => {
        serve();
        renderAt();
        await settled();

        const link = screen.getByRole('link', { name: 'Ledger A' });
        expect(link).toHaveClass('flex', 'min-h-control-44px', 'min-w-0', 'items-center');
        // A flex container cannot ellipsise its own text: the label sits in a truncating span.
        const label = within(link).getByText('Ledger A');
        expect(label).not.toBe(link);
        expect(label).toHaveClass('min-w-0', 'truncate');
    });
});
