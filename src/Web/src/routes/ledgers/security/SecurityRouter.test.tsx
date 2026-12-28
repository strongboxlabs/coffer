import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { installSecurityHarness, renderSecurity, serveSecurity } from './phone/securityPhoneTestKit';

/**
 * Which security page the router draws on which device (ADR-0132, ADR-0135): the phone drawing for
 * a phone device (a coarse pointer and a short side under 600 px), the desktop page everywhere
 * else, and the stored Layout preference over the device. Mocked at `fetch`; every name is
 * synthetic.
 */

installSecurityHarness();

const originalMatchMedia = window.matchMedia;

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
});

/** The phone page is one scroll region; the desktop's is a page with a level-one heading of the ticker and name. */
async function expectPhoneSecurity() {
    expect(await screen.findByRole('region', { name: 'Security' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Fund A', level: 2 })).toBeInTheDocument();
}

async function expectDesktopSecurity() {
    expect(await screen.findByRole('heading', { level: 1, name: /Fund A/ })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Security' })).toBeNull();
}

describe('A security\'s page, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        serveSecurity();
        renderSecurity(null);
        await expectPhoneSecurity();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        serveSecurity();
        renderSecurity(null);
        await expectDesktopSecurity();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        serveSecurity();
        renderSecurity(null);
        await expectDesktopSecurity();
    });
});

describe('the stored Layout preference over the device', () => {
    const cases: Array<[LayoutPreference, string, 'phone' | 'desktop', Screen]> = [
        ['desktop', 'a handset', 'desktop', HANDSET],
        ['phone', 'a desktop window', 'phone', DESKTOP],
        ['phone', 'a tablet', 'phone', TABLET],
        ['auto', 'a handset', 'phone', HANDSET],
    ];

    it.each(cases)('%s on %s draws the %s page', async (preference, _name, expected, device) => {
        installScreen(device);
        writeLayoutPreference(preference);
        serveSecurity();
        renderSecurity(null);
        if (expected === 'phone') await expectPhoneSecurity();
        else await expectDesktopSecurity();
    });
});

describe('the tab in the address', () => {
    it.each(['phone', 'desktop'] as const)('opens the Prices tab on ?tab=prices on the %s layout', async (layout) => {
        serveSecurity({ prices: [] });
        renderSecurity(layout, 'prices');

        expect(await screen.findByRole('tab', { name: /^Prices/ })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tab', { name: /^Holdings/ })).toHaveAttribute('aria-selected', 'false');
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        serveSecurity();
        renderSecurity(null);
        await expectPhoneSecurity();

        setScreen(TABLET);
        await expectDesktopSecurity();

        setScreen(HANDSET);
        await expectPhoneSecurity();
    });

    it('keeps the phone page while Edit security is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        serveSecurity();
        renderSecurity(null);
        await expectPhoneSecurity();
        await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
        const sheet = await screen.findByRole('dialog', { name: 'Edit security' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Edit security' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Security' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopSecurity();
    });

    it('keeps the phone page while a lots sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        serveSecurity();
        renderSecurity(null);
        await expectPhoneSecurity();
        await userEvent.click(await screen.findByRole('button', { name: '2 lots of Brokerage A' }));
        const sheet = await screen.findByRole('dialog', { name: 'Lots of Brokerage A' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Lots of Brokerage A' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Security' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopSecurity();
    });
});
