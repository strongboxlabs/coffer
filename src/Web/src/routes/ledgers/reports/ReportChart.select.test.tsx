import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ReportChart } from './ReportChart';
import type { ChartRow } from './reportPivot';

// The chart's selection by touch: a press selects a segment, a press on the selected one opens
// it, and nothing hovers. The pointer's own behaviour (ReportChart.test.tsx) is unedited.

function row(name: string, total: number, byPeriod: Record<string, number> = {}): ChartRow {
    return {
        key: name, name, path: [name], groupId: name, parentId: null, depth: 0, currencyCode: 'USD',
        byPeriod: new Map(Object.entries(byPeriod)), total, rateUnavailable: [],
    };
}

const PERIODS = ['2026-01', '2026-02'];
const OVER_TIME = [row('Bills', 30, { '2026-01': 10, '2026-02': 20 }), row('Food', 12, { '2026-01': 5, '2026-02': 7 })];
const RANKING = [row('Bills', 30), row('Food', 12)];

const bars = (c: HTMLElement) =>
    [...c.querySelectorAll('svg rect')].filter((r) => r.getAttribute('width') !== '8');
const dimmed = (c: HTMLElement) => bars(c).filter((r) => (r.getAttribute('class') ?? '').includes('opacity-25'));
const outlined = (c: HTMLElement) => bars(c).filter((r) => /(^| )stroke-accent( |$)/.test(r.getAttribute('class') ?? ''));

function overTime(props: Partial<Parameters<typeof ReportChart>[0]>) {
    return render(
        <ReportChart currency="USD" groupBy="Category" bucketed stack="stacked" periods={PERIODS} rows={OVER_TIME} {...props} />,
    );
}
function ranked(props: Partial<Parameters<typeof ReportChart>[0]>) {
    return render(
        <ReportChart currency="USD" groupBy="Category" bucketed={false} periods={[]} rows={RANKING} {...props} />,
    );
}

describe('selecting a bar over time', () => {
    it('selects on a press, keyed by period and series, and opens only on a press of the selected one', async () => {
        const user = userEvent.setup();
        const onSelect = vi.fn();
        const onDrill = vi.fn();
        const { rerender } = overTime({ onSelect, onDrill, selectedKey: null });
        await user.click(screen.getByRole('button', { name: 'Food · 2026-02 · $7.00' }));
        expect(onSelect).toHaveBeenCalledTimes(1);
        expect(onSelect).toHaveBeenLastCalledWith('2026-02_Food', expect.objectContaining({
            group: { by: 'group', groupId: 'Food' }, period: '2026-02', amount: 7,
        }));
        expect(onDrill).not.toHaveBeenCalled();

        rerender(
            <ReportChart currency="USD" groupBy="Category" bucketed stack="stacked" periods={PERIODS} rows={OVER_TIME}
                onSelect={onSelect} onDrill={onDrill} selectedKey="2026-02_Food" />,
        );
        await user.click(screen.getByRole('button', { name: 'Food · 2026-02 · $7.00' }));
        expect(onDrill).toHaveBeenCalledTimes(1);
        expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({ period: '2026-02', amount: 7 }));
        expect(onSelect).toHaveBeenCalledTimes(1);

        // A press on another bar moves the selection, it does not open.
        await user.click(screen.getByRole('button', { name: 'Bills · 2026-01 · $10.00' }));
        expect(onSelect).toHaveBeenLastCalledWith('2026-01_Bills', expect.objectContaining({ period: '2026-01' }));
        expect(onDrill).toHaveBeenCalledTimes(1);
    });

    it('draws the selected bar outlined and the others at full strength', () => {
        const { container } = overTime({ onSelect: vi.fn(), onDrill: vi.fn(), selectedKey: '2026-01_Bills' });
        expect(outlined(container)).toHaveLength(1);
        // Marked by the outline alone: no segment is faded.
        expect(dimmed(container)).toHaveLength(0);
        for (const bar of bars(container)) expect(bar.getAttribute('class') ?? '').not.toMatch(/opacity/);
    });

    it('steps nothing back while nothing is selected', () => {
        const { container } = overTime({ onSelect: vi.fn(), onDrill: vi.fn(), selectedKey: null });
        expect(outlined(container)).toHaveLength(0);
        expect(dimmed(container)).toHaveLength(0);
    });

    it('says nothing on hover and lights nothing: a touch has no hover to read', async () => {
        const user = userEvent.setup();
        const { container } = overTime({ onSelect: vi.fn(), onDrill: vi.fn(), selectedKey: null });
        await user.hover(screen.getByRole('button', { name: 'Food · 2026-02 · $7.00' }));
        expect(screen.queryByRole('tooltip')).toBeNull();
        expect(dimmed(container)).toHaveLength(0);
        const entry = container.querySelector<HTMLElement>('[data-legend-entry]')!;
        expect(entry).not.toHaveAttribute('tabindex');
    });

    it('selects, and has nothing to open, when only a selection is given', async () => {
        const user = userEvent.setup();
        const onSelect = vi.fn();
        overTime({ onSelect, selectedKey: '2026-02_Food' });
        await user.click(screen.getByRole('button', { name: 'Food · 2026-02 · $7.00' }));
        expect(onSelect).toHaveBeenLastCalledWith('2026-02_Food', expect.anything());
    });

    it('is the pointer\'s chart, unchanged, without a selection', async () => {
        const user = userEvent.setup();
        const onDrill = vi.fn();
        const { container } = overTime({ onDrill });
        await user.hover(screen.getByRole('button', { name: 'Food · 2026-02 · $7.00' }));
        expect(screen.getByRole('tooltip')).toHaveTextContent('Click for transactions');
        // The other series' two bars step back.
        expect(dimmed(container)).toHaveLength(2);
        await user.click(screen.getByRole('button', { name: 'Food · 2026-02 · $7.00' }));
        expect(onDrill).toHaveBeenCalledTimes(1);
    });
});

describe('selecting a ranked row', () => {
    it('selects on a press, keyed by the series, and opens on a press of the selected row', async () => {
        const user = userEvent.setup();
        const onSelect = vi.fn();
        const onDrill = vi.fn();
        const { rerender } = ranked({ onSelect, onDrill, selectedKey: null });
        await user.click(within(screen.getAllByRole('listitem')[1]!).getByRole('button'));
        expect(onSelect).toHaveBeenLastCalledWith('Food', expect.objectContaining({
            group: { by: 'group', groupId: 'Food' }, period: null, amount: 12,
        }));
        expect(onDrill).not.toHaveBeenCalled();

        rerender(
            <ReportChart currency="USD" groupBy="Category" bucketed={false} periods={[]} rows={RANKING}
                onSelect={onSelect} onDrill={onDrill} selectedKey="Food" />,
        );
        await user.click(within(screen.getAllByRole('listitem')[1]!).getByRole('button'));
        expect(onDrill).toHaveBeenCalledTimes(1);
        expect(onDrill).toHaveBeenLastCalledWith(expect.objectContaining({ amount: 12 }));
    });

    it('marks the selected row and no other, and draws no hint on hover', async () => {
        const user = userEvent.setup();
        ranked({ onSelect: vi.fn(), onDrill: vi.fn(), selectedKey: 'Bills' });
        const [bills, food] = screen.getAllByRole('listitem').map((i) => within(i).getByRole('button'));
        expect(bills).toHaveAttribute('aria-pressed', 'true');
        expect(food).toHaveAttribute('aria-pressed', 'false');
        await user.hover(food!);
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('draws a row as two lines, a button at least as tall as a finger, the bar the row\'s width', () => {
        ranked({ onSelect: vi.fn(), onDrill: vi.fn(), selectedKey: null });
        const button = within(screen.getAllByRole('listitem')[0]!).getByRole('button');
        expect(button.className).toContain('min-h-control-44px');
        const name = button.querySelector('[data-ranked-name]')!;
        const track = button.querySelector('[data-ranked-track]')!;
        expect(name.parentElement).not.toBe(track.parentElement);
        expect(track.className).toContain('w-full');
    });

    it('keeps the pointer\'s one-line row without a selection', () => {
        ranked({ onDrill: vi.fn() });
        const button = within(screen.getAllByRole('listitem')[0]!).getByRole('button');
        expect(button.className).not.toContain('min-h-control-44px');
        expect(button.querySelector('[data-ranked-name]')!.parentElement).toBe(button);
        expect(button).not.toHaveAttribute('aria-pressed');
    });
});

describe('the key under a touch chart', () => {
    it('is plain rows with the Total inline by default', () => {
        const { container } = overTime({ onSelect: vi.fn(), selectedKey: null, total: 42 });
        const entry = container.querySelector<HTMLElement>('[data-legend-entry]')!;
        expect(entry.className).not.toContain('border-b');
        expect(container.querySelector<HTMLElement>('[data-legend-total]')!.className).not.toContain('border-b');
    });

    it('is ruled rows when asked: 36px each with a rule under it, the Total the first, none under the last', () => {
        const { container } = overTime({ onSelect: vi.fn(), selectedKey: null, legendRuled: true, total: 42 });
        const entries = [...container.querySelectorAll<HTMLElement>('[data-legend-entry]')];
        expect(entries.length).toBeGreaterThan(1);
        for (const e of entries) {
            expect(e.className).toContain('min-h-fixed-36px');
            expect(e.className).toContain('border-b');
        }
        const total = container.querySelector<HTMLElement>('[data-legend-total]')!;
        expect(total).toHaveTextContent('Total');
        expect(total.className).toContain('min-h-fixed-36px');
        expect(total.className).toContain('border-b');
        expect(total.className).toContain('font-semibold');
        expect(entries[0]!.parentElement!.className).toContain('[&>*:last-child]:border-b-0');
    });

    it('draws the pointer\'s key unchanged whatever legendRuled says', () => {
        const { container } = overTime({ legendRuled: true, total: 42 });
        expect(container.querySelector<HTMLElement>('[data-legend-total]')!.className).not.toContain('border-b');
        const entry = container.querySelector<HTMLElement>('[data-legend-entry]')!;
        expect(entry.className).not.toContain('border-b');
    });
});
