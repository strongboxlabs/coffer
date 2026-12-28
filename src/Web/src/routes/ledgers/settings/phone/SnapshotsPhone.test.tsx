import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';
import { formatBytes } from '@/lib/format';

import { formatSnapshotDateTime } from '../snapshotModel';
import {
    SAMPLE_SNAPSHOTS, currentStub, installSettingsHarness, renderSection, serveSettings, snap, type Role,
} from './settingsPhoneFixtures';

// The phone's Snapshots section (ADR-0037 slice 2, ADR-0135 D1): what it draws and does over the desktop
// panel's hooks. The writes' bodies against the desktop's are held in SnapshotsPhone.contract.test.tsx.
// Every name and figure is synthetic.

installSettingsHarness();

const whenOf = (id: string) => formatSnapshotDateTime(SAMPLE_SNAPSHOTS.find((s) => s.id === id)!.createdAt);
const kebab = (when: string) => screen.queryByRole('button', { name: `Actions for the snapshot from ${when}` });

/** The section, once the list is drawn. */
async function open(role: Role = 'owner', snapshots = SAMPLE_SNAPSHOTS) {
    serveSettings({ role, snapshots });
    renderSection('phone', 'snapshots');
    await screen.findByText(`${formatSnapshotDateTime(snapshots[0]!.createdAt)}`);
    // The reader's role is read after the list: the controls appear with it.
    if (role !== 'viewer') await screen.findByRole('button', { name: /^\+ Create snapshot/ });
    else await screen.findByText(/Server-side checkpoints of this ledger's data\. Up to 5 per ledger\./);
}

const fiveManual = Array.from({ length: 5 }, (_, i) =>
    snap(`m${i}`, { kind: 'manual', createdAt: `2026-09-0${i + 1}T10:00:00Z` }));

describe('SnapshotsPhone: what it draws', () => {
    it('draws the heading, the intro and a card for each snapshot with its kind, note, size and schema', async () => {
        await open();

        expect(screen.getByRole('heading', { level: 2, name: 'Snapshots' })).toBeInTheDocument();
        expect(screen.getByText(/Create one before a bulk edit or an import you might want to undo/)).toBeInTheDocument();
        expect(screen.getByText(/A snapshot can only be restored on the same app version that made it/)).toBeInTheDocument();

        const cards = screen.getAllByRole('listitem');
        expect(cards).toHaveLength(3);
        const auto = cards[0]!;
        expect(auto).toHaveTextContent(whenOf('s-auto'));
        expect(auto).toHaveTextContent('auto');
        expect(within(auto).getByText('System-generated')).toBeInTheDocument();
        expect(auto).toHaveTextContent(`${formatBytes(23_400_000)} stored`);

        const note = cards[1]!;
        expect(note).toHaveTextContent('manual');
        expect(within(note).getByText('"before import"')).toBeInTheDocument();
        expect(note).toHaveTextContent('schema 230_flip_header_overrides_to_originals.sql');
    });

    it('says a snapshot an upgrade retired can no longer be restored, and that Delete is still there for an editor', async () => {
        await open('editor');
        const old = screen.getAllByRole('listitem')[2]!;
        expect(old).toHaveTextContent('Retired by an app upgrade — it can no longer be restored. Delete is still available.');
    });

    it('says "No snapshots yet." with the way to take one', async () => {
        serveSettings({ snapshots: [] });
        renderSection('phone', 'snapshots');
        expect(await screen.findByText('No snapshots yet.')).toBeInTheDocument();
        expect(screen.getByText(/to take one,/)).toBeInTheDocument();
    });

    it('says the list could not be read', async () => {
        serveSettings();
        currentStub().on('GET', /\/snapshots$/, problem(500, 'Server error.'));
        renderSection('phone', 'snapshots');
        expect(await screen.findByRole('alert')).toHaveTextContent('Server error.');
    });
});

describe('SnapshotsPhone: who may do what', () => {
    it('an owner has Create, the schedule and a kebab on every card', async () => {
        await open('owner');
        expect(screen.getByRole('button', { name: '+ Create snapshot' })).toBeEnabled();
        expect(screen.getByLabelText('Daily run time')).toBeInTheDocument();
        for (const id of ['s-auto', 's-note', 's-old']) expect(kebab(whenOf(id))).toBeInTheDocument();
    });

    it('an owner is offered Restore where the snapshot can be restored, and Delete', async () => {
        const user = userEvent.setup();
        await open('owner');

        await user.click(kebab(whenOf('s-auto'))!);
        const sheet = await screen.findByRole('dialog', { name: whenOf('s-auto') });
        expect(within(sheet).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent))
            .toEqual(['Close', 'Restore', 'Delete']);
    });

    it('a snapshot an upgrade retired is offered Delete alone, and Restore is left out, not disabled', async () => {
        const user = userEvent.setup();
        await open('owner');

        await user.click(kebab(whenOf('s-old'))!);
        const sheet = await screen.findByRole('dialog', { name: whenOf('s-old') });
        // Anchored on what the sheet does offer, then the absence.
        expect(within(sheet).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
        expect(within(sheet).queryByRole('button', { name: 'Restore' })).toBeNull();
    });

    it('an editor is offered Delete and no Restore, which replaces the data and is the owner\'s', async () => {
        const user = userEvent.setup();
        await open('editor');

        await user.click(kebab(whenOf('s-auto'))!);
        const sheet = await screen.findByRole('dialog', { name: whenOf('s-auto') });
        expect(within(sheet).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
        expect(within(sheet).queryByRole('button', { name: 'Restore' })).toBeNull();
        expect(screen.getByRole('button', { name: '+ Create snapshot' })).toBeInTheDocument();
        expect(screen.getByLabelText('Daily run time')).toBeInTheDocument();
    });

    it('a viewer reads the list: no kebab, no Create, no schedule, and the short intro', async () => {
        await open('viewer');

        // Anchored on the card the viewer does see.
        expect(screen.getAllByRole('listitem')).toHaveLength(3);
        expect(screen.queryAllByRole('button', { name: /^Actions for the snapshot/ })).toHaveLength(0);
        expect(screen.queryByRole('button', { name: /Create snapshot/ })).toBeNull();
        expect(screen.queryByLabelText('Daily run time')).toBeNull();
        expect(screen.queryByText(/A snapshot can only be restored on the same app version/)).toBeNull();
        // The retired card names no Delete for a reader who has none.
        expect(screen.getAllByRole('listitem')[2]).not.toHaveTextContent('Delete is still available.');
    });
});

describe('SnapshotsPhone: the cap of five', () => {
    it('turns Create off at five, with the reason as a hint line under it', async () => {
        await open('owner', fiveManual);
        const create = screen.getByRole('button', { name: '+ Create snapshot' });
        expect(create).toBeDisabled();
        expect(screen.getByText('Delete a snapshot first — this ledger has 5 already.')).toBeInTheDocument();
    });

    it('says auto-snapshots are paused when five manual ones fill the pool', async () => {
        await open('owner', fiveManual);
        expect(screen.getByRole('status')).toHaveTextContent('Auto-snap paused. 5 manual snapshots fill the pool — delete one to resume scheduled auto-coverage.');
    });

    it('does not say so when an automatic one is among the five', async () => {
        await open('owner', [snap('a0', { createdAt: '2026-09-09T10:00:00Z' }), ...fiveManual.slice(1)]);
        // Anchored on the cap hint, which this state also draws.
        expect(screen.getByText('Delete a snapshot first — this ledger has 5 already.')).toBeInTheDocument();
        expect(screen.queryByRole('status')).toBeNull();
    });
});

describe('SnapshotsPhone: Create snapshot', () => {
    it('opens a sheet with the description field, and sends the note, trimmed, then reads the list again', async () => {
        const user = userEvent.setup();
        await open('owner');

        await user.click(screen.getByRole('button', { name: '+ Create snapshot' }));
        const sheet = await screen.findByRole('dialog', { name: 'Create snapshot' });
        const field = within(sheet).getByLabelText('Description (optional)');
        expect(field).toHaveAttribute('maxlength', '200');
        expect(field).toHaveAttribute('placeholder', 'e.g. before MD-import');
        await user.type(field, '  before a bulk edit ');
        await user.click(within(sheet).getByRole('button', { name: 'Create' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const sent = currentStub().callsTo('POST', /\/snapshots$/);
        expect(sent).toHaveLength(1);
        expect(sent[0]!.body).toEqual({ description: 'before a bulk edit' });
        expect(currentStub().callsTo('GET', /\/snapshots$/).length).toBeGreaterThanOrEqual(2);
    });

    it('sends no description for a blank field, and Enter creates', async () => {
        const user = userEvent.setup();
        await open('owner');

        await user.click(screen.getByRole('button', { name: '+ Create snapshot' }));
        const sheet = await screen.findByRole('dialog', { name: 'Create snapshot' });
        await user.type(within(sheet).getByLabelText('Description (optional)'), '   {Enter}');

        await waitFor(() => expect(currentStub().callsTo('POST', /\/snapshots$/)).toHaveLength(1));
        expect(currentStub().callsTo('POST', /\/snapshots$/)[0]!.body).toEqual({ description: null });
    });

    it('says what the server refused with, in the desktop\'s words, and keeps the sheet', async () => {
        const user = userEvent.setup();
        await open('owner');
        currentStub().on('POST', /\/snapshots$/, problem(422, 'At the cap.', 'snapshot-manual-at-cap'));

        await user.click(screen.getByRole('button', { name: '+ Create snapshot' }));
        const sheet = await screen.findByRole('dialog', { name: 'Create snapshot' });
        await user.click(within(sheet).getByRole('button', { name: 'Create' }));

        expect(await within(sheet).findByRole('alert')).toHaveTextContent('Delete a snapshot first — this ledger has 5 already.');
        expect(screen.getByRole('dialog', { name: 'Create snapshot' })).toBeInTheDocument();
    });

    it('holds Close and Escape while the create is in flight, and the backdrop does nothing at any time', async () => {
        const user = userEvent.setup();
        await open('owner');
        let release!: () => void;
        const held = new Promise<unknown>((resolve) => { release = () => resolve({ snapshot: snap('s-new', { kind: 'manual' }) }); });
        currentStub().on('POST', /\/snapshots$/, () => held);

        await user.click(screen.getByRole('button', { name: '+ Create snapshot' }));
        const sheet = await screen.findByRole('dialog', { name: 'Create snapshot' });
        await user.click(sheet.parentElement!.parentElement!);
        expect(screen.getByRole('dialog', { name: 'Create snapshot' })).toBeInTheDocument();

        await user.click(within(sheet).getByRole('button', { name: 'Create' }));
        await user.keyboard('{Escape}');
        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        expect(screen.getByRole('dialog', { name: 'Create snapshot' })).toBeInTheDocument();
        expect(currentStub().callsTo('POST', /\/snapshots$/)).toHaveLength(1);

        await act(async () => { release(); });
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
});

describe('SnapshotsPhone: Restore', () => {
    async function openRestore(id = 's-auto') {
        const user = userEvent.setup();
        await open('owner');
        await user.click(kebab(whenOf(id))!);
        const actions = await screen.findByRole('dialog', { name: whenOf(id) });
        await user.click(within(actions).getByRole('button', { name: 'Restore' }));
        const sheet = await screen.findByRole('dialog', { name: 'Restore from snapshot?' });
        return { user, sheet };
    }

    it('warns, names the snapshot, and keeps Restore off until the box is ticked', async () => {
        const { user, sheet } = await openRestore('s-note');

        expect(within(sheet).getByText(/This replaces your current ledger state/)).toBeInTheDocument();
        expect(sheet).toHaveTextContent('"before import"');
        expect(sheet).toHaveTextContent('230_flip_header_overrides_to_originals.sql');
        const restore = within(sheet).getByRole('button', { name: 'Restore' });
        expect(restore).toBeDisabled();

        const box = within(sheet).getByRole('checkbox', { name: 'I understand this will replace the current ledger data.' });
        expect(box).toHaveClass('size-icon-lg');
        await user.click(box);
        expect(restore).toBeEnabled();
        expect(currentStub().callsTo('POST', /\/restore$/)).toHaveLength(0);
    });

    it('restores, says so with the snapshot\'s labels, and Done hands over and reads the lists again', async () => {
        const { user, sheet } = await openRestore();
        await user.click(within(sheet).getByRole('checkbox'));
        await user.click(within(sheet).getByRole('button', { name: 'Restore' }));

        const done = await screen.findByRole('dialog', { name: 'Restore complete' });
        expect(within(done).getByText('Ledger restored from snapshot.')).toBeInTheDocument();
        expect(within(done).getByText('Navigate to a register to see the restored state.')).toBeInTheDocument();
        expect(currentStub().callsTo('POST', /\/s-auto\/restore$/)).toHaveLength(1);
        // Nothing closes by itself, and Done has focus.
        const button = within(done).getByRole('button', { name: 'Done' });
        await waitFor(() => expect(button).toHaveFocus());

        const reads = currentStub().callsTo('GET', /\/snapshots$/).length;
        await user.click(button);
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(currentStub().callsTo('GET', /\/snapshots$/).length).toBeGreaterThan(reads));
    });

    it.each([
        ['snapshot-schema-version-mismatch', 'This snapshot was taken on a different schema version; restore is not supported in this release.'],
        ['snapshot-payload-corrupt', "The snapshot's stored payload could not be decoded."],
    ])('a %s refusal says why and offers no Try again', async (code, words) => {
        const { user, sheet } = await openRestore();
        currentStub().on('POST', /\/restore$/, problem(422, 'Refused.', code));
        await user.click(within(sheet).getByRole('checkbox'));
        await user.click(within(sheet).getByRole('button', { name: 'Restore' }));

        const failed = await screen.findByRole('dialog', { name: 'Restore failed' });
        expect(within(failed).getByText('Restore did not complete.')).toBeInTheDocument();
        expect(within(failed).getByRole('alert')).toHaveTextContent(words);
        expect(within(failed).getByText(/Your ledger data was not changed/)).toBeInTheDocument();
        // Anchored on the Close that is there (the header's and the footer's).
        expect(within(failed).getAllByRole('button', { name: 'Close' })).toHaveLength(2);
        expect(within(failed).queryByRole('button', { name: 'Try again' })).toBeNull();
    });

    it('another failure offers Try again, which sends one restore and can land', async () => {
        const { user, sheet } = await openRestore();
        let first = true;
        currentStub().on('POST', /\/restore$/, () => {
            if (first) { first = false; return problem(500, 'The server stopped.'); }
            return undefined;
        });
        await user.click(within(sheet).getByRole('checkbox'));
        await user.click(within(sheet).getByRole('button', { name: 'Restore' }));

        const failed = await screen.findByRole('dialog', { name: 'Restore failed' });
        expect(within(failed).getByRole('alert')).toHaveTextContent('The server stopped.');
        await user.click(within(failed).getByRole('button', { name: 'Try again' }));

        expect(await screen.findByRole('dialog', { name: 'Restore complete' })).toBeInTheDocument();
        expect(currentStub().callsTo('POST', /\/restore$/)).toHaveLength(2);
    });

    it('refuses Close, Escape and the backdrop while the restore is in flight', async () => {
        const { user, sheet } = await openRestore();
        let release!: () => void;
        const held = new Promise<undefined>((resolve) => { release = () => resolve(undefined); });
        currentStub().on('POST', /\/restore$/, () => held);
        await user.click(within(sheet).getByRole('checkbox'));
        await user.click(within(sheet).getByRole('button', { name: 'Restore' }));

        await user.keyboard('{Escape}');
        await user.click(sheet.parentElement!.parentElement!);
        await user.click(within(sheet).getByRole('button', { name: 'Close' }));
        expect(screen.getByRole('dialog', { name: 'Restore from snapshot?' })).toBeInTheDocument();
        expect(currentStub().callsTo('POST', /\/restore$/)).toHaveLength(1);

        await act(async () => { release(); });
        expect(await screen.findByRole('dialog', { name: 'Restore complete' })).toBeInTheDocument();
    });

    it('Cancel leaves with nothing sent', async () => {
        const { user, sheet } = await openRestore();
        await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(currentStub().callsTo('POST', /\/restore$/)).toHaveLength(0);
    });
});

describe('SnapshotsPhone: Delete', () => {
    it('asks first in a confirm sheet, sends nothing until confirmed, then reads the list again', async () => {
        const user = userEvent.setup();
        await open('editor');

        await user.click(kebab(whenOf('s-note'))!);
        await user.click(within(await screen.findByRole('dialog', { name: whenOf('s-note') })).getByRole('button', { name: 'Delete' }));
        const confirm = await screen.findByRole('dialog', { name: 'Delete snapshot?' });
        expect(within(confirm).getByText("Delete this manual snapshot? You can't undo this.")).toBeInTheDocument();
        expect(currentStub().callsTo('DELETE', /\/snapshots\/s-note$/)).toHaveLength(0);

        const reads = currentStub().callsTo('GET', /\/snapshots$/).length;
        await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(currentStub().callsTo('DELETE', /\/snapshots\/s-note$/)).toHaveLength(1));
        await waitFor(() => expect(currentStub().callsTo('GET', /\/snapshots$/).length).toBeGreaterThan(reads));
    });

    it('Cancel sends nothing', async () => {
        const user = userEvent.setup();
        await open('editor');

        await user.click(kebab(whenOf('s-note'))!);
        await user.click(within(await screen.findByRole('dialog', { name: whenOf('s-note') })).getByRole('button', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Delete snapshot?' })).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(currentStub().callsTo('DELETE', /\/snapshots\//)).toHaveLength(0);
    });

    it('says a refused delete, in the page and not in the sheet that closed', async () => {
        const user = userEvent.setup();
        await open('editor');
        currentStub().on('DELETE', /\/snapshots\/s-note$/, problem(500, 'Could not delete.'));

        await user.click(kebab(whenOf('s-note'))!);
        await user.click(within(await screen.findByRole('dialog', { name: whenOf('s-note') })).getByRole('button', { name: 'Delete' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Delete snapshot?' })).getByRole('button', { name: 'Delete' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete.');
    });
});

describe('SnapshotsPhone: the daily schedule', () => {
    it('draws the desktop\'s switch and time on the touch form, and saves the whole schedule', async () => {
        const user = userEvent.setup();
        await open('owner');

        const time = await screen.findByLabelText('Daily run time');
        expect(time.className).toContain('h-control-48px');
        expect(screen.getByText(/oldest auto-snapshot rotates out at the 5 cap/)).toBeInTheDocument();

        await user.click(screen.getByRole('checkbox', { name: 'Take an automatic snapshot each day' }));
        await waitFor(() => expect(currentStub().callsTo('PUT', /\/schedules\/snapshot$/)).toHaveLength(1));
        expect(currentStub().callsTo('PUT', /\/schedules\/snapshot$/)[0]!.body).toMatchObject({
            enabled: true, hourLocal: 3, minuteLocal: 1,
        });
    });
});
