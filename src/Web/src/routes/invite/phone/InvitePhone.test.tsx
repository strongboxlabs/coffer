import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, stubFetch } from '@/lib/annotations/fetchStub';

import { expectPhoneFrame, renderPublicPage, resetLayoutPreference } from '../../publicPhoneTestKit';
import { InvitePage } from '../InvitePage';
import { InvitePhone } from './InvitePhone';

/**
 * An invite on a phone (ADR-0135): the desktop's own cards in the public phone frame, at touch size,
 * in the desktop's states and words. A signed-in visitor sees the account as a row ("Signed in as"),
 * a new visitor the create form and then the recovery codes without Print. Mocked at `fetch`; every
 * name is synthetic.
 */

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startRegistration: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const PREVIEW = { ledgerName: 'Ledger A', role: 'editor', grantsAdmin: false };
const ME = { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false };

function renderInvite(component: () => React.ReactElement | null = InvitePhone) {
    return renderPublicPage({ path: '/invite/tok-1', pattern: '/invite/$token', component, routes: ['/'] });
}

beforeEach(() => {
    vi.restoreAllMocks();
});
afterEach(resetLayoutPreference);

describe('the invite states', () => {
    it('says the invite is checked, in the frame', async () => {
        stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, new Promise(() => {}));
        renderInvite();

        const line = await screen.findByText('Checking your invite…');
        expectPhoneFrame();
        // A one-line state is a 16px sentence, not the 13px of a field's hint.
        expect(line).toHaveClass('text-base');
        expect(line).not.toHaveClass('text-[0.8125rem]', 'text-sm');
    });

    it('says the invite is unavailable, in the desktop\'s words', async () => {
        stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, problem(404, 'This invite has been used.'));
        renderInvite();

        expect(await screen.findByRole('heading', { name: 'Invite unavailable' })).toBeInTheDocument();
        expectPhoneFrame();
        expect(screen.getByRole('alert')).toHaveTextContent('This invite has been used.');
        expect(screen.getByText('Ask whoever invited you for a fresh link.')).toBeInTheDocument();
    });

    it('draws the refusal as a 15px alert and the line under it as a 16px sentence', async () => {
        stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, problem(404, 'This invite has been used.'));
        renderInvite();

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveClass('text-[0.9375rem]');
        expect(alert).not.toHaveClass('text-sm');
        const line = screen.getByText('Ask whoever invited you for a fresh link.');
        expect(line).toHaveClass('text-base');
        expect(line).not.toHaveClass('text-[0.8125rem]', 'text-sm');
    });

    it('keeps the desktop\'s 14px sizes on the desktop page', async () => {
        stubFetch().on('GET', /\/api\/auth\/invite\/tok-1$/, problem(404, 'This invite has been used.'));
        renderInvite(InvitePage);

        expect(await screen.findByRole('alert')).toHaveClass('text-sm');
        expect(screen.getByRole('alert')).not.toHaveClass('text-[0.9375rem]');
        expect(screen.getByText('Ask whoever invited you for a fresh link.')).toHaveClass('text-sm');
        expect(screen.getByText('Ask whoever invited you for a fresh link.')).not.toHaveClass('text-base');
    });
});

describe('a signed-in visitor', () => {
    function signedIn() {
        return stubFetch()
            .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
            .on('GET', /\/api\/auth\/me$/, ME)
            .on('POST', /\/api\/auth\/invite\/tok-1\/accept$/, { ledgerId: 'ledger-a', ledgerName: 'Ledger A' });
    }

    it('sees the account as a "Signed in as" row, above the explanation, by username', async () => {
        signedIn();
        renderInvite();

        await screen.findByRole('heading', { name: 'Accept invite' });
        expectPhoneFrame();
        const main = screen.getByRole('main');
        const label = within(main).getByText('Signed in as');
        expect(label.tagName).toBe('DT');
        expect(label.nextElementSibling).toHaveTextContent('user-a');
        const explanation = within(main).getByText('You\'re signed in — accepting adds this to your current account.');
        expect(label.compareDocumentPosition(explanation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(within(main).queryByText(/User A/)).toBeNull();
    });

    it('draws the invitation and the explanation as 16px sentences and the account as a 48px field box', async () => {
        signedIn();
        renderInvite();

        await screen.findByRole('heading', { name: 'Accept invite' });
        for (const text of [/^You've been invited to/, /^You're signed in — accepting adds this/]) {
            const sentence = screen.getByText(text);
            expect(sentence).toHaveClass('text-base');
            expect(sentence).not.toHaveClass('text-sm', 'text-[0.8125rem]');
        }
        const row = screen.getByText('Signed in as').parentElement!;
        expect(row).toHaveClass('min-h-control-48px', 'rounded', 'border', 'text-base');
    });

    it('accepts with a 48px full-width button, then goes to the hub', async () => {
        const stub = signedIn();
        const { router } = renderInvite();
        const accept = await screen.findByRole('button', { name: 'Accept invitation' });

        expect(accept).toHaveClass('h-control-48px', 'w-full');
        await userEvent.click(accept);

        await waitFor(() => expect(router.state.location.pathname).toBe('/'));
        expect(stub.callsTo('POST', /\/accept$/)).toHaveLength(1);
    });

    it('stays the desktop\'s one line on the desktop page: "Signed in as user-a" in a paragraph', async () => {
        signedIn();
        renderInvite(InvitePage);

        await screen.findByRole('heading', { name: 'Accept invite' });
        expect(screen.getByText('Signed in as user-a').tagName).toBe('P');
        expect(screen.getByRole('button', { name: 'Accept invitation' })).not.toHaveClass('h-control-48px');
    });
});

describe('a new visitor', () => {
    function newVisitor() {
        return stubFetch()
            .on('GET', /\/api\/auth\/invite\/tok-1$/, PREVIEW)
            .on('POST', /\/api\/auth\/invite\/tok-1\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
            .on('POST', /\/api\/auth\/invite\/tok-1\/complete$/, {
                userId: 'u2', username: 'user-b', recoveryCodes: ['ABCDE-12345', 'FGHJK-23456'], ledgerId: null, ledgerName: null,
            });
    }

    it('draws three 48px fields, the hint at 13px and a 48px Create account', async () => {
        newVisitor();
        renderInvite();

        await screen.findByRole('heading', { name: 'Accept your invite' });
        expectPhoneFrame();
        for (const label of ['Username', 'Display name', 'Passkey name']) {
            expect(screen.getByLabelText(label)).toHaveClass('h-control-48px', 'text-base');
        }
        expect(screen.getByLabelText('Passkey name')).toHaveValue('This device');
        expect(screen.getByText(/An email address or a handle\./)).toHaveClass('text-[0.8125rem]');
        expect(screen.getByRole('button', { name: 'Create account' })).toHaveClass('h-control-48px', 'w-full');
        // The username keeps the desktop's flags, so iOS does not rewrite it.
        expect(screen.getByLabelText('Username')).toHaveAttribute('autocapitalize', 'off');
        expect(screen.getByLabelText('Username')).toHaveAttribute('autocorrect', 'off');
    });

    it('draws the invitation and the passkey sentence as 16px sentences, the hint staying 13px', async () => {
        newVisitor();
        renderInvite();

        await screen.findByRole('heading', { name: 'Accept your invite' });
        for (const text of [/^You've been invited to/, /^Create your account with a passkey/]) {
            const sentence = screen.getByText(text);
            expect(sentence).toHaveClass('text-base');
            expect(sentence).not.toHaveClass('text-sm', 'text-[0.8125rem]');
        }
        expect(screen.getByText(/An email address or a handle\./)).toHaveClass('text-[0.8125rem]');
    });

    it('spaces the heading, the invitation and the passkey sentence 16px apart on a phone, 4px on the desktop', async () => {
        newVisitor();
        renderInvite();
        const heading = await screen.findByRole('heading', { name: 'Accept your invite' });
        expect(heading.parentElement).toHaveClass('space-y-4');
        expect(heading.parentElement).not.toHaveClass('space-y-1');
        cleanup();

        newVisitor();
        renderInvite(InvitePage);
        const desktop = await screen.findByRole('heading', { name: 'Accept your invite' });
        expect(desktop.parentElement).toHaveClass('space-y-1');
    });

    it('keeps the desktop\'s 14px sentences on the desktop page', async () => {
        newVisitor();
        renderInvite(InvitePage);

        await screen.findByRole('heading', { name: 'Accept your invite' });
        expect(screen.getByText(/^You've been invited to/)).toHaveClass('text-sm');
        expect(screen.getByText(/^Create your account with a passkey/)).toHaveClass('text-sm');
        expect(screen.getByText(/^Create your account with a passkey/)).not.toHaveClass('text-base');
    });

    it('says why the username is refused, at 13px, before anything is sent', async () => {
        const stub = newVisitor();
        renderInvite();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'a b');

        const refusal = await screen.findByRole('alert');
        expect(refusal).toHaveClass('text-[0.8125rem]');
        expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
        expect(stub.callsTo('POST', /begin$/)).toHaveLength(0);
    });

    it('shows the recovery codes in one column on 44px rows with no Print, then goes to the hub', async () => {
        newVisitor();
        const { router } = renderInvite();
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        await screen.findByRole('heading', { name: 'Save your recovery codes' });

        const list = screen.getByRole('list', { name: 'Recovery codes' });
        expect(within(list).getAllByRole('listitem')).toHaveLength(2);
        // Copy and Download are settled first, so the absence below is of a settled row of buttons.
        expect(screen.getByRole('button', { name: 'Download .txt' })).toHaveClass('h-control-48px', 'w-full');
        expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
        expect(list.className).not.toMatch(/grid-cols/);
        for (const item of within(list).getAllByRole('listitem')) expect(item).toHaveClass('min-h-control-44px');
        expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    });

    it('keeps Print on the desktop page\'s codes', async () => {
        newVisitor();
        renderInvite(InvitePage);
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-b');
        await user.type(screen.getByLabelText('Display name'), 'User B');
        await user.click(screen.getByRole('button', { name: 'Create account' }));
        await screen.findByRole('heading', { name: 'Save your recovery codes' });

        expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
    });
});
