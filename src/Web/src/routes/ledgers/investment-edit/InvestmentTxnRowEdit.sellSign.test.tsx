import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from './validation';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, CreateInvestmentTransactionRequest, LedgerInvestmentAction } from '@/lib/types';

/**
 * A share count worked out from an Amount and a Price takes the sign its action requires:
 * a sale's is negative, which validation demands, so a sale typed as Amount then Price,
 * with Shares left empty, is saveable. Mocked at `fetch`.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';
const CREATE = /\/investment-transactions$/;

const brokerage = (currencyCode: string): AccountSummary => ({
    id: BROKERAGE_ID, name: 'Brokerage A', ledgerId: LEDGER_ID, parentId: null, accountType: 'investment',
    categoryKind: null, currencyCode, isActive: true, isSystem: false, feedConnectionId: null,
    needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
});

const NEW_TRADE = (action: LedgerInvestmentAction): InvestmentTxnDraft => ({
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-03', transactedAt: '', action, payee: '',
    memo: '', checkNumber: '', securityId: SECURITY_ID, shares: null, price: null, amount: null,
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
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
        .on('GET', /\/lots\?/, { lots: [], mayDiffer: false })
        .on('POST', CREATE, { headerId: HEADER_ID });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function renderEditor(currency: ShapeCurrency, action: LedgerInvestmentAction) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <InvestmentTxnRowEdit
                ledgerId={LEDGER_ID}
                brokerageAccountId={BROKERAGE_ID}
                accounts={[brokerage(currency)]}
                isTradeCommission={false}
                cols="1fr"
                onCancel={() => {}}
                mode={{ kind: 'new', initialDraft: NEW_TRADE(action), onCreated: () => {} }}
            />
        </QueryClientProvider>,
    );
}

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

async function typeKeys(name: string, text: string) {
    const input = field(name);
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

// Each position's amount at the currency's places (shares × price, half away from zero),
// the share count worked out from it and the price at six places, written out rather
// than computed by the arithmetic under test.
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, string, string]> = [
    [TYPICAL, 'JPY', '1800', '10'],
    [TYPICAL, 'USD', '1800', '10'],
    [TYPICAL, 'KWD', '1800', '10'],
    [LARGE_FRACTIONAL, 'JPY', '1000000', '123456.790123'],
    [LARGE_FRACTIONAL, 'USD', '999999.99', '123456.788889'],
    [LARGE_FRACTIONAL, 'KWD', '999999.991', '123456.789012'],
];

describe('a sale typed as Amount then Price, with Shares empty', () => {
    it.each(CASES.map(([p, c, amount, shares]) => [p.name, c, p, amount, shares] as const))(
        '%s position in %s works the shares out negative and saves', async (_name, currency, position, amount, shares) => {
            renderEditor(currency, 'sell');
            await screen.findByLabelText('Price');

            await typeKeys('Amount', amount);
            await typeKeys('Price', position.buyPrice);

            expect(field('Shares').value).toBe(`-${shares}`);
            expect(screen.queryByText(/Shares must be/)).not.toBeInTheDocument();
            const save = screen.getByRole('button', { name: 'Save' });
            expect(save).toBeEnabled();
            fireEvent.click(save);
            await waitFor(() => expect(stub.callsTo('POST', CREATE)).toHaveLength(1));
            const body = stub.callsTo('POST', CREATE)[0]!.body as CreateInvestmentTransactionRequest;
            expect(body).toMatchObject({ action: 'sell', shares: -Number(shares), price: Number(position.buyPrice), sharesDerived: true });
        },
    );

    it('still works a purchase\'s shares out positive', async () => {
        renderEditor('USD', 'buy');
        await screen.findByLabelText('Price');

        await typeKeys('Amount', '500');
        await typeKeys('Price', '40');

        expect(field('Shares').value).toBe('12.5');
    });

    it('keeps a typed negative count negative on a purchase, as the editor always has', async () => {
        renderEditor('USD', 'buy');
        await screen.findByLabelText('Price');

        await typeKeys('Shares', '-1');
        await typeKeys('Amount', '500');
        await typeKeys('Price', '40');

        expect(field('Shares').value).toBe('-12.5');
    });
});
