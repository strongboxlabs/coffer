import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from './validation';
import * as apiModule from '@/lib/api';
import type { AccountSummary } from '@/lib/types';

/**
 * An investment account's default dividend and fee categories (FU-055, ADR-0123) start a
 * NEW transaction in the editor, and only there: picking a dividend action fills an empty
 * Category, typing a fee amount fills an empty fee category, an edit keeps what it holds,
 * and a deactivated default is never proposed. Mocked at the api module, as the editor's
 * other tests; the editor's own wiring is what is exercised.
 */

import { editorConflictFixture } from '@/routes/ledgers/register/shell/editorConflictFixture';

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const DIVIDEND_ID = '00000000-0000-0000-0000-000000000301';
const FEE_ID = '00000000-0000-0000-0000-000000000302';
const OTHER_ID = '00000000-0000-0000-0000-000000000303';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';

const base: Omit<AccountSummary, 'id' | 'name' | 'accountType'> = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
};

function accounts(opts: { feeActive?: boolean; defaults?: AccountSummary['defaults'] } = {}): AccountSummary[] {
    return [
        {
            ...base, id: BROKERAGE_ID, name: 'Brokerage A', accountType: 'investment',
            defaults: opts.defaults === undefined
                ? { dividendCategoryId: DIVIDEND_ID, feeCategoryId: FEE_ID }
                : opts.defaults,
        },
        { ...base, id: DIVIDEND_ID, name: 'Dividend income', accountType: 'category', categoryKind: 'income' },
        {
            ...base, id: FEE_ID, name: 'Investment fees', accountType: 'category', categoryKind: 'expense',
            isActive: opts.feeActive ?? true,
        },
        { ...base, id: OTHER_ID, name: 'Other income', accountType: 'category', categoryKind: 'income' },
    ];
}

const EDIT_DRAFT: InvestmentTxnDraft = {
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-01', transactedAt: '', action: 'buy',
    payee: 'Payee One', memo: '', checkNumber: '', securityId: null, shares: null, price: null,
    amount: null, categoryAccountId: null, transferAccountId: null, feeAccountId: null,
    feeAmount: null, tags: [],
};

function renderEditor(list: AccountSummary[], kind: 'new' | 'edit', initialDraft?: InvestmentTxnDraft) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <InvestmentTxnRowEdit
                ledgerId={LEDGER_ID}
                brokerageAccountId={BROKERAGE_ID}
                accounts={list}
                isTradeCommission={false}
                cols="1fr"
                onCancel={() => {}}
                mode={kind === 'new'
                    ? { kind: 'new', initialDraft, onCreated: () => {} }
                    : { kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, initialDraft: initialDraft ?? EDIT_DRAFT, onSaved: () => {} }}
            />
        </QueryClientProvider>,
    );
}

const pickAction = (action: string) =>
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: action } });
const categoryField = () => screen.getByRole('combobox', { name: 'Category' });
const feeCategoryField = () => screen.getByRole('combobox', { name: 'Fee category' });
const typeFee = (text: string) => {
    const input = screen.getByLabelText('Fee amount');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.blur(input);
};

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(apiModule, 'fetchSecurities').mockResolvedValue([]);
    vi.spyOn(apiModule, 'fetchHoldings').mockResolvedValue({
        accountId: BROKERAGE_ID, accountName: 'Brokerage A', currencyCode: 'USD',
        summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
        positions: [],
    });
    vi.spyOn(apiModule, 'fetchFrequentCounterparties').mockResolvedValue({ accounts: [], categories: [] });
    vi.spyOn(apiModule, 'fetchInvestmentMergeCandidates').mockResolvedValue([]);
    vi.spyOn(apiModule, 'fetchSimilarPayees').mockResolvedValue([]);
    vi.spyOn(apiModule, 'fetchPayees').mockResolvedValue([]);
    vi.spyOn(apiModule, 'fetchTags').mockResolvedValue([]);
});

describe('an account\'s default dividend category', () => {
    it.each(['dividend_cash', 'dividend_reinvest', 'divx'])(
        'starts a new %s on it', async (action) => {
            renderEditor(accounts(), 'new');

            pickAction(action);

            await waitFor(() => expect(categoryField()).toHaveValue('Dividend income'));
        },
    );

    it('leaves a miscellaneous row\'s Category empty: it is not a dividend', () => {
        renderEditor(accounts(), 'new');

        pickAction('misc');

        expect(categoryField()).toHaveValue('');
    });

    it('never replaces a category already chosen', async () => {
        const seeded: InvestmentTxnDraft = { ...EDIT_DRAFT, action: 'buy', categoryAccountId: OTHER_ID };
        renderEditor(accounts(), 'new', seeded);

        pickAction('dividend_cash');

        await waitFor(() => expect(categoryField()).toHaveValue('Other income'));
    });

    it('does not touch an existing transaction', () => {
        renderEditor(accounts(), 'edit');

        pickAction('dividend_cash');

        expect(categoryField()).toHaveValue('');
    });

    it('starts nothing when the account sets no default', () => {
        renderEditor(accounts({ defaults: null }), 'new');

        pickAction('dividend_cash');

        expect(categoryField()).toHaveValue('');
    });
});

describe('an account\'s default fee category', () => {
    it('fills in when the first fee figure is typed, not before', async () => {
        renderEditor(accounts(), 'new', { ...EDIT_DRAFT, action: 'buy' });

        expect(feeCategoryField()).toHaveValue('');
        typeFee('7');

        await waitFor(() => expect(feeCategoryField()).toHaveValue('Investment fees'));
    });

    it('is not proposed once its category is deactivated', async () => {
        renderEditor(accounts({ feeActive: false }), 'new', { ...EDIT_DRAFT, action: 'buy' });

        typeFee('7');

        await waitFor(() => expect(screen.getByLabelText('Fee amount')).toHaveValue(7));
        expect(feeCategoryField()).toHaveValue('');
    });

    it('does not touch an existing transaction', async () => {
        renderEditor(accounts(), 'edit');

        typeFee('7');

        await waitFor(() => expect(screen.getByLabelText('Fee amount')).toHaveValue(7));
        expect(feeCategoryField()).toHaveValue('');
    });
});
