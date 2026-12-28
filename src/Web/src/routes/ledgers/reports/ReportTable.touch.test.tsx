import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ReportResult, ReportRow, ReportSpec } from '@/types/report';

import { periodsOf } from './reportPeriods';
import { pivot } from './reportPivot';
import { ReportTable, type ReportTableFold } from './ReportTable';
import { rollupParentKeys } from './reportTableModel';
import { groupTotal } from './reportTestFixtures';

/**
 * The report table's touch drawing and its external fold (ADR-0135 D2): every row, sort header, fold
 * toggle and figure is 44px tall, the table sits in the phone's sideways scroller with its first column
 * held, a figure says nothing on hover, and the roll-up's folds can be held by the page that draws the
 * table (the phone prints Expand all and Collapse all itself). Without `touch` and `external` the table
 * is the desktop's, which `ReportTable.test.tsx` holds. Every name and figure is invented.
 */

const SPEC: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Quarter', dateMode: 'Sliding',
    windowCount: 1, windowUnit: 'Year', windowAlign: true, rollup: true,
};
const CELLS: Array<[string, string, string[] | undefined, string | null, Record<string, number>, number, number, number]> = [
    ['cat-h', 'Housing', undefined, null, { '2026-Q1': 300, '2026-Q2': 320 }, 620, 310, 62],
    ['cat-r', 'Rent', ['Housing', 'Rent'], 'cat-h', { '2026-Q1': 250, '2026-Q2': 250 }, 500, 250, 50],
    ['cat-u', 'Utilities', ['Housing', 'Utilities'], 'cat-h', { '2026-Q1': 50, '2026-Q2': 70 }, 120, 60, 12],
    ['cat-g', 'Groceries', undefined, null, { '2026-Q1': 200 }, 200, 100, 20],
];
const RESULT: ReportResult = {
    rows: CELLS.flatMap(([id, name, path, parentId, byPeriod]) => Object.entries(byPeriod).map(([period, amount]): ReportRow => ({
        period, groupId: id, groupName: name, groupPath: path ?? [name], parentId, amount, currencyCode: 'USD',
    }))),
    groupTotals: CELLS.map(([id, name, path, , , amount, average, percent]) => groupTotal({
        groupId: id, groupName: name, groupPath: path ?? [name], amount, average, percent,
    })),
    total: 1000, fromUtc: '2026-01-01T00:00:00Z', toUtc: '2026-05-15T00:00:00Z',
    periodTotals: [{ period: '2026-Q1', amount: 580 }, { period: '2026-Q2', amount: 420 }], currencyCode: 'USD',
    periodCount: 2, averageTotal: 500, previous: null,
};

type Props = Parameters<typeof ReportTable>[0];

const rowsOf = () => pivot(RESULT.rows.filter((r) => r.isDirect !== true), RESULT);

function renderTable(props: Partial<Props> = {}, spec: ReportSpec = SPEC) {
    const rows = rowsOf();
    const periods = periodsOf(RESULT.rows, spec.bucket, RESULT.fromUtc, RESULT.toUtc);
    return render(<ReportTable spec={spec} result={RESULT} rows={rows} periods={periods} scrollClassName="" {...props} />);
}

/** What jsdom does not lay out: the table is `held` wide in a scroller `shown` wide. */
function overflow(held: number, shown: number) {
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => held });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => shown });
}

afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
    Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

const rowNames = () => screen.getAllByRole('rowheader').map((h) => h.textContent);

describe('a touch table', () => {
    it('makes every row 44px: the header row, each group and the Total', () => {
        renderTable({ touch: true, collapsible: true, onSort: vi.fn(), onDrill: vi.fn() });

        const rows = screen.getAllByRole('row');
        // Heading, Housing, Rent, Utilities, Groceries, Total.
        expect(rows).toHaveLength(6);
        for (const row of rows) expect(row).toHaveClass('h-control-44px');
    });

    it('makes the sort headers, the fold toggles and the figures 44px', () => {
        renderTable({ touch: true, collapsible: true, onSort: vi.fn(), onDrill: vi.fn() });

        expect(screen.getByRole('button', { name: 'Total' })).toHaveClass('min-h-control-44px');
        expect(screen.getByRole('button', { name: 'Housing' })).toHaveClass('size-control-44px');
        const figures = document.querySelectorAll('button[data-figure]');
        expect(figures.length).toBeGreaterThan(0);
        for (const figure of Array.from(figures)) expect(figure).toHaveClass('h-control-44px');
    });

    it('holds the first column and the header row, and sets the first column in from the edge', () => {
        renderTable({ touch: true, collapsible: true });

        const header = screen.getByRole('columnheader', { name: /^Category/ });
        expect(header).toHaveClass('sticky', 'left-0', 'pl-3');
        const first = screen.getByRole('rowheader', { name: 'Groceries' });
        expect(first).toHaveClass('sticky', 'left-0', 'pl-3');
    });

    it('gives the first column a width of its own, so a name is not broken inside its words', () => {
        renderTable({ touch: true, collapsible: true });

        // Every row header and the Total's: left to its content the column shrinks to the longest word.
        const heads = screen.getAllByRole('rowheader');
        expect(heads).toHaveLength(5);
        for (const head of heads) expect(head).toHaveClass('min-w-fixed-128px');
    });

    it('keeps the fold toggle and the name on one line, the name cut rather than wrapped', () => {
        renderTable({ touch: true, collapsible: true });

        const parent = screen.getByRole('rowheader', { name: 'Housing' });
        const line = parent.firstElementChild!;
        expect(line).toHaveClass('flex', 'items-center', 'whitespace-nowrap');
        // The toggle and the name are siblings on that line, the toggle held at its size.
        expect(within(line as HTMLElement).getByRole('button', { name: 'Housing' })).toHaveClass('shrink-0');
        const name = line.querySelector('.truncate')!;
        expect(name).toHaveClass('min-w-0');
        expect(name).toHaveTextContent('Housing');
        // A leaf has the same line, and nothing in the toggle's place: its name starts at the column's edge.
        const leaf = screen.getByRole('rowheader', { name: 'Groceries' }).firstElementChild!;
        expect(leaf).toHaveClass('flex', 'whitespace-nowrap');
        expect(leaf.firstElementChild).toBe(leaf.querySelector('.truncate'));
        expect(leaf.querySelector('.truncate')).toHaveTextContent('Groceries');
    });

    it('starts a top-level leaf, the Total and the header at one edge, a parent\'s toggle back at the table\'s, its children one step in', () => {
        renderTable({ touch: true, collapsible: true });

        const header = screen.getByRole('columnheader', { name: /^Category/ });
        const topLeaf = screen.getByRole('rowheader', { name: 'Groceries' });
        const total = screen.getByRole('rowheader', { name: 'Total' });
        const parent = screen.getByRole('rowheader', { name: 'Housing' });
        const child = screen.getByRole('rowheader', { name: 'Rent' });
        // One padding for all of them, and no empty place where a toggle would be.
        for (const head of [header, topLeaf, total, parent]) expect(head).toHaveClass('pl-3');
        expect(total.querySelector('span[aria-hidden]')).toBeNull();
        expect(child).toHaveClass('pl-6');
        expect(child).not.toHaveClass('pl-3');
        // The toggle is pulled back over that padding, so its 44px is the whole gap before the name.
        const toggle = within(parent).getByRole('button', { name: 'Housing' });
        expect(toggle).toHaveClass('-ml-3', 'size-control-44px');
        expect(toggle).not.toHaveClass('mr-1');
    });

    it('sits in a named, focusable scroller with a fade and a position bar when its columns overflow', () => {
        overflow(600, 300);
        renderTable({ touch: true, label: 'Spending by category' });

        const region = screen.getByRole('region', { name: 'Spending by category' });
        expect(region).toHaveAttribute('tabindex', '0');
        expect(within(region).getByRole('table')).toBeInTheDocument();
        expect(screen.getByTestId('phone-data-table-fade')).toBeInTheDocument();
        expect(screen.getByTestId('phone-data-table-position')).toBeInTheDocument();
    });

    it('is no scroller, with no fade and no bar, while its columns fit', () => {
        overflow(300, 300);
        renderTable({ touch: true, label: 'Spending by category' });

        // Anchored on the table itself, drawn in the same render.
        expect(screen.getByRole('table')).toBeInTheDocument();
        expect(screen.queryByRole('region', { name: 'Spending by category' })).toBeNull();
        expect(screen.queryByTestId('phone-data-table-fade')).toBeNull();
        expect(screen.queryByTestId('phone-data-table-position')).toBeNull();
    });

    it('names its scroller "Report table" when the page gives no label', () => {
        overflow(600, 300);
        renderTable({ touch: true });

        expect(screen.getByRole('region', { name: 'Report table' })).toBeInTheDocument();
    });

    it('says nothing when a figure is hovered, where the desktop table says what it opens', async () => {
        const user = userEvent.setup();
        const desktop = renderTable({ onDrill: vi.fn() });
        await user.hover(document.querySelector('button[data-figure]')!);
        // The control: the same hover on the desktop table does draw the hint.
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
        desktop.unmount();

        renderTable({ touch: true, onDrill: vi.fn() });
        const figure = document.querySelector('button[data-figure]')!;
        await user.hover(figure);
        expect(figure).toHaveClass('h-control-44px');
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(figure).not.toHaveAttribute('aria-describedby');
    });

    it('draws its notes under the scroller, not inside it', () => {
        overflow(600, 300);
        renderTable({ touch: true, label: 'Spending by category' }, { ...SPEC, topN: 1 });

        const region = screen.getByRole('region', { name: 'Spending by category' });
        const notes = screen.getAllByText(/./, { selector: 'p' });
        expect(notes.length).toBeGreaterThan(0);
        for (const note of notes) expect(region.contains(note)).toBe(false);
    });
});

describe('the table without touch', () => {
    it('keeps the first column as it was: no width of its own, the name in the header cell itself', () => {
        renderTable({ collapsible: true });

        for (const head of screen.getAllByRole('rowheader')) {
            expect(head.className).not.toContain('min-w-fixed-128px');
            expect(head.querySelector('div')).toBeNull();
            expect(head.querySelector('.truncate')).toBeNull();
        }
    });

    it('has no 44px control, no scroller card, and keeps its own Expand all and Collapse all', () => {
        overflow(600, 300);
        renderTable({ collapsible: true, onSort: vi.fn(), onDrill: vi.fn() });

        // Anchored on the table and the corner controls, drawn in the same render.
        expect(screen.getByRole('button', { name: 'Expand all' })).toBeInTheDocument();
        expect(screen.getByRole('table')).toBeInTheDocument();
        expect(document.querySelector('[class*="control-44px"]')).toBeNull();
        expect(screen.queryByTestId('phone-data-table-position')).toBeNull();
        expect(screen.queryByRole('region')).toBeNull();
    });
});

describe('the roll-up\'s folds held by the page', () => {
    it('names the rows that fold, in whatever order the sort keeps the groups', () => {
        const rows = rowsOf();
        const byName = (...names: string[]) => names.map((n) => rows.find((r) => r.name === n)!);
        // A sort moves a group with its children under it, so the parents are the same set.
        const unsorted = rollupParentKeys(SPEC, byName('Groceries', 'Housing', 'Rent', 'Utilities'), true);
        const sorted = rollupParentKeys(SPEC, byName('Housing', 'Rent', 'Utilities', 'Groceries'), true);
        expect([...unsorted]).toHaveLength(1);
        expect([...sorted]).toEqual([...unsorted]);
    });

    it('names none without roll-up, off a Category grouping, or on a table that does not fold', () => {
        const rows = rowsOf();
        // The control: the same rows do fold on a collapsible roll-up by category.
        expect(rollupParentKeys(SPEC, rows, true).size).toBe(1);
        expect(rollupParentKeys({ ...SPEC, rollup: false }, rows, true).size).toBe(0);
        expect(rollupParentKeys({ ...SPEC, groupBy: 'Payee' }, rows, true).size).toBe(0);
        expect(rollupParentKeys(SPEC, rows, false).size).toBe(0);
    });

    it('folds by the set it is given, draws no Expand all or Collapse all of its own, and asks the page for the next set', async () => {
        const user = userEvent.setup();
        const [parent] = [...rollupParentKeys(SPEC, rowsOf(), true)];
        const onChange = vi.fn();
        const fold: ReportTableFold = { collapsed: new Set([parent!]), onChange };
        renderTable({ collapsible: true, external: fold });

        // Folded by the page's set: the children are not drawn.
        expect(rowNames()).toEqual(['Groceries', 'Housing', 'Total']);
        expect(screen.getByRole('button', { name: 'Housing' })).toHaveAttribute('aria-expanded', 'false');
        // The corner's controls are the page's to draw.
        expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Collapse all' })).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Housing' }));
        expect(onChange).toHaveBeenCalledTimes(1);
        const next = onChange.mock.calls[0]![0] as ReadonlySet<string>;
        expect([...next]).toEqual([]);
    });

    it('does not change what it draws until the page changes the set', async () => {
        const user = userEvent.setup();
        const fold: ReportTableFold = { collapsed: new Set(), onChange: vi.fn() };
        renderTable({ collapsible: true, external: fold });

        expect(rowNames()).toEqual(['Groceries', 'Housing', 'Rent', 'Utilities', 'Total']);
        await user.click(screen.getByRole('button', { name: 'Housing' }));
        expect(rowNames()).toEqual(['Groceries', 'Housing', 'Rent', 'Utilities', 'Total']);
    });
});
