import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import {
    GRANT_A, NEW_CODES, NEW_TOKEN, PASSKEY_A, PASSKEY_B, SESSION_HERE, SESSION_OTHER,
    renderPhoneAccount, stubAccount, wireAddPasskey, type AccountRoutes,
} from './accountSecurityTestKit';

// The phone's Account security page (ADR-0135, Account security as one page; ADR-0013, ADR-0105): what it draws and does over the
// desktop page's hooks. The writes' bodies against the desktop's are held in
// AccountSecurityPhone.contract.test.tsx, and where the once-shown values live in
// AccountSecurityPhone.secretLifetime.test.tsx. The passkey prompts are the browser's, so they are
// mocked here. Every name, token and code is synthetic.

vi.mock('@simplewebauthn/browser', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@simplewebauthn/browser')>()),
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
    startRegistration: vi.fn(async () => ({ id: 'cred-2', rawId: 'cred-2', type: 'public-key', response: {} })),
}));

const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;
const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });

beforeEach(() => {
    // mockClear keeps a queued once-implementation a failed test left behind; reset drops it, so put the defaults back.
    vi.mocked(startAuthentication).mockReset().mockImplementation(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} }) as never);
    vi.mocked(startRegistration).mockReset().mockImplementation(async () => ({ id: 'cred-2', rawId: 'cred-2', type: 'public-key', response: {} }) as never);
});

afterEach(async () => {
    vi.unstubAllGlobals();
    // A closed sheet gives its history entry back a moment later.
    await settle();
    window.history.replaceState(null, '', '/');
});

/** The page, once the reads that decide what it draws have landed. */
async function openPage(routes: AccountRoutes = {}, search = '') {
    const stub = stubAccount(routes);
    const rendered = renderPhoneAccount(search);
    await screen.findByText(/\d+ of 10 remaining\./);
    await screen.findByText(PASSKEY_A.nickname);
    return { stub, ...rendered };
}

/** A prompt that waits: the browser's passkey prompt held until `release` is called. */
function holdPrompt(prompt: typeof startAuthentication | typeof startRegistration) {
    let release!: () => void;
    vi.mocked(prompt as typeof startAuthentication).mockImplementationOnce(
        () => new Promise((resolve) => {
            release = () => resolve({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} } as never);
        }),
    );
    return () => act(async () => { release(); });
}

const card = (text: string) => screen.getByText(text).closest('li')!;

describe('AccountSecurityPhone: what it draws', () => {
    it('is one page in the desktop\'s order, under a title bar with Menu and "Security", with the desktop\'s sentence', async () => {
        await openPage();

        expect(screen.getByRole('heading', { level: 1, name: 'Security' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
        expect(screen.getByText('Manage the passkeys, recovery codes, and connected apps for your account.')).toBeInTheDocument();
        const order = ['Passkeys', 'Recovery codes', 'Sessions', 'Connected apps']
            .map((name) => screen.getByRole('heading', { level: 2, name }));
        for (let i = 1; i < order.length; i += 1) {
            expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `step ${i}`)
                .toBeTruthy();
        }
    });

    it('starts the page 8px under the title bar, with the sentence and the banner below it', async () => {
        await openPage({}, '?recovered=true');

        const column = screen.getByRole('region', { name: 'Security' }).firstElementChild!;
        expect(column).toHaveClass('pt-2', 'px-4', 'space-y-4');
        expect(column).not.toHaveClass('pt-4');
        const sentence = screen.getByText('Manage the passkeys, recovery codes, and connected apps for your account.');
        const banner = screen.getByRole('status');
        expect(column.firstElementChild).toBe(sentence);
        expect(sentence.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('prints the recovery codes status line at the desktop\'s 14px, so "Running low" stays on its line', async () => {
        await openPage({ remaining: 0 });

        const line = screen.getByText(/^0 of 10 remaining\./);
        expect(line).toHaveClass('text-sm');
        expect(line).not.toHaveClass('text-base');
        expect(within(line).getByText('Running low — regenerate soon.')).toBeInTheDocument();
    });

    it('prints the recovery banner only after a recovery-code sign-in', async () => {
        const { unmount } = await openPage({}, '?recovered=true');
        expect(screen.getByRole('status')).toHaveTextContent(/signed in with a recovery code/i);
        unmount();
        await settle();

        await openPage();
        expect(screen.queryByText(/signed in with a recovery code/i)).toBeNull();
    });

    it('draws a passkey as a card with its dates, a 44px kebab, and Add a passkey at 48px', async () => {
        await openPage();

        const phone = card('Phone A');
        expect(within(phone).getByText(/^added .* · last used /)).toBeInTheDocument();
        expect(within(card('Laptop A')).getByText(/^added .* · never used$/)).toBeInTheDocument();
        expect(within(phone).getByRole('button', { name: 'Actions for Phone A' })).toHaveClass('size-control-44px');
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Add a passkey' })).toHaveClass('h-control-48px');
    });

    it.each([
        [8, false],
        [3, false],
        [2, true],
        [0, true],
    ])('with %i recovery codes remaining the warning is %s', async (remaining, warned) => {
        await openPage({ remaining });

        expect(screen.getByText(`${remaining} of 10 remaining.`, { exact: false })).toBeInTheDocument();
        if (warned) expect(screen.getByText('Running low — regenerate soon.')).toBeInTheDocument();
        else expect(screen.queryByText('Running low — regenerate soon.')).toBeNull();
        expect(screen.getByRole('button', { name: 'Regenerate codes' })).toHaveClass('h-control-48px');
    });

    it('marks this device as accent text in medium weight at 13px, not a chip, and gives only the others a Sign out', async () => {
        await openPage();

        const here = card('Chrome on Windows');
        const mark = within(here).getByText('This device');
        expect(mark).toHaveClass('text-accent', 'font-medium', 'text-[0.8125rem]');
        expect(mark.className).not.toMatch(/\b(rounded|bg-|border|px-|py-)/);
        expect(within(here).queryByRole('button', { name: 'Sign out' })).toBeNull();

        const other = card('Safari on iOS');
        expect(within(other).queryByText('This device')).toBeNull();
        expect(within(other).getByRole('button', { name: 'Sign out' })).toHaveClass('h-control-48px');
        expect(within(other).getByText(/^signed in /)).toBeInTheDocument();
        expect(within(other).getByText(/^active /)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Sign out other sessions' })).toHaveClass('h-control-48px');
    });

    it('draws Connected apps whole: the Server URL in a copy block, a card per token and per app, and Generate', async () => {
        await openPage();

        const section = screen.getByRole('heading', { level: 2, name: 'Connected apps' }).closest('section')!;
        expect(within(section).getByLabelText('Server URL')).toHaveTextContent(`${window.location.origin}/mcp`);
        expect(within(section).getByRole('button', { name: 'Copy' })).toHaveClass('h-control-48px');
        expect(within(section).getByText('Paste this into the app\'s connector configuration.')).toBeInTheDocument();

        const token = card('Token A');
        expect(within(token).getByText(/^added .* · never used · expires /)).toBeInTheDocument();
        expect(within(token).getByRole('button', { name: 'Rename' })).toHaveClass('h-control-48px');
        expect(within(token).getByRole('button', { name: 'Revoke' })).toHaveClass('h-control-48px');

        const app = card('Client A');
        expect(within(app).getByText(/^can make changes · connected .* · last used .* · until /)).toBeInTheDocument();
        expect(within(app).getByRole('button', { name: 'Rename' })).toBeInTheDocument();

        expect(within(section).getByLabelText('Generate a token')).toHaveClass('h-control-48px');
        expect(within(section).getByRole('button', { name: 'Generate' })).toHaveClass('h-control-48px');
        expect(within(section).getByRole('button', { name: 'Generate' })).toBeDisabled();
    });

    it('says an app\'s own name beside the name its owner gave it, and "no use recorded" for an app with no recorded use', async () => {
        await openPage({ grants: [{ ...GRANT_A, label: 'Laptop', lastUsedAt: null }] });

        const app = card('Laptop');
        expect(within(app).getByText('(Client A)')).toBeInTheDocument();
        expect(within(app).getByText(/no use recorded/)).toBeInTheDocument();
        expect(within(app).queryByText(/never used/)).toBeNull();
    });

    it('prints the turned-off sentence when MCP is off, with no URL, no token and no Generate', async () => {
        await openPage({ mcpOff: true });

        expect(await screen.findByText(/MCP access is turned off for this deployment/)).toBeInTheDocument();
        expect(screen.queryByLabelText('Server URL')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull();
    });

    it('prints each section\'s own empty states', async () => {
        stubAccount({ credentials: [], tokens: [], grants: [], sessions: [] });
        renderPhoneAccount();

        expect(await screen.findByText('No passkeys yet.')).toBeInTheDocument();
        expect(await screen.findByText('No tokens yet.')).toBeInTheDocument();
        expect(await screen.findByText('None.')).toBeInTheDocument();
    });

    it('prints a failed sessions read in its own section', async () => {
        const stub = stubAccount();
        stub.on('GET', /^\/api\/auth\/sessions$/, () => problem(500, 'The sessions could not be read.'));
        renderPhoneAccount();

        expect(await screen.findByRole('alert')).toHaveTextContent('The sessions could not be read.');
        expect(screen.getByText(PASSKEY_A.nickname)).toBeInTheDocument();
    });
});

describe('AccountSecurityPhone: Remove a passkey', () => {
    async function openActions(name: string, user: ReturnType<typeof userEvent.setup>) {
        await user.click(screen.getByRole('button', { name: `Actions for ${name}` }));
        return within(await screen.findByRole('dialog', { name }));
    }

    it('is off for the last passkey while no recovery code remains, with the desktop\'s reason printed under it', async () => {
        const user = userEvent.setup();
        await openPage({ credentials: [PASSKEY_A], remaining: 0 });
        await screen.findByText('0 of 10 remaining.', { exact: false });

        const sheet = await openActions('Phone A', user);

        const remove = sheet.getByRole('button', { name: /Remove/ });
        expect(remove).toHaveAttribute('aria-disabled', 'true');
        expect(sheet.getByText("Add another passkey or generate recovery codes first — otherwise you'd be locked out.")).toBeInTheDocument();
        await user.click(remove);
        expect(screen.queryByRole('dialog', { name: 'Remove this passkey?' })).toBeNull();
    });

    it.each([
        ['the last passkey while recovery codes remain', { credentials: [PASSKEY_A], remaining: 8 }],
        ['one of two passkeys with no recovery code left', { credentials: [PASSKEY_A, PASSKEY_B], remaining: 0 }],
    ] as const)('is on for %s, with no reason printed', async (_name, routes) => {
        const user = userEvent.setup();
        await openPage(routes);
        await screen.findByText(/\d+ of 10 remaining\./);

        const sheet = await openActions('Phone A', user);

        expect(sheet.getByRole('button', { name: 'Remove' })).not.toHaveAttribute('aria-disabled');
        expect(sheet.queryByText(/otherwise you'd be locked out/)).toBeNull();
    });

    it('asks a confirm sheet in the desktop\'s words, warns about the only passkey, and sends the delete once', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage({ credentials: [PASSKEY_A], remaining: 8 });
        stub.on('DELETE', /^\/api\/auth\/credentials\/c1$/, undefined);

        await user.click((await openActions('Phone A', user)).getByRole('button', { name: 'Remove' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove this passkey?' });
        expect(within(confirm).getByText(/will no longer be able to sign in, and every other session on your account is signed out/)).toBeInTheDocument();
        expect(within(confirm).getByText(/This is your only passkey/)).toBeInTheDocument();
        await user.click(within(confirm).getByRole('button', { name: 'Remove' }));

        await waitFor(() => expect(stub.callsTo('DELETE', /credentials\/c1$/)).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('refuses the browser\'s Back while the passkey tap is in flight, then takes it', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('DELETE', /^\/api\/auth\/credentials\/c1$/, undefined);
        const release = holdPrompt(startAuthentication);

        await user.click((await openActions('Phone A', user)).getByRole('button', { name: 'Remove' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove this passkey?' });
        await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(vi.mocked(startAuthentication)).toHaveBeenCalled());
        await waitFor(() => expect(depth()).toBe(1));

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        expect(screen.getByRole('dialog', { name: 'Remove this passkey?' })).toBeInTheDocument();

        await release();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('DELETE', /credentials\/c1$/)).toHaveLength(1);
    });

    it('prints a refusal inside the confirm and keeps it open', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('DELETE', /^\/api\/auth\/credentials\/c1$/, () => problem(409, 'That passkey cannot be removed now.'));

        await user.click((await openActions('Phone A', user)).getByRole('button', { name: 'Remove' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove this passkey?' });
        await user.click(within(confirm).getByRole('button', { name: 'Remove' }));

        expect(await within(confirm).findByRole('alert')).toHaveTextContent('That passkey cannot be removed now.');
        expect(screen.getByRole('dialog', { name: 'Remove this passkey?' })).toBeInTheDocument();
    });
});

describe('AccountSecurityPhone: Add a passkey', () => {
    async function openAddSheet(user: ReturnType<typeof userEvent.setup>) {
        await user.click(screen.getByRole('button', { name: 'Add a passkey' }));
        return within(await screen.findByRole('dialog', { name: 'Add a passkey' }));
    }

    it('opens a sheet with the nickname field and the footer, and keeps Add off until a nickname is typed', async () => {
        const user = userEvent.setup();
        await openPage();

        const sheet = await openAddSheet(user);

        expect(sheet.getByLabelText('Nickname')).toHaveClass('h-control-48px');
        expect(sheet.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
        expect(sheet.getByRole('button', { name: 'Add' })).toBeDisabled();
        await user.type(sheet.getByLabelText('Nickname'), '   ');
        expect(sheet.getByRole('button', { name: 'Add' })).toBeDisabled();
        await user.type(sheet.getByLabelText('Nickname'), 'Second key');
        expect(sheet.getByRole('button', { name: 'Add' })).toBeEnabled();
    });

    it('reads the desktop\'s two stages while it runs, refuses Back, Escape, the backdrop and Cancel, then closes and clears', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        wireAddPasskey(stub);
        const release = holdPrompt(startRegistration);
        const sheet = await openAddSheet(user);
        await user.type(sheet.getByLabelText('Nickname'), 'Second key');
        await waitFor(() => expect(depth()).toBe(1));

        await user.click(sheet.getByRole('button', { name: 'Add' }));

        // The ceremony has not started until the begin has answered; then the prompt is up.
        await waitFor(() => expect(vi.mocked(startRegistration)).toHaveBeenCalled());
        const tap = await sheet.findByRole('button', { name: 'Tap your authenticator…' });
        expect(tap).toBeInTheDocument();
        // The long label is kept to one line in a half, at a size that fits it: both halves, one rule.
        for (const half of [tap, sheet.getByRole('button', { name: /Cancel/ })]) {
            expect(half).toHaveClass('whitespace-nowrap', 'px-1.5', 'text-xs', '@[23.25rem]:text-sm');
        }
        expect(sheet.getByLabelText('Nickname')).toHaveAttribute('readonly');

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        await user.keyboard('{Escape}');
        const dialog = screen.getByRole('dialog', { name: 'Add a passkey' });
        await user.click(dialog.parentElement!.parentElement!);
        await user.click(sheet.getByRole('button', { name: /Cancel/ }));
        expect(screen.getByRole('dialog', { name: 'Add a passkey' })).toBeInTheDocument();
        expect(sheet.queryByRole('button', { name: 'Close' })).toBeNull();

        await release();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('POST', /register\/complete$/)).toHaveLength(1);
        // Opened again, the field starts empty.
        const again = await openAddSheet(user);
        expect(again.getByLabelText('Nickname')).toHaveValue('');
    });

    it('prints a refusal in the sheet with what was typed kept, and Cancel clears it for the next time', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /^\/api\/auth\/register\/begin$/, () => problem(409, 'That authenticator is already registered.'));
        const sheet = await openAddSheet(user);
        await user.type(sheet.getByLabelText('Nickname'), 'Second key');

        await user.click(sheet.getByRole('button', { name: 'Add' }));

        expect(await sheet.findByRole('alert')).toHaveTextContent('That authenticator is already registered.');
        expect(sheet.getByLabelText('Nickname')).toHaveValue('Second key');
        await user.click(sheet.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        const again = await openAddSheet(user);
        expect(again.getByLabelText('Nickname')).toHaveValue('');
        expect(again.queryByRole('alert')).toBeNull();
    });
});

describe('AccountSecurityPhone: recovery codes', () => {
    async function regenerate(user: ReturnType<typeof userEvent.setup>, stub: FetchStub) {
        stub.on('POST', /^\/api\/auth\/recovery-codes\/regenerate$/, { recoveryCodes: NEW_CODES });
        await user.click(screen.getByRole('button', { name: 'Regenerate codes' }));
        const confirm = await screen.findByRole('dialog', { name: 'Regenerate recovery codes?' });
        await user.click(within(confirm).getByRole('button', { name: 'Regenerate' }));
        return within(await screen.findByRole('dialog', { name: 'Recovery codes' }));
    }

    it('asks a confirm sheet in the desktop\'s words, and refuses Back while the passkey tap is in flight', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /^\/api\/auth\/recovery-codes\/regenerate$/, { recoveryCodes: NEW_CODES });
        const release = holdPrompt(startAuthentication);

        await user.click(screen.getByRole('button', { name: 'Regenerate codes' }));
        const confirm = await screen.findByRole('dialog', { name: 'Regenerate recovery codes?' });
        expect(within(confirm).getByText(/Your current codes stop working immediately, and every other session on your account is signed out/)).toBeInTheDocument();
        await user.click(within(confirm).getByRole('button', { name: 'Regenerate' }));
        await waitFor(() => expect(vi.mocked(startAuthentication)).toHaveBeenCalled());
        await waitFor(() => expect(depth()).toBe(1));

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        expect(screen.getByRole('dialog', { name: 'Regenerate recovery codes?' })).toBeInTheDocument();
        expect(stub.callsTo('POST', /regenerate$/)).toHaveLength(0);

        await release();
        expect(await screen.findByRole('dialog', { name: 'Recovery codes' })).toBeInTheDocument();
    });

    it('opens the new codes in the once-shown sheet: one column, no Print, Continue docked and off until acknowledged', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();

        const sheet = await regenerate(user, stub);

        const list = sheet.getByRole('list', { name: 'Recovery codes' });
        expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(NEW_CODES);
        expect(list).not.toHaveClass('sm:grid-cols-2');
        expect(sheet.queryByRole('button', { name: /print/i })).toBeNull();
        expect(sheet.getByRole('button', { name: 'Copy to clipboard' })).toHaveClass('h-control-48px');
        expect(sheet.getByRole('button', { name: 'Download .txt' })).toHaveClass('h-control-48px');
        expect(sheet.queryByRole('button', { name: 'Close' })).toBeNull();
        const buttons = sheet.getAllByRole('button').map((b) => b.textContent);
        expect(buttons.filter((b) => b === 'Continue')).toHaveLength(1);
        expect(sheet.getByRole('button', { name: 'Continue' })).toBeDisabled();

        await user.click(sheet.getByRole('checkbox', { name: /I have saved my recovery codes/ }));
        expect(sheet.getByRole('button', { name: 'Continue' })).toBeEnabled();
        await user.click(sheet.getByRole('checkbox', { name: /I have saved my recovery codes/ }));
        expect(sheet.getByRole('button', { name: 'Continue' })).toBeDisabled();
    });

    it('cannot be dismissed by Back, Escape or the backdrop; Continue closes it, forgets the codes and gives focus back', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        const sheet = await regenerate(user, stub);
        await waitFor(() => expect(depth()).toBe(1));

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        await user.keyboard('{Escape}');
        const dialog = screen.getByRole('dialog', { name: 'Recovery codes' });
        await user.click(dialog.parentElement!.parentElement!);
        expect(screen.getByRole('dialog', { name: 'Recovery codes' })).toBeInTheDocument();

        await user.click(sheet.getByRole('checkbox', { name: /I have saved my recovery codes/ }));
        await user.click(sheet.getByRole('button', { name: 'Continue' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByText(NEW_CODES[0]!)).toBeNull();
        expect(screen.getByRole('button', { name: 'Regenerate codes' })).toHaveFocus();
        await waitFor(() => expect(depth()).toBe(0));
    });

    it('a sheet opened a second time starts unacknowledged', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        let sheet = await regenerate(user, stub);
        await user.click(sheet.getByRole('checkbox', { name: /I have saved my recovery codes/ }));
        await user.click(sheet.getByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        sheet = await regenerate(user, stub);

        expect(sheet.getByRole('checkbox', { name: /I have saved my recovery codes/ })).not.toBeChecked();
        expect(sheet.getByRole('button', { name: 'Continue' })).toBeDisabled();
    });

    it('prints a refusal inside the confirm and keeps it open', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /^\/api\/auth\/recovery-codes\/regenerate$/, () => problem(500, 'The codes could not be made.'));

        await user.click(screen.getByRole('button', { name: 'Regenerate codes' }));
        const confirm = await screen.findByRole('dialog', { name: 'Regenerate recovery codes?' });
        await user.click(within(confirm).getByRole('button', { name: 'Regenerate' }));

        expect(await within(confirm).findByRole('alert')).toHaveTextContent('The codes could not be made.');
        expect(screen.queryByRole('dialog', { name: 'Recovery codes' })).toBeNull();
    });
});

describe('AccountSecurityPhone: sessions', () => {
    it('signs out one session with its own button, and every other with "Sign out other sessions"', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage({ sessions: [SESSION_HERE, SESSION_OTHER, { ...SESSION_OTHER, id: 's-third' }] });
        stub.on('DELETE', /^\/api\/auth\/sessions\/s-other$/, undefined);
        stub.on('POST', /^\/api\/auth\/sessions\/sign-out-others$/, { sessionsEnded: 2 });

        await user.click(within(screen.getAllByText('Safari on iOS')[0]!.closest('li')!).getByRole('button', { name: 'Sign out' }));
        await waitFor(() => expect(stub.callsTo('DELETE', /sessions\/s-other$/)).toHaveLength(1));

        await user.click(screen.getByRole('button', { name: 'Sign out other sessions' }));
        expect(await screen.findByRole('status')).toHaveTextContent('Signed out 2 other sessions.');
    });

    it('says so when there were no other sessions', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage({ sessions: [SESSION_HERE] });
        stub.on('POST', /^\/api\/auth\/sessions\/sign-out-others$/, { sessionsEnded: 0 });

        await user.click(screen.getByRole('button', { name: 'Sign out other sessions' }));

        expect(await screen.findByRole('status')).toHaveTextContent('There were no other sessions.');
    });

    it('prints a refusal under the buttons', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('DELETE', /^\/api\/auth\/sessions\/s-other$/, () => problem(500, 'That session could not be ended.'));

        await user.click(within(card('Safari on iOS')).getByRole('button', { name: 'Sign out' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('That session could not be ended.');
    });
});

describe('AccountSecurityPhone: connected apps', () => {
    it('Generate stays off until a name is typed, makes the token after a passkey tap, and shows it once in a sheet', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /^\/api\/account\/mcp-tokens$/, {
            id: 't9', name: 'Token B', scopes: 'coffer.read', expiresAt: null, token: NEW_TOKEN,
        });
        const generate = screen.getByRole('button', { name: 'Generate' });
        expect(generate).toBeDisabled();

        await user.type(screen.getByLabelText('Generate a token'), 'Token B');
        await user.click(generate);

        const sheet = within(await screen.findByRole('dialog', { name: 'Copy your token now' }));
        expect(sheet.getByLabelText('Token')).toHaveTextContent(NEW_TOKEN);
        expect(sheet.getByText(/This is the only time you'll see it\./)).toBeInTheDocument();
        // The explanation is the desktop's 14px, not the sheet body's 16px.
        expect(sheet.getByText(/This is the only time you'll see it\./)).toHaveClass('text-sm');
        expect(sheet.getByText(/This is the only time you'll see it\./)).not.toHaveClass('text-base');
        expect(sheet.getByRole('button', { name: 'Copy' })).toHaveClass('h-control-48px');
        expect(sheet.queryByRole('button', { name: 'Close' })).toBeNull();
        expect(vi.mocked(startAuthentication)).toHaveBeenCalledTimes(1);
        expect(screen.getByLabelText('Generate a token')).toHaveValue('');
    });

    it('cannot be dismissed by Back, Escape or the backdrop; Done closes it, forgets the token and gives focus to the name field', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /^\/api\/account\/mcp-tokens$/, {
            id: 't9', name: 'Token B', scopes: 'coffer.read', expiresAt: null, token: NEW_TOKEN,
        });
        const name = screen.getByLabelText('Generate a token');
        await user.type(name, 'Token B');
        await user.click(screen.getByRole('button', { name: 'Generate' }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Copy your token now' }));
        await waitFor(() => expect(depth()).toBe(1));
        // The name was cleared, so Generate is off and cannot take focus back.
        expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled();

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        await user.keyboard('{Escape}');
        const dialog = screen.getByRole('dialog', { name: 'Copy your token now' });
        await user.click(dialog.parentElement!.parentElement!);
        expect(screen.getByRole('dialog', { name: 'Copy your token now' })).toBeInTheDocument();

        await user.click(sheet.getByRole('button', { name: 'Done' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByText(NEW_TOKEN)).toBeNull();
        expect(name).toHaveFocus();
    });

    it('prints a refused token in its own section', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /^\/api\/account\/mcp-tokens$/, () => problem(422, 'You already have the most tokens allowed.'));

        await user.type(screen.getByLabelText('Generate a token'), 'Token B');
        await user.click(screen.getByRole('button', { name: 'Generate' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('You already have the most tokens allowed.');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('renames a token in a sheet that keeps Save off for a blank name, and saves the trimmed name', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('PATCH', /^\/api\/account\/mcp-tokens\/t1$/, undefined);

        await user.click(within(card('Token A')).getByRole('button', { name: 'Rename' }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Rename' }));
        const field = sheet.getByLabelText('Name for Token A');
        expect(field).toHaveValue('Token A');
        await user.clear(field);
        expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
        await user.type(field, '  Laptop  ');
        await user.click(sheet.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', /mcp-tokens\/t1$/)).toHaveLength(1));
        expect(stub.callsTo('PATCH', /mcp-tokens\/t1$/)[0]!.body).toEqual({ name: 'Laptop' });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('a rename sheet refuses the browser\'s Back while its request is in flight', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        let answer!: () => void;
        stub.on('PATCH', /^\/api\/account\/mcp-tokens\/t1$/, () => new Promise<undefined>((resolve) => {
            answer = () => resolve(undefined);
        }));

        await user.click(within(card('Token A')).getByRole('button', { name: 'Rename' }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Rename' }));
        await user.type(sheet.getByLabelText('Name for Token A'), ' B');
        await user.click(sheet.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(stub.callsTo('PATCH', /mcp-tokens\/t1$/)).toHaveLength(1));
        await waitFor(() => expect(depth()).toBe(1));

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        expect(screen.getByRole('dialog', { name: 'Rename' })).toBeInTheDocument();

        await act(async () => { answer(); });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('renames an app, and saves a blank name, which clears it', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage({ grants: [{ ...GRANT_A, label: 'Laptop' }] });
        stub.on('PATCH', /^\/api\/account\/oauth-grants\/g1$/, undefined);

        await user.click(within(card('Laptop')).getByRole('button', { name: 'Rename' }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Rename' }));
        expect(sheet.getByLabelText('Name for Laptop')).toHaveValue('Laptop');
        await user.clear(sheet.getByLabelText('Name for Laptop'));
        expect(sheet.getByRole('button', { name: 'Save' })).toBeEnabled();
        await user.click(sheet.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(stub.callsTo('PATCH', /oauth-grants\/g1$/)).toHaveLength(1));
        expect(stub.callsTo('PATCH', /oauth-grants\/g1$/)[0]!.body).toEqual({ name: '' });
    });

    it('prints a refused rename in the sheet and keeps what was typed', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('PATCH', /^\/api\/account\/oauth-grants\/g1$/, () => problem(404, 'No connected app with that id for this user.'));

        await user.click(within(card('Client A')).getByRole('button', { name: 'Rename' }));
        const sheet = within(await screen.findByRole('dialog', { name: 'Rename' }));
        await user.type(sheet.getByLabelText('Name for Client A'), 'Phone');
        await user.click(sheet.getByRole('button', { name: 'Save' }));

        expect(await sheet.findByRole('alert')).toHaveTextContent('No connected app with that id for this user.');
        expect(sheet.getByLabelText('Name for Client A')).toHaveValue('Phone');
    });

    it('revokes a token and an app through confirm sheets in the desktop\'s words', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('DELETE', /^\/api\/account\/mcp-tokens\/t1$/, undefined);
        stub.on('DELETE', /^\/api\/account\/oauth-grants\/g1$/, undefined);

        await user.click(within(card('Token A')).getByRole('button', { name: 'Revoke' }));
        const token = await screen.findByRole('dialog', { name: 'Revoke this token?' });
        expect(within(token).getByText(/will stop working immediately and any app using it loses access/)).toBeInTheDocument();
        await user.click(within(token).getByRole('button', { name: 'Revoke' }));
        await waitFor(() => expect(stub.callsTo('DELETE', /mcp-tokens\/t1$/)).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await user.click(within(card('Client A')).getByRole('button', { name: 'Revoke' }));
        const app = await screen.findByRole('dialog', { name: 'Revoke this app?' });
        expect(within(app).getByText(/loses access immediately\. To use it again, connect it again from the app\./)).toBeInTheDocument();
        await user.click(within(app).getByRole('button', { name: 'Revoke' }));
        await waitFor(() => expect(stub.callsTo('DELETE', /oauth-grants\/g1$/)).toHaveLength(1));
    });

    it('a revoke confirm refuses the browser\'s Back while its request is in flight', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        let answer!: () => void;
        stub.on('DELETE', /^\/api\/account\/mcp-tokens\/t1$/, () => new Promise<undefined>((resolve) => {
            answer = () => resolve(undefined);
        }));

        await user.click(within(card('Token A')).getByRole('button', { name: 'Revoke' }));
        const confirm = await screen.findByRole('dialog', { name: 'Revoke this token?' });
        await user.click(within(confirm).getByRole('button', { name: 'Revoke' }));
        await waitFor(() => expect(stub.callsTo('DELETE', /mcp-tokens\/t1$/)).toHaveLength(1));
        await waitFor(() => expect(depth()).toBe(1));

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        expect(screen.getByRole('dialog', { name: 'Revoke this token?' })).toBeInTheDocument();

        await act(async () => { answer(); });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
});
