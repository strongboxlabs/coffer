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
import { LoginRouter } from './LoginRouter';

/**
 * Which sign-in the router draws on which device (ADR-0135): the phone frame for a phone device (a
 * coarse pointer and a short side under 600 px), the desktop page everywhere else, and the stored
 * Layout preference over the device. The layout holds while a Username is typed and while the
 * passkey ceremony is in flight, so a window that changes under the visitor keeps the field.
 */

function renderLogin() {
    return renderPublicPage({ path: '/login', component: LoginRouter, routes: ['/', '/login/recovery'] });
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

async function expectPhoneSignIn() {
    expect(await screen.findByLabelText('Username')).toHaveClass('h-control-48px');
    expectPhoneFrame();
}

async function expectDesktopSignIn() {
    expect(await screen.findByLabelText('Username')).toHaveClass('h-control-40px');
    expectDesktopShell();
}

describe('sign-in, with the layout on Automatic', () => {
    it('is drawn in the phone frame on a handset', async () => {
        installScreen(HANDSET);
        renderLogin();
        await expectPhoneSignIn();
        expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderLogin();
        await expectDesktopSignIn();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderLogin();
        await expectDesktopSignIn();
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
        renderLogin();
        if (expected === 'phone') await expectPhoneSignIn();
        else await expectDesktopSignIn();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is typed', async () => {
        const setScreen = installScreen(HANDSET);
        renderLogin();
        await expectPhoneSignIn();

        setScreen(TABLET);
        await expectDesktopSignIn();

        setScreen(HANDSET);
        await expectPhoneSignIn();
    });

    it('keeps the phone drawing and the typed Username while one is typed, then follows once it is cleared', async () => {
        const setScreen = installScreen(HANDSET);
        renderLogin();
        await expectPhoneSignIn();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Username'), 'user-a');

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByLabelText('Username')).toHaveValue('user-a');
        expect(screen.getByLabelText('Username')).toHaveClass('h-control-48px');

        await user.clear(screen.getByLabelText('Username'));
        await expectDesktopSignIn();
    });

    it('keeps the phone drawing while the passkey ceremony is in flight', async () => {
        vi.spyOn(authModule, 'performLogin').mockReturnValue(new Promise(() => {}));
        const setScreen = installScreen(HANDSET);
        renderLogin();
        await expectPhoneSignIn();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Username'), 'user-a');
        await user.click(screen.getByRole('button', { name: 'Sign in' }));
        await screen.findByRole('button', { name: /signing in/i });

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByRole('button', { name: /signing in/i })).toHaveAttribute('aria-busy', 'true');
    });
});

describe('the link to the recovery-code sign-in', () => {
    it('leads there from the phone drawing', async () => {
        installScreen(HANDSET);
        const { router } = renderLogin();
        await expectPhoneSignIn();

        await userEvent.click(screen.getByRole('button', { name: "Can't use your passkey? Use a recovery code" }));

        await waitFor(() => expect(router.state.location.pathname).toBe('/login/recovery'));
    });
});
