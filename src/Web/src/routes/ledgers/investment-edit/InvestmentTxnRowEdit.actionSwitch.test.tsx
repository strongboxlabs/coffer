import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from './validation';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, CreateInvestmentTransactionRequest } from '@/lib/types';

/**
 * Switching the action keeps every field in the draft, so switching back restores what
 * was typed, but a save sends only what the new action shows: a fee typed on a Buy is not
 * sent with an Xfr, which the server refuses to carry a fee (ADR-0029). Mocked at `fetch`.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const BANK_ID = '00000000-0000-0000-0000-000000000300';
const FEE_ID = '00000000-0000-0000-0000-000000000302';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';
const CREATE = /\/investment-transactions$/;

const base = (currencyCode: string): Omit<AccountSummary, 'id' | 'name' | 'accountType'> => ({
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode, isActive: true, isSystem: false,
    feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
});
const accounts = (currency: string): AccountSummary[] => [
    { ...base(currency), id: BROKERAGE_ID, name: 'Brokerage A', accountType: 'investment' },
    { ...base(currency), id: BANK_ID, name: 'Checking A', accountType: 'bank' },
    { ...base(currency), id: FEE_ID, name: 'Investment fees', accountType: 'category', categoryKind: 'expense' },
];

// A Buy with a complete fee pair and a funding account, each fee at its currency's places.
const FEES: ReadonlyArray<[ShapeCurrency, number]> = [['JPY', 5], ['USD', 4.95], ['KWD', 4.955]];
const buy = (fee: number): InvestmentTxnDraft => ({
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-03', transactedAt: '', action: 'buy', payee: '',
    memo: '', checkNumber: '', securityId: SECURITY_ID, shares: 12.5, price: 40, amount: 500,
    categoryAccountId: null, transferAccountId: BANK_ID, feeAccountId: FEE_ID, feeAmount: fee, tags: [],
});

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
        .on('POST', CREATE, { headerId: HEADER_ID });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function renderNew(currency: ShapeCurrency, initialDraft: InvestmentTxnDraft) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <InvestmentTxnRowEdit
                ledgerId={LEDGER_ID}
                brokerageAccountId={BROKERAGE_ID}
                accounts={accounts(currency)}
                isTradeCommission={false}
                cols="1fr"
                onCancel={() => {}}
                mode={{ kind: 'new', initialDraft, onCreated: () => {} }}
            />
        </QueryClientProvider>,
    );
}

const pickAction = (action: string) =>
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: action } });

async function created(): Promise<CreateInvestmentTransactionRequest> {
    const save = screen.getByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(stub.callsTo('POST', CREATE)).toHaveLength(1));
    return stub.callsTo('POST', CREATE)[0]!.body as CreateInvestmentTransactionRequest;
}

describe('a Buy switched to Xfr', () => {
    it.each(FEES)('sends no fee, security, shares or price (%s)', async (currency, fee) => {
        renderNew(currency, buy(fee));
        await screen.findByLabelText('Fee amount');

        pickAction('transfer');

        expect(screen.queryByLabelText('Fee amount')).toBeNull();
        const body = await created();
        expect(body).toMatchObject({
            action: 'transfer', amount: 500, transferAccountId: BANK_ID,
            securityId: null, shares: null, price: null, feeAccountId: null, feeAmount: null,
        });
    });

    it.each(FEES)('restores the fee on switching back to Buy, and sends it (%s)', async (currency, fee) => {
        renderNew(currency, buy(fee));
        await screen.findByLabelText('Fee amount');

        pickAction('transfer');
        pickAction('buy');

        expect(Number((screen.getByLabelText('Fee amount') as HTMLInputElement).value)).toBe(fee);
        expect(await created()).toMatchObject({
            action: 'buy', securityId: SECURITY_ID, shares: 12.5, price: 40, amount: 500,
            feeAccountId: FEE_ID, feeAmount: fee,
        });
    });
});
