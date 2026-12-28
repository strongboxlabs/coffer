import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { createTransaction, patchTransaction } from '@/lib/api';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';

import { TxnRowEdit, type TxnRowMode } from './TxnRowEdit';

/**
 * A blank Date is a refusal like any other required field, as it is on the investment
 * editor: the field says so, Save is blocked, and nothing is sent (it used to reach the
 * save, which stamped the request with the empty date). Mocked at `fetch`.
 */

const LEDGER = '00000000-0000-0000-0000-000000000010';
const BANK = '00000000-0000-0000-0000-000000000100';
const GROCERIES = '00000000-0000-0000-0000-000000000300';
const HEADER = '00000000-0000-0000-0000-000000000aaa';
const LEG = '00000000-0000-0000-0000-000000000bbb';
const CREATE = /\/transactions$/;
const PATCH = /\/transactions\/[^/]+$/;

const acct = (id: string, name: string, accountType: string): AccountSummary => ({
    id, name, ledgerId: LEDGER, parentId: null, accountType,
    categoryKind: accountType === 'category' ? 'expense' : null, currencyCode: 'USD', isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
});

const ACCOUNTS: AccountSummary[] = [acct(BANK, 'Test Bank', 'bank'), acct(GROCERIES, 'Groceries', 'category')];

const NEW: TxnRowMode = {
    kind: 'new',
    sourceAccountId: BANK,
    postedAt: '2026-05-03',
    prefill: { postings: [{ counterpartyAccountId: GROCERIES, amount: -25 }] },
};

const EDIT: TxnRowMode = {
    kind: 'edit',
    headerId: HEADER,
    sourceAccountId: BANK,
    postings: [{
        legId: LEG, counterpartyAccountId: GROCERIES, counterpartyAccountName: 'Groceries',
        amount: -25, legMemo: null, legTags: [],
    }],
    payee: 'Payee A', memo: null, checkNumber: null,
    postedAt: '2026-05-03T00:00:00.000Z', transactedAt: null,
    balanceAfter: 0, balanceCurrencyCode: 'USD', tags: [], inherited: null, needsReview: false,
};

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch()
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', CREATE, { headerId: HEADER })
        .on('PATCH', PATCH, []);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function renderEditor(mode: TxnRowMode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <TxnRowEdit
                ledgerId={LEDGER}
                mode={mode}
                payees={[]}
                accounts={ACCOUNTS}
                accountPaths={new Map(ACCOUNTS.map((a) => [a.id, a.name]))}
                currency="USD"
                cols="repeat(8, minmax(0, 1fr))"
                onCancel={() => {}}
                isSaving={false}
                saveError={null}
                cancelOnOutsideClick={false}
                onSaveCreate={(body) => { void createTransaction(LEDGER, body); }}
                onSavePatch={(body) => { void patchTransaction(LEDGER, HEADER, { ...body, version: 1 }, BANK); }}
            />
        </QueryClientProvider>,
    );
}

const dateField = () => screen.getByLabelText('Date') as HTMLInputElement;
const clearDate = () => fireEvent.change(dateField(), { target: { value: '' } });

describe.each([['new', NEW], ['edit', EDIT]] as const)('clearing the Date of a %s bank transaction', (kind, mode) => {
    it('says the date is required, blocks Save, and sends nothing', async () => {
        renderEditor(mode);
        expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

        clearDate();

        expect(screen.getByText('Date is required.')).toBeInTheDocument();
        expect(dateField()).toHaveAccessibleDescription('Date is required.');
        expect(dateField()).toBeInvalid();
        const save = screen.getByRole('button', { name: 'Save' });
        expect(save).toBeDisabled();
        expect(save).toHaveAttribute('title', 'Date is required.');

        fireEvent.click(save);
        // Enter in a field presses Save, which is refused while it is disabled.
        await userEvent.type(screen.getByPlaceholderText('Optional (Shift+Enter for new line)'), '{Enter}');
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(stub.callsTo('POST', CREATE)).toHaveLength(0);
        expect(stub.callsTo('PATCH', PATCH)).toHaveLength(0);
    });

    it('clears the message and enables Save when a date is picked again', async () => {
        renderEditor(mode);

        clearDate();
        fireEvent.change(dateField(), { target: { value: '2026-05-04' } });

        expect(screen.queryByText('Date is required.')).not.toBeInTheDocument();
        const save = screen.getByRole('button', { name: 'Save' });
        expect(save).toBeEnabled();
        fireEvent.click(save);
        const method = kind === 'new' ? 'POST' : 'PATCH';
        const route = kind === 'new' ? CREATE : PATCH;
        await waitFor(() => expect(stub.callsTo(method, route)).toHaveLength(1));
        expect(stub.callsTo(method, route)[0]!.body).toMatchObject({ postedAt: '2026-05-04T00:00:00.000Z' });
    });
});
