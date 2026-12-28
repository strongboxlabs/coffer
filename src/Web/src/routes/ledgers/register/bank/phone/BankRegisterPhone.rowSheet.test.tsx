import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { formatCurrency } from '@/lib/money';

import {
    CHECKING, currentStub, GROCERIES, groupEntry, installBankPhoneHarness, isSheet, renderAt, row, SAVINGS, serve,
    settled, splitLegs,
} from './bankPhoneTestKit';

/**
 * The bank phone register's row sheet: its header says what the card says, its list is the
 * desktop row menu's items for the reader, in its order and words, and a split's parent and
 * lines each offer what the desktop offers them. Mocked at `fetch`. Every name and figure is
 * synthetic.
 */

installBankPhoneHarness();

const GROUP = 'grp-1';

/** The sheet's buttons by name; the first is the header's Close. */
const names = (sheet: HTMLElement) => within(sheet).getAllByRole('button').map((b) => b.textContent?.trim());

async function openFirst() {
    const [card] = await settled();
    await userEvent.click(within(card!).getByRole('button', { name: /^Actions for / }));
    return { card: card!, sheet: await screen.findByRole('dialog', { name: /^Actions for / }) };
}

describe('the row sheet\'s items', () => {
    it.each([{ role: 'editor' }, { role: 'owner' }])(
        'offers the row menu\'s items, in its order, to an $role',
        async ({ role }) => {
            serve({ role });
            renderAt();
            const { sheet } = await openFirst();

            expect(isSheet(sheet)).toBe(true);
            expect(names(sheet)).toEqual(['', 'Edit', 'Duplicate', 'Create reminder', 'Show other side', 'Show raw data', 'Delete']);
        },
    );

    it('offers a viewer only Show other side and Show raw data', async () => {
        serve({ role: 'viewer' });
        renderAt();
        const { sheet } = await openFirst();

        expect(names(sheet)).toEqual(['', 'Show other side', 'Show raw data']);
        for (const write of ['Accept', 'Edit', 'Duplicate', 'Create reminder', 'Delete']) {
            expect(within(sheet).queryByRole('button', { name: new RegExp(write) })).toBeNull();
        }
    });

    it('offers no Duplicate and no Create reminder on a category\'s register, where nothing is authored', async () => {
        serve({
            rows: [row({
                accountId: GROCERIES, counterpartyAccountId: CHECKING, counterpartyAccountName: 'Checking A',
                counterpartyAccountType: 'bank',
            })],
        });
        renderAt({ accountId: GROCERIES });
        await settled('Groceries');
        await userEvent.click(screen.getByRole('button', { name: /^Actions for / }));
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });

        expect(names(sheet)).toEqual(['', 'Edit', 'Show other side', 'Show raw data', 'Delete']);
    });

    it('offers a read-only row Show other side and Show raw data, and says where it is edited', async () => {
        serve({ rows: [row({ isReadOnly: true, notesKind: 'eventCounterpartOne' })] });
        renderAt();
        const { sheet } = await openFirst();

        expect(names(sheet)).toEqual(['', 'Show other side', 'Show raw data']);
        expect(sheet).toHaveTextContent('Row owned by an investment transaction');
    });

    it('offers Accept first for a row waiting for review, and sends the desktop\'s approve request', async () => {
        const pending = row({ headerId: 'hdr-1', origin: 'simplefin', needsReview: true });
        serve({ rows: [pending] });
        currentStub().on('GET', /\/transactions\/hdr-1\/legs$/, [
            pending,
            { ...pending, id: 'leg-cash', accountId: GROCERIES, legIndex: 1, amount: 12.34 },
        ]);
        currentStub().on('POST', /\/transactions\/hdr-1\/approve$/, [
            { kind: 'txn', txn: { ...pending, needsReview: false, version: 8 }, groupId: null, legs: null },
        ]);
        renderAt();
        const { sheet } = await openFirst();

        expect(names(sheet)[1]).toBe('Accept');
        const accept = within(sheet).getByRole('button', { name: /^Accept/ });
        await waitFor(() => expect(accept).not.toHaveAttribute('aria-disabled'));
        await userEvent.click(accept);

        await waitFor(() => expect(currentStub().callsTo('POST', /\/transactions\/hdr-1\/approve$/)).toHaveLength(1));
        expect(currentStub().callsTo('POST', /\/transactions\/hdr-1\/approve$/)[0]!.search.get('account_id')).toBe(CHECKING);
        expect(screen.queryByRole('dialog', { name: /^Actions for / })).toBeNull();
    });
});

describe('the row sheet\'s header', () => {
    it('names the payee, the signed Amount, the date with its provenance and check number, and the category', async () => {
        serve({ rows: [row({ payee: 'Payee 2', amount: -12.34, checkNumber: '1042' })] });
        renderAt();
        const { sheet } = await openFirst();

        expect(sheet).toHaveTextContent('Payee 2');
        expect(sheet).toHaveTextContent('-$12.34');
        expect(sheet).toHaveTextContent('Oct 2, 2026 · Manual entry · #1042');
        expect(sheet).toHaveTextContent('Food/Groceries');
    });

    it('says which way the money moved and the other account\'s figure for a transfer between currencies', async () => {
        serve({
            rows: [row({
                payee: 'Move', amount: -100, counterpartyAccountId: SAVINGS, counterpartyAccountName: 'Savings A',
                counterpartyAccountType: 'bank', counterpartyAmount: 92.34, counterpartyCurrencyCode: 'EUR',
            })],
        });
        renderAt();
        const { sheet } = await openFirst();

        expect(sheet).toHaveTextContent(formatCurrency(92.34, 'EUR'));
        expect(sheet).toHaveTextContent('Savings A');
    });

    it('rings the card whose sheet is open and clears the ring on close', async () => {
        serve({ rows: [row(), row({ headerId: 'hdr-other', payee: 'Payee 3' })] });
        renderAt();
        const [card, other] = await settled();
        expect(card!.style.boxShadow).toBe('');

        await userEvent.click(within(card!).getByRole('button', { name: /^Actions for / }));
        await screen.findByRole('dialog');
        expect(card!.style.boxShadow).toContain('var(--color-accent)');
        expect(other!.style.boxShadow).toBe('');

        await userEvent.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(card!.style.boxShadow).toBe('');
    });

    it('opens the raw data as a sheet and closes with its button', async () => {
        serve();
        renderAt();
        const { sheet } = await openFirst();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Show raw data' }));
        const raw = await screen.findByRole('dialog', { name: /Raw/ });
        expect(isSheet(raw)).toBe(true);
        expect(raw).toHaveTextContent('"headerId"');
        await userEvent.click(within(raw).getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('goes to the other side\'s register, focused on the row, from Show other side', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        const { router } = renderAt();
        const { sheet } = await openFirst();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Show other side' }));

        await waitFor(() => expect(router.state.location.pathname).toContain(GROCERIES));
        expect(router.state.location.search).toMatchObject({ focus: 'hdr-1' });
    });
});

describe('the editor\'s doors', () => {
    it('starts the editor session from Edit, which takes New transaction away', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const { sheet } = await openFirst();
        expect(screen.getByRole('button', { name: 'New transaction' })).toBeInTheDocument();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Edit' }));

        await waitFor(() => expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull());
        expect(screen.queryByRole('dialog', { name: /^Actions for / })).toBeNull();
    });

    it('starts a new transaction from Duplicate, as the button does', async () => {
        serve({ rows: [row({ headerId: 'hdr-1' })] });
        renderAt();
        const { sheet } = await openFirst();

        await userEvent.click(within(sheet).getByRole('button', { name: 'Duplicate' }));

        await waitFor(() => expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull());
    });

    it('starts a new transaction from the New transaction button', async () => {
        serve();
        renderAt();
        await settled();

        await userEvent.click(screen.getByRole('button', { name: 'New transaction' }));

        await waitFor(() => expect(screen.queryByRole('button', { name: 'New transaction' })).toBeNull());
    });
});

describe('a split\'s sheets', () => {
    const legsOf = () => splitLegs(GROUP, 'hdr-s', [-60, -30], { headerAccountNetAmount: -90 });

    it('offers the parent Edit, Duplicate, Create reminder and Delete, and says how many splits it has', async () => {
        const legs = legsOf();
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();

        await userEvent.click(within(card!).getByRole('button', { name: /^Actions for split transaction / }));
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });

        expect(names(sheet)).toEqual(['', 'Edit', 'Duplicate', 'Create reminder', 'Delete']);
        expect(sheet).toHaveTextContent('2 splits');
        expect(within(sheet).queryByRole('button', { name: 'Show other side' })).toBeNull();
    });

    it('asks before it deletes the whole split, from the parent\'s Delete, and sends one delete for the header', async () => {
        const legs = legsOf();
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        currentStub().on('DELETE', /\/transactions\/hdr-s$/, { kind: 'hard-deleted' });
        renderAt();
        const [card] = await settled();

        await userEvent.click(within(card!).getByRole('button', { name: /^Actions for split transaction / }));
        await userEvent.click(within(await screen.findByRole('dialog', { name: /^Actions for / })).getByRole('button', { name: 'Delete' }));
        const confirm = await screen.findByRole('dialog', { name: /^Delete / });
        expect(isSheet(confirm)).toBe(true);
        expect(currentStub().callsTo('DELETE', /\/transactions\//)).toHaveLength(0);
        await userEvent.click(within(confirm).getByRole('button', { name: /^Delete/ }));

        await waitFor(() => expect(currentStub().callsTo('DELETE', /\/transactions\/hdr-s$/)).toHaveLength(1));
    });

    it('offers a line Show other side and nothing else', async () => {
        const legs = legsOf();
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();
        await userEvent.click(within(card!).getByRole('button', { name: /2 splits/ }));

        const [line] = await screen.findAllByRole('button', { name: /^Actions for split line / });
        await userEvent.click(line!);
        const sheet = await screen.findByRole('dialog', { name: /^Actions for / });

        expect(names(sheet)).toEqual(['', 'Show other side']);
    });

    it('rings the line whose sheet is open, and not the parent whose first line shares its id', async () => {
        const legs = legsOf();
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();
        await userEvent.click(within(card!).getByRole('button', { name: /2 splits/ }));
        const lines = await screen.findAllByRole('button', { name: /^Actions for split line / });

        await userEvent.click(lines[0]!);
        await screen.findByRole('dialog', { name: /^Actions for / });

        expect(lines[0]!.parentElement!.style.boxShadow).toContain('var(--color-accent)');
        expect(lines[1]!.parentElement!.style.boxShadow).toBe('');
        expect(card!.style.boxShadow).toBe('');
    });

    it('does nothing for a tap on a line while the register selects, and a line has no box', async () => {
        const legs = legsOf();
        serve({ entries: [groupEntry(GROUP, legs)], rows: legs });
        renderAt();
        const [card] = await settled();
        await userEvent.click(within(card!).getByRole('button', { name: /2 splits/ }));
        await screen.findAllByRole('button', { name: /^Actions for split line / });

        await userEvent.click(screen.getByRole('button', { name: 'Select' }));
        const lines = await screen.findAllByRole('button', { name: /^Actions for split line / });
        expect(screen.queryAllByRole('checkbox', { name: /split line/ })).toHaveLength(0);
        await userEvent.click(lines[0]!);

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(await screen.findByRole('heading', { level: 1, name: '0 selected' })).toBeInTheDocument();
        // The parent is the selectable one.
        expect(screen.getAllByRole('checkbox', { name: /^Select split transaction / })).toHaveLength(1);
    });
});
