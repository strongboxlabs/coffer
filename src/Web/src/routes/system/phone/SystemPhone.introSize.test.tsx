import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';

import { SystemPhone } from './SystemPhone';
import { renderSystem } from './systemPhoneTestKit';

// Every section's intro on the System phone page is one size: the phone note's 13px, the size the
// Backups intro has always drawn (ADR-0135 D1). The desktop's panels keep their 14px; this pins the
// phone only. Mocked at `fetch`; the intro words are the desktop's.

const INTROS: ReadonlyArray<readonly [tab: string, intro: RegExp]> = [
    ['appearance', /^Applies to this browser only/],
    ['backups', /^Encrypted whole-database backups/],
    ['users', /^Everyone on this deployment/],
    ['users', /^Create a one-time link/],
    ['users', /^Every unredeemed invite link/],
    ['encryption', /^Wraps this install/],
    ['notifications', /^Where this installation reports/],
    ['mcp', /^Lets AI clients/],
    ['mcp', /^Each app that registered/],
    ['mcp', /^Every change an AI client made/],
    ['upgrade', /^Upgrade this install/],
    ['about', /^Versions of each layer/],
];

describe('System on a phone: section intros', () => {
    afterEach(() => cleanup());

    it.each(INTROS)('draws the %s intro %s at the note size, not the desktop\'s 14px', async (tab, intro) => {
        renderSystem({ entries: [`/system?tab=${tab}`], component: SystemPhone });

        const paragraph = await screen.findByText(intro);

        expect(paragraph).toHaveClass('text-[0.8125rem]');
        expect(paragraph).not.toHaveClass('text-sm', 'text-base');
    });
});
