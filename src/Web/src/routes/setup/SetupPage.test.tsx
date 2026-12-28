import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider,
} from '@tanstack/react-router';

import { SetupPage } from './SetupPage';
import { ApiError } from '@/lib/api';
import * as authModule from '@/lib/auth';
import type { SetupInfoResponse } from '@/lib/auth';
import { stubFetch } from '@/lib/annotations/fetchStub';

// Smoke tests for the setup ceremony page. Behaviour we lock down:
//
//   * /info fetches on mount; loading + error states render
//   * the form renders username + display name + passkey label
//   * setup asks nothing about ledgers (ADR-0088, as amended by ADR-0115
//     D2): no ledger picker, no Sample data fieldset, no Demo box, and
//     the request carries no Demo flag
//   * an ApiError from /complete surfaces its `.detail` in the alert
//   * a DOMException from the WebAuthn ceremony surfaces its message
//   * the button label transitions Create → Creating → Tap your
//     authenticator… as the ceremony lifecycle advances
//   * on success the page swaps to the RecoveryCodes view with the
//     codes the API returned

const TEST_TOKEN = 'test-bootstrap-token';

// /info validates the token and carries the restore part size (ADR-0101) —
// the one deployment value this pre-auth page cannot read anywhere else.
const DEFAULT_INFO: SetupInfoResponse = { restorePartSizeBytes: 49 * 1024 * 1024 };

function renderSetupRaw() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    });

    const root = createRootRoute();
    const setupRoute = createRoute({
        getParentRoute: () => root,
        path: '/setup/$token',
        component: SetupPage,
    });
    // Stub the ledger hub at `/` so the post-acknowledge navigation has a
    // valid destination in the router tree (ADR-0088 — was /welcome).
    const hubRoute = createRoute({
        getParentRoute: () => root,
        path: '/',
        component: () => <main>ledger hub</main>,
    });
    const router = createRouter({
        routeTree: root.addChildren([setupRoute, hubRoute]),
        history: createMemoryHistory({ initialEntries: [`/setup/${TEST_TOKEN}`] }),
        context: { queryClient },
    });

    return render(
        <QueryClientProvider client={queryClient}>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            <RouterProvider router={router as any} />
        </QueryClientProvider>,
    );
}

/**
 * Render and advance past the ADR-0061 Create-vs-Restore choice into the
 * create-account form, which is what most of these tests exercise. Use
 * {@link renderSetupRaw} for tests that assert the choice / error / restore
 * screens directly.
 */
async function renderSetup() {
    const result = renderSetupRaw();
    fireEvent.click(await screen.findByRole('button', { name: /set up a new install/i }));
    return result;
}

describe('SetupPage', () => {
    beforeEach(() => {
        // A restore accepted in one test is remembered for the browser session,
        // and the page rightly resumes it; each test starts with none.
        sessionStorage.clear();
        vi.restoreAllMocks();
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: vi.fn(async () => undefined) },
        });
        // Default: /info resolves (token valid). Individual tests override
        // this when they need the rejection path.
        vi.spyOn(authModule, 'fetchSetupInfo').mockResolvedValue(DEFAULT_INFO);
    });

    it('renders the form once /info resolves, with submit enabled by the defaults', async () => {
        await renderSetup();

        // Username/display-name/passkey-label all visible after /info.
        expect(await screen.findByLabelText(/username/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/display name/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/passkey label/i)).toBeInTheDocument();

        // ADR-0088: no ledger picker at all. A dropdown of empty placeholder
        // ledgers with one preselected would leave a fresh install owning a
        // ledger with nothing in it.
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

        // ADR-0115 D2: no ledger question either. The Demo is added from the hub, so
        // the form has no Sample data fieldset, no box and no ledger copy.
        expect(screen.queryByRole('group', { name: /sample data/i })).not.toBeInTheDocument();
        expect(screen.queryByText(/sample data/i)).not.toBeInTheDocument();
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
        expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/ledger/i)).not.toBeInTheDocument();

        // No fields filled yet — submit stays disabled.
        expect(
            screen.getByRole('button', { name: /create account/i }),
        ).toBeDisabled();
    });

    // ADR-0089: an email address is a perfectly good username. A client-only
    // ^[a-z0-9_-]{3,32}$ pattern that neither the API nor the invite form
    // enforces would refuse the first user what every invited user can register.
    it('accepts an email address as the username', async () => {
        await renderSetup();

        const user = userEvent.setup();
        await user.type(
            await screen.findByLabelText(/username/i),
            'user.a@example.com',
        );
        await user.type(screen.getByLabelText(/display name/i), 'User A');
        await user.type(screen.getByLabelText(/passkey label/i), 'Coffer Dev');

        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByLabelText(/username/i)).not.toHaveAttribute(
            'aria-invalid',
        );
        expect(
            screen.getByRole('button', { name: /create account/i }),
        ).toBeEnabled();
    });

    it('rejects a username containing a space, and says why', async () => {
        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'user a');

        // Whitespace is one of the few things still refused: invisible padding
        // and indistinguishable copy/paste variants are a real hazard for a
        // login identifier. Submit is disabled, so the reason must be visible —
        // an unexplained disabled button reads as a broken app.
        const error = await screen.findByRole('alert');
        expect(error).toHaveTextContent(/spaces or invisible control characters/i);
        expect(screen.getByLabelText(/username/i)).toHaveAttribute(
            'aria-invalid',
            'true',
        );
        expect(
            screen.getByRole('button', { name: /create account/i }),
        ).toBeDisabled();
    });

    it('clears the username error once the space is removed', async () => {
        await renderSetup();

        const user = userEvent.setup();
        const field = await screen.findByLabelText(/username/i);
        await user.type(field, 'user a');
        expect(await screen.findByRole('alert')).toBeInTheDocument();

        await user.clear(field);
        await user.type(field, 'user.a@example.com');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(field).not.toHaveAttribute('aria-invalid');
    });

    it('surfaces a setup-link error when /info rejects', async () => {
        vi.spyOn(authModule, 'fetchSetupInfo').mockRejectedValue(
            new ApiError(401, 'Invalid or expired bootstrap token.'),
        );

        renderSetupRaw();

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(/invalid or expired/i);
        // The form is absent in the error state.
        expect(screen.queryByLabelText(/username/i)).not.toBeInTheDocument();
    });

    it('keeps submit disabled until every field has valid content', async () => {
        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'alice');
        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        // Passkey label still empty — submit must stay disabled.
        expect(
            screen.getByRole('button', { name: /create account/i }),
        ).toBeDisabled();

        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        expect(
            screen.getByRole('button', { name: /create account/i }),
        ).toBeEnabled();
    });

    // Was: "marks the username invalid when it fails the regex", asserting that
    // `Alice` is rejected for containing uppercase. ADR-0089 makes that wrong
    // twice over — the charset is permissive, and case is folded in the database
    // by the username_ci collation rather than banned at the keyboard.
    it('accepts mixed case, since identity folds case in storage', async () => {
        await renderSetup();

        const user = userEvent.setup();
        const usernameInput = await screen.findByLabelText(/username/i);
        await user.type(usernameInput, 'Alice');
        expect(usernameInput).not.toHaveAttribute('aria-invalid');

        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        expect(
            screen.getByRole('button', { name: /create account/i }),
        ).toBeEnabled();
    });

    it('still enforces the minimum length', async () => {
        await renderSetup();

        const user = userEvent.setup();
        const usernameInput = await screen.findByLabelText(/username/i);
        await user.type(usernameInput, 'ab');
        expect(usernameInput).toHaveAttribute('aria-invalid', 'true');
        expect(await screen.findByRole('alert')).toHaveTextContent(/at least 3/i);

        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        expect(
            screen.getByRole('button', { name: /create account/i }),
        ).toBeDisabled();
    });

    it('surfaces the API error detail when the ceremony rejects', async () => {
        vi.spyOn(authModule, 'performSetup').mockRejectedValue(
            new ApiError(422, 'Username is already taken.', 'setup-username-taken'),
        );

        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'alice');
        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        await user.click(screen.getByRole('button', { name: /create account/i }));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Username is already taken.');
    });

    it('surfaces the DOMException message when the user cancels WebAuthn', async () => {
        vi.spyOn(authModule, 'performSetup').mockRejectedValue(
            new DOMException(
                'The operation either timed out or was not allowed.',
                'NotAllowedError',
            ),
        );

        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'alice');
        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        await user.click(screen.getByRole('button', { name: /create account/i }));

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(/timed out or was not allowed/);
    });

    it('flips the submit label to "Tap or insert your authenticator…" once /begin returns', async () => {
        // performSetup is called with onCeremonyStart; we invoke that
        // callback synchronously and then leave the promise pending so
        // the test can observe the in-ceremony label.
        let resolveSetup: (value: never) => void = () => {};
        const setupSpy = vi
            .spyOn(authModule, 'performSetup')
            .mockImplementation((input) => {
                input.onCeremonyStart?.();
                return new Promise<never>((resolve) => {
                    resolveSetup = resolve;
                });
            });

        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'alice');
        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        await user.click(screen.getByRole('button', { name: /create account/i }));

        await screen.findByRole('button', { name: /tap or insert your authenticator/i });
        expect(setupSpy).toHaveBeenCalledOnce();
        // Avoid leaving a dangling unresolved promise.
        resolveSetup(undefined as never);
    });

    it('shows recovery codes on success and gates Continue on acknowledgement', async () => {
        const codes = ['ABCD-1234', 'EFGH-5678'];
        vi.spyOn(authModule, 'performSetup').mockResolvedValue({
            userId: '00000000-0000-0000-0000-000000000010',
            username: 'alice',
            sessionId: '00000000-0000-0000-0000-000000000020',
            sessionExpiresAt: '2026-06-10T00:00:00Z',
            masterKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            recoveryCodes: codes,
        });

        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'alice');
        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        await user.click(screen.getByRole('button', { name: /create account/i }));

        // The form is gone, replaced by the codes panel.
        expect(await screen.findByText(/save your recovery codes/i)).toBeInTheDocument();
        for (const code of codes) {
            expect(screen.getByText(code)).toBeInTheDocument();
        }

        // The success header names the user, and no ledger: setup created none.
        expect(screen.getByText(/signed in as/i)).toHaveTextContent('Signed in as alice.');
        expect(screen.queryByText(/seeded/i)).not.toBeInTheDocument();

        // Continue is initially disabled until the user ticks the
        // acknowledgement checkbox.
        const continueButton = screen.getByRole('button', { name: /continue/i });
        expect(continueButton).toBeDisabled();

        await user.click(screen.getByRole('checkbox'));
        expect(continueButton).toBeEnabled();
    });

    it('lands on the welcome screen after the recovery codes (ADR-0095)', async () => {
        // Setup gates on the codes alone. The master key follows on the welcome
        // screen — without it a first-time operator would have a key they had never
        // seen, in a server-side location they had no reason to look at, but it is not
        // a secret worth blocking the hub on.
        const masterKey = 'Zm9vYmFyYmF6cXV1eGZvb2JhcmJhenF1dXhmb28xMjM=';
        vi.spyOn(authModule, 'performSetup').mockResolvedValue({
            userId: '00000000-0000-0000-0000-000000000010',
            username: 'alice',
            sessionId: '00000000-0000-0000-0000-000000000020',
            sessionExpiresAt: '2026-06-10T00:00:00Z',
            masterKeyBase64: masterKey,
            recoveryCodes: ['ABCD-1234'],
        });

        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'alice');
        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        await user.click(screen.getByRole('button', { name: /create account/i }));

        // Recovery codes first — the more severe secret, and the one-time one. The
        // master key must not be on screen competing for attention yet.
        expect(await screen.findByText(/save your recovery codes/i)).toBeInTheDocument();
        expect(screen.queryByText(masterKey)).not.toBeInTheDocument();

        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: /continue/i }));

        // Then the welcome screen: the key, the backups advice, and no second gate.
        expect(await screen.findByText(/you're set up/i)).toBeInTheDocument();
        expect(screen.getByText(masterKey)).toBeInTheDocument();
        expect(screen.getByText(/then set up backups/i)).toBeInTheDocument();
        // Says plainly that it can be seen again — a false "last chance" is the kind
        // of warning operators learn to ignore.
        expect(screen.getByText(/not a last chance/i)).toBeInTheDocument();
        // No acknowledgement to tick, and nothing disabled behind one.
        expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /get started/i })).toBeEnabled();
    });

    it('sends the user, display name and passkey label, and no Demo flag', async () => {
        const setupSpy = vi.spyOn(authModule, 'performSetup').mockResolvedValue({
            userId: '00000000-0000-0000-0000-000000000010',
            username: 'alice',
            sessionId: '00000000-0000-0000-0000-000000000020',
            sessionExpiresAt: '2026-06-10T00:00:00Z',
            masterKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            recoveryCodes: ['ABCD-1234'],
        });

        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'alice');
        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        await user.click(screen.getByRole('button', { name: /create account/i }));

        await waitFor(() => {
            expect(setupSpy).toHaveBeenCalled();
        });
        const sent = setupSpy.mock.calls[0]![0];
        expect(sent).toMatchObject({ token: TEST_TOKEN, username: 'alice', displayName: 'Alice', credentialNickname: 'MacBook' });
        expect(sent).not.toHaveProperty('includeDemo');
    });

    it('tells the user what is next: create, a Demo or an import, from the hub', async () => {
        vi.spyOn(authModule, 'performSetup').mockResolvedValue({
            userId: '00000000-0000-0000-0000-000000000010',
            username: 'alice',
            sessionId: '00000000-0000-0000-0000-000000000020',
            sessionExpiresAt: '2026-06-10T00:00:00Z',
            masterKeyBase64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            recoveryCodes: ['ABCD-1234'],
        });

        await renderSetup();

        const user = userEvent.setup();
        await user.type(await screen.findByLabelText(/username/i), 'alice');
        await user.type(screen.getByLabelText(/display name/i), 'Alice');
        await user.type(screen.getByLabelText(/passkey label/i), 'MacBook');
        await user.click(screen.getByRole('button', { name: /create account/i }));

        // Zero ledgers is the normal path now, so the flow must point somewhere rather
        // than naming a ledger that doesn't exist. That guidance moved from the header
        // to the welcome screen (ADR-0095), where it sits with the other next steps
        // instead of competing with the recovery codes.
        expect(await screen.findByText(/save your recovery codes/i)).toBeInTheDocument();
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: /continue/i }));

        expect(await screen.findByText(/add your first ledger/i)).toBeInTheDocument();
        expect(screen.getByText(/add a Demo ledger to look around first/i)).toBeInTheDocument();
        expect(screen.getByText(/import a Moneydance export/i)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Get started' }));
        expect(await screen.findByText('ledger hub')).toBeInTheDocument();
    });

    // --- Create-vs-Restore choice (ADR-0061) ---------------------------

    it('offers both create and restore on the choice screen', async () => {
        renderSetupRaw();

        expect(
            await screen.findByRole('button', { name: /set up a new install/i }),
        ).toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: /restore from a backup/i }),
        ).toBeInTheDocument();
        // The create form is not shown until a choice is made.
        expect(screen.queryByLabelText(/username/i)).not.toBeInTheDocument();
    });

    it('shows the restore upload form when restore is chosen', async () => {
        renderSetupRaw();

        const user = userEvent.setup();
        await user.click(
            await screen.findByRole('button', { name: /restore from a backup/i }),
        );

        expect(await screen.findByLabelText(/backup file/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/passphrase/i)).toBeInTheDocument();
        // Restore stays disabled until a file + passphrase are supplied.
        expect(screen.getByRole('button', { name: /^restore$/i })).toBeDisabled();
    });

    it('hands off to the restarting screen after a successful restore upload', async () => {
        const restoreSpy = vi
            .spyOn(authModule, 'restoreFromBackup')
            .mockResolvedValue({ attemptId: 'attempt-1' });
        // Keep the post-restore poll from running (it would hit the network).
        const outcomeSpy = vi
            .spyOn(authModule, 'waitForRestoreOutcome')
            .mockImplementation(() => new Promise(() => {}));

        renderSetupRaw();

        const user = userEvent.setup();
        await user.click(
            await screen.findByRole('button', { name: /restore from a backup/i }),
        );

        const file = new File(['ciphertext'], 'dr.cofferbak', {
            type: 'application/octet-stream',
        });
        await user.upload(screen.getByLabelText(/backup file/i), file);
        await user.type(screen.getByLabelText(/passphrase/i), 'correct horse');
        await user.click(screen.getByRole('button', { name: /^restore$/i }));

        await waitFor(() => {
            // No source key pasted: sent as empty, and the client leaves it off the form.
            expect(restoreSpy).toHaveBeenCalledWith(TEST_TOKEN, file, 'correct horse', '');
        });
        expect(await screen.findByText(/restoring/i)).toBeInTheDocument();
        expect(outcomeSpy).toHaveBeenCalledWith('attempt-1');
    });

    it('sends the source install\u2019s master key when one is pasted', async () => {
        // FU-074: the disaster-recovery restore needs the lost install's key, or every
        // sealed secret (feeds, the stored passphrase, Drive) is cleared on the first boot.
        const restoreSpy = vi
            .spyOn(authModule, 'restoreFromBackup')
            .mockResolvedValue({ attemptId: 'attempt-1' });
        vi.spyOn(authModule, 'waitForRestoreOutcome').mockImplementation(() => new Promise(() => {}));

        renderSetupRaw();

        const user = userEvent.setup();
        await user.click(
            await screen.findByRole('button', { name: /restore from a backup/i }),
        );
        const file = new File(['ciphertext'], 'dr.cofferbak', {
            type: 'application/octet-stream',
        });
        await user.upload(screen.getByLabelText(/backup file/i), file);
        await user.type(screen.getByLabelText(/^passphrase$/i), 'correct horse');
        const key = 'q83vEjRWeJq8zN7wEjRWeJq8zN7wEjRWeJq8zN7wEjQ=';
        await user.type(screen.getByLabelText(/source install.s master key/i), key);
        await user.click(screen.getByRole('button', { name: /^restore$/i }));

        await waitFor(() => {
            expect(restoreSpy).toHaveBeenCalledWith(TEST_TOKEN, file, 'correct horse', key);
        });
    });

    it('reports a failed restore as failed, never sending you to sign in', async () => {
        vi.spyOn(authModule, 'restoreFromBackup').mockResolvedValue({ attemptId: 'attempt-1' });
        vi.spyOn(authModule, 'waitForRestoreOutcome').mockResolvedValue({
            outcome: 'failed',
            finishedAtUtc: '2026-10-09T17:50:46Z',
            previousDatabase: null,
            error: 'pg_restore failed (exit 1): could not read archive',
        });

        renderSetupRaw();

        const user = userEvent.setup();
        await user.click(
            await screen.findByRole('button', { name: /restore from a backup/i }),
        );
        const file = new File(['ciphertext'], 'dr.cofferbak', {
            type: 'application/octet-stream',
        });
        await user.upload(screen.getByLabelText(/backup file/i), file);
        await user.type(screen.getByLabelText(/passphrase/i), 'correct horse');
        await user.click(screen.getByRole('button', { name: /^restore$/i }));

        expect(await screen.findByText(/restore failed — nothing was changed/i)).toBeInTheDocument();
        expect(screen.getByText(/could not read archive/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /go to sign in/i })).not.toBeInTheDocument();
    });

    it('tells a reader whose restore outlasted the wait to reload Coffer, not "this page"', async () => {
        // An installed app has no reload button to find, so the instruction names the app.
        // Mocked at `fetch`: the restore is accepted, then the server never answers the
        // outcome probe (it is down while it restores), until the client gives up waiting.
        vi.restoreAllMocks();
        const stub = stubFetch()
            .on('GET', /\/api\/auth\/setup\/[^/]+\/info$/, DEFAULT_INFO)
            .on('POST', /\/api\/auth\/setup\/[^/]+\/restore$/, { attemptId: 'attempt-1' })
            .on('GET', /\/api\/restore-outcome\/attempt-1$/, () => {
                throw new TypeError('Failed to fetch');
            });
        try {
            renderSetupRaw();

            fireEvent.click(await screen.findByRole('button', { name: /restore from a backup/i }));
            const file = new File(['ciphertext'], 'dr.cofferbak', { type: 'application/octet-stream' });
            fireEvent.change(await screen.findByLabelText(/backup file/i), { target: { files: [file] } });
            fireEvent.change(screen.getByLabelText(/passphrase/i), { target: { value: 'correct horse' } });

            // Timers go fake only now, so the client's wait (30 minutes of 2-second probes)
            // runs on the fake clock and the rest of the test keeps the real one.
            vi.useFakeTimers();
            fireEvent.click(screen.getByRole('button', { name: /^restore$/i }));
            await vi.advanceTimersByTimeAsync(1_900_000);
            vi.useRealTimers();

            expect(await screen.findByText(/taking longer than expected/i)).toHaveTextContent(
                'It may still be running — reload Coffer in a moment.',
            );
            expect(stub.callsTo('POST', /\/restore$/)).toHaveLength(1);
        } finally {
            vi.useRealTimers();
            vi.unstubAllGlobals();
        }
    });

    it('says what an applied restore reset before sending you to sign in', async () => {
        // A restore signs everyone out and revokes every way in granted before it (FU-076).
        vi.spyOn(authModule, 'restoreFromBackup').mockResolvedValue({ attemptId: 'attempt-1' });
        vi.spyOn(authModule, 'waitForRestoreOutcome').mockResolvedValue({
            outcome: 'applied',
            finishedAtUtc: '2026-10-17T12:00:00Z',
            previousDatabase: null,
            error: null,
        });

        renderSetupRaw();

        const user = userEvent.setup();
        await user.click(
            await screen.findByRole('button', { name: /restore from a backup/i }),
        );
        const file = new File(['ciphertext'], 'dr.cofferbak', {
            type: 'application/octet-stream',
        });
        await user.upload(screen.getByLabelText(/backup file/i), file);
        await user.type(screen.getByLabelText(/passphrase/i), 'correct horse');
        await user.click(screen.getByRole('button', { name: /^restore$/i }));

        expect(await screen.findByRole('button', { name: /go to sign in/i })).toBeInTheDocument();
        expect(screen.getByText(/signed everyone out/i)).toBeInTheDocument();
        expect(screen.getByText(/AI connectors have to be connected again/i)).toBeInTheDocument();
    });
});
