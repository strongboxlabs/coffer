import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ReportGroupTotal, ReportResult, ReportRow, ReportSpec } from '@/types/report';

import type { DrillTarget } from './reportDrill';
import { periodsOf } from './reportPeriods';
import { pivot } from './reportPivot';
import { ReportTable, type SortPatch } from './ReportTable';
import { groupTotal } from './reportTestFixtures';

// The report's table (ADR-0104 D4): its columns, its comparison, its sort, its
// folds and the figures that open their transactions. Rendered from a summary as
// the server answers it. Every name and figure is invented.

/** One group: its cells by period ('none' for no period) and its server figures. */
interface Group {
    id: string | null;
    name: string;
    path?: string[];
    parentId?: string | null;
    cells: Record<string, number | null>;
    figures: Partial<ReportGroupTotal> & { amount: number | null };
    extra?: Partial<ReportRow>;
}

function summary(groups: Group[], over: Partial<ReportResult>): ReportResult {
    const rows: ReportRow[] = groups.flatMap((g) => Object.entries(g.cells).map(([p, amount]) => ({
        period: p === 'none' ? null : p, groupId: g.id, groupName: g.name, groupPath: g.path ?? [g.name],
        parentId: g.parentId ?? null, amount, currencyCode: 'USD', ...g.extra,
    })));
    const groupTotals = groups.map((g) => groupTotal({
        groupId: g.id, groupName: g.name, groupPath: g.path ?? [g.name],
        ...(g.extra?.noPayee ? { noPayee: true } : {}), ...(g.extra?.kind ? { kind: g.extra.kind } : {}),
        ...g.figures,
    }));
    return {
        rows, groupTotals, total: 0, fromUtc: null, toUtc: null, periodTotals: [], currencyCode: 'USD',
        periodCount: null, averageTotal: null, previous: null, ...over,
    };
}

/** Year to date in mid May, by quarter, rolled up: a parent with two children, and two other categories. */
const YTD_SPEC: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Quarter', dateMode: 'Sliding',
    windowCount: 1, windowUnit: 'Year', windowAlign: true, rollup: true,
};
const YTD_GROUPS: Group[] = [
    { id: 'cat-h', name: 'Housing', cells: { '2026-Q1': 300, '2026-Q2': 320 }, figures: { amount: 620, average: 310, percent: 62 } },
    { id: 'cat-r', name: 'Rent', path: ['Housing', 'Rent'], parentId: 'cat-h', cells: { '2026-Q1': 250, '2026-Q2': 250 }, figures: { amount: 500, average: 250, percent: 50 } },
    { id: 'cat-u', name: 'Utilities', path: ['Housing', 'Utilities'], parentId: 'cat-h', cells: { '2026-Q1': 50, '2026-Q2': 70 }, figures: { amount: 120, average: 60, percent: 12 } },
    { id: 'cat-g', name: 'Groceries', cells: { '2026-Q1': 200 }, figures: { amount: 200, average: 100, percent: 20 } },
    { id: 'cat-d', name: 'Dining', cells: { '2026-Q1': 80, '2026-Q2': 100 }, figures: { amount: 180, average: 90, percent: 18 } },
];
const YTD = summary(YTD_GROUPS, {
    total: 1000, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-05-15T00:00:00Z',
    periodTotals: [{ period: '2026-Q1', amount: 580 }, { period: '2026-Q2', amount: 420 }],
    periodCount: 2, averageTotal: 500,
});

type Props = Parameters<typeof ReportTable>[0];

function renderTable(spec: ReportSpec, result: ReportResult, props: Partial<Props> = {}) {
    const rows = pivot(result.rows.filter((r) => r.isDirect !== true), result);
    const periods = periodsOf(result.rows, spec.bucket, result.fromUtc, result.toUtc);
    return render(<ReportTable spec={spec} result={result} rows={rows} periods={periods} scrollClassName="" {...props} />);
}

/** The table as a page holds it: the spec's sort in state, as the URL holds it. */
function SortingTable({ spec, result, onSort }: { spec: ReportSpec; result: ReportResult; onSort: (s: SortPatch) => void }) {
    const [sorted, setSorted] = useState(spec);
    const rows = pivot(result.rows, result);
    const periods = periodsOf(result.rows, spec.bucket, result.fromUtc, result.toUtc);
    return (
        <ReportTable
            spec={sorted} result={result} rows={rows} periods={periods} scrollClassName="" collapsible
            onSort={(s) => { onSort(s); setSorted({ ...sorted, ...s }); }}
        />
    );
}

const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
const rowNames = () => screen.getAllByRole('rowheader').map((h) => h.textContent);
const rowOf = (name: string) => screen.getByRole('rowheader', { name }).closest('tr')!;
const cellsOf = (name: string) => within(rowOf(name)).getAllByRole('cell').map((c) => c.textContent);

describe('every figure is the server\'s', () => {
    it('prints each group\'s total, average and share, and the totals\' own', () => {
        renderTable(YTD_SPEC, YTD);
        expect(cellsOf('Housing')).toEqual(['$300.00', '$320.00', '$620.00', '$310.00', '62.0%']);
        expect(cellsOf('Groceries')).toEqual(['$200.00', '—', '$200.00', '$100.00', '20.0%']);
        expect(cellsOf('Total')).toEqual(['$580.00', '$420.00', '$1,000.00', '$500.00', '100.0%']);
    });

    it('gives the Total no share when the total is nothing at the currency\'s places, as no group then has one', () => {
        // A converted residue below one minor unit: it shows as zero, and nothing is a share of it.
        const residue = 0.004;
        renderTable({ ...YTD_SPEC, bucket: 'None', rollup: false }, summary([
            { id: 'cat-a', name: 'Category A', cells: { none: residue }, figures: { amount: residue, percent: null } },
        ], { total: residue, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-05-15T00:00:00Z' }));
        expect(cellsOf('Category A')).toEqual(['$0.00', '—']);
        expect(cellsOf('Total')).toEqual(cellsOf('Category A'));
    });
});

describe('which columns show', () => {
    it('shows the average per period and the share, and says what the average divides by', () => {
        renderTable(YTD_SPEC, YTD);
        expect(headers()).toEqual(['Category', '2026-Q1', '2026-Q2', 'Total', 'Avg / quarter', '% of total']);
        expect(screen.getByText('Average divides by the 2 quarters in the range; 2026-Q2 is to date.')).toBeInTheDocument();
    });

    it('offers no share under Both', () => {
        renderTable({ ...YTD_SPEC, measure: 'Net' }, YTD);
        expect(headers()).toEqual(['Category', '2026-Q1', '2026-Q2', 'Total', 'Avg / quarter']);
    });

    it('keeps each period\'s header on one line, never broken at its hyphen', () => {
        const months = summary([
            { id: 'cat-a', name: 'Category A', cells: { '2026-01': 10, '2026-02': 20 }, figures: { amount: 30 } },
        ], {
            total: 30, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-03-01T00:00:00Z',
            periodTotals: [{ period: '2026-01', amount: 10 }, { period: '2026-02', amount: 20 }], periodCount: 2,
        });
        renderTable({ ...YTD_SPEC, bucket: 'Month', rollup: false }, months);
        for (const month of ['2026-01', '2026-02']) {
            expect(screen.getByRole('columnheader', { name: month }).className).toMatch(/(^| )whitespace-nowrap( |$)/);
        }
    });

    it('offers no average, and no note, without a period count', () => {
        renderTable({ ...YTD_SPEC, bucket: 'None' }, summary(YTD_GROUPS.map((g) => ({ ...g, cells: { none: g.figures.amount } })), {
            total: 1000, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-05-15T00:00:00Z',
        }));
        expect(headers()).toEqual(['Category', 'Total', '% of total']);
        expect(screen.queryByText(/^Average divides/)).toBeNull();
    });

    it('marks a Tag report\'s share as its footnote is marked, since a posting counts once per tag', () => {
        const spec: ReportSpec = { ...YTD_SPEC, groupBy: 'Tag', rollup: false };
        renderTable(spec, summary([
            { id: 'tag-a', name: 'Tag A', cells: { '2026-Q1': 60 }, figures: { amount: 60, percent: 75 } },
            { id: 'tag-b', name: 'Tag B', cells: { '2026-Q1': 50 }, figures: { amount: 50, percent: 62.5 } },
        ], { total: 80, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-04-01T00:00:00Z', periodTotals: [{ period: '2026-Q1', amount: 80 }], periodCount: 1 }), {
            onSort: vi.fn(),
        });
        expect(headers().at(-1)).toBe('% of total*');
        const note = screen.getByText(/A transaction tagged more than once/);
        expect(note.textContent!.startsWith('* ')).toBe(true);
        // The mark points a screen reader at the note.
        const sort = within(screen.getAllByRole('columnheader').at(-1)!).getByRole('button');
        expect(sort).toHaveAttribute('aria-describedby', note.id);
        expect(sort).toHaveTextContent(/^% of total\*$/);
    });
});

describe('a comparison', () => {
    const groups: Group[] = [
        { id: 'cat-h', name: 'Housing', cells: { none: 3265 }, figures: { amount: 3265, previous: 3240, change: 25, changePercent: 0.8 } },
        // Nothing in the previous window: new.
        { id: 'cat-x', name: 'Health', cells: { none: 260 }, figures: { amount: 260, previous: 0, change: 260, changePercent: null, isNew: true } },
        // Money only in the previous window: no cell in this one.
        { id: 'cat-f', name: 'Gifts', cells: {}, figures: { amount: 0, previous: 75, change: -75, changePercent: -100, previousOnly: true } },
    ];
    const compared = (over: Partial<ReportResult> = {}) => summary(groups, {
        total: 3525, fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z',
        previous: { fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: 3315, change: 210, changePercent: 6.3 },
        ...over,
    });
    const spec: ReportSpec = { ...YTD_SPEC, bucket: 'None', compare: 'PreviousPeriod', rollup: false };

    it('names both windows when there are no periods, and drops Average and % of total', () => {
        renderTable(spec, compared());
        expect(headers()).toEqual(['Category', '2026-Q3', 'Previous (2026-Q2)', 'Change', 'Change %']);
    });

    it('prints each change signed, and a group with nothing before it as new', () => {
        renderTable(spec, compared());
        expect(cellsOf('Housing')).toEqual(['$3,265.00', '$3,240.00', '+$25.00', '+0.8%']);
        expect(cellsOf('Health')).toEqual(['$260.00', '—', '+$260.00', 'new']);
        expect(cellsOf('Total')).toEqual(['$3,525.00', '$3,315.00', '+$210.00', '+6.3%']);
    });

    it('reads a compared total that is nothing at the currency\'s places as new, as a group with such a residue reads', () => {
        // A converted residue below one minor unit in the compared window: it shows as
        // zero, so there is nothing to take a percentage of, and no rate is missing.
        const residue = 0.004;
        renderTable(spec, summary([
            { id: 'cat-a', name: 'Category A', cells: { none: 50 }, figures: {
                amount: 50, previous: residue, change: 50, changePercent: null, isNew: true,
            } },
        ], {
            total: 50, fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z',
            previous: {
                fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: residue, change: 50,
                changePercent: null, isNew: true,
            },
        }), { onDrill: vi.fn() });
        expect(cellsOf('Category A')).toEqual(['$50.00', '—', '+$50.00', 'new']);
        expect(cellsOf('Total')).toEqual(cellsOf('Category A'));
        // Neither Previous opens anything.
        expect(within(rowOf('Category A')).getAllByRole('button').map((b) => b.textContent)).toEqual(['$50.00']);
        expect(within(rowOf('Total')).getAllByRole('button').map((b) => b.textContent)).toEqual(['$50.00']);
    });

    it('lists a group with money only in the previous window, with no figure in this one', () => {
        renderTable(spec, compared());
        expect(cellsOf('Gifts')).toEqual(['—', '$75.00', '-$75.00', '-100.0%']);
    });

    it('lists such a group under a cap with room for it, which cut nothing', () => {
        renderTable({ ...spec, topN: 10 }, compared({ rest: { count: 0, total: 0, byPeriod: null, previous: 0 } }));
        expect(rowNames()).toEqual(expect.arrayContaining(['Housing', 'Health', 'Gifts']));
        expect(cellsOf('Gifts')).toEqual(['—', '$75.00', '-$75.00', '-100.0%']);
    });

    it('names the missing rate a group\'s previous figure needed on its Previous, Change and Change %', () => {
        const before = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-04-15', reason: 'rate_unavailable' as const };
        const now = { fromCurrency: 'CAD', toCurrency: 'USD', date: '2026-08-03', reason: 'rate_unavailable' as const };
        const titles = (name: string) => within(rowOf(name)).getAllByRole('cell')
            .map((c) => c.querySelector('[title]')?.getAttribute('title') ?? null);
        const result = summary([
            // This window converted; the previous one needed a rate the ledger lacks.
            { id: 'cat-a', name: 'Category A', cells: { none: 50 }, figures: {
                amount: 50, previous: null, change: null, changePercent: null, previousRateUnavailable: [before],
            } },
            // This window lacks one rate and the previous another: each figure names its own.
            { id: 'cat-b', name: 'Category B', cells: { none: null }, extra: { rateUnavailable: [now] }, figures: {
                amount: null, rateUnavailable: [now], previous: null, change: null, changePercent: null,
                previousRateUnavailable: [before],
            } },
        ], {
            total: null, rateUnavailable: [now], fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z',
            previous: {
                fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: null, change: null, changePercent: null,
                rateUnavailable: [before],
            },
        });
        renderTable(spec, result);

        expect(cellsOf('Category A')).toEqual(['$50.00', 'no rate', 'no rate', 'no rate']);
        expect(titles('Category A')).toEqual([
            null,
            'No EUR to USD rate for Apr 15, 2026.',
            'No EUR to USD rate for Apr 15, 2026.',
            'No EUR to USD rate for Apr 15, 2026.',
        ]);
        expect(titles('Category B')).toEqual([
            'No CAD to USD rate for Aug 3, 2026.',
            'No EUR to USD rate for Apr 15, 2026.',
            'No CAD to USD rate for Aug 3, 2026. No EUR to USD rate for Apr 15, 2026.',
            'No CAD to USD rate for Aug 3, 2026. No EUR to USD rate for Apr 15, 2026.',
        ]);
    });

    it('colours no change: a rise is bad for spending and good for income', () => {
        renderTable(spec, compared());
        for (const name of ['Housing', 'Gifts']) {
            const cells = within(rowOf(name)).getAllByRole('cell');
            expect(cells.at(-1)!.textContent).toMatch(/%$/);
            for (const c of cells) expect(c.className).not.toMatch(/state-|danger|success/);
        }
    });

    it('compares the row totals with periods shown, named by what they are compared with', () => {
        const withPeriods = summary(groups.map((g): Group => ({ ...g, cells: g.name === 'Gifts' ? {} : { '2026-Q3': g.figures.amount } })), {
            total: 3525, fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z',
            periodTotals: [{ period: '2026-Q3', amount: 3525 }], periodCount: 1, averageTotal: 3525,
            previous: { fromUtc: '2025-07-01T00:00:00Z', toUtc: '2025-10-01T00:00:00Z', total: 3315, change: 210, changePercent: 6.3 },
        });
        const { unmount } = renderTable({ ...spec, bucket: 'Quarter', compare: 'PreviousYear' }, withPeriods);
        expect(headers()).toEqual(['Category', '2026-Q3', 'Total', 'Previous year', 'Change', 'Change %']);
        unmount();
        renderTable({ ...spec, bucket: 'Quarter', compare: 'PreviousPeriod' }, withPeriods);
        expect(headers()).toEqual(['Category', '2026-Q3', 'Total', 'Previous period', 'Change', 'Change %']);
    });
});

describe('sorting by a column header', () => {
    it('cycles largest first, smallest first, then the default, and says which', async () => {
        const user = userEvent.setup();
        const onSort = vi.fn();
        render(<SortingTable spec={YTD_SPEC} result={YTD} onSort={onSort} />);
        const total = () => screen.getByRole('columnheader', { name: 'Total' });

        await user.click(within(total()).getByRole('button'));
        expect(onSort).toHaveBeenLastCalledWith({ sortBy: 'Total', sortDir: 'desc' });
        expect(total()).toHaveAttribute('aria-sort', 'descending');
        // Children stay under their parent and are sorted among themselves.
        expect(rowNames()).toEqual(['Housing', 'Rent', 'Utilities', 'Groceries', 'Dining', 'Total']);

        await user.click(within(total()).getByRole('button'));
        expect(onSort).toHaveBeenLastCalledWith({ sortBy: 'Total', sortDir: 'asc' });
        expect(total()).toHaveAttribute('aria-sort', 'ascending');
        expect(rowNames()).toEqual(['Dining', 'Groceries', 'Housing', 'Utilities', 'Rent', 'Total']);

        await user.click(within(total()).getByRole('button'));
        expect(onSort).toHaveBeenLastCalledWith({ sortBy: undefined, sortDir: undefined });
        expect(rowNames()).toEqual(['Dining', 'Groceries', 'Housing', 'Rent', 'Utilities', 'Total']);
        expect(total()).not.toHaveAttribute('aria-sort');
    });

    it('sorts by Group, Average, % and Change, and by nothing else', async () => {
        const user = userEvent.setup();
        render(<SortingTable spec={YTD_SPEC} result={YTD} onSort={vi.fn()} />);
        // The corner also folds the roll-up; the periods sort nothing.
        expect(screen.getAllByRole('columnheader').map((h) => within(h).queryAllByRole('button').map((b) => b.textContent))).toEqual([
            ['Category', 'Expand all', 'Collapse all'], [], [], ['Total'], ['Avg / quarter'], ['% of total'],
        ]);

        await user.click(screen.getByRole('button', { name: 'Category' }));
        expect(rowNames()).toEqual(['Housing', 'Utilities', 'Rent', 'Groceries', 'Dining', 'Total']);
        await user.click(screen.getByRole('button', { name: '% of total' }));
        expect(rowNames()).toEqual(['Housing', 'Rent', 'Utilities', 'Groceries', 'Dining', 'Total']);
    });

    it('applies a saved sort by a column that is not shown as no sort', () => {
        // Average is hidden while comparing; the saved sort waits for it.
        const spec: ReportSpec = { ...YTD_SPEC, compare: 'PreviousPeriod', sortBy: 'Average', sortDir: 'asc' };
        renderTable(spec, { ...YTD, previous: { fromUtc: '2025-08-15T00:00:00Z', toUtc: '2026-01-01T00:00:00Z', total: 900, change: 100, changePercent: 11.1 } }, { onSort: vi.fn() });
        expect(rowNames()).toEqual(['Dining', 'Groceries', 'Housing', 'Rent', 'Utilities', 'Total']);
        expect(screen.getAllByRole('columnheader').some((h) => h.hasAttribute('aria-sort'))).toBe(false);
    });
});

describe('folding a roll-up', () => {
    it('folds and opens a parent from its disclosure, and every parent from the corner', async () => {
        const user = userEvent.setup();
        renderTable(YTD_SPEC, YTD, { collapsible: true });
        const housing = screen.getByRole('button', { name: 'Housing' });
        expect(housing).toHaveAttribute('aria-expanded', 'true');
        // The row is still headed by the group's name alone.
        expect(screen.getByRole('rowheader', { name: 'Housing' })).toBeInTheDocument();

        await user.click(housing);
        expect(housing).toHaveAttribute('aria-expanded', 'false');
        expect(rowNames()).toEqual(['Dining', 'Groceries', 'Housing', 'Total']);
        await user.click(housing);
        expect(rowNames()).toEqual(['Dining', 'Groceries', 'Housing', 'Rent', 'Utilities', 'Total']);

        await user.click(screen.getByRole('button', { name: 'Collapse all' }));
        expect(rowNames()).toEqual(['Dining', 'Groceries', 'Housing', 'Total']);
        await user.click(screen.getByRole('button', { name: 'Expand all' }));
        expect(rowNames()).toEqual(['Dining', 'Groceries', 'Housing', 'Rent', 'Utilities', 'Total']);
    });

    it('keeps Expand all · Collapse all on one line, and off paper', () => {
        renderTable(YTD_SPEC, YTD, { collapsible: true });
        const corner = screen.getByRole('button', { name: 'Expand all' }).parentElement!;
        expect(corner).toHaveTextContent(/^Expand all · Collapse all$/);
        expect(corner.className).toMatch(/(^| )whitespace-nowrap( |$)/);
        // A control: the printout has none (ADR-0117 D8).
        expect(corner).toHaveAttribute('data-print', 'hide');
    });

    it('offers no fold without roll-up, where a parent\'s row is its own postings only', () => {
        renderTable({ ...YTD_SPEC, rollup: false }, YTD, { collapsible: true });
        expect(rowNames()).toEqual(['Dining', 'Groceries', 'Housing', 'Rent', 'Utilities', 'Total']);
        expect(screen.queryByRole('button', { name: 'Housing' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Collapse all' })).toBeNull();
    });
});

describe('figures that open their transactions', () => {
    const housingQ1: DrillTarget = {
        group: { by: 'group', groupId: 'cat-h' }, name: { parents: [], leaf: 'Housing' },
        period: '2026-Q1', window: 'current', amount: 300, currencyCode: 'USD',
    };

    it('is one stop for Tab, the arrows moving between figures and Enter opening one', async () => {
        const user = userEvent.setup();
        const onDrill = vi.fn();
        const { container } = renderTable(YTD_SPEC, YTD, { onDrill });
        const stops = () => [...container.querySelectorAll('[data-figure]')].filter((f) => f.getAttribute('tabindex') === '0');
        // The rows: two categories, the parent and its two children, then Total. The first figure is the stop.
        expect(stops()).toHaveLength(1);
        const first = stops()[0] as HTMLButtonElement;
        expect(within(rowOf('Dining')).getByRole('button', { name: '$80.00' })).toBe(first);

        act(() => first.focus());
        await user.keyboard('{ArrowRight}');
        expect(within(rowOf('Dining')).getByRole('button', { name: '$100.00' })).toHaveFocus();
        await user.keyboard('{ArrowRight}');
        expect(within(rowOf('Dining')).getByRole('button', { name: '$180.00' })).toHaveFocus();
        // The average and the share open nothing, so the row ends at Total.
        await user.keyboard('{ArrowRight}');
        expect(within(rowOf('Dining')).getByRole('button', { name: '$180.00' })).toHaveFocus();
        // Down the Total column, then to the start of a row.
        await user.keyboard('{ArrowDown}{ArrowDown}');
        expect(within(rowOf('Housing')).getByRole('button', { name: '$620.00' })).toHaveFocus();
        await user.keyboard('{Home}');
        expect(within(rowOf('Housing')).getByRole('button', { name: '$300.00' })).toHaveFocus();
        // The second row has no second quarter: Up passes over its dash.
        await user.keyboard('{ArrowRight}{ArrowUp}');
        expect(within(rowOf('Dining')).getByRole('button', { name: '$100.00' })).toHaveFocus();
        // The figure focus left is a stop no longer; this one is.
        expect(stops()).toEqual([document.activeElement]);
        // End goes to the row's last figure, and nothing past the Total row.
        await user.keyboard('{End}');
        expect(within(rowOf('Dining')).getByRole('button', { name: '$180.00' })).toHaveFocus();
        await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
        expect(within(rowOf('Total')).getByRole('button', { name: '$1,000.00' })).toHaveFocus();
        expect(onDrill).not.toHaveBeenCalled();

        await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}{Home}{Enter}');
        expect(onDrill).toHaveBeenCalledTimes(1);
        expect(onDrill).toHaveBeenLastCalledWith(housingQ1);
    });

    it('outlines and hints a figure pointed at or focused', async () => {
        const user = userEvent.setup();
        renderTable(YTD_SPEC, YTD, { onDrill: vi.fn() });
        const figure = within(rowOf('Rent')).getByRole('button', { name: '$500.00' });
        expect(figure.className).toContain('hover:outline-accent');
        expect(figure.className).toContain('focus-visible:outline-accent');

        await user.hover(figure);
        const hint = screen.getByRole('tooltip');
        expect(hint).toHaveTextContent(/^Click for transactions$/);
        expect(figure).toHaveAttribute('aria-describedby', hint.id);
        await user.unhover(figure);
        expect(screen.queryByRole('tooltip')).toBeNull();

        act(() => figure.focus());
        expect(screen.getByRole('tooltip')).toHaveTextContent('Click for transactions');
    });

    it('names the group, the period or the whole range, and the window of each figure', async () => {
        const user = userEvent.setup();
        const onDrill = vi.fn();
        renderTable(YTD_SPEC, YTD, { onDrill });
        await user.click(within(rowOf('Utilities')).getByRole('button', { name: '$120.00' }));
        expect(onDrill).toHaveBeenLastCalledWith({
            group: { by: 'group', groupId: 'cat-u' }, name: { parents: ['Housing'], leaf: 'Utilities' },
            period: null, window: 'current', amount: 120, currencyCode: 'USD',
        });
        await user.click(within(rowOf('Total')).getByRole('button', { name: '$420.00' }));
        expect(onDrill).toHaveBeenLastCalledWith({
            group: { by: 'total' }, name: { parents: [], leaf: 'Total' },
            period: '2026-Q2', window: 'current', amount: 420, currencyCode: 'USD',
        });
        await user.click(within(rowOf('Total')).getByRole('button', { name: '$1,000.00' }));
        expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({ group: { by: 'total' }, period: null, amount: 1000 }));
    });

    it('opens no average, share or dash', () => {
        renderTable(YTD_SPEC, YTD, { onDrill: vi.fn() });
        const cells = within(rowOf('Groceries')).getAllByRole('cell');
        expect(cells.map((c) => within(c).queryByRole('button') !== null)).toEqual([true, false, true, false, false]);
        expect(cells[1]).toHaveTextContent('—');
    });

    it('opens a Previous figure in the previous window, and no Change', async () => {
        const user = userEvent.setup();
        const onDrill = vi.fn();
        renderTable({ ...YTD_SPEC, bucket: 'None', compare: 'PreviousPeriod', rollup: false }, summary([
            { id: 'cat-h', name: 'Housing', cells: { none: 40 }, figures: { amount: 40, previous: 30, change: 10, changePercent: 33.3 } },
            { id: 'cat-x', name: 'Health', cells: { none: 20 }, figures: { amount: 20, previous: 0, change: 20, changePercent: null, isNew: true } },
            { id: 'cat-f', name: 'Gifts', cells: {}, figures: { amount: 0, previous: 15, change: -15, changePercent: -100, previousOnly: true } },
        ], {
            total: 60, fromUtc: '2026-07-01T00:00:00Z', toUtc: '2026-10-01T00:00:00Z',
            previous: { fromUtc: '2026-04-01T00:00:00Z', toUtc: '2026-07-01T00:00:00Z', total: 45, change: 15, changePercent: 33.3 },
        }), { onDrill });

        await user.click(within(rowOf('Gifts')).getByRole('button', { name: '$15.00' }));
        expect(onDrill).toHaveBeenLastCalledWith({
            group: { by: 'group', groupId: 'cat-f' }, name: { parents: [], leaf: 'Gifts' },
            period: null, window: 'previous', amount: 15, currencyCode: 'USD',
        });
        await user.click(within(rowOf('Total')).getByRole('button', { name: '$45.00' }));
        expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({ group: { by: 'total' }, window: 'previous', amount: 45 }));
        // A group with no figure here, or none before, opens nothing in that column.
        expect(within(rowOf('Gifts')).getAllByRole('button')).toHaveLength(1);
        expect(within(rowOf('Health')).getAllByRole('button').map((b) => b.textContent)).toEqual(['$20.00']);
    });

    it.each([
        ['a payee', 'Payee', { id: null, name: 'Payee A' }, { by: 'payee', payee: 'Payee A' }],
        ['no payee', 'Payee', { id: null, name: '(no payee)', extra: { noPayee: true } }, { by: 'noPayee' }],
        ['a payee typed as "(no payee)"', 'Payee', { id: null, name: '(no payee)' }, { by: 'payee', payee: '(no payee)' }],
        ['a tag', 'Tag', { id: 'tag-a', name: 'Tag A' }, { by: 'group', groupId: 'tag-a' }],
        ['no tag', 'Tag', { id: null, name: '(untagged)' }, { by: 'untagged' }],
        ['a kind', 'CategoryKind', { id: null, name: 'expense', extra: { kind: 'Expense' } }, { by: 'kind', kind: 'Expense' }],
        ['an account', 'Account', { id: 'acct-a', name: 'Account A' }, { by: 'group', groupId: 'acct-a' }],
    ] as const)('opens %s by the lines parameter that names it', async (_what, groupBy, g, group) => {
        const user = userEvent.setup();
        const onDrill = vi.fn();
        renderTable({ ...YTD_SPEC, groupBy, bucket: 'None', rollup: false }, summary([
            { ...g, cells: { none: 12 }, figures: { amount: 12 } } as Group,
        ], { total: 12, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-05-15T00:00:00Z' }), { onDrill });
        const row = screen.getAllByRole('rowheader')[0]!.closest('tr')!;
        await user.click(within(row).getByRole('button', { name: '$12.00' }));
        expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({ group, period: null, window: 'current', amount: 12 }));
    });

    it('opens a figure that reads "no rate", whose transactions are still there', async () => {
        const user = userEvent.setup();
        const onDrill = vi.fn();
        const missing = { fromCurrency: 'CAD', toCurrency: 'USD', date: '2026-02-03', reason: 'rate_unavailable' as const };
        renderTable({ ...YTD_SPEC, rollup: false }, summary([
            { id: 'cat-a', name: 'Category A', cells: { '2026-Q1': null }, figures: { amount: null, rateUnavailable: [missing] }, extra: { rateUnavailable: [missing] } },
        ], { total: null, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-04-01T00:00:00Z', periodTotals: [{ period: '2026-Q1', amount: null }], periodCount: 1 }), { onDrill });
        await user.click(within(rowOf('Category A')).getAllByRole('button')[0]!);
        expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({ period: '2026-Q1', amount: null }));
    });

    it('keeps the open figure outlined, and only that one', () => {
        renderTable(YTD_SPEC, YTD, { onDrill: vi.fn(), drilled: housingQ1 });
        const open = [...document.querySelectorAll('[aria-current="true"]')];
        expect(open).toHaveLength(1);
        expect(open[0]).toHaveTextContent('$300.00');
        expect(open[0]!.className).toMatch(/(^| )outline-accent( |$)/);
    });
});

describe('a home tile\'s table', () => {
    it('is a fixed answer: no figure opens, no header sorts, nothing folds, in the saved order', () => {
        renderTable({ ...YTD_SPEC, sortBy: 'Total', sortDir: 'desc' }, YTD);
        expect(rowNames()).toEqual(['Housing', 'Rent', 'Utilities', 'Groceries', 'Dining', 'Total']);
        expect(screen.getByRole('columnheader', { name: 'Total' })).toHaveAttribute('aria-sort', 'descending');
        expect(within(screen.getByRole('table')).queryAllByRole('button')).toEqual([]);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });
});
