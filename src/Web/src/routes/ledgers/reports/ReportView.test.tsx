import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ReportRow, ReportSpec } from '@/types/report';

import { periodsOf } from './reportPeriods';
import { chartRowsOf, pivot as pivotWith } from './reportPivot';
import { RangePicker, describeRange } from './RangePicker';
import { specFromSearch } from './reportSpec';
import { groupTotalsOf } from './reportTestFixtures';

/** The rows of cells whose group totals the server sent as their sums (reportPivot.test has the totals themselves). */
const pivot = (cells: readonly ReportRow[]) => pivotWith(cells, { groupTotals: groupTotalsOf(cells) });

describe('specFromSearch', () => {
    it('fills a bare URL in with a runnable spec', () => {
        // The bare path has to work: /reports/view with nothing on it is what
        // a hand-typed URL and a stale bookmark both look like.
        const spec = specFromSearch({});

        expect(spec.measure).toBe('Spending');
        expect(spec.groupBy).toBe('Category');
        expect(spec.dateMode).toBe('Sliding');
        expect(spec.windowCount).toBe(12);
        expect(spec.windowAlign).toBe(true);
    });

    it('does not invent a sliding window for a fixed range', () => {
        // A static spec with a count would be ambiguous in the stored row —
        // the resolver reads dateMode, but a leftover count is the kind of
        // thing a later reader treats as meaningful.
        const spec = specFromSearch({ dateMode: 'Static', from: '2025-01-01T00:00:00Z' });

        expect(spec.dateMode).toBe('Static');
        expect(spec.windowCount).toBeUndefined();
    });

    it('carries the bar shape through the URL', () => {
        // A report is SHARED as a URL and saved as one. A field the parser
        // drops is not a missing default, it is a chart that comes back as a
        // different chart than the one that was sent.
        expect(specFromSearch({}).chartStack).toBe('stacked');
        expect(specFromSearch({ chartStack: 'grouped' }).chartStack).toBe('grouped');
    });
});

describe('describeRange', () => {
    const base: ReportSpec = {
        measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding',
    };

    it('names a preset rather than describing its parts', () => {
        expect(describeRange({ ...base, windowCount: 12, windowUnit: 'Month', windowAlign: true }))
            .toBe('Last 12 months');
        expect(describeRange({ ...base, windowCount: 1, windowUnit: 'Year', windowAlign: true }))
            .toBe('Year to date');
    });

    it('distinguishes an aligned window from a rolling one of the same length', () => {
        // Same count and unit, different meaning: aligned gives twelve whole
        // months, rolling gives twelve months back from this instant. A label
        // that showed them identically would make the control a coin flip.
        const aligned = describeRange({ ...base, windowCount: 3, windowUnit: 'Month', windowAlign: true });
        const rolling = describeRange({ ...base, windowCount: 3, windowUnit: 'Month', windowAlign: false });

        expect(aligned).toBe('Last 3 months');
        expect(rolling).not.toBe(aligned);
    });

    it.each([
        // Aligned: whole periods, the current one to date among them.
        [6, 'Month', true, 'Last 6 months'],
        [2, 'Quarter', true, 'Last 2 quarters'],
        [5, 'Year', true, 'Last 5 years'],
        [1, 'Month', true, 'Month to date'],
        [1, 'Quarter', true, 'Quarter to date'],
        // Rolling: back from this instant, to the day.
        [6, 'Month', false, 'Last 6 months (to the day)'],
        [2, 'Year', false, 'Last 2 years (to the day)'],
        [1, 'Month', false, 'Last 1 month (to the day)'],
        // In days the two are one window.
        [7, 'Day', true, 'Last 7 days'],
        [7, 'Day', false, 'Last 7 days'],
        [1, 'Day', true, 'Today'],
    ] as const)('reads %i %s, aligned %s, as "%s"', (windowCount, windowUnit, windowAlign, expected) => {
        expect(describeRange({ ...base, windowCount, windowUnit, windowAlign })).toBe(expected);
    });

    it.each([
        // The presets, by their names.
        [1, 'Month', 'Last month'],
        [1, 'Quarter', 'Last quarter'],
        [1, 'Year', 'Last year'],
        // Any other count, never read as the to-date window of the same count.
        [3, 'Month', 'Last 3 complete months'],
        [2, 'Year', 'Last 2 complete years'],
        [1, 'Day', 'Yesterday'],
        [7, 'Day', 'Last 7 days before today'],
    ] as const)('reads %i complete %s as "%s"', (windowCount, windowUnit, expected) => {
        expect(describeRange({ ...base, windowCount, windowUnit, windowAlign: true, windowComplete: true })).toBe(expected);
    });

    it('never reads a rolling window as complete', () => {
        expect(describeRange({ ...base, windowCount: 1, windowUnit: 'Month', windowAlign: false, windowComplete: true }))
            .toBe('Last 1 month (to the day)');
    });

    // A fixed range's `to` is stored exclusive; it is read by the last day it includes.
    const fixed = (from: string | undefined, to: string | undefined): ReportSpec =>
        ({ ...base, dateMode: 'Static', from, to });

    it.each([
        ['a month end', '2025-03-10T00:00:00Z', '2025-04-01T00:00:00Z', '2025-03-10 → 2025-03-31'],
        ['a year end', '2025-06-15T00:00:00Z', '2026-01-01T00:00:00Z', '2025-06-15 → 2025-12-31'],
        ['a leap day', '2024-02-10T00:00:00Z', '2024-03-01T00:00:00Z', '2024-02-10 → 2024-02-29'],
        ['28 February', '2025-02-10T00:00:00Z', '2025-03-01T00:00:00Z', '2025-02-10 → 2025-02-28'],
        // Near misses of a whole period are custom ranges, read by their days.
        ['the end of two whole months', '2025-03-01T00:00:00Z', '2025-05-01T00:00:00Z', '2025-03-01 → 2025-04-30'],
        ['the day before a year end', '2025-01-01T00:00:00Z', '2025-12-31T00:00:00Z', '2025-01-01 → 2025-12-30'],
    ])('reads a fixed range ending on %s by the last day it includes', (_, from, to, expected) => {
        expect(describeRange(fixed(from, to))).toBe(expected);
    });

    it('reads a calendar year as the year, as the item that set it is named', () => {
        expect(describeRange(fixed('2025-01-01T00:00:00Z', '2026-01-01T00:00:00Z'))).toBe('2025');
    });

    it.each([
        // The Overview's cash-flow drill: the 1st of a month to the 1st of the next.
        ['2025-03-01T00:00:00Z', '2025-04-01T00:00:00Z', '2025-03'],
        ['2025-12-01T00:00:00Z', '2026-01-01T00:00:00Z', '2025-12'],
        ['2024-02-01T00:00:00Z', '2024-03-01T00:00:00Z', '2024-02'],
    ])('reads a whole month, %s to %s, as %s, the form of its month column', (from, to, expected) => {
        expect(describeRange(fixed(from, to))).toBe(expected);
    });

    it.each([
        // A drill-down's "Open as Transactions report" from a quarter's column.
        ['2026-07-01T00:00:00Z', '2026-10-01T00:00:00Z', '2026-Q3'],
        ['2026-10-01T00:00:00Z', '2027-01-01T00:00:00Z', '2026-Q4'],
        ['2026-01-01T00:00:00Z', '2026-04-01T00:00:00Z', '2026-Q1'],
        // Three whole months that are not a calendar quarter are a custom range.
        ['2026-03-01T00:00:00Z', '2026-06-01T00:00:00Z', '2026-03-01 → 2026-05-31'],
        // A quarter cut short (to date) is too.
        ['2026-10-01T00:00:00Z', '2026-11-26T00:00:00Z', '2026-10-01 → 2026-11-25'],
    ])('reads a whole quarter, %s to %s, as %s, the form of its quarter column', (from, to, expected) => {
        expect(describeRange(fixed(from, to))).toBe(expected);
    });

    it('keeps an open side open, and an unbounded range as it was', () => {
        expect(describeRange(fixed('2025-03-10T00:00:00Z', undefined))).toBe('2025-03-10 → …');
        expect(describeRange(fixed(undefined, '2026-01-01T00:00:00Z'))).toBe('… → 2025-12-31');
        expect(describeRange(fixed(undefined, undefined))).toBe('All time');
        expect(describeRange({ ...fixed(undefined, undefined), kind: 'returns' })).toBe('Since inception');
    });
});

describe('RangePicker', () => {
    const spec: ReportSpec = {
        measure: 'Spending', groupBy: 'Category', bucket: 'Month',
        dateMode: 'Sliding', windowCount: 12, windowUnit: 'Month', windowAlign: true,
    };

    it('groups presets by whether they move with today', async () => {
        const user = userEvent.setup();
        render(<RangePicker spec={spec} onChange={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: /last 12 months/i }));

        // The mode is a heading, not a toggle — choosing a range and choosing
        // whether it slides is one act.
        expect(screen.getByText(/sliding — moves with today/i)).toBeInTheDocument();
        expect(screen.getByText('Fixed')).toBeInTheDocument();
    });

    it('a sliding preset clears any fixed dates it replaces', async () => {
        // Leaving `from`/`to` behind would store a spec that says Sliding and
        // carries a fixed range, and the next reader cannot tell which the
        // author meant.
        const onChange = vi.fn();
        const user = userEvent.setup();
        render(<RangePicker
            spec={{ ...spec, dateMode: 'Static', from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }}
            onChange={onChange} />);

        await user.click(screen.getByRole('button', { name: 'Range: 2025' }));
        await user.click(screen.getByRole('button', { name: 'Last 3 months' }));

        expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
            dateMode: 'Sliding', windowCount: 3, windowUnit: 'Month', windowAlign: true,
            from: undefined, to: undefined,
        }));
    });

    it('offers the to-date windows among the sliding ones, and the complete periods as a group of their own', async () => {
        const user = userEvent.setup();
        render(<RangePicker spec={spec} onChange={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: /last 12 months/i }));

        const items = screen.getAllByRole('listitem').map((li) => li.textContent);
        expect(items.slice(0, 12)).toEqual([
            'Last 30 days', 'Month to date', 'Last 3 months', 'Quarter to date', 'Last 12 months', 'Year to date', 'Last 3 years',
            'Last 5 years', 'Last 10 years',
            'Last month', 'Last quarter', 'Last year',
        ]);
        expect(screen.getByText('Complete periods')).toBeInTheDocument();
    });

    it.each([
        ['Month to date', { windowCount: 1, windowUnit: 'Month', windowAlign: true, windowComplete: undefined }],
        ['Quarter to date', { windowCount: 1, windowUnit: 'Quarter', windowAlign: true, windowComplete: undefined }],
        ['Last 30 days', { windowCount: 30, windowUnit: 'Day', windowAlign: false, windowComplete: undefined }],
        ['Year to date', { windowCount: 1, windowUnit: 'Year', windowAlign: true, windowComplete: undefined }],
        ['Last 5 years', { windowCount: 5, windowUnit: 'Year', windowAlign: true, windowComplete: undefined }],
        ['Last 10 years', { windowCount: 10, windowUnit: 'Year', windowAlign: true, windowComplete: undefined }],
        // Whole past periods: aligned, and ending where the current one starts.
        ['Last month', { windowCount: 1, windowUnit: 'Month', windowAlign: true, windowComplete: true }],
        ['Last quarter', { windowCount: 1, windowUnit: 'Quarter', windowAlign: true, windowComplete: true }],
        ['Last year', { windowCount: 1, windowUnit: 'Year', windowAlign: true, windowComplete: true }],
    ] as const)('sets %s as its sliding window', async (label, window) => {
        const onChange = vi.fn();
        const user = userEvent.setup();
        render(<RangePicker
            spec={{ ...spec, dateMode: 'Static', from: '2025-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }}
            onChange={onChange} />);
        await user.click(screen.getByRole('button', { name: 'Range: 2025' }));

        await user.click(screen.getByRole('button', { name: label }));

        expect(onChange).toHaveBeenCalledWith({ dateMode: 'Sliding', from: undefined, to: undefined, ...window });
    });

    it('reads a complete period, once picked, by its name, and marks it rather than the to-date window', async () => {
        const user = userEvent.setup();
        render(<Host start={spec} />);
        await user.click(screen.getByRole('button', { name: 'Range: Last 12 months' }));
        await user.click(screen.getByRole('button', { name: 'Last quarter' }));

        await user.click(screen.getByRole('button', { name: 'Range: Last quarter' }));

        expect(screen.getByRole('button', { name: 'Last quarter' })).toHaveClass('bg-accent-soft');
        expect(screen.getByRole('button', { name: 'Quarter to date' })).not.toHaveClass('bg-accent-soft');
    });

    it('offers no complete periods on Returns, whose series always runs to today', async () => {
        const user = userEvent.setup();
        render(<RangePicker spec={{ ...spec, kind: 'returns' }} onChange={vi.fn()} inception />);
        await user.click(screen.getByRole('button', { name: /^Range: / }));

        // Anchored on the sliding group the Returns picker does show.
        expect(screen.getByRole('button', { name: 'Month to date' })).toBeInTheDocument();
        expect(screen.queryByText('Complete periods')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Last month' })).toBeNull();
    });

    it('a calendar year is a fixed range with an exclusive upper bound', async () => {
        const onChange = vi.fn();
        const user = userEvent.setup();
        render(<RangePicker spec={spec} onChange={onChange} />);
        await user.click(screen.getByRole('button', { name: /last 12 months/i }));

        const year = new Date().getUTCFullYear() - 1;
        await user.click(screen.getByRole('button', { name: String(year) }));

        // Upper bound is the NEXT January, because the API's `to` is
        // exclusive — an inclusive-looking 31 December would silently drop
        // everything posted on the last day of the year.
        expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
            dateMode: 'Static',
            from: `${year}-01-01T00:00:00Z`,
            to: `${year + 1}-01-01T00:00:00Z`,
        }));
    });

    /** The picker over a spec it changes, each patch applied as the view applies it. */
    function Host({ start }: { start: ReportSpec }) {
        const [current, setCurrent] = useState(start);
        return <RangePicker spec={current} onChange={(p) => setCurrent((c) => ({ ...c, ...p }))} />;
    }

    it('reads a calendar year, once picked, by the year it was picked as', async () => {
        const user = userEvent.setup();
        render(<Host start={spec} />);
        await user.click(screen.getByRole('button', { name: 'Range: Last 12 months' }));

        const year = new Date().getUTCFullYear() - 2;
        await user.click(screen.getByRole('button', { name: String(year) }));

        expect(screen.getByRole('button', { name: `Range: ${year}` })).toHaveTextContent(String(year));
    });

    // The To field takes and shows the last day included; the spec stores the day
    // after it, the exclusive bound the API reads.
    describe('the To date', () => {
        async function openCustom(start: ReportSpec, onChange = vi.fn()) {
            const user = userEvent.setup();
            render(<RangePicker spec={start} onChange={onChange} />);
            await user.click(screen.getByRole('button', { name: /^Range: / }));
            await user.click(screen.getByRole('button', { name: 'Custom dates…' }));
            return { user, onChange, to: () => screen.getByLabelText('Range to') };
        }

        it.each([
            ['2025-03-31', '2025-04-01T00:00:00Z'],
            ['2025-12-31', '2026-01-01T00:00:00Z'],
            ['2024-02-28', '2024-02-29T00:00:00Z'],
            ['2024-02-29', '2024-03-01T00:00:00Z'],
            ['2025-02-28', '2025-03-01T00:00:00Z'],
        ])('stores %s, picked, as the bound after it, %s', async (picked, stored) => {
            const { onChange, to } = await openCustom(spec);

            fireEvent.change(to(), { target: { value: picked } });

            expect(onChange).toHaveBeenLastCalledWith({ dateMode: 'Static', to: stored });
        });

        it('shows the last day a stored range includes, and the first day as stored', async () => {
            const { to } = await openCustom({
                ...spec, dateMode: 'Static', from: '2025-01-15T00:00:00Z', to: '2025-04-01T00:00:00Z',
            });

            expect(to()).toHaveValue('2025-03-31');
            expect(screen.getByLabelText('Range from')).toHaveValue('2025-01-15');
        });

        it('shows the day picked when the picker is opened again, and the closed control reads it', async () => {
            const user = userEvent.setup();
            render(<Host start={spec} />);
            await user.click(screen.getByRole('button', { name: 'Range: Last 12 months' }));
            await user.click(screen.getByRole('button', { name: 'Custom dates…' }));
            fireEvent.change(screen.getByLabelText('Range from'), { target: { value: '2025-01-15' } });
            fireEvent.change(screen.getByLabelText('Range to'), { target: { value: '2025-03-31' } });

            await user.keyboard('{Escape}');
            expect(screen.queryByLabelText('Range to')).toBeNull();
            const toggle = screen.getByRole('button', { name: 'Range: 2025-01-15 → 2025-03-31' });
            await user.click(toggle);

            expect(screen.getByLabelText('Range to')).toHaveValue('2025-03-31');
        });

        it('clears the bound when the day is cleared', async () => {
            const { onChange, to } = await openCustom({
                ...spec, dateMode: 'Static', from: '2025-01-15T00:00:00Z', to: '2025-04-01T00:00:00Z',
            });

            fireEvent.change(to(), { target: { value: '' } });

            expect(onChange).toHaveBeenLastCalledWith({ dateMode: 'Static', to: undefined });
        });

        it('stops at the last day with a next day the API reads, and writes nothing past it', async () => {
            const { onChange, to } = await openCustom(spec);
            expect(to()).toHaveAttribute('max', '9999-12-30');

            // Anchored on a day that is written, then the one that has no next day.
            fireEvent.change(to(), { target: { value: '9999-12-30' } });
            expect(onChange).toHaveBeenLastCalledWith({ dateMode: 'Static', to: '9999-12-31T00:00:00Z' });
            fireEvent.change(to(), { target: { value: '9999-12-31' } });

            expect(onChange).toHaveBeenCalledTimes(1);
        });
    });

    // Esc dismisses it (ADR-0023 §L), marked and stopped as a list's is (§F),
    // so a dialog or page around it never acts on the same Esc; and focus goes
    // back to its button however it closes.
    describe('on Escape', () => {
        function renderInside() {
            const parentEscapes: boolean[] = [];
            render(
                <div onKeyDown={(e) => { if (e.key === 'Escape') parentEscapes.push(e.defaultPrevented); }}>
                    <RangePicker spec={spec} onChange={vi.fn()} />
                </div>,
            );
            return {
                parentEscapes,
                toggle: () => screen.getByRole('button', { name: /last 12 months/i }),
                isOpen: () => screen.queryByText('Fixed') !== null,
            };
        }

        it('closes from its button, stopped, and lets the next Escape go on unmarked', async () => {
            const user = userEvent.setup();
            const { parentEscapes, toggle, isOpen } = renderInside();
            await user.click(toggle());
            expect(isOpen()).toBe(true);

            await user.keyboard('{Escape}');

            expect(isOpen()).toBe(false);
            expect(parentEscapes).toEqual([]);
            expect(toggle()).toHaveFocus();

            await user.keyboard('{Escape}');
            expect(parentEscapes).toEqual([false]);
        });

        it('closes from inside, stopped, and gives focus back to its button', async () => {
            const user = userEvent.setup();
            const { parentEscapes, toggle, isOpen } = renderInside();
            await user.click(toggle());
            act(() => screen.getByRole('button', { name: 'Last 3 months' }).focus());

            await user.keyboard('{Escape}');

            expect(isOpen()).toBe(false);
            expect(parentEscapes).toEqual([]);
            expect(toggle()).toHaveFocus();
        });

        it('closes on an Escape pressed with focus on the page', async () => {
            const user = userEvent.setup();
            const { toggle, isOpen } = renderInside();
            await user.click(toggle());
            act(() => (document.activeElement as HTMLElement | null)?.blur());

            await user.keyboard('{Escape}');

            expect(isOpen()).toBe(false);
        });

        it('gives focus back to its button when a range is picked', async () => {
            const user = userEvent.setup();
            const { toggle, isOpen } = renderInside();
            await user.click(toggle());

            await user.click(screen.getByRole('button', { name: 'Last 3 months' }));

            expect(isOpen()).toBe(false);
            expect(toggle()).toHaveFocus();
        });
    });

    // "Custom dates…" gives way to the two date fields. The button that held
    // focus goes with it, so focus goes on to the first date (ADR-0023 §L), and
    // the next Escape is still the popover's.
    describe('Custom dates…', () => {
        it.each([
            { how: 'Enter', press: (user: ReturnType<typeof userEvent.setup>, button: HTMLElement) => {
                act(() => button.focus());
                return user.keyboard('{Enter}');
            } },
            { how: 'a click', press: (user: ReturnType<typeof userEvent.setup>, button: HTMLElement) =>
                user.click(button) },
        ])('moves focus to the first date on $how, and Escape there gives it back to the button', async ({ press }) => {
            const user = userEvent.setup();
            render(<RangePicker spec={spec} onChange={vi.fn()} />);
            const toggle = screen.getByRole('button', { name: /last 12 months/i });
            await user.click(toggle);

            await press(user, screen.getByRole('button', { name: 'Custom dates…' }));

            expect(screen.getByLabelText('Range from')).toHaveFocus();

            await user.keyboard('{Escape}');

            expect(screen.queryByLabelText('Range from')).toBeNull();
            expect(toggle).toHaveFocus();
        });
    });
});

describe('pivot', () => {
    // Nesting comes from parentId; the path only orders. A group's path is its own
    // name unless a test gives it one.
    const cell = (
        groupId: string, groupName: string, parentId: string | null, amount: number,
        groupPath: string[] = [groupName],
    ) => ({ period: null, groupId, groupName, groupPath, parentId, amount, currencyCode: 'USD' });

    it('nests to any depth, not just two levels', () => {
        // A walk that handles only roots and their direct children appends
        // everything deeper at the END with child styling — so unrelated
        // categories appear beneath whichever parent happens to be last.
        const rows = pivot([
            cell('leaf', 'Hotels', 'mid', 10),
            cell('root', 'Personal', null, 100),
            cell('mid', 'Vacation', 'root', 50),
        ]);

        expect(rows.map((r) => [r.name, r.depth])).toEqual([
            ['Personal', 0],
            ['Vacation', 1],
            ['Hotels', 2],
        ]);
    });

    it('treats a row whose parent is absent as top level', () => {
        // Ordering and indentation must agree here: if this function calls it
        // a root while the renderer checks parentId === null and draws it
        // indented, it looks like a child of the row above.
        const rows = pivot([
            cell('a', 'Alpha', null, 1),
            cell('orphan', 'Zeta', 'not-in-result', 2),
        ]);

        expect(rows.find((r) => r.name === 'Zeta')!.depth).toBe(0);
    });

    it('keeps siblings alphabetical within their parent', () => {
        const rows = pivot([
            cell('p', 'Parent', null, 0),
            cell('b', 'Beta', 'p', 1),
            cell('a', 'Alpha', 'p', 1),
        ]);

        expect(rows.map((r) => r.name)).toEqual(['Parent', 'Alpha', 'Beta']);
    });

    it('sorts the top level by the whole path, which is what a top-level subcategory shows', () => {
        // Flat, a subcategory whose parent has no row is at the top level, named
        // "Name B/Name Z". By its own name it would sort after "Name C".
        const rows = pivot([
            cell('c', 'Name C', null, 1),
            cell('z', 'Name Z', 'b', 1, ['Name B', 'Name Z']),
            cell('a', 'Name A', null, 1),
        ]);

        expect(rows.map((r) => r.path.join('/'))).toEqual(['Name A', 'Name B/Name Z', 'Name C']);
    });

    it('never adds a figure with a missing rate as zero, and gives a chart no rows from it', () => {
        const missing = { fromCurrency: 'EUR', toCurrency: 'USD', date: '2026-01-30', reason: 'rate_unavailable' as const };
        const rows = pivot([
            { period: '2026-01', groupId: 'a', groupName: 'Alpha', groupPath: ['Alpha'], parentId: null, currencyCode: 'USD', amount: 10 },
            { period: '2026-02', groupId: 'a', groupName: 'Alpha', groupPath: ['Alpha'], parentId: null, currencyCode: 'USD', amount: null, rateUnavailable: [missing] },
        ]);

        expect(rows[0]!.total).toBeNull();
        expect(rows[0]!.byPeriod.get('2026-01')).toBe(10);
        expect(rows[0]!.byPeriod.get('2026-02')).toBeNull();
        expect(rows[0]!.rateUnavailable).toEqual([missing]);
        expect(chartRowsOf(rows)).toBeNull();
        expect(chartRowsOf(pivot([cell('b', 'Beta', null, 3)]))).toHaveLength(1);
    });

    it('still shows a row caught in a cycle rather than dropping it', () => {
        // A cycle cannot be reached from the root walk. Dropping those rows
        // would leave a report whose total counts money no line accounts for.
        const rows = pivot([
            cell('x', 'Ex', 'y', 5),
            cell('y', 'Why', 'x', 7),
        ]);

        expect(rows).toHaveLength(2);
        expect(rows.every((r) => r.depth === 0 || r.depth === 1)).toBe(true);
    });
});

describe('periodsOf', () => {
    const row = (period: string, amount: number) => ({
        period, groupId: 'g', groupName: 'G', groupPath: ['G'], parentId: null, amount, currencyCode: 'USD',
    });

    it('keeps a month with no activity as a column', () => {
        // An axis taken from the rows gives a quiet month no column at all —
        // the gap reads as "no column" rather than as zero, and the months
        // either side of it then look adjacent when they are not.
        const periods = periodsOf(
            [row('2026-01', 10), row('2026-03', 20)],
            'Month',
            '2026-01-01T00:00:00Z',
            '2026-03-31T00:00:00Z',
        );

        expect(periods).toEqual(['2026-01', '2026-02', '2026-03']);
    });

    it('keeps trailing periods with no activity', () => {
        // "Last 12 months" means twelve columns. A report that quietly shrank
        // to the months that happen to have data would answer a different
        // question from the one its own range states.
        const periods = periodsOf(
            [row('2026-01', 10)],
            'Month',
            '2026-01-01T00:00:00Z',
            '2026-04-30T00:00:00Z',
        );

        expect(periods).toEqual(['2026-01', '2026-02', '2026-03', '2026-04']);
    });

    it('labels quarters and years the way the server does, the end exclusive', () => {
        // A window ending at the first instant of Q3 holds no Q3, as the server's
        // own per-period totals say.
        expect(periodsOf([], 'Quarter', '2026-01-01T00:00:00Z', '2026-07-01T00:00:00Z'))
            .toEqual(['2026-Q1', '2026-Q2']);
        expect(periodsOf([], 'Year', '2024-01-01T00:00:00Z', '2026-01-01T00:00:00Z'))
            .toEqual(['2024', '2025']);
        expect(periodsOf([], 'Month', '2026-01-01T00:00:00Z', '2026-03-12T00:00:00Z'))
            .toEqual(['2026-01', '2026-02', '2026-03']);
    });

    it('falls back to the periods present when the range is open-ended', () => {
        // Nothing says how far an open axis should run, so the data is the
        // only honest source.
        expect(periodsOf([row('2026-05', 1), row('2026-02', 1)], 'Month', null, null))
            .toEqual(['2026-02', '2026-05']);
    });

    it('never drops a period the server labelled', () => {
        // If a boundary is computed one way here and another way there, the
        // figure must still appear rather than vanish from a table whose
        // total already counts it.
        const periods = periodsOf(
            [row('2026-12', 5)],
            'Month',
            '2026-01-01T00:00:00Z',
            '2026-02-01T00:00:00Z',
        );

        expect(periods).toContain('2026-12');
    });

    it('has no axis at all when the spec asked for no time bucket', () => {
        expect(periodsOf([row('2026-01', 1)], 'None', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'))
            .toEqual([]);
    });

    // A walk from the 29th, 30th or 31st stepped a month at a time from that day,
    // and 31 January plus a month is 3 March: February had no column.
    it.each([
        ['2026-01-29T00:00:00Z'], ['2026-01-30T00:00:00Z'], ['2026-01-31T00:00:00Z'], ['2024-01-30T00:00:00Z'],
    ])('gives every month a column for a custom range starting on %s', (from) => {
        const year = from.slice(0, 4);
        expect(periodsOf([], 'Month', from, `${year}-04-15T00:00:00Z`))
            .toEqual([`${year}-01`, `${year}-02`, `${year}-03`, `${year}-04`]);
    });

    it('gives every quarter and year a column for a range starting late in its period', () => {
        expect(periodsOf([], 'Quarter', '2026-03-31T00:00:00Z', '2026-12-01T00:00:00Z'))
            .toEqual(['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4']);
        expect(periodsOf([], 'Year', '2024-02-29T00:00:00Z', '2026-01-02T00:00:00Z'))
            .toEqual(['2024', '2025', '2026']);
        // A day is its own period: a range from the 31st starts on the 31st.
        expect(periodsOf([], 'Day', '2026-01-31T00:00:00Z', '2026-02-02T00:00:00Z'))
            .toEqual(['2026-01-31', '2026-02-01']);
    });
});
