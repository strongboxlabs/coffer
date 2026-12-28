import { NO_NOTES } from '@/lib/annotations/rowNotesFixture';
import type { BoundaryPosition } from '@/lib/boundaryTestFixtures';
import type { AccountSummary, InvestmentRow } from '@/lib/types';

// Test support for the investment register's Accept: feed rows as the sync lands them (bank
// shape, the investment detail parked in the ingest_* carriers), and the accounts they sit in.
// Every name and figure is synthetic.

export const BROKERAGE = '11111111-1111-1111-1111-111111111111';
export const UNCATEGORIZED = '22222222-2222-2222-2222-222222222222';
export const INCOME_CAT = '33333333-3333-3333-3333-333333333333';
export const SECURITY = '99999999-9999-9999-9999-999999999999';
export const HEADER = '00000000-0000-0000-0000-000000000aaa';

export function account(over: Partial<AccountSummary> & { id: string }): AccountSummary {
    return {
        ledgerId: 'ledger-1', parentId: null, name: 'Account', accountType: 'bank',
        categoryKind: null, currencyCode: 'USD', isActive: true, isSystem: false,
        feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
        isTradeCommission: false, institutionName: null, version: 1,
        ...over,
    };
}

export const ACCOUNTS: AccountSummary[] = [
    account({ id: BROKERAGE, name: 'Brokerage', accountType: 'investment' }),
    account({ id: UNCATEGORIZED, name: 'Uncategorized', accountType: 'category', categoryKind: 'expense', isSystem: true }),
    account({ id: INCOME_CAT, name: 'Dividends', accountType: 'category', categoryKind: 'income' }),
];

export function leg(over: Partial<InvestmentRow> & { accountId: string; amount: number }): InvestmentRow {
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
export function feedRow(carriers: Partial<InvestmentRow>, cash: number): InvestmentRow[] {
    const feed = { origin: 'simplefin', providerKey: 'simplefin', needsReview: true, ...carriers };
    return [
        leg({ accountId: BROKERAGE, amount: cash, ...feed }),
        leg({ accountId: UNCATEGORIZED, amount: -cash, legIndex: 1, ...feed }),
    ];
}

/** The figure a feed settled a buy of each boundary position at, worked out by hand: shares x price, to the cent. */
export const SETTLED: Readonly<Record<string, number>> = { typical: 1800, 'large-fractional': 999999.99 };

/** The classifier's hint for a buy of `position`, carrying the figure the feed settled at. */
export function buyHint(position: BoundaryPosition): Partial<InvestmentRow> {
    return {
        ingestActionHint: 'buy', ingestSecurityId: SECURITY,
        ingestShares: Number(position.quantity), ingestUnitPrice: Number(position.buyPrice),
        ingestAmount: -SETTLED[position.name]!, ingestSecurityTickerHint: 'TICKA',
    };
}
