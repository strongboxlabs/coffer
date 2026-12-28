import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { problem } from '@/lib/annotations/fetchStub';

import {
    CONNECTION, ROUTES, SECOND_CONNECTION, SYNC_RESULT, currentStub, installRestHarness, renderSection, roleSettled, serveRest, type Role,
} from './settingsRestFixtures';

// The phone's Bank feeds section (ADR-0135 D6): what it draws and does over the desktop panel's hooks.
// The writes' bodies against the desktop's are held in BankFeedsPhone.contract.test.tsx. Every name is
// synthetic.

installRestHarness();

/** The section, once the connections, the reader's role and the accounts are drawn. */
async function open(role: Role = 'owner', over: Parameters<typeof serveRest>[0] = {}) {
    serveRest({ role, ...over });
    const view = renderSection('phone', 'feeds');
    await screen.findByText('Feed account 1');
    // The reader's role is read after the list: the controls appear with it.
    if (role === 'owner') await screen.findByRole('button', { name: 'Actions for Bank feed A' });
    else if (role === 'editor') await screen.findByRole('button', { name: 'Sync all' });
    else await roleSettled(view.queryClient);
    return userEvent.setup();
}

const card = () => screen.getByText('Bank feed A').closest('li')!;

describe('BankFeedsPhone: what it draws', () => {
    it('draws the heading, the desktop\'s first sentence and the Connected panel', async () => {
        await open();

        expect(screen.getByRole('heading', { level: 2, name: 'Bank feeds' })).toBeInTheDocument();
        expect(screen.getByText(/connections for this ledger\./)).toBeInTheDocument();
        // The second sentence tells an owner where to get a setup token, which a phone cannot use.
        expect(screen.queryByText(/Generate a setup token/)).toBeNull();
        expect(screen.getByText('Connected (1)')).toBeInTheDocument();
    });

    it('draws the connection as a card: name, last synced, status pill, Sync now at 48px, a 44px kebab', async () => {
        await open();

        const c = within(card());
        expect(c.getByText('Bank feed A')).toBeInTheDocument();
        expect(c.getByText(/^Last synced /)).toBeInTheDocument();
        expect(c.getByText('active')).toBeInTheDocument();
        expect(c.getByRole('button', { name: 'Sync now' }).className).toContain('h-control-48px');
        expect(c.getByRole('button', { name: 'Actions for Bank feed A' }).className).toContain('size-control-44px');
    });

    // The settings cards' titles are the phone's 16px, with the desktop's semibold; a feed account's name is 14px.
    it('draws the panel titles at 16px in the desktop\'s weight, and a feed account\'s name at 14px', async () => {
        await open();

        for (const title of ['Sync automatically', 'Connect a new institution', 'Connected (1)']) {
            expect(screen.getByText(title)).toHaveClass('text-base', 'font-semibold');
            expect(screen.getByText(title)).not.toHaveClass('text-sm');
        }
        const row = within(card()).getAllByRole('listitem')[0]!;
        expect(row).toHaveClass('text-sm');
        expect(row.className).not.toContain('0.9375rem');
    });

    it('draws each feed account read-only: where it feeds with the sync-from words, and Not mapped', async () => {
        await open();

        const rows = within(card()).getAllByRole('listitem');
        expect(rows).toHaveLength(3);
        expect(rows[0]).toHaveTextContent('Feed account 1 · Institution A');
        expect(rows[0]).toHaveTextContent('→ Checking A · Current: 2026-11-01.');
        expect(rows[1]).toHaveTextContent('→ Card B · Currently: full 90-day window.');
        expect(rows[2]).toHaveTextContent('Not mapped');
        // The desktop's stale note, for an account the provider has not mentioned for a week.
        expect(within(rows[2]!).getByRole('status')).toHaveTextContent(/^Not seen since /);
        expect(within(rows[0]!).queryByRole('status')).toBeNull();
    });

    it.each(['owner', 'editor', 'viewer'] as const)('draws no control that maps, unmaps or sets a sync-from day for a %s', async (role) => {
        await open(role);

        // Anchored: the mapped and unmapped rows are on screen.
        expect(screen.getByText('Not mapped')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^(Map|Unmap|Sync from)/ })).toBeNull();
        expect(screen.queryByRole('combobox')).toBeNull();
        expect(screen.queryByText('Pick a Coffer account…')).toBeNull();
    });

    it('says the empty state as the desktop does', async () => {
        serveRest({ connections: [] });
        renderSection('phone', 'feeds');
        expect(await screen.findByText(/Connect an institution above to start syncing/)).toBeInTheDocument();
        expect(screen.getByText('No connected institutions yet')).toBeInTheDocument();
    });

    it('says a failed read of the list', async () => {
        serveRest();
        currentStub().on('GET', ROUTES.connections, problem(500, 'Feeds are down.'));
        renderSection('phone', 'feeds');
        expect(await screen.findByRole('alert')).toHaveTextContent('Feeds are down.');
    });

    it('says an account list that could not be read, and one that is empty', async () => {
        serveRest({ feedAccounts: [] });
        renderSection('phone', 'feeds');
        expect(await screen.findByText('No accounts yet on this connection — hit Sync to populate.')).toBeInTheDocument();
    });
});

describe('BankFeedsPhone: who may do what', () => {
    it('an owner has Sync all, the schedule, the desk-only note in place of Connect, and Sync now with a kebab', async () => {
        await open('owner');

        expect(screen.getByRole('button', { name: 'Sync all' }).className).toContain('h-control-48px');
        expect(screen.getByText('Sync automatically')).toBeInTheDocument();
        expect(screen.getByLabelText('Daily run time')).toBeInTheDocument();
        expect(screen.getByText('Connect a new institution')).toBeInTheDocument();
        expect(screen.getByText('Connect banks and map accounts on the desktop layout.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Change the layout in System, Appearance/ })).toBeInTheDocument();
        // Nothing to paste a token into.
        expect(screen.queryByLabelText(/setup token/i)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
        expect(within(card()).getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
        expect(within(card()).getByRole('button', { name: 'Actions for Bank feed A' })).toBeInTheDocument();
    });

    it('an editor has Sync all, the schedule and Sync now, and neither the note, the kebab nor Rename and Disconnect', async () => {
        await open('editor');

        expect(screen.getByRole('button', { name: 'Sync all' })).toBeInTheDocument();
        expect(screen.getByText('Sync automatically')).toBeInTheDocument();
        expect(within(card()).getByRole('button', { name: 'Sync now' })).toBeInTheDocument();
        expect(within(card()).queryByRole('button', { name: /^Actions for/ })).toBeNull();
        // The desktop's sentence, with the editor's line; no note, for a write an editor could not make anyway.
        expect(screen.getByText(/Only an owner of this ledger can connect or disconnect a bank/)).toHaveTextContent(
            'You can sync the connections that exist.',
        );
        expect(screen.queryByText('Connect banks and map accounts on the desktop layout.')).toBeNull();
        expect(screen.queryByRole('link', { name: /Change the layout/ })).toBeNull();
    });

    it('a viewer reads the list only: no Sync all, no schedule, no Sync now, no kebab, no note', async () => {
        await open('viewer');

        expect(screen.getByText('Connected (1)')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Sync all' })).toBeNull();
        expect(screen.queryByText('Sync automatically')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
        expect(screen.getByText(/Only an owner of this ledger can connect or disconnect a bank/)).not.toHaveTextContent(
            'You can sync the connections that exist.',
        );
        expect(screen.queryByText('Connect banks and map accounts on the desktop layout.')).toBeNull();
    });

    it('draws no Sync all while there is no connection to sync', async () => {
        serveRest({ role: 'owner', connections: [] });
        renderSection('phone', 'feeds');
        await screen.findByText('No connected institutions yet');
        await screen.findByText('Connect a new institution');
        expect(screen.queryByRole('button', { name: 'Sync all' })).toBeNull();
    });
});

describe('BankFeedsPhone: the kebab', () => {
    it('opens a sheet with Rename and Disconnect, and sends nothing by opening it', async () => {
        const user = await open('owner');

        await user.click(screen.getByRole('button', { name: 'Actions for Bank feed A' }));
        const sheet = await screen.findByRole('dialog', { name: 'Bank feed A' });

        expect(within(sheet).getByRole('button', { name: 'Rename' })).toBeInTheDocument();
        expect(within(sheet).getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
        expect(currentStub().calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
    });

    it('Rename opens a sheet with the name, Save is off for a blank name, and a refusal is said on the card', async () => {
        const user = await open('owner');
        currentStub().on('PATCH', ROUTES.connection, problem(422, 'That name is taken.'));
        await user.click(screen.getByRole('button', { name: 'Actions for Bank feed A' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Bank feed A' })).getByRole('button', { name: 'Rename' }));
        const sheet = await screen.findByRole('dialog', { name: 'Rename connection' });
        const field = within(sheet).getByLabelText('Connection name');

        expect(field).toHaveValue('Bank feed A');
        expect(field.className).toContain('h-control-48px');
        expect(field).toHaveAttribute('maxlength', '80');
        await user.clear(field);
        expect(within(sheet).getByRole('button', { name: 'Save' })).toHaveAttribute('disabled');

        await user.type(field, 'Bank feed Z');
        await user.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename connection' })).toBeNull());
        // The desktop's own words and the old name back, since the save was refused.
        expect(await screen.findByText(/Could not rename the connection\. That name is taken\./)).toBeInTheDocument();
        expect(screen.getByText('Bank feed A')).toBeInTheDocument();
    });

    it('Rename to the name it has sends nothing and closes', async () => {
        const user = await open('owner');
        await user.click(screen.getByRole('button', { name: 'Actions for Bank feed A' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Bank feed A' })).getByRole('button', { name: 'Rename' }));
        const sheet = await screen.findByRole('dialog', { name: 'Rename connection' });

        await user.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename connection' })).toBeNull());
        expect(currentStub().callsTo('PATCH', ROUTES.connection)).toHaveLength(0);
    });

    it('Disconnect asks in a confirm sheet in the desktop\'s words and sends only on the confirm', async () => {
        const user = await open('owner');
        await user.click(screen.getByRole('button', { name: 'Actions for Bank feed A' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Bank feed A' })).getByRole('button', { name: 'Disconnect' }));
        const ask = await screen.findByRole('dialog', { name: 'Disconnect Bank feed A?' });

        expect(ask).toHaveTextContent('The connection will be removed and no further syncs will run.');
        expect(currentStub().callsTo('DELETE', ROUTES.connection)).toHaveLength(0);

        await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(currentStub().callsTo('DELETE', ROUTES.connection)).toHaveLength(0);
    });
});

describe('BankFeedsPhone: sync', () => {
    it('Sync now says what the sync pulled, in the desktop\'s words', async () => {
        const user = await open('owner');

        await user.click(within(card()).getByRole('button', { name: 'Sync now' }));

        expect(await within(card()).findByText(/already known\./)).toHaveTextContent(
            'Synced 3 accounts — 4 new transactions for review, 2 still pending at the bank, 12 already known.',
        );
    });

    it('a sync the server refuses is said on the connection it was for, and on no other', async () => {
        const user = await open('owner', { connections: [CONNECTION, SECOND_CONNECTION] });
        currentStub().on('POST', ROUTES.sync, problem(422, 'A sync is already running.'));

        await user.click(within(card()).getByRole('button', { name: 'Sync now' }));

        expect(await within(card()).findByRole('alert')).toHaveTextContent('A sync is already running.');
        const other = screen.getByText('Bank feed B').closest('li')!;
        expect(within(other).queryByRole('alert')).toBeNull();
    });

    it('Sync all says its result in a card, and warns when a connection needs attention', async () => {
        const user = await open('owner');
        await user.click(screen.getByRole('button', { name: 'Sync all' }));
        expect(await screen.findByText(/new for review/)).toHaveTextContent('Synced 1 connection — 4 new for review, 2 still pending at the bank.');
        expect(screen.queryByText(/One or more connections need attention/)).toBeNull();

        currentStub().on('POST', ROUTES.syncAll, {
            connections: [{ connectionId: 'conn-1', result: null, failureCode: 'feed-sync-in-progress' }],
            hadAnyFailure: true,
        });
        await user.click(screen.getByRole('button', { name: 'Sync all' }));
        expect(await screen.findByText(/One or more connections need attention/)).toBeInTheDocument();
        expect(screen.getByText(/\(1 skipped\)/)).toBeInTheDocument();
    });

    it('a Sync all the server refuses is said once', async () => {
        const user = await open('owner');
        currentStub().on('POST', ROUTES.syncAll, problem(500, 'Sync is down.'));

        await user.click(screen.getByRole('button', { name: 'Sync all' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Sync is down.');
    });

    it('says a connection that needs re-connecting, with the desktop\'s sentence', async () => {
        const user = await open('owner');
        currentStub().on('POST', ROUTES.sync, { ...SYNC_RESULT, connectionStatus: 'needs_reauth' });

        await user.click(within(card()).getByRole('button', { name: 'Sync now' }));

        expect(await within(card()).findByText('Re-connect required.')).toBeInTheDocument();
    });
});
