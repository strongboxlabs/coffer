import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { installRestHarness, renderSettings, serveRest, type Layout } from './phone/settingsRestFixtures';

/**
 * Which Settings page the router draws on which device (ADR-0135 D1): the phone's index of sections for a
 * phone device (a coarse pointer and a short side under 600 px), the desktop's tab strip everywhere else, and
 * the stored Layout preference over the device. Mocked at `fetch`; every name is synthetic.
 */

installRestHarness();

const originalMatchMedia = window.matchMedia;

afterEach(() => {
    cleanup();
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
});

/** The phone's page has the section index and a Menu button; the desktop's has a tab strip. */
async function expectPhoneSettings() {
    expect(await screen.findByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'General' })).toBeNull();
}

async function expectDesktopSettings() {
    expect(await screen.findByRole('tab', { name: 'General' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Settings sections' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
}

describe('Settings, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        serveRest({ role: 'owner' });
        renderSettings('auto');
        await expectPhoneSettings();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        serveRest({ role: 'owner' });
        renderSettings('auto');
        await expectDesktopSettings();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        serveRest({ role: 'owner' });
        renderSettings('auto');
        await expectDesktopSettings();
    });
});

describe('the stored Layout preference over the device', () => {
    const cases: Array<[Layout | 'auto', string, 'phone' | 'desktop', Screen]> = [
        ['desktop', 'a handset', 'desktop', HANDSET],
        ['phone', 'a desktop window', 'phone', DESKTOP],
        ['phone', 'a tablet', 'phone', TABLET],
        ['auto', 'a handset', 'phone', HANDSET],
    ];

    it.each(cases)('%s on %s draws the %s page', async (preference, _name, expected, device) => {
        installScreen(device);
        serveRest({ role: 'owner' });
        renderSettings(preference);
        if (expected === 'phone') await expectPhoneSettings();
        else await expectDesktopSettings();
    });
});

describe('the address on either layout', () => {
    it('opens Bank feeds for ?tab=feeds on the phone page and on the desktop page', async () => {
        serveRest({ role: 'owner' });
        renderSettings('phone', { at: '?tab=feeds' });
        expect(await screen.findByRole('heading', { level: 1, name: 'Bank feeds' })).toBeInTheDocument();
        cleanup();

        serveRest({ role: 'owner' });
        renderSettings('desktop', { at: '?tab=feeds' });
        expect(await screen.findByRole('tab', { name: 'Bank feeds', selected: true })).toBeInTheDocument();
    });

    it.each(['phone', 'desktop'] as const)('opens General for check=true on the %s layout, and runs the check once', async (layout) => {
        const stub = serveRest({ role: 'owner' });
        renderSettings(layout, { at: '?check=true' });

        if (layout === 'phone') {
            expect(await screen.findByRole('heading', { level: 1, name: 'General' })).toBeInTheDocument();
        } else {
            expect(await screen.findByRole('tab', { name: 'General', selected: true })).toBeInTheDocument();
        }
        await waitFor(() => expect(stub.callsTo('POST', /\/balances\/consistency$/)).toHaveLength(1));
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        expect(stub.callsTo('POST', /\/balances\/consistency$/)).toHaveLength(1);
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        serveRest({ role: 'owner' });
        renderSettings('auto');
        await expectPhoneSettings();

        setScreen(TABLET);
        await expectDesktopSettings();

        setScreen(HANDSET);
        await expectPhoneSettings();
    });

    it('keeps the phone page while its Go to sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        serveRest({ role: 'owner' });
        renderSettings('auto');
        await expectPhoneSettings();
        await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
        const sheet = await screen.findByRole('dialog', { name: 'Go to' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Go to' })).toBeInTheDocument();
        expect(screen.getByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopSettings();
    });
});
