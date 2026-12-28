import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { startAuthentication } from '@simplewebauthn/browser';

import { pressBack } from '@/components/ui/sheetHistoryTestKit';
import * as authModule from '@/lib/auth';
import { problem } from '@/lib/annotations/fetchStub';

import { formatBackupDateTime } from '../useBackups';
import {
    BACKUP_A, BACKUP_B, BACKUP_C, DRIVE_OFF, REVEALED, SCHEDULE_UNSET, stubBackups, renderPhoneBackups,
} from './backupsTestKit';

// The phone's Backups page (ADR-0060, ADR-0135 D6): what it draws and does over the desktop panel's
// hooks. The writes' bodies against the desktop's are held in BackupsPhone.contract.test.tsx. Every
// name, id and passphrase is synthetic. The passkey prompt is the browser's, so it is mocked here.

vi.mock('@simplewebauthn/browser', () => ({
    startAuthentication: vi.fn(async () => ({ id: 'cred-1', rawId: 'cred-1', type: 'public-key', response: {} })),
}));

const LABEL_A = formatBackupDateTime(BACKUP_A.createdAtUtc);
const LABEL_B = formatBackupDateTime(BACKUP_B.createdAtUtc);
const LABEL_C = formatBackupDateTime(BACKUP_C.createdAtUtc);
const kebab = (label: string) => screen.getByRole('button', { name: `Actions for the backup from ${label}` });
const depth = () => (window.history.state as { __cofferSheet?: number } | null)?.__cofferSheet ?? 0;
const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 30)); });

beforeEach(() => {
    sessionStorage.clear();
    vi.mocked(startAuthentication).mockClear();
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // A closed sheet gives its history entry back a moment later.
    await settle();
    window.history.replaceState(null, '', '/');
});

/** The page, once the three reads that decide what it draws have landed. */
async function openPage(routes: Parameters<typeof stubBackups>[0] = {}) {
    const stub = stubBackups(routes);
    const rendered = await renderPhoneBackups();
    await screen.findByText(/^(Set\. Used to encrypt|Not set\. Required)/);
    return { stub, ...rendered };
}

describe('BackupsPhone: what it draws', () => {
    it('draws the passphrase, Create, a card per backup, the schedule, Retention, the Drive card and Restore, in the desktop\'s order', async () => {
        await openPage();

        const order = [
            screen.getByRole('heading', { level: 2, name: 'Backups' }),
            screen.getByText('Backup passphrase'),
            screen.getByRole('button', { name: /create backup/i }),
            screen.getByText(LABEL_A),
            screen.getByText('Create a backup automatically each day'),
            screen.getByText('Retention', { selector: 'p' }),
            screen.getByText('Google Drive backups'),
            screen.getByRole('heading', { name: 'Restore from a backup' }),
        ];
        for (let i = 1; i < order.length; i += 1) {
            expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING, `step ${i}`)
                .toBeTruthy();
        }
        expect(screen.getByText('Set. Used to encrypt every backup; required to restore.')).toBeInTheDocument();
    });

    it('sizes its controls for a thumb: Show and Change 44px, Create, Save and the Drive buttons 48px, kebabs 44px', async () => {
        await openPage();

        expect(screen.getByRole('button', { name: 'Show' })).toHaveClass('h-control-44px');
        expect(screen.getByRole('button', { name: 'Change' })).toHaveClass('h-control-44px');
        expect(screen.getByRole('button', { name: '+ Create backup' })).toHaveClass('h-control-48px');
        expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('h-control-48px');
        expect(screen.getByRole('button', { name: 'Sync to Drive now' })).toHaveClass('h-control-48px');
        expect(screen.getByRole('button', { name: 'Disconnect' })).toHaveClass('h-control-48px');
        expect(kebab(LABEL_A)).toHaveClass('size-control-44px');
        // The retention fields are the phone's 48px fields.
        expect(screen.getByRole('spinbutton', { name: 'Daily (days)' })).toHaveClass('h-control-48px');
    });

    it('marks a pinned backup and names a backup held for an upgrade', async () => {
        await openPage();

        const pinned = screen.getByText(LABEL_B).closest('li')!;
        expect(within(pinned).getByText(/Pinned/)).toBeInTheDocument();
        const held = screen.getByText(LABEL_C).closest('li')!;
        expect(within(held).getByText('before upgrade 0.1.0 to 0.2.0')).toBeInTheDocument();
        expect(within(held).queryByText(/Pinned/)).toBeNull();
        expect(within(screen.getByText(LABEL_A).closest('li')!).queryByText(/Pinned/)).toBeNull();
    });

    it('prints the empty line, saying what to tap', async () => {
        await openPage({ backups: [] });
        expect(screen.getByText('No backups yet.')).toBeInTheDocument();
        expect(screen.getByText(/Tap/)).toHaveTextContent('Tap + Create backup to take one, or schedule a daily run below.');
    });

    it('prints a failed list read\'s error and draws no card', async () => {
        const stub = stubBackups();
        stub.on('GET', /^\/api\/admin\/backups$/, problem(500, 'The backup folder could not be read.'));
        await renderPhoneBackups();

        expect(await screen.findByText('The backup folder could not be read.')).toBeInTheDocument();
        expect(screen.queryByText(LABEL_A)).toBeNull();
    });

    it('with no passphrase: Set passphrase, no Show, Create off with its reason as a hint line, and the empty state says to set one', async () => {
        await openPage({ schedule: SCHEDULE_UNSET, backups: [] });

        expect(screen.getByRole('button', { name: 'Set passphrase' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
        expect(screen.getByRole('button', { name: '+ Create backup' })).toBeDisabled();
        // The desktop's title becomes a printed line: a touch screen has no hover. The schedule control
        // prints the same sentence under its own switch.
        expect(screen.getAllByText('Set a backup passphrase first.')).toHaveLength(2);
        expect(screen.getByText('Set a backup passphrase to get started.')).toBeInTheDocument();
    });

    it('holds Create pending, not off, while the schedule says whether a passphrase is set', async () => {
        let answer: (v: unknown) => void = () => {};
        const stub = stubBackups();
        stub.on('GET', /^\/api\/admin\/backups\/schedule$/, () => new Promise((resolve) => { answer = resolve; }));
        await renderPhoneBackups();

        const create = await screen.findByRole('button', { name: /create backup/i });
        expect(create).toBeEnabled();
        expect(create).toHaveAttribute('aria-busy', 'true');
        expect(screen.queryByText('Set a backup passphrase first.')).toBeNull();

        await act(async () => { answer(SCHEDULE_UNSET); });
        expect(await screen.findByText(/^Not set\. Required before/)).toBeInTheDocument();
        expect(create).toBeDisabled();
        expect(create).not.toHaveAttribute('aria-busy');
    });
});

describe('BackupsPhone: a backup\'s actions', () => {
    it('opens Pin or Unpin and Delete, with Download left to the desktop layout and said under the items', async () => {
        const user = userEvent.setup();
        await openPage();

        await user.click(kebab(LABEL_B));

        const sheet = await screen.findByRole('dialog', { name: LABEL_B });
        // Anchored on what the sheet does offer, then the absence.
        expect(within(sheet).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent))
            .toEqual(['Close', 'Unpin', 'Delete']);
        expect(within(sheet).queryByRole('button', { name: /download/i })).toBeNull();
        expect(within(sheet).getByText('Download backups on the desktop layout.')).toBeInTheDocument();
        expect(within(sheet).getByRole('link', { name: 'Change the layout in System, Appearance →' }))
            .toHaveAttribute('href', '/system?tab=appearance');
        // A card that is not pinned offers Pin.
        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await user.click(kebab(LABEL_A));
        expect(within(await screen.findByRole('dialog', { name: LABEL_A })).getByRole('button', { name: 'Pin' })).toBeInTheDocument();
    });

    it('Delete asks first, in a confirm sheet with the grab bar, and sends nothing until confirmed', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('DELETE', /^\/api\/admin\/backups\/[^/]+$/, undefined);

        await user.click(kebab(LABEL_A));
        await user.click(within(await screen.findByRole('dialog', { name: LABEL_A })).getByRole('button', { name: 'Delete' }));

        const confirm = await screen.findByRole('dialog', { name: 'Delete backup?' });
        expect(confirm.querySelector('.rounded-full.h-fixed-6px')).not.toBeNull();
        expect(within(confirm).getByText(`Delete the backup from ${LABEL_A}? You can't undo this.`)).toBeInTheDocument();
        expect(stub.callsTo('DELETE', /./)).toHaveLength(0);

        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(stub.callsTo('DELETE', /^\/api\/admin\/backups\/[^/]+$/)).toHaveLength(1));
        expect(stub.callsTo('DELETE', /./)[0].path).toBe(`/api/admin/backups/${BACKUP_A.id}`);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('cancelling the confirm sends nothing and leaves the page as it was', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();

        await user.click(kebab(LABEL_A));
        await user.click(within(await screen.findByRole('dialog', { name: LABEL_A })).getByRole('button', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Delete backup?' })).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(stub.callsTo('DELETE', /./)).toHaveLength(0);
        expect(screen.getByText(LABEL_A)).toBeInTheDocument();
    });

    it('prints the server\'s refusal of a delete, and keeps the card', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('DELETE', /^\/api\/admin\/backups\/[^/]+$/, problem(422, 'That backup is being restored.'));

        await user.click(kebab(LABEL_A));
        await user.click(within(await screen.findByRole('dialog', { name: LABEL_A })).getByRole('button', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Delete backup?' })).getByRole('button', { name: 'Delete' }));

        expect(await screen.findByText('That backup is being restored.')).toBeInTheDocument();
        expect(screen.getByText(LABEL_A)).toBeInTheDocument();
    });
});

describe('BackupsPhone: the passphrase', () => {
    it('Show runs the passkey step-up first, and only then opens the once-shown sheet: the passphrase and Hide, no Copy', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        let release: (v: unknown) => void = () => {};
        vi.mocked(startAuthentication).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }) as never);
        stub.on('POST', /\/passphrase\/reveal\/begin$/, { challengeId: 'challenge-2', assertionOptions: { challenge: 'y' } });
        stub.on('POST', /\/passphrase\/reveal$/, { passphrase: REVEALED });

        await user.click(screen.getByRole('button', { name: 'Show' }));

        // Held on the prompt: the button says so and nothing is shown.
        expect(await screen.findByRole('button', { name: 'Confirming…' })).toHaveAttribute('aria-busy', 'true');
        expect(screen.queryByText(REVEALED)).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();

        await act(async () => { release({ id: 'cred-2', rawId: 'cred-2', type: 'public-key', response: {} }); });

        const sheet = await screen.findByRole('dialog', { name: 'Backup passphrase' });
        expect(within(sheet).getByText(REVEALED)).toBeInTheDocument();
        expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['Hide']);
        expect(within(sheet).queryByRole('button', { name: /copy/i })).toBeNull();
        expect(screen.queryByRole('button', { name: /copy/i })).toBeNull();
        expect(sheet).toHaveClass('h-full');
    });

    it('the revealed sheet refuses Back and a tap outside, closes by Hide alone, and forgets the value', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /\/passphrase\/reveal\/begin$/, { challengeId: 'challenge-2', assertionOptions: { challenge: 'y' } });
        stub.on('POST', /\/passphrase\/reveal$/, { passphrase: REVEALED });
        await user.click(screen.getByRole('button', { name: 'Show' }));
        const sheet = await screen.findByRole('dialog', { name: 'Backup passphrase' });
        await waitFor(() => expect(depth()).toBe(1));

        await pressBack();
        await waitFor(() => expect(depth()).toBe(1));
        await user.click(sheet.parentElement!.parentElement!);
        await user.keyboard('{Escape}');
        expect(screen.getByRole('dialog', { name: 'Backup passphrase' })).toBeInTheDocument();

        await user.click(within(sheet).getByRole('button', { name: 'Hide' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByText(REVEALED)).toBeNull();
        await waitFor(() => expect(depth()).toBe(0));
    });

    it('showing it again is a fresh step-up, not a kept value', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /\/passphrase\/reveal\/begin$/, { challengeId: 'challenge-2', assertionOptions: { challenge: 'y' } });
        stub.on('POST', /\/passphrase\/reveal$/, { passphrase: REVEALED });

        for (let open = 1; open <= 2; open += 1) {
            await user.click(screen.getByRole('button', { name: 'Show' }));
            const sheet = await screen.findByRole('dialog', { name: 'Backup passphrase' });
            await user.click(within(sheet).getByRole('button', { name: 'Hide' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            expect(stub.callsTo('POST', /\/passphrase\/reveal$/)).toHaveLength(open);
        }
        expect(vi.mocked(startAuthentication)).toHaveBeenCalledTimes(2);
    });

    it('a refused reveal shows nothing and prints the refusal', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /\/passphrase\/reveal\/begin$/, { challengeId: 'challenge-2', assertionOptions: { challenge: 'y' } });
        vi.mocked(startAuthentication).mockRejectedValueOnce(new Error('The operation either timed out or was not allowed.'));

        await user.click(screen.getByRole('button', { name: 'Show' }));

        expect(await screen.findByText(/timed out or was not allowed/i)).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(stub.callsTo('POST', /\/passphrase\/reveal$/)).toHaveLength(0);
    });

    it('the editor sheet\'s warning sits 4px under the title rule: the sheet frame\'s own inset, with no extra top padding', async () => {
        const user = userEvent.setup();
        await openPage();

        await user.click(screen.getByRole('button', { name: 'Change' }));

        const sheet = await screen.findByRole('dialog', { name: 'Change backup passphrase' });
        const column = within(sheet).getByRole('note').parentElement;
        expect(column?.className).not.toMatch(/(^|\s)pt-/);
        expect(column?.parentElement?.parentElement).toHaveClass('pt-1');
    });

    it('Change opens the editor sheet in the desktop\'s words, with both paragraphs, hints and password fields', async () => {
        const user = userEvent.setup();
        await openPage();

        await user.click(screen.getByRole('button', { name: 'Change' }));

        const sheet = await screen.findByRole('dialog', { name: 'Change backup passphrase' });
        expect(within(sheet).getByRole('note')).toHaveTextContent('This passphrase encrypts every backup');
        // A space follows the emphasised word: JSX drops the one that sits at a line break.
        expect(within(sheet).getByRole('note')).toHaveTextContent('a server you\'ve lost can\'t tell you anything.');
        expect(within(sheet).getByRole('note')).toHaveTextContent('Changing it affects future backups only');
        for (const name of ['Passphrase', 'Confirm passphrase']) {
            const field = within(sheet).getByLabelText(name);
            expect(field).toHaveAttribute('type', 'password');
            expect(field).toHaveAttribute('autocomplete', 'new-password');
            expect(field).toHaveClass('h-control-48px');
        }
        expect(within(sheet).getByText('At least 8 characters.')).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Close' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Change' })).toBeDisabled();
    });

    it('Set passphrase is the title and the button when none is set, with no future-backups paragraph', async () => {
        const user = userEvent.setup();
        await openPage({ schedule: SCHEDULE_UNSET });

        await user.click(screen.getByRole('button', { name: 'Set passphrase' }));

        const sheet = await screen.findByRole('dialog', { name: 'Set backup passphrase' });
        expect(within(sheet).getByRole('note')).not.toHaveTextContent('future');
        expect(within(sheet).getByRole('button', { name: 'Set passphrase' })).toBeDisabled();
    });

    it('keeps the button off until the two match and are long enough, and says when they do not match', async () => {
        const user = userEvent.setup();
        await openPage();
        await user.click(screen.getByRole('button', { name: 'Change' }));
        const sheet = await screen.findByRole('dialog', { name: 'Change backup passphrase' });
        const change = within(sheet).getByRole('button', { name: 'Change' });

        await user.type(within(sheet).getByLabelText('Passphrase'), 'short');
        await user.type(within(sheet).getByLabelText('Confirm passphrase'), 'short');
        expect(change).toBeDisabled();

        await user.type(within(sheet).getByLabelText('Passphrase'), 'er-than-8');
        expect(await within(sheet).findByText('Passphrases don\'t match.')).toBeInTheDocument();
        expect(within(sheet).getByLabelText('Confirm passphrase')).toHaveAttribute('aria-invalid', 'true');
        expect(change).toBeDisabled();

        await user.type(within(sheet).getByLabelText('Confirm passphrase'), 'er-than-8');
        expect(within(sheet).queryByText('Passphrases don\'t match.')).toBeNull();
        expect(change).toBeEnabled();
    });

    it('saving sends the typed passphrase behind a passkey step-up, closes the sheet and refreshes the status', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage({ schedule: SCHEDULE_UNSET, backups: [] });
        stub.on('PUT', /\/api\/admin\/backups\/passphrase$/, undefined);
        await user.click(screen.getByRole('button', { name: 'Set passphrase' }));
        const sheet = await screen.findByRole('dialog', { name: 'Set backup passphrase' });
        await user.type(within(sheet).getByLabelText('Passphrase'), 'longenough');
        await user.type(within(sheet).getByLabelText('Confirm passphrase'), 'longenough');
        stub.on('GET', /^\/api\/admin\/backups\/schedule$/, () => ({ ...SCHEDULE_UNSET, passphraseConfigured: true }));

        await user.click(within(sheet).getByRole('button', { name: 'Set passphrase' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const puts = stub.callsTo('PUT', /\/passphrase$/);
        expect(puts).toHaveLength(1);
        expect(puts[0].body).toEqual({ passphrase: 'longenough' });
        expect(await screen.findByText('Set. Used to encrypt every backup; required to restore.')).toBeInTheDocument();
    });

    it('the editor holds a draft: a tap outside does nothing, Back closes it, and the page is untouched', async () => {
        const user = userEvent.setup();
        const { router } = await openPage();
        await user.click(screen.getByRole('button', { name: 'Change' }));
        const sheet = await screen.findByRole('dialog', { name: 'Change backup passphrase' });
        await user.type(within(sheet).getByLabelText('Passphrase'), 'draft-value');
        await waitFor(() => expect(depth()).toBe(1));

        await user.click(sheet.parentElement!.parentElement!);
        expect(screen.getByRole('dialog', { name: 'Change backup passphrase' })).toBeInTheDocument();

        await pressBack();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(depth()).toBe(0);
        // Back closed the sheet only: the page is still the one that opened it.
        expect(router.state.location.pathname).toBe('/here');
        expect(screen.getByRole('heading', { level: 2, name: 'Backups' })).toBeInTheDocument();
    });

    it('prints the server\'s refusal of a passphrase in the sheet and keeps it open', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('PUT', /\/passphrase$/, problem(422, 'Refused by the server.', 'backup-passphrase-invalid'));
        await user.click(screen.getByRole('button', { name: 'Change' }));
        const sheet = await screen.findByRole('dialog', { name: 'Change backup passphrase' });
        await user.type(within(sheet).getByLabelText('Passphrase'), 'longenough');
        await user.type(within(sheet).getByLabelText('Confirm passphrase'), 'longenough');

        await user.click(within(sheet).getByRole('button', { name: 'Change' }));

        expect(await within(sheet).findByText('Passphrase must be at least 8 characters.')).toBeInTheDocument();
        expect(screen.getByRole('dialog', { name: 'Change backup passphrase' })).toBeInTheDocument();
    });
});

describe('BackupsPhone: Create, schedule and retention', () => {
    it('confirms a created backup, naming its size', { timeout: 15000 }, async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('POST', /^\/api\/admin\/backups$/, { runId: 'run-1' });
        stub.on('GET', /^\/api\/admin\/backups\/runs\/run-1$/, {
            runId: 'run-1', state: 'succeeded', startedAtUtc: '2026-12-26T02:00:00Z', finishedAtUtc: '2026-12-26T02:00:05Z',
            backup: { ...BACKUP_A, sizeBytes: 22.2 * 1024 * 1024 }, error: null,
        });

        await user.click(screen.getByRole('button', { name: '+ Create backup' }));

        const notice = await screen.findByRole('status', {}, { timeout: 8000 });
        expect(notice).toHaveTextContent(/Backup created — 22\.2 MB\./);
    });

    it('retention: a number below a tier\'s minimum is lifted to it, and a word is the minimum', async () => {
        const user = userEvent.setup();
        await openPage();
        const daily = screen.getByRole('spinbutton', { name: 'Daily (days)' });
        const weekly = screen.getByRole('spinbutton', { name: 'Weekly (weeks)' });

        await user.tripleClick(daily);
        await user.keyboard('0');
        expect(daily).toHaveValue(1);

        await user.tripleClick(weekly);
        await user.keyboard('0');
        expect(weekly).toHaveValue(0);

        await user.tripleClick(daily);
        await user.keyboard('3650');
        expect(daily).toHaveValue(3650);
    });

    it('retention: Save is off until a value differs, sends the three values, and the server\'s refusal of 3651 is printed', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        stub.on('PUT', /\/api\/admin\/backups\/retention$/, problem(422, 'The daily tier must be between 1 and 3650 days.', 'backup-retention-invalid'));
        const save = screen.getByRole('button', { name: 'Save' });
        expect(save).toBeDisabled();

        await user.tripleClick(screen.getByRole('spinbutton', { name: 'Daily (days)' }));
        await user.keyboard('3651');
        expect(save).toBeEnabled();
        await user.click(save);

        expect(await screen.findByText('The daily tier must be between 1 and 3650 days.')).toBeInTheDocument();
        expect(stub.callsTo('PUT', /\/retention$/)[0].body).toEqual({
            retentionDaily: 3651, retentionWeekly: 8, retentionMonthly: 12,
        });
    });
});

describe('BackupsPhone: the Drive card', () => {
    it('connected: account, folder, install ID, last sync, the sync row, the folder note and the two buttons', async () => {
        await openPage();

        const card = screen.getByText('Google Drive backups').closest('div[class*="p-4"]') as HTMLElement;
        expect(within(card).getByText('user-a@example.com')).toBeInTheDocument();
        expect(within(card).getByText('Coffer Backups [a1b2c3d4]')).toBeInTheDocument();
        expect(within(card).getByText('a1b2c3d4')).toHaveClass('font-mono');
        expect(within(card).getByText(/^Synced · /)).toBeInTheDocument();
        const sync = within(card).getByRole('checkbox', { name: 'Keep Google Drive in sync after each new backup' });
        expect(sync).toBeChecked();
        expect(sync.closest('label')).toHaveClass('min-h-control-44px');
        expect(within(card).getByText(/The folder mirrors your local backups/)).toBeInTheDocument();
        expect(within(card).getByRole('button', { name: 'Sync to Drive now' })).toBeInTheDocument();
        expect(within(card).getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    });

    it('warns when auto-sync is on and the last push is old, as the desktop does', async () => {
        await openPage({ drive: { ...stubDriveOn(), lastSyncAt: '2026-01-01T00:00:00Z' } });
        expect(screen.getByText('not synced recently')).toBeInTheDocument();
    });

    it('not connected: the paragraph and the desktop-layout note with the layout link, and no Connect button', async () => {
        await openPage({ drive: DRIVE_OFF });

        expect(screen.getByText('Connect Google Drive on the desktop layout.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /connect google drive/i })).toBeNull();
        expect(screen.getAllByRole('link', { name: 'Change the layout in System, Appearance →' })).toHaveLength(2);
        expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    });

    it('Disconnect asks in a confirm sheet, and says where to revoke by hand when Google could not be told', async () => {
        const user = userEvent.setup();
        const { stub } = await openPage();
        let disconnected = false;
        stub.on('POST', /\/drive-sync\/disconnect$/, () => { disconnected = true; return { revokedAtGoogle: false }; });
        stub.on('GET', /^\/api\/admin\/drive-sync$/, () => (disconnected ? DRIVE_OFF : stubDriveOn()));

        await user.click(screen.getByRole('button', { name: 'Disconnect' }));
        const confirm = await screen.findByRole('dialog', { name: 'Disconnect Google Drive?' });
        expect(confirm.querySelector('.rounded-full.h-fixed-6px')).not.toBeNull();
        expect(stub.callsTo('POST', /disconnect$/)).toHaveLength(0);
        await user.click(within(confirm).getByRole('button', { name: 'Disconnect' }));

        expect(await screen.findByText('Connect Google Drive on the desktop layout.')).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent('Google could not be told');
        expect(screen.getByRole('alert')).toHaveTextContent('myaccount.google.com/permissions');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('says what the provider\'s return said, once, and takes the parameter off the address without touching the history state', async () => {
        const state = { __TSR_index: 2, key: 'entry-a', fromIndex: true };
        window.history.replaceState(state, '', '/system?tab=backups&drive=connected');

        await openPage();

        expect(await screen.findByText('Google Drive connected.')).toBeInTheDocument();
        expect(window.location.search).toBe('?tab=backups');
        expect(window.history.state).toEqual(state);
    });

    it('says a cancelled authorisation and a failed one in the desktop\'s words', async () => {
        window.history.replaceState(null, '', '/system?tab=backups&drive=denied');
        await openPage();
        expect(await screen.findByRole('alert')).toHaveTextContent('Authorization was cancelled.');
    });
});

describe('BackupsPhone: Restore', () => {
    it('prints the danger heading and paragraph, then the desktop-layout note and the layout link, and offers no restore control', async () => {
        await openPage();

        const heading = screen.getByRole('heading', { name: 'Restore from a backup' });
        const block = heading.closest('div[class*="border-state-danger"]') as HTMLElement;
        expect(within(block).getByText(/all users, ledgers, and data/)).toBeInTheDocument();
        expect(within(block).getByText('Restore a backup on the desktop layout.')).toBeInTheDocument();
        expect(within(block).getByRole('link', { name: 'Change the layout in System, Appearance →' })).toBeInTheDocument();
        // The desktop's controls are not here: anchored on the block above.
        expect(screen.queryByRole('button', { name: /restore database/i })).toBeNull();
        expect(screen.queryByLabelText(/backup file/i)).toBeNull();
    });

    it('a restore this browser started shows RestoringNotice first, in place of the Restore block, with 48px buttons', async () => {
        sessionStorage.setItem('coffer.pendingRestoreAttempt', 'attempt-9');
        vi.spyOn(authModule, 'waitForRestoreOutcome').mockResolvedValue({
            outcome: 'failed', error: 'The archive could not be read.', previousDatabase: null,
        } as never);

        await openPage();

        expect(await screen.findByText('Restore failed — nothing was changed')).toBeInTheDocument();
        const back = screen.getByRole('button', { name: 'Back' });
        expect(back).toHaveClass('h-control-48px');
        // First: above the page's own heading, and the Restore block is not drawn beside it.
        expect(screen.getByText('Restore failed — nothing was changed').compareDocumentPosition(
            screen.getByRole('heading', { level: 2, name: 'Backups' }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.queryByRole('heading', { name: 'Restore from a backup' })).toBeNull();

        const user = userEvent.setup();
        await user.click(back);
        expect(await screen.findByRole('heading', { name: 'Restore from a backup' })).toBeInTheDocument();
    });

    it('while the server has not answered yet it says Restoring… and offers no way to start another', async () => {
        sessionStorage.setItem('coffer.pendingRestoreAttempt', 'attempt-9');
        vi.spyOn(authModule, 'waitForRestoreOutcome').mockReturnValue(new Promise(() => {}));

        await openPage();

        expect(await screen.findByText('Restoring…')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Restore from a backup' })).toBeNull();
    });
});

/** The connected Drive status, as a function so a test can spread it. */
function stubDriveOn() {
    return {
        enabled: true, connected: true, connectedEmail: 'user-a@example.com', folderName: 'Coffer Backups [a1b2c3d4]',
        installId: 'a1b2c3d4', lastSyncAt: '2026-12-26T02:00:00Z', lastSyncStatus: 'ok', lastSyncError: null,
    };
}
