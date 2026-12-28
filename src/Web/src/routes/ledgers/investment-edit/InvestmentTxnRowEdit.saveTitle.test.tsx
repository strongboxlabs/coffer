import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from './validation';
import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';

/**
 * Save's hover title lists every sentence that blocks it: the field sentences, and also the
 * share-places limit's and the tag limit's, which stand under their fields as well. Mocked at
 * `fetch`.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';

const BROKERAGE: AccountSummary = {
    id: BROKERAGE_ID, name: 'Brokerage A', ledgerId: LEDGER_ID, parentId: null, accountType: 'investment',
    categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false, feedConnectionId: null,
    needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
};

const BUY: InvestmentTxnDraft = {
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-03', transactedAt: '', action: 'buy', payee: '',
    memo: '', checkNumber: '', securityId: SECURITY_ID, shares: 2, price: 50, amount: 100,
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
};

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/securities$/, [{
            id: SECURITY_ID, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: null, exchange: null,
            isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: 'USD',
            shareDecimals: 0,
        }])
        .on('GET', /\/holdings$/, {
            accountId: BROKERAGE_ID, accountName: 'Brokerage A', currencyCode: 'USD',
            summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
            positions: [],
        })
        .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
        .on('GET', /\/payees$/, [])
        .on('GET', /\/tags$/, [])
        .on('GET', /\/lots\?/, { lots: [], mayDiffer: false });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function renderEditor(initialDraft: InvestmentTxnDraft) {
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
                mode={{ kind: 'new', initialDraft, onCreated: () => {} }}
            />
        </QueryClientProvider>,
    );
}

describe('the sentences in Save\'s title', () => {
    it('names the share places when only they block Save', async () => {
        renderEditor({ ...BUY, shares: 1.5, price: 50, amount: 75 });

        const save = await screen.findByRole('button', { name: 'Save' });
        await waitFor(() => expect(save).toHaveAttribute(
            'title', "Fund A allows 0 decimal places in shares. Change it on the security's page.",
        ));
    });

    it('names the tag limit when only it blocks Save', async () => {
        renderEditor({ ...BUY, tags: Array.from({ length: 21 }, (_, i) => `tag-${i}`) });

        const save = await screen.findByRole('button', { name: 'Save' });
        expect(save).toBeDisabled();
        expect(save).toHaveAttribute('title', "This tag set can't grow past 20 tags.");
    });

    it('lists them after the field sentences, one to a line', async () => {
        renderEditor({
            ...BUY, price: null, shares: 1.5, amount: null,
            tags: Array.from({ length: 21 }, (_, i) => `tag-${i}`),
        });

        const save = await screen.findByRole('button', { name: 'Save' });
        await waitFor(() => expect(save.getAttribute('title')?.split('\n')).toEqual([
            'Price is required.',
            'Amount is required.',
            "Fund A allows 0 decimal places in shares. Change it on the security's page.",
            "This tag set can't grow past 20 tags.",
        ]));
    });
});
