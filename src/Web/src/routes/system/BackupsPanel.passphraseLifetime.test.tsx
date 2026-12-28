import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QueryClient } from '@tanstack/react-query';
import { startAuthentication } from '@simplewebauthn/browser';

import {
    REVEALED, renderDesktopBackups, renderPhoneBackups, stubBackups,
} from './phone/backupsTestKit';

// Where the revealed backup passphrase may live while it is shown and after it is hidden (ADR-0092 D7,
// and ADR-0135, the passphrase's lifetime in the mutation cache). The shown passphrase is the result of a
// mutation, and a mutation's result stays in the client's mutation cache for its garbage time once
// nothing observes it, so Hide has to drop that copy too, not only the page's own state. Both layouts
// draw one hook, so both are held here. The passphrase is synthetic.

vi.mock('@simplewebauthn/browser', () => ({
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

beforeEach(() => {
    sessionStorage.clear();
    vi.mocked(startAuthentication).mockClear();
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // A closed sheet gives its history entry back a moment later.
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
    window.history.replaceState(null, '', '/');
});

/** Everything the client keeps that the passphrase could be in: each mutation's result and each query's data. */
function keptByClient(queryClient: QueryClient): string {
    return JSON.stringify([
        ...queryClient.getMutationCache().getAll().map((m) => m.state.data ?? null),
        ...queryClient.getQueryCache().getAll().map((q) => q.state.data ?? null),
    ]);
}

/** Lets a mutation that lost its last observer be collected: collection runs on a timer of its own. */
async function collected() {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); });
}

function stubReveal() {
    const stub = stubBackups();
    stub.on('POST', /\/passphrase\/reveal\/begin$/, { challengeId: 'challenge-2', assertionOptions: { challenge: 'y' } });
    stub.on('POST', /\/passphrase\/reveal$/, { passphrase: REVEALED });
    return stub;
}

describe('BackupsPanel, where the passphrase lives', () => {
    it('keeps a shown passphrase out of the mutation cache once it is hidden', async () => {
        stubReveal();
        const user = userEvent.setup();
        const { queryClient } = renderDesktopBackups();

        await user.click(await screen.findByRole('button', { name: /^show$/i }));
        expect(await screen.findByText(REVEALED)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /^hide$/i }));
        await collected();

        expect(screen.queryByText(REVEALED)).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(REVEALED);
    });

    it('keeps a shown passphrase out of the mutation cache once the panel is gone', async () => {
        stubReveal();
        const user = userEvent.setup();
        const { queryClient, unmount } = renderDesktopBackups();

        await user.click(await screen.findByRole('button', { name: /^show$/i }));
        expect(await screen.findByText(REVEALED)).toBeInTheDocument();

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(REVEALED);
    });
});

describe('BackupsPhone, where the passphrase lives', () => {
    it('keeps a shown passphrase out of the mutation cache once it is hidden', async () => {
        stubReveal();
        const user = userEvent.setup();
        const { queryClient } = await renderPhoneBackups();

        await user.click(await screen.findByRole('button', { name: 'Show' }));
        const sheet = await screen.findByRole('dialog', { name: 'Backup passphrase' });
        expect(within(sheet).getByText(REVEALED)).toBeInTheDocument();
        await user.click(within(sheet).getByRole('button', { name: 'Hide' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await collected();

        expect(screen.queryByText(REVEALED)).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(REVEALED);
    });

    it('keeps a shown passphrase out of the mutation cache once the page is gone', async () => {
        stubReveal();
        const user = userEvent.setup();
        const { queryClient, unmount } = await renderPhoneBackups();

        await user.click(await screen.findByRole('button', { name: 'Show' }));
        await screen.findByRole('dialog', { name: 'Backup passphrase' });

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(REVEALED);
    });
});
