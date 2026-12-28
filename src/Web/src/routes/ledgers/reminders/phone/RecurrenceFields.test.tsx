import { useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
    FieldSizeContext, FieldTextContext, PHONE_FIELD, PHONE_FIELD_TEXT,
} from '@/components/ui/fieldSize';

import {
    SHORT_MONTH_HINT, defaultSchedule, schedulePreview, type ScheduleValue,
} from '../useRecurrenceModel';
import { RecurrenceFields } from './RecurrenceFields';

/**
 * The phone's Schedule fields over the shared model (`useRecurrenceModel`): every control, at touch
 * size, writes what the desktop builder writes, because the edits are the model's own. A harness
 * owns the value, as the editor hook does, and the last value it held is read back for the
 * assertions. Dates are synthetic (Dec 24, 2026 is a Thursday).
 */

const START = '2026-12-24';

/** The value the harness last held, read back by the assertions (set after each render, not in it). */
const held: { value: ScheduleValue | null } = { value: null };
const latest = () => held.value!;

function Harness({
    initial, pending = false, estimateEligible = false, transfer = null,
}: {
    initial: ScheduleValue;
    pending?: boolean;
    estimateEligible?: boolean;
    transfer?: React.ComponentProps<typeof RecurrenceFields>['transferAcrossCurrencies'];
}) {
    const [value, setValue] = useState(initial);
    useEffect(() => { held.value = value; });
    return (
        <FieldSizeContext.Provider value={PHONE_FIELD}>
            <FieldTextContext.Provider value={PHONE_FIELD_TEXT}>
                <RecurrenceFields
                    value={value}
                    onChange={setValue}
                    pending={pending}
                    estimateEligible={estimateEligible}
                    transferAcrossCurrencies={transfer}
                />
            </FieldTextContext.Provider>
        </FieldSizeContext.Provider>
    );
}

const frequency = () => screen.getByRole('group', { name: 'Frequency' });
/** The preview line: its dates sit in their own spans, so it is found by its whole text, not a text node. */
const previewLine = () => screen.getByText((_, el) => el?.tagName === 'P' && / · from \d{4}-\d{2}-\d{2}/.test(el.textContent ?? ''));
const choose = (name: string) => userEvent.click(within(frequency()).getByRole('button', { name }));

describe('Frequency and Every', () => {
    it('is a touch segmented control of the four frequencies, Monthly the default, each 44 px tall', () => {
        render(<Harness initial={defaultSchedule(START)} />);

        const buttons = within(frequency()).getAllByRole('button');
        expect(buttons.map((b) => b.textContent)).toEqual(['Daily', 'Weekly', 'Monthly', 'Yearly']);
        expect(within(frequency()).getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
        for (const b of buttons) expect(b).toHaveClass('h-control-44px');
        // The select the desktop draws is not drawn.
        expect(screen.queryByRole('combobox', { name: 'Frequency' })).not.toBeInTheDocument();
    });

    it('Every takes a whole number from 1 and names its unit, plural from 2', () => {
        render(<Harness initial={defaultSchedule(START)} />);

        expect(screen.getByText('month')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Interval'), { target: { value: '3' } });
        expect(latest().recurrence.interval).toBe(3);
        expect(screen.getByText('months')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Interval'), { target: { value: '0' } });
        expect(latest().recurrence.interval).toBe(1);
    });
});

describe('Weekly', () => {
    it('seeds the start date\'s weekday, and draws seven 44 px toggles in one row', async () => {
        render(<Harness initial={defaultSchedule(START)} />);
        expect(screen.queryByRole('group', { name: 'Weekdays' })).not.toBeInTheDocument();

        await choose('Weekly');

        const days = screen.getByRole('group', { name: 'Weekdays' });
        const toggles = within(days).getAllByRole('button');
        expect(toggles).toHaveLength(7);
        for (const t of toggles) expect(t).toHaveClass('size-control-44px');
        // Dec 24, 2026 is a Thursday: only it is pressed.
        expect(latest().recurrence.weekdays).toEqual(['TH']);
        expect(toggles.filter((t) => t.getAttribute('aria-pressed') === 'true').map((t) => t.getAttribute('aria-label')))
            .toEqual(['TH']);
        // The row gives up its gaps, never a toggle's size.
        expect(days).toHaveClass('flex', 'justify-between');
    });

    it('toggles days on and off in week order, and keeps at least one pressed', async () => {
        render(<Harness initial={defaultSchedule(START)} />);
        await choose('Weekly');

        await userEvent.click(screen.getByRole('button', { name: 'MO' }));
        await userEvent.click(screen.getByRole('button', { name: 'FR' }));
        expect(latest().recurrence.weekdays).toEqual(['MO', 'TH', 'FR']);

        await userEvent.click(screen.getByRole('button', { name: 'TH' }));
        await userEvent.click(screen.getByRole('button', { name: 'MO' }));
        // FR is the last one: pressing it again does nothing.
        await userEvent.click(screen.getByRole('button', { name: 'FR' }));
        expect(latest().recurrence.weekdays).toEqual(['FR']);
        expect(screen.getByRole('button', { name: 'FR' })).toHaveAttribute('aria-pressed', 'true');
    });
});

describe('Monthly', () => {
    it('has the day of the month and Last day, and no day toggles', () => {
        render(<Harness initial={defaultSchedule(START)} />);

        expect((screen.getByLabelText('Day of month') as HTMLInputElement).value).toBe('24');
        expect(screen.getByRole('checkbox', { name: 'Last day' })).not.toBeChecked();
        expect(screen.queryByRole('group', { name: 'Weekdays' })).not.toBeInTheDocument();
    });

    it('shows the short-month hint only from the 29th, at the 13 px note size', () => {
        render(<Harness initial={defaultSchedule('2026-12-28')} />);
        expect(screen.queryByText(SHORT_MONTH_HINT)).not.toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Day of month'), { target: { value: '31' } });
        const hint = screen.getByText(SHORT_MONTH_HINT);
        expect(hint).toHaveClass('text-[0.8125rem]');
        expect(latest().recurrence.monthDay).toBe(31);
    });

    it('clamps the day to 1-31, and Last day sets the last day, switches the day field off and back', async () => {
        render(<Harness initial={defaultSchedule(START)} />);

        fireEvent.change(screen.getByLabelText('Day of month'), { target: { value: '45' } });
        expect(latest().recurrence.monthDay).toBe(31);

        await userEvent.click(screen.getByRole('checkbox', { name: 'Last day' }));
        expect(latest().recurrence.monthDay).toBe('last');
        expect(screen.getByLabelText('Day of month')).toBeDisabled();
        expect(screen.queryByText(SHORT_MONTH_HINT)).not.toBeInTheDocument();
        expect(screen.getByText(/Monthly on the last day/)).toBeInTheDocument();

        await userEvent.click(screen.getByRole('checkbox', { name: 'Last day' }));
        expect(latest().recurrence.monthDay).toBe(24);
        expect(screen.getByLabelText('Day of month')).toBeEnabled();
    });
});

describe('Start date and Ends', () => {
    it('writes the start date typed', () => {
        render(<Harness initial={defaultSchedule(START)} />);

        fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2027-02-03' } });

        expect(latest().startDate).toBe('2027-02-03');
    });

    it('Ends: Never by default; On seeds an end a year out, Never clears it, a typed date is kept', async () => {
        render(<Harness initial={defaultSchedule(START)} />);
        expect(screen.getByRole('radio', { name: 'Never' })).toBeChecked();

        await userEvent.click(screen.getByRole('radio', { name: 'On' }));
        expect(latest().endDate).toBe('2027-12-24');
        expect((screen.getByLabelText('End date') as HTMLInputElement).value).toBe('2027-12-24');

        fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2028-01-31' } });
        expect(latest().endDate).toBe('2028-01-31');

        await userEvent.click(screen.getByRole('radio', { name: 'Never' }));
        expect(latest().endDate).toBeNull();
    });

    it('draws each radio in a row of the touch height, its label the target', () => {
        render(<Harness initial={defaultSchedule(START)} estimateEligible />);

        for (const name of ['Never', 'On', 'As entered', 'Estimate from history', 'Manual approval', 'Auto-post']) {
            expect(screen.getByRole('radio', { name }).closest('label')).toHaveClass('min-h-control-44px');
        }
    });
});

describe('Amount', () => {
    it('is drawn only for a series that can estimate', () => {
        render(<Harness initial={defaultSchedule(START)} />);

        expect(screen.getByRole('radio', { name: 'Auto-post' })).toBeInTheDocument();
        expect(screen.queryByRole('radio', { name: 'Estimate from history' })).not.toBeInTheDocument();
    });

    it('As entered by default; Estimate seeds 3, the count clamps 1-24, back to As entered clears it', async () => {
        render(<Harness initial={defaultSchedule(START)} estimateEligible />);
        expect(screen.getByRole('radio', { name: 'As entered' })).toBeChecked();
        expect(screen.queryByLabelText('Occurrences to average')).not.toBeInTheDocument();

        await userEvent.click(screen.getByRole('radio', { name: 'Estimate from history' }));
        expect(latest().estimateSampleCount).toBe(3);
        expect(screen.getByText('average of the last')).toBeInTheDocument();
        expect(screen.getByText(/Until this reminder has posted at least once, the amount entered below is used\./))
            .toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Occurrences to average'), { target: { value: '99' } });
        expect(latest().estimateSampleCount).toBe(24);
        fireEvent.change(screen.getByLabelText('Occurrences to average'), { target: { value: '0' } });
        expect(latest().estimateSampleCount).toBe(1);
        fireEvent.change(screen.getByLabelText('Occurrences to average'), { target: { value: '6' } });
        expect(latest().estimateSampleCount).toBe(6);

        await userEvent.click(screen.getByRole('radio', { name: 'As entered' }));
        expect(latest().estimateSampleCount).toBeNull();
    });

    it.each([
        ['received', 'The amount received in Savings A'],
        ['sent', 'The amount sent from Savings A'],
    ] as const)('says where an estimate\'s other side comes from on a transfer across currencies (%s)', async (direction, lead) => {
        render(<Harness
            initial={{ ...defaultSchedule(START), estimateSampleCount: 3 }}
            estimateEligible
            transfer={{ accountName: 'Savings A', fromCurrency: 'USD', toCurrency: 'EUR', direction }}
        />);

        const line = screen.getByText(new RegExp(`^${lead} is set from the stored USD to EUR rate on each due date\\.`));
        expect(line.textContent).toContain('With no stored rate for that date, the occurrence is not posted until you enter that amount.');
        expect(screen.getByRole('radio', { name: 'Estimate from history' })).toHaveAccessibleDescription(line.textContent!);

        // Not while the amount is as entered.
        await userEvent.click(screen.getByRole('radio', { name: 'As entered' }));
        expect(screen.queryByText(/is set from the stored/)).not.toBeInTheDocument();
    });
});

describe('Posting', () => {
    it('Manual approval by default; Auto-post seeds 0 days, the days are a whole number from 0', async () => {
        render(<Harness initial={defaultSchedule(START)} />);
        expect(screen.getByRole('radio', { name: 'Manual approval' })).toBeChecked();
        expect(screen.queryByLabelText('Days before due')).not.toBeInTheDocument();

        await userEvent.click(screen.getByRole('radio', { name: 'Auto-post' }));
        expect(latest().autoCommitDaysBefore).toBe(0);
        expect(screen.getByText('days before')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Days before due'), { target: { value: '3' } });
        expect(latest().autoCommitDaysBefore).toBe(3);
        fireEvent.change(screen.getByLabelText('Days before due'), { target: { value: '-4' } });
        expect(latest().autoCommitDaysBefore).toBe(0);

        await userEvent.click(screen.getByRole('radio', { name: 'Manual approval' }));
        expect(latest().autoCommitDaysBefore).toBeNull();
    });

    it('offers 0 to 90 days (the field\'s own bounds)', async () => {
        render(<Harness initial={{ ...defaultSchedule(START), autoCommitDaysBefore: 3 }} />);

        const days = screen.getByLabelText('Days before due');
        expect(days).toHaveAttribute('min', '0');
        expect(days).toHaveAttribute('max', '90');
    });
});

describe('the preview line keeps each date whole', () => {
    it('sets every ISO date in a no-wrap span, so a narrow line breaks before a date, never inside it', async () => {
        render(<Harness initial={defaultSchedule('2026-12-25')} />);
        await choose('Weekly');
        await userEvent.click(screen.getByRole('radio', { name: 'On' }));

        const preview = previewLine();
        expect(preview.textContent).toBe(schedulePreview(latest()));
        const dates = [...preview.querySelectorAll('span.whitespace-nowrap')].map((s) => s.textContent);
        expect(dates).toEqual(['2026-12-25', latest().endDate]);
        // Nothing else sits in the spans, and no date is left in the line's own text.
        const own = [...preview.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('');
        expect(own).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    });
});

describe('the preview line', () => {
    it('is the rule, its start and its end in one line, and follows the value', async () => {
        render(<Harness initial={defaultSchedule('2026-12-31')} />);
        expect(previewLine().textContent).toBe('Monthly on the 31st · from 2026-12-31');

        await choose('Weekly');
        await userEvent.click(screen.getByRole('button', { name: 'FR' }));
        await userEvent.click(screen.getByRole('radio', { name: 'On' }));

        expect(previewLine().textContent).toBe(schedulePreview(latest()));
        expect(latest().endDate).toBe('2027-12-31');
    });
});

describe('while the save is in flight', () => {
    it('every control keeps its value and refuses a change', async () => {
        render(<Harness initial={defaultSchedule(START)} estimateEligible pending />);
        const before = latest();

        await userEvent.click(within(frequency()).getByRole('button', { name: 'Weekly' }));
        await userEvent.click(screen.getByRole('radio', { name: 'On' }));
        await userEvent.click(screen.getByRole('radio', { name: 'Auto-post' }));
        await userEvent.click(screen.getByRole('radio', { name: 'Estimate from history' }));
        await userEvent.click(screen.getByRole('checkbox', { name: 'Last day' }));
        await userEvent.type(screen.getByLabelText('Interval'), '5');

        expect(latest()).toEqual(before);
        expect(within(frequency()).getByRole('button', { name: 'Weekly' })).toHaveAttribute('aria-disabled', 'true');
        expect(screen.getByLabelText('Interval')).toHaveAttribute('readonly');
    });
});
