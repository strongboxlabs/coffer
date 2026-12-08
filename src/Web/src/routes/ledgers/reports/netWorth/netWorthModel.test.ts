import { describe, expect, it } from 'vitest';

import { balancesAt } from '../balances/balancesTestFixtures';
import { netWorthBalancesCsv, netWorthTableCsv, pointLabels } from './netWorthModel';
import { netWorthHistory, point } from './netWorthTestFixtures';

// The Net worth report's own words and files (ADR-0118): every figure is the server's.
// Every name and figure is invented.

describe('the table as CSV', () => {
    it('lists the points as the table does, newest first, every figure as the server sent it', () => {
        const csv = netWorthTableCsv(netWorthHistory());
        const lines = csv.trimEnd().split('\r\n');
        expect(lines[0]).toBe('Date,Assets (USD),Liabilities (USD),Net worth (USD),Change (USD)');
        expect(lines[1]).toBe('2026-11-28,540434.93,-213042.63,327392.30,3597.17');
        expect(lines[4]).toBe('2026-08-31,525602.10,-215630.55,309971.55,-740.33');
        expect(lines).toHaveLength(12);
    });

    it('says "no rate" for a figure that needed a missing one, and leaves a point before the ledger empty', () => {
        const csv = netWorthTableCsv(netWorthHistory({
            points: [
                point('2026-01-31', null, null, null, null, { noHistory: true }),
                point('2026-02-28', 514_905.66, null, null, null),
            ],
        }));
        const lines = csv.trimEnd().split('\r\n');
        expect(lines[1]).toBe('2026-02-28,514905.66,no rate,no rate,');
        expect(lines[2]).toBe('2026-01-31,,,,');
    });
});

describe('the balances panel as CSV', () => {
    it('lists each account under its type, each subtotal and net worth', () => {
        const lines = netWorthBalancesCsv(balancesAt()).trimEnd().split('\r\n');
        expect(lines[0]).toBe('Type,Account,Balance,Currency,In net worth');
        expect(lines[1]).toBe('Banking,Club Treasury,1180.00,USD,No');
        expect(lines[2]).toBe('Banking,Everyday Checking,3902.15,USD,Yes');
        expect(lines[4]).toBe('Banking,Subtotal,23007.90,USD,');
        expect(lines.at(-1)).toBe(',Net worth,323795.13,USD,');
    });
});

describe('the chart\'s point labels', () => {
    it('names a month by its name, and today, part of a month, by its day', () => {
        const days = netWorthHistory().points.map((p) => p.asOf.slice(0, 10));
        expect(pointLabels(days, 'Month')).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov 28']);
    });

    it('adds the year when the points span more than one', () => {
        expect(pointLabels(['2025-12-31', '2026-01-31'], 'Month')).toEqual(["Dec '25", "Jan '26"]);
        expect(pointLabels(['2025-12-31', '2026-03-31', '2026-05-12'], 'Quarter')).toEqual(["Q4 '25", "Q1 '26", 'May 12']);
        expect(pointLabels(['2024-12-31', '2025-12-31'], 'Year')).toEqual(['2024', '2025']);
        expect(pointLabels(['2026-11-01', '2026-11-02'], 'Day')).toEqual(['Nov 1', 'Nov 2']);
    });
});
