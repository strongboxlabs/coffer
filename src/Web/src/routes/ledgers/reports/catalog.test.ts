import { describe, expect, it } from 'vitest';

import { CATALOG, findCatalogReport } from './catalog';
import { normalizeSpec } from './reportSpec';

// The Reports catalog (ADR-0104 D1, ADR-0118): one entry per question, in the
// catalog's order (ADR-0118 D1), each opening its kind's own spec.

const YTD = { dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', windowAlign: true, windowComplete: false } as const;
const PLACEHOLDERS = { measure: 'Spending', groupBy: 'Category' } as const;

describe('the catalog', () => {
    it('lists every report once, in its order, with its name and blurb', () => {
        expect(CATALOG.map((r) => [r.key, r.name, r.blurb])).toEqual([
            ['income-and-expenses', 'Income and Expenses', 'by category, payee, account or tag — over any range'],
            ['transactions', 'Transactions', 'Every transaction in a range, filtered and sorted, ready to export.'],
            ['net-worth', 'Net worth', 'Assets, liabilities and net worth at each point over time.'],
            ['balances', 'Account balances', 'Every account\'s balance on a date, by type.'],
            ['portfolio', 'Portfolio', 'What you held on a date: shares, value, cost basis and unrealized gain.'],
            ['allocation', 'Asset allocation', 'How your investments split by asset class, region, vehicle, security or account on a date.'],
            ['gains', 'Capital gains', 'Gains and losses on sales, short- and long-term, by tax treatment.'],
            ['investment-income', 'Investment income', 'Dividends, interest and distributions, by security, account or category.'],
            ['returns', 'Returns', 'How investments performed over time, for all or some of your accounts.'],
            ['holdings-performance', 'Holdings performance', 'How each holding performed on its own, whatever you bought and sold, optionally against a benchmark.'],
            ['loan-schedule', 'Loan schedule', 'Each payment still to come on a loan, split into interest and principal, and when it is paid off.'],
        ]);
    });

    it('keys each new entry by its kind, and carries no badge', () => {
        for (const r of CATALOG.slice(2)) expect(r.spec.kind).toBe(r.key);
        for (const r of CATALOG) expect(Object.keys(r).sort()).toEqual(['blurb', 'key', 'name', 'spec']);
    });

    it('opens each new report on its catalog question (ADR-0118 D1)', () => {
        const opened = (key: string) => normalizeSpec(findCatalogReport(key)!.spec);
        expect(opened('net-worth')).toEqual({ kind: 'net-worth', ...PLACEHOLDERS, bucket: 'Month', ...YTD, view: 'table' });
        expect(opened('balances')).toMatchObject({ kind: 'balances', asOf: 'Today', grouping: 'Type' });
        expect(opened('portfolio')).toMatchObject({ kind: 'portfolio', asOf: 'Today', grouping: 'Security' });
        expect(opened('allocation')).toMatchObject({ kind: 'allocation', asOf: 'Today', grouping: 'AssetClass' });
        expect(opened('gains')).toEqual({ kind: 'gains', ...PLACEHOLDERS, bucket: 'None', ...YTD, grouping: 'TaxTreatment' });
        expect(opened('investment-income')).toEqual({
            kind: 'investment-income', ...PLACEHOLDERS, bucket: 'Quarter', ...YTD, grouping: 'Category', view: 'table',
        });
        // Since inception, monthly, no filter, no benchmark: nothing is plotted but the combined line.
        expect(opened('holdings-performance')).toEqual({
            kind: 'holdings-performance', measure: 'Net', groupBy: 'Account', bucket: 'Month', dateMode: 'Static',
        });
        expect(opened('loan-schedule')).toMatchObject({ kind: 'loan-schedule' });
        expect(opened('loan-schedule')).not.toHaveProperty('loanAccountId');
    });

    it('opens Returns as before: since inception, the ledger and each brokerage', () => {
        expect(findCatalogReport('returns')!.spec).toMatchObject({
            kind: 'returns', dateMode: 'Static', returnsShow: 'index', view: 'chart', showEachAccount: true,
        });
        expect(findCatalogReport('returns')!.spec).not.toHaveProperty('includeAccounts');
    });
});
