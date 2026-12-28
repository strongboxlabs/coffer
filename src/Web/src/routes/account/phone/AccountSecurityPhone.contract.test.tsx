import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

import { STEP_UP_HEADER } from '@/lib/api/stepUp';
import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import {
    GRANT_A, NEW_CODES, NEW_TOKEN, PASSKEY_A, PASSKEY_B, SESSION_HERE, SESSION_OTHER,
    renderDesktopAccount, renderPhoneAccount, stubAccount, wireAddPasskey, type AccountRoutes,
} from './accountSecurityTestKit';

// The phone page writes what the desktop page writes, byte for byte at the wire (ADR-0135: the phone writes what the desktop writes). Each case
// runs one write through the desktop page, then the same write through the phone page over fresh stubs,
// and compares every non-read request: method, path, body, and whether it carried the step-up assertion.
// Both must have sent something, so an action that never reached the wire cannot pass as "equal". No
// money is written by this page. Every value here is synthetic.

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
    startRegistration: vi.fn(async () => ({ id: 'cred-2', rawId: 'cred-2', type: 'public-key', response: {} })),
}));

type Layout = 'desktop' | 'phone';
type Writes = { method: string; path: string; body: unknown; stepUp: boolean }[];

function writesOf(stub: FetchStub): Writes {
    return stub.calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({ method: c.method, path: c.path, body: c.body, stepUp: c.headers.has(STEP_UP_HEADER) }));
}

const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });

type User = ReturnType<typeof userEvent.setup>;

interface Scenario {
    name: string;
    routes?: AccountRoutes;
    /** Extra routes for the write itself. */
    wire?: (stub: FetchStub) => void;
    /** Waits for the write to have been sent. */
    sent: (stub: FetchStub) => boolean;
    act: (layout: Layout, user: User) => Promise<void>;
}

/** The card or row holding a text, per layout. */
const rowOf = (text: string) => screen.getAllByText(text)[0]!.closest('li')!;

async function openActions(name: string, user: User) {
    await user.click(screen.getByRole('button', { name: `Actions for ${name}` }));
    return within(await screen.findByRole('dialog', { name }));
}

async function confirm(title: string, button: string, user: User) {
    const dialog = within(await screen.findByRole('dialog', { name: title }));
    await user.click(dialog.getByRole('button', { name: button }));
}

async function addPasskey(layout: Layout, user: User, nickname: string) {
    if (layout === 'desktop') {
        await user.type(screen.getByLabelText('Add a passkey'), nickname);
        await user.click(screen.getByRole('button', { name: 'Add' }));
    } else {
        await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Add a passkey' }));
        await user.type(sheet.getByLabelText('Nickname'), nickname);
        await user.click(sheet.getByRole('button', { name: 'Add' }));
    }
}

async function generateToken(user: User, name: string) {
    await user.type(screen.getByLabelText('Generate a token'), name);
    await user.click(screen.getByRole('button', { name: 'Generate' }));
}

/** Rename through the desktop's inline form, or the phone's sheet. */
async function rename(layout: Layout, user: User, shown: string, text: string | null) {
    // The desktop swaps the name for its form, so the row is found before it is opened.
    const row = rowOf(shown);
    await user.click(within(row).getByRole('button', { name: 'Rename' }));
    const scope = layout === 'desktop' ? within(row) : within(await screen.findByRole('dialog', { name: 'Rename' }));
    const field = scope.getByRole('textbox');
    await user.clear(field);
    if (text !== null) await user.type(field, text);
    await user.click(scope.getByRole('button', { name: 'Save' }));
}

const SCENARIOS: Scenario[] = [
    {
        name: 'Add a passkey (nickname trimmed, begin untapped)',
        wire: wireAddPasskey,
        sent: (stub) => stub.callsTo('POST', /register\/complete$/).length > 0,
        act: (layout, user) => addPasskey(layout, user, '  Second key  '),
    },
    {
        name: 'Add a passkey when the server asks for a tap first (begin untapped, then tapped)',
        wire: (stub) => {
            let asked = false;
            wireAddPasskey(stub);
            stub.on('POST', /^\/api\/auth\/register\/begin$/, () => {
                if (!asked) {
                    asked = true;
                    return problem(403, 'A fresh tap is needed.', 'step-up-required');
                }
                return {
                    challengeId: 'challenge-2',
                    options: { challenge: 'Y2hhbGxlbmdl', rp: { name: 'Coffer' }, user: { id: 'dQ', name: 'user', displayName: 'User' }, pubKeyCredParams: [] },
                };
            });
        },
        sent: (stub) => stub.callsTo('POST', /register\/complete$/).length > 0,
        act: (layout, user) => addPasskey(layout, user, 'Second key'),
    },
    {
        name: 'Remove a passkey (with its step-up)',
        wire: (stub) => stub.on('DELETE', /^\/api\/auth\/credentials\/c1$/, undefined),
        sent: (stub) => stub.callsTo('DELETE', /credentials\/c1$/).length > 0,
        act: async (layout, user) => {
            if (layout === 'desktop') {
                await user.click(within(rowOf(PASSKEY_A.nickname)).getByRole('button', { name: 'Remove' }));
            } else {
                await user.click((await openActions(PASSKEY_A.nickname, user)).getByRole('button', { name: 'Remove' }));
            }
            await confirm('Remove this passkey?', 'Remove', user);
        },
    },
    {
        name: 'Remove the only passkey while recovery codes remain (with its step-up)',
        routes: { credentials: [PASSKEY_A], remaining: 8 },
        wire: (stub) => stub.on('DELETE', /^\/api\/auth\/credentials\/c1$/, undefined),
        sent: (stub) => stub.callsTo('DELETE', /credentials\/c1$/).length > 0,
        act: async (layout, user) => {
            if (layout === 'desktop') {
                await user.click(within(rowOf(PASSKEY_A.nickname)).getByRole('button', { name: 'Remove' }));
            } else {
                await user.click((await openActions(PASSKEY_A.nickname, user)).getByRole('button', { name: 'Remove' }));
            }
            await confirm('Remove this passkey?', 'Remove', user);
        },
    },
    {
        name: 'Regenerate the recovery codes (with its step-up)',
        wire: (stub) => stub.on('POST', /^\/api\/auth\/recovery-codes\/regenerate$/, { recoveryCodes: NEW_CODES }),
        sent: (stub) => stub.callsTo('POST', /regenerate$/).length > 0,
        act: async (_layout, user) => {
            await user.click(screen.getByRole('button', { name: 'Regenerate codes' }));
            await confirm('Regenerate recovery codes?', 'Regenerate', user);
        },
    },
    {
        name: 'Sign out one session',
        wire: (stub) => stub.on('DELETE', /^\/api\/auth\/sessions\/s-other$/, undefined),
        sent: (stub) => stub.callsTo('DELETE', /sessions\/s-other$/).length > 0,
        act: async (_layout, user) => {
            await user.click(within(rowOf('Safari on iOS')).getByRole('button', { name: 'Sign out' }));
        },
    },
    {
        name: 'Sign out the other sessions',
        wire: (stub) => stub.on('POST', /^\/api\/auth\/sessions\/sign-out-others$/, { sessionsEnded: 1 }),
        sent: (stub) => stub.callsTo('POST', /sign-out-others$/).length > 0,
        act: async (_layout, user) => {
            await user.click(screen.getByRole('button', { name: 'Sign out other sessions' }));
        },
    },
    {
        name: 'Generate a token (name trimmed, with its step-up)',
        wire: (stub) => stub.on('POST', /^\/api\/account\/mcp-tokens$/, {
            id: 't9', name: 'Token B', scopes: 'coffer.read', expiresAt: null, token: NEW_TOKEN,
        }),
        sent: (stub) => stub.callsTo('POST', /mcp-tokens$/).length > 0,
        act: async (_layout, user) => generateToken(user, '  Token B  '),
    },
    {
        name: 'Rename a token (name trimmed)',
        wire: (stub) => stub.on('PATCH', /^\/api\/account\/mcp-tokens\/t1$/, undefined),
        sent: (stub) => stub.callsTo('PATCH', /mcp-tokens\/t1$/).length > 0,
        act: (layout, user) => rename(layout, user, 'Token A', '  Laptop  '),
    },
    {
        name: 'Revoke a token',
        wire: (stub) => stub.on('DELETE', /^\/api\/account\/mcp-tokens\/t1$/, undefined),
        sent: (stub) => stub.callsTo('DELETE', /mcp-tokens\/t1$/).length > 0,
        act: async (_layout, user) => {
            await user.click(within(rowOf('Token A')).getByRole('button', { name: 'Revoke' }));
            await confirm('Revoke this token?', 'Revoke', user);
        },
    },
    {
        name: 'Rename an app',
        wire: (stub) => stub.on('PATCH', /^\/api\/account\/oauth-grants\/g1$/, undefined),
        sent: (stub) => stub.callsTo('PATCH', /oauth-grants\/g1$/).length > 0,
        act: (layout, user) => rename(layout, user, GRANT_A.appName, 'Phone'),
    },
    {
        name: 'Clear an app\'s name (saved blank)',
        routes: { grants: [{ ...GRANT_A, label: 'Laptop' }] },
        wire: (stub) => stub.on('PATCH', /^\/api\/account\/oauth-grants\/g1$/, undefined),
        sent: (stub) => stub.callsTo('PATCH', /oauth-grants\/g1$/).length > 0,
        act: (layout, user) => rename(layout, user, 'Laptop', null),
    },
    {
        name: 'Revoke an app',
        wire: (stub) => stub.on('DELETE', /^\/api\/account\/oauth-grants\/g1$/, undefined),
        sent: (stub) => stub.callsTo('DELETE', /oauth-grants\/g1$/).length > 0,
        act: async (_layout, user) => {
            await user.click(within(rowOf(GRANT_A.appName)).getByRole('button', { name: 'Revoke' }));
            await confirm('Revoke this app?', 'Revoke', user);
        },
    },
];

async function runOn(layout: Layout, scenario: Scenario): Promise<Writes> {
    const stub = stubAccount({ sessions: [SESSION_HERE, SESSION_OTHER], credentials: [PASSKEY_A, PASSKEY_B], ...scenario.routes });
    scenario.wire?.(stub);
    if (layout === 'desktop') renderDesktopAccount(); else renderPhoneAccount();
    await screen.findByText(/\d+ of 10 remaining\./);
    await screen.findByText('Safari on iOS');
    await screen.findByText(scenario.routes?.credentials?.[0]?.nickname ?? PASSKEY_A.nickname);
    await screen.findByText('Token A');
    const user = userEvent.setup();
    await scenario.act(layout, user);
    await waitFor(() => expect(scenario.sent(stub)).toBe(true), { timeout: 10000 });
    await settle();
    const writes = writesOf(stub);
    cleanup();
    return writes;
}

async function reset() {
    vi.unstubAllGlobals();
    await settle();
    window.history.replaceState(null, '', '/');
}

beforeEach(() => {
    vi.mocked(startAuthentication).mockReset().mockImplementation(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} }) as never);
    vi.mocked(startRegistration).mockReset().mockImplementation(async () => ({ id: 'cred-2', rawId: 'cred-2', type: 'public-key', response: {} }) as never);
});

afterEach(reset);

describe('AccountSecurityPhone writes what the desktop page writes', () => {
    it.each(SCENARIOS)('$name', async (scenario) => {
        const desktop = await runOn('desktop', scenario);
        await reset();
        const phone = await runOn('phone', scenario);

        expect(desktop.length).toBeGreaterThan(0);
        expect(phone).toEqual(desktop);
    }, 30000);

    it.each(['Remove a passkey (with its step-up)', 'Regenerate the recovery codes (with its step-up)', 'Generate a token (name trimmed, with its step-up)'])(
        'carries the passkey tap on both layouts: %s',
        async (name) => {
            const scenario = SCENARIOS.find((s) => s.name === name)!;
            for (const layout of ['desktop', 'phone'] as const) {
                const writes = await runOn(layout, scenario);
                const sensitive = writes.find((w) => w.method !== 'POST' || !/step-up\/begin$/.test(w.path));
                expect(sensitive?.stepUp, `${layout}: ${name}`).toBe(true);
                await reset();
            }
        },
        30000,
    );

    it('sends the add\'s begin untapped, then tapped when asked, and the nickname trimmed, on both layouts', async () => {
        const scenario = SCENARIOS.find((s) => s.name.startsWith('Add a passkey when'))!;
        for (const layout of ['desktop', 'phone'] as const) {
            const writes = await runOn(layout, scenario);
            const begins = writes.filter((w) => /register\/begin$/.test(w.path));
            expect(begins.map((w) => w.stepUp), layout).toEqual([false, true]);
            expect(writes.find((w) => /register\/complete$/.test(w.path))?.body, layout)
                .toMatchObject({ credentialNickname: 'Second key' });
            await reset();
        }
    }, 30000);
});
