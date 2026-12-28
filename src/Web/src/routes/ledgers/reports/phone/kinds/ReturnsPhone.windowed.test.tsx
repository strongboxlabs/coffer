import { createElement, useState, type ComponentType, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';

import { formatCurrency } from '@/lib/money';
import type { ReturnsSeries } from '@/types/report';

import { ReportScrollerProvider } from '../reportScroller';
import { ReturnsTable } from '../../ReturnsTable';
import { formatIndex } from '../../returnsModel';
import { returnsResultOf, seriesOf } from '../../returnsTestFixtures';
import { figuresOf, MATRIX } from './boundaryKindFixtures';
import { installKindHarness, renderKind } from './investmentTestKit';
import { ReturnsPhone } from './ReturnsPhone';

/**
 * The Returns table on a phone is windowed (ADR-0135 D2): a long series since inception draws the rows in view and
 * a margin beyond them, not every period end. jsdom cannot lay a list out, so the library is replaced here by a
 * stand-in that windows by the scroll position of the container it is given, over the rows it is given:
 * that holds what the table is responsible for (every row handed over in order, against the report page's own
 * scroller, drawn by the table's own cells). That the library itself windows is held in
 * `ReturnsPhone.windowed.real.test.tsx`. Every name and figure is invented.
 */

const ROW_PX = 44;
const WINDOW_ROWS = 30;

const seen = vi.hoisted(() => ({ data: [] as unknown[], scroller: null as HTMLElement | null }));

vi.mock('react-virtuoso', async () => {
    const { createElement: h, useEffect: effect, useState: state } = await import('react');
    type Row = unknown;
    interface Props {
        data: readonly Row[];
        customScrollParent: HTMLElement;
        computeItemKey: (index: number, row: Row) => string;
        itemContent: (index: number, row: Row) => ReactNode;
        fixedHeaderContent: () => ReactNode;
        components: {
            Table: ComponentType<Record<string, unknown>>;
            TableRow: ComponentType<Record<string, unknown>>;
        };
    }
    const TableVirtuoso = (props: Props) => {
        const { data, customScrollParent: parent, components: { Table, TableRow } } = props;
        seen.data = [...data];
        seen.scroller = parent;
        const [top, setTop] = state(0);
        effect(() => {
            const onScroll = () => setTop(parent.scrollTop);
            parent.addEventListener('scroll', onScroll);
            return () => parent.removeEventListener('scroll', onScroll);
        }, [parent]);
        const first = Math.max(0, Math.floor(top / ROW_PX) - 5);
        const rows = data.slice(first, first + WINDOW_ROWS);
        return h(
            Table,
            { 'data-testid': 'windowed-table' },
            h('thead', null, props.fixedHeaderContent()),
            h('tbody', null, rows.map((row, i) => h(
                TableRow,
                { key: props.computeItemKey(first + i, row), 'data-index': first + i, item: row },
                props.itemContent(first + i, row),
            ))),
        );
    };
    return { Virtuoso: () => null, TableVirtuoso };
});

installKindHarness();

/** A series of `count` period ends, a day apart from 2020-01-01, each with its own index so no two rows read alike. */
function long(scope: 'ledger' | 'account', name: string | null, id: string | null, currency: string, count: number): ReturnsSeries {
    const base = seriesOf(scope, name, id, currency, [{ index: 100, gain: 0 }]);
    const points = Array.from({ length: count }, (_, i) => ({
        ...base.points[0]!,
        periodEnd: `${new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)}T00:00:00Z`,
        index: 100 + i / 8,
        gain: 10 + i,
        periodReturn: 0.001,
        coveredDays: i + 1,
    }));
    return { ...base, points };
}
const dateOf = (i: number) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);

/** The scroller of the report page: the one element that is `overflow-y-auto` in the frame. */
const pageScroller = () => document.querySelector<HTMLElement>('.overflow-y-auto')!;
const bodyRows = () => Array.from(screen.getByRole('table').querySelectorAll('tbody tr'));
const dataRows = () => bodyRows().filter((r) => !r.hasAttribute('data-series-heading'));

function open(series: ReturnsSeries[]) {
    return renderKind(ReturnsPhone, 'kind=returns&view=table', (stub) => {
        stub.on('GET', /\/reports\/returns-series$/, returnsResultOf(series));
    });
}

describe('the Returns table on a phone, windowed over the report page', () => {
    it('hands every period end of a long series to the library and draws far fewer, from the first', async () => {
        open([long('ledger', null, null, 'USD', 700)]);

        await screen.findByRole('table');
        expect(seen.data).toHaveLength(700);
        expect(dataRows().length).toBeLessThan(100);
        expect(dataRows().length).toBeGreaterThan(0);
        expect(screen.getByText(dateOf(0))).toBeInTheDocument();
        expect(screen.queryByText(dateOf(699))).toBeNull();
    });

    it('windows against the report page\'s own scroller, so the rows scroll with the page', async () => {
        open([long('ledger', null, null, 'USD', 700)]);

        await screen.findByRole('table');
        expect(seen.scroller).toBe(pageScroller());
    });

    it('reaches the last period end by scrolling the page, and lets the first go', async () => {
        open([long('ledger', null, null, 'USD', 700)]);
        await screen.findByRole('table');
        const scroller = pageScroller();

        Object.defineProperty(scroller, 'scrollTop', { configurable: true, writable: true, value: 699 * ROW_PX });
        await act(async () => { scroller.dispatchEvent(new Event('scroll')); });

        expect(await screen.findByText(dateOf(699))).toBeInTheDocument();
        expect(screen.queryByText(dateOf(0))).toBeNull();
        expect(dataRows().length).toBeLessThan(100);
    });

    it('keeps the Period end column held, and the header row\'s cells sticky, while the rows are windowed', async () => {
        open([long('ledger', null, null, 'USD', 700)]);
        const table = await screen.findByRole('table');

        const head = table.querySelector('thead tr')!;
        expect(head).toHaveClass('h-control-44px');
        expect(head.querySelector('th')!.className).toContain('left-0');
        expect(head.querySelector('th')!.className).toContain('sticky');
        const first = dataRows()[0]!;
        expect(first).toHaveClass('h-control-30px');
        expect(first).not.toHaveClass('h-control-44px');
        expect(first.querySelector('th')!.className).toContain('sticky');
        expect(first.querySelector('th')!.className).toContain('left-0');
    });

    it('draws the held Period end cell on the table\'s own ground, not on a tint', async () => {
        open([long('ledger', null, null, 'USD', 700)]);
        await screen.findByRole('table');

        const cell = dataRows()[0]!.querySelector('th')!;
        expect(cell).toHaveClass('bg-surface');
        expect(cell).not.toHaveClass('bg-surface-muted');
    });

    it('draws the figures through the same cells as the table drawn alone', async () => {
        const series = long('ledger', null, null, 'USD', 40);
        open([series]);
        await screen.findByRole('table');
        const windowed = dataRows().slice(0, 5).map((r) => Array.from((r as HTMLTableRowElement).cells).map((c) => c.textContent));

        const alone = render(<ReturnsTable series={[series]} sinceInception touch scrollClassName="" label="Returns" />);
        const plain = Array.from(alone.container.querySelectorAll('tbody tr')).slice(0, 5)
            .map((r) => Array.from((r as HTMLTableRowElement).cells).map((c) => c.textContent));

        expect(windowed).toEqual(plain);
        expect(windowed[1]![1]).toBe(formatIndex(100 + 1 / 8));
    });

    it('windows several series as one run: each series\' heading row, then its period ends', async () => {
        open([long('ledger', null, null, 'USD', 300), long('account', 'Brokerage A', 'acct-a', 'USD', 300), long('account', 'Brokerage B', 'acct-b', 'EUR', 300)]);

        await screen.findByRole('table');
        expect(seen.data).toHaveLength(903);
        const rows = bodyRows();
        expect(rows[0]).toHaveAttribute('data-series-heading');
        expect(within(rows[0] as HTMLElement).getByText('All accounts (ledger)')).toBeInTheDocument();
        expect(rows[1]).not.toHaveAttribute('data-series-heading');
        expect(rows.length).toBeLessThan(100);
    });

    it('says which series a period end belongs to in the row itself, as its heading row may be out of the window', async () => {
        open([long('ledger', null, null, 'USD', 300), long('account', 'Brokerage A', 'acct-a', 'USD', 300)]);

        await screen.findByRole('table');
        const row = dataRows()[0]!;
        // The heading names its row only: one body holds every series, so it is no row group.
        expect(bodyRows()[0]!.querySelector('th')).toHaveAttribute('scope', 'row');
        expect(row.querySelector('th')).toHaveTextContent(`${dateOf(0)}, All accounts (ledger)`);
    });

    it('says nothing of the series in a single series\' rows, which have no heading to say it', async () => {
        open([long('ledger', null, null, 'USD', 300)]);

        await screen.findByRole('table');
        expect(bodyRows().some((r) => r.hasAttribute('data-series-heading'))).toBe(false);
        expect(dataRows()[0]!.querySelector('th')).toHaveTextContent(new RegExp(`^${dateOf(0)}$`));
    });
});

describe('the Returns table beside the report page\'s scroller', () => {
    const one = long('ledger', null, null, 'USD', 700);

    it('draws every row, in a body per series, when it is drawn alone: no frame, no window', () => {
        const alone = render(<ReturnsTable series={[one]} sinceInception touch scrollClassName="" label="Returns" />);

        expect(alone.container.querySelector('[data-testid="windowed-table"]')).toBeNull();
        expect(alone.container.querySelectorAll('tbody tr')).toHaveLength(700);
    });

    it('draws the header and waits for the rows while the frame\'s scroller does not exist yet', () => {
        const waiting = render(
            <ReportScrollerProvider value={null}>
                <ReturnsTable series={[one]} sinceInception touch scrollClassName="" label="Returns" />
            </ReportScrollerProvider>,
        );

        expect(within(waiting.container).getByRole('columnheader', { name: 'Period end' })).toBeInTheDocument();
        expect(waiting.container.querySelectorAll('tbody tr')).toHaveLength(0);
    });

    it('draws the rows once the scroller is created', () => {
        function Frame({ children }: { children: ReactNode }) {
            const [scroller, setScroller] = useState<HTMLElement | null>(null);
            return createElement('div', { ref: setScroller },
                createElement(ReportScrollerProvider, { value: scroller }, children));
        }
        const framed = render(
            <Frame><ReturnsTable series={[one]} sinceInception touch scrollClassName="" label="Returns" /></Frame>,
        );

        expect(framed.container.querySelector('[data-testid="windowed-table"]')).not.toBeNull();
        expect(framed.container.querySelectorAll('tbody tr').length).toBeGreaterThan(0);
        expect(framed.container.querySelectorAll('tbody tr').length).toBeLessThan(100);
    });
});

/** The boundary matrix (engineering standards 5.2.1): the windowed table prints each figure as the desktop does. */
describe('the windowed Returns table over the boundary matrix', () => {
    const seriesFor = (gain: number, code: string): ReturnsSeries => seriesOf('account', 'Brokerage A', 'acct-a', code, [
        { index: 100, gain: 0 },
        { index: 112.3456, gain },
    ]);
    const lastRowCells = (container: HTMLElement) => {
        const rows = container.querySelectorAll('tbody tr');
        return Array.from((rows[rows.length - 1] as HTMLTableRowElement).cells).map((c) => c.textContent);
    };

    it.each(MATRIX)('prints the gain on $position.name in $code as the figure says, and as the desktop prints it', ({ position, code }) => {
        const f = figuresOf(position);
        const scroller = document.createElement('div');
        document.body.appendChild(scroller);
        const windowed = render(
            <ReportScrollerProvider value={scroller}>
                <ReturnsTable series={[seriesFor(f.gain, code)]} sinceInception={false} touch scrollClassName="" label="Returns" />
            </ReportScrollerProvider>,
        );
        expect(windowed.container.querySelector('[data-testid="windowed-table"]')).not.toBeNull();
        const phone = lastRowCells(windowed.container);
        expect(phone[4]).toBe(formatCurrency(f.gain, code));
        expect(phone[1]).toBe(formatIndex(112.3456));
        windowed.unmount();
        scroller.remove();

        const desktop = render(<ReturnsTable series={[seriesFor(f.gain, code)]} sinceInception={false} scrollClassName="" />);
        expect(lastRowCells(desktop.container)).toEqual(phone);
    });
});

/**
 * The header row of the windowed table stays on screen while the rows pass under it (ADR-0135 D2). The sticky
 * cells of the table's own header stick to the sideways scroller, which never scrolls down, so a header that
 * relied on them alone would scroll off with the first rows; the table draws a held copy at the top of the
 * page's scroller while its own header is above that top. jsdom has no layout, so the rectangles the
 * decision reads are given here, and that the strip is at the frame's top in a real render is a measurement
 * taken in the preview.
 */
describe('the Returns table\'s held header row', () => {
    const rects = { scrollerTop: 57, headTop: 163, boxBottom: 40000 };
    beforeEach(() => { Object.assign(rects, { scrollerTop: 57, headTop: 163, boxBottom: 40000 }); });
    const HEAD_PX = 44;
    const COL_PX = 96;

    const rect = (top: number, height: number, width = 300): DOMRect => ({
        top, bottom: top + height, height, left: 0, right: width, width, x: 0, y: top, toJSON: () => ({}),
    });
    function lay(table: HTMLElement) {
        const scroller = pageScroller();
        const box = table.closest('.rounded')!.parentElement!;
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
            if (this === scroller) return rect(rects.scrollerTop, 858);
            if (this === box) return rect(rects.boxBottom - 40000, 40000);
            if (this.tagName === 'THEAD') return rect(rects.headTop, HEAD_PX);
            if (this.tagName === 'TH' && this.closest('thead') !== null) return rect(rects.headTop, HEAD_PX, COL_PX);
            return rect(0, 0, 0);
        });
    }
    const strip = () => document.querySelector<HTMLElement>('[data-held-header]');
    const scrollPage = async () => { await act(async () => { pageScroller().dispatchEvent(new Event('scroll')); }); };

    it('draws no copy while the table\'s own header row is on screen', async () => {
        open([long('ledger', null, null, 'USD', 700)]);
        lay(await screen.findByRole('table'));

        await scrollPage();
        expect(strip()).toBeNull();
    });

    it('draws a held copy at the top of the page once the table\'s header row has scrolled above it', async () => {
        open([long('ledger', null, null, 'USD', 700)]);
        lay(await screen.findByRole('table'));

        rects.headTop = -11837;
        rects.boxBottom = 25000;
        await scrollPage();

        const held = strip()!;
        expect(held).not.toBeNull();
        expect(within(held).getByText('Period end')).toBeInTheDocument();
        expect(within(held).getByText('Money-weighted, 12 mo')).toBeInTheDocument();
        expect(held).toHaveAttribute('aria-hidden', 'true');
        expect(held).toHaveClass('pointer-events-none');
        // The copy's columns are the table's own header cells' widths.
        const cols = Array.from(held.querySelectorAll('col'));
        expect(cols).toHaveLength(7);
        expect(cols.every((c) => (c as HTMLElement).style.width === `${COL_PX}px`)).toBe(true);
        // What is read is the table's own header row, once.
        expect(screen.getAllByRole('columnheader', { name: 'Period end' })).toHaveLength(1);
    });

    it('takes its copy away when the table\'s header row is back on screen', async () => {
        open([long('ledger', null, null, 'USD', 700)]);
        lay(await screen.findByRole('table'));
        rects.headTop = -11837;
        rects.boxBottom = 25000;
        await scrollPage();
        expect(strip()).not.toBeNull();

        rects.headTop = 163;
        await scrollPage();

        expect(strip()).toBeNull();
    });

    it('leaves with the table: no copy once the table\'s end has passed the top of the page', async () => {
        open([long('ledger', null, null, 'USD', 700)]);
        lay(await screen.findByRole('table'));

        rects.headTop = -36000;
        rects.boxBottom = rects.scrollerTop + HEAD_PX - 1;
        await scrollPage();

        expect(strip()).toBeNull();
    });

    it('follows the table\'s sideways scroll with its first cell held at the left', async () => {
        open([long('ledger', null, null, 'USD', 700)]);
        const table = await screen.findByRole('table');
        lay(table);
        rects.headTop = -500;
        rects.boxBottom = 25000;
        await scrollPage();
        const sideways = table.closest('.overflow-x-auto')!;
        const held = strip()!;
        expect(held.querySelector('th')!.className).toContain('sticky');
        expect(held.querySelector('th')!.className).toContain('left-0');

        Object.defineProperty(sideways, 'scrollLeft', { configurable: true, writable: true, value: 120 });
        await act(async () => { sideways.dispatchEvent(new Event('scroll')); });

        expect(held.scrollLeft).toBe(120);
    });
});
