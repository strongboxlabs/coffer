import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

import { DEFAULT_GROUPING, specToQuery } from '@/lib/api';
import { createAppRouter } from '@/router';
import type { ReportKind, ReportSpec } from '@/types/report';

import { BUCKETS_BY_KIND, GROUPINGS_BY_KIND, kindSpecFromSearch } from './kindSpecs';
import { normalizeSpec, sameSpec, type ReportSearch } from './reportSpec';

// The balance, investment and loan reports' specs (ADR-0118): the one default set per
// kind, the URL's reading of them, and the canonical form a save is compared in.
// Every id and name is invented.

/** The report view route's own validateSearch, as the app's router has it. */
function validate(search: Record<string, unknown>): ReportSearch {
    const router = createAppRouter(new QueryClient());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const route = (router.routesByPath as any)['/ledgers/$ledgerId/reports/view'];
    return route.options.validateSearch(search) as ReportSearch;
}

const LISTS = ['accountIds', 'securityIds', 'taxTreatments'];

/** A query string read back as the router hands search to validateSearch: repeated keys as arrays. */
function asSearch(query: string): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const params = new URLSearchParams(query);
    for (const key of new Set(params.keys())) {
        const all = params.getAll(key);
        out[key] = all.length > 1 || LISTS.includes(key) ? all : all[0];
    }
    return out;
}

/** The inert placeholders the type requires on every new kind's spec. */
const PLACEHOLDERS = { measure: 'Spending', groupBy: 'Category' } as const;
const DEFAULT_RANGE = { dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true, windowComplete: false } as const;

describe('kindSpecFromSearch: one default set per kind', () => {
    it('fills a bare Net worth link: monthly, the default range, the table', () => {
        expect(normalizeSpec({ kind: 'net-worth' })).toEqual({
            kind: 'net-worth', ...PLACEHOLDERS, bucket: 'Month', ...DEFAULT_RANGE, view: 'table',
        });
    });

    it('fills the as-of reports with Today and their own grouping, and no range', () => {
        expect(normalizeSpec({ kind: 'balances' })).toEqual({
            kind: 'balances', ...PLACEHOLDERS, bucket: 'Month', dateMode: 'Sliding', asOf: 'Today', grouping: 'Type',
        });
        expect(normalizeSpec({ kind: 'portfolio' })).toEqual({
            kind: 'portfolio', ...PLACEHOLDERS, bucket: 'Month', dateMode: 'Sliding', asOf: 'Today', grouping: 'Security',
        });
        expect(normalizeSpec({ kind: 'allocation' })).toEqual({
            kind: 'allocation', ...PLACEHOLDERS, bucket: 'Month', dateMode: 'Sliding', asOf: 'Today', grouping: 'AssetClass', view: 'table',
        });
    });

    it('fills Capital gains and Investment income with no period, the default range and their grouping', () => {
        expect(normalizeSpec({ kind: 'gains' })).toEqual({
            kind: 'gains', ...PLACEHOLDERS, bucket: 'None', ...DEFAULT_RANGE, grouping: 'Security',
        });
        expect(normalizeSpec({ kind: 'investment-income' })).toEqual({
            kind: 'investment-income', ...PLACEHOLDERS, bucket: 'None', ...DEFAULT_RANGE, grouping: 'Category', view: 'table',
        });
    });

    it('fills Returns since inception, monthly, as the index chart, one combined line', () => {
        expect(normalizeSpec({ kind: 'returns' })).toEqual({
            kind: 'returns', measure: 'Net', groupBy: 'Account', bucket: 'Month', dateMode: 'Static',
            showEachAccount: false, returnsShow: 'index', view: 'chart',
        });
    });

    it('fills Holdings performance since inception, monthly, every brokerage and holding, no benchmark and no chart choice', () => {
        expect(normalizeSpec({ kind: 'holdings-performance' })).toEqual({
            kind: 'holdings-performance', measure: 'Net', groupBy: 'Account', bucket: 'Month', dateMode: 'Static',
        });
    });

    it('fills a Loan schedule with nothing: the server picks the first loan', () => {
        expect(normalizeSpec({ kind: 'loan-schedule' })).toEqual({
            kind: 'loan-schedule', ...PLACEHOLDERS, bucket: 'Month', dateMode: 'Sliding',
        });
        expect(kindSpecFromSearch({ kind: 'loan-schedule', loanAccountId: 'loan-a' }).loanAccountId).toBe('loan-a');
    });

    it('fills an absent grouping alike when the spec is read and when it is sent', () => {
        for (const [kind, groupings] of Object.entries(GROUPINGS_BY_KIND)) {
            expect(DEFAULT_GROUPING[kind as keyof typeof DEFAULT_GROUPING]).toBe(groupings[0]);
            expect(kindSpecFromSearch({ kind: kind as ReportKind }).grouping).toBe(groupings[0]);
        }
    });

    it('offers each kind its own groupings (the default first) and periods', () => {
        expect(GROUPINGS_BY_KIND).toEqual({
            balances: ['Type', 'Folder'],
            portfolio: ['Security', 'Account'],
            allocation: ['AssetClass', 'Region', 'Vehicle', 'Security', 'Account'],
            gains: ['Security', 'Account', 'TaxTreatment'],
            'investment-income': ['Category', 'Security', 'Account'],
        });
        expect(BUCKETS_BY_KIND).toEqual({
            'net-worth': ['Day', 'Month', 'Quarter', 'Year'],
            gains: ['None', 'Month', 'Quarter', 'Year'],
            'investment-income': ['None', 'Month', 'Quarter', 'Year'],
            returns: ['Month', 'Quarter', 'Year'],
            'holdings-performance': ['Month', 'Quarter', 'Year'],
        });
    });

    it('reads a grouping or a period the kind does not offer as its default', () => {
        expect(kindSpecFromSearch({ kind: 'balances', grouping: 'Security' }).grouping).toBe('Type');
        expect(kindSpecFromSearch({ kind: 'gains', grouping: 'Category' }).grouping).toBe('Security');
        expect(kindSpecFromSearch({ kind: 'gains', bucket: 'Day' }).bucket).toBe('None');
        expect(kindSpecFromSearch({ kind: 'net-worth', bucket: 'None' }).bucket).toBe('Month');
        expect(kindSpecFromSearch({ kind: 'investment-income', grouping: 'Account', bucket: 'Quarter' }))
            .toMatchObject({ grouping: 'Account', bucket: 'Quarter' });
    });

    it('keeps the filters each kind reads, and only those', () => {
        const all: ReportSearch = {
            accountIds: ['acct-a'], securityIds: ['sec-a'], taxTreatments: ['Taxable'], categoryIds: ['cat-a'],
            payees: ['Payee A'], tagIds: ['tag-a'], text: 'x', minAmount: 1, loanAccountId: 'loan-a',
        };
        const kept = (kind: ReportKind) => Object.keys(normalizeSpec({ ...all, kind })).filter((k) =>
            ['accountIds', 'securityIds', 'taxTreatments', 'categoryIds', 'payees', 'tagIds', 'text', 'minAmount', 'loanAccountId'].includes(k)).sort();
        expect(kept('net-worth')).toEqual(['accountIds']);
        expect(kept('balances')).toEqual(['accountIds']);
        expect(kept('portfolio')).toEqual(['accountIds', 'securityIds']);
        expect(kept('allocation')).toEqual(['accountIds']);
        expect(kept('gains')).toEqual(['accountIds', 'securityIds', 'taxTreatments']);
        expect(kept('investment-income')).toEqual(['accountIds', 'securityIds']);
        expect(kept('returns')).toEqual(['accountIds']);
        expect(kept('holdings-performance')).toEqual(['accountIds', 'securityIds']);
        expect(kept('loan-schedule')).toEqual(['loanAccountId']);
    });
});

describe('Returns\' accounts: the list and Show each account, and the keys they replace', () => {
    it('reads a stored or linked one account as the one-account list, never each account', () => {
        const legacy = { kind: 'returns', accountId: 'acct-a', includeAccounts: true } as ReportSearch;
        expect(kindSpecFromSearch(legacy)).toMatchObject({ accountIds: ['acct-a'], showEachAccount: false });
        expect(kindSpecFromSearch(legacy)).not.toHaveProperty('accountId');
        expect(kindSpecFromSearch(legacy)).not.toHaveProperty('includeAccounts');
    });

    it('reads the old "and each account" as Show each account, and its absence as off', () => {
        expect(kindSpecFromSearch({ kind: 'returns', includeAccounts: true } as ReportSearch).showEachAccount).toBe(true);
        expect(kindSpecFromSearch({ kind: 'returns', includeAccounts: false } as ReportSearch).showEachAccount).toBe(false);
        expect(kindSpecFromSearch({ kind: 'returns' }).showEachAccount).toBe(false);
    });

    it('lets the new keys win where both are carried', () => {
        const both = { kind: 'returns', accountIds: ['acct-b', 'acct-c'], accountId: 'acct-a', showEachAccount: true, includeAccounts: false } as ReportSearch;
        expect(kindSpecFromSearch(both)).toMatchObject({ accountIds: ['acct-b', 'acct-c'], showEachAccount: true });
    });

    it('reads a legacy stored spec as the same report the migrated one is', () => {
        expect(sameSpec(
            { kind: 'returns', accountId: 'acct-a', includeAccounts: false } as ReportSearch,
            { kind: 'returns', accountIds: ['acct-a'], showEachAccount: false },
        )).toBe(true);
        expect(sameSpec({ kind: 'returns', includeAccounts: true } as ReportSearch, { kind: 'returns', showEachAccount: true })).toBe(true);
    });
});

describe('normalizeSpec on the new kinds', () => {
    it('drops every key the kind does not read, so a leftover is never an Edited difference', () => {
        const balances: ReportSearch = { kind: 'balances', asOf: 'EndOfLastMonth', grouping: 'Folder' };
        expect(sameSpec(balances, {
            ...balances, measure: 'Income', groupBy: 'Payee', bucket: 'Quarter', dateMode: 'Static', from: '2026-01-01',
            windowCount: 3, rollup: true, topN: 10, compare: 'PreviousYear', sortBy: 'Total', view: 'chart', chartStack: 'grouped',
            dateBasis: 'Tax', kinds: ['Expense'], securityIds: ['sec-a'], showEachAccount: true,
        })).toBe(true);
        // A range is inert on the loan, and the as-of on the ranged reports.
        expect(sameSpec({ kind: 'loan-schedule' }, { kind: 'loan-schedule', windowCount: 3, asOf: '2026-01-01' })).toBe(true);
        expect(sameSpec({ kind: 'gains' }, { kind: 'gains', asOf: 'EndOfLastYear', view: 'chart' })).toBe(true);
    });

    it('reads a sparse stored spec and the full one on screen as the same report', () => {
        for (const kind of ['net-worth', 'balances', 'portfolio', 'allocation', 'gains', 'investment-income', 'holdings-performance', 'loan-schedule'] as const) {
            expect(sameSpec({ kind }, kindSpecFromSearch({ kind }))).toBe(true);
        }
    });

    it('reads a list as a set, and counts what the kind does read', () => {
        expect(sameSpec(
            { kind: 'gains', taxTreatments: ['TaxFree', 'Taxable'], securityIds: ['sec-b', 'sec-a'] },
            { kind: 'gains', taxTreatments: ['Taxable', 'TaxFree'], securityIds: ['sec-a', 'sec-b'] },
        )).toBe(true);
        expect(sameSpec({ kind: 'balances' }, { kind: 'balances', asOf: 'EndOfLastMonth' })).toBe(false);
        expect(sameSpec({ kind: 'balances', asOf: 'EndOfLastMonth' }, { kind: 'balances', asOf: '2026-10-31' })).toBe(false);
        expect(sameSpec({ kind: 'allocation' }, { kind: 'allocation', view: 'chart' })).toBe(false);
        expect(sameSpec({ kind: 'net-worth' }, { kind: 'net-worth', dateMode: 'Static', from: '2026-01-01T00:00:00Z' })).toBe(false);
    });
});

describe('the report view route reads the new kinds and keys', () => {
    it('accepts every kind, and still drops one it does not know', () => {
        for (const kind of ['returns', 'transactions', 'net-worth', 'balances', 'portfolio', 'allocation', 'gains', 'investment-income', 'holdings-performance', 'loan-schedule']) {
            expect(validate({ kind }).kind).toBe(kind);
        }
        expect(validate({ kind: 'netWorth' }).kind).toBeUndefined();
    });

    it('keeps an as-of preset or a calendar day, and drops anything else', () => {
        expect(validate({ kind: 'balances', asOf: 'EndOfLastQuarter' }).asOf).toBe('EndOfLastQuarter');
        expect(validate({ kind: 'balances', asOf: '2026-10-31' }).asOf).toBe('2026-10-31');
        for (const asOf of ['Yesterday', '2026-02-30', '31/10/2026', 20261031]) {
            expect(validate({ kind: 'balances', asOf }).asOf).toBeUndefined();
        }
    });

    it('keeps a grouping, the security and tax-treatment lists, the loan and Show each account', () => {
        expect(validate({
            kind: 'gains', grouping: 'TaxTreatment', securityIds: ['sec-a', 'sec-a', ''], taxTreatments: ['Taxable', 'Exempt', 'NotSet'],
        })).toMatchObject({ grouping: 'TaxTreatment', securityIds: ['sec-a'], taxTreatments: ['Taxable', 'NotSet'] });
        expect(validate({ kind: 'gains', grouping: 'Colour', taxTreatments: ['Exempt'] })).toMatchObject({ grouping: undefined, taxTreatments: undefined });
        expect(validate({ kind: 'loan-schedule', loanAccountId: 'loan-a' }).loanAccountId).toBe('loan-a');
        expect(validate({ kind: 'returns', showEachAccount: 'true' }).showEachAccount).toBe(true);
    });

    it('keeps showInactive=false, and reads shown as the absence of the key', () => {
        expect(validate({ kind: 'holdings-performance', showInactive: 'false' }).showInactive).toBe(false);
        expect(validate({ kind: 'holdings-performance', showInactive: false }).showInactive).toBe(false);
        expect(validate({ kind: 'holdings-performance', showInactive: 'true' }).showInactive).toBeUndefined();
        expect(validate({ kind: 'holdings-performance', showInactive: 'maybe' }).showInactive).toBeUndefined();
        expect(kindSpecFromSearch({ kind: 'holdings-performance', showInactive: true })).not.toHaveProperty('showInactive', true);
        expect(kindSpecFromSearch({ kind: 'holdings-performance', showInactive: false }).showInactive).toBe(false);
        // Shown, spelled out or absent, is one report; hidden is another.
        expect(sameSpec({ kind: 'holdings-performance' }, { kind: 'holdings-performance', showInactive: true })).toBe(true);
        expect(sameSpec({ kind: 'holdings-performance' }, { kind: 'holdings-performance', showInactive: false })).toBe(false);
        // Only Holdings performance reads it.
        expect(sameSpec({ kind: 'portfolio' }, { kind: 'portfolio', showInactive: false })).toBe(true);
    });

    it('reads an old Returns link\'s one account and "each account" into the new keys', () => {
        const one = validate({ kind: 'returns', accountId: 'acct-a', includeAccounts: 'true' });
        expect(one).toMatchObject({ accountIds: ['acct-a'], showEachAccount: false });
        expect(one).not.toHaveProperty('accountId');
        expect(one).not.toHaveProperty('includeAccounts');
        expect(validate({ kind: 'returns', includeAccounts: 'true' }).showEachAccount).toBe(true);
        expect(validate({ kind: 'returns', includeAccounts: false }).showEachAccount).toBe(false);
        // The new keys win where a link carries both.
        expect(validate({ kind: 'returns', accountIds: ['acct-b'], accountId: 'acct-a', showEachAccount: true, includeAccounts: 'false' }))
            .toMatchObject({ accountIds: ['acct-b'], showEachAccount: true });
        // Only Returns had them: another report's link does not read them.
        const other = validate({ accountId: 'acct-a', includeAccounts: 'true' });
        expect(other.accountIds).toBeUndefined();
        expect(other.showEachAccount).toBeUndefined();
    });
});

describe('a spec gives itself back through the query its endpoint is sent', () => {
    // What the URL carries back is what the server was asked: the client-only `view`
    // and `returnsShow` are left at their defaults here.
    const specs: ReportSpec[] = [
        kindSpecFromSearch({ kind: 'net-worth', bucket: 'Quarter', dateMode: 'Static', from: '2026-01-01T00:00:00Z', to: '2026-07-01T00:00:00Z', accountIds: ['acct-a', 'acct-b'] }),
        kindSpecFromSearch({ kind: 'balances', asOf: 'EndOfLastMonth', grouping: 'Folder', accountIds: ['acct-a'] }),
        kindSpecFromSearch({ kind: 'portfolio', asOf: '2026-10-31', grouping: 'Account', securityIds: ['sec-a', 'sec-b'] }),
        kindSpecFromSearch({ kind: 'allocation', asOf: 'EndOfLastYear', grouping: 'Region' }),
        kindSpecFromSearch({ kind: 'gains', grouping: 'TaxTreatment', bucket: 'Month', taxTreatments: ['Taxable', 'NotSet'], dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year' }),
        kindSpecFromSearch({ kind: 'investment-income', grouping: 'Security', bucket: 'Quarter', securityIds: ['sec-a'], windowComplete: true, windowCount: 1, windowUnit: 'Quarter' }),
        // Returns sends its period as `interval`, which a link does not carry back: the default here.
        kindSpecFromSearch({ kind: 'returns', accountIds: ['acct-a', 'acct-b'], showEachAccount: true, benchmark: 'VT', dateMode: 'Static', from: '2024-01-01T00:00:00Z' }),
        // Holdings performance reads the same window and sends its period as `interval` too.
        kindSpecFromSearch({
            kind: 'holdings-performance', accountIds: ['acct-a'], securityIds: ['sec-a', 'sec-b'], benchmark: 'VT',
            dateMode: 'Static', from: '2024-01-01T00:00:00Z',
        }),
        kindSpecFromSearch({ kind: 'holdings-performance', showInactive: false, dateMode: 'Static' }),
        kindSpecFromSearch({ kind: 'loan-schedule', loanAccountId: 'loan-a' }),
    ];

    it.each(specs.map((s) => [s.kind, s] as const))('%s', (kind, spec) => {
        // The query does not carry the kind (each has its own endpoint); the route does.
        const back = kindSpecFromSearch({ ...validate(asSearch(specToQuery(spec))), kind });
        expect(normalizeSpec(back)).toEqual(normalizeSpec(spec));
    });
});
