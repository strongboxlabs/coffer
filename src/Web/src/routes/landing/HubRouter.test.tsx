import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { HubRouter } from './HubRouter';
import { LEDGER_A, ledger, renderHub, serveHub } from './phone/hubTestKit';

/**
 * Which Manage ledgers page the router draws on which device (ADR-0135, ADR-0134): the phone drawing
 * for a phone device, the desktop page everywhere else, and the stored Layout preference over the
 * device. Mocked at `fetch`; every name is synthetic.
 */

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    serveHub({ ledgers: [ledger(LEDGER_A, 'Ledger A')] });
});

afterEach(() => {
    cleanup();
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    vi.unstubAllGlobals();
});

/** The phone hub has a Menu button (the Go to sheet) and a 48px "Import from Moneydance" button. */
async function expectPhoneHub() {
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Import from Moneydance' })).toBeInTheDocument();
    await screen.findByText('Ledger A');
}

/** The desktop page says "Click into one", has the crumb and no Menu button. */
async function expectDesktopHub() {
    expect(await screen.findByText(/Click into one to/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    await screen.findByText('Ledger A');
}

describe('Manage ledgers, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        renderHub(HubRouter);
        await expectPhoneHub();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderHub(HubRouter);
        await expectDesktopHub();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderHub(HubRouter);
        await expectDesktopHub();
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
        renderHub(HubRouter);
        if (expected === 'phone') await expectPhoneHub();
        else await expectDesktopHub();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        renderHub(HubRouter);
        await expectPhoneHub();

        setScreen(TABLET);
        await expectDesktopHub();

        setScreen(HANDSET);
        await expectPhoneHub();
    });

    it('keeps the phone page, and the name typed, while New ledger is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        renderHub(HubRouter);
        await expectPhoneHub();
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'New ledger' }));
        const sheet = await screen.findByRole('dialog', { name: 'Create a ledger' });
        await user.type(within(sheet).getByLabelText('Name'), 'Ledger C');

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Create a ledger' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
        expect(within(screen.getByRole('dialog', { name: 'Create a ledger' })).getByLabelText('Name')).toHaveValue('Ledger C');

        await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktopHub();
    });
});
