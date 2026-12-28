import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ModalPlacement } from '@/components/ui/Modal';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';

import { LEDGER_ID, renderInRouter, seedRole, testQueryClient } from '../structure/structureTestFixtures';
import { useAccountsList } from './useAccountsList';

// The Accounts tab's list model, which the desktop page and the phone's Accounts tab both draw:
// what it groups and filters, the `?edit=` link, and the Deactivate and Reactivate actions with the
// version each names. Mocked at `fetch`, drawn by a bare host so no layout is under test.

const WHERE = { path: '/ledgers/$ledgerId/accounts', location: `/ledgers/${LEDGER_ID}/accounts` };
const ACTIVE_URL = /\/accounts\/a1\/active$/;

function acct(over: Partial<AccountSummary>): AccountSummary {
    return {
        id: 'a1', ledgerId: LEDGER_ID, parentId: null, name: 'Checking A', accountType: 'bank',
        categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
        feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
        isTradeCommission: false, institutionName: null, version: 7, ...over,
    };
}

let stub: FetchStub;
let listed: AccountSummary[];

function Host({ placement }: { placement?: ModalPlacement }) {
    const list = useAccountsList(LEDGER_ID, placement);
    return (
        <div>
            <input aria-label="search" value={list.query} onChange={(e) => list.setQuery(e.target.value)} />
            <label>
                <input type="checkbox" checked={list.showInactive} onChange={(e) => list.setShowInactive(e.target.checked)} />
                inactive
            </label>
            <p data-testid="state">{list.loading ? 'loading' : list.failed ? `failed: ${list.loadError}` : 'ready'}</p>
            <p data-testid="canEdit">{String(list.canEdit)}</p>
            <p data-testid="linked">{list.linked?.name ?? 'none'}</p>
            <p data-testid="balances">{[...list.balanceOf.keys()].join(',')}</p>
            <ul data-testid="groups">
                {list.groups.map((g) => (
                    <li key={g.type}>
                        {g.label}: {g.rows.map((r) => r.name).join(', ')}
                        {g.rows.map((r) => (
                            <span key={r.id}>
                                <button type="button" onClick={() => list.askDeactivate(r)}>{`deactivate ${r.name}`}</button>
                                <button type="button" onClick={() => list.reactivate(r)}>{`reactivate ${r.name}`}</button>
                            </span>
                        ))}
                    </li>
                ))}
            </ul>
            <p data-testid="deactivating">{list.deactivating?.name ?? 'nobody'}</p>
            <button type="button" onClick={list.confirmDeactivate}>confirm</button>
            <button type="button" onClick={list.cancelDeactivate}>cancel</button>
            <p data-testid="deactivateError">{list.deactivateError ?? ''}</p>
            <p data-testid="reactivateError">{list.reactivateError ?? ''}</p>
            {list.conflictDialog}
        </div>
    );
}

function renderHost(opts: { role?: string; placement?: ModalPlacement; location?: string } = {}) {
    stub.on('GET', /\/accounts$/, (c: { search: URLSearchParams }) =>
        (c.search.get('includeInactive') === 'true' ? listed : listed.filter((a) => a.isActive)));
    const queryClient = testQueryClient();
    seedRole(queryClient, opts.role ?? 'owner');
    renderInRouter(<Host placement={opts.placement} />, queryClient, {
        path: WHERE.path, location: opts.location ?? WHERE.location,
    });
    return queryClient;
}

const patches = () => stub.callsTo('PATCH', ACTIVE_URL);
const ready = () => waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('ready'));

beforeEach(() => {
    stub = stubFetch();
    stub.on('GET', /\/overview$/, () => ({
        currencyCode: 'USD',
        accountGroups: [{ accounts: [{ id: 'a1', balance: 12.34, rateUnavailable: false }] }],
    }));
    listed = [
        acct({ id: 'a1', name: 'Checking A', institutionName: 'Institution A' }),
        acct({ id: 'a2', name: 'Savings A', currencyCode: 'EUR', institutionName: 'Institution B' }),
        acct({ id: 'c1', name: 'Card B', accountType: 'credit_card' }),
        acct({ id: 'old', name: 'Checking B', isActive: false }),
        acct({ id: 'cat', name: 'Category A', accountType: 'category', categoryKind: 'expense' }),
    ];
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('useAccountsList: what it shows', () => {
    it('groups the real accounts in the desktop\'s order, leaves out categories and the inactive', async () => {
        renderHost();
        await ready();
        expect(screen.getByTestId('groups')).toHaveTextContent('Banking: Checking A, Savings A');
        expect(screen.getByTestId('groups')).toHaveTextContent('Credit cards: Card B');
        expect(screen.getByTestId('groups')).not.toHaveTextContent('Category A');
        expect(screen.getByTestId('groups')).not.toHaveTextContent('Checking B');
    });

    it('Show inactive adds the inactive ones', async () => {
        renderHost();
        await ready();
        await userEvent.click(screen.getByLabelText('inactive'));
        await waitFor(() => expect(screen.getByTestId('groups')).toHaveTextContent('Checking B'));
    });

    it.each([
        ['a name', 'savings', 'Banking: Savings A'],
        ['an institution', 'institution b', 'Banking: Savings A'],
        ['a currency code', 'eur', 'Banking: Savings A'],
    ])('the search matches %s, and a group with no match leaves', async (_what, text, expected) => {
        renderHost();
        await ready();
        await userEvent.type(screen.getByLabelText('search'), text);
        await waitFor(() => expect(screen.getByTestId('groups')).toHaveTextContent(expected));
        expect(screen.getByTestId('groups')).not.toHaveTextContent('Credit cards');
        expect(screen.getByTestId('groups')).not.toHaveTextContent('Checking A');
    });

    it('carries the overview\'s balances, which the rows wait for no longer than the overview', async () => {
        renderHost();
        await ready();
        await waitFor(() => expect(screen.getByTestId('balances')).toHaveTextContent('a1'));
    });

    it('says what a failed read says', async () => {
        stub.on('GET', /\/accounts$/, problem(500, 'The accounts are unavailable.'));
        const queryClient = testQueryClient();
        seedRole(queryClient, 'owner');
        renderInRouter(<Host />, queryClient, WHERE);
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('failed: The accounts are unavailable.'));
    });
});

describe('useAccountsList: the ?edit= link', () => {
    const at = (id: string) => `/ledgers/${LEDGER_ID}/accounts?edit=${id}`;

    it('names the account for an owner, inactive or not', async () => {
        renderHost({ location: at('old') });
        await waitFor(() => expect(screen.getByTestId('linked')).toHaveTextContent('Checking B'));
    });

    it.each([
        ['a category', 'cat'],
        ['an id that names no account', 'missing'],
    ])('names nothing for %s, once the read that would name it has landed', async (_what, id) => {
        const queryClient = renderHost({ location: at(id) });
        await ready();
        // The settled anchor: the link's own read is in the cache, and an owner's link to a
        // real account names it (the case above), so "none" here is the filter's answer.
        await waitFor(() => expect(
            queryClient.getQueryState(['accounts', LEDGER_ID, { includeInactive: true }])?.status,
        ).toBe('success'));
        expect(screen.getByTestId('linked')).toHaveTextContent('none');
    });

    it('names nothing for a viewer, and does not even read the list for it', async () => {
        renderHost({ role: 'viewer', location: at('a1') });
        await ready();
        await waitFor(() => expect(screen.getByTestId('canEdit')).toHaveTextContent('false'));
        expect(screen.getByTestId('linked')).toHaveTextContent('none');
        expect(stub.callsTo('GET', /\/accounts$/).filter((c) => c.search.get('includeInactive') === 'true')).toHaveLength(0);
    });
});

describe('useAccountsList: Deactivate and Reactivate', () => {
    it('Deactivate asks first, and the answer names the version of the row it was asked about', async () => {
        stub.on('PATCH', ACTIVE_URL, undefined);
        const queryClient = renderHost();
        await ready();
        await userEvent.click(screen.getByRole('button', { name: 'deactivate Checking A' }));
        expect(screen.getByTestId('deactivating')).toHaveTextContent('Checking A');
        expect(patches()).toHaveLength(0);

        // The list moves on while the question is open: the answer is to the question as asked.
        listed = [acct({ id: 'a1', name: 'Checking A', version: 8 })];
        await queryClient.invalidateQueries({ queryKey: ['accounts', LEDGER_ID] });
        await userEvent.click(screen.getByRole('button', { name: 'confirm' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toEqual({ active: false, version: 7 });
        await waitFor(() => expect(screen.getByTestId('deactivating')).toHaveTextContent('nobody'));
    });

    it('Cancel sends nothing and closes the question', async () => {
        renderHost();
        await ready();
        await userEvent.click(screen.getByRole('button', { name: 'deactivate Checking A' }));
        await userEvent.click(screen.getByRole('button', { name: 'cancel' }));
        expect(screen.getByTestId('deactivating')).toHaveTextContent('nobody');
        expect(patches()).toHaveLength(0);
    });

    it('a refused Deactivate keeps the question open and says why', async () => {
        stub.on('PATCH', ACTIVE_URL, problem(422, 'The account cannot be deactivated.', 'account-in-use'));
        renderHost();
        await ready();
        await userEvent.click(screen.getByRole('button', { name: 'deactivate Checking A' }));
        await userEvent.click(screen.getByRole('button', { name: 'confirm' }));
        await waitFor(() => expect(screen.getByTestId('deactivateError')).toHaveTextContent('The account cannot be deactivated.'));
        expect(screen.getByTestId('deactivating')).toHaveTextContent('Checking A');
        expect(screen.getByTestId('reactivateError')).toBeEmptyDOMElement();
    });

    it('Reactivate acts at once, at the version the list holds, and a refusal is its own error', async () => {
        listed = [acct({ id: 'a1', name: 'Checking A', isActive: false, version: 12 })];
        stub.on('PATCH', ACTIVE_URL, problem(422, 'The account cannot be reactivated.', 'account-in-use'));
        renderHost();
        await userEvent.click(await screen.findByLabelText('inactive'));
        await userEvent.click(await screen.findByRole('button', { name: 'reactivate Checking A' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toEqual({ active: true, version: 12 });
        await waitFor(() => expect(screen.getByTestId('reactivateError')).toHaveTextContent('The account cannot be reactivated.'));
        expect(screen.getByTestId('deactivating')).toHaveTextContent('nobody');
    });
});

// ADR-0135, sheet placement: a change refused for a stale version asks in the placement the host
// names, the centred dialog by default and a sheet on the phone.

/** The sheet's grab bar: the decorative bar every partial-height sheet draws at its top edge. */
const grabBarOf = (dialog: HTMLElement) =>
    dialog.querySelector('[aria-hidden="true"].rounded-full.w-fixed-40px');

describe('useAccountsList: where the stale-version dialog sits', () => {
    beforeEach(() => {
        stub.on('PATCH', ACTIVE_URL, problem(
            409, 'This account was changed by someone else.', 'accounts-version-conflict',
            { entity: 'accounts', entityId: 'a1', currentVersion: 9, current: null },
        ));
    });

    async function pressDeactivate(placement?: ModalPlacement) {
        renderHost({ placement });
        await ready();
        await userEvent.click(screen.getByRole('button', { name: 'deactivate Checking A' }));
        await userEvent.click(screen.getByRole('button', { name: 'confirm' }));
        return screen.findByRole('dialog', { name: /changed while you were editing/ });
    }

    it('is centred by default', async () => {
        const dialog = await pressDeactivate();
        expect(within(dialog).getByRole('heading')).toBeInTheDocument();
        expect(grabBarOf(dialog)).toBeNull();
    });

    it('is a sheet when the host asks for one', async () => {
        expect(grabBarOf(await pressDeactivate('sheet'))).not.toBeNull();
    });
});
