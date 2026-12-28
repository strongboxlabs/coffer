import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubFetch, type FetchStub } from '@/lib/annotations/fetchStub';
import { MERGE_FROM_VERSION_MEMBER, VERSION_MEMBER } from '@/lib/api/transactionVersion';
import {
    LARGE_FRACTIONAL, TYPICAL, type BoundaryPosition, type ShapeCurrency,
} from '@/lib/boundaryTestFixtures';
import type {
    AccountSummary, CreateInvestmentTransactionRequest, InvestmentMergeCandidate,
    LedgerInvestmentAction, PatchInvestmentTransactionRequest,
} from '@/lib/types';
import { editorConflictFixture } from '@/routes/ledgers/register/shell/editorConflictFixture';

import type { InvestmentTxnDraft } from '../validation';
import {
    useInvestmentTxnEditor,
    type InvestmentTxnEditorMode,
    type InvestmentTxnEditorProps,
} from './useInvestmentTxnEditor';

/**
 * The investment editor's logic apart from any layout: the requests a create, an edit and
 * an Accept send, what blocks Save and the reasons given for it, the merge fold, and Add
 * security's prefill. Mocked at `fetch`, so the real client builds the URLs and reads the
 * answers. Shares, Price and Amount run over the boundary matrix (engineering standards
 * 5.2.1): each position in each of a 0-, a 2- and a 3-place currency. Every name and
 * figure is synthetic.
 */

const LEDGER_ID = '00000000-0000-0000-0000-000000000010';
const BROKERAGE_ID = '00000000-0000-0000-0000-000000000200';
const SECURITY_ID = '00000000-0000-0000-0000-000000000900';
const HEADER_ID = '00000000-0000-0000-0000-000000000aaa';
const CANDIDATE_ID = '00000000-0000-0000-0000-000000000bbb';
const CREATE = /\/investment-transactions$/;
const PATCH = /\/investment-transactions\/[^/]+$/;
const MERGE = /\/investment-transactions\/[^/]+\/merge$/;

const brokerage = (currencyCode: string): AccountSummary => ({
    id: BROKERAGE_ID, name: 'Brokerage A', ledgerId: LEDGER_ID, parentId: null, accountType: 'investment',
    categoryKind: null, currencyCode, isActive: true, isSystem: false, feedConnectionId: null,
    needsReviewCount: 0, holdingsAccountId: null, version: 1, isTradeCommission: false,
});

const draftOf = (action: LedgerInvestmentAction | null, over: Partial<InvestmentTxnDraft> = {}): InvestmentTxnDraft => ({
    brokerageAccountId: BROKERAGE_ID, postedAt: '2026-05-03', transactedAt: '', action, payee: '',
    memo: '', checkNumber: '', securityId: SECURITY_ID, shares: null, price: null, amount: null,
    categoryAccountId: null, transferAccountId: null, feeAccountId: null, feeAmount: null, tags: [],
    ...over,
});

const candidate: InvestmentMergeCandidate = {
    headerId: CANDIDATE_ID, version: 4, postedAt: '2026-05-01T00:00:00Z', dayDelta: -2, action: 'buy',
    derivedAction: null, securityTicker: 'FNDA', shares: 10, unitPrice: 180, amount: -1800,
    payee: 'Fund A purchase', counterpartyAccountId: null, counterpartyAccountName: null, origin: 'manual',
};

let stub: FetchStub;
beforeEach(() => {
    stub = stubFetch();
    stub
        .on('GET', /\/securities$/, [{
            id: SECURITY_ID, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: null, exchange: null,
            isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: null,
            shareDecimals: 12,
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
        .on('GET', /\/merge-candidates$/, [candidate])
        .on('POST', CREATE, { headerId: HEADER_ID })
        .on('PATCH', PATCH, { entries: [] })
        .on('POST', MERGE, { entries: [] });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

function setup(
    currency: ShapeCurrency | 'USD',
    mode: InvestmentTxnEditorMode,
    extra: Partial<InvestmentTxnEditorProps> = {},
) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const accounts = [brokerage(currency)];
    const props: InvestmentTxnEditorProps = {
        ledgerId: LEDGER_ID,
        brokerageAccountId: BROKERAGE_ID,
        accounts,
        isTradeCommission: false,
        onCancel: () => {},
        mode,
        ...extra,
    };
    const { result } = renderHook(() => useInvestmentTxnEditor(props), { wrapper });
    return result;
}

// Each position's amount at the currency's places (shares × price, half away from zero),
// written out rather than computed by the arithmetic under test.
const CASES: ReadonlyArray<[BoundaryPosition, ShapeCurrency, string]> = [
    [TYPICAL, 'JPY', '1800'],
    [TYPICAL, 'USD', '1800'],
    [TYPICAL, 'KWD', '1800'],
    [LARGE_FRACTIONAL, 'JPY', '1000000'],
    [LARGE_FRACTIONAL, 'USD', '999999.99'],
    [LARGE_FRACTIONAL, 'KWD', '999999.991'],
];
const CASE_NAMES = CASES.map(([p, c, amount]) => [p.name, c, p, amount] as const);

describe('useInvestmentTxnEditor: a new transaction', () => {
    it.each(CASE_NAMES)('%s position in %s: shares then price work the amount out, and Save creates it', async (_name, currency, position, amount) => {
        const onCreated = vi.fn();
        const editor = setup(currency, { kind: 'new', initialDraft: draftOf('buy'), onCreated });
        await waitFor(() => expect(editor.current.securities).toHaveLength(1));

        act(() => editor.current.setShares(Number(position.quantity)));
        act(() => editor.current.setPrice(Number(position.buyPrice)));

        expect(editor.current.draft.amount).toBe(Number(amount));
        expect(editor.current.saveBlocked).toBe(false);
        expect(editor.current.reasons).toEqual([]);
        expect(editor.current.saveLabel).toBe('Save');

        act(() => editor.current.save());

        await waitFor(() => expect(onCreated).toHaveBeenCalledWith(HEADER_ID));
        const [call] = stub.callsTo('POST', CREATE);
        expect(stub.callsTo('POST', CREATE)).toHaveLength(1);
        expect(call!.body as CreateInvestmentTransactionRequest).toMatchObject({
            action: 'buy', securityId: SECURITY_ID, shares: Number(position.quantity),
            price: Number(position.buyPrice), amount: Number(amount),
        });
    });

    it('sends nothing while Save is blocked', async () => {
        const editor = setup('USD', { kind: 'new', initialDraft: draftOf('buy'), onCreated: vi.fn() });
        await waitFor(() => expect(editor.current.securities).toHaveLength(1));

        act(() => editor.current.save());

        expect(stub.callsTo('POST', CREATE)).toHaveLength(0);
    });
});

describe('useInvestmentTxnEditor: an edit', () => {
    it('patches the header with the version the window shows, sending only the note that changed', async () => {
        const onSaved = vi.fn();
        const editor = setup('USD', {
            kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved,
            initialDraft: draftOf('misc', { securityId: null, amount: -75, categoryAccountId: 'cat-1', memo: 'old note' }),
        });

        act(() => editor.current.setMemo('new note'));
        expect(editor.current.saveLabel).toBe('Save');
        act(() => editor.current.save());

        await waitFor(() => expect(onSaved).toHaveBeenCalledWith([], null, undefined));
        const [call] = stub.callsTo('PATCH', PATCH);
        expect(call!.path).toBe(`/api/ledgers/${LEDGER_ID}/investment-transactions/${HEADER_ID}`);
        expect(call!.search.get('account_id')).toBe(BROKERAGE_ID);
        const body = call!.body as PatchInvestmentTransactionRequest;
        expect(body).toMatchObject({ action: 'misc', amount: -75, memo: 'new note', version: 1 });
        expect(body).not.toHaveProperty('approve');
        expect(body).not.toHaveProperty('tags');
    });
});

describe('useInvestmentTxnEditor: Accept', () => {
    it.each(CASE_NAMES)('%s position in %s: a row accepted as it opened is sent as stored, with the approval', async (_name, currency, position, amount) => {
        const onSaved = vi.fn();
        const hint = { providerKey: 'feed-a', providerSecurityId: 'FNDA' };
        const editor = setup(currency, {
            kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved,
            needsReview: true, providerSecurityHint: hint,
            initialDraft: draftOf('buy', {
                shares: Number(position.quantity), price: Number(position.buyPrice), amount: Number(amount),
            }),
        });

        expect(editor.current.isAccepting).toBe(true);
        expect(editor.current.saveLabel).toBe('Accept');
        expect(editor.current.savingLabel).toBe('Accepting…');
        act(() => editor.current.save());

        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        const body = stub.callsTo('PATCH', PATCH)[0]!.body as PatchInvestmentTransactionRequest;
        expect(body).toMatchObject({
            action: 'buy', securityId: SECURITY_ID, shares: Number(position.quantity),
            price: Number(position.buyPrice), amount: Number(amount), approve: true,
            providerSecurityHint: hint, version: 1,
        });
    });

    it('sends an amount finer than its currency as stored while it is left as opened, and rounds one the user changed', async () => {
        const seed = draftOf('misc', { securityId: null, amount: 120.004, categoryAccountId: 'cat-1' });
        const untouched = setup('USD', {
            kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved: vi.fn(),
            needsReview: true, initialDraft: seed,
        });
        act(() => untouched.current.save());
        await waitFor(() => expect(stub.callsTo('PATCH', PATCH)).toHaveLength(1));
        expect((stub.callsTo('PATCH', PATCH)[0]!.body as PatchInvestmentTransactionRequest).amount).toBe(120.004);

        const changed = setup('USD', {
            kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved: vi.fn(),
            needsReview: true, initialDraft: seed,
        });
        act(() => changed.current.setAmount(120.006));
        act(() => changed.current.save());
        await waitFor(() => expect(stub.callsTo('PATCH', PATCH)).toHaveLength(2));
        expect((stub.callsTo('PATCH', PATCH)[1]!.body as PatchInvestmentTransactionRequest).amount).toBe(120.01);
    });
});

describe('useInvestmentTxnEditor: why Save is blocked', () => {
    it('lists the validation sentences in order, which is what the desktop prints in Save\'s title', async () => {
        const editor = setup('USD', { kind: 'new', initialDraft: draftOf('buy', { securityId: null }), onCreated: vi.fn() });
        await waitFor(() => expect(editor.current.securities).toHaveLength(1));

        expect(editor.current.saveBlocked).toBe(true);
        expect(editor.current.reasons).toEqual([
            'Security is required.', 'Shares are required.', 'Price is required.', 'Amount is required.',
        ]);
    });

    it('asks for an action first', () => {
        const editor = setup('USD', { kind: 'new', initialDraft: draftOf(null), onCreated: vi.fn() });

        expect(editor.current.saveBlocked).toBe(true);
        expect(editor.current.reasons).toEqual(['Pick an action.']);
        expect(editor.current.fieldKeys).toEqual([]);
        expect(editor.current.summary).toBeNull();
    });

    it('adds the second amount\'s sentence while a transfer between currencies lacks it', async () => {
        const other: AccountSummary = {
            ...brokerage('CAD'), id: '00000000-0000-0000-0000-000000000300', name: 'Checking CAD', accountType: 'bank',
        };
        const editor = setup('USD', {
            kind: 'new', onCreated: vi.fn(),
            initialDraft: draftOf('buyx', {
                shares: 10, price: 180, amount: 1800, transferAccountId: other.id,
            }),
        }, { accounts: [brokerage('USD'), other] });
        await waitFor(() => expect(editor.current.securities).toHaveLength(1));

        expect(editor.current.transferAmountError).not.toBeNull();
        expect(editor.current.reasons).toEqual([editor.current.transferAmountError]);
    });

    it('names the tag limit when only it blocks Save, as the message under the field does', async () => {
        const tags = Array.from({ length: 21 }, (_, i) => `tag-${i}`);
        const editor = setup('USD', {
            kind: 'new', onCreated: vi.fn(),
            initialDraft: draftOf('buy', { shares: 10, price: 180, amount: 1800, tags }),
        });
        await waitFor(() => expect(editor.current.securities).toHaveLength(1));

        expect(editor.current.tagsWithinLimit).toBe(false);
        expect(editor.current.saveBlocked).toBe(true);
        expect(editor.current.reasons).toEqual(["This tag set can't grow past 20 tags."]);
    });

    it('names the share places when only they block Save, as the message under the field does', async () => {
        stub.on('GET', /\/securities$/, [{
            id: SECURITY_ID, ticker: 'FNDA', cusip: null, name: 'Fund A', assetClass: null, exchange: null,
            isActive: true, totalQuantity: 0, latestPrice: null, latestPriceAsOf: null, priceCurrencyCode: null,
            shareDecimals: 0,
        }]);
        const editor = setup('USD', {
            kind: 'new', onCreated: vi.fn(),
            initialDraft: draftOf('buy', { shares: 1.5, price: 180, amount: 270 }),
        });
        await waitFor(() => expect(editor.current.sharesPlacesLimit).not.toBeNull());

        expect(editor.current.sharesPlacesLimit).toMatchObject({ securityId: SECURITY_ID, allowed: 0 });
        expect(editor.current.saveBlocked).toBe(true);
        expect(editor.current.reasons).toEqual(["Fund A allows 0 decimal places in shares. Change it on the security's page."]);
    });
});

describe('useInvestmentTxnEditor: the merge fold', () => {
    const edit = () => setup('USD', {
        kind: 'edit', conflict: editorConflictFixture, headerId: HEADER_ID, onSaved: vi.fn(),
        needsReview: true, initialDraft: draftOf('buy', { securityId: null }),
    });

    it('arms a candidate, unblocks Save whatever the form says, and a second pick clears it', async () => {
        const editor = edit();
        await waitFor(() => expect(editor.current.merge.candidates).toHaveLength(1));
        expect(editor.current.saveBlocked).toBe(true);

        act(() => editor.current.merge.toggle(candidate));

        expect(editor.current.merge.armedHeaderId).toBe(CANDIDATE_ID);
        expect(editor.current.isMerging).toBe(true);
        expect(editor.current.saveBlocked).toBe(false);
        expect(editor.current.reasons).toEqual([]);
        expect(editor.current.saveLabel).toBe('Fold into selected →');
        expect(editor.current.savingLabel).toBe('Folding…');
        expect(editor.current.summary).toMatchObject({ headline: 'Fold into 2026-05-01', figure: '-$1,800.00' });

        act(() => editor.current.merge.toggle(candidate));

        expect(editor.current.merge.armedHeaderId).toBeNull();
        expect(editor.current.saveBlocked).toBe(true);
        expect(editor.current.saveLabel).toBe('Accept');
    });

    it('sends the merge alone, naming both versions', async () => {
        const editor = edit();
        await waitFor(() => expect(editor.current.merge.candidates).toHaveLength(1));
        act(() => editor.current.merge.toggle(candidate));

        act(() => editor.current.save());

        await waitFor(() => expect(stub.callsTo('POST', MERGE)).toHaveLength(1));
        const [call] = stub.callsTo('POST', MERGE);
        expect(call!.path).toBe(`/api/ledgers/${LEDGER_ID}/investment-transactions/${HEADER_ID}/merge`);
        expect(call!.body).toEqual({
            fromHeaderId: CANDIDATE_ID, [MERGE_FROM_VERSION_MEMBER]: candidate.version, [VERSION_MEMBER]: 1,
        });
        expect(stub.callsTo('PATCH', PATCH)).toHaveLength(0);
    });
});

describe('useInvestmentTxnEditor: Add security', () => {
    it('opens with what was typed, a ticker or a name, and closes again', () => {
        const editor = setup('USD', { kind: 'new', initialDraft: draftOf('buy'), onCreated: vi.fn() });
        expect(editor.current.createSecurity.isOpen).toBe(false);

        act(() => editor.current.createSecurity.open('fnda'));
        expect(editor.current.createSecurity.isOpen).toBe(true);
        expect(editor.current.createSecurity.prefill).toEqual({ initialTicker: 'FNDA', initialName: undefined });

        act(() => editor.current.createSecurity.open('Broad market fund'));
        expect(editor.current.createSecurity.prefill).toEqual({ initialTicker: undefined, initialName: 'Broad market fund' });

        act(() => editor.current.createSecurity.close());
        expect(editor.current.createSecurity.isOpen).toBe(false);
        expect(editor.current.createSecurity.prefill).toBeNull();
    });

    it('selects the security it made and refreshes the catalogue', async () => {
        const editor = setup('USD', { kind: 'new', initialDraft: draftOf('buy', { securityId: null }), onCreated: vi.fn() });
        await waitFor(() => expect(editor.current.securities).toHaveLength(1));
        act(() => editor.current.createSecurity.open('x'));

        act(() => editor.current.createSecurity.created(SECURITY_ID));

        expect(editor.current.createSecurity.isOpen).toBe(false);
        expect(editor.current.draft.securityId).toBe(SECURITY_ID);
        await waitFor(() => expect(stub.callsTo('GET', /\/securities$/).length).toBeGreaterThan(1));
    });
});

describe('useInvestmentTxnEditor: picking an action', () => {
    it('re-signs the Amount the bank gave to the action\'s convention', () => {
        const editor = setup('USD', {
            kind: 'new', onCreated: vi.fn(),
            initialDraft: draftOf(null, { amount: -250 }),
        });

        act(() => editor.current.pickAction('buy'));

        expect(editor.current.action).toBe('buy');
        expect(editor.current.draft.amount).toBe(250);
        expect(editor.current.fieldKeys).toContain('shares');
    });
});
