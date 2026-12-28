import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from './validation';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { editorConflictFixture } from '@/routes/ledgers/register/shell/editorConflictFixture';
import type { AccountSummary } from '@/lib/types';

/**
 * A blank Date is a refusal like any other required field: the field says so, Save is
 * blocked, and nothing is sent (it used to reach the save and fail there with the
 * browser's own words). Mocked at `fetch`.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';
const CREATE = /\/investment-transactions$/;
const PATCH = /\/investment-transactions\/[^/]+$/;

const BROKERAGE: AccountSummary = {
    id: BROKERAGE_ID, name: 'Brokerage A', ledgerId: LEDGER_ID, parentId: null, accountType: 'investment',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null,
    needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
};

const BUY: InvestmentTxnDraft = {
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-03', transactedAt: '', action: 'buy', payee: '',
    memo: '', checkNumber: '', securityId: SECURITY_ID, shares: 10, price: 180, amount: 1800,
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
};

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/securities$/, [{
            id: SECURITY_ID, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: null, exchange: null,
            isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: null,
            shareDecimals: 6,
        }])
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE_ID, accountName: 'Brokerage A', currencyCode: 'USD',
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/similar-payees$/, [])
        .on('GET', /\/merge-candidates$/, [])
        .on('POST', CREATE, { headerId: HEADER_ID })
        .on('PATCH', PATCH, []);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function renderEditor(mode: 'new' | 'edit') {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <InvestmentTxnRowEdit
                ledgerId={LEDGER_ID}
                brokerageAccountId={BROKERAGE_ID}
                accounts={[BROKERAGE]}
                isTradeCommission={false}
                cols="1fr"
                onCancel={() => {}}
                mode={mode === 'new'
                    ? { kind: 'new', initialDraft: BUY, onCreated: () => {} }
                    : { kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, initialDraft: BUY, needsReview: false, onSaved: vi.fn() }}
            />
        </QueryClientProvider>,
    );
}

const dateField = () => screen.getByLabelText('Date') as HTMLInputElement;
const clearDate = () => fireEvent.change(dateField(), { target: { value: '' } });

describe.each(['new', 'edit'] as const)('clearing the Date of a %s transaction', (mode) => {
    it('says the date is required, blocks Save, and sends nothing', async () => {
        renderEditor(mode);
        await screen.findByLabelText('Price');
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
        await userEvent.type(screen.getByLabelText('Payee'), '{Enter}');
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(stub.callsTo('POST', CREATE)).toHaveLength(0);
        expect(stub.callsTo('PATCH', PATCH)).toHaveLength(0);
        expect(screen.queryByText(/Invalid time value/)).not.toBeInTheDocument();
    });

    it('clears the message and enables Save when a date is picked again', async () => {
        renderEditor(mode);
        await screen.findByLabelText('Price');

        clearDate();
        fireEvent.change(dateField(), { target: { value: '2026-05-04' } });

        expect(screen.queryByText('Date is required.')).not.toBeInTheDocument();
        const save = screen.getByRole('button', { name: 'Save' });
        expect(save).toBeEnabled();
        fireEvent.click(save);
        await waitFor(() => expect(
            stub.callsTo(mode === 'new' ? 'POST' : 'PATCH', mode === 'new' ? CREATE : PATCH),
        ).toHaveLength(1));
    });
});
