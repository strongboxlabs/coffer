import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, stubFetch } from '@/lib/annotations/fetchStub';

import { expectPhoneFrame, renderPublicPage, resetLayoutPreference } from '../../publicPhoneTestKit';
import { SetupPage } from '../SetupPage';
import { SetupPhone } from './SetupPhone';

/**
 * First-run setup on a phone (ADR-0135): the desktop's own cards in the public phone frame, at touch
 * size. The restore is not offered (it is drawn only on the desktop layout), the chooser carries no
 * link (a fresh install has no account to sign in to), and the result is the page itself: the
 * recovery codes without Print, then the welcome panel. Mocked at `fetch`; every name is synthetic.
 */

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startRegistration: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const RESULT = {
    userId: 'u1', username: 'user-a', sessionId: 's1', sessionExpiresAt: '2026-12-31T00:00:00Z',
    masterKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    recoveryCodes: ['ABCDE-12345', 'FGHJK-23456', 'LMNPQ-34567'],
};

function stubSetup() {
    return stubFetch()
        .on('GET', /\/api\/auth\/setup\/tok-1\/info$/, { restorePartSizeBytes: 1000 })
        .on('POST', /\/api\/auth\/setup\/tok-1\/begin$/, { challengeId: 'challenge-1', options: { challenge: 'Y2hhbGxlbmdl' } })
        .on('POST', /\/api\/auth\/setup\/tok-1\/complete$/, RESULT)
        .on('GET', /\/api\/auth\/me$/, { id: 'u1', username: 'user-a', displayName: 'User A', isAdmin: false });
}

function renderSetup(component: () => React.ReactElement | null = SetupPhone) {
    return renderPublicPage({ path: '/setup/tok-1', pattern: '/setup/$token', component, routes: ['/'] });
}

beforeEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
});
afterEach(resetLayoutPreference);

/** Walks the phone setup to the result page. */
async function createAccount() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Set up a new install' }));
    await user.type(await screen.findByLabelText('Username'), 'user-a');
    await user.type(screen.getByLabelText('Display name'), 'User A');
    await user.type(screen.getByLabelText('Passkey label'), 'Phone A');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('heading', { name: 'Save your recovery codes' });
    return user;
}

describe('the setup link states', () => {
    it('says the link is verified, in the frame', async () => {
        stubFetch().on('GET', /\/api\/auth\/setup\/tok-1\/info$/, new Promise(() => {}));
        renderSetup();

        const line = await screen.findByText('Verifying setup link…');
        expectPhoneFrame();
        // A one-line state is a 16px sentence, not the 13px of a field's hint.
        expect(line).toHaveClass('text-base');
        expect(line).not.toHaveClass('text-[0.8125rem]', 'text-sm');
    });

    it('says the link is unavailable, in the desktop\'s words, in the frame', async () => {
        stubFetch().on('GET', /\/api\/auth\/setup\/tok-1\/info$/, problem(404, 'The setup link is invalid.'));
        renderSetup();

        expect(await screen.findByRole('heading', { name: 'Setup link unavailable' })).toBeInTheDocument();
        expectPhoneFrame();
        expect(screen.getByRole('alert')).toHaveTextContent('The setup link is invalid.');
        expect(screen.getByText('Ask the operator to mint a fresh bootstrap token from the API logs.')).toBeInTheDocument();
    });

    it('draws the refusal as a 15px alert and the line under it as a 16px sentence', async () => {
        stubFetch().on('GET', /\/api\/auth\/setup\/tok-1\/info$/, problem(404, 'The setup link is invalid.'));
        renderSetup();

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveClass('text-[0.9375rem]');
        expect(alert).not.toHaveClass('text-sm');
        const line = screen.getByText('Ask the operator to mint a fresh bootstrap token from the API logs.');
        expect(line).toHaveClass('text-base');
        expect(line).not.toHaveClass('text-[0.8125rem]', 'text-sm');
    });

    it('keeps the desktop\'s 14px sizes on the desktop page', async () => {
        stubFetch().on('GET', /\/api\/auth\/setup\/tok-1\/info$/, problem(404, 'The setup link is invalid.'));
        renderSetup(SetupPage);

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveClass('text-sm');
        expect(alert).not.toHaveClass('text-[0.9375rem]');
        const line = screen.getByText('Ask the operator to mint a fresh bootstrap token from the API logs.');
        expect(line).toHaveClass('text-sm');
        expect(line).not.toHaveClass('text-base');
    });
});

describe('the chooser', () => {
    it('offers "Set up a new install" as a full-width 48px button with the desktop\'s description under it', async () => {
        stubSetup();
        renderSetup();

        const create = await screen.findByRole('button', { name: 'Set up a new install' });
        expectPhoneFrame();
        expect(create).toHaveClass('h-control-48px', 'w-full');
        expect(screen.getByText('Create the first user and register a passkey.')).toHaveClass('text-[0.8125rem]');
    });

    it('says a restore is done on the desktop layout and offers none: no link, no restore button', async () => {
        stubSetup();
        renderSetup();

        // The chooser is settled first (its create button is there), so the absences below are real.
        await screen.findByRole('button', { name: 'Set up a new install' });
        const main = screen.getByRole('main');
        expect(within(main).getByText('Restore from a backup')).toBeInTheDocument();
        expect(within(main).getByText('Restore a backup on the desktop layout.')).toBeInTheDocument();
        // A fresh install has no account, so the layout link (a signed-in page) is not offered.
        expect(within(main).queryByRole('link')).toBeNull();
        expect(main.querySelector('a')).toBeNull();
        expect(within(main).queryByText(/Change the layout/)).toBeNull();
        expect(within(main).queryByRole('button', { name: /restore/i })).toBeNull();
    });

    it('stays the desktop\'s chooser on the desktop page: both options are buttons', async () => {
        stubSetup();
        renderSetup(SetupPage);

        await screen.findByRole('button', { name: /set up a new install/i });
        expect(screen.getByRole('button', { name: /restore from a backup/i })).toBeInTheDocument();
        expect(screen.queryByText('Restore a backup on the desktop layout.')).toBeNull();
    });
});

describe('the create form', () => {
    it('draws three 48px fields with 13px hints, a 44px Back and a 48px Create account', async () => {
        stubSetup();
        renderSetup();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Set up a new install' }));
        await screen.findByRole('heading', { name: 'Set up your account' });

        for (const label of ['Username', 'Display name', 'Passkey label']) {
            expect(screen.getByLabelText(label)).toHaveClass('h-control-48px', 'text-base');
        }
        expect(screen.getByText('Shown in the app header. Any characters are fine.')).toHaveClass('text-[0.8125rem]');
        expect(screen.getByRole('button', { name: '← Back' })).toHaveClass('min-h-control-44px', 'text-[0.8125rem]');
        expect(screen.getByRole('button', { name: 'Create account' })).toHaveClass('h-control-48px', 'w-full');
    });

    it('goes back to the chooser with Back', async () => {
        stubSetup();
        renderSetup();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Set up a new install' }));
        await user.click(await screen.findByRole('button', { name: '← Back' }));

        expect(await screen.findByRole('heading', { name: 'Welcome to Coffer' })).toBeInTheDocument();
    });

    it('reads "Creating account…" and then "Tap or insert your authenticator…" while the ceremony runs', async () => {
        stubSetup();
        const registration = await import('@simplewebauthn/browser');
        let finish: (value: unknown) => void = () => {};
        vi.mocked(registration.startRegistration).mockImplementationOnce(
            () => new Promise((resolve) => { finish = resolve; }) as never,
        );
        renderSetup();
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Set up a new install' }));
        await user.type(await screen.findByLabelText('Username'), 'user-a');
        await user.type(screen.getByLabelText('Display name'), 'User A');
        await user.type(screen.getByLabelText('Passkey label'), 'Phone A');
        await user.click(screen.getByRole('button', { name: 'Create account' }));

        // Both stages are laid out from the first render, so the button never changes size.
        const pending = await screen.findByRole('button', { name: /Creating account…|Tap or insert your authenticator…/ });
        expect(pending).toHaveAttribute('aria-busy', 'true');
        expect(pending).toHaveClass('h-control-48px');
        expect(within(pending).getByText('Tap or insert your authenticator…')).toBeInTheDocument();
        // Back is refused while it runs.
        expect(screen.getByRole('button', { name: '← Back' })).toHaveAttribute('aria-disabled', 'true');

        finish({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} });
        await screen.findByRole('heading', { name: 'Save your recovery codes' });
    });
});

describe('the result: the recovery codes, then the welcome panel', () => {
    it('draws "Account created" and the codes in one column on 44px rows, with no Print', async () => {
        stubSetup();
        renderSetup();
        await createAccount();

        expectPhoneFrame();
        expect(screen.getByRole('heading', { name: 'Account created' })).toBeInTheDocument();
        expect(screen.getByText('user-a')).toBeInTheDocument();
        const list = screen.getByRole('list', { name: 'Recovery codes' });
        expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(RESULT.recoveryCodes);
        for (const item of within(list).getAllByRole('listitem')) expect(item).toHaveClass('min-h-control-44px');
        expect(screen.getByRole('button', { name: 'Copy to clipboard' })).toHaveClass('h-control-48px', 'w-full');
        expect(screen.getByRole('button', { name: 'Download .txt' })).toHaveClass('h-control-48px', 'w-full');
        expect(screen.getByRole('button', { name: 'Continue' })).toHaveClass('h-control-48px', 'w-full');
    });

    it('draws the codes in one column at every width: no column count from any breakpoint', async () => {
        stubSetup();
        renderSetup();
        await createAccount();

        // The codes are settled first, so the absence below is of a settled list.
        const list = screen.getByRole('list', { name: 'Recovery codes' });
        expect(within(list).getAllByRole('listitem')).toHaveLength(RESULT.recoveryCodes.length);
        expect(list.className).not.toMatch(/grid-cols/);
        expect(list.className).not.toMatch(/(^|\s)(sm|md|lg):/);
    });

    it('does not offer Print: it stays on the desktop layout', async () => {
        stubSetup();
        renderSetup();
        await createAccount();

        // Copy and Download are settled first, so the absence below is of a settled row of buttons.
        expect(screen.getByRole('button', { name: 'Download .txt' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Print' })).toBeNull();
    });

    it('keeps Continue unavailable until the codes are acknowledged, then draws the welcome panel', async () => {
        stubSetup();
        renderSetup();
        const user = await createAccount();

        expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: 'Continue' }));

        expect(await screen.findByRole('heading', { name: "You're set up" })).toBeInTheDocument();
        expect(screen.getByLabelText('Master key')).toHaveTextContent(RESULT.masterKeyBase64);
        expect(screen.getByRole('button', { name: 'Copy to clipboard' })).toHaveClass('h-control-48px', 'w-full');
        expect(screen.getByRole('button', { name: 'Download .txt' })).toHaveClass('h-control-48px', 'w-full');
        const start = screen.getByRole('button', { name: 'Get started' });
        expect(start).toHaveClass('h-control-48px', 'w-full');
        expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    });

    it('goes to the hub from Get started', async () => {
        stubSetup();
        const { router } = renderSetup();
        const user = await createAccount();
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: 'Continue' }));
        await user.click(await screen.findByRole('button', { name: 'Get started' }));

        await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    });

    it('keeps Print on the desktop page\'s codes', async () => {
        stubSetup();
        renderSetup(SetupPage);
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: /set up a new install/i }));
        await user.type(await screen.findByLabelText(/username/i), 'user-a');
        await user.type(screen.getByLabelText(/display name/i), 'User A');
        await user.type(screen.getByLabelText(/passkey label/i), 'Key A');
        await user.click(screen.getByRole('button', { name: /create account/i }));
        await screen.findByRole('heading', { name: 'Save your recovery codes' });

        expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
        expect(screen.getByRole('list', { name: 'Recovery codes' }).className).toMatch(/sm:grid-cols-2/);
    });
});
