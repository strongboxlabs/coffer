import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AccountEditorDialog } from './AccountEditorDialog';
import { problem, stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountDetail, AccountSummary } from '@/lib/types';

/**
 * FU-100 on the account editor, mocked at `fetch`: the save names the version the editor's
 * detail held, and a refusal for a stale one opens one dialog with three ways out. Use
 * current takes EVERY field from the account as it is now (the summary's name, institution
 * and currency included) and sends nothing; Keep mine resends at the current version;
 * Cancel leaves the editor open on the reader's edit.
 */

const LEDGER = 'ledger-1';
const URL_ONE = /\/accounts\/a1$/;

const summary: AccountSummary = {
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 2,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: 'Bank X',
};

function detail(over: Partial<AccountDetail> = {}): AccountDetail {
    return {
        id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking', accountType: 'bank',
        categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 3,
        institutionName: 'Bank X', accountNumber: '1234', routingNumber: '5678',
        accountUrl: null, notes: null, openingBalance: 0, openedOn: null, taxStatus: null,
        countsInNetWorth: true, loanTerms: null, managedReminder: null,
        ...over,
    };
}

/** The account as someone else saved it: every identity and detail field differs. */
const MOVED_ON = detail({
    version: 5, name: 'Current Name', institutionName: 'Current Bank', currencyCode: 'EUR',
    accountNumber: '9999', routingNumber: '1111', notes: 'Current notes',
});

const conflict = (current: AccountDetail | null, currentVersion = 5) => problem(
    409, 'This account was changed by someone else.', 'accounts-version-conflict',
    { entity: 'accounts', entityId: 'a1', currentVersion, current },
);

let stub: FetchStub;

function serve(over: Partial<AccountDetail> = {}) {
    stub
        .on('GET', URL_ONE, detail(over))
        .on('GET', /\/accounts$/, [])
        .on('PATCH', URL_ONE, { becameTwoAmount: 0 });
}

function renderEditor(account: AccountSummary | null = summary) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
        <QueryClientProvider client={qc}>
            <AccountEditorDialog ledgerId={LEDGER} account={account} onClose={onClose} onSaved={onSaved} />
        </QueryClientProvider>,
    );
    return { onClose, onSaved, qc };
}

async function loaded() {
    await waitFor(() => expect(screen.getByLabelText('Account number')).toHaveValue('1234'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
}

async function rename(to: string) {
    const name = screen.getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, to);
}

const patches = () => stub.callsTo('PATCH', URL_ONE);

beforeEach(() => { stub = stubFetch(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('AccountEditorDialog — version on the wire', () => {
    it('a save names the version the editor\'s detail holds', async () => {
        serve();
        const { onClose } = renderEditor();
        await loaded();
        await rename('Renamed');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(patches()).toHaveLength(1);
        expect(patches()[0]!.body).toMatchObject({ name: 'Renamed', version: 3 });
    });

    it('a refetch while the editor is open is not adopted: the save names the version the form was seeded from, and what was typed stays', async () => {
        serve();
        const { qc } = renderEditor();
        await loaded();
        await userEvent.type(screen.getByLabelText('Notes'), 'Typed note');
        // Another writer renames the account and changes its notes; the detail is read again.
        stub.on('GET', URL_ONE, MOVED_ON);
        const reads = stub.callsTo('GET', URL_ONE).length;
        await qc.invalidateQueries({ queryKey: ['account', LEDGER, 'a1'] });
        await waitFor(() => expect(stub.callsTo('GET', URL_ONE).length).toBeGreaterThan(reads));

        expect(screen.getByLabelText('Notes')).toHaveValue('Typed note');
        expect(screen.getByLabelText('Name')).toHaveValue('Checking');
        stub.on('PATCH', URL_ONE, conflict(MOVED_ON));
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        // The seeded version (3) goes out, so the server's refusal reaches the reader.
        await screen.findByRole('dialog', { name: /changed while you were editing/ });
        expect(patches()).toHaveLength(1);
        expect(patches()[0]!.body).toMatchObject({ name: 'Checking', notes: 'Typed note', version: 3 });
    });

    it('a create sends no version', async () => {
        stub.on('POST', /\/accounts$/, summary);
        const { onClose } = renderEditor(null);
        await userEvent.type(screen.getByLabelText('Name'), 'Savings');
        await userEvent.click(screen.getByRole('button', { name: 'Create' }));

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        const posts = stub.callsTo('POST', /\/accounts$/);
        expect(posts).toHaveLength(1);
        expect(posts[0]!.body).not.toHaveProperty('version');
    });
});

describe('AccountEditorDialog — a save refused for a stale version', () => {
    async function refused() {
        serve();
        stub.on('PATCH', URL_ONE, conflict(MOVED_ON));
        const rendered = renderEditor();
        await loaded();
        await rename('My Name');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        return { ...rendered, dialog };
    }

    it('shows only the fields that differ', async () => {
        const { dialog } = await refused();
        const fields = within(dialog).getAllByRole('rowheader').map((th) => th.textContent);
        expect(fields).toEqual(['Name', 'Currency', 'Institution', 'Account number', 'Routing number', 'Notes']);
        const name = within(dialog).getByRole('rowheader', { name: 'Name' }).closest('tr')!;
        expect(within(name).getByText('My Name')).toBeInTheDocument();
        expect(within(name).getByText('Current Name')).toBeInTheDocument();
    });

    it('lists no field the edit leaves as the account has it', async () => {
        serve();
        stub.on('PATCH', URL_ONE, conflict(detail({ version: 5, notes: 'Current notes' })));
        renderEditor();
        await loaded();
        await rename('My Name');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        // Notes differ because Keep mine would clear them; the rest the edit sends equal what is saved.
        expect(within(dialog).getAllByRole('rowheader').map((th) => th.textContent)).toEqual(['Name', 'Notes']);
    });

    it('Use current takes every field from the account as it is now, sends nothing, and the next save names its version', async () => {
        const { dialog, onClose, qc } = await refused();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while/ })).not.toBeInTheDocument());
        // The ones the summary seeds, and the ones the detail does.
        expect(screen.getByLabelText('Name')).toHaveValue('Current Name');
        expect(screen.getByLabelText('Institution')).toHaveValue('Current Bank');
        expect(screen.getByLabelText('Currency')).toHaveValue('EUR');
        expect(screen.getByLabelText('Account number')).toHaveValue('9999');
        expect(screen.getByLabelText('Routing number')).toHaveValue('1111');
        expect(screen.getByLabelText('Notes')).toHaveValue('Current notes');
        expect(patches()).toHaveLength(1);
        expect(onClose).not.toHaveBeenCalled();
        expect(qc.getQueryData<AccountDetail>(['account', LEDGER, 'a1'])?.version).toBe(5);

        stub.on('PATCH', URL_ONE, { becameTwoAmount: 0 });
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(patches()).toHaveLength(2));
        expect(patches()[1]!.body).toMatchObject({ name: 'Current Name', notes: 'Current notes', version: 5 });
    });

    it('Keep mine resends the edit at the current version', async () => {
        const { dialog, onClose, onSaved } = await refused();
        stub.on('PATCH', URL_ONE, { becameTwoAmount: 0 });
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(onSaved).toHaveBeenCalled();
        expect(patches()).toHaveLength(2);
        expect(patches()[1]!.body).toMatchObject({ name: 'My Name', version: 5 });
    });

    it('Cancel changes nothing: the editor stays open on the edit, with the refusal said', async () => {
        const { dialog, onClose } = await refused();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog', { name: /changed while/ })).not.toBeInTheDocument());
        expect(patches()).toHaveLength(1);
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByLabelText('Name')).toHaveValue('My Name');
        expect(await screen.findByRole('alert')).toHaveTextContent('This account was changed by someone else.');
        expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    });

    it('asks again when the resend conflicts too, and the third send names the newest version', async () => {
        const { dialog, onClose } = await refused();
        stub.on('PATCH', URL_ONE, conflict(detail({ version: 6, name: 'Newest Name' }), 6));
        await userEvent.click(within(dialog).getByRole('button', { name: 'Keep mine' }));

        const again = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        expect(within(again).getByText('Newest Name')).toBeInTheDocument();
        expect(patches()).toHaveLength(2);
        expect(patches()[1]!.body).toMatchObject({ version: 5 });

        stub.on('PATCH', URL_ONE, { becameTwoAmount: 0 });
        await userEvent.click(within(again).getByRole('button', { name: 'Keep mine' }));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(patches()).toHaveLength(3);
        expect(patches()[2]!.body).toMatchObject({ name: 'My Name', version: 6 });
    });
});

describe('AccountEditorDialog — the accounts a conflict names', () => {
    const loanSummary: AccountSummary = { ...summary, id: 'l1', name: 'Mortgage', accountType: 'loan', institutionName: null };
    const LOAN_URL = /\/accounts\/l1$/;
    const terms = (escrowAccountId: string) => ({
        originalPrincipal: 1000, annualInterestRate: 4, points: 0, paymentCount: 12,
        paymentsPerYear: 12, firstPaymentDate: '2026-01-15', escrowAmount: 0,
        interestAccountId: null, escrowAccountId, paymentIsComputed: true, fixedPayment: null,
    });
    const loan = (escrowAccountId: string, version: number) => detail({
        id: 'l1', name: 'Mortgage', accountType: 'loan', institutionName: null, version,
        loanTerms: terms(escrowAccountId),
    });
    const inactive = (id: string, name: string): AccountSummary => ({ ...summary, id, name, isActive: false });

    it('names two different inactive accounts by what they are, not both as unknown', async () => {
        stub
            .on('GET', LOAN_URL, loan('x1', 7))
            .on('GET', /\/accounts$/, (c: { search: URLSearchParams }) => (
                c.search.get('includeInactive') === 'true'
                    ? [inactive('x1', 'Old Escrow'), inactive('y1', 'New Escrow')]
                    : []))
            .on('POST', /\/loan-payment-preview$/, { periodicPayment: 1, escrowAmount: 0, totalPayment: 1 })
            .on('PATCH', LOAN_URL, conflict(loan('y1', 9), 9));
        renderEditor(loanSummary);
        await waitFor(() => expect(screen.getByLabelText('Original principal')).toHaveValue(1000));
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        const row = within(dialog).getByRole('rowheader', { name: 'Escrow account' }).closest('tr')!;
        expect(within(row).getByText('Old Escrow')).toBeInTheDocument();
        expect(within(row).getByText('New Escrow')).toBeInTheDocument();
        expect(within(row).queryByText('(unknown)')).toBeNull();
    });
});

describe('AccountEditorDialog — the account is gone', () => {
    async function gone() {
        serve();
        stub.on('PATCH', URL_ONE, conflict(null, 0));
        const rendered = renderEditor();
        await loaded();
        await rename('My Name');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        const dialog = await screen.findByRole('dialog', { name: /changed while you were editing/ });
        return { ...rendered, dialog };
    }

    it('offers no Keep mine, and Use current closes the editor without sending', async () => {
        const { dialog, onClose } = await gone();
        expect(within(dialog).queryByRole('button', { name: 'Keep mine' })).not.toBeInTheDocument();
        expect(within(dialog).getByText(/It was deleted/)).toBeInTheDocument();

        await userEvent.click(within(dialog).getByRole('button', { name: 'Use current' }));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(patches()).toHaveLength(1);
    });
});

describe('AccountEditorDialog — the loan\'s scheduled payment', () => {
    const loanSummary: AccountSummary = { ...summary, id: 'l1', name: 'Mortgage', accountType: 'loan', institutionName: null };
    const LOAN_URL = /\/accounts\/l1$/;
    const REMINDER_URL = /\/accounts\/l1\/payment-reminder$/;
    const loan = (over: Partial<AccountDetail> = {}) => detail({
        id: 'l1', name: 'Mortgage', accountType: 'loan', institutionName: null, version: 7,
        loanTerms: {
            originalPrincipal: 1000, annualInterestRate: 4, points: 0, paymentCount: 12,
            paymentsPerYear: 12, firstPaymentDate: '2026-01-15', escrowAmount: 0,
            interestAccountId: null, escrowAccountId: null, paymentIsComputed: true, fixedPayment: null,
        },
        ...over,
    });
    const checking: AccountSummary = { ...summary, id: 'chk', name: 'Household Checking' };

    async function startSetup() {
        stub
            .on('GET', LOAN_URL, loan())
            .on('GET', /\/accounts$/, [checking])
            .on('POST', /\/loan-payment-preview$/, { periodicPayment: 1, escrowAmount: 0, totalPayment: 1 });
        renderEditor(loanSummary);
        await waitFor(() => expect(screen.getByLabelText('Original principal')).toHaveValue(1000));
        await userEvent.click(screen.getByRole('combobox', { name: 'Pays from' }));
        await userEvent.click(await screen.findByRole('option', { name: /Household Checking/ }));
        await userEvent.click(screen.getByRole('button', { name: /Set up scheduled payment/ }));
    }

    it('names no version: the route derives the split from the saved terms and is exempt (ADR-0126)', async () => {
        stub.on('POST', REMINDER_URL, { reminderId: 'r1' });
        await startSetup();
        await waitFor(() => expect(stub.callsTo('POST', REMINDER_URL)).toHaveLength(1));
        const body = stub.callsTo('POST', REMINDER_URL)[0]!.body as Record<string, unknown>;
        expect(body).toMatchObject({ sourceAccountId: 'chk' });
        expect(body).not.toHaveProperty('version');
    });
});
