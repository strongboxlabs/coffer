import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { startAuthentication } from '@simplewebauthn/browser';

import { STEP_UP_HEADER } from '@/lib/api/stepUp';
import type { FetchStub } from '@/lib/annotations/fetchStub';

import { formatBackupDateTime } from '../useBackups';
import {
    BACKUP_A, BACKUP_B, REVEALED, SCHEDULE_SET, SCHEDULE_UNSET, renderDesktopBackups, renderPhoneBackups, stubBackups,
    type BackupsRoutes,
} from './backupsTestKit';

// The phone page writes what the desktop panel writes, byte for byte at the wire (ADR-0135 D6). Each
// case runs one write through the desktop panel, then the same write through the phone page over fresh
// stubs, and compares every non-read request: method, path, body, and whether it carried the step-up
// assertion. Both must have sent something, so an action that never reached the wire cannot pass as
// "equal". No money is written by this page. Every value here is synthetic.

vi.mock('@simplewebauthn/browser', () => ({
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

type Layout = 'desktop' | 'phone';
type Writes = { method: string; path: string; body: unknown; stepUp: boolean }[];

const LABEL_A = formatBackupDateTime(BACKUP_A.createdAtUtc);
const LABEL_B = formatBackupDateTime(BACKUP_B.createdAtUtc);

function writesOf(stub: FetchStub): Writes {
    return stub.calls
        .filter((c) => c.method !== 'GET')
        .map((c) => ({ method: c.method, path: c.path, body: c.body, stepUp: c.headers.has(STEP_UP_HEADER) }));
}

const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });

interface Scenario {
    name: string;
    routes?: BackupsRoutes;
    /** Extra routes for the write itself. */
    wire?: (stub: FetchStub) => void;
    /** Waits for the write to have been sent. */
    sent: (stub: FetchStub) => boolean;
    act: (layout: Layout, user: ReturnType<typeof userEvent.setup>) => Promise<void>;
    timeout?: number;
}

const BACKUP_PATH = (id: string) => new RegExp(`^/api/admin/backups/${id}`);

/** The card or row of a backup, per layout. */
function backupRow(label: string) {
    return screen.getByText(label).closest('li')!;
}

async function openActions(label: string, user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: `Actions for the backup from ${label}` }));
    return within(await screen.findByRole('dialog', { name: label }));
}

async function confirmDelete(user: ReturnType<typeof userEvent.setup>) {
    const dialog = within(await screen.findByRole('dialog', { name: 'Delete backup?' }));
    await user.click(dialog.getByRole('button', { name: 'Delete' }));
}

async function typePassphrase(user: ReturnType<typeof userEvent.setup>, buttonName: RegExp, value: string) {
    await user.click(await screen.findByRole('button', { name: buttonName }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Passphrase'), value);
    await user.type(dialog.getByLabelText('Confirm passphrase'), value);
    await user.click(dialog.getByRole('button', { name: buttonName }));
}

const SCENARIOS: Scenario[] = [
    {
        name: 'Pin',
        wire: (stub) => stub.on('POST', BACKUP_PATH(`${BACKUP_A.id}/pin`), undefined),
        sent: (stub) => stub.callsTo('POST', /\/pin$/).length > 0,
        act: async (layout, user) => {
            if (layout === 'desktop') {
                await user.click(within(backupRow(LABEL_A)).getByRole('button', { name: 'Pin' }));
            } else {
                await user.click((await openActions(LABEL_A, user)).getByRole('button', { name: 'Pin' }));
            }
        },
    },
    {
        name: 'Unpin',
        wire: (stub) => stub.on('DELETE', BACKUP_PATH(`${BACKUP_B.id}/pin`), undefined),
        sent: (stub) => stub.callsTo('DELETE', /\/pin$/).length > 0,
        act: async (layout, user) => {
            if (layout === 'desktop') {
                await user.click(within(backupRow(LABEL_B)).getByRole('button', { name: 'Unpin' }));
            } else {
                await user.click((await openActions(LABEL_B, user)).getByRole('button', { name: 'Unpin' }));
            }
        },
    },
    {
        name: 'Delete (with its step-up)',
        wire: (stub) => stub.on('DELETE', BACKUP_PATH(BACKUP_A.id), undefined),
        sent: (stub) => stub.callsTo('DELETE', /./).length > 0,
        act: async (layout, user) => {
            if (layout === 'desktop') {
                await user.click(within(backupRow(LABEL_A)).getByRole('button', { name: 'Delete' }));
            } else {
                await user.click((await openActions(LABEL_A, user)).getByRole('button', { name: 'Delete' }));
            }
            await confirmDelete(user);
        },
    },
    {
        name: 'Create backup',
        timeout: 30000,
        wire: (stub) => {
            stub.on('POST', /^\/api\/admin\/backups$/, { runId: 'run-1' });
            stub.on('GET', /^\/api\/admin\/backups\/runs\/run-1$/, {
                runId: 'run-1', state: 'succeeded', startedAtUtc: '2026-12-26T02:00:00Z',
                finishedAtUtc: '2026-12-26T02:00:05Z', backup: BACKUP_A, error: null,
            });
        },
        sent: (stub) => stub.callsTo('POST', /^\/api\/admin\/backups$/).length > 0,
        act: async (_layout, user) => {
            await user.click(await screen.findByRole('button', { name: /create backup/i }));
        },
    },
    {
        name: 'Set the backup passphrase (with its step-up)',
        routes: { schedule: SCHEDULE_UNSET, backups: [] },
        wire: (stub) => stub.on('PUT', /\/api\/admin\/backups\/passphrase$/, undefined),
        sent: (stub) => stub.callsTo('PUT', /\/passphrase$/).length > 0,
        act: async (_layout, user) => typePassphrase(user, /^set passphrase$/i, 'longenough'),
    },
    {
        name: 'Change the backup passphrase (with its step-up)',
        wire: (stub) => stub.on('PUT', /\/api\/admin\/backups\/passphrase$/, undefined),
        sent: (stub) => stub.callsTo('PUT', /\/passphrase$/).length > 0,
        act: async (_layout, user) => typePassphrase(user, /^change$/i, 'another-one-9'),
    },
    {
        name: 'Show the passphrase (begin, assertion, reveal)',
        wire: (stub) => {
            stub.on('POST', /\/passphrase\/reveal\/begin$/, { challengeId: 'challenge-2', assertionOptions: { challenge: 'y' } });
            stub.on('POST', /\/passphrase\/reveal$/, { passphrase: REVEALED });
        },
        sent: (stub) => stub.callsTo('POST', /\/passphrase\/reveal$/).length > 0,
        act: async (_layout, user) => {
            await user.click(await screen.findByRole('button', { name: /^show$/i }));
            await screen.findByText(REVEALED);
        },
    },
    {
        name: 'Schedule: switch off',
        wire: (stub) => stub.on('PUT', /\/api\/admin\/backups\/schedule$/, { ...SCHEDULE_SET, enabled: false }),
        sent: (stub) => stub.callsTo('PUT', /\/schedule$/).length > 0,
        act: async (_layout, user) => {
            await user.click(await screen.findByRole('checkbox', { name: /create a backup automatically each day/i }));
        },
    },
    {
        name: 'Schedule: a new time',
        wire: (stub) => stub.on('PUT', /\/api\/admin\/backups\/schedule$/, { ...SCHEDULE_SET, hourLocal: 3, minuteLocal: 30 }),
        sent: (stub) => stub.callsTo('PUT', /\/schedule$/).length > 0,
        act: async () => {
            fireEvent.change(await screen.findByLabelText('Daily run time'), { target: { value: '03:30' } });
        },
    },
    {
        name: 'Retention: weekly 0 (the minimum of a tier that may be off)',
        wire: (stub) => stub.on('PUT', /\/api\/admin\/backups\/retention$/, undefined),
        sent: (stub) => stub.callsTo('PUT', /\/retention$/).length > 0,
        act: async (_layout, user) => {
            const weekly = await screen.findByRole('spinbutton', { name: /weekly/i });
            await user.tripleClick(weekly);
            await user.keyboard('0');
            await user.click(screen.getByRole('button', { name: 'Save' }));
        },
    },
    {
        name: 'Retention: daily 0 is lifted to 1',
        wire: (stub) => stub.on('PUT', /\/api\/admin\/backups\/retention$/, undefined),
        sent: (stub) => stub.callsTo('PUT', /\/retention$/).length > 0,
        act: async (_layout, user) => {
            const daily = await screen.findByRole('spinbutton', { name: /daily/i });
            await user.tripleClick(daily);
            await user.keyboard('0');
            await user.click(screen.getByRole('button', { name: 'Save' }));
        },
    },
    {
        name: 'Retention: daily 3651 is sent as typed (the server refuses it)',
        wire: (stub) => stub.on('PUT', /\/api\/admin\/backups\/retention$/, undefined),
        sent: (stub) => stub.callsTo('PUT', /\/retention$/).length > 0,
        act: async (_layout, user) => {
            const daily = await screen.findByRole('spinbutton', { name: /daily/i });
            await user.tripleClick(daily);
            await user.keyboard('3651');
            await user.click(screen.getByRole('button', { name: 'Save' }));
        },
    },
    {
        name: 'Drive: sync now',
        wire: (stub) => stub.on('POST', /\/drive-sync\/upload-all$/, { uploaded: 0, removed: 0 }),
        sent: (stub) => stub.callsTo('POST', /upload-all$/).length > 0,
        act: async (_layout, user) => {
            await user.click(await screen.findByRole('button', { name: 'Sync to Drive now' }));
        },
    },
    {
        name: 'Drive: auto-sync switch',
        wire: (stub) => stub.on('PUT', /\/drive-sync\/enabled$/, undefined),
        sent: (stub) => stub.callsTo('PUT', /enabled$/).length > 0,
        act: async (_layout, user) => {
            await user.click(await screen.findByRole('checkbox', { name: 'Keep Google Drive in sync after each new backup' }));
        },
    },
    {
        name: 'Drive: disconnect',
        wire: (stub) => stub.on('POST', /\/drive-sync\/disconnect$/, { revokedAtGoogle: true }),
        sent: (stub) => stub.callsTo('POST', /disconnect$/).length > 0,
        act: async (_layout, user) => {
            await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
            const dialog = within(await screen.findByRole('dialog', { name: 'Disconnect Google Drive?' }));
            await user.click(dialog.getByRole('button', { name: 'Disconnect' }));
        },
    },
];

async function runOn(layout: Layout, scenario: Scenario): Promise<Writes> {
    const stub = stubBackups(scenario.routes);
    scenario.wire?.(stub);
    if (layout === 'desktop') renderDesktopBackups(); else await renderPhoneBackups();
    await screen.findByText(/^(Set\. Used to encrypt|Not set\. Required)/);
    const user = userEvent.setup();
    await scenario.act(layout, user);
    await waitFor(() => expect(scenario.sent(stub)).toBe(true), { timeout: 10000 });
    await settle();
    const writes = writesOf(stub);
    cleanup();
    return writes;
}

beforeEach(() => {
    sessionStorage.clear();
    vi.mocked(startAuthentication).mockClear();
});

afterEach(async () => {
    vi.unstubAllGlobals();
    await settle();
    window.history.replaceState(null, '', '/');
});

describe('BackupsPhone writes what the desktop panel writes', () => {
    it.each(SCENARIOS)('$name', async (scenario) => {
        const desktop = await runOn('desktop', scenario);
        vi.unstubAllGlobals();
        await settle();
        window.history.replaceState(null, '', '/');
        const phone = await runOn('phone', scenario);

        expect(desktop.length).toBeGreaterThan(0);
        expect(phone).toEqual(desktop);
    }, 40000);

    it('a step-up write carries the assertion on both layouts', async () => {
        const scenario = SCENARIOS.find((s) => s.name.startsWith('Delete'))!;
        for (const layout of ['desktop', 'phone'] as const) {
            const writes = await runOn(layout, scenario);
            expect(writes.find((w) => w.method === 'DELETE')?.stepUp, layout).toBe(true);
            vi.unstubAllGlobals();
            await settle();
            window.history.replaceState(null, '', '/');
        }
    });
});
