import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { EditorDialog } from '@/components/ui/EditorDialog';
import { stubFetch } from '@/lib/annotations/fetchStub';
import type { AccountSummary } from '@/lib/types';
import { editorConflictFixture } from '@/routes/ledgers/register/shell/editorConflictFixture';

import { InvestmentTxnRowEdit } from './InvestmentTxnRowEdit';
import type { InvestmentTxnDraft } from './validation';

/**
 * Add security, opened from the investment editor while it sits in a narrow dialog (Review,
 * a reminder's Post), is the same dialog as everywhere else on the desktop: the editor's
 * touch-size classes for its own fields belong to those fields, not to a dialog it opens.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const ACCOUNT_ID = '00000000-0000-0000-0000-000000000200';
const CATEGORY_ID = '00000000-0000-0000-0000-000000000300';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';

const NARROW = '@max-3xl/dialog:';

const base: Omit<AccountSummary, 'id' | 'name' | 'accountType'> = {
    ledgerId: LEDGER_ID, parentId: null, categoryKind: null, currencyCode: 'USD', isActive: true,
    isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false,
};
const ACCOUNTS: AccountSummary[] = [
    { ...base, id: ACCOUNT_ID, name: 'Brokerage A', accountType: 'investment' },
    { ...base, id: CATEGORY_ID, name: 'Category A', accountType: 'category', categoryKind: 'expense' },
];

const DRAFT: InvestmentTxnDraft = {
    brokerageAccountId: ACCOUNT_ID, postedAt: '2026-05-01', transactedAt: '', action: 'buy',
    payee: 'Payee One', memo: '', checkNumber: '', securityId: null, shares: null, price: null,
    amount: -75, categoryAccountId: null, transferAccountId: null, feeAccountId: null,
    feeAmount: null, tags: [],
};

beforeEach(() => {
    const stub = stubFetch();
    stub.on('GET', /\/securities$/, []);
    stub.on('GET', /\/payees$/, []);
    stub.on('GET', /\/tags$/, []);
    stub.on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] });
    stub.on('GET', /\/merge-candidates$/, []);
    stub.on('GET', /\/similar-payees$/, []);
    stub.on('GET', /\/holdings$/, {
        accountId: ACCOUNT_ID, accountName: 'Brokerage A', currencyCode: 'USD',
        summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
        positions: [],
    });
});

describe('Add security from the investment editor in a dialog', () => {
    it('keeps its own field sizes, not the editor\'s touch size', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const user = userEvent.setup();
        render(
            <QueryClientProvider client={client}>
                <EditorDialog ariaLabel="Editor" title="Editor" onClose={() => {}}>
                    <InvestmentTxnRowEdit
                        ledgerId={LEDGER_ID}
                        brokerageAccountId={ACCOUNT_ID}
                        accounts={ACCOUNTS}
                        isTradeCommission={false}
                        layout="dialog"
                        onCancel={() => {}}
                        mode={{ kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, initialDraft: DRAFT, onSaved: () => {} }}
                    />
                </EditorDialog>
            </QueryClientProvider>,
        );

        // The editor's own field is touch size, so the class under test is the one in play.
        expect(screen.getByLabelText('Payee')).toHaveClass(`${NARROW}h-control-40px`);

        await user.type(await screen.findByRole('combobox', { name: 'Security' }), 'ZZQQ');
        await user.click(await screen.findByText('+ Create new security "ZZQQ"'));
        const added = await screen.findByRole('dialog', { name: 'Add security' });

        for (const el of [
            within(added).getByLabelText(/Ticker/),
            within(added).getByLabelText(/Name/),
            within(added).getByLabelText(/Share decimals/),
        ]) {
            expect(el).not.toHaveClass(`${NARROW}h-control-40px`);
        }
    });
});
