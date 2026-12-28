import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { stubFetch } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import {
    expectDesktopShell, expectPhoneFrame, renderPublicPage, resetLayoutPreference,
} from '../publicPhoneTestKit';
import { SetupRouter } from './SetupRouter';

/**
 * Which first-run setup the router draws on which device (ADR-0135): the phone frame for a phone
 * device, the desktop page everywhere else, and the stored Layout preference over the device. The
 * layout holds while a field holds text, while the passkey ceremony is in flight and for the whole
 * of the result, so a window that changes under the visitor never drops the typed text or the
 * recovery codes, which are shown once. Mocked at `fetch`; every name is synthetic.
 */

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startRegistration: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const RESULT = {
    userId: 'u1', username: 'user-a', sessionId: 's1', sessionExpiresAt: '2026-12-31T00:00:00Z',
    masterKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    recoveryCodes: ['ABCDE-12345', 'FGHJK-23456'],
};

function renderSetup() {
    stubFetch()
        .on('GET', /\/api\/auth\/setup\/tok-1\/info$/, { restorePartSizeBytes: 1000 })
        .on('POST', /\/api\/auth\/setup\/tok-1\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
        .on('POST', /\/api\/auth\/setup\/tok-1\/complete$/, RESULT)
        .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false });
    return renderPublicPage({ path: '/setup/tok-1', pattern: '/setup/$token', component: SetupRouter, routes: ['/'] });
}

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
});

afterEach(() => {
    resetLayoutPreference();
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
});

async function expectPhoneChooser() {
    expect(await screen.findByRole('button', { name: 'Set up a new install' })).toHaveClass('h-control-48px');
    expectPhoneFrame();
}

async function expectDesktopChooser() {
    expect(await screen.findByRole('button', { name: /set up a new install/i })).not.toHaveClass('h-control-48px');
    expectDesktopShell();
}

describe('first-run setup, with the layout on Automatic', () => {
    it('is drawn in the phone frame on a handset', async () => {
        installScreen(HANDSET);
        renderSetup();
        await expectPhoneChooser();
        expect(screen.getByRole('heading', { name: 'Welcome to Coffer' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderSetup();
        await expectDesktopChooser();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderSetup();
        await expectDesktopChooser();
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
        renderSetup();
        if (expected === 'phone') await expectPhoneChooser();
        else await expectDesktopChooser();
    });
});

describe('a window change', () => {
    it('follows the window at once on the chooser, where nothing is typed', async () => {
        const setScreen = installScreen(HANDSET);
        renderSetup();
        await expectPhoneChooser();

        setScreen(TABLET);
        await expectDesktopChooser();
    });

    it('keeps the phone drawing and the typed fields while the create form holds text', async () => {
        const setScreen = installScreen(HANDSET);
        renderSetup();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Set up a new install' }));
        await user.type(await screen.findByLabelText('Username'), 'user-a');
        await user.type(screen.getByLabelText('Display name'), 'User A');

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByLabelText('Username')).toHaveValue('user-a');
        expect(screen.getByLabelText('Display name')).toHaveValue('User A');
        expect(screen.getByLabelText('Username')).toHaveClass('h-control-48px');
    });

    it('keeps the recovery codes, in the phone drawing, through a device flip, then the welcome panel too', async () => {
        const setScreen = installScreen(HANDSET);
        renderSetup();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Set up a new install' }));
        await user.type(await screen.findByLabelText('Username'), 'user-a');
        await user.type(screen.getByLabelText('Display name'), 'User A');
        await user.type(screen.getByLabelText('Passkey label'), 'Phone A');
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        await screen.findByRole('heading', { name: 'Save your recovery codes' });

        // The codes are shown once; a window that turns into a tablet must not drop them.
        setScreen(TABLET);

        expectPhoneFrame();
        const list = screen.getByRole('list', { name: 'Recovery codes' });
        expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(RESULT.recoveryCodes);
        expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();

        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        expect(await screen.findByRole('heading', { name: "You're set up" })).toBeInTheDocument();

        setScreen(DESKTOP);

        expectPhoneFrame();
        expect(screen.getByLabelText('Master key')).toHaveTextContent(RESULT.masterKeyBase64);
    });

    it('keeps the phone drawing while the passkey ceremony is in flight', async () => {
        const registration = await import('@simplewebauthn/browser');
        vi.mocked(registration.startRegistration).mockImplementationOnce(() => new Promise(() => {}) as never);
        const setScreen = installScreen(HANDSET);
        renderSetup();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Set up a new install' }));
        await user.type(await screen.findByLabelText('Username'), 'user-a');
        await user.type(screen.getByLabelText('Display name'), 'User A');
        await user.type(screen.getByLabelText('Passkey label'), 'Phone A');
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        await screen.findByRole('button', { name: /Creating account…|Tap or insert your authenticator…/ });

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByRole('button', { name: /Creating account…|Tap or insert your authenticator…/ }))
            .toHaveAttribute('aria-busy', 'true');
    });
});
