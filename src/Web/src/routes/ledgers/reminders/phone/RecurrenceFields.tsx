import { useId, type ChangeEventHandler, type ReactNode } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { useFieldSizeClass, useFieldText } from '@/components/ui/fieldSize';
import { pendingChoiceProps, pendingTextProps, usePendingButtonProps } from '@/components/ui/pending';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import { cn } from '@/lib/cn';
import type { SecondAmountDirection } from '@/lib/secondAmount';

import {
    AUTO_COMMIT_MAX_DAYS, ESTIMATE_SAMPLE_MAX, FREQ_OPTIONS, SHORT_MONTH_HINT, WEEKDAYS, useRecurrenceModel,
    type ScheduleValue,
} from '../useRecurrenceModel';
import { SchedulePreviewText } from '../SchedulePreviewText';

/**
 * The Schedule section of the series editor on a phone: the desktop builder's controls drawn at
 * touch size over the same model (`useRecurrenceModel`), so the defaults, the seeding on a
 * frequency change, the clamps and the preview line are the desktop's own.
 *
 *   Frequency  a touch segmented control (Daily, Weekly, Monthly, Yearly) in place of the select
 *   Every      a number and its unit
 *   Weekly     seven 44 px day toggles in one row; the gaps give way before the toggles do
 *   Monthly    the day of the month, the Last day checkbox, and the hint for days 29-31
 *   Start date, Ends (Never / On, with a date)
 *   Amount     As entered / Estimate from history (1-24 occurrences), for a bank series that can
 *              estimate; with the notes the desktop prints under it
 *   Posting    Manual approval / Auto-post (0-90 days before)
 *   a one-line preview of the rule (no list of dates)
 *
 * Fields take their size and their note text from the phone's field contexts (the editor frame
 * supplies them); a radio and a checkbox sit in a 44 px row whose label is the target. While the
 * save is in flight every control keeps focus and refuses to change (pending.ts).
 */

const FIELD = cn(
    'h-control-28px rounded border border-border bg-surface px-2 text-xs',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 disabled:cursor-not-allowed disabled:opacity-50',
);

/** A radio or checkbox box, in a row of the touch height whose label takes the press. */
const CHOICE_BOX = 'size-control-20px flex-none';
const CHOICE_ROW = 'flex min-h-control-44px items-center gap-2 text-base text-text';
const PENDING_LOOK = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

const FREQUENCIES: readonly SegmentedOption<ScheduleValue['recurrence']['freq']>[] = FREQ_OPTIONS.map(
    (f) => ({ value: f.value, label: f.label }),
);

export function RecurrenceFields({
    value, onChange, pending = false, estimateEligible = false, transferAcrossCurrencies = null,
}: {
    value: ScheduleValue;
    onChange: (next: ScheduleValue) => void;
    /** The reminder's save is in flight: every control keeps focus and refuses input. */
    pending?: boolean;
    /** Can this reminder estimate its amount? Single-posting, non-loan bank series only. */
    estimateEligible?: boolean;
    /** The template is a transfer between two real accounts in different currencies (the
     *  Schedule says where an estimate's other side comes from, ADR-0114 D13). */
    transferAcrossCurrencies?: {
        accountName: string;
        fromCurrency: string;
        toCurrency: string;
        direction: SecondAmountDirection;
    } | null;
}): React.JSX.Element {
    const pendingProps = usePendingButtonProps();
    const sizeClass = useFieldSizeClass();
    const { note } = useFieldText();
    const model = useRecurrenceModel(value, onChange);
    const { recurrence, monthDayIsLast, monthDayNumber } = model;
    const textField = pendingTextProps<HTMLInputElement>(pending);
    const choice = <E extends HTMLElement>(change: ChangeEventHandler<E>) =>
        pendingChoiceProps<E>(pending, { onChange: change });

    const ids = {
        interval: useId(), monthDay: useId(), start: useId(), end: useId(), transferLine: useId(),
    };
    const noteClass = cn('text-xs text-text-subtle', note);
    const mutedNote = cn('text-xs text-text-muted', note);
    const field = (width?: string) => cn(FIELD, width, sizeClass);

    return (
        <div className="flex flex-col gap-4">
            <Group caption="Frequency">
                <SegmentedControl
                    label="Frequency"
                    size="touch"
                    options={FREQUENCIES}
                    value={recurrence.freq}
                    onChange={model.setFreq}
                    pending={pending}
                    className="w-full"
                />
            </Group>

            <Group caption="Every" htmlFor={ids.interval}>
                <div className="flex items-center gap-3">
                    <input
                        id={ids.interval}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        className={field('w-fixed-96px')}
                        value={recurrence.interval}
                        {...textField}
                        aria-label="Interval"
                        onChange={(e) => model.setIntervalText(e.target.value)}
                    />
                    <span className="text-base text-text-muted">{model.intervalUnit}</span>
                </div>
            </Group>

            {recurrence.freq === 'weekly' ? (
                <Group caption="On days">
                    <div role="group" aria-label="Weekdays" className="flex justify-between">
                        {WEEKDAYS.map((d, i) => {
                            const on = recurrence.weekdays.includes(d.code);
                            return (
                                <button
                                    key={d.code}
                                    type="button"
                                    aria-pressed={on}
                                    aria-label={d.code}
                                    title={d.code}
                                    {...pendingProps(pending, () => model.toggleWeekday(d.code))}
                                    className={cn(
                                        'size-control-44px flex-none rounded-full border text-base font-medium',
                                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                        'aria-disabled:cursor-default aria-disabled:opacity-50',
                                        on
                                            ? 'border-accent bg-accent text-text-inverse'
                                            : 'border-border bg-surface text-text',
                                    )}
                                >
                                    {/* The two S and the two T columns are told apart by the label above. */}
                                    <span aria-hidden>{d.label}</span>
                                    <span className="sr-only">{` (${d.code}) column ${i + 1}`}</span>
                                </button>
                            );
                        })}
                    </div>
                </Group>
            ) : null}

            {recurrence.freq === 'monthly' ? (
                <div className="flex flex-col gap-1">
                    <Group caption="Day of month" htmlFor={ids.monthDay}>
                        <div className="flex items-center gap-4">
                            <input
                                id={ids.monthDay}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={31}
                                className={field('w-fixed-96px')}
                                value={monthDayIsLast ? '' : monthDayNumber}
                                disabled={monthDayIsLast}
                                {...textField}
                                aria-label="Day of month"
                                onChange={(e) => model.setMonthDayText(e.target.value)}
                            />
                            <label className={CHOICE_ROW}>
                                <input
                                    type="checkbox"
                                    checked={monthDayIsLast}
                                    className={cn(CHOICE_BOX, PENDING_LOOK)}
                                    {...choice<HTMLInputElement>((e) => model.setLastDay(e.target.checked))}
                                />
                                <span>Last day</span>
                            </label>
                        </div>
                    </Group>
                    {model.shortMonthHint ? <p className={mutedNote}>{SHORT_MONTH_HINT}</p> : null}
                </div>
            ) : null}

            <Group caption="Start date" htmlFor={ids.start}>
                <input
                    id={ids.start}
                    type="date"
                    className={field('w-full')}
                    value={value.startDate}
                    {...textField}
                    aria-label="Start date"
                    onChange={(e) => model.setStartDate(e.target.value)}
                />
            </Group>

            <Group caption="Ends">
                <div role="radiogroup" aria-label="Ends" className="flex flex-wrap items-center gap-x-4">
                    <label className={CHOICE_ROW}>
                        <input
                            type="radio"
                            name="recurrence-end-mode"
                            checked={value.endDate === null}
                            className={cn(CHOICE_BOX, PENDING_LOOK)}
                            {...choice<HTMLInputElement>(model.setNeverEnds)}
                        />
                        <span>Never</span>
                    </label>
                    <label className={CHOICE_ROW}>
                        <input
                            type="radio"
                            name="recurrence-end-mode"
                            checked={value.endDate !== null}
                            className={cn(CHOICE_BOX, PENDING_LOOK)}
                            // Selecting "On" seeds a concrete end date (one year out), as on the desktop.
                            {...choice<HTMLInputElement>(model.setEndsOn)}
                        />
                        <span>On</span>
                    </label>
                    <input
                        id={ids.end}
                        type="date"
                        className={field('w-fixed-176px')}
                        value={value.endDate ?? ''}
                        {...textField}
                        aria-label="End date"
                        onChange={(e) => model.setEndDate(e.target.value)}
                    />
                </div>
            </Group>

            {estimateEligible ? (
                <Group caption="Amount">
                    <div role="radiogroup" aria-label="Amount basis" className="flex flex-wrap items-center gap-x-4">
                        <label className={CHOICE_ROW}>
                            <input
                                type="radio"
                                name="recurrence-amount-mode"
                                checked={value.estimateSampleCount === null}
                                className={cn(CHOICE_BOX, PENDING_LOOK)}
                                {...choice<HTMLInputElement>(model.setAmountAsEntered)}
                            />
                            <span>As entered</span>
                        </label>
                        <label className={CHOICE_ROW}>
                            <input
                                type="radio"
                                name="recurrence-amount-mode"
                                checked={value.estimateSampleCount !== null}
                                aria-describedby={transferAcrossCurrencies !== null && value.estimateSampleCount !== null
                                    ? ids.transferLine
                                    : undefined}
                                className={cn(CHOICE_BOX, PENDING_LOOK)}
                                {...choice<HTMLInputElement>(model.setAmountEstimated)}
                            />
                            <span>Estimate from history</span>
                        </label>
                    </div>
                    {value.estimateSampleCount !== null ? (
                        <>
                            <div className="flex flex-wrap items-center gap-3 text-base text-text-muted">
                                <span>average of the last</span>
                                <input
                                    type="number"
                                    inputMode="numeric"
                                    min={1}
                                    // The server's CHECK rejects out of range rather than clamping.
                                    max={ESTIMATE_SAMPLE_MAX}
                                    className={field('w-fixed-80px')}
                                    value={value.estimateSampleCount}
                                    {...textField}
                                    aria-label="Occurrences to average"
                                    onChange={(e) => model.setEstimateCountText(e.target.value)}
                                />
                                <span>occurrences</span>
                            </div>
                            <p className={noteClass}>
                                Until this reminder has posted at least once, the amount entered below is used.
                            </p>
                            {transferAcrossCurrencies !== null ? (
                                <p id={ids.transferLine} className={noteClass}>
                                    {transferAcrossCurrencies.direction === 'received'
                                        ? `The amount received in ${transferAcrossCurrencies.accountName}`
                                        : `The amount sent from ${transferAcrossCurrencies.accountName}`} is set from the
                                    {' '}stored {transferAcrossCurrencies.fromCurrency} to {transferAcrossCurrencies.toCurrency}
                                    {' '}rate on each due date. With no stored rate for that date, the occurrence is not
                                    {' '}posted until you enter that amount.
                                </p>
                            ) : null}
                        </>
                    ) : null}
                </Group>
            ) : null}

            <Group caption="Posting">
                <div role="radiogroup" aria-label="Posting" className="flex flex-wrap items-center gap-x-4">
                    <label className={CHOICE_ROW}>
                        <input
                            type="radio"
                            name="recurrence-commit-mode"
                            checked={value.autoCommitDaysBefore === null}
                            className={cn(CHOICE_BOX, PENDING_LOOK)}
                            {...choice<HTMLInputElement>(model.setManualApproval)}
                        />
                        <span>Manual approval</span>
                    </label>
                    <label className={CHOICE_ROW}>
                        <input
                            type="radio"
                            name="recurrence-commit-mode"
                            checked={value.autoCommitDaysBefore !== null}
                            className={cn(CHOICE_BOX, PENDING_LOOK)}
                            {...choice<HTMLInputElement>(model.setAutoPost)}
                        />
                        <span>Auto-post</span>
                    </label>
                </div>
                {value.autoCommitDaysBefore !== null ? (
                    <div className="flex items-center gap-3 text-base text-text-muted">
                        <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            // Capped to match ReminderAutoPostLimits, which the server clamps rather than
                            // rejects (useRecurrenceModel's AUTO_COMMIT_MAX_DAYS).
                            max={AUTO_COMMIT_MAX_DAYS}
                            className={field('w-fixed-80px')}
                            value={value.autoCommitDaysBefore}
                            {...textField}
                            aria-label="Days before due"
                            onChange={(e) => model.setAutoCommitDaysText(e.target.value)}
                        />
                        <span>days before</span>
                    </div>
                ) : null}
            </Group>

            <p className={mutedNote}><SchedulePreviewText text={model.preview} /></p>
        </div>
    );
}

/** A field's caption over its control(s): one caption, one column. */
function Group({
    caption, htmlFor, children,
}: {
    caption: string;
    htmlFor?: string;
    children: ReactNode;
}) {
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor={htmlFor}>{caption}</FieldLabel>
            {children}
        </div>
    );
}
