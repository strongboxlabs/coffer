import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { collected, keptByClient } from '../../system/keptByClientTestKit';
import { NEW_CODES, NEW_TOKEN, renderPhoneAccount, stubAccount } from './accountSecurityTestKit';

// Where a once-shown secret may live while it is on the phone page and after it is dismissed (ADR-0135
// D1; the desktop page's twin is AccountSecurityPage.secretLifetime.test.tsx). Regenerated recovery codes
// and an issued token are each the result of a mutation, and a mutation's result stays in the client's
// mutation cache for its garbage time once nothing observes it, so dismissing the sheet has to drop that
// copy too, not only the page's own state, and so does leaving the page with the sheet open. Every value
// is synthetic.

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

beforeEach(() => {
    stubAccount()
        .on('POST', /^\/api\/auth\/recovery-codes\/regenerate$/, { recoveryCodes: NEW_CODES })
        .on('POST', /^\/api\/account\/mcp-tokens$/, {
            id: 't9', name: 'Token B', scopes: 'coffer.read', expiresAt: null, token: NEW_TOKEN,
        });
});

afterEach(async () => {
    vi.unstubAllGlobals();
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });
    window.history.replaceState(null, '', '/');
});

async function openPage() {
    const rendered = renderPhoneAccount();
    await screen.findByText(/\d+ of 10 remaining\./);
    return { ...rendered, user: userEvent.setup() };
}

describe('AccountSecurityPhone, where the regenerated recovery codes live', () => {
    async function showCodes() {
        const opened = await openPage();
        await opened.user.click(screen.getByRole('button', { name: 'Regenerate codes' }));
        const confirm = await screen.findByRole('dialog', { name: 'Regenerate recovery codes?' });
        await opened.user.click(within(confirm).getByRole('button', { name: 'Regenerate' }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Recovery codes' }));
        expect(sheet.getByText(NEW_CODES[0]!)).toBeInTheDocument();
        return { ...opened, sheet };
    }

    it('keeps the codes out of the mutation cache once they are acknowledged and dismissed', async () => {
        const { queryClient, user, sheet } = await showCodes();

        await user.click(sheet.getByRole('checkbox', { name: /I have saved my recovery codes/ }));
        await user.click(sheet.getByRole('button', { name: 'Continue' }));
        await collected();

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(NEW_CODES[0]);
        expect(keptByClient(queryClient)).not.toContain(NEW_CODES[1]);
    });

    it('keeps the codes out of the mutation cache once the page is gone', async () => {
        const { queryClient, unmount } = await showCodes();

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(NEW_CODES[0]);
        expect(keptByClient(queryClient)).not.toContain(NEW_CODES[1]);
    });
});

describe('AccountSecurityPhone, where the issued token lives', () => {
    async function showToken() {
        const opened = await openPage();
        await opened.user.type(screen.getByLabelText('Generate a token'), 'Token B');
        await opened.user.click(screen.getByRole('button', { name: 'Generate' }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Copy your token now' }));
        expect(sheet.getByLabelText('Token')).toHaveTextContent(NEW_TOKEN);
        return { ...opened, sheet };
    }

    it('keeps the token out of the mutation cache once Done is pressed', async () => {
        const { queryClient, user, sheet } = await showToken();

        await user.click(sheet.getByRole('button', { name: 'Done' }));
        await collected();

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(keptByClient(queryClient)).not.toContain(NEW_TOKEN);
    });

    it('keeps the token out of the mutation cache once the page is gone', async () => {
        const { queryClient, unmount } = await showToken();

        unmount();
        await collected();

        expect(keptByClient(queryClient)).not.toContain(NEW_TOKEN);
    });
});
