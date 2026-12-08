import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import type { ReportSpec } from '@/types/report';

import { AsOfPicker } from './AsOfPicker';

/**
 * The As of control (ADR-0118 D2): the four presets with the day each means today, then a
 * date of the reader's own, never after today. A preset is kept by name, so a saved
 * report moves with the calendar; a date is kept as the day.
 */

const TODAY = '2026-11-28';
const BALANCES: ReportSpec = {
    kind: 'balances', measure: 'Spending', groupBy: 'Category', bucket: 'Month', dateMode: 'Sliding', asOf: 'Today', grouping: 'Type',
};

function Harness({ initial, onChange }: { initial: ReportSpec; onChange: (patch: Partial<ReportSpec>) => void }) {
    const [spec, setSpec] = useState(initial);
    return (
        <>
            <AsOfPicker
                spec={spec}
                today={TODAY}
                onChange={(patch) => {
                    onChange(patch);
                    setSpec((s) => ({ ...s, ...patch }));
                }}
            />
            <button type="button">Elsewhere</button>
        </>
    );
}

const toggle = () => screen.getByRole('button', { name: /^As of:/ });
const list = () => screen.getByRole('group', { name: 'As of' });

describe('AsOfPicker', () => {
    it('says the as-of on its button: a preset by its name, a fixed day as the day', () => {
        const { unmount } = render(<Harness initial={{ ...BALANCES, asOf: 'EndOfLastMonth' }} onChange={() => {}} />);
        expect(toggle()).toHaveAccessibleName('As of: End of last month');
        expect(toggle()).toHaveTextContent('End of last month');
        unmount();

        render(<Harness initial={{ ...BALANCES, asOf: '2026-06-30' }} onChange={() => {}} />);
        expect(toggle()).toHaveAccessibleName('As of: 2026-06-30');
    });

    it('reads no as-of as Today', () => {
        render(<Harness initial={{ ...BALANCES, asOf: undefined }} onChange={() => {}} />);
        expect(toggle()).toHaveAccessibleName('As of: Today');
    });

    it('lists the presets with the day each means today, marks the one in use, and says how each is kept', async () => {
        const user = userEvent.setup();
        render(<Harness initial={{ ...BALANCES, asOf: 'EndOfLastMonth' }} onChange={() => {}} />);

        await user.click(toggle());

        const options = within(list()).getAllByRole('button').slice(0, 4);
        expect(options.map((o) => o.textContent)).toEqual([
            'Today2026-11-28',
            'End of last month2026-10-31',
            'End of last quarter2026-09-30',
            'End of last year2025-12-31',
        ]);
        expect(within(list()).getByRole('button', { name: /End of last month/ })).toHaveAttribute('aria-current', 'true');
        expect(within(list()).getByRole('button', { name: /^Today/ })).not.toHaveAttribute('aria-current');
        expect(within(list()).getByText('On a date…')).toBeInTheDocument();
        expect(within(list()).getByText('A preset moves with the calendar when the report is saved. A date stays fixed.'))
            .toBeInTheDocument();
    });

    it('keeps a picked preset by its name, closes, and hands focus back to its button', async () => {
        const onChange = vi.fn();
        const user = userEvent.setup();
        render(<Harness initial={BALANCES} onChange={onChange} />);

        await user.click(toggle());
        await user.click(within(list()).getByRole('button', { name: /End of last quarter/ }));

        expect(onChange).toHaveBeenCalledWith({ asOf: 'EndOfLastQuarter' });
        expect(screen.queryByRole('group', { name: 'As of' })).toBeNull();
        expect(toggle()).toHaveFocus();
        expect(toggle()).toHaveAccessibleName('As of: End of last quarter');
    });

    it('keeps a date of the reader\'s own as that day, and offers no day after today', async () => {
        const onChange = vi.fn();
        const user = userEvent.setup();
        render(<Harness initial={BALANCES} onChange={onChange} />);

        await user.click(toggle());
        const field = within(list()).getByLabelText('As of date');
        expect(field).toHaveAttribute('max', TODAY);
        const apply = within(list()).getByRole('button', { name: 'Apply' });
        expect(apply).toBeDisabled();

        // A day after today is no as-of: the server refuses it (no projected balances).
        fireEvent.change(field, { target: { value: '2026-12-01' } });
        expect(apply).toBeDisabled();

        fireEvent.change(field, { target: { value: '2026-06-30' } });
        expect(apply).toBeEnabled();
        await user.click(apply);

        expect(onChange).toHaveBeenCalledWith({ asOf: '2026-06-30' });
        expect(screen.queryByRole('group', { name: 'As of' })).toBeNull();
        expect(toggle()).toHaveAccessibleName('As of: 2026-06-30');
    });

    it('opens on the fixed day it holds, and marks no preset', async () => {
        const user = userEvent.setup();
        render(<Harness initial={{ ...BALANCES, asOf: '2026-06-30' }} onChange={() => {}} />);

        await user.click(toggle());

        expect(within(list()).getByLabelText('As of date')).toHaveValue('2026-06-30');
        for (const b of within(list()).getAllByRole('button').slice(0, 4)) expect(b).not.toHaveAttribute('aria-current');
    });

    it('applies the date on Enter in the field', async () => {
        const onChange = vi.fn();
        const user = userEvent.setup();
        render(<Harness initial={BALANCES} onChange={onChange} />);

        await user.click(toggle());
        const field = within(list()).getByLabelText('As of date');
        fireEvent.change(field, { target: { value: '2025-12-31' } });
        fireEvent.keyDown(field, { key: 'Enter' });

        expect(onChange).toHaveBeenCalledWith({ asOf: '2025-12-31' });
    });

    it('closes on Esc and on a press outside, changing nothing', async () => {
        const onChange = vi.fn();
        const user = userEvent.setup();
        render(<Harness initial={BALANCES} onChange={onChange} />);

        await user.click(toggle());
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('group', { name: 'As of' })).toBeNull();
        expect(toggle()).toHaveFocus();

        await user.click(toggle());
        await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
        expect(screen.queryByRole('group', { name: 'As of' })).toBeNull();
        expect(onChange).not.toHaveBeenCalled();
    });

    it('is not opened while disabled', async () => {
        const user = userEvent.setup();
        render(<AsOfPicker spec={BALANCES} today={TODAY} onChange={() => {}} disabled />);

        expect(toggle()).toBeDisabled();
        await user.click(toggle());
        expect(screen.queryByRole('group', { name: 'As of' })).toBeNull();
    });
});
