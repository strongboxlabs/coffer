import type { ReactElement } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { stubFetch, type FetchStub, type StubbedCall } from '@/lib/annotations/fetchStub';
import type { ShapeCurrency } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, MergeCandidateDto } from '@/lib/types';
import { createTransaction } from '@/lib/api';
import type { PayeeSuggestion } from '@/lib/types/payee';

import { saveBankEdit } from '../../../../bank-edit/save';
import { TxnRowEdit, type TxnRowEditCommonProps, type TxnRowMode } from '../../../../TxnRowEdit';
import { BankTxnEditorSheet } from './BankTxnEditorSheet';

/**
 * What the bank phone editor sheet's tests share: a ledger with a checking account, two savings
 * accounts (one in the register's currency, one in euros) and two categories, the reads the editor
 * makes answered at `fetch`, and a way to mount either screen of the editor (the desktop's row, the
 * phone's sheet) over the same props. Every name and figure is synthetic.
 */

export const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
export const SOURCE_ID = '00000000-0000-0000-0000-000000000100';
export const SAME_ID = '00000000-0000-0000-0000-000000000101';
export const EUR_ID = '00000000-0000-0000-0000-000000000200';
export const GROCERIES_ID = '00000000-0000-0000-0000-000000000300';
export const FUEL_ID = '00000000-0000-0000-0000-000000000301';
export const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';
export const LEG_ID = '00000000-0000-0000-0000-000000000bbb';
export const CREATE = /\/transactions$/;
export const PATCH = /\/transactions\/[^/]+$/;
export const MERGE = /\/transactions\/[^/]+\/merge$/;
export const DERIVED = /\/fx-rates\/[A-Z]{3}\/[A-Z]{3}\/derived$/;

const account = (over: Partial<AccountSummary> & { id: string; name: string }): AccountSummary => ({
    ledgerId: LEDGER_ID, parentId: null, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    version: 1, isTradeCommission: false, ...over,
});

/** The ledger's accounts, the register's own in `currency`. */
export const accountsFor = (currency: string): AccountSummary[] => [
    account({ id: SOURCE_ID, name: 'Checking A', currencyCode: currency }),
    account({ id: SAME_ID, name: 'Savings B', currencyCode: currency }),
    account({ id: EUR_ID, name: 'Savings A', currencyCode: 'EUR' }),
    account({ id: GROCERIES_ID, name: 'Groceries', accountType: 'category', categoryKind: 'expense' }),
    account({ id: FUEL_ID, name: 'Fuel', accountType: 'category', categoryKind: 'expense' }),
];

export const PATHS = new Map([
    [SOURCE_ID, 'Checking A'], [SAME_ID, 'Savings B'], [EUR_ID, 'Savings A'],
    [GROCERIES_ID, 'Food/Groceries'], [FUEL_ID, 'Auto/Fuel'],
]);

/** The places a currency's amounts are written at. */
const PLACES: Record<string, number> = { JPY: 0, USD: 2, EUR: 2, KWD: 3 };

/** A derived rate of `rate` for 2026-12-24, converting the asked amount at it. */
export function rateOf(rate: number) {
    return (call: StubbedCall) => {
        const [, from, to] = /\/fx-rates\/([A-Z]{3})\/([A-Z]{3})\/derived$/.exec(call.path)!;
        const amount = call.search.get('amount');
        return {
            fromCurrency: from, toCurrency: to, date: call.search.get('date'), reportingCurrency: 'USD',
            rate, rateDate: '2026-12-24', legs: [],
            converted: amount === null ? null : Number((Number(amount) * rate).toFixed(PLACES[to!] ?? 2)),
            rateUnavailable: [],
        };
    };
}

export const CANDIDATE_ID = '00000000-0000-0000-0000-000000000bbc';
export const CANDIDATE: MergeCandidateDto = {
    headerId: CANDIDATE_ID, version: 4, payee: 'Payee 2', postedAt: '2026-12-22T00:00:00Z', origin: 'manual',
    postings: [{ counterpartyAccountId: GROCERIES_ID, counterpartyAccountName: 'Groceries' }],
};

let stub: FetchStub;

/** The fetch stub of the current test, once `installBankHarness` has registered it. */
export const stubbed = (): FetchStub => stub;

/** Answers the reads the editor makes and registers the stub around each test of the calling file. */
export function installBankHarness(): void {
    beforeEach(() => {
        stub = stubFetch();
        window.localStorage.setItem('coffer.layout', 'phone');
        stub
            .on('GET', /\/frequent-counterparties$/, { accounts: [], categories: [] })
            .on('GET', /\/tags$/, [])
            .on('GET', /\/similar-payees$/, [])
            .on('GET', /\/merge-candidates$/, [])
            .on('GET', DERIVED, rateOf(0.9))
            .on('POST', CREATE, { headerId: HEADER_ID })
            .on('PATCH', PATCH, { entries: [] })
            .on('POST', MERGE, { entries: [] });
    });
    afterEach(() => {
        window.localStorage.removeItem('coffer.layout');
        vi.unstubAllGlobals();
    });
}

export type Shell = 'desktop' | 'phone';

export const newMode = (over: Partial<Extract<TxnRowMode, { kind: 'new' }>> = {}): TxnRowMode => ({
    kind: 'new', sourceAccountId: SOURCE_ID, postedAt: '2026-12-24', ...over,
});

export const editMode = (over: Partial<Extract<TxnRowMode, { kind: 'edit' }>> = {}): TxnRowMode => ({
    kind: 'edit',
    headerId: HEADER_ID,
    sourceAccountId: SOURCE_ID,
    postings: [{
        legId: LEG_ID, counterpartyAccountId: GROCERIES_ID, counterpartyAccountName: 'Groceries',
        amount: -1800, legMemo: null, legTags: [],
    }],
    payee: 'Payee 1', memo: null, checkNumber: null, postedAt: '2026-12-03T00:00:00.000Z', transactedAt: null,
    balanceAfter: 100, balanceCurrencyCode: 'USD', tags: [], inherited: null, needsReview: false,
    ...over,
});

/** Two or more source lines, as stored. */
export function splitSeed(
    lines: ReadonlyArray<{ counterparty: string | null; amount: number; memo?: string | null; tags?: readonly string[] }>,
): Extract<TxnRowMode, { kind: 'edit' }>['postings'] {
    return lines.map((l, i) => ({
        legId: `00000000-0000-0000-0000-0000000001${String(i).padStart(2, '0')}`,
        counterpartyAccountId: l.counterparty,
        counterpartyAccountName: l.counterparty === null ? null : (PATHS.get(l.counterparty) ?? null),
        amount: l.amount,
        legMemo: l.memo ?? null,
        legTags: l.tags ?? [],
    }));
}

export type EditorProps = {
    mode: TxnRowMode;
    payees?: readonly PayeeSuggestion[];
    accounts?: AccountSummary[];
    onSaveCreate?: TxnRowEditCommonProps['onSaveCreate'];
    onSavePatch?: TxnRowEditCommonProps['onSavePatch'];
    onCancel?: () => void;
    isSaving?: boolean;
    saveError?: TxnRowEditCommonProps['saveError'];
    hints?: boolean;
    taxDate?: boolean;
    amountNote?: string | null;
    footerLeading?: TxnRowEditCommonProps['footerLeading'];
    submitLabel?: string;
    submittingLabel?: string;
    /** The phone sheet's pre-edit balance (ADR-0134 C13); ignored by the desktop's row. */
    preEditBalance?: boolean;
    title?: string;
};

/** The props both screens take, for a ledger whose register account is in `currency`. */
export function editorProps(currency: ShapeCurrency | string, props: EditorProps): TxnRowEditCommonProps {
    const { preEditBalance: _p, title: _t, ...rest } = props;
    return {
        // A host's own save, as the register's: the create, or the merge or the PATCH at the version the
        // editor opened on. A test that wants the body alone passes its own.
        onSaveCreate: (body) => { void createTransaction(LEDGER_ID, body); },
        onSavePatch: (body) => { void saveBankEdit(LEDGER_ID, HEADER_ID, body, SOURCE_ID, 1); },
        ledgerId: LEDGER_ID,
        payees: [],
        accounts: accountsFor(currency),
        accountPaths: PATHS,
        currency,
        onCancel: () => {},
        isSaving: false,
        saveError: null,
        ...rest,
    };
}

/** Renders `ui` under a fresh query client. */
export function renderWithClient(ui: ReactElement) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** Mounts one screen of the editor in a ledger whose register account is in `currency`. */
export function mountEditor(shell: Shell, currency: ShapeCurrency | string, props: EditorProps) {
    const common = editorProps(currency, props);
    return renderWithClient(
        shell === 'desktop'
            ? <TxnRowEdit {...common} cols="repeat(8, minmax(0, 1fr))" cancelOnOutsideClick={false} />
            : <BankTxnEditorSheet {...common} preEditBalance={props.preEditBalance} title={props.title} />,
    );
}
