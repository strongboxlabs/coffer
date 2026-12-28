import { describe, expect, it } from 'vitest';

import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import type { AccountSummary, InvestmentRow } from '@/lib/types';

import { investmentAccept } from './acceptGate';
import { investmentEditContext, type InvestmentEditContext } from './editContext';

/**
 * The investment editor's Accept as a pure function: available exactly when the
 * editor's Accept button would be enabled for the row as it opens, and the body it
 * sends is the editor's. Rows are feed rows as the sync lands them (bank-shape, the
 * investment detail parked in the ingest_* carriers) and stored investment events.
 */

const BROKERAGE = '11111111-1111-1111-1111-111111111111';
const UNCATEGORIZED = '22222222-2222-2222-2222-222222222222';
const INCOME_CAT = '33333333-3333-3333-3333-333333333333';
const SECURITY = '99999999-9999-9999-9999-999999999999';
const HEADER = '00000000-0000-0000-0000-000000000aaa';

function account(over: Partial<AccountSummary> & { id: string }): AccountSummary {
    return {
        ledgerId: 'ledger-1', parentId: null, name: 'Account', accountType: 'bank',
        categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
        feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
        isTradeCommission: false, institutionName: null, version: 1,
        ...over,
    };
}

const ACCOUNTS: AccountSummary[] = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: UNCATEGORIZED, name: 'Uncategorized', accountType: 'category', categoryKind: 'expense', isSystem: true }),
    account({ id: INCOME_CAT, name: 'Dividends', accountType: 'category', categoryKind: 'income' }),
];

function leg(over: Partial<InvestmentRow> & { accountId: string; amount: number }): InvestmentRow {
    return {
        ...NO_NOTES,
        kind: 'investment', id: `leg-${over.accountId.slice(0, 4)}`, payee: 'Payee One', memo: null,
        postedAt: '2026-05-15T00:00:00Z', transactedAt: null, status: 'uncleared',
        isHidden: false, balanceAfter: null, origin: 'manual', isPending: false,
        currencyCode: 'USD', balanceCurrencyCode: 'USD',
        investmentAction: null, externalId: null, checkNumber: null, counterpartyId: 'cp',
        txnGroupId: null, legIndex: 0, counterpartyAccountId: null, counterpartyAccountName: null,
        counterpartyAccountType: null, tags: [], headerId: HEADER, clearedAt: null,
        clearedByUserId: null, createdAt: '2026-05-15T00:00:00Z', onlineMatchFitid: null,
        onlineMatchFiId: null, needsReview: true, securityId: null, securityTicker: null,
        securityName: null, quantity: null, unitPrice: null, postingRole: null,
        ingestActionHint: null, ingestSecurityId: null, ingestShares: null, ingestUnitPrice: null,
        ingestFee: null, ingestAmount: null, ingestSecurityTickerHint: null,
        categoryAccountId: null, categoryAccountName: null, categoryAccountType: null,
        transferAccountId: null, transferAccountName: null, transferAccountType: null,
        feeAmount: null, feeCategoryId: null, feeCategoryName: null, providerRawPayload: null,
        headerAccountNetAmount: null, providerKey: null, isMergeWinner: false, importSource: null,
        version: 1,
        derivedAction: null, accountPostingsOnHeader: 1, headerTotalPostings: 2,
        ...over,
    };
}

/** A feed row as the sync lands it: the brokerage's cash leg and an Uncategorized counterparty. */
function feedRow(carriers: Partial<InvestmentRow>, cash = -1858.33): InvestmentRow[] {
    const feed = { origin: 'simplefin', providerKey: 'simplefin', needsReview: true, ...carriers };
    return [
        leg({ accountId: BROKERAGE, amount: cash, ...feed }),
        leg({ accountId: UNCATEGORIZED, amount: -cash, legIndex: 1, ...feed }),
    ];
}

function accept(legs: InvestmentRow[]) {
    const context = investmentEditContext(HEADER, BROKERAGE, legs);
    expect(context).not.toBeNull();
    return investmentAccept(context!, ACCOUNTS);
}

describe('investmentAccept: a feed row that carries only the classifier\'s hint', () => {
    const COMPLETE = {
        ingestActionHint: 'buy', ingestSecurityId: SECURITY, ingestShares: 37.51234567,
        ingestUnitPrice: 49.5412, ingestAmount: -1858.33, ingestSecurityTickerHint: 'TICKA',
    };

    it('is accepted through the editor\'s save when the draft the editor opens is valid', () => {
        const got = accept(feedRow(COMPLETE));

        expect(got.eligible).toBe(true);
        if (!got.eligible) return;
        // This is the save that confirms the action, so it promotes the hint.
        expect(got.promotesHint).toBe(true);
        expect(got.body).toMatchObject({
            action: 'buy',
            brokerageAccountId: BROKERAGE,
            securityId: SECURITY,
            shares: 37.51234567,
            approve: true,
            // The save records the (ticker -> security) mapping the next sync reads.
            providerSecurityHint: { providerKey: 'simplefin', providerSecurityId: 'TICKA' },
        });
        // The figure the file settled at is kept, not rebuilt from shares x price.
        expect(got.body.amount).toBe(1858.33);
    });

    it('is not available when the editor\'s Accept would be disabled: no security', () => {
        const got = accept(feedRow({ ...COMPLETE, ingestSecurityId: null }));

        expect(got.eligible).toBe(false);
        if (got.eligible) return;
        expect(got.reasons.length).toBeGreaterThan(0);
        expect(got.reasons.join(' ')).toMatch(/security/i);
    });

    it('is not available when the editor\'s Accept would be disabled: no shares', () => {
        const got = accept(feedRow({ ...COMPLETE, ingestShares: null, ingestUnitPrice: null }));

        expect(got.eligible).toBe(false);
    });
});

describe('investmentAccept: a feed row with no hint', () => {
    it('is not available: the editor opens with no action, and says to pick one', () => {
        const got = accept(feedRow({}));

        expect(got).toEqual({ eligible: false, reasons: ['Pick an action.'] });
    });
});

describe('investmentAccept: a transfer to an account in another currency', () => {
    const EURO = '66666666-6666-6666-6666-666666666666';
    const accounts = [...ACCOUNTS, account({ id: EURO, name: 'Euro account', currencyCode: 'EUR' })];
    const contextOf = (transferAmount: number | null): InvestmentEditContext => ({
        headerId: HEADER, needsReview: true, fromFeed: true,
        inherited: { memo: null, tags: [], fromAccountId: null, fromRole: null },
        initialDraft: {
            brokerageAccountId: BROKERAGE, postedAt: '2026-05-15', transactedAt: '', action: 'buyx',
            payee: 'Payee One', memo: '', checkNumber: '', securityId: SECURITY, shares: 10, price: 100,
            amount: 1000, categoryAccountId: null, transferAccountId: EURO, transferAmount,
            feeAccountId: null, feeAmount: null, tags: [],
        },
    });

    it('is not available until its second amount is there: the editor asks for it', () => {
        const got = investmentAccept(contextOf(null), accounts);

        expect(got.eligible).toBe(false);
        if (got.eligible) return;
        expect(got.reasons.join(' ')).toMatch(/EUR/);
    });

    it('is accepted with the second amount signed as the editor sends it', () => {
        const got = investmentAccept(contextOf(912.55), accounts);

        expect(got.eligible ? [] : got.reasons).toEqual([]);
        if (!got.eligible) return;
        // BuyXfr pays from the transfer account: its own leg is the negative.
        expect(got.body.transferAmount).toBe(-912.55);
    });
});

describe('investmentAccept: a row that already carries its action', () => {
    // A stored Buy: the brokerage's cash leg and the holdings leg that carries the security.
    const HOLDINGS = '55555555-5555-5555-5555-555555555555';
    const event = { investmentAction: 'buy', postingRole: 'security', headerTotalPostings: 2 } as const;
    const buy = (holdings: Partial<InvestmentRow> = {}): InvestmentRow[] => [
        leg({ accountId: BROKERAGE, amount: -1858.33, ...event }),
        leg({
            accountId: HOLDINGS, amount: 1858.33, legIndex: 1, securityId: SECURITY,
            quantity: 37.51234567, unitPrice: 49.5412, ...event, ...holdings,
        }),
    ];

    it('is accepted by the plain approve: nothing is rebuilt and written back', () => {
        const got = accept(buy());

        expect(got.eligible ? [] : got.reasons).toEqual([]);
        expect(got.eligible).toBe(true);
        if (!got.eligible) return;
        expect(got.promotesHint).toBe(false);
    });

    it('is not available when the editor\'s Accept would be disabled: no security', () => {
        const got = accept(buy({ securityId: null }));

        expect(got.eligible).toBe(false);
    });
});
