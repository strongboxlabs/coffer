import type { BalanceAccountRow, BalanceGroup, BalancesResult } from '@/types/report';

// The Household ledger's balances on 2026-10-31 (synthetic data): every name and figure is invented. Club Treasury is left out of net worth.

export const CLUB_TREASURY = 'acct-club';

export const row = (over: Partial<BalanceAccountRow> & Pick<BalanceAccountRow, 'accountId' | 'name' | 'accountType' | 'balance'>): BalanceAccountRow => ({
    currencyCode: 'USD', countsInNetWorth: true, isActive: true, lastHeaderId: `hdr-${over.accountId}`, rateUnavailable: [], ...over,
});

const group = (key: string, subtotal: number, accounts: BalanceAccountRow[]): BalanceGroup => ({
    key, folderPath: null, subtotal, accounts, rateUnavailable: [],
});

/** By type, as of 2026-10-31: the subtotals keep Club Treasury, net worth leaves it out. */
export const balancesAt = (asOf = '2026-10-31', over: Partial<BalancesResult> = {}): BalancesResult => ({
    asOf,
    asOfUtc: `${asOf}T23:59:59.999999Z`,
    grouping: 'Type',
    currencyCode: 'USD',
    groups: [
        group('bank', 23_007.90, [
            row({ accountId: CLUB_TREASURY, name: 'Club Treasury', accountType: 'bank', balance: 1_180.00, countsInNetWorth: false }),
            row({ accountId: 'acct-checking', name: 'Everyday Checking', accountType: 'bank', balance: 3_902.15 }),
            row({ accountId: 'acct-savings', name: 'Joint Savings', accountType: 'bank', balance: 17_925.75 }),
        ]),
        group('credit_card', -845.30, [
            row({ accountId: 'acct-card', name: 'Travel Card', accountType: 'credit_card', balance: -845.30 }),
        ]),
        group('investment', 150_825.40, [
            row({ accountId: 'acct-brokerage', name: 'Brokerage', accountType: 'investment', balance: 52_110.40 }),
            row({ accountId: 'acct-retirement', name: 'Retirement Account', accountType: 'investment', balance: 98_715.00 }),
        ]),
        group('asset', 365_000.00, [
            row({ accountId: 'acct-home', name: 'Home', accountType: 'asset', balance: 365_000.00, lastHeaderId: null }),
        ]),
        group('loan', -213_012.87, [
            row({ accountId: 'acct-mortgage', name: 'Home Mortgage', accountType: 'loan', balance: -213_012.87 }),
        ]),
    ],
    netWorth: 323_795.13,
    groupsTotal: 324_975.13,
    excludedAccounts: [{ accountId: CLUB_TREASURY, name: 'Club Treasury', balance: 1_180.00 }],
    rateUnavailable: [],
    ...over,
});
