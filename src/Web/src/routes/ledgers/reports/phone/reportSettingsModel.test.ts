import { describe, expect, it } from 'vitest';

import type { ReportKind, ReportSpec } from '@/types/report';

import { COMPARE_OFF } from '../reportControlLabels';
import { COMPARE_HINT, DAY_PERIOD_HINT } from '../reportSpec';
import {
    changedPatch, defaultReportName, filterSetupOf, reportSettingsRows, settingsLineOf,
    type ChoiceRow, type SettingsRow,
} from './reportSettingsModel';

/**
 * The Settings sheet's rows as data: which controls each kind has and in what order, the words the
 * settings line prints, the choices that are taken off with the desktop's reason, and the patch a choice
 * writes. Every figure and name is invented.
 */

const spec = (over: Partial<ReportSpec>): ReportSpec => ({
    measure: 'Expenses', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month',
    windowAlign: true, ...over,
}) as ReportSpec;

const ids = (rows: readonly SettingsRow[]) => rows.map((r) => r.id);
const row = (rows: readonly SettingsRow[], id: string) => rows.find((r) => r.id === id)!;

describe('the controls of each kind, in the desktop\'s order', () => {
    it.each<[ReportKind | undefined, Partial<ReportSpec>, string[]]>([
        [undefined, {}, ['measure', 'groupBy', 'period', 'range', 'compare', 'dates', 'show', 'view', 'rollup']],
        [undefined, { view: 'chart' }, ['measure', 'groupBy', 'period', 'range', 'compare', 'dates', 'show', 'view', 'bars']],
        ['transactions', {}, ['range', 'dates', 'kinds', 'sort']],
        ['net-worth', {}, ['period', 'range', 'view']],
        ['balances', {}, ['asOf', 'grouping']],
        ['portfolio', {}, ['asOf', 'grouping']],
        ['allocation', {}, ['asOf', 'grouping', 'view']],
        ['gains', {}, ['range', 'grouping', 'period']],
        ['investment-income', {}, ['range', 'grouping', 'period', 'view']],
        ['returns', { view: 'chart' }, ['period', 'range', 'benchmark', 'view', 'returnsShow', 'showEachAccount']],
        ['holdings-performance', {}, ['period', 'range', 'benchmark', 'showInactive']],
    ])('%s %j', (kind, over, expected) => {
        expect(ids(reportSettingsRows(kind, spec(over)))).toEqual(expected);
    });

    it('lists no Bars on a chart with nothing to draw, nor on one that would mix currencies', () => {
        const chart = spec({ view: 'chart' });
        expect(ids(reportSettingsRows(undefined, chart, { hasRows: false }))).not.toContain('bars');
        expect(ids(reportSettingsRows(undefined, chart, { chartWithheld: true }))).not.toContain('bars');
        expect(ids(reportSettingsRows(undefined, chart, { hasRows: false }))).toContain('view');
    });

    it('lists no table view where there are no rows to draw a chart of, and no Roll up unless grouped by Category', () => {
        expect(ids(reportSettingsRows(undefined, spec({}), { hasRows: false }))).not.toContain('view');
        expect(ids(reportSettingsRows(undefined, spec({ groupBy: 'Payee' })))).not.toContain('rollup');
    });

    it('Returns has no Benchmark on the Gain chart, and no Show on a table or without values', () => {
        const gain = reportSettingsRows('returns', spec({ view: 'chart', returnsShow: 'gain' }));
        expect(ids(gain)).not.toContain('benchmark');
        expect(ids(gain)).toContain('returnsShow');
        const table = reportSettingsRows('returns', spec({ view: 'table' }));
        expect(ids(table)).not.toContain('returnsShow');
        expect(ids(reportSettingsRows('returns', spec({ view: 'chart' }), { anyValues: false }))).not.toContain('returnsShow');
    });

    it('the loan schedule is its loans, and nothing while there are none', () => {
        const loans = { options: ['loan-a', 'loan-b'], labels: { 'loan-a': 'Loan A', 'loan-b': 'Loan B' } };
        const rows = reportSettingsRows('loan-schedule', spec({}), { loans });
        expect(ids(rows)).toEqual(['loan']);
        expect((rows[0] as ChoiceRow).valueText).toBe('Loan A');
        expect((reportSettingsRows('loan-schedule', spec({ loanAccountId: 'loan-b' }), { loans })[0] as ChoiceRow).valueText).toBe('Loan B');
        expect(reportSettingsRows('loan-schedule', spec({}), { loans: { options: [], labels: {} } })).toEqual([]);
        expect(reportSettingsRows('loan-schedule', spec({}))).toEqual([]);
    });
});

describe('what a choice is taken off with', () => {
    it('Day is off on a range too long for it, with the desktop\'s reason, and the period in force stays takeable', () => {
        const long = spec({ windowCount: 12, windowUnit: 'Month', bucket: 'Month' });
        const period = row(reportSettingsRows(undefined, long), 'period') as ChoiceRow;
        const day = period.options.find((o) => o.value === 'Day')!;
        expect(day).toMatchObject({ disabled: true, reason: DAY_PERIOD_HINT });
        expect(period.options.find((o) => o.value === 'Month')!.disabled).toBeUndefined();

        const short = spec({ windowCount: 3, windowUnit: 'Month', bucket: 'Month' });
        const shortPeriod = row(reportSettingsRows(undefined, short), 'period') as ChoiceRow;
        expect(shortPeriod.options.find((o) => o.value === 'Day')!.disabled).toBeUndefined();
    });

    it('Compare is unavailable on a range with no start: every comparison listed with the reason, Off takeable', () => {
        const open = spec({ dateMode: 'Static', from: undefined, to: undefined });
        const compare = row(reportSettingsRows(undefined, open), 'compare') as ChoiceRow;
        expect(compare.unavailable).toBe(COMPARE_HINT);
        const taken = compare.options.filter((o) => o.disabled);
        expect(taken.map((o) => o.value).sort()).toEqual(['PreviousPeriod', 'PreviousYear']);
        for (const o of taken) expect(o.reason).toBe(COMPARE_HINT);
        expect(compare.options.find((o) => o.value === COMPARE_OFF)?.disabled).toBeUndefined();

        const started = row(reportSettingsRows(undefined, spec({})), 'compare') as ChoiceRow;
        expect(started.unavailable).toBeUndefined();
        expect(started.options.some((o) => o.disabled)).toBe(false);
    });
});

describe('the patch a choice writes', () => {
    const choice = (kind: ReportKind | undefined, over: Partial<ReportSpec>, id: string) =>
        row(reportSettingsRows(kind, spec(over)), id) as ChoiceRow;

    it('Dates: Posted is the absence of a choice', () => {
        const dates = choice(undefined, {}, 'dates');
        expect(dates.patch('Posted')).toEqual({ dateBasis: undefined });
        expect(dates.patch('Entered')).toEqual({ dateBasis: 'Entered' });
    });

    it('Compare: Off is the absence of one', () => {
        expect(choice(undefined, { compare: 'PreviousYear' }, 'compare').patch(COMPARE_OFF)).toEqual({ compare: undefined });
        expect(choice(undefined, {}, 'compare').patch('PreviousPeriod')).toEqual({ compare: 'PreviousPeriod' });
    });

    it('Sort writes both its halves', () => {
        const sort = choice('transactions', {}, 'sort');
        const [by, dir] = sort.value.split(':');
        expect(by).toBe('Date');
        expect(dir).toBe('desc');
        for (const o of sort.options) {
            const [b, d] = o.value.split(':');
            expect(sort.patch(o.value)).toEqual({ sortBy: b, sortDir: d });
        }
    });

    it('Show inactive securities: ticked is no key, unticked is false', () => {
        const row_ = row(reportSettingsRows('holdings-performance', spec({})), 'showInactive');
        expect(row_).toMatchObject({ control: 'check', checked: true });
        if (row_.control !== 'check') throw new Error('a check');
        expect(row_.patch(true)).toEqual({ showInactive: undefined });
        expect(row_.patch(false)).toEqual({ showInactive: false });
        const off = row(reportSettingsRows('holdings-performance', spec({ showInactive: false })), 'showInactive');
        expect(off).toMatchObject({ checked: false });
    });
});

describe('the settings line', () => {
    it('says the controls\' words in their order, and leaves out what is the default', () => {
        const rows = reportSettingsRows(undefined, spec({}));
        expect(settingsLineOf(rows)).toBe('Expenses · Category · Month · Last 12 months · Posted');
    });

    it('adds a comparison, a top-N, a chart, grouped bars and Roll up when they are on', () => {
        expect(settingsLineOf(reportSettingsRows(undefined, spec({ compare: 'PreviousYear', topN: 10 }))))
            .toMatch(/Previous year · .*Top 10/);
        expect(settingsLineOf(reportSettingsRows(undefined, spec({ view: 'chart', chartStack: 'grouped' }))))
            .toMatch(/Chart · Grouped$/);
        expect(settingsLineOf(reportSettingsRows(undefined, spec({ rollup: true })))).toMatch(/Roll up$/);
    });

    it('a Transactions report says its kinds only when they are narrowed', () => {
        expect(settingsLineOf(reportSettingsRows('transactions', spec({})))).not.toMatch(/Kinds|All/);
        expect(settingsLineOf(reportSettingsRows('transactions', spec({ kinds: ['Transfer'] })))).not.toBe(
            settingsLineOf(reportSettingsRows('transactions', spec({}))),
        );
    });

    it('is empty for a report with nothing to set', () => {
        expect(settingsLineOf([])).toBe('');
    });
});

describe('changedPatch', () => {
    it('is the keys whose value differs, so a Done that changed nothing writes nothing', () => {
        const base = spec({ topN: 5 });
        expect(changedPatch(base, { topN: 5, bucket: 'Month' })).toEqual({});
        expect(changedPatch(base, { topN: 10, bucket: 'Month' })).toEqual({ topN: 10 });
    });

    it('sees an array and an unset key as the values they are', () => {
        expect(changedPatch(spec({ accountIds: ['a'] }), { accountIds: ['a'] })).toEqual({});
        expect(changedPatch(spec({ accountIds: ['a'] }), { accountIds: ['a', 'b'] })).toEqual({ accountIds: ['a', 'b'] });
        expect(changedPatch(spec({ accountIds: ['a'] }), { accountIds: undefined })).toEqual({ accountIds: undefined });
        expect(changedPatch(spec({}), { accountIds: undefined })).toEqual({});
    });
});

describe('the filter each kind has', () => {
    it.each<[ReportKind | undefined, string[] | null]>([
        [undefined, []],
        ['transactions', []],
        ['net-worth', ['accounts']],
        ['allocation', ['accounts']],
        ['portfolio', ['accounts', 'securities']],
        ['gains', ['accounts', 'securities', 'taxTreatments']],
        ['loan-schedule', null],
    ])('%s', (kind, fields) => {
        const setup = filterSetupOf(kind);
        if (fields === null) expect(setup).toBeNull();
        else expect(setup?.fields ?? []).toEqual(fields);
    });
});

describe('the name a report has before it is saved', () => {
    it('is the kind\'s, and the aggregation\'s when there is none', () => {
        expect(defaultReportName(undefined)).toBe('Income and Expenses');
        expect(defaultReportName('returns')).toBe('Returns');
        expect(defaultReportName('loan-schedule')).toBe('Loan schedule');
    });
});
