import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { startAuthentication } from '@simplewebauthn/browser';

import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import { writeLayoutPreference } from '@/lib/layoutMode';
import { HANDSET, TABLET, installScreen } from '@/lib/layoutModeTestKit';

import { SystemRouter } from '../SystemRouter';
import { SystemPhone } from './SystemPhone';
import { renderSystem } from './systemPhoneTestKit';

// System, Encryption on a phone (ADR-0135 D1, D6, once-shown sheets): the key's status, Show key
// behind a fresh passkey assertion into a sheet that only its Hide button closes, and a desk-only note
// where the desktop rotates the key. The key and every name are synthetic; the passkey prompt is the
// browser's, so it is mocked.

vi.mock('@simplewebauthn/browser', () => ({
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const KEY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const PATH = '/app/data/master.key';
const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;

function renderEncryption(component = SystemPhone) {
    const view = renderSystem({ entries: ['/system?tab=encryption'], component });
    view.stub
        .on('GET', /^\/api\/admin\/master-key$/, { kekId: 'v1', path: PATH, fingerprint: 'A1B2C3D4E5F60718' })
        .on('POST', /^\/api\/admin\/master-key\/reveal\/begin$/, { challengeId: 'c1', assertionOptions: { challenge: 'x' } })
        .on('POST', /^\/api\/admin\/master-key\/reveal$/, { keyBase64: KEY, kekId: 'v1' });
    return view;
}

const originalMatchMedia = window.matchMedia;

beforeEach(() => {
    vi.mocked(startAuthentication).mockClear();
});

afterEach(async () => {
    window.matchMedia = originalMatchMedia;
    writeLayoutPreference('auto');
    vi.unstubAllGlobals();
    // A closed sheet gives its history entry back a moment later.
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
});

async function showKey(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: /^show (key|again)$/i }));
    return screen.findByRole('dialog', { name: 'Master key' });
}

describe('EncryptionPhone', () => {
    it('shows the key id and fingerprint, no key material, and a desk-only note where Rotate is', async () => {
        renderEncryption();

        expect(await screen.findByText('v1')).toBeInTheDocument();
        expect(screen.getByText('A1B2C3D4E5F60718')).toBeInTheDocument();
        expect(screen.queryByText(KEY)).toBeNull();
        // Where the key lives is shown only while the key is on screen.
        expect(screen.queryByText(PATH)).toBeNull();
        expect(screen.queryByRole('button', { name: /rotate/i })).toBeNull();
        expect(screen.getByText('Rotate the key on the desktop layout.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Show key' })).toBeInTheDocument();
    });

    it('opens the key sheet only after the passkey step-up has answered', async () => {
        const user = userEvent.setup();
        let answer: (v: unknown) => void = () => {};
        vi.mocked(startAuthentication).mockImplementationOnce(
            () => new Promise((resolve) => { answer = resolve; }) as never,
        );
        const { stub } = renderEncryption();
        await screen.findByText('v1');

        await user.click(screen.getByRole('button', { name: 'Show key' }));

        // The step-up is in flight: no sheet, no key, and the reveal request has not been sent.
        await waitFor(() => expect(startAuthentication).toHaveBeenCalledTimes(1));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByText(KEY)).toBeNull();
        expect(stub.callsTo('POST', /\/reveal$/)).toHaveLength(0);
        expect(screen.getByRole('button', { name: 'Confirming…' })).toHaveAttribute('aria-disabled', 'true');

        await act(async () => { answer({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} }); });

        const sheet = await screen.findByRole('dialog', { name: 'Master key' });
        expect(within(sheet).getByText(KEY)).toBeInTheDocument();
        expect(within(sheet).getByText(PATH)).toBeInTheDocument();
        expect(stub.callsTo('POST', /\/reveal$/)).toHaveLength(1);
        // The request carries the challenge it began and the assertion the browser made, and no more.
        expect(stub.callsTo('POST', /\/reveal$/)[0]!.body).toEqual({
            challengeId: 'c1',
            assertionResponse: { id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} },
        });
    });

    it('shows no sheet and says why when the passkey prompt is dismissed', async () => {
        const user = userEvent.setup();
        vi.mocked(startAuthentication).mockRejectedValueOnce(new Error('The prompt was dismissed.'));
        const { stub } = renderEncryption();
        await screen.findByText('v1');

        await user.click(screen.getByRole('button', { name: 'Show key' }));

        expect(await screen.findByText('The prompt was dismissed.')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByText(KEY)).toBeNull();
        expect(stub.callsTo('POST', /\/reveal$/)).toHaveLength(0);
        expect(screen.getByRole('button', { name: 'Show key' })).toBeEnabled();
    });

    it('draws the sheet with Hide and Copy only, no Close, and refuses Back, Escape and the backdrop', async () => {
        const user = userEvent.setup();
        renderEncryption();
        await screen.findByText('v1');
        const sheet = await showKey(user);
        await waitFor(() => expect(depth()).toBe(1));

        expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['Copy', 'Hide']);
        expect(within(sheet).queryByRole('button', { name: 'Close' })).toBeNull();

        await user.keyboard('{Escape}');
        await user.click(sheet.parentElement!.parentElement!);
        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));

        expect(screen.getByRole('dialog', { name: 'Master key' })).toBeInTheDocument();
        expect(screen.getByText(KEY)).toBeInTheDocument();
    });

    it('Hide closes the sheet and takes the key off the page, the cache and the address', async () => {
        const user = userEvent.setup();
        const { queryClient, router } = renderEncryption();
        await screen.findByText('v1');
        const sheet = await showKey(user);
        expect(await within(sheet).findByText(KEY)).toBeInTheDocument();
        // While it is on screen it is in the reveal's mutation result and nowhere else.
        expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
        expect(router.state.location.href).not.toContain(KEY);

        await user.click(within(sheet).getByRole('button', { name: 'Hide' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByText(KEY)).toBeNull();
        expect(screen.queryByText(PATH)).toBeNull();
        // Hiding drops the mutation's kept result too, not just the page's copy.
        const kept = queryClient.getMutationCache().getAll().map((m) => JSON.stringify(m.state.data ?? null));
        expect(kept.some((d) => d.includes(KEY))).toBe(false);
        expect(JSON.stringify(queryClient.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(KEY);
        expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
        await waitFor(() => expect(depth()).toBe(0));
    });

    it('can be shown again, and each opening runs a fresh step-up', async () => {
        const user = userEvent.setup();
        const { stub } = renderEncryption();
        await screen.findByText('v1');

        let sheet = await showKey(user);
        await within(sheet).findByText(KEY);
        await user.click(within(sheet).getByRole('button', { name: 'Hide' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(startAuthentication).toHaveBeenCalledTimes(1);

        // The label changes once it has been shown, and the step-up is asked again.
        expect(screen.queryByRole('button', { name: 'Show key' })).toBeNull();
        sheet = await showKey(user);
        expect(await within(sheet).findByText(KEY)).toBeInTheDocument();

        expect(startAuthentication).toHaveBeenCalledTimes(2);
        expect(stub.callsTo('POST', /\/reveal\/begin$/)).toHaveLength(2);
        expect(stub.callsTo('POST', /\/reveal$/)).toHaveLength(2);
    });

    describe('Copy', () => {
        it('copies the key and says Copied, then says Copy again when the sheet is reopened', async () => {
            const user = userEvent.setup();
            const writeText = vi.fn(async () => {});
            vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
            renderEncryption();
            await screen.findByText('v1');
            let sheet = await showKey(user);
            await within(sheet).findByText(KEY);

            await user.click(within(sheet).getByRole('button', { name: 'Copy' }));

            expect(writeText).toHaveBeenCalledWith(KEY);
            expect(await within(sheet).findByRole('button', { name: 'Copied' })).toBeInTheDocument();

            await user.click(within(sheet).getByRole('button', { name: 'Hide' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            sheet = await showKey(user);
            expect(await within(sheet).findByRole('button', { name: 'Copy' })).toBeInTheDocument();
        });

        it('stays on Copy when the clipboard is blocked, and the key stays selectable on screen', async () => {
            const user = userEvent.setup();
            const writeText = vi.fn(async () => { throw new Error('blocked'); });
            vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
            renderEncryption();
            await screen.findByText('v1');
            const sheet = await showKey(user);
            await within(sheet).findByText(KEY);

            await user.click(within(sheet).getByRole('button', { name: 'Copy' }));

            expect(writeText).toHaveBeenCalledTimes(1);
            expect(within(sheet).getByRole('button', { name: 'Copy' })).toBeInTheDocument();
            expect(within(sheet).queryByRole('button', { name: 'Copied' })).toBeNull();
            expect(within(sheet).getByText(KEY)).toBeInTheDocument();
        });
    });

    it('holds the phone layout while the key is on screen, and follows the window once it is hidden', async () => {
        const user = userEvent.setup();
        const setScreen = installScreen(HANDSET);
        renderEncryption(SystemRouter);
        await screen.findByText('v1');
        const sheet = await showKey(user);
        await within(sheet).findByText(KEY);

        setScreen(TABLET);

        // The page did not swap for the desktop's tab strip, and the key is still there.
        expect(screen.getByRole('dialog', { name: 'Master key' })).toBeInTheDocument();
        expect(screen.getByText(KEY)).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'About' })).toBeNull();

        await user.click(within(sheet).getByRole('button', { name: 'Hide' }));
        expect(await screen.findByRole('tab', { name: 'Encryption' })).toBeInTheDocument();
        expect(screen.queryByText(KEY)).toBeNull();
    });
});
