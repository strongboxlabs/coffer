import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';

import { problem, stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import type { McpAuditEntry, McpClient, McpConnection, McpSetting } from '@/lib/api';

import { McpAuditPanel } from '../McpAuditPanel';
import { McpConnectedAppsPanel } from '../McpConnectedAppsPanel';
import { McpSettingsPanel } from '../McpSettingsPanel';
import { McpPhone } from './McpPhone';
import { grabBarOf, newQueryClient, renderSection, settleHistory, sheetDepth } from './sysCTestKit';

// The phone's MCP page (ADR-0135 D1): the server panel, the connected apps and the AI write log, in the
// desktop's words, over the desktop panels' own hooks. Every write is held against the desktop panel's
// request at `fetch`. The page writes no ledger data: its requests are the MCP setting, a connection or
// an app, and the write log. Every name and address is synthetic.

const FAR = '2099-01-01T00:00:00Z';
const SETTING_ROUTE = /^\/api\/admin\/system-settings\/mcp$/;

const CLIENT_A: McpClient = {
    clientId: 'c-a', displayName: 'Client A', clientType: 'public',
    redirectUris: ['http://localhost:3118/callback'], liveConnections: 1, registeredAt: '2026-10-01T12:00:00Z',
};
const CLIENT_IDLE: McpClient = {
    clientId: 'c-idle', displayName: 'Idle app', clientType: 'public',
    redirectUris: ['http://127.0.0.1:5525/oauth/callback'], liveConnections: 0, registeredAt: null,
};
const TOKEN_A: McpConnection = {
    kind: 'token', id: 't-1', userId: 'u-a', user: 'User A', name: 'Token A', label: null, appName: null,
    clientId: null, canWrite: false, connectedAt: '2026-10-01T00:00:00Z', lastUsedAt: null, expiresAt: FAR,
};
const GRANT_A: McpConnection = {
    kind: 'oauth', id: 'g-1', userId: 'u-b', user: 'User B', name: 'Client A', label: null, appName: 'Client A',
    clientId: 'c-a', canWrite: true, connectedAt: '2026-10-02T00:00:00Z', lastUsedAt: '2026-10-20T15:30:00Z', expiresAt: FAR,
};
const GRANT_NAMED: McpConnection = { ...GRANT_A, name: 'Handset B', label: 'Handset B' };

const SETTING: McpSetting = {
    enabled: true, active: true, configForced: false, writesEnabled: false, writesActive: false,
    writesConfigForced: false, publicUrl: 'https://mcp.example.test',
};

const ENTRY_OK: McpAuditEntry = {
    id: 'a-1', userId: 'u-a', user: 'User A', toolName: 'create_transaction', ledgerId: null,
    arguments: 'payee=Payee 1', status: 'ok', result: null,
    createdAt: '2026-11-01T10:00:00Z', completedAt: '2026-11-01T10:00:01Z',
};
const ENTRY_ERROR: McpAuditEntry = {
    ...ENTRY_OK, id: 'a-2', toolName: 'merge_payees', arguments: null, status: 'error',
    result: 'No such payee.', createdAt: '2026-11-01T11:00:00Z',
};

interface Fixtures {
    setting?: McpSetting;
    clients?: McpClient[];
    connections?: McpConnection[];
    audit?: McpAuditEntry[];
}

/** The server as the three panels read and write it; each write answers as the real one does. */
function stubMcp(f: Fixtures = {}): FetchStub {
    const setting = f.setting ?? SETTING;
    return stubFetch()
        .on('GET', SETTING_ROUTE, setting)
        .on('PUT', SETTING_ROUTE, (call: StubbedCall) => ({ ...setting, ...(call.body as object) }))
        .on('GET', /^\/api\/admin\/mcp\/connections$/, f.connections ?? [TOKEN_A, GRANT_A])
        .on('GET', /^\/api\/admin\/mcp\/clients$/, f.clients ?? [CLIENT_A])
        .on('GET', /^\/api\/admin\/mcp\/audit$/, f.audit ?? [ENTRY_OK])
        .on('PATCH', /^\/api\/admin\/mcp\/connections\/(oauth|token)\/[^/]+$/, undefined)
        .on('DELETE', /^\/api\/admin\/mcp\/connections\/(oauth|token)\/[^/]+$/, undefined)
        .on('DELETE', /^\/api\/admin\/mcp\/clients\/[^/]+$/, undefined)
        .on('POST', /^\/api\/admin\/mcp\/clients\/prune$/, { pruned: 1 })
        .on('DELETE', /^\/api\/admin\/mcp\/audit$/, { deleted: 1 });
}

const writes = (stub: FetchStub) => stub.calls.filter((c) => c.method !== 'GET');
const sent = (stub: FetchStub) => writes(stub).map((c) => ({ method: c.method, path: c.path, body: c.body }));

beforeEach(() => {
    sessionStorage.clear();
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
    // A closed sheet gives its history entry back a moment later.
    await settleHistory();
    window.history.replaceState(null, '', '/');
});

async function openPage(f?: Fixtures) {
    const stub = stubMcp(f);
    const rendered = await renderSection(<McpPhone />);
    return { stub, ...rendered };
}

const kebab = (user: string, name: string) => screen.getByRole('button', { name: `Actions for ${user} ${name}` });

describe('McpPhone: the server panel', () => {
    it('says MCP is running, with its address to copy, and what the AI writes switch does', async () => {
        await openPage();

        expect(await screen.findByText('MCP is running')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Disable MCP' })).toBeInTheDocument();
        expect(screen.getByLabelText('MCP address')).toHaveTextContent('https://mcp.example.test/mcp');
        expect(screen.getByText('AI writes are disabled')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Enable AI writes' })).toBeInTheDocument();
        expect(screen.getByText(/Off by default\. When on, MCP also exposes mutating tools/)).toBeInTheDocument();
        expect(screen.queryByText(/AI writes are ON/)).toBeNull();
    });

    it('copies the address, and says so when the clipboard cannot be reached', async () => {
        await openPage();
        const user = userEvent.setup();
        await screen.findByText('MCP is running');

        await user.click(screen.getByRole('button', { name: 'Copy' }));
        expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
        expect(await navigator.clipboard.readText()).toBe('https://mcp.example.test/mcp');
        cleanup();

        await openPage();
        await screen.findByText('MCP is running');
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
        await user.click(screen.getByRole('button', { name: 'Copy' }));
        expect(await screen.findByRole('status')).toHaveTextContent(
            "Couldn't reach the clipboard — select the address and copy it manually.",
        );
    });

    it('shows no address while MCP is stopped, and says what the restart will do', async () => {
        await openPage({ setting: { ...SETTING, active: false } });

        expect(await screen.findByText('MCP is stopped')).toBeInTheDocument();
        expect(screen.getByText(/will be enabled after restart/)).toBeInTheDocument();
        expect(screen.queryByLabelText('MCP address')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    });

    it('draws the red warning and the payee note once AI writes are on', async () => {
        await openPage({ setting: { ...SETTING, writesEnabled: true, writesActive: true } });

        expect(await screen.findByText('AI writes are enabled')).toBeInTheDocument();
        expect(screen.getByText(/AI writes are ON\./).textContent).toMatch(/There is no per-change\s+confirmation/);
        // The warning is the desktop's 14px and not the phone body's 16px; its whole sentence stays semibold, as the desktop's is.
        expect(screen.getByText(/AI writes are ON\./)).toHaveClass('text-sm', 'font-semibold');
        expect(screen.getByText(/AI writes are ON\./)).not.toHaveClass('text-base');
        expect(screen.getByText(/a crafted payee could get it to change data/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Disable AI writes' })).toBeInTheDocument();
    });

    it('turns a button off where configuration forces the setting, and says so', async () => {
        await openPage({ setting: { ...SETTING, configForced: true, writesEnabled: true, writesActive: true, writesConfigForced: true } });

        const disable = await screen.findByRole('button', { name: 'Disable MCP' });
        expect(disable).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Disable AI writes' })).toBeDisabled();
        expect(screen.getByText(/MCP is forced on by configuration/)).toBeInTheDocument();
        expect(screen.getByText(/AI writes are forced on by configuration/)).toBeInTheDocument();
    });

    it('sends one save for Disable MCP then Disable AI writes pressed back to back, so the second never turns MCP back on', async () => {
        const { stub } = await openPage({ setting: { ...SETTING, writesEnabled: true, writesActive: true } });
        stub.on('PUT', SETTING_ROUTE, () => new Promise(() => {}));

        const disableMcp = await screen.findByRole('button', { name: 'Disable MCP' });
        fireEvent.click(disableMcp);
        fireEvent.click(screen.getByRole('button', { name: 'Disable AI writes' }));
        await new Promise((resolve) => { setTimeout(resolve, 20); });

        expect(sent(stub)).toEqual([{ method: 'PUT', path: '/api/admin/system-settings/mcp', body: { enabled: false, writesEnabled: false } }]);
    });

    it('says why a save failed', async () => {
        const { stub } = await openPage();
        stub.on('PUT', SETTING_ROUTE, problem(500, 'The setting could not be saved.'));

        await userEvent.setup().click(await screen.findByRole('button', { name: 'Enable AI writes' }));

        expect(await screen.findByText('The setting could not be saved.')).toBeInTheDocument();
    });

    it('opens with the desktop panel\'s own sentence', async () => {
        stubMcp();
        const desktopClient = newQueryClient();
        render(<QueryClientProvider client={desktopClient}><McpSettingsPanel /></QueryClientProvider>);
        const intro = (await screen.findByText(/^Lets AI clients/)).textContent;
        cleanup();
        vi.unstubAllGlobals();

        await openPage();
        expect((await screen.findByText(/^Lets AI clients/)).textContent).toBe(intro);
    });
});

describe('McpPhone: connected apps', () => {
    it('draws each app with its status, where it runs and its sign-ins, and tokens on their own', async () => {
        await openPage({ clients: [CLIENT_A, CLIENT_IDLE] });

        const app = (await screen.findByText('Client A', { selector: 'span.font-medium' })).closest('li')!;
        expect(within(app).getByText(/^Active · last used/)).toBeInTheDocument();
        expect(within(app).getByText(/App on a person’s device · callback on localhost:3118/)).toBeInTheDocument();
        expect(within(app).getByText(/registered/)).toBeInTheDocument();
        const signIns = within(app).getByRole('list', { name: 'Sign-ins through Client A' });
        expect(within(signIns).getByText('User B')).toBeInTheDocument();
        expect(within(app).getByText('Callback addresses')).toBeInTheDocument();

        const idle = screen.getByText('Idle app').closest('li')!;
        expect(within(idle).getByText('No live sign-in')).toBeInTheDocument();
        expect(within(idle).getByText(/Nobody holds a live sign-in through this app/)).toBeInTheDocument();

        const tokens = screen.getByRole('list', { name: 'Personal tokens' });
        expect(within(tokens).getByText('User A')).toBeInTheDocument();
        expect(within(tokens).getByText('Token A')).toBeInTheDocument();
        expect(within(tokens).getByText(/never used/)).toBeInTheDocument();
    });

    it('opens a sheet of the desktop row\'s two actions, Rename and Revoke, from each sign-in and token', async () => {
        await openPage();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Actions for User B Client A' }));
        const sheet = await screen.findByRole('dialog', { name: 'User B · Client A' });
        expect(grabBarOf(sheet)).not.toBeNull();
        expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(
            expect.arrayContaining(['Rename', 'Revoke']),
        );
        await pressBack();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

        await user.click(kebab('User A', 'Token A'));
        expect(await screen.findByRole('dialog', { name: 'User A · Token A' })).toBeInTheDocument();
    });

    it('draws the 44px kebab, and the 48px Disconnect and Remove buttons', async () => {
        await openPage({ clients: [CLIENT_A, CLIENT_IDLE] });
        await screen.findByText('Client A', { selector: 'span.font-medium' });

        expect(kebab('User B', 'Client A').className).toMatch(/min-h-control-44px|size-control-44px|h-control-44px/);
        for (const name of ['Disconnect app…', 'Remove never-used apps']) {
            expect(screen.getAllByRole('button', { name })[0].className).toMatch(/min-h-control-48px|h-control-48px/);
        }
    });

    describe('rename', () => {
        it('keeps a sign-in\'s blank a real answer, and sends it as the desktop does', async () => {
            const { stub } = await openPage({ connections: [GRANT_NAMED] });
            const user = userEvent.setup();

            await user.click(await screen.findByRole('button', { name: 'Actions for User B Handset B' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'User B · Handset B' })).getByRole('button', { name: 'Rename' }));
            const sheet = await screen.findByRole('dialog', { name: 'Rename' });
            expect(grabBarOf(sheet)).not.toBeNull();
            const field = within(sheet).getByLabelText('Name for Handset B');
            expect(field).toHaveValue('Handset B');
            await user.clear(field);
            expect(within(sheet).getByRole('button', { name: 'Save' })).toBeEnabled();
            await user.click(within(sheet).getByRole('button', { name: 'Save' }));

            await waitFor(() => expect(sent(stub)).toEqual([
                { method: 'PATCH', path: '/api/admin/mcp/connections/oauth/g-1', body: { name: '' } },
            ]));
            await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename' })).toBeNull());
        });

        it('will not save a token blank: it has no other name to fall back to', async () => {
            const { stub } = await openPage({ connections: [TOKEN_A], clients: [] });
            const user = userEvent.setup();

            await user.click(await screen.findByRole('button', { name: 'Actions for User A Token A' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'User A · Token A' })).getByRole('button', { name: 'Rename' }));
            const sheet = await screen.findByRole('dialog', { name: 'Rename' });
            const field = within(sheet).getByLabelText('Name for Token A');
            expect(field).toHaveValue('Token A');
            await user.clear(field);

            expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled();
            // Enter in the field is the same refusal.
            await user.type(field, '{Enter}');
            expect(writes(stub)).toEqual([]);

            await user.type(field, 'Token B');
            await user.click(within(sheet).getByRole('button', { name: 'Save' }));
            await waitFor(() => expect(sent(stub)).toEqual([
                { method: 'PATCH', path: '/api/admin/mcp/connections/token/t-1', body: { name: 'Token B' } },
            ]));
        });

        it('keeps what was typed and says why when the rename is refused, and holds the sheet while it is sent', async () => {
            const { stub } = await openPage({ connections: [GRANT_A] });
            let refuse: (v: unknown) => void = () => {};
            stub.on('PATCH', /connections\/oauth\//, () => new Promise((resolve) => { refuse = resolve; }));
            const user = userEvent.setup();

            await user.click(await screen.findByRole('button', { name: 'Actions for User B Client A' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'User B · Client A' })).getByRole('button', { name: 'Rename' }));
            const sheet = await screen.findByRole('dialog', { name: 'Rename' });
            await user.type(within(sheet).getByLabelText('Name for Client A'), 'Handset C');
            await user.click(within(sheet).getByRole('button', { name: 'Save' }));

            // In flight: Cancel and Back leave the sheet where it is.
            await waitFor(() => expect(stub.callsTo('PATCH', /connections/)).toHaveLength(1));
            await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
            await pressBack();
            expect(screen.getByRole('dialog', { name: 'Rename' })).toBeInTheDocument();

            await act(async () => { refuse(problem(422, 'No such connection.', 'mcp-connection-not-found')); });
            expect(await screen.findByText('No such connection.')).toBeInTheDocument();
            expect(within(screen.getByRole('dialog', { name: 'Rename' })).getByLabelText('Name for Client A')).toHaveValue('Handset C');
        });
    });

    describe('each confirm is a sheet', () => {
        it('Revoke names whose sign-in is ending, sends nothing until it is confirmed, then revokes only that one', async () => {
            const { stub } = await openPage();
            const user = userEvent.setup();

            await user.click(await screen.findByRole('button', { name: 'Actions for User B Client A' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'User B · Client A' })).getByRole('button', { name: 'Revoke' }));

            const dialog = await screen.findByRole('dialog', { name: 'Revoke “Client A”?' });
            expect(grabBarOf(dialog)).not.toBeNull();
            expect(within(dialog).getByText(/User B’s sign-in stops working immediately/)).toBeInTheDocument();
            expect(writes(stub)).toEqual([]);

            await user.click(within(dialog).getByRole('button', { name: 'Revoke' }));
            await waitFor(() => expect(sent(stub)).toEqual([
                { method: 'DELETE', path: '/api/admin/mcp/connections/oauth/g-1', body: undefined },
            ]));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        });

        it('Revoke says why it failed inside the sheet, and the sheet stays', async () => {
            const { stub } = await openPage();
            stub.on('DELETE', /connections\/oauth\//, problem(500, 'The server could not do that.'));
            const user = userEvent.setup();

            await user.click(await screen.findByRole('button', { name: 'Actions for User B Client A' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'User B · Client A' })).getByRole('button', { name: 'Revoke' }));
            const dialog = await screen.findByRole('dialog', { name: 'Revoke “Client A”?' });
            await user.click(within(dialog).getByRole('button', { name: 'Revoke' }));

            expect(await within(dialog).findByRole('alert')).toHaveTextContent('The server could not do that.');
            // Printed once, where the reader is looking.
            expect(screen.getAllByRole('alert')).toHaveLength(1);
        });

        it('Disconnect says how many sign-ins and whose, and revokes the app', async () => {
            const carol: McpConnection = { ...GRANT_A, id: 'g-3', userId: 'u-c', user: 'User C' };
            const { stub } = await openPage({ connections: [GRANT_A, carol] });
            const user = userEvent.setup();

            await user.click(await screen.findByRole('button', { name: 'Disconnect app…' }));
            const dialog = await screen.findByRole('dialog', { name: 'Disconnect “Client A”?' });
            expect(grabBarOf(dialog)).not.toBeNull();
            expect(within(dialog).getByText(/Ends 2 sign-ins through this app/)).toBeInTheDocument();
            expect(within(dialog).getByText(/User B, User C/)).toBeInTheDocument();
            expect(writes(stub)).toEqual([]);

            await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
            await waitFor(() => expect(sent(stub)).toEqual([
                { method: 'DELETE', path: '/api/admin/mcp/clients/c-a', body: undefined },
            ]));
        });

        it('Remove never-used apps names each before it removes, and the button is there only when there is one', async () => {
            const { stub } = await openPage({ clients: [CLIENT_A, CLIENT_IDLE] });
            const user = userEvent.setup();

            await user.click(await screen.findByRole('button', { name: 'Remove never-used apps' }));
            const dialog = await screen.findByRole('dialog', { name: 'Remove never-used apps?' });
            expect(grabBarOf(dialog)).not.toBeNull();
            expect(within(dialog).getByText('Idle app')).toBeInTheDocument();
            expect(within(dialog).getByText(/127\.0\.0\.1/)).toBeInTheDocument();
            expect(within(dialog).queryByText('Client A')).toBeNull();
            expect(writes(stub)).toEqual([]);

            await user.click(within(dialog).getByRole('button', { name: 'Remove 1 app' }));
            await waitFor(() => expect(sent(stub)).toEqual([
                { method: 'POST', path: '/api/admin/mcp/clients/prune', body: undefined },
            ]));
            cleanup();
            vi.unstubAllGlobals();

            await openPage({ clients: [CLIENT_A] });
            await screen.findByText('Client A', { selector: 'span.font-medium' });
            expect(screen.queryByRole('button', { name: 'Remove never-used apps' })).toBeNull();
        });

        it('Cancel and Back close a confirm without sending anything', async () => {
            const { stub } = await openPage();
            const user = userEvent.setup();

            await user.click(await screen.findByRole('button', { name: 'Disconnect app…' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'Disconnect “Client A”?' })).getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

            await user.click(screen.getByRole('button', { name: 'Disconnect app…' }));
            await screen.findByRole('dialog', { name: 'Disconnect “Client A”?' });
            await pressBack();
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            expect(writes(stub)).toEqual([]);
            await settleHistory();
            expect(sheetDepth()).toBe(0);
        });
    });
});

describe('McpPhone: the AI write log', () => {
    it('draws two-line rows, with the desktop\'s mark for an outcome that is not ok', async () => {
        await openPage({ audit: [ENTRY_ERROR, ENTRY_OK] });

        const ok = (await screen.findByText('create_transaction')).closest('li')!;
        expect(within(ok).getByText('User A · payee=Payee 1')).toBeInTheDocument();
        expect(within(ok).queryByText(/\(error\)/)).toBeNull();
        const failed = screen.getByText(/merge_payees/).closest('li')!;
        expect(failed.textContent).toContain('⚠ merge_payees(error)');
        expect(within(failed).getByText('User A · No such payee.')).toBeInTheDocument();
    });

    it('says when nothing is recorded, and offers no Clear log', async () => {
        await openPage({ audit: [] });

        expect(await screen.findByText('No AI writes recorded yet.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Clear log' })).toBeNull();
    });

    it('Clear log asks in a sheet, sends nothing until it is confirmed, then empties the log and focuses the list', async () => {
        const { stub } = await openPage();
        const user = userEvent.setup();

        await user.click(await screen.findByRole('button', { name: 'Clear log' }));
        const dialog = await screen.findByRole('dialog', { name: 'Clear the AI write log?' });
        expect(grabBarOf(dialog)).not.toBeNull();
        expect(writes(stub)).toEqual([]);

        stub.on('GET', /^\/api\/admin\/mcp\/audit$/, []);
        await user.click(within(dialog).getByRole('button', { name: 'Clear log' }));

        await waitFor(() => expect(sent(stub)).toEqual([
            { method: 'DELETE', path: '/api/admin/mcp/audit', body: undefined },
        ]));
        expect(await screen.findByText('No AI writes recorded yet.')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.getByRole('group', { name: 'AI write activity' })).toHaveFocus();
    });
});

describe('McpPhone: the same requests as the desktop panels', () => {
    /** What a flow sends, as the stub saw it: method, path, body. */
    async function requestsOf(draw: () => Promise<unknown>, steps: () => Promise<void>, f?: Fixtures) {
        const stub = stubMcp(f);
        await draw();
        await steps();
        await waitFor(() => expect(writes(stub).length).toBeGreaterThan(0));
        await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); });
        const out = writes(stub).map((c) => ({ method: c.method, path: c.path, body: c.body, headers: Object.fromEntries(c.headers) }));
        cleanup();
        vi.unstubAllGlobals();
        await settleHistory();
        return out;
    }
    const drawDesktop = (ui: React.ReactElement) => async () => {
        render(<QueryClientProvider client={newQueryClient()}>{ui}</QueryClientProvider>);
    };
    const drawPhone = () => renderSection(<McpPhone />);
    /** Waits for the button, then presses it. */
    const click = async (name: string | RegExp, scope?: HTMLElement) => {
        await userEvent.setup().click(await within(scope ?? document.body).findByRole('button', { name }));
    };

    it.each([
        ['Disable MCP', { setting: { ...SETTING, writesEnabled: true, writesActive: true } }],
        ['Enable AI writes', {}],
    ] as const)('%s', async (button, f) => {
        const steps = async () => { await click(button); };
        const desktop = await requestsOf(drawDesktop(<McpSettingsPanel />), steps, f);
        const phone = await requestsOf(drawPhone, steps, f);
        expect(phone).toEqual(desktop);
        expect(phone).toHaveLength(1);
    });

    it('rename, with the sign-in\'s name cleared', async () => {
        const f = { connections: [GRANT_NAMED] };
        const desktopSteps = async () => {
            await click(/rename/i);
            const field = screen.getByLabelText(/name for handset b/i);
            await userEvent.setup().clear(field);
            await click(/^save$/i);
        };
        const phoneSteps = async () => {
            const user = userEvent.setup();
            await user.click(await screen.findByRole('button', { name: 'Actions for User B Handset B' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'User B · Handset B' })).getByRole('button', { name: 'Rename' }));
            const sheet = await screen.findByRole('dialog', { name: 'Rename' });
            await user.clear(within(sheet).getByLabelText('Name for Handset B'));
            await user.click(within(sheet).getByRole('button', { name: 'Save' }));
        };
        const desktop = await requestsOf(drawDesktop(<McpConnectedAppsPanel />), desktopSteps, f);
        const phone = await requestsOf(drawPhone, phoneSteps, f);
        expect(phone).toEqual(desktop);
        expect(phone[0]).toMatchObject({ method: 'PATCH', path: '/api/admin/mcp/connections/oauth/g-1', body: { name: '' } });
    });

    it('revoke, disconnect, remove never-used apps, and clear the log', async () => {
        const flows: { f?: Fixtures; desktop: () => Promise<void>; phone: () => Promise<void>; ui: React.ReactElement }[] = [
            {
                ui: <McpConnectedAppsPanel />,
                desktop: async () => {
                    await click(/^revoke$/i, (await screen.findByText('User B')).closest('li')!);
                    await click(/^revoke$/i, await screen.findByRole('dialog'));
                },
                phone: async () => {
                    const user = userEvent.setup();
                    await user.click(await screen.findByRole('button', { name: 'Actions for User B Client A' }));
                    await user.click(within(await screen.findByRole('dialog', { name: 'User B · Client A' })).getByRole('button', { name: 'Revoke' }));
                    await user.click(within(await screen.findByRole('dialog', { name: 'Revoke “Client A”?' })).getByRole('button', { name: 'Revoke' }));
                },
            },
            {
                ui: <McpConnectedAppsPanel />,
                desktop: async () => {
                    await click('Disconnect app…');
                    await click('Disconnect', await screen.findByRole('dialog'));
                },
                phone: async () => {
                    await click('Disconnect app…');
                    await click('Disconnect', await screen.findByRole('dialog', { name: 'Disconnect “Client A”?' }));
                },
            },
            {
                f: { clients: [CLIENT_A, CLIENT_IDLE] },
                ui: <McpConnectedAppsPanel />,
                desktop: async () => {
                    await click('Remove never-used apps');
                    await click('Remove 1 app', await screen.findByRole('dialog'));
                },
                phone: async () => {
                    await click('Remove never-used apps');
                    await click('Remove 1 app', await screen.findByRole('dialog', { name: 'Remove never-used apps?' }));
                },
            },
            {
                ui: <McpAuditPanel />,
                desktop: async () => {
                    await click('Clear log');
                    await click('Clear log', await screen.findByRole('dialog'));
                },
                phone: async () => {
                    await click('Clear log');
                    await click('Clear log', await screen.findByRole('dialog', { name: 'Clear the AI write log?' }));
                },
            },
        ];
        for (const flow of flows) {
            const desktop = await requestsOf(drawDesktop(flow.ui), flow.desktop, flow.f);
            const phone = await requestsOf(drawPhone, flow.phone, flow.f);
            expect(phone).toEqual(desktop);
            expect(phone).toHaveLength(1);
        }
    });
});
