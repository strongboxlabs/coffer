import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { AccountsManagementPage } from './AccountsManagementPage';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';
import { LEDGER_ID, renderInRouter, seedRole, testQueryClient } from '../structure/structureTestFixtures';

/**
 * FU-100 on the Accounts tab's active toggle, mocked at `fetch`: the change names the
 * version the list holds, and a refusal for a stale one opens the shared dialog. Use
 * current refreshes the list and sends nothing; Keep mine resends at the current version;
 * Cancel leaves the question on the confirm with the refusal said.
 */

const ACTIVE_URL = /\/accounts\/a1\/active$/;
const WHERE = { path: '/ledgers/$ledgerId/accounts', location: `/ledgers/${LEDGER_ID}/accounts` };

function acct(over: Partial<AccountSummary>): AccountSummary {
    return {
        id: 'a1', ledgerId: LEDGER_ID, parentId: null, name: 'Checking', accountType: 'bank',
        categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
        feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
        isTradeCommission: false, institutionName: null, version: 7, ...over,
    };
}

const conflict = (current: AccountSummary | null, currentVersion = 9) => problem(
    409, 'This account was changed by someone else.', 'accounts-version-conflict',
    { entity: 'accounts', entityId: 'a1', currentVersion, current },
);

let stub: FetchStub;
let listed: AccountSummary[];

function renderPage() {
    // The server leaves the inactive ones out unless asked.
    stub.on('GET', /\/accounts$/, (c: { search: URLSearchParams }) =>
        (c.search.get('includeInactive') === 'true' ? listed : listed.filter((a) => a.isActive)));
    const queryClient = testQueryClient();
    seedRole(queryClient, 'owner');
    renderInRouter(<AccountsManagementPage />, queryClient, WHERE);
    return queryClient;
}

const patches = () => stub.callsTo('PATCH', ACTIVE_URL);
const listReads = () => stub.callsTo('GET', /\/accounts$/);

async function pressDeactivate() {
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Checking' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
    const confirm = await screen.findByRole('dialog', { name: /Deactivate/ });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
    return screen.findByRole('dialog', { name: /changed while you were editing/ });
}

beforeEach(() => {
    stub = stubFetch();
    listed = [acct({})];
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Accounts tab — the active toggle names the version', () => {
    it('Deactivate sends the version the list holds', async () => {
        stub.on('PATCH', ACTIVE_URL, undefined);
        renderPage();
        fireEvent.click(await screen.findByRole('button', { name: 'Actions for Checking' }));
        await userEvent.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
        const confirm = await screen.findByRole('dialog', { name: /Deactivate/ });
        await userEvent.click(within(confirm).getByRole('button', { name: 'Deactivate' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toEqual({ active: false, version: 7 });
    });

    it('Reactivate sends the version of the inactive row', async () => {
        listed = [acct({ isActive: false, version: 12 })];
        stub.on('PATCH', ACTIVE_URL, undefined);
        renderPage();
        await userEvent.click(await screen.findByLabelText('Show inactive'));
        fireEvent.click(await screen.findByRole('button', { name: 'Actions for Checking' }));
        await userEvent.click(await screen.findByRole('menuitem', { name: 'Reactivate' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toEqual({ active: true, version: 12 });
    });

    it('the Deactivate question keeps the version of the row it was asked about, whatever the list holds when it is answered', async () => {
        stub.on('PATCH', ACTIVE_URL, undefined);
        const queryClient = renderPage();
        fireEvent.click(await screen.findByRole('button', { name: 'Actions for Checking' }));
        await userEvent.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));
        const confirm = await screen.findByRole('dialog', { name: /Deactivate/ });
        // The list is read again while the question is open, and the row has moved on: the
        // answer is to the question as asked, so the check catches the change.
        listed = [acct({ version: 8 })];
        const reads = listReads().length;
        await queryClient.invalidateQueries({ queryKey: ['accounts', LEDGER_ID] });
        await waitFor(() => expect(listReads().length).toBeGreaterThan(reads));
        await userEvent.click(within(confirm).getByRole('button', { name: 'Deactivate' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toEqual({ active: false, version: 7 });
    });
});

describe('Accounts tab — a change refused for a stale version', () => {
    it('asks without a table of fields, since a toggle edits none', async () => {
        stub.on('PATCH', ACTIVE_URL, conflict(acct({ version: 9, institutionName: 'Moved' })));
        renderPage();
        const dialog = await pressDeactivate();
        expect(within(dialog).queryByRole('table')).not.toBeInTheDocument();
        expect(within(dialog).getByText(/You were about to change it/)).toBeInTheDocument();
    });

    it('Use current refreshes the list and sends nothing more', async () => {
        stub.on('PATCH', ACTIVE_URL, conflict(acct({ version: 9, isActive: false }), 9));
        renderPage();
        const dialog = await pressDeactivate();
        const reads = listReads().length;
        listed = [acct({ version: 9, isActive: false })];
        await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(listReads().length).toBeGreaterThan(reads));
        expect(patches()).toHaveLength(1);
        // The row is inactive now, and the inactive ones are hidden: it left the list.
        await waitFor(() => expect(screen.queryByText('Checking')).not.toBeInTheDocument());
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('Keep mine resends at the current version, and the next change uses the version after it', async () => {
        stub.on('PATCH', ACTIVE_URL, conflict(acct({ version: 9 }), 9));
        renderPage();
        const dialog = await pressDeactivate();
        stub.on('PATCH', ACTIVE_URL, undefined);
        listed = [acct({ version: 10, isActive: false })];
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(patches()).toHaveLength(2));
        expect(patches()[1]!.body).toEqual({ active: false, version: 9 });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        // The change refreshed the list: reactivating now names what the list holds.
        await userEvent.click(await screen.findByLabelText('Show inactive'));
        fireEvent.click(await screen.findByRole('button', { name: 'Actions for Checking' }));
        await userEvent.click(await screen.findByRole('menuitem', { name: 'Reactivate' }));
        await waitFor(() => expect(patches()).toHaveLength(3));
        expect(patches()[2]!.body).toEqual({ active: true, version: 10 });
    });

    it('Cancel sends nothing more and leaves the confirm open with the refusal said', async () => {
        stub.on('PATCH', ACTIVE_URL, conflict(acct({ version: 9 })));
        renderPage();
        const dialog = await pressDeactivate();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while/ })).not.toBeInTheDocument());
        expect(patches()).toHaveLength(1);
        expect(await screen.findByRole('dialog', { name: /Deactivate/ })).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent('This account was changed by someone else.');
    });

    it('a deleted account offers no Keep mine', async () => {
        stub.on('PATCH', ACTIVE_URL, conflict(null, 0));
        renderPage();
        const dialog = await pressDeactivate();
        expect(within(dialog).queryByRole('button', { name: 'Keep mine' })).not.toBeInTheDocument();
        expect(within(dialog).getByText(/It was deleted/)).toBeInTheDocument();
        listed = [];
        await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));
        await waitFor(() => expect(screen.queryByText('Checking')).not.toBeInTheDocument());
        expect(patches()).toHaveLength(1);
    });
});
