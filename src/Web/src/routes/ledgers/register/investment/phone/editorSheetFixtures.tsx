import type { ReactElement } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import type { ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, LedgerInvestmentAction } from '@/lib/types';
import type { PayeeSuggestion } from '@/lib/types/payee';
import { editorConflictFixture } from '@/routes/ledgers/register/shell/editorConflictFixture';

import { InvestmentTxnRowEdit } from '../../../investment-edit/InvestmentTxnRowEdit';
import type { InvestmentTxnEditorProps } from '../../../investment-edit/hooks/useInvestmentTxnEditor';
import type { InvestmentTxnDraft } from '../../../investment-edit/validation';
import { InvestmentTxnEditorSheet } from './InvestmentTxnEditorSheet';

/**
 * What the phone editor sheet's tests share: a ledger with one brokerage, a security, the
 * reads the editor makes answered at `fetch`, and a way to mount either screen of the
 * editor (the desktop's row, the phone's sheet) over the same props. Every name and figure
 * is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
export const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
export const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
export const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';
export const CREATE = /\/investment-transactions$/;
export const PATCH = /\/investment-transactions\/[^/]+$/;

export const brokerage = (currencyCode: string): AccountSummary => ({
    id: BROKERAGE_ID, name: 'Brokerage A', ledgerId: LEDGER_ID, parentId: null, accountType: 'investment',
    categoryKind: null, currencyCode, isActive: true, isSystem: false, feedConnectionId: null,
    needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
});

export const draftOf = (
    action: LedgerInvestmentAction | null,
    over: Partial<InvestmentTxnDraft> = {},
): InvestmentTxnDraft => ({
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-03', transactedAt: '', action, payee: '',
    memo: '', checkNumber: '', securityId: SECURITY_ID, shares: null, price: null, amount: null,
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
    ...over,
});

let stub: FetchStub;
let shareDecimals = 12;

/** The fetch stub of the current test, once `installEditorHarness` has registered it. */
export const stubbed = (): FetchStub => stub;

/** The places of a share count the security allows, for the current test (12 until it says). */
export function allowSharePlaces(places: number): void {
    shareDecimals = places;
}

/** Answers the reads the editor makes and registers the stub around each test of the calling file. */
export function installEditorHarness(payees: readonly PayeeSuggestion[] = []): void {
    beforeEach(() => {
        stub = stubFetch();
        shareDecimals = 12;
        window.localStorage.setItem('coffer.layout', 'phone');
        stub
            .on('GET', /\/securities$/, () => [{
                id: SECURITY_ID, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: null, exchange: null,
                isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: null,
                shareDecimals,
            }])
            .on('GET', /\/holdings$/, {
                accountId: BROKERAGE_ID, accountName: 'Brokerage A', currencyCode: 'USD',
                summary: { portfolioValue: 0, costBasis: 0, unrealizedGain: 0, percentChange: 0, cashBalance: 0, total: 0 },
                positions: [],
            })
            .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
            .on('GET', /\/payees$/, payees)
            .on('GET', /\/tags$/, [])
            .on('GET', /\/similar-payees$/, [])
            .on('GET', /\/merge-candidates$/, [])
            .on('GET', /\/lots$/, { lots: [], mayDiffer: false })
            .on('POST', CREATE, { headerId: HEADER_ID })
            .on('PATCH', PATCH, { entries: [] });
    });
    afterEach(() => {
        window.localStorage.removeItem('coffer.layout');
        vi.unstubAllGlobals();
    });
}

export type Shell = 'desktop' | 'phone';

type EditorProps = Omit<InvestmentTxnEditorProps, 'ledgerId' | 'brokerageAccountId' | 'accounts' | 'isTradeCommission' | 'onCancel'>
    & Partial<Pick<InvestmentTxnEditorProps, 'accounts' | 'isTradeCommission' | 'onCancel'>>;

/** The props both screens take, for a ledger whose brokerage is in `currency`. */
export function editorProps(currency: ShapeCurrency, props: EditorProps): InvestmentTxnEditorProps {
    return {
        ledgerId: LEDGER_ID,
        brokerageAccountId: BROKERAGE_ID,
        accounts: [brokerage(currency)],
        isTradeCommission: false,
        onCancel: () => {},
        ...props,
    };
}

/** Renders `ui` under a fresh query client. */
export function renderWithClient(ui: ReactElement) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** Mounts one screen of the editor in a ledger whose brokerage is in `currency`. */
export function mountEditor(shell: Shell, currency: ShapeCurrency, props: EditorProps) {
    const common = editorProps(currency, props);
    return renderWithClient(
        shell === 'desktop'
            ? <InvestmentTxnRowEdit {...common} cols="1fr" />
            : <InvestmentTxnEditorSheet {...common} />,
    );
}

export { editorConflictFixture };
