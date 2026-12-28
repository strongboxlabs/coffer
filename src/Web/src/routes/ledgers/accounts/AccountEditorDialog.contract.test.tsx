import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountDetail, AccountSummary } from '@/lib/types';

import { AccountEditorDialog } from './AccountEditorDialog';
import { MONEY_CASES } from './accountEditorContractFixtures';

/**
 * The account editor's write contract on the desktop drawing, mocked at `fetch`, over standards
 * 5.2.1's boundary matrix and the production shapes (accountEditorContractFixtures.ts): the figure a
 * person types in a 0-, a 2- or a 3-place currency is sent at that currency's places, half away
 * from zero. The request bodies are the contract the phone's sheet holds equal: it draws the same
 * `useAccountEditor`, whose model builds these bodies.
 */

const LEDGER = 'ledger-1';
const ACCOUNTS_URL = /\/accounts$/;
const ONE_URL = /\/accounts\/a1$/;
const PREVIEW_URL = /\/accounts\/loan-payment-preview$/;

const summary: AccountSummary = {
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking A', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 2,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null,
};

const detail: AccountDetail = {
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking A', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, version: 3,
    institutionName: null, accountNumber: null, routingNumber: null, accountUrl: null, notes: 'Notes A',
    openingBalance: 0, openedOn: null, taxStatus: null, countsInNetWorth: true, loanTerms: null,
    managedReminder: null,
};

let stub: FetchStub;

function renderEditor(account: AccountSummary | null) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
        <QueryClientProvider client={qc}>
            <AccountEditorDialog ledgerId={LEDGER} account={account} onClose={() => {}} onSaved={() => {}} />
        </QueryClientProvider>,
    );
}

beforeEach(() => {
    stub = stubFetch();
    stub
        .on('POST', PREVIEW_URL, { periodicPayment: 1, escrowAmount: 0, totalPayment: 1 })
        .on('POST', ACCOUNTS_URL, summary)
        .on('GET', ACCOUNTS_URL, [])
        .on('GET', ONE_URL, detail)
        .on('PATCH', ONE_URL, { becameTwoAmount: 0 });
});
afterEach(() => { vi.unstubAllGlobals(); });

const posts = () => stub.callsTo('POST', ACCOUNTS_URL);
const patches = () => stub.callsTo('PATCH', ONE_URL);

/** The details are read and seeded into the fields: only then may the test type, or the seed
 *  would replace what it typed. (Save reads as enabled while they load, because a pending button
 *  is aria-disabled, so it is no sign.) */
async function seeded() {
    await waitFor(() => expect(screen.getByLabelText('Notes')).toHaveValue('Notes A'));
}

/** Types into a field, replacing what it held. */
async function fill(user: ReturnType<typeof userEvent.setup>, label: string, text: string) {
    const field = screen.getByLabelText(label);
    await user.clear(field);
    await user.type(field, text);
}

describe('AccountEditorDialog: the figures it writes, over the boundary matrix', () => {
    it.each(MONEY_CASES)('create: the opening balance, $name ($typed -> $sent)', async ({ currency, typed, sent }) => {
        const user = userEvent.setup({ delay: null });
        renderEditor(null);
        await user.type(screen.getByLabelText('Name'), 'Checking A');
        await user.selectOptions(screen.getByLabelText('Currency'), currency);
        await fill(user, 'Opening balance', typed);
        await user.click(screen.getByRole('button', { name: 'Create' }));

        await waitFor(() => expect(posts()).toHaveLength(1));
        expect(posts()[0]!.body).toMatchObject({ name: 'Checking A', currencyCode: currency, openingBalance: sent });
    });

    it.each(MONEY_CASES)('edit: the opening balance, $name ($typed -> $sent)', async ({ currency, typed, sent }) => {
        stub.on('GET', ONE_URL, { ...detail, currencyCode: currency });
        const user = userEvent.setup({ delay: null });
        renderEditor({ ...summary, currencyCode: currency });
        await seeded();
        await fill(user, 'Opening balance', typed);
        await user.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ currencyCode: currency, openingBalance: sent, version: 3 });
    });

    it.each(MONEY_CASES)('create a loan: principal, escrow and a fixed payment, $name ($typed -> $sent)', async ({ currency, typed, sent }) => {
        const user = userEvent.setup({ delay: null });
        renderEditor(null);
        await user.type(screen.getByLabelText('Name'), 'Loan C');
        await user.selectOptions(screen.getByLabelText('Type'), 'loan');
        await user.selectOptions(screen.getByLabelText('Currency'), currency);
        await fill(user, 'Original principal', typed);
        await fill(user, 'Annual rate %', '4');
        await fill(user, 'Term (payments)', '360');
        await fill(user, 'Escrow amount', typed);
        await user.click(screen.getByRole('radio', { name: 'Fixed amount' }));
        await fill(user, 'Fixed payment amount', typed);
        await user.click(screen.getByRole('button', { name: 'Create' }));

        // A principal that rounds to 0 is refused before any request, as the desktop always has.
        if (sent <= 0) {
            expect(await screen.findByText(/Loan terms are incomplete/)).toBeInTheDocument();
            expect(posts()).toHaveLength(0);
            return;
        }
        await waitFor(() => expect(posts()).toHaveLength(1));
        const terms = (posts()[0]!.body as { loanTerms: Record<string, unknown> }).loanTerms;
        expect(terms).toMatchObject({
            originalPrincipal: sent, escrowAmount: sent, fixedPayment: sent,
            annualInterestRate: 4, paymentCount: 360, paymentsPerYear: 12, paymentIsComputed: false,
        });
    });
});

describe('AccountEditorDialog: a seeded figure is sent as stored', () => {
    it('keeps the digits a stored opening balance carries beyond its currency\'s places', async () => {
        stub.on('GET', ONE_URL, { ...detail, openingBalance: 1.2345678 });
        renderEditor(summary);
        await seeded();
        expect(screen.getByLabelText('Opening balance')).toHaveValue(1.2345678);
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(patches()).toHaveLength(1));
        expect(patches()[0]!.body).toMatchObject({ openingBalance: 1.2345678 });
    });
});
