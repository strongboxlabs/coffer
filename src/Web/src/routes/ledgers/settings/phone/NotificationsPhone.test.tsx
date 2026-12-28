import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import { monitorLabel } from '../notificationsModel';
import {
    HEARTBEAT, NOTIFICATION_SETTINGS, ROUTES, installRestHarness, problemEvent, renderSection, roleSettled, serveRest, target,
    writes, type Role,
} from './settingsRestFixtures';

// Settings, Notifications on a phone (ADR-0135 D1): the desktop panel's other drawing over
// `useLedgerNotifications`. What is drawn and who is offered what are held here; the writes are held equal to
// the desktop's in `NotificationsPhone.contract.test.tsx`. No money is written. Every name and URL is synthetic.

installRestHarness();

afterEach(() => { cleanup(); });

const BEATER = target('t2', {
    subscriberKey: 'heartbeat', displayName: 'Pinger A', monitors: 'snapshot', minSeverity: 'warning',
});

async function open(role: Role = 'owner', served: Parameters<typeof serveRest>[0] = {}) {
    const stub = serveRest({ role, ...served });
    const view = renderSection('phone', 'notifications');
    await screen.findByText(/Message target t1/);
    await roleSettled(view.queryClient);
    return { stub, ...view };
}

describe('what the section draws', () => {
    it('says where events go, with the desktop\'s paragraph and the job nothing is watching', async () => {
        await open();

        expect(screen.getByRole('heading', { level: 2, name: 'Notifications' })).toBeInTheDocument();
        expect(screen.getByText(/This ledger reports to its own targets only/)).toBeInTheDocument();
        expect(screen.getByText(/Nothing is watching for: quote-refresh\./)).toBeInTheDocument();
    });

    it('says a ledger with no targets reports nothing anywhere, and "None yet."', async () => {
        serveRest({ role: 'owner', notifications: { subscribers: [], monitorCoverage: {}, monitorsWatchingNothing: [] } });
        renderSection('phone', 'notifications');

        expect(await screen.findByText('None yet.')).toBeInTheDocument();
        expect(screen.getByText(/This ledger currently reports nothing anywhere/)).toBeInTheDocument();
    });

    it('says a job that is not scheduled is watched by a switch', async () => {
        serveRest({
            role: 'owner',
            notifications: { ...NOTIFICATION_SETTINGS, subscribers: [target('t1'), BEATER], monitorsWatchingNothing: ['snapshot'] },
            providers: [{ ...HEARTBEAT }],
        });
        renderSection('phone', 'notifications');

        expect(await screen.findByText(/Watching a job that is not scheduled: snapshot\./)).toBeInTheDocument();
    });

    it('describes a message target and a heartbeat target in their own terms, and draws no URL', async () => {
        serveRest({
            role: 'owner',
            notifications: {
                ...NOTIFICATION_SETTINGS,
                subscribers: [
                    target('t1', { topics: ['backup', 'sync'] }),
                    BEATER,
                    // The server never sends a URL back; a card that drew whatever a row carried would show it.
                    { ...target('t3', { displayName: 'Chat C' }), url: 'https://hook.invalid/secret-token' } as ReturnType<typeof target>,
                ],
            },
        });
        renderSection('phone', 'notifications');

        expect(await screen.findByText('at warning and above · backup, sync')).toBeInTheDocument();
        expect(screen.getByText('at warning and above · all topics')).toBeInTheDocument();
        expect(screen.getByText(`watches ${monitorLabel('snapshot')} · pings on success, /fail on failure`)).toBeInTheDocument();
        expect(screen.getByText(/Pinger A/)).toBeInTheDocument();
        expect(screen.queryByText(/https?:\/\//)).toBeNull();
        // The ledger's panel draws no "delivering" line.
        expect(screen.queryByText('delivering')).toBeNull();
        expect(screen.queryByText('nothing delivered yet')).toBeNull();
    });

    it('says how many times a failing target failed, and why', async () => {
        serveRest({
            role: 'owner',
            notifications: {
                ...NOTIFICATION_SETTINGS,
                subscribers: [target('t1', { consecutiveFailures: 3, lastError: '401 Unauthorized' })],
            },
        });
        renderSection('phone', 'notifications');

        expect(await screen.findByText(/3 consecutive failures — 401 Unauthorized/)).toBeInTheDocument();
    });

    it('says when the targets could not be read, and does not say nothing is watching', async () => {
        serveRest({ role: 'owner' }).on('GET', ROUTES.notifications, problem(500, 'Down.'));
        renderSection('phone', 'notifications');

        expect(await screen.findByText('Down.')).toBeInTheDocument();
        expect(screen.queryByText(/Nothing is watching for/)).toBeNull();
        expect(screen.queryByText(/currently reports nothing anywhere/)).toBeNull();
    });
});

describe('who can add and remove', () => {
    it('an owner has Add a target and Remove on each target', async () => {
        await open('owner');

        expect(screen.getByRole('button', { name: 'Add a target' })).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1);
        expect(screen.queryByText(/Only an owner of this ledger can add or remove/)).toBeNull();
    });

    it.each(['editor', 'viewer'] as const)('%s reads the targets, is told who can change them, and has no Add or Remove', async (role) => {
        await open(role);

        expect(screen.getByText('Only an owner of this ledger can add or remove where it reports.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Add a target' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    });

    it('Remove acts at once: one DELETE, no dialog', async () => {
        const user = userEvent.setup();
        const { stub } = await open('owner');

        await user.click(screen.getByRole('button', { name: 'Remove' }));

        await waitFor(() => expect(stub.callsTo('DELETE', ROUTES.subscriber)).toHaveLength(1));
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('the Add a target sheet', () => {
    async function openSheet(user: ReturnType<typeof userEvent.setup>) {
        await user.click(screen.getByRole('button', { name: 'Add a target' }));
        return screen.findByRole('dialog', { name: 'Add a target' });
    }

    async function pick(user: ReturnType<typeof userEvent.setup>, form: HTMLElement, row: RegExp, dialog: string, option: string) {
        await user.click(within(form).getByRole('button', { name: row }));
        await user.click(within(await screen.findByRole('dialog', { name: dialog })).getByRole('button', { name: option }));
    }

    it('opens with Add target off, opens no write, and has the Name field the ledger form keeps', async () => {
        const user = userEvent.setup();
        const { stub } = await open('owner');

        const form = await openSheet(user);

        expect(within(form).getByRole('button', { name: 'Add target' })).toBeDisabled();
        expect(within(form).getByLabelText(/^Name/)).toBeInTheDocument();
        expect(within(form).getByText('Stored encrypted and never shown again.')).toBeInTheDocument();
        // The deployment's form has this box; a ledger's does not.
        expect(within(form).queryByText(/Also send upgrade notices/)).toBeNull();
        expect(writes(stub)).toEqual([]);
    });

    it('is turned on by a provider and a URL, and a message provider says it cannot tell of silence', async () => {
        const user = userEvent.setup();
        await open('owner');
        const form = await openSheet(user);

        await pick(user, form, /^Provider/, 'Provider', 'Message provider A');
        expect(within(form).getByText(/This target cannot tell you when something fails to happen\./)).toBeInTheDocument();
        expect(within(form).getByRole('button', { name: 'Add target' })).toBeDisabled();
        await user.type(within(form).getByLabelText(/^URL/), 'https://hook.invalid/a1');

        expect(within(form).getByRole('button', { name: 'Add target' })).toBeEnabled();
    });

    it('a heartbeat provider asks for the job and offers no floor', async () => {
        const user = userEvent.setup();
        await open('owner');
        const form = await openSheet(user);

        await pick(user, form, /^Provider/, 'Provider', 'Heartbeat provider A — detects silence');

        expect(within(form).getByRole('button', { name: /^Watches/ })).toBeInTheDocument();
        expect(within(form).queryByRole('button', { name: /^Send at/ })).toBeNull();
        expect(within(form).getByText(/There is no severity to choose/)).toBeInTheDocument();
    });

    it('closes when the add has gone through, and the URL is not there when it is opened again', async () => {
        const user = userEvent.setup();
        const { stub } = await open('owner');
        let form = await openSheet(user);
        await pick(user, form, /^Provider/, 'Provider', 'Message provider A');
        await user.type(within(form).getByLabelText(/^URL/), 'https://hook.invalid/a1');

        await user.click(within(form).getByRole('button', { name: 'Add target' }));

        await waitFor(() => expect(stub.callsTo('POST', ROUTES.subscribers)).toHaveLength(1));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a target' })).toBeNull());
        form = await openSheet(user);
        expect((within(form).getByLabelText(/^URL/) as HTMLInputElement).value).toBe('');
    });

    it('a refusal is said in the sheet, which stays open with what was typed', async () => {
        const user = userEvent.setup();
        const { stub } = await open('owner');
        stub.on('POST', ROUTES.subscribers, problem(422, 'That URL is not allowed.'));
        const form = await openSheet(user);
        await pick(user, form, /^Provider/, 'Provider', 'Message provider A');
        await user.type(within(form).getByLabelText(/^URL/), 'https://hook.invalid/a1');

        await user.click(within(form).getByRole('button', { name: 'Add target' }));

        expect(await within(form).findByText('That URL is not allowed.')).toBeInTheDocument();
        expect(screen.getByRole('dialog', { name: 'Add a target' })).toBeInTheDocument();
        expect((within(form).getByLabelText(/^URL/) as HTMLInputElement).value).toBe('https://hook.invalid/a1');
    });

    it('Cancel closes it and sends nothing', async () => {
        const user = userEvent.setup();
        const { stub } = await open('owner');
        const form = await openSheet(user);
        await pick(user, form, /^Provider/, 'Provider', 'Message provider A');
        await user.type(within(form).getByLabelText(/^URL/), 'https://hook.invalid/a1');

        await user.click(within(form).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a target' })).toBeNull());
        expect(writes(stub)).toEqual([]);
    });

    it('a refusal does not outlast the sheet: opened again, it says nothing', async () => {
        const user = userEvent.setup();
        const { stub } = await open('owner');
        stub.on('POST', ROUTES.subscribers, problem(422, 'That URL is not allowed.'));
        let form = await openSheet(user);
        await pick(user, form, /^Provider/, 'Provider', 'Message provider A');
        await user.type(within(form).getByLabelText(/^URL/), 'https://hook.invalid/a1');
        await user.click(within(form).getByRole('button', { name: 'Add target' }));
        await within(form).findByText('That URL is not allowed.');
        await user.click(within(form).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a target' })).toBeNull());

        form = await openSheet(user);

        expect(within(form).queryByText('That URL is not allowed.')).toBeNull();
    });
});

describe('Recent problems', () => {
    it('says "Nothing open" when every finding is settled, and marks each as resolved', async () => {
        await open('owner', { events: [problemEvent('e1', { resolvedAt: '2026-12-24T20:00:00Z' })] });

        expect(await screen.findByText('Nothing open')).toBeInTheDocument();
        expect(screen.getByText('Drift e1.')).toBeInTheDocument();
        expect(screen.getByText('resolved')).toBeInTheDocument();
    });

    it('counts what is open, in the severity of the worst', async () => {
        await open('owner', {
            events: [
                problemEvent('e1'),
                problemEvent('e2', { severity: 'critical', eventKey: 'backup.failed', topic: 'backup' }),
                problemEvent('e3', { resolvedAt: '2026-12-24T20:00:00Z' }),
            ],
        });

        const pill = await screen.findByText('2 open');
        expect(pill.className).toMatch(/state-danger/);
    });

    it('says none are recorded, and is not a claim that nothing happened', async () => {
        await open('owner', { events: [] });

        expect(await screen.findByText(/No warnings or problems recorded\./)).toBeInTheDocument();
        expect(screen.queryByText(/\d+ open/)).toBeNull();
    });

    it('says the list could not be fetched, rather than that there are no problems', async () => {
        serveRest({ role: 'owner' }).on('GET', ROUTES.events, problem(500, 'Down.'));
        renderSection('phone', 'notifications');

        expect(await screen.findByText(/Could not load recent problems\./)).toBeInTheDocument();
        expect(screen.queryByText(/No warnings or problems recorded/)).toBeNull();
        expect(screen.queryByText(/\d+ open|Nothing open/)).toBeNull();
    });

    it('offers an editor "Check and repair" on an open drift finding, which asks General to run the check', async () => {
        await open('editor', { events: [problemEvent('e1')] });

        const link = await screen.findByRole('link', { name: 'Check and repair' });
        expect(link).toHaveAttribute('href', expect.stringMatching(/\/settings\?.*check=true/));
        expect(screen.queryByRole('link', { name: 'Details' })).toBeNull();
    });

    it('offers a viewer "Details", which names the General section', async () => {
        await open('viewer', { events: [problemEvent('e1')] });

        const link = await screen.findByRole('link', { name: 'Details' });
        expect(link).toHaveAttribute('href', expect.stringMatching(/\/settings\?.*tab=general/));
        expect(link.getAttribute('href')).not.toMatch(/check=/);
        expect(screen.queryByRole('link', { name: 'Check and repair' })).toBeNull();
    });

    it('offers no link on a settled drift finding or on a finding of another kind', async () => {
        await open('owner', {
            events: [
                problemEvent('e1', { resolvedAt: '2026-12-24T20:00:00Z' }),
                problemEvent('e2', { eventKey: 'backup.failed', topic: 'backup', summary: 'A backup failed.' }),
            ],
        });

        await screen.findByText('A backup failed.');
        expect(screen.queryByRole('link', { name: /Check and repair|Details/ })).toBeNull();
    });
});
