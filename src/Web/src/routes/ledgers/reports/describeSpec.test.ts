import { describe, expect, it } from 'vitest';

import type { AccountSummary, TagDto } from '@/lib/types';
import type { ReportSpec } from '@/types/report';

import { describeAggregationSpec, describeFilters, describeSpec, describeTransactionsSpec } from './describeSpec';
import { kindSpecFromSearch } from './kindSpecs';
import type { SpecNames } from './reportFilters';
import type { ReportSearch } from './reportSpec';

// What a spec says about itself. Every name is invented.

const TAG_ID = '6f1c2a9e-0000-4000-8000-0000000000aa';
const WORK_ID = '6f1c2a9e-0000-4000-8000-0000000000bb';
const GONE_ID = '6f1c2a9e-0000-4000-8000-0000000000cc';
const TAGS: TagDto[] = [
    { id: TAG_ID, name: 'Trips', color: null, version: 1, usageCount: 3, transactionCount: 3 },
    { id: WORK_ID, name: 'Work', color: null, version: 1, usageCount: 1, transactionCount: 1 },
];

const account = (id: string, name: string, over: Partial<AccountSummary> = {}): AccountSummary => ({
    id, ledgerId: 'ledger-1', parentId: null, name, accountType: 'bank', categoryKind: null, currencyCode: 'USD',
    isActive: true, isSystem: false, feedConnectionId: null, needsReviewCount: 0, holdingsAccountId: null,
    isTradeCommission: false, ...over,
} as AccountSummary);

const CHECKING = 'acct-0000-a';
const CARD = 'acct-0000-b';
const HOUSING = 'cat-0000-h';
const UTILITIES = 'cat-0000-u';
const DINING = 'cat-0000-d';
const ACCOUNTS: AccountSummary[] = [
    account(CHECKING, 'Account A'),
    account(CARD, 'Card B', { accountType: 'credit_card' }),
    account(HOUSING, 'Housing', { accountType: 'category', categoryKind: 'expense' }),
    account(UTILITIES, 'Utilities', { accountType: 'category', categoryKind: 'expense', parentId: HOUSING }),
    account(DINING, 'Dining', { accountType: 'category', categoryKind: 'expense' }),
];

const spec = (over: Partial<ReportSpec> = {}): ReportSpec => ({
    measure: 'Spending', groupBy: 'Category', bucket: 'Month',
    dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true,
    ...over,
});

const READ = { tags: TAGS, accounts: ACCOUNTS, amountCurrency: 'USD' };

describe('describeAggregationSpec', () => {
    it('names the measure, the group-by and the period in the words the controls use, never the enum', () => {
        expect(describeAggregationSpec(spec(), {})).toBe('Expenses · by category · monthly · last 12 months');
        expect(describeAggregationSpec(spec({ measure: 'Net', groupBy: 'CategoryKind', bucket: 'Quarter' }), {}))
            .toBe('Both · by income vs expense · quarterly · last 12 months');
        expect(describeAggregationSpec(spec({ measure: 'Income', groupBy: 'Payee', bucket: 'Year' }), {}))
            .toBe('Income · by payee · yearly · last 12 months');
    });

    it('reads a daily report as daily, and leaves the period out of a ranking', () => {
        expect(describeAggregationSpec(spec({ bucket: 'Day' }), {})).toBe('Expenses · by category · daily · last 12 months');
        expect(describeAggregationSpec(spec({ bucket: 'None' }), {})).toBe('Expenses · by category · last 12 months');
    });

    it('names the tag a report is filtered on, straight after what it counts', () => {
        expect(describeAggregationSpec(spec({ tagIds: [TAG_ID] }), READ))
            .toBe('Expenses · tagged Trips · by category · monthly · last 12 months');
    });

    it('says a filter is on before the tags are read, without a name', () => {
        expect(describeAggregationSpec(spec({ tagIds: [TAG_ID] }), {}))
            .toBe('Expenses · filtered on a tag · by category · monthly · last 12 months');
        expect(describeAggregationSpec(spec({ tagIds: [TAG_ID, WORK_ID] }), {}))
            .toBe('Expenses · filtered on 2 tags · by category · monthly · last 12 months');
    });

    it('says when the tag a report is filtered on no longer exists', () => {
        expect(describeAggregationSpec(spec({ tagIds: [GONE_ID] }), READ))
            .toBe('Expenses · filtered on a tag that no longer exists · by category · monthly · last 12 months');
    });

    it('says a fixed range by the last day it includes, a year as the year and a month as the month', () => {
        const fixed = (from: string, to: string) => spec({ dateMode: 'Static', windowCount: undefined, from, to });
        expect(describeAggregationSpec(fixed('2025-01-15T00:00:00Z', '2025-04-01T00:00:00Z'), {}))
            .toBe('Expenses · by category · monthly · 2025-01-15 → 2025-03-31');
        expect(describeAggregationSpec(fixed('2025-01-01T00:00:00Z', '2026-01-01T00:00:00Z'), {}))
            .toBe('Expenses · by category · monthly · 2025');
        // As the Overview's cash-flow chart opens a month.
        expect(describeAggregationSpec(spec({
            measure: 'Net', groupBy: 'Category', bucket: 'None', dateMode: 'Static', windowCount: undefined,
            from: '2025-03-01T00:00:00Z', to: '2025-04-01T00:00:00Z', rollup: true,
        }), {})).toBe('Both · by category · 2025-03');
    });

    it('says nothing of tags when the spec has no filter, whether or not the tags are read', () => {
        expect(describeAggregationSpec(spec(), READ)).toBe('Expenses · by category · monthly · last 12 months');
        expect(describeAggregationSpec(spec({ tagIds: [] }), READ)).toBe('Expenses · by category · monthly · last 12 months');
    });

    // As the report's subtitle and its card word them (ADR-0104 D3).
    it('names accounts as where the money came from, and a subcategory by its path', () => {
        expect(describeAggregationSpec(spec({ bucket: 'Quarter', dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', accountIds: [CHECKING, CARD] }), READ))
            .toBe('Expenses · from Account A or Card B · by category · quarterly · year to date');
        expect(describeAggregationSpec(spec({ categoryIds: [UTILITIES] }), READ))
            .toBe('Expenses · in Housing/Utilities · by category · monthly · last 12 months');
    });

    it('ends with the comparison and the date basis, after the range they qualify', () => {
        expect(describeAggregationSpec(spec({ compare: 'PreviousPeriod' }), {}))
            .toBe('Expenses · by category · monthly · last 12 months · vs previous period');
        expect(describeAggregationSpec(spec({ compare: 'PreviousYear', dateBasis: 'Tax' }), {}))
            .toBe('Expenses · by category · monthly · last 12 months · by tax date · vs previous year');
        expect(describeAggregationSpec(spec({ dateBasis: 'Posted' }), {}))
            .toBe('Expenses · by category · monthly · last 12 months');
    });

    it('reads a complete-period range by its preset', () => {
        expect(describeAggregationSpec(spec({ windowCount: 1, windowUnit: 'Quarter', windowComplete: true }), {}))
            .toBe('Expenses · by category · monthly · last quarter');
    });
});

describe('describeFilters', () => {
    it('says each filter in the popover\'s terms, categories first, in one fixed order', () => {
        expect(describeFilters(spec({
            accountIds: [CHECKING],
            categoryIds: [DINING, HOUSING],
            payees: ['Payee A', 'Payee B', 'Payee C'],
            tagIds: [TAG_ID],
            minAmount: 10,
            maxAmount: 250.5,
            text: 'refund',
            cleared: 'NotCleared',
        }), READ)).toEqual([
            'in Dining or Housing',
            'from Account A',
            'payee Payee A, Payee B or Payee C',
            'tagged Trips',
            'amount $10.00 to $250.50',
            'matching "refund"',
            'not cleared',
        ]);
    });

    it('takes in "no payee" and "untagged" as values of their filters', () => {
        expect(describeFilters(spec({ payees: ['Payee A'], noPayee: true }), READ)).toEqual(['payee Payee A or no payee']);
        expect(describeFilters(spec({ noPayee: true }), READ)).toEqual(['no payee']);
        expect(describeFilters(spec({ tagIds: [TAG_ID], untagged: true }), READ)).toEqual(['tagged Trips or untagged']);
        expect(describeFilters(spec({ untagged: true }), READ)).toEqual(['untagged']);
    });

    it('says an open amount range by its one bound, bare when the ledger holds several currencies', () => {
        expect(describeFilters(spec({ minAmount: 100 }), READ)).toEqual(['amount $100.00 or more']);
        expect(describeFilters(spec({ maxAmount: 40 }), READ)).toEqual(['amount up to $40.00']);
        expect(describeFilters(spec({ minAmount: 100 }), { ...READ, amountCurrency: null })).toEqual(['amount 100 or more']);
    });

    it('says what is gone beside what is named, and how many when it cannot name them yet', () => {
        expect(describeFilters(spec({ accountIds: [CHECKING, 'acct-gone'] }), READ))
            .toEqual(['from Account A or an account that no longer exists']);
        expect(describeFilters(spec({ categoryIds: ['cat-gone-1', 'cat-gone-2'] }), READ))
            .toEqual(['filtered on 2 categories that no longer exist']);
        expect(describeFilters(spec({ accountIds: [CHECKING] }), {})).toEqual(['filtered on an account']);
        expect(describeFilters(spec({ categoryIds: [DINING, HOUSING] }), {})).toEqual(['filtered on 2 categories']);
    });

    it('never names an account as a category or a category as an account', () => {
        expect(describeFilters(spec({ accountIds: [DINING], categoryIds: [CHECKING] }), READ)).toEqual([
            'filtered on a category that no longer exists',
            'filtered on an account that no longer exists',
        ]);
    });
});

describe('describeTransactionsSpec', () => {
    const list = (over: Partial<ReportSpec> = {}) => spec({ kind: 'transactions', windowCount: 3, ...over });

    it('opens with what the list holds, then its filters and range', () => {
        expect(describeTransactionsSpec(list(), READ)).toBe('Every transaction · last 3 months');
        expect(describeTransactionsSpec(list({
            kinds: ['Expense'], categoryIds: [DINING], accountIds: [CHECKING, CARD],
            dateMode: 'Static', windowCount: undefined, from: '2026-07-01T00:00:00Z', to: '2026-10-01T00:00:00Z',
        }), READ)).toBe('Expenses · in Dining · from Account A or Card B · 2026-Q3');
        expect(describeTransactionsSpec(list({ kinds: ['Transfer', 'Income'], dateBasis: 'Tax' }), READ))
            .toBe('Income and transfers · last 3 months · by tax date');
    });

    it('is what describeSpec says of a transactions spec', () => {
        expect(describeSpec(list({ kinds: ['Expense', 'Income', 'Transfer'] }), READ))
            .toBe('Expenses, income and transfers · last 3 months');
        expect(describeSpec(spec(), READ)).toBe('Expenses · by category · monthly · last 12 months');
    });
});

// ---- Reports PR 2 (ADR-0118): the balance, investment and loan reports, and Returns
// for a group. The sentences are the reports' subtitles (ADR-0118, "Describing a
// report"), with today 2026-11-28; the server's SavedReportDescriber says them the same way. ----

describe('describeSpec for the kinds of their own', () => {
    const BROKERAGE = 'acct-0000-f1';
    const RETIREMENT = 'acct-0000-f2';
    const MORTGAGE = 'acct-0000-f3';
    const STOCK_B = 'sec-0000-a5';
    const INTERNATIONAL = 'sec-0000-a6';
    const GONE = 'gone-0000-zz';
    const GONE_TOO = 'gone-0000-yy';
    const TODAY = '2026-11-28';
    const HOUSEHOLD: SpecNames = {
        accounts: [
            ...ACCOUNTS,
            account(BROKERAGE, 'Brokerage', { accountType: 'investment' }),
            account(RETIREMENT, 'Retirement Account', { accountType: 'investment' }),
            account(MORTGAGE, 'Home Mortgage', { accountType: 'loan' }),
        ],
        securities: [
            { id: STOCK_B, name: 'Large-Cap Stock B', ticker: 'LCSB' },
            { id: INTERNATIONAL, name: 'International Index', ticker: null },
        ],
    };
    const YTD = { dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', windowAlign: true } as const;
    /** A stored spec or a link, read as the report reads it, then described. */
    const say = (search: Record<string, unknown>, names: SpecNames = HOUSEHOLD, today = TODAY) =>
        describeSpec(kindSpecFromSearch(search as ReportSearch), names, today);

    it('says each kind\'s sentence in the words of its controls', () => {
        expect(say({ kind: 'net-worth', bucket: 'Month', ...YTD })).toBe('Net worth · monthly · year to date');
        expect(say({ kind: 'balances', grouping: 'Type', asOf: 'EndOfLastMonth' }))
            .toBe('Account balances · by type · as of end of last month (2026-10-31)');
        expect(say({ kind: 'portfolio', accountIds: [BROKERAGE, RETIREMENT], grouping: 'Security', asOf: 'EndOfLastMonth' }))
            .toBe('Portfolio · Brokerage and Retirement Account · by security · as of end of last month (2026-10-31)');
        expect(say({ kind: 'allocation', grouping: 'AssetClass', asOf: 'EndOfLastMonth', view: 'table' }))
            .toBe('Asset allocation · by asset class · as of end of last month (2026-10-31)');
        expect(say({ kind: 'gains', grouping: 'TaxTreatment', bucket: 'None', ...YTD }))
            .toBe('Capital gains · by tax treatment · year to date');
        expect(say({ kind: 'investment-income', grouping: 'Category', bucket: 'Quarter', ...YTD }))
            .toBe('Investment income · by category · quarterly · year to date');
        expect(say({
            kind: 'returns', accountIds: [BROKERAGE, RETIREMENT], bucket: 'Month',
            dateMode: 'Sliding', windowCount: 3, windowUnit: 'Year', windowAlign: true,
        })).toBe('Returns · Brokerage and Retirement Account · monthly · last 3 years');
        expect(say({ kind: 'loan-schedule', loanAccountId: MORTGAGE })).toBe('Loan schedule · Home Mortgage');
        // The saved "Taxable gains this year".
        expect(say({ kind: 'gains', taxTreatments: ['Taxable'], grouping: 'Security', ...YTD }))
            .toBe('Capital gains · taxable accounts · by security · year to date');
    });

    it('reads a sparse spec of each kind with its kind\'s defaults', () => {
        expect(say({ kind: 'net-worth' })).toBe('Net worth · monthly · last 12 months');
        expect(say({ kind: 'balances' })).toBe('Account balances · by type · as of today');
        expect(say({ kind: 'portfolio' })).toBe('Portfolio · by security · as of today');
        expect(say({ kind: 'allocation' })).toBe('Asset allocation · by asset class · as of today');
        expect(say({ kind: 'gains' })).toBe('Capital gains · by security · last 12 months');
        expect(say({ kind: 'investment-income' })).toBe('Investment income · by category · last 12 months');
        expect(say({ kind: 'loan-schedule' })).toBe('Loan schedule');
    });

    it('says each as-of by its preset and the day it means today, or by its fixed day', () => {
        expect(say({ kind: 'balances', grouping: 'Folder', asOf: 'Today' })).toBe('Account balances · by folder · as of today');
        expect(say({ kind: 'balances', asOf: 'EndOfLastQuarter' }))
            .toBe('Account balances · by type · as of end of last quarter (2026-09-30)');
        expect(say({ kind: 'balances', asOf: 'EndOfLastYear' }))
            .toBe('Account balances · by type · as of end of last year (2025-12-31)');
        expect(say({ kind: 'balances', asOf: '2026-10-31' })).toBe('Account balances · by type · as of 2026-10-31');
        // A preset slides with the calendar: the same report in January names another day.
        expect(say({ kind: 'portfolio', grouping: 'Account', asOf: 'EndOfLastMonth' }, HOUSEHOLD, '2027-01-15'))
            .toBe('Portfolio · by account · as of end of last month (2026-12-31)');
    });

    it('names each grouping and period in the controls\' words', () => {
        expect(say({ kind: 'allocation', grouping: 'Region' })).toBe('Asset allocation · by region · as of today');
        expect(say({ kind: 'allocation', grouping: 'Vehicle' })).toBe('Asset allocation · by vehicle · as of today');
        expect(say({ kind: 'allocation', grouping: 'Security' })).toBe('Asset allocation · by security · as of today');
        expect(say({ kind: 'allocation', grouping: 'Account' })).toBe('Asset allocation · by account · as of today');
        expect(say({ kind: 'gains', grouping: 'Account', bucket: 'Month' })).toBe('Capital gains · by account · monthly · last 12 months');
        expect(say({
            kind: 'investment-income', grouping: 'Security', bucket: 'Year',
            dateMode: 'Static', from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z',
        })).toBe('Investment income · by security · yearly · 2025');
        expect(say({ kind: 'net-worth', bucket: 'Day', dateMode: 'Static', from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z' }))
            .toBe('Net worth · daily · 2026-11');
        expect(say({ kind: 'net-worth', bucket: 'Quarter', dateMode: 'Static', from: '2026-01-01T00:00:00Z' }))
            .toBe('Net worth · quarterly · 2026-01-01 → …');
        expect(say({ kind: 'net-worth', bucket: 'Year', dateMode: 'Sliding', windowCount: 3, windowUnit: 'Year' }))
            .toBe('Net worth · yearly · last 3 years');
    });

    it('names the filters in the kind\'s order, a list joined with "and", treatments with "or"', () => {
        expect(say({
            kind: 'gains', taxTreatments: ['TaxDeferred', 'Taxable'], accountIds: [BROKERAGE],
            securityIds: [STOCK_B, INTERNATIONAL], grouping: 'TaxTreatment', bucket: 'Quarter', ...YTD,
        })).toBe('Capital gains · taxable or tax-deferred accounts · Brokerage · Large-Cap Stock B and International Index'
            + ' · by tax treatment · quarterly · year to date');
        expect(say({ kind: 'gains', taxTreatments: ['NotSet', 'Other', 'TaxFree'] }))
            .toBe('Capital gains · tax-free, other or unset accounts · by security · last 12 months');
        expect(say({ kind: 'investment-income', accountIds: [BROKERAGE, RETIREMENT], securityIds: [INTERNATIONAL], grouping: 'Security' }))
            .toBe('Investment income · Brokerage and Retirement Account · International Index · by security · last 12 months');
        expect(say({ kind: 'net-worth', accountIds: [CHECKING, CARD, MORTGAGE] }))
            .toBe('Net worth · Account A, Card B and Home Mortgage · monthly · last 12 months');
        expect(say({ kind: 'balances', accountIds: [CHECKING] })).toBe('Account balances · Account A · by type · as of today');
        expect(say({ kind: 'allocation', accountIds: [RETIREMENT] })).toBe('Asset allocation · Retirement Account · by asset class · as of today');
    });

    it('says what is gone beside what is named', () => {
        expect(say({ kind: 'portfolio', accountIds: [BROKERAGE, GONE], securityIds: [GONE] }))
            .toBe('Portfolio · Brokerage and an account that no longer exists · a security that no longer exists · by security · as of today');
        expect(say({ kind: 'returns', accountIds: [GONE, GONE_TOO] })).toBe('Returns · 2 accounts that no longer exist · monthly · since inception');
        expect(say({ kind: 'investment-income', securityIds: [STOCK_B, GONE, GONE_TOO] }))
            .toBe('Investment income · Large-Cap Stock B and 2 securities that no longer exist · by category · last 12 months');
        // A category is no account.
        expect(say({ kind: 'loan-schedule', loanAccountId: DINING })).toBe('Loan schedule · an account that no longer exists');
    });

    it('says a filter is on before the names that say it have arrived', () => {
        expect(say({ kind: 'portfolio', accountIds: [BROKERAGE, RETIREMENT], securityIds: [STOCK_B] }, {}))
            .toBe('Portfolio · filtered on 2 accounts · filtered on a security · by security · as of today');
        expect(say({ kind: 'loan-schedule', loanAccountId: MORTGAGE }, {})).toBe('Loan schedule');
    });

    it('leaves out the keys a kind does not read', () => {
        const inert = {
            measure: 'Income', groupBy: 'Payee', compare: 'PreviousYear', dateBasis: 'Tax', payees: ['Payee A'], text: 'x',
            cleared: 'Cleared', minAmount: 5,
        };
        expect(say({ kind: 'net-worth', ...inert })).toBe('Net worth · monthly · last 12 months');
        expect(say({ kind: 'gains', ...inert })).toBe('Capital gains · by security · last 12 months');
        expect(say({ kind: 'investment-income', ...inert })).toBe('Investment income · by category · last 12 months');
        expect(say({ kind: 'balances', ...inert, dateMode: 'Static', from: '2025-01-01T00:00:00Z' }))
            .toBe('Account balances · by type · as of today');
        expect(say({ kind: 'loan-schedule', ...inert, accountIds: [CHECKING] })).toBe('Loan schedule');
    });

    it('says a Returns report by its accounts, interval, range and benchmark, whatever its view', () => {
        expect(say({ kind: 'returns' })).toBe('Returns · monthly · since inception');
        expect(say({ kind: 'returns', bucket: 'Quarter', dateMode: 'Sliding', windowCount: 3, windowUnit: 'Year', benchmark: 'VT' }))
            .toBe('Returns · quarterly · last 3 years · vs VT');
        // The Gain chart draws no benchmark; the Index chart and the table compare with it.
        expect(say({
            kind: 'returns', bucket: 'Year', returnsShow: 'gain', benchmark: 'VT',
            dateMode: 'Static', from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z',
        })).toBe('Returns · yearly · 2025');
        expect(say({ kind: 'returns', view: 'table', returnsShow: 'gain', benchmark: 'VT' }))
            .toBe('Returns · monthly · since inception · vs VT');
        // A legacy one-account link is that account's report.
        expect(say({ kind: 'returns', accountId: BROKERAGE, includeAccounts: true })).toBe('Returns · Brokerage · monthly · since inception');
    });

    // The sentence is the server's SavedReportDescriber's, word for word: its accounts, its
    // securities, its interval, its range and "vs" its benchmark, in that order.
    it('says a Holdings performance report by its accounts, securities, interval, range and benchmark', () => {
        expect(say({ kind: 'holdings-performance' })).toBe('Holdings performance · monthly · since inception');
        expect(say({
            kind: 'holdings-performance', accountIds: [BROKERAGE, RETIREMENT], securityIds: [STOCK_B, INTERNATIONAL],
            bucket: 'Quarter', dateMode: 'Sliding', windowCount: 3, windowUnit: 'Year', windowAlign: true, benchmark: 'VT',
        })).toBe('Holdings performance · Brokerage and Retirement Account · Large-Cap Stock B and International Index'
            + ' · quarterly · last 3 years · vs VT');
        expect(say({
            kind: 'holdings-performance', bucket: 'Year', benchmark: 'VT',
            dateMode: 'Static', from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z',
        })).toBe('Holdings performance · yearly · 2025 · vs VT');
        expect(say({ kind: 'holdings-performance', accountIds: [GONE], securityIds: [GONE, GONE_TOO] }))
            .toBe('Holdings performance · an account that no longer exists'
                + ' · 2 securities that no longer exist · monthly · since inception');
        expect(say({ kind: 'holdings-performance', accountIds: [BROKERAGE], securityIds: [STOCK_B] }, {}))
            .toBe('Holdings performance · filtered on an account · filtered on a security · monthly · since inception');
    });

    // The server's SavedReportDescriber adds " · inactive securities hidden" last, and only when
    // the box is unticked: shown is the default and says nothing.
    it('says inactive securities hidden last, only when they are hidden', () => {
        expect(say({ kind: 'holdings-performance', showInactive: false }))
            .toBe('Holdings performance · monthly · since inception · inactive securities hidden');
        expect(say({
            kind: 'holdings-performance', bucket: 'Quarter', dateMode: 'Sliding', windowCount: 3, windowUnit: 'Year', windowAlign: true,
            benchmark: 'VT', showInactive: false,
        })).toBe('Holdings performance · quarterly · last 3 years · vs VT · inactive securities hidden');
        expect(say({ kind: 'holdings-performance', showInactive: true })).toBe('Holdings performance · monthly · since inception');
    });
});
