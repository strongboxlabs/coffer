import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

import { problem } from '@/lib/annotations/fetchStub';
import * as authModule from '@/lib/auth';
import { DESKTOP, HANDSET } from '@/lib/layoutModeTestKit';

import { stubAccount } from './routes/account/phone/accountSecurityTestKit';
import { emptyReport } from './routes/ledgers/home/homeTestFixtures';
import { LEDGER, OWNER, serve as serveReports } from './routes/ledgers/reports/phone/frameTestKit';
import { READER, here, installFlowsHarness, renderApp, serveShell } from './router.phoneFlowsTestKit';

// The sign-in and account flows through the app's own router (ADR-0135): a lapse that returns to the
// page it left, a recovery-code sign-in that lands on Account security, and the OAuth consent page.
// Each flow also runs on a desktop window to prove the desktop drawing is unchanged. Mocked at `fetch`;
// the passkey ceremony is the one seam replaced; every name is synthetic. No money is written.

installFlowsHarness();

const typeInto = async (
    user: ReturnType<typeof renderApp>['user'], label: string, text: string,
) => user.type(await screen.findByLabelText(label), text);

describe('a lapse on a report returns to it with its search', () => {
    const REPORT = `/ledgers/${LEDGER}/reports/view`;
    const SPEC = 'measure=Spending&groupBy=Category&bucket=Quarter&dateMode=Sliding&windowCount=1&windowUnit=Year&windowAlign=true';

    /** A server that answers 401 for the session until the ceremony has run. */
    function serveLapsed() {
        let signedIn = false;
        const stub = serveReports({})
            .on('GET', /\/reports\/summary$/, emptyReport())
            .on('GET', /^\/api\/auth\/me$/, () => (signedIn ? OWNER : problem(401, 'Not signed in.')));
        vi.spyOn(authModule, 'performLogin').mockImplementation(async () => {
            signedIn = true;
            return undefined as never;
        });
        return stub;
    }

    it('on a handset: sign-in follows `next` back to the report, the search parsed, drawn as the phone report', async () => {
        serveLapsed();
        const { router, user } = renderApp(`${REPORT}?${SPEC}`, HANDSET);
        await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
        expect(router.state.location.search).toEqual({ next: `${REPORT}?${SPEC}` });

        await typeInto(user, 'Username', 'owner');
        await user.click(screen.getByRole('button', { name: /sign in/i }));

        await waitFor(() => expect(router.state.location.pathname).toBe(REPORT));
        expect(router.state.location.search).toMatchObject({
            measure: 'Spending', groupBy: 'Category', bucket: 'Quarter', dateMode: 'Sliding',
            windowCount: 1, windowUnit: 'Year', windowAlign: true,
        });
        expect(await screen.findByRole('heading', { level: 1, name: 'Income and Expenses' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    });

    it('on a desktop window: the same sign-in returns to the report, drawn as the desktop report', async () => {
        serveLapsed();
        const { router, user } = renderApp(`${REPORT}?${SPEC}`, DESKTOP);
        await waitFor(() => expect(router.state.location.pathname).toBe('/login'));

        await typeInto(user, 'Username', 'owner');
        await user.click(screen.getByRole('button', { name: /sign in/i }));

        await waitFor(() => expect(router.state.location.pathname).toBe(REPORT));
        expect(router.state.location.search).toMatchObject({ measure: 'Spending', bucket: 'Quarter', windowCount: 1 });
        expect(await screen.findByRole('heading', { level: 1, name: 'Income and Expenses' })).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: 'Export' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    });
});

describe('Account security after a recovery-code sign-in', () => {
    /** A server for the recovery page, the session that begins once its ceremony has run, and the page's reads. */
    function serveRecovery() {
        let signedIn = false;
        const stub = serveShell(stubAccount(), { who: READER })
            .on('GET', /^\/api\/ledgers$/, [])
            .on('GET', /^\/api\/auth\/me$/, () => (signedIn ? READER : problem(401, 'Not signed in.')));
        const ceremony = vi.spyOn(authModule, 'performRecoveryLogin').mockImplementation(async () => {
            signedIn = true;
            return undefined as never;
        });
        return { stub, ceremony };
    }

    it('on a handset: signing in with a recovery code lands on the phone page with the re-key banner', async () => {
        const { ceremony } = serveRecovery();
        const { router, user } = renderApp('/login/recovery', HANDSET);

        await typeInto(user, 'Username', 'user-a');
        await typeInto(user, 'Recovery code', 'SYNTH-CODE-0001');
        await user.click(screen.getByRole('button', { name: 'Sign in' }));

        await waitFor(() => expect(here(router)).toBe('/account/security?recovered=true'));
        expect(ceremony).toHaveBeenCalledWith('user-a', 'SYNTH-CODE-0001');
        expect(await screen.findByRole('region', { name: 'Security' })).toBeInTheDocument();
        expect(await screen.findByRole('status')).toHaveTextContent('You signed in with a recovery code.');
        expect(screen.queryByRole('heading', { level: 1, name: 'Security' })).not.toBeNull();
    });

    it('on a desktop window: the same sign-in lands on the desktop page with the same banner', async () => {
        serveRecovery();
        const { router, user } = renderApp('/login/recovery', DESKTOP);

        await typeInto(user, 'Username', 'user-a');
        await typeInto(user, 'Recovery code', 'SYNTH-CODE-0001');
        await user.click(screen.getByRole('button', { name: 'Sign in' }));

        await waitFor(() => expect(here(router)).toBe('/account/security?recovered=true'));
        expect(await screen.findByRole('status')).toHaveTextContent('You signed in with a recovery code.');
        expect(screen.queryByRole('region', { name: 'Security' })).toBeNull();
        expect(await screen.findByRole('heading', { level: 1, name: 'Security' })).toBeInTheDocument();
    });

    it.each([
        ['a handset', HANDSET],
        ['a desktop window', DESKTOP],
    ])('on %s: an address with no value for `recovered` draws no banner, as the route\'s rule pins', async (_name, device) => {
        serveShell(stubAccount(), { who: READER }).on('GET', /^\/api\/ledgers$/, []);
        renderApp('/account/security?recovered', device);

        // Anchor: the page has settled (its passkeys are listed) before the absence is read.
        expect(await screen.findByText('Phone A')).toBeInTheDocument();
        expect(screen.queryByRole('status')).toBeNull();
    });
});

describe('the OAuth consent page', () => {
    const TICKET = 'ticket-a';
    const CONSENT = `/oauth/consent?client_id=client-a&scope=coffer.read&state=s-1&consent_ticket=${TICKET}`;

    function serveConsent() {
        return serveShell(stubAccount(), { who: READER })
            .on('GET', /^\/api\/ledgers$/, [])
            .on('GET', /^\/api\/oauth\/consent\/ticket-a$/, {
                clientId: 'client-a',
                clientName: 'Client A',
                redirectUri: 'https://client-a.example.net/cb',
                redirectHost: 'client-a.example.net',
                scopes: ['coffer.read'],
            });
    }

    /** The fields of the form a decision posts back to the authorization endpoint. */
    function postedForm(): Record<string, string> {
        const form = document.body.querySelector('form[action="/oauth/authorize"]') as HTMLFormElement | null;
        expect(form, 'a decision builds the form').not.toBeNull();
        expect(form!.method).toBe('post');
        return Object.fromEntries(
            Array.from(form!.querySelectorAll('input')).map((i) => [i.name, i.value]),
        );
    }

    it.each([
        ['a handset', HANDSET, 'flex-col'],
        ['a desktop window', DESKTOP, 'justify-between'],
    ])('on %s: the card shows what the server registered, and Allow posts the request back with its ticket', async (_name, device, rowClass) => {
        serveConsent();
        const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
        const { router, user } = renderApp(CONSENT, device);

        expect(await screen.findByText(/Connect Client A to Coffer\?/)).toBeInTheDocument();
        expect(here(router)).toBe(CONSENT);
        // The layout is told apart by the card's own rows.
        expect((await screen.findByText('Client ID')).parentElement).toHaveClass(rowClass);

        await user.click(screen.getByRole('button', { name: 'Allow' }));

        expect(submit).toHaveBeenCalledTimes(1);
        expect(postedForm()).toEqual({
            client_id: 'client-a', scope: 'coffer.read', state: 's-1', consent_ticket: TICKET, decision: 'allow',
        });
    });

    it.each([
        ['a handset', HANDSET],
        ['a desktop window', DESKTOP],
    ])('on %s: a lapse on the consent address returns to it with its whole query, and the ticket still reads', async (_name, device) => {
        let signedIn = false;
        serveConsent().on('GET', /^\/api\/auth\/me$/, () => (signedIn ? READER : problem(401, 'Not signed in.')));
        vi.spyOn(authModule, 'performLogin').mockImplementation(async () => {
            signedIn = true;
            return undefined as never;
        });
        const { router, user } = renderApp(CONSENT, device);
        await waitFor(() => expect(router.state.location.pathname).toBe('/login'));

        await typeInto(user, 'Username', 'user-a');
        await user.click(screen.getByRole('button', { name: /sign in/i }));

        await waitFor(() => expect(router.state.location.pathname).toBe('/oauth/consent'));
        expect(await screen.findByText(/Connect Client A to Coffer\?/)).toBeInTheDocument();
        expect(new URLSearchParams(window.location.search).getAll('consent_ticket')).toEqual([TICKET]);
        expect(new URLSearchParams(window.location.search).get('client_id')).toBe('client-a');
    });
});
