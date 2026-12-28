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
import { InviteRouter } from './InviteRouter';

/**
 * Which invite page the router draws on which device (ADR-0135): the phone frame for a phone device,
 * the desktop page everywhere else, and the stored Layout preference over the device. The layout
 * holds while a field is changed from how it started, while the passkey ceremony is in flight and
 * while the recovery codes (shown once) are on screen. Mocked at `fetch`; every name is synthetic.
 */

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startRegistration: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const PREVIEW = { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false };

function renderInvite() {
    stubFetch()
        .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
        .on('POST', /\/api\/auth\/invite\/tok-1\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
        .on('POST', /\/api\/auth\/invite\/tok-1\/complete$/, {
            userId: 'u2', username: 'user-b', recoveryCodes: ['ABCDE-12345', 'FGHJK-23456'], ledgerId: null, ledgerName: null,
        });
    return renderPublicPage({ path: '/invite/tok-1', pattern: '/invite/$token', component: InviteRouter, routes: ['/'] });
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

async function expectPhoneInvite() {
    expect(await screen.findByLabelText('Username')).toHaveClass('h-control-48px');
    expectPhoneFrame();
}

async function expectDesktopInvite() {
    expect(await screen.findByLabelText('Username')).toHaveClass('h-control-40px');
    expectDesktopShell();
}

describe('an invite, with the layout on Automatic', () => {
    it('is drawn in the phone frame on a handset', async () => {
        installScreen(HANDSET);
        renderInvite();
        await expectPhoneInvite();
        expect(screen.getByRole('heading', { name: 'Accept your invite' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderInvite();
        await expectDesktopInvite();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderInvite();
        await expectDesktopInvite();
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
        renderInvite();
        if (expected === 'phone') await expectPhoneInvite();
        else await expectDesktopInvite();
    });
});

describe('a window change', () => {
    it('follows the window at once while the form is as it started', async () => {
        const setScreen = installScreen(HANDSET);
        renderInvite();
        await expectPhoneInvite();

        setScreen(TABLET);
        await expectDesktopInvite();
    });

    it('keeps the phone drawing and the typed fields once one is changed', async () => {
        const setScreen = installScreen(HANDSET);
        renderInvite();
        await expectPhoneInvite();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByLabelText('Username')).toHaveValue('user-b');
        expect(screen.getByLabelText('Display name')).toHaveValue('User B');
        expect(screen.getByLabelText('Username')).toHaveClass('h-control-48px');
    });

    it('keeps the passkey name an edited field holds, though nothing else is typed', async () => {
        const setScreen = installScreen(HANDSET);
        renderInvite();
        await expectPhoneInvite();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Passkey name'), ' (work)');

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByLabelText('Passkey name')).toHaveValue('This device (work)');
    });

    it('keeps the phone drawing while the passkey ceremony is in flight', async () => {
        const registration = await import('@simplewebauthn/browser');
        vi.mocked(registration.startRegistration).mockImplementationOnce(() => new Promise(() => {}) as never);
        const setScreen = installScreen(HANDSET);
        renderInvite();
        await expectPhoneInvite();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        await screen.findByRole('button', { name: /Creating account…|Tap your authenticator…/ });

        setScreen(TABLET);

        expectPhoneFrame();
        expect(screen.getByRole('button', { name: /Creating account…|Tap your authenticator…/ }))
            .toHaveAttribute('aria-busy', 'true');
    });

    it('keeps the recovery codes, in the phone drawing, through a device flip', async () => {
        const setScreen = installScreen(HANDSET);
        renderInvite();
        await expectPhoneInvite();
        const user = userEvent.setup();
        await user.type(screen.getByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        await screen.findByRole('heading', { name: 'Save your recovery codes' });

        // The codes are shown once; a window that turns into a tablet must not drop them.
        setScreen(TABLET);

        expectPhoneFrame();
        const list = screen.getByRole('list', { name: 'Recovery codes' });
        expect(within(list).getAllByRole('listitem').map((item) => item.textContent))
            .toEqual(['ABCDE-12345', 'FGHJK-23456']);
        expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    });
});
