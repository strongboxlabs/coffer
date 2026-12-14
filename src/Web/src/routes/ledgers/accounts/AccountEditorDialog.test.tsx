import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AccountEditorDialog } from './AccountEditorDialog';
import * as apiModule from '@/lib/api';
import type { AccountSummary, AccountDetail } from '@/lib/types';

vi.mock('@/lib/api', () => ({
    ApiError: class ApiError extends Error {
        status: number; detail: string;
        constructor(status: number, detail: string) {
            super(detail); this.name = 'ApiError'; this.status = status; this.detail = detail;
        }
    },
    createAccount: vi.fn(),
    updateAccount: vi.fn(),
    fetchAccount: vi.fn(),
    fetchAccounts: vi.fn(),
    loanPaymentPreview: vi.fn(),
    setupPaymentReminder: vi.fn(),
}));

const createAccount = vi.mocked(apiModule.createAccount);
const updateAccount = vi.mocked(apiModule.updateAccount);
const fetchAccount = vi.mocked(apiModule.fetchAccount);
const fetchAccounts = vi.mocked(apiModule.fetchAccounts);
const loanPaymentPreview = vi.mocked(apiModule.loanPaymentPreview);
const LEDGER = 'ledger-1';

const bank: AccountSummary = {
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: 'Bank X', version: 1,
};

const bankDetail: AccountDetail = {
    id: 'a1', ledgerId: LEDGER, parentId: null, name: 'Checking', accountType: 'bank',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
    version: 1, institutionName: 'Bank X', accountNumber: '1234', routingNumber: '5678',
    accountUrl: null, notes: null, openingBalance: 0, openedOn: null, taxStatus: null, countsInNetWorth: true, loanTerms: null,
    managedReminder: null,
};

const loanSummary: AccountSummary = {
    id: 'loan1', ledgerId: LEDGER, parentId: null, name: 'Mortgage', accountType: 'loan',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, institutionName: null, version: 1,
};

const loanDetail = (managedReminder: AccountDetail['managedReminder']): AccountDetail => ({
    ...bankDetail,
    id: 'loan1', name: 'Mortgage', accountType: 'loan', institutionName: null,
    loanTerms: {
        originalPrincipal: 500000, annualInterestRate: 4, points: 0, paymentCount: 360,
        paymentsPerYear: 12, firstPaymentDate: '2013-06-17', escrowAmount: 500,
        interestAccountId: null, escrowAccountId: null, paymentIsComputed: true, fixedPayment: null,
    },
    managedReminder,
});

function renderDialog(account: AccountSummary | null) {
    const onClose = vi.fn();
    const onSaved = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={qc}>
            <AccountEditorDialog ledgerId={LEDGER} account={account} onClose={onClose} onSaved={onSaved} />
        </QueryClientProvider>,
    );
    return { onClose, onSaved, qc };
}

beforeEach(() => {
    vi.clearAllMocks();
    createAccount.mockResolvedValue(bank);
    updateAccount.mockResolvedValue({ becameTwoAmount: 0 });
    fetchAccount.mockResolvedValue(bankDetail);
    fetchAccounts.mockResolvedValue([]);
    loanPaymentPreview.mockResolvedValue({ periodicPayment: 2387.1, escrowAmount: 500.00, totalPayment: 2887.1 });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('AccountEditorDialog', () => {
    it('create: posts the typed general attributes (no detail fetch)', async () => {
        const { onSaved, onClose } = renderDialog(null);
        await userEvent.type(screen.getByLabelText('Name'), 'Savings');
        await userEvent.click(screen.getByRole('button', { name: 'Create' }));
        await waitFor(() => {
            expect(createAccount).toHaveBeenCalledWith(LEDGER, expect.objectContaining({
                name: 'Savings', accountType: 'bank', currencyCode: 'USD', categoryKind: null,
            }));
        });
        await waitFor(() => { expect(onSaved).toHaveBeenCalled(); expect(onClose).toHaveBeenCalled(); });
        expect(fetchAccount).not.toHaveBeenCalled();
    });

    it('edit: fetches detail to prefill, locks Type, and Save patches the changed name', async () => {
        renderDialog(bank);
        expect(screen.getByLabelText('Name')).toHaveValue('Checking');
        expect(screen.getByLabelText('Type')).toBeDisabled();              // immutable after create
        await waitFor(() => expect(fetchAccount).toHaveBeenCalledWith(LEDGER, 'a1'));
        // metadata prefilled from the detail fetch + Save unlocked
        await waitFor(() => expect(screen.getByLabelText('Account number')).toHaveValue('1234'));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());

        const name = screen.getByLabelText('Name');
        await userEvent.clear(name);
        await userEvent.type(name, 'Renamed Checking');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => {
            expect(updateAccount).toHaveBeenCalledWith(LEDGER, 'a1', expect.objectContaining({
                name: 'Renamed Checking',
            }));
        });
        expect(createAccount).not.toHaveBeenCalled();
    });

    it('edit: has no Active box, and saving never sends the flag, so it cannot deactivate without the question', async () => {
        // Deactivating asks first, from the row menu and the sidebar. A box here deactivated on Save
        // with no question, and an account that was already inactive would have been re-sent as it was.
        renderDialog({ ...bank, isActive: false });
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
        expect(screen.getByLabelText('Name')).toHaveValue('Checking');
        expect(screen.queryByRole('checkbox', { name: /active/i })).not.toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(updateAccount).toHaveBeenCalledTimes(1));
        expect(updateAccount.mock.calls[0]![2]).not.toHaveProperty('isActive');
    });

    it('create: has no Active box, and the server makes the account active', async () => {
        renderDialog(null);
        expect(screen.getByLabelText('Name')).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /active/i })).not.toBeInTheDocument();

        await userEvent.type(screen.getByLabelText('Name'), 'Savings');
        await userEvent.click(screen.getByRole('button', { name: 'Create' }));

        await waitFor(() => expect(createAccount).toHaveBeenCalledTimes(1));
        expect(createAccount.mock.calls[0]![1]).not.toHaveProperty('isActive');
    });

    it('edit: Save invalidates the singular account-detail key so a reopen re-seeds fresh', async () => {
        const { qc } = renderDialog(bank);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
        // Spy AFTER mount so only the save's invalidations are captured.
        const spy = vi.spyOn(qc, 'invalidateQueries');

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(updateAccount).toHaveBeenCalled());

        // The dialog prefills from ['account', ledgerId, id] via a capture-once
        // useEffect; the save must invalidate THAT key (not just the plural list
        // through invalidateLedgerRegister), or a reopen within the cache window
        // re-seeds stale metadata / loan terms.
        const keys = spy.mock.calls.map((c) => c[0]?.queryKey);
        expect(keys).toContainEqual(['account', LEDGER, 'a1']);
    });

    it.each([
        ['edit: changing the currency', bank],
        ['create: an account in a new currency', null],
    ] as const)('%s refreshes the reads whose currency comes from the accounts', async (_label, account) => {
        const { qc } = renderDialog(account);
        const submit = account ? 'Save' : 'Create';
        if (account) await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
        else await userEvent.type(screen.getByLabelText('Name'), 'Savings');
        await userEvent.selectOptions(screen.getByLabelText('Currency'), 'EUR');
        // Spy after the form is filled, so only the save's invalidations are captured.
        const spy = vi.spyOn(qc, 'invalidateQueries');

        await userEvent.click(screen.getByRole('button', { name: submit }));
        const saved = account ? updateAccount : createAccount;
        await waitFor(() => expect(saved).toHaveBeenCalled());
        expect(saved.mock.calls[0]!.at(-1)).toEqual(expect.objectContaining({ currencyCode: 'EUR' }));

        // Structure's Categories tab takes the ledger's currency, and whether the
        // accounts span currencies, from its own read; a security's trades and hero
        // carry their brokerage's. Each must refetch, or it keeps the old currency.
        await waitFor(() => {
            const keys = spy.mock.calls.map((c) => c[0]?.queryKey);
            expect(keys).toContainEqual(['categories', LEDGER]);
            expect(keys).toContainEqual(['security-transactions', LEDGER]);
            expect(keys).toContainEqual(['security', LEDGER]);
            expect(keys).toContainEqual(['securities', LEDGER]);
            // A brokerage's currency edit re-prices its trade days in the new
            // currency, which a security's price list prints; a tag's and a budget
            // category's lines are each in their account's currency.
            expect(keys).toContainEqual(['security-prices', LEDGER]);
            expect(keys).toContainEqual(['tag-transactions', LEDGER]);
            expect(keys).toContainEqual(['budget-transactions', LEDGER]);
        });
    });

    it('edit: a failed read of the details blocks Save, so the blank fields cannot overwrite the saved ones', async () => {
        // A save sends every text field in full and an empty one clears it. With the read failed the
        // account number, routing number and notes are still the blanks the dialog opened with, so a
        // save would erase what was never shown. Save waits for the details; "Try again" fetches them.
        fetchAccount.mockRejectedValueOnce(new Error('offline'));
        renderDialog(bank);

        expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load this account’s details/);
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        expect(updateAccount).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await waitFor(() => expect(screen.getByLabelText('Account number')).toHaveValue('1234'));
        expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
        expect(screen.queryByText(/Could not load this account’s details/)).not.toBeInTheDocument();
    });

    it('blocks save with a blank name and surfaces the error', async () => {
        renderDialog(null);
        await userEvent.click(screen.getByRole('button', { name: 'Create' }));
        expect(await screen.findByText('Name is required.')).toBeInTheDocument();
        expect(createAccount).not.toHaveBeenCalled();
    });

    it('loan: requires terms, then posts the loan terms on create', async () => {
        renderDialog(null);
        await userEvent.type(screen.getByLabelText('Name'), 'Mortgage');
        await userEvent.selectOptions(screen.getByLabelText('Type'), 'loan');

        // Incomplete terms → blocked before any POST.
        await userEvent.click(screen.getByRole('button', { name: 'Create' }));
        expect(await screen.findByText(/Loan terms are incomplete/)).toBeInTheDocument();
        expect(createAccount).not.toHaveBeenCalled();

        // Fill the required term fields (Payments / year defaults to 12).
        await userEvent.type(screen.getByLabelText('Original principal'), '500000');
        await userEvent.type(screen.getByLabelText('Annual rate %'), '4.00');
        await userEvent.type(screen.getByLabelText('Term (payments)'), '360');
        await userEvent.click(screen.getByRole('button', { name: 'Create' }));

        await waitFor(() => {
            expect(createAccount).toHaveBeenCalledWith(LEDGER, expect.objectContaining({
                accountType: 'loan',
                loanTerms: expect.objectContaining({
                    originalPrincipal: 500000, annualInterestRate: 4,
                    paymentCount: 360, paymentsPerYear: 12, paymentIsComputed: true,
                }),
            }));
        });
    });

    it('edit loan: shows the managed reminder cadence + badge when one exists', async () => {
        fetchAccount.mockResolvedValue(loanDetail({
            reminderId: 'r1', rrule: 'FREQ=MONTHLY;BYMONTHDAY=13', nextDue: '2026-08-13',
        }));
        renderDialog(loanSummary);
        expect(await screen.findByText(/Monthly \(day 13\)/)).toBeInTheDocument();
        expect(screen.getByText('Managed')).toBeInTheDocument();
        expect(
            screen.queryByRole('button', { name: /Set up scheduled payment/ }),
        ).not.toBeInTheDocument();
    });

    it('edit loan: offers to set up a scheduled payment when none exists', async () => {
        fetchAccount.mockResolvedValue(loanDetail(null));
        renderDialog(loanSummary);
        expect(
            await screen.findByRole('button', { name: /Set up scheduled payment/ }),
        ).toBeInTheDocument();
    });

    it('loan: shows the server-computed payment preview', async () => {
        renderDialog(null);
        await userEvent.selectOptions(screen.getByLabelText('Type'), 'loan');
        await userEvent.type(screen.getByLabelText('Original principal'), '500000');
        await userEvent.type(screen.getByLabelText('Annual rate %'), '4.00');
        await userEvent.type(screen.getByLabelText('Term (payments)'), '360');

        await waitFor(() => expect(loanPaymentPreview).toHaveBeenCalled());
        expect(await screen.findByText(/Estimated payment/)).toBeInTheDocument();
    });
});

describe('AccountEditorDialog: Count in net worth (ADR-0118, FU-113)', () => {
    const HELP = 'Its balance stays in its register and in the sidebar\'s totals. Net worth, its history and the Net worth reports leave it out.';

    it('edit: sits under Tax treatment, with its help text, prefilled from the account', async () => {
        fetchAccount.mockResolvedValue({ ...bankDetail, countsInNetWorth: false });
        renderDialog(bank);
        const box = await screen.findByRole('checkbox', { name: 'Count in net worth' });
        await waitFor(() => expect(box).not.toBeChecked());
        expect(box).toHaveAccessibleDescription(HELP);
        // Directly after Tax treatment in the form's order.
        const tax = screen.getByLabelText('Tax treatment');
        expect(tax.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        const fields = [...document.querySelectorAll('input, select, textarea')];
        expect(fields[fields.indexOf(tax) + 1]).toBe(box);
    });

    it('edit: saves the box as it is left', async () => {
        renderDialog(bank);
        const box = await screen.findByRole('checkbox', { name: 'Count in net worth' });
        await waitFor(() => expect(box).toBeChecked());
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
        await userEvent.click(box);
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(updateAccount).toHaveBeenCalledWith(LEDGER, 'a1', expect.objectContaining({
            countsInNetWorth: false,
        })));
    });

    it('edit: saving it refreshes the Net worth and Account balances reports and the overview', async () => {
        const { qc } = renderDialog(bank);
        const box = await screen.findByRole('checkbox', { name: 'Count in net worth' });
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
        await userEvent.click(box);
        // Each read open with its own request, as the reports and the home screen key them.
        for (const key of [
            ['net-worth-report', LEDGER, 'q'], ['balances-report', LEDGER, 'q'], ['overview', LEDGER],
        ]) qc.setQueryData(key, {});

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(updateAccount).toHaveBeenCalled());

        await waitFor(() => {
            for (const key of [['net-worth-report', LEDGER, 'q'], ['balances-report', LEDGER, 'q'], ['overview', LEDGER]])
                expect(qc.getQueryState(key)?.isInvalidated, key[0]).toBe(true);
        });
    });

    it('is not offered on a new account: a new account starts counted', async () => {
        renderDialog(null);
        expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: 'Count in net worth' })).toBeNull();
    });

    it('a category has no box and sends none', async () => {
        const category: AccountSummary = { ...bank, id: 'c1', name: 'Groceries', accountType: 'category', categoryKind: 'expense' };
        fetchAccount.mockResolvedValue({ ...bankDetail, id: 'c1', name: 'Groceries', accountType: 'category', categoryKind: 'expense' });
        renderDialog(category);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
        expect(screen.queryByRole('checkbox', { name: 'Count in net worth' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(updateAccount).toHaveBeenCalledTimes(1));
        expect(updateAccount.mock.calls[0]![2].countsInNetWorth).toBeUndefined();
    });
});
