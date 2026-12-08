import { describe, expect, it } from 'vitest';

import type { ReportResult, ReportRow, ReportSpec, ReturnsSeries, ReturnsSeriesPoint } from '@/types/report';

import {
    csvBlob, csvOf, csvText, exportFileName, moneyCell, percentCell, quantityCell, returnsTableCsv, tableCsv,
} from './reportExport';
import { periodsOf } from './reportPeriods';
import { pivot } from './reportPivot';
import { groupTotal } from './reportTestFixtures';

// A report's table as the CSV file the browser builds from the server's figures
// (ADR-0117 D7), and the names its files take. Every name and figure is invented.

const SPEC: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Quarter',
    dateMode: 'Sliding', windowCount: 1, windowUnit: 'Year', windowAlign: true, rollup: true,
};

const cell = (period: string | null, groupId: string | null, path: string[], amount: number | null, over: Partial<ReportRow> = {}): ReportRow => ({
    period, groupId, groupName: path[path.length - 1]!, groupPath: path, parentId: null, amount, currencyCode: 'USD', ...over,
});

/** A parent (rolled up, with its child under it) and another category, over two quarters. */
const ROLLED: ReportResult = {
    rows: [
        cell('2026-Q1', 'cat-h', ['Housing'], 100),
        cell('2026-Q2', 'cat-h', ['Housing'], 200),
        cell('2026-Q1', 'cat-r', ['Housing', 'Rent'], 80, { parentId: 'cat-h' }),
        cell('2026-Q2', 'cat-r', ['Housing', 'Rent'], 120, { parentId: 'cat-h' }),
        cell('2026-Q2', 'cat-d', ['Dining'], 250.5),
    ],
    total: 550.5,
    fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z',
    periodTotals: [{ period: '2026-Q1', amount: 100 }, { period: '2026-Q2', amount: 450.5 }],
    groupTotals: [
        groupTotal({ groupId: 'cat-h', groupName: 'Housing', amount: 300, average: 150, percent: 54.5 }),
        groupTotal({ groupId: 'cat-r', groupName: 'Rent', groupPath: ['Housing', 'Rent'], amount: 200, average: 100, percent: 36.3 }),
        groupTotal({ groupId: 'cat-d', groupName: 'Dining', amount: 250.5, average: 125.25, percent: 45.5 }),
    ],
    currencyCode: 'USD', periodCount: 2, averageTotal: 275.25, previous: null,
};

const csv = (spec: ReportSpec, result: ReportResult) =>
    tableCsv(spec, result, pivot(result.rows, result), periodsOf(result.rows, spec.bucket, result.fromUtc, result.toUtc));

const linesOf = (text: string) => text.split('\r\n').filter((l) => l !== '');

describe('the table as CSV', () => {
    it('has the table\'s header, a row per group under its whole name, and the server\'s Total last', () => {
        expect(linesOf(csv(SPEC, ROLLED))).toEqual([
            'Category,2026-Q1,2026-Q2,Total (USD),Average,% of total',
            'Dining,,250.50,250.50,125.25,45.5',
            'Housing,100.00,200.00,300.00,150.00,54.5',
            'Housing/Rent,80.00,120.00,200.00,100.00,36.3',
            'Total,100.00,450.50,550.50,275.25,100.0',
        ]);
    });

    it('ends each line the way RFC 4180 does', () => {
        expect(csv(SPEC, ROLLED)).toMatch(/^Category,.*\r\nDining,.*\r\n$/s);
    });

    it('orders the rows as the table sorts them, a child still under its parent', () => {
        const sorted = linesOf(csv({ ...SPEC, sortBy: 'Total', sortDir: 'desc' }, ROLLED)).map((l) => l.split(',')[0]);
        expect(sorted).toEqual(['Category', 'Housing', 'Housing/Rent', 'Dining', 'Total']);
        // A sort by a column the table does not show leaves the default order.
        const hidden = linesOf(csv({ ...SPEC, sortBy: 'Change', sortDir: 'desc' }, ROLLED)).map((l) => l.split(',')[0]);
        expect(hidden).toEqual(['Category', 'Dining', 'Housing', 'Housing/Rent', 'Total']);
    });

    it('has no % of total under Both, and no Average without periods', () => {
        const both = linesOf(csv({ ...SPEC, measure: 'Net' }, ROLLED))[0];
        expect(both).toBe('Category,2026-Q1,2026-Q2,Total (USD),Average');
        const ranked: ReportResult = {
            ...ROLLED, rows: [cell(null, 'cat-d', ['Dining'], 250.5)], periodTotals: [], periodCount: null, averageTotal: null,
            groupTotals: [groupTotal({ groupId: 'cat-d', groupName: 'Dining', amount: 250.5, percent: 100 })], total: 250.5,
        };
        expect(linesOf(csv({ ...SPEC, bucket: 'None' }, ranked))).toEqual([
            'Category,Total (USD),% of total',
            'Dining,250.50,100.0',
            'Total,250.50,100.0',
        ]);
    });

    it('with a comparison, has the table\'s comparison columns and none of Average or %', () => {
        const compared: ReportResult = {
            rows: [cell(null, 'cat-d', ['Dining'], 300), cell(null, 'cat-n', ['New'], 40)],
            total: 340,
            fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z',
            periodTotals: [],
            groupTotals: [
                groupTotal({ groupId: 'cat-d', groupName: 'Dining', amount: 300, previous: 200, change: 100, changePercent: 50 }),
                groupTotal({ groupId: 'cat-n', groupName: 'New', amount: 40, previous: 0, change: 40, changePercent: null, isNew: true }),
                // Money only in the compared window.
                groupTotal({ groupId: 'cat-o', groupName: 'Old', amount: 0, previous: 25, change: -25, changePercent: -100, previousOnly: true }),
            ],
            currencyCode: 'USD', periodCount: null, averageTotal: null,
            previous: { fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: 225, change: 115, changePercent: 51.1 },
        };
        expect(linesOf(csv({ ...SPEC, bucket: 'None', compare: 'PreviousPeriod' }, compared))).toEqual([
            'Category,2026-Q3 (USD),Previous (2026-Q2),Change,Change %',
            'Dining,300.00,200.00,100.00,50.0',
            'New,40.00,0.00,40.00,new',
            'Old,0.00,25.00,-25.00,-100.0',
            'Total,340.00,225.00,115.00,51.1',
        ]);
        // A cap that cut nothing lists it too, as the table does.
        const capped = { ...compared, rest: { count: 0, total: 0, byPeriod: null, previous: 0 } };
        expect(linesOf(csv({ ...SPEC, bucket: 'None', compare: 'PreviousPeriod', topN: 10 }, capped)))
            .toContain('Old,0.00,25.00,-25.00,-100.0');
    });

    it('writes a Total that is nothing at the currency\'s places as a group with that residue is written', () => {
        // A converted residue below one minor unit: it shows as zero, so the compared
        // total is new, and the total is nobody's share.
        const residue = 0.004;
        const compared: ReportResult = {
            rows: [cell(null, 'cat-a', ['Category A'], 50)],
            total: 50,
            fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z',
            periodTotals: [],
            groupTotals: [groupTotal({
                groupId: 'cat-a', groupName: 'Category A', amount: 50, previous: residue, change: 50, changePercent: null, isNew: true,
            })],
            currencyCode: 'USD', periodCount: null, averageTotal: null,
            previous: {
                fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: residue, change: 50,
                changePercent: null, isNew: true,
            },
        };
        const lines = linesOf(csv({ ...SPEC, bucket: 'None', compare: 'PreviousPeriod' }, compared));
        expect(lines).toEqual([
            'Category,2026-Q3 (USD),Previous (2026-Q2),Change,Change %',
            'Category A,50.00,0.00,50.00,new',
            'Total,50.00,0.00,50.00,new',
        ]);

        const shareless: ReportResult = {
            ...compared, previous: null, total: residue,
            rows: [cell(null, 'cat-a', ['Category A'], residue)],
            groupTotals: [groupTotal({ groupId: 'cat-a', groupName: 'Category A', amount: residue, percent: null })],
        };
        expect(linesOf(csv({ ...SPEC, bucket: 'None' }, shareless))).toEqual([
            'Category,Total (USD),% of total',
            'Category A,0.00,',
            'Total,0.00,',
        ]);
    });

    it('says "no rate" for a figure that needed a missing rate', () => {
        const missing: ReportResult = {
            ...ROLLED,
            rows: [cell('2026-Q1', 'cat-d', ['Dining'], null), cell('2026-Q2', 'cat-d', ['Dining'], 20)],
            total: null,
            periodTotals: [{ period: '2026-Q1', amount: null }, { period: '2026-Q2', amount: 20 }],
            groupTotals: [groupTotal({ groupId: 'cat-d', groupName: 'Dining', amount: null, average: null, percent: null })],
            averageTotal: null,
        };
        expect(linesOf(csv(SPEC, missing))).toEqual([
            'Category,2026-Q1,2026-Q2,Total (USD),Average,% of total',
            'Dining,no rate,20.00,no rate,no rate,no rate',
            'Total,no rate,20.00,no rate,no rate,no rate',
        ]);
    });

    it('names each row\'s currency, and no one currency in the header, when an account is in its own', () => {
        const accounts: ReportResult = {
            rows: [
                cell(null, 'acct-a', ['Account A'], 100, { currencyCode: 'USD' }),
                cell(null, 'acct-e', ['Account E'], 50, { currencyCode: 'EUR' }),
            ],
            total: 155, fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z', periodTotals: [],
            groupTotals: [
                groupTotal({ groupId: 'acct-a', groupName: 'Account A', amount: 100, percent: 64.5 }),
                groupTotal({ groupId: 'acct-e', groupName: 'Account E', amount: 50, currencyCode: 'EUR', percent: 35.5 }),
            ],
            currencyCode: 'USD', periodCount: null, averageTotal: null, previous: null,
        };
        expect(linesOf(csv({ ...SPEC, groupBy: 'Account', bucket: 'None' }, accounts))).toEqual([
            'Account,Currency,Total,% of total',
            'Account A,USD,100.00,64.5',
            'Account E,EUR,50.00,35.5',
            'Total,USD,155.00,100.0',
        ]);
    });

    it('names a category kind as the table does', () => {
        const kinds: ReportResult = {
            rows: [cell(null, null, ['income'], -500, { kind: 'Income' }), cell(null, null, ['expense'], 300, { kind: 'Expense' })],
            total: -200, fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z', periodTotals: [],
            groupTotals: [
                groupTotal({ groupId: null, groupName: 'income', amount: -500, kind: 'Income' }),
                groupTotal({ groupId: null, groupName: 'expense', amount: 300, kind: 'Expense' }),
            ],
            currencyCode: 'USD', periodCount: null, averageTotal: null, previous: null,
        };
        expect(linesOf(csv({ ...SPEC, measure: 'Net', groupBy: 'CategoryKind', bucket: 'None' }, kinds))).toEqual([
            'Income vs expense,Total (USD)',
            'Expenses,300.00',
            'Income,-500.00',
            'Total,-200.00',
        ]);
    });
});

describe('a text cell', () => {
    it('is quoted when it holds a separator, a quote or a line break', () => {
        expect(csvText('Payee A')).toBe('Payee A');
        expect(csvText('Payee, A')).toBe('"Payee, A"');
        expect(csvText('The "A" shop')).toBe('"The ""A"" shop"');
        expect(csvText('two\nlines')).toBe('"two\nlines"');
    });

    it('is never run as a formula: one starting = + - @, a tab or a return gets a leading quote mark', () => {
        expect(csvText('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)");
        expect(csvText('+1')).toBe("'+1");
        expect(csvText('-cmd')).toBe("'-cmd");
        expect(csvText('@here')).toBe("'@here");
        expect(csvText('\tlead')).toBe("'\tlead");
        expect(csvText('=A1,B1')).toBe('"\'=A1,B1"');
        // Only the first character counts.
        expect(csvText('A=B')).toBe('A=B');
    });

    it('guards a group named like a formula, while a negative figure stays a number', () => {
        const result: ReportResult = {
            rows: [cell(null, null, ['=HYPERLINK("x")'], -12.5)], total: -12.5,
            fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z', periodTotals: [],
            groupTotals: [groupTotal({ groupId: null, groupName: '=HYPERLINK("x")', amount: -12.5 })],
            currencyCode: 'USD', periodCount: null, averageTotal: null, previous: null,
        };
        const lines = linesOf(csv({ ...SPEC, groupBy: 'Payee', bucket: 'None', measure: 'Net' }, result));
        expect(lines[1]).toBe('"\'=HYPERLINK(""x"")",-12.50');
    });
});

describe('a quantity cell', () => {
    it('writes every quantity and price in plain digits, never in exponent form', () => {
        expect(quantityCell(590)).toBe('590');
        expect(quantityCell(3412.5)).toBe('3412.5');
        expect(quantityCell(0.0000004)).toBe('0.0000004');
        expect(quantityCell(0.00000025)).toBe('0.00000025');
        expect(quantityCell(-0.0000015)).toBe('-0.0000015');
        expect(quantityCell(1.5e21)).toBe('1500000000000000000000');
        expect(quantityCell(-0)).toBe('0');
    });
});

describe('the CSV file', () => {
    it('starts with a UTF-8 byte-order mark, so a spreadsheet reads its accents', async () => {
        const blob = csvBlob('Café\r\n');
        expect(blob.type).toBe('text/csv;charset=utf-8');
        const bytes = await new Promise<Uint8Array>((resolve) => {
            const r = new FileReader();
            r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
            r.readAsArrayBuffer(blob);
        });
        expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    });

    it('writes cells as every report\'s builder shares them: lines ended CRLF, money invariant, percent to one place', () => {
        expect(csvOf([['Account', 'Balance (USD)'], [csvText('=Account A'), moneyCell(-612.08, 'USD')], ['Account B', moneyCell(null, 'USD')]]))
            .toBe('Account,Balance (USD)\r\n\'=Account A,-612.08\r\nAccount B,no rate\r\n');
        expect(moneyCell(1500, 'JPY')).toBe('1500');
        expect(percentCell(17.5)).toBe('17.5');
        expect(percentCell(-0)).toBe('0.0');
    });
});

describe('a file\'s name', () => {
    it('is the report, its range, and what it holds', () => {
        expect(exportFileName('Report A', 'Year to date')).toBe('Report A Year to date.csv');
        expect(exportFileName('Report A', 'Year to date', 'transactions')).toBe('Report A Year to date transactions.csv');
    });

    it('reads a range\'s arrow as "to", and makes the rest safe to save', () => {
        expect(exportFileName('Report A', '2026-07-01 → 2026-09-30')).toBe('Report A 2026-07-01 to 2026-09-30.csv');
        expect(exportFileName('A/B: "C"?', '2025')).toBe('A B C 2025.csv');
        expect(exportFileName('', '')).toBe('report.csv');
    });
});

describe('the Returns table as CSV', () => {
    const point = (over: Partial<ReturnsSeriesPoint>): ReturnsSeriesPoint => ({
        periodEnd: '2026-01-31T00:00:00Z', index: 100, indexUnavailableReason: null, periodReturn: null,
        periodReturnUnavailableReason: null, coveredDays: 31, gain: 0, gainUnavailableReason: null,
        mwrTrailingYear: null, mwrUnavailableReason: 'under_a_year_covered', rateUnavailable: [],
        benchmark: null, benchmarkUnavailableReason: null, benchmarkUnavailableDate: null, benchmarkRateUnavailable: [],
        ...over,
    });
    const series: ReturnsSeries[] = [
        {
            scope: 'ledger', accountIds: null, accountId: null, accountName: null, currencyCode: 'USD',
            points: [
                point({ benchmark: 100 }),
                point({ periodEnd: '2026-02-28T00:00:00Z', index: 102.34, periodReturn: 0.02345, coveredDays: 28, gain: 1234.5, benchmark: 101.06, mwrTrailingYear: 0.0812, mwrUnavailableReason: null }),
            ],
        },
        {
            scope: 'account', accountIds: null, accountId: 'acct-e', accountName: 'Brokerage E', currencyCode: 'EUR',
            points: [
                point({ index: null, indexUnavailableReason: 'no_invested_base', gain: null, gainUnavailableReason: 'rate_unavailable', benchmark: null }),
            ],
        },
    ];
    const benchmark = { symbol: 'VT', name: 'Fund V', currencyCode: 'USD', unavailableReason: null };

    it('has a row per period end of each series, at the places the table prints', () => {
        const lines = linesOf(returnsTableCsv(series, benchmark, true));
        expect(lines[0]).toBe('Series,Currency,Period end,Index,Fund V (VT) index,Period return (%),Days covered,Gain,"Money-weighted, 12 mo (%)",Note');
        expect(lines[1]).toBe('All accounts (ledger),USD,2026-01-31,100.0,100.0,,31,0.00,under a year covered,First invested point.');
        expect(lines[2]).toBe('All accounts (ledger),USD,2026-02-28,102.3,101.1,2.3,28,1234.50,8.1,');
        expect(lines[3]?.startsWith('Brokerage E,EUR,2026-01-31,,,,,no rate,under a year covered,')).toBe(true);
        expect(lines).toHaveLength(4);
    });

    it('has no benchmark column without a benchmark the ledger holds', () => {
        const header = linesOf(returnsTableCsv(series, null, true))[0];
        expect(header).toBe('Series,Currency,Period end,Index,Period return (%),Days covered,Gain,"Money-weighted, 12 mo (%)",Note');
    });
});
