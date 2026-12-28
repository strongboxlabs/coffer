import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';
import * as authModule from '@/lib/auth';

import {
    expectDesktopShell, expectPhoneFrame, renderPublicPage, resetLayoutPreference,
} from '../publicPhoneTestKit';
import { RecoveryLoginRouter } from './RecoveryLoginRouter';

/**
 * Which recovery-code sign-in the router draws on which device (ADR-0135): the phone frame for a
 * phone device, the desktop page everywhere else, and the stored Layout preference over the device.
 * The layout holds while either field holds text and while the request is in flight.
 */

function renderRecovery() {
    return renderPublicPage({ path: '/login/recovery', component: RecoveryLoginRouter, routes: ['/', '/login'] });
}

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    vi.restoreAllMocks();
});

afterEach(() => {
    resetLayoutPreference();
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
});

async function expectPhoneRecovery() {
    expect(await screen.findByLabelText('Recovery code')).toHaveClass('h-control-48px');
    expectPhoneFrame();
}

async function expectDesktopRecovery() {
    expect(await screen.findByLabelText('Recovery code')).toHaveClass('h-control-40px');
    expectDesktopShell();
}

describe('recovery-code sign-in, with the layout on Automatic', () => {
    it('is drawn in the phone frame on a handset', async () => {
        installScreen(HANDSET);
        renderRecovery();
        await expectPhoneRecovery();
        expect(screen.getByRole('heading', { name: 'Use a recovery code' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderRecovery();
        await expectDesktopRecovery();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderRecovery();
        await expectDesktopRecovery();
    });
});

describe('the stored Layout preference over the device', () => {
    const cases: Array<[LayoutPreference, string, 'phone' | 'desktop', Screen]> = [
        ['desktop', 'a handset', 'desktop', HANDSET],
        ['phone', 'a desktop window', 'phone', DESKTOP],
        ['phone', 'a tablet', 'phone', TABLET],
    ];

    it.each(cases)('%s on %s draws the %s page', async (preference, _name, expected, device) => {
        installScreen(device);
        writeLayoutPreference(preference);
        renderRecovery();
        if (expected === 'phone') await expectPhoneRecovery();
        else await expectDesktopRecovery();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is typed', async () => {
        const setScreen = installScreen(HANDSET);
        renderRecovery();
        await expectPhoneRecovery();

        setScreen(TABLET);
        await expectDesktopRecovery();
    });

    it('keeps the phone drawing and a typed Username while one is typed, then follows once it is cleared', async () => {
        const setScreen = installScreen(HANDSET);
        renderRecovery();
        await expectPhoneRecovery();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Username'), 'user-a');

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByLabelText('Username')).toHaveValue('user-a');

        await user.clear(screen.getByLabelText('Username'));
        await expectDesktopRecovery();
    });

    it('keeps the phone drawing and a typed Recovery code while one is typed', async () => {
        const setScreen = installScreen(HANDSET);
        renderRecovery();
        await expectPhoneRecovery();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Recovery code'), 'ABCDE-FGHJK');

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByLabelText('Recovery code')).toHaveValue('ABCDE-FGHJK');
    });

    it('keeps the phone drawing while the request is in flight', async () => {
        vi.spyOn(authModule, 'performRecoveryLogin').mockReturnValue(new Promise(() => {}));
        const setScreen = installScreen(HANDSET);
        renderRecovery();
        await expectPhoneRecovery();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Username'), 'user-a');
        await user.type(screen.getByLabelText('Recovery code'), 'ABCDE-FGHJK');
        await user.click(screen.getByRole('button', { name: 'Sign in' }));
        await screen.findByRole('button', { name: /signing in/i });

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByRole('button', { name: /signing in/i })).toHaveAttribute('aria-busy', 'true');
    });
});

describe('the link back to the passkey sign-in', () => {
    it('leads there from the phone drawing', async () => {
        installScreen(HANDSET);
        const { router } = renderRecovery();
        await expectPhoneRecovery();

        await userEvent.click(screen.getByRole('button', { name: '← Back to passkey sign-in' }));

        await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    });
});
