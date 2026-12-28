import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { renderSystem } from './phone/systemPhoneTestKit';
import { SystemRouter } from './SystemRouter';

/**
 * Which System page the router draws on which device (ADR-0135 D1): the phone's index of sections for
 * a phone device (a coarse pointer and a short side under 600 px), the desktop's tab strip everywhere
 * else, and the stored Layout preference over the device. Mocked at `fetch`; every name is synthetic.
 */

const originalMatchMedia = window.matchMedia;

afterEach(() => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
});

/** The phone's page has the section index and a Menu button; the desktop's has a tab strip. */
async function expectPhoneSystem() {
    expect(await screen.findByRole('navigation', { name: 'System sections' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'About' })).toBeNull();
}

async function expectDesktopSystem() {
    expect(await screen.findByRole('tab', { name: 'About' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'System sections' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
}

describe('System, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        renderSystem({ component: SystemRouter });
        await expectPhoneSystem();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderSystem({ component: SystemRouter });
        await expectDesktopSystem();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderSystem({ component: SystemRouter });
        await expectDesktopSystem();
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
        renderSystem({ component: SystemRouter });
        if (expected === 'phone') await expectPhoneSystem();
        else await expectDesktopSystem();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderSystem({ component: SystemRouter });
        await expectPhoneSystem();

        setScreen(TABLET);
        await expectDesktopSystem();

        setScreen(HANDSET);
        await expectPhoneSystem();
    });

    it('keeps the phone page while its Go to sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderSystem({ component: SystemRouter });
        await expectPhoneSystem();
        await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
        const sheet = await screen.findByRole('dialog', { name: 'Go to' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByRole('navigation', { name: 'System sections' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopSystem();
    });
});
