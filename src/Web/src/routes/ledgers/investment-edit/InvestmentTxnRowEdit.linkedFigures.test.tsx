import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from './validation';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, CreateInvestmentTransactionRequest } from '@/lib/types';
import { editorConflictFixture } from '@/routes/ledgers/register/shell/editorConflictFixture';

/**
 * Shares, Price and Amount are linked (ADR-0073 D2): an edit of one works out another. A
 * typed or stored Amount is authoritative, so a Price edit back-solves the share count
 * from it; an Amount the editor itself worked out from shares × price is not, so a Price
 * edit works it out again. Typed one key at a time, as a person types, a price must not
 * rewrite the share count typed before it. Mocked at `fetch`.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';
const CREATE = /\/investment-transactions$/;
const PATCH = /\/investment-transactions\/[^/]+$/;

const brokerage = (currencyCode: string): AccountSummary => ({
    id: BROKERAGE_ID, name: 'Brokerage A', ledgerId: LEDGER_ID, parentId: null, accountType: 'investment',
    categoryKind: null, currencyCode, isActive: true, isSystem: false, feedConnectionId: null,
    needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
});

const NEW_BUY: InvestmentTxnDraft = {
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-03', transactedAt: '', action: 'buy', payee: '',
    memo: '', checkNumber: '', securityId: SECURITY_ID, shares: null, price: null, amount: null,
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

function renderEditor(currency: ShapeCurrency, mode: 'new' | 'edit', initialDraft: InvestmentTxnDraft) {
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
                mode={mode === 'new'
                    ? { kind: 'new', initialDraft, onCreated: () => {} }
                    : { kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, initialDraft, needsReview: false, onSaved: vi.fn() }}
            />
        </QueryClientProvider>,
    );
}

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

/** Clears a field and types the text into it one key at a time. */
async function typeKeys(name: string, text: string) {
    const input = field(name);
    await userEvent.clear(input);
    await userEvent.type(input, text);
}

async function created(): Promise<CreateInvestmentTransactionRequest> {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(stub.callsTo('POST', CREATE)).toHaveLength(1));
    return stub.callsTo('POST', CREATE)[0]!.body as CreateInvestmentTransactionRequest;
}

// Shares × price at each currency's places, half away from zero, written out from the
// fixture's figures rather than computed by the arithmetic under test.
const EXPECTED: ReadonlyArray<[BoundaryPosition, ShapeCurrency, number]> = [
    [TYPICAL, 'JPY', 1800],
    [TYPICAL, 'USD', 1800],
    [TYPICAL, 'KWD', 1800],
    [LARGE_FRACTIONAL, 'JPY', 1000000],
    [LARGE_FRACTIONAL, 'USD', 999999.99],
    [LARGE_FRACTIONAL, 'KWD', 999999.991],
];

describe('a price typed one key at a time on a new buy', () => {
    it.each(EXPECTED.map(([p, c, a]) => [p.name, c, p, a] as const))('%s position in %s keeps the typed share count and works out the amount', async (_name, currency, position, amount) => {
        renderEditor(currency, 'new', NEW_BUY);
        await screen.findByLabelText('Price');

        await typeKeys('Shares', position.quantity);
        await typeKeys('Price', position.buyPrice);

        expect(field('Shares').value).toBe(position.quantity);
        expect(Number(field('Amount').value)).toBe(amount);
        const body = await created();
        expect(body).toMatchObject({ shares: Number(position.quantity), price: Number(position.buyPrice), amount });
        expect(body).not.toHaveProperty('sharesDerived');
    });

    it('works the amount out again when the price is typed over', async () => {
        renderEditor('USD', 'new', NEW_BUY);
        await screen.findByLabelText('Price');

        await typeKeys('Shares', '12.5');
        await typeKeys('Price', '40');
        await typeKeys('Price', '41.25');

        expect(field('Shares').value).toBe('12.5');
        expect(Number(field('Amount').value)).toBe(515.63);
    });
});

describe('a typed or stored amount stays authoritative', () => {
    it('back-solves the share count from a typed amount when the price is typed one key at a time', async () => {
        renderEditor('USD', 'new', NEW_BUY);
        await screen.findByLabelText('Price');

        await typeKeys('Amount', '500');
        await typeKeys('Shares', '1');
        await typeKeys('Price', '40');

        expect(Number(field('Amount').value)).toBe(500);
        expect(Number(field('Shares').value)).toBe(12.5);
        expect(await created()).toMatchObject({ shares: 12.5, price: 40, amount: 500, sharesDerived: true });
    });

    it('back-solves the share count from a stored amount', async () => {
        renderEditor('USD', 'edit', { ...NEW_BUY, shares: 10, price: 50, amount: 500 });
        await screen.findByLabelText('Price');

        await typeKeys('Price', '40');

        expect(Number(field('Shares').value)).toBe(12.5);
        expect(Number(field('Amount').value)).toBe(500);
    });

    it('stops holding a stored amount once a share edit has worked it out again', async () => {
        renderEditor('USD', 'edit', { ...NEW_BUY, shares: 10, price: 50, amount: 500 });
        await screen.findByLabelText('Price');

        await typeKeys('Shares', '20');
        await typeKeys('Price', '40');

        expect(field('Shares').value).toBe('20');
        expect(Number(field('Amount').value)).toBe(800);
    });
});
