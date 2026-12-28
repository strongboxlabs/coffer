import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch } from '@/lib/annotations/fetchStub';
import { LAYOUT_STORAGE_KEY, writeLayoutPreference, type LayoutPreference } from '@/lib/layoutMode';
import {
    DESKTOP, HANDSET, NARROW_DESKTOP_WINDOW, TABLET, installScreen, type Screen,
} from '@/lib/layoutModeTestKit';

import { ConsentRouter } from './ConsentRouter';

/**
 * Which consent page the router draws on which device (ADR-0135): the phone drawing on a phone layout,
 * the desktop page everywhere else, and the stored Layout preference over the device. Mocked at
 * `fetch`; every name is synthetic.
 */

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    window.history.replaceState({}, '', '/oauth/consent?client_id=client-a&scope=coffer.read&consent_ticket=ticket-a');
    stubFetch()
        .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false })
        .on('GET', /\/api\/oauth\/consent\/ticket-a$/, {
            clientId: 'client-a',
            clientName: 'Client A',
            redirectUri: 'https://client-a.example.net/cb',
            redirectHost: 'client-a.example.net',
            scopes: ['coffer.read'],
        });
});

afterEach(() => {
    cleanup();
    writeLayoutPreference('auto');
    window.localStorage.removeItem(LAYOUT_STORAGE_KEY);
    window.matchMedia = originalMatchMedia;
    window.history.replaceState({}, '', '/');
    vi.unstubAllGlobals();
});

function renderConsent() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={queryClient}>
            <ConsentRouter />
        </QueryClientProvider>,
    );
}

/** The phone card stacks its rows (`flex-col`) and has no `justify-end` button row. */
async function expectPhoneCard() {
    const dt = (await screen.findByText('Client ID'));
    expect(dt.parentElement).toHaveClass('flex-col');
    expect(screen.getByRole('button', { name: 'Allow' }).className).toContain('h-control-48px');
}

/** The desktop card sets each row side by side, and its buttons are the 40px ones. */
async function expectDesktopCard() {
    const dt = (await screen.findByText('Client ID'));
    expect(dt.parentElement).toHaveClass('justify-between');
    expect(screen.getByRole('button', { name: 'Allow' }).className).not.toContain('h-control-48px');
}

describe('the consent page, with the layout on Automatic', () => {
    it('is drawn as the phone card on a handset', async () => {
        installScreen(HANDSET);
        renderConsent();
        await expectPhoneCard();
    });

    it.each([
        ['a tablet', TABLET],
        ['a narrow window with a fine pointer', NARROW_DESKTOP_WINDOW],
        ['a desktop window', DESKTOP],
    ])('is drawn as the desktop page on %s', async (_name, device) => {
        installScreen(device);
        renderConsent();
        await expectDesktopCard();
    });

    it('is drawn as the desktop page where the browser has no matchMedia', async () => {
        // @ts-expect-error matchMedia is absent in this scenario
        window.matchMedia = undefined;
        renderConsent();
        await expectDesktopCard();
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
        renderConsent();
        if (expected === 'phone') await expectPhoneCard();
        else await expectDesktopCard();
    });
});

describe('a window change', () => {
    it('follows the window at once, the page holding no typed text', async () => {
        const setScreen = installScreen(HANDSET);
        renderConsent();
        await expectPhoneCard();

        setScreen(TABLET);
        await expectDesktopCard();

        setScreen(HANDSET);
        await expectPhoneCard();
    });
});
