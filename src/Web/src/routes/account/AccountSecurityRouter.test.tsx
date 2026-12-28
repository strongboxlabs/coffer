import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { startRegistration } from '@simplewebauthn/browser';

import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { AccountSecurityRouter } from './AccountSecurityRouter';
import {
    NEW_CODES, NEW_TOKEN, renderIn, stubAccount, wireAddPasskey,
} from './phone/accountSecurityTestKit';

/**
 * Which Account security page the router draws on which device (ADR-0135, Account security as one page): the phone's cards for a
 * phone device (a coarse pointer and a short side under 600 px), the desktop's page everywhere else, and
 * the stored Layout preference over the device. A window change follows at once with nothing open, and
 * holds still while a sheet is open, a passkey is being added, or new recovery codes or a made token are
 * on screen. Mocked at `fetch`; every name is synthetic.
 */

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
    startRegistration: vi.fn(async () => ({ id: 'cred-2', rawId: 'cred-2', type: 'public-key', response: {} })),
}));

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    wireAddPasskey(stubAccount())
        .on('POST', /^\/api\/auth\/recovery-codes\/regenerate$/, { recoveryCodes: NEW_CODES })
        .on('POST', /^\/api\/account\/mcp-tokens$/, {
            id: 't9', name: 'Token B', scopes: 'coffer.read', expiresAt: null, token: NEW_TOKEN,
        });
});

afterEach(async () => {
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    vi.unstubAllGlobals();
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
    window.history.replaceState(null, '', '/');
});

/** The phone's page has a Menu button and an "Add a passkey" button; the desktop's has a field of that name. */
async function expectPhone() {
    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Security' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a passkey' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Add a passkey')).toBeNull();
}

async function expectDesktop() {
    expect(await screen.findByLabelText('Add a passkey')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Security' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a passkey' })).toBeNull();
}

const render = () => renderIn(AccountSecurityRouter);

describe('Account security, with the layout on Automatic', () => {
    it('is drawn as the phone page on a handset', async () => {
        installScreen(HANDSET);
        render();
        await expectPhone();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        render();
        await expectDesktop();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        render();
        await expectDesktop();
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
        render();
        if (expected === 'phone') await expectPhone();
        else await expectDesktop();
    });
});

describe('a window change', () => {
    it('follows the window at once when nothing is open', async () => {
        const setScreen = installScreen(HANDSET);
        render();
        await expectPhone();

        setScreen(TABLET);
        await expectDesktop();

        setScreen(HANDSET);
        await expectPhone();
    });

    it('keeps the phone page while a sheet is open, then follows once it closes', async () => {
        const setScreen = installScreen(HANDSET);
        render();
        await expectPhone();
        await userEvent.click(screen.getByRole('button', { name: 'Add a passkey' }));
        const sheet = await screen.findByRole('dialog', { name: 'Add a passkey' });

        setScreen(TABLET);

        expect(screen.getByRole('dialog', { name: 'Add a passkey' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await expectDesktop();
    });

    // The desktop's centred dialogs hold nothing of their own, so what the desktop page shows once, or
    // runs, holds the layout itself (the hooks do it for both drawings).
    it('keeps the desktop page while new recovery codes are on screen, then follows once they are dismissed', async () => {
        const setScreen = installScreen(TABLET);
        render();
        await expectDesktop();
        await screen.findByText(/\d+ of 10 remaining\./);
        await userEvent.click(screen.getByRole('button', { name: 'Regenerate codes' }));
        await userEvent.click(await screen.findByRole('button', { name: /^regenerate$/i }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Save your recovery codes' }));

        setScreen(HANDSET);

        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
        expect(screen.getByText(NEW_CODES[0]!)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();

        await userEvent.click(dialog.getByRole('checkbox', { name: /I have saved my recovery codes/ }));
        await userEvent.click(dialog.getByRole('button', { name: 'Continue' }));
        await expectPhone();
        expect(screen.queryByText(NEW_CODES[0]!)).toBeNull();
    });

    it('keeps the desktop page while a made token is on screen, then follows once Done is pressed', async () => {
        const setScreen = installScreen(TABLET);
        render();
        await expectDesktop();
        await userEvent.type(await screen.findByLabelText('Generate a token'), 'Token B');
        await userEvent.click(screen.getByRole('button', { name: 'Generate' }));
        const dialog = within(await screen.findByRole('dialog', { name: 'Copy your token now' }));

        setScreen(HANDSET);

        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
        expect(dialog.getByDisplayValue(NEW_TOKEN)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();

        await userEvent.click(dialog.getByRole('button', { name: 'Done' }));
        await expectPhone();
    });

    it('keeps the desktop page while a passkey is being added, then follows once the add has finished', async () => {
        const setScreen = installScreen(TABLET);
        let release!: () => void;
        vi.mocked(startRegistration).mockImplementationOnce(() => new Promise((resolve) => {
            release = () => resolve({ id: 'cred-2', rawId: 'cred-2', type: 'public-key', response: {} } as never);
        }));
        render();
        await expectDesktop();
        await userEvent.type(screen.getByLabelText('Add a passkey'), 'Second key');
        await userEvent.click(screen.getByRole('button', { name: 'Add' }));
        await waitFor(() => expect(vi.mocked(startRegistration)).toHaveBeenCalled());

        setScreen(HANDSET);

        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
        expect(screen.getByLabelText('Add a passkey')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();

        await act(async () => { release(); });
        await expectPhone();
    });
});
