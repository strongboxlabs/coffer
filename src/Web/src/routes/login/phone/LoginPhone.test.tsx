import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ApiError } from '@/lib/api';
import * as authModule from '@/lib/auth';

import { expectPhoneFrame, renderPublicPage, resetLayoutPreference } from '../../publicPhoneTestKit';
import { LoginPage } from '../LoginPage';
import { RecoveryLoginPage } from '../RecoveryLoginPage';
import { LoginPhone } from './LoginPhone';
import { RecoveryLoginPhone } from './RecoveryLoginPhone';

/**
 * The sign-in cards on a phone (ADR-0135): the desktop's own cards inside the public phone frame,
 * drawn at touch size (48px field and button, 13px notes, the links a 44px target at 13px), with
 * the desktop page unchanged. Every name is synthetic.
 */

beforeEach(() => {
    vi.restoreAllMocks();
});
afterEach(resetLayoutPreference);

describe('sign-in on the phone', () => {
    it('draws the card in the phone frame at touch size', async () => {
        renderPublicPage({ path: '/login', component: LoginPhone });
        const username = await screen.findByLabelText('Username');

        expectPhoneFrame();
        expect(username).toHaveClass('h-control-48px', 'text-base');
        expect(username).not.toHaveClass('h-control-40px');
        const signIn = screen.getByRole('button', { name: 'Sign in' });
        expect(signIn).toHaveClass('h-control-48px', 'w-full');
        // The header's sentence is a 13px note, not the desktop's 14px.
        const sentence = screen.getByText('Authenticate with your registered passkey.');
        expect(sentence).toHaveClass('text-[0.8125rem]');
        expect(sentence).not.toHaveClass('text-sm');
    });

    it('offers the recovery code as a 44px link at 13px that wraps rather than cuts', async () => {
        renderPublicPage({ path: '/login', component: LoginPhone });
        await screen.findByLabelText('Username');

        const link = screen.getByRole('button', { name: "Can't use your passkey? Use a recovery code" });
        expect(link).toHaveClass('min-h-control-44px', 'text-[0.8125rem]', 'whitespace-normal');
        expect(link).not.toHaveClass('text-[0.6875rem]', 'whitespace-nowrap');
    });

    it('draws a refusal in the desktop\'s words, in the alert', async () => {
        vi.spyOn(authModule, 'performLogin').mockRejectedValue(new ApiError(401, 'Authentication failed.'));
        renderPublicPage({ path: '/login', component: LoginPhone });
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-a');
        await user.click(screen.getByRole('button', { name: 'Sign in' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Authentication failed.');
        expect(screen.getByLabelText('Username')).toHaveValue('user-a');
    });

    it('stays the desktop\'s drawing on the desktop page: a 40px button and the 11px link', async () => {
        renderPublicPage({ path: '/login', component: LoginPage });
        await screen.findByLabelText('Username');

        expect(screen.getByRole('button', { name: 'Sign in' })).toHaveClass('h-control-40px');
        const link = screen.getByRole('button', { name: "Can't use your passkey? Use a recovery code" });
        expect(link).toHaveClass('text-[0.6875rem]');
        expect(link).not.toHaveClass('min-h-control-44px');
        expect(screen.getByRole('main')).toHaveClass('justify-center');
    });
});

describe('recovery-code sign-in on the phone', () => {
    it('draws both fields and the button at touch size, the code in mono', async () => {
        renderPublicPage({ path: '/login/recovery', component: RecoveryLoginPhone });
        const code = await screen.findByLabelText('Recovery code');

        expectPhoneFrame();
        expect(code).toHaveClass('h-control-48px', 'text-base', 'font-mono');
        expect(code).toHaveAttribute('autocomplete', 'one-time-code');
        expect(code).toHaveAttribute('placeholder', 'ABCDE-FGHJK');
        expect(screen.getByLabelText('Username')).toHaveClass('h-control-48px');
        expect(screen.getByRole('button', { name: 'Sign in' })).toHaveClass('h-control-48px', 'w-full');
    });

    it('keeps Sign in unavailable until both fields hold text', async () => {
        renderPublicPage({ path: '/login/recovery', component: RecoveryLoginPhone });
        const user = userEvent.setup();
        await user.type(await screen.findByLabelText('Username'), 'user-a');
        expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();

        await user.type(screen.getByLabelText('Recovery code'), 'ABCDE-FGHJK');
        expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    });

    it('offers the way back as a 44px link at 13px', async () => {
        renderPublicPage({ path: '/login/recovery', component: RecoveryLoginPhone });
        await screen.findByLabelText('Recovery code');

        const back = screen.getByRole('button', { name: '← Back to passkey sign-in' });
        expect(back).toHaveClass('min-h-control-44px', 'text-[0.8125rem]');
        expect(within(screen.getByRole('main')).getAllByRole('button')).toHaveLength(2);
    });

    it('stays the desktop\'s drawing on the desktop page', async () => {
        renderPublicPage({ path: '/login/recovery', component: RecoveryLoginPage });
        await screen.findByLabelText('Recovery code');

        expect(screen.getByLabelText('Recovery code')).toHaveClass('h-control-40px');
        expect(screen.getByRole('button', { name: '← Back to passkey sign-in' })).toHaveClass('text-[0.6875rem]');
    });
});
