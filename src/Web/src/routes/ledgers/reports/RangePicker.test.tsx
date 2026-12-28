import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ReportSpec } from '@/types/report';

import { RangePicker } from './RangePicker';

// The Range control's custom dates (ADR-0104 D5): a date typed after a complete-period
// preset makes the range fixed, and a fixed range has no complete periods, so the
// patch takes the flag away rather than leaving it for a save to store.

/** "Last month": a sliding, aligned window of one whole month before this one. */
const LAST_MONTH: ReportSpec = {
    measure: 'Spending', groupBy: 'Category', bucket: 'Month',
    dateMode: 'Sliding', windowCount: 1, windowUnit: 'Month', windowAlign: true, windowComplete: true,
};

/** The patch's own keys, so a key set to nothing is told from one left out. */
const keysOf = (patch: unknown) => Object.keys(patch as object);

async function openCustomDates(onChange: (patch: Partial<ReportSpec>) => void) {
    const user = userEvent.setup();
    render(<RangePicker spec={LAST_MONTH} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Range: Last month' }));
    await user.click(screen.getByRole('button', { name: 'Custom dates…' }));
}

describe('custom dates after a complete-period preset', () => {
    it('take complete periods away with a From date', async () => {
        const onChange = vi.fn();
        await openCustomDates(onChange);

        fireEvent.change(screen.getByLabelText('Range from'), { target: { value: '2026-01-01' } });

        const patch = onChange.mock.lastCall![0] as Partial<ReportSpec>;
        expect(patch).toMatchObject({ dateMode: 'Static', from: '2026-01-01T00:00:00Z' });
        expect(keysOf(patch)).toContain('windowComplete');
        expect(patch.windowComplete).toBeUndefined();
    });

    it('take complete periods away with a To date, and with a To date cleared', async () => {
        const onChange = vi.fn();
        await openCustomDates(onChange);
        const to = screen.getByLabelText('Range to');

        fireEvent.change(to, { target: { value: '2026-03-31' } });
        const picked = onChange.mock.lastCall![0] as Partial<ReportSpec>;
        expect(picked).toMatchObject({ dateMode: 'Static', to: '2026-04-01T00:00:00Z' });
        expect(keysOf(picked)).toContain('windowComplete');
        expect(picked.windowComplete).toBeUndefined();

        fireEvent.change(to, { target: { value: '' } });
        const cleared = onChange.mock.lastCall![0] as Partial<ReportSpec>;
        expect(cleared).toMatchObject({ dateMode: 'Static', to: undefined });
        expect(keysOf(cleared)).toContain('windowComplete');
        expect(cleared.windowComplete).toBeUndefined();
    });
});

// The Fixed years are the whole calendar years before the one it is where the person is,
// the year the reports' own "today" is in, not the UTC year.
describe('the Fixed years', () => {
    const zone = process.env.TZ;
    afterEach(() => {
        vi.useRealTimers();
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
    });

    // An instant on either side of New Year's Eve between UTC and the zone: still the old
    // year west of UTC, already the new one east of it.
    it.each([
        ['America/Los_Angeles', '2027-01-01T03:28:00Z', ['2025', '2024', '2023']],
        ['Pacific/Auckland', '2026-12-31T23:30:00Z', ['2026', '2025', '2024']],
    ])('count back from the local year, in %s', async (zoneName, instant, years) => {
        process.env.TZ = zoneName;
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(instant));

        const user = userEvent.setup();
        render(<RangePicker spec={LAST_MONTH} onChange={vi.fn()} />);
        await user.click(screen.getByRole('button', { name: 'Range: Last month' }));

        const fixed = screen.getByText('Fixed').parentElement!;
        const shown = within(fixed).getAllByRole('listitem').map((li) => li.textContent);
        expect(shown).toEqual(years);
    });
});

// The kinds that open at inception (Returns, Holdings performance): no dates is "Since
// inception", and a complete period is no choice, as the chain has no whole-period reading.
describe('a kind that opens at inception', () => {
    const NO_DATES: ReportSpec = {
        measure: 'Net', groupBy: 'Account', bucket: 'Month', dateMode: 'Static', kind: 'holdings-performance',
    };

    it.each(['returns', 'holdings-performance'] as const)('names %s with no dates "Since inception" and offers no complete periods', async (kind) => {
        const user = userEvent.setup();
        render(<RangePicker spec={{ ...NO_DATES, kind }} onChange={vi.fn()} inception />);
        await user.click(screen.getByRole('button', { name: 'Range: Since inception' }));
        expect(screen.queryByText(/Complete periods/i)).toBeNull();
    });
});
