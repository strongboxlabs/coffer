import { describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem, type FetchStub } from '@/lib/annotations/fetchStub';

import { formatSnapshotDateTime } from '../snapshotModel';
import {
    SAMPLE_SNAPSHOTS, currentStub, installSettingsHarness, renderSection, serveSettings, writes, type Layout,
} from './settingsPhoneFixtures';

/**
 * The snapshot flows' write contract, mocked at `fetch` (ADR-0135 D1): every flow is run on the desktop's
 * panel and dialogs and on the phone's section and sheets over the same stub, and the requests each sent
 * (method, URL and body) are held equal. The phone reads the desktop's own hooks, so this is the proof
 * that a snapshot is made, restored and deleted, and its schedule saved, one way whichever layout draws it.
 *
 * No money is written here: a snapshot carries a note and a schedule a time. So the boundary matrix does
 * not apply, and what is held is body equality plus the rules a body carries: a blank note is sent as
 * null, a note is trimmed, and the schedule is saved whole. Every name is synthetic.
 */

installSettingsHarness();

type User = ReturnType<typeof userEvent.setup>;

/** The section is drawn, the reader's role read and the first card shown. */
async function settled() {
    await screen.findByText(formatSnapshotDateTime(SAMPLE_SNAPSHOTS[0]!.createdAt));
    await screen.findByRole('button', { name: '+ Create snapshot' });
}

/** Takes one of a card's actions: the desktop's are buttons in the row, the phone's are in the kebab's sheet. */
async function onCard(user: User, layout: Layout, index: number, action: 'Restore' | 'Delete') {
    const snapshot = SAMPLE_SNAPSHOTS[index]!;
    const card = screen.getAllByRole('listitem')[index]!;
    if (layout === 'desktop') {
        await user.click(within(card).getByRole('button', { name: action }));
    } else {
        const when = formatSnapshotDateTime(snapshot.createdAt);
        await user.click(within(card).getByRole('button', { name: `Actions for the snapshot from ${when}` }));
        await user.click(within(await screen.findByRole('dialog', { name: when })).getByRole('button', { name: action }));
    }
}

interface Flow {
    name: string;
    /** How many writes it sends. */
    sends: number;
    prepare?: (stub: FetchStub) => void;
    run: (user: User, layout: Layout) => Promise<void>;
}

const FLOWS: Flow[] = [
    {
        name: 'create a snapshot with a note',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: '+ Create snapshot' }));
            const dialog = await screen.findByRole('dialog', { name: 'Create snapshot' });
            await user.type(within(dialog).getByLabelText('Description (optional)'), 'before a bulk edit');
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
    },
    {
        name: 'create a snapshot with a note that needs trimming',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: '+ Create snapshot' }));
            const dialog = await screen.findByRole('dialog', { name: 'Create snapshot' });
            await user.type(within(dialog).getByLabelText('Description (optional)'), '   spaced out  ');
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
    },
    {
        name: 'create a snapshot with no note, sent as null',
        sends: 1,
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: '+ Create snapshot' }));
            const dialog = await screen.findByRole('dialog', { name: 'Create snapshot' });
            await user.type(within(dialog).getByLabelText('Description (optional)'), '   ');
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
        },
    },
    {
        name: 'create a snapshot the server refuses at the cap: one request, one refusal',
        sends: 1,
        prepare: (stub) => { stub.on('POST', /\/snapshots$/, problem(422, 'At the cap.', 'snapshot-manual-at-cap')); },
        run: async (user) => {
            await user.click(screen.getByRole('button', { name: '+ Create snapshot' }));
            const dialog = await screen.findByRole('dialog', { name: 'Create snapshot' });
            await user.click(within(dialog).getByRole('button', { name: 'Create' }));
            expect(await within(dialog).findByRole('alert'))
                .toHaveTextContent('Delete a snapshot first — this ledger has 5 already.');
        },
    },
    {
        name: 'restore a snapshot',
        sends: 1,
        run: async (user, layout) => {
            await onCard(user, layout, 0, 'Restore');
            const dialog = await screen.findByRole('dialog', { name: 'Restore from snapshot?' });
            await user.click(within(dialog).getByRole('checkbox'));
            await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
            await screen.findByRole('dialog', { name: 'Restore complete' });
        },
    },
    {
        name: 'a restore the server refuses sends one request, and a retry sends one more',
        sends: 2,
        prepare: (stub) => { stub.on('POST', /\/restore$/, problem(500, 'The server stopped.')); },
        run: async (user, layout) => {
            await onCard(user, layout, 1, 'Restore');
            const dialog = await screen.findByRole('dialog', { name: 'Restore from snapshot?' });
            await user.click(within(dialog).getByRole('checkbox'));
            await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
            const failed = await screen.findByRole('dialog', { name: 'Restore failed' });
            await user.click(within(failed).getByRole('button', { name: 'Try again' }));
            await waitFor(() => expect(currentStub().callsTo('POST', /\/restore$/)).toHaveLength(2));
        },
    },
    {
        name: 'restore without ticking the box sends nothing',
        sends: 0,
        run: async (user, layout) => {
            await onCard(user, layout, 0, 'Restore');
            const dialog = await screen.findByRole('dialog', { name: 'Restore from snapshot?' });
            await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
            expect(within(dialog).getByRole('button', { name: 'Restore' })).toBeDisabled();
        },
    },
    {
        name: 'delete a snapshot',
        sends: 1,
        run: async (user, layout) => {
            await onCard(user, layout, 1, 'Delete');
            const dialog = await screen.findByRole('dialog', { name: 'Delete snapshot?' });
            await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
            await waitFor(() => expect(currentStub().callsTo('DELETE', /\/snapshots\//)).toHaveLength(1));
        },
    },
    {
        name: 'cancel a delete',
        sends: 0,
        run: async (user, layout) => {
            await onCard(user, layout, 1, 'Delete');
            const dialog = await screen.findByRole('dialog', { name: 'Delete snapshot?' });
            await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        },
    },
    {
        name: 'switch the daily schedule on',
        sends: 1,
        run: async (user) => {
            await user.click(await screen.findByRole('checkbox', { name: 'Take an automatic snapshot each day' }));
            await waitFor(() => expect(currentStub().callsTo('PUT', /\/schedules\/snapshot$/)).toHaveLength(1));
        },
    },
];

/** Every write a flow sent, on one layout. */
async function sent(flow: Flow, layout: Layout) {
    serveSettings({ role: 'owner' });
    flow.prepare?.(currentStub());
    renderSection(layout, 'snapshots');
    await settled();
    await flow.run(userEvent.setup(), layout);
    // Let a request the last press started reach the stub before it is read.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const out = writes(currentStub());
    cleanup();
    currentStub().calls.splice(0);
    return out;
}

describe('the snapshot flows send the same requests on both layouts', () => {
    it.each(FLOWS)('$name', async (flow) => {
        const desktop = await sent(flow, 'desktop');
        const phone = await sent(flow, 'phone');

        expect(desktop).toHaveLength(flow.sends);
        expect(phone).toEqual(desktop);
    });
});

describe('what the bodies carry', () => {
    it('a note is trimmed and a blank one is null, as the desktop sends them', async () => {
        const note = await sent(FLOWS[1]!, 'phone');
        expect(note[0]).toMatchObject({ method: 'POST', path: '/api/ledgers/:ledger/snapshots', body: { description: 'spaced out' } });
        const blank = await sent(FLOWS[2]!, 'phone');
        expect(blank[0]!.body).toEqual({ description: null });
    });

    it('a restore posts to the snapshot\'s own path, with no body', async () => {
        const restore = await sent(FLOWS[4]!, 'phone');
        expect(restore).toEqual([{ method: 'POST', path: '/api/ledgers/:ledger/snapshots/s-auto/restore', body: undefined }]);
    });

    it('the schedule is saved whole: on, the hour and minute read, and the zone', async () => {
        const save = await sent(FLOWS[FLOWS.length - 1]!, 'phone');
        expect(save).toHaveLength(1);
        expect(save[0]).toMatchObject({
            method: 'PUT', path: '/api/ledgers/:ledger/schedules/snapshot',
            body: { enabled: true, hourLocal: 3, minuteLocal: 1 },
        });
        expect(typeof (save[0]!.body as { timezone: unknown }).timezone).toBe('string');
    });
});
