import { afterEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import {
    installSecurityHarness, renderCatalog, serveCatalog, summary,
} from './phone/securityPhoneTestKit';

/**
 * Which Securities catalog the router draws on which device (ADR-0132, ADR-0135): the phone drawing
 * for a phone device (a coarse pointer and a short side under 600 px), the desktop page everywhere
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

const serve = () => serveCatalog([summary({ id: 's1', name: 'Fund A', ticker: 'FNDA' })]);

/** The phone catalog is one scroll region with a Menu button; the desktop's is a table. */
async function expectPhoneCatalog() {
    expect(await screen.findByRole('region', { name: 'Securities' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
}

async function expectDesktopCatalog() {
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Securities' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
}

describe('Securities, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        serve();
        renderCatalog(null);
        await expectPhoneCatalog();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        serve();
        renderCatalog(null);
        await expectDesktopCatalog();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        serve();
        renderCatalog(null);
        await expectDesktopCatalog();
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
        serve();
        // The router reads the stored preference itself, so the page is mounted without writing one.
        renderCatalog(null);
        if (expected === 'phone') await expectPhoneCatalog();
        else await expectDesktopCatalog();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        serve();
        renderCatalog(null);
        await expectPhoneCatalog();

        setScreen(TABLET);
        await expectDesktopCatalog();

        setScreen(HANDSET);
        await expectPhoneCatalog();
    });

    it('keeps the phone page while its Sort sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        serve();
        renderCatalog(null);
        await expectPhoneCatalog();
        await userEvent.click(await screen.findByRole('button', { name: 'Sort: Amount' }));
        const sheet = await screen.findByRole('dialog', { name: 'Sort' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Sort' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Securities' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopCatalog();
    });

    it('keeps the phone page while Add security is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        serve();
        renderCatalog(null);
        await expectPhoneCatalog();
        await userEvent.click(await screen.findByRole('button', { name: 'Add security' }));
        const sheet = await screen.findByRole('dialog', { name: 'Add security' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Add security' })).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Securities' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopCatalog();
    });
});
