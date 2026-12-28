import { useId, type ChangeEventHandler } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { pendingChoiceProps, pendingTextProps, usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import type { SecondAmountDirection } from '@/lib/secondAmount';

import {
    AUTO_COMMIT_MAX_DAYS, defaultSchedule, ESTIMATE_SAMPLE_MAX, FREQ_OPTIONS, SHORT_MONTH_HINT, useRecurrenceModel, WEEKDAYS,
    type ScheduleValue,
} from './useRecurrenceModel';
import { SchedulePreviewText } from './SchedulePreviewText';

// The schedule's value, defaults and edits live in useRecurrenceModel (shared with the phone's series
// sheet); the editors and tests import them from here.
export { defaultSchedule };
export type { ScheduleValue };

// Recurrence builder for the reminder editor (ADR-0051 slice B). The schedule
// section of the reminder dialog: a fully controlled view over the closed
// pattern set lib/recurrence.ts supports (daily / weekly-by-day /
// monthly-by-day / monthly-last-day / yearly + interval), plus the editor's
// own start/end/auto-commit fields.
//
// Controlled: the parent owns the canonical ScheduleValue and passes it in via
// `value`; every edit emits a new value through `onChange`. This component
// holds NO canonical state of its own — it's a pure projection, matching the
// AccountEditorDialog modern-web idioms (ADR-0023: sectioned, labels above
// inputs). The server (Ical.Net) owns RRULE expansion; buildRrule/humanizeRrule
// drive the live preview line only.

// The field primitives' disabled look (pending.ts, HOW IT LOOKS), for a field
// pending with the save (aria-disabled) and for one that does not apply
// (disabled: the day of month while "Last day" is ticked) alike.
const PENDING_LOOK = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50';
const DISABLED_LOOK = 'disabled:cursor-not-allowed disabled:opacity-50';

const inputClass =
    'mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm text-text ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ' + PENDING_LOOK + ' ' + DISABLED_LOOK;

export function RecurrenceBuilder(props: {
    value: ScheduleValue;
    onChange: (next: ScheduleValue) => void;
    /**
     * The reminder's save is in flight: the fields and the day toggles keep
     * focus and refuse input (pending.ts).
     */
    pending?: boolean;
    /**
     * Can this reminder estimate its amount (mig 220)? Single-posting, non-loan only.
     *
     * Passed in rather than derived here because this component sees the SCHEDULE, not
     * the postings — its whole prop surface is value/onChange/pending, and reaching for
     * the transaction shape would couple it to the editor that hosts it. The server
     * rejects the ineligible combination regardless; hiding the control is the courtesy,
     * not the guard.
     */
    estimateEligible?: boolean;
    /**
     * The template is a transfer between two real accounts in different currencies, the
     * money arriving in `accountName` (`received`) or leaving it (`sent`), in
     * `toCurrency`, against the source in `fromCurrency`: an estimate then sets that side
     * for each occurrence from the rate on its due date (ADR-0114 D13), and the Schedule
     * says so under the choice (board OT-4). Null or absent for any other template.
     */
    transferAcrossCurrencies?: {
        accountName: string;
        fromCurrency: string;
        toCurrency: string;
        direction: SecondAmountDirection;
    } | null;
}): React.JSX.Element {
    const pendingProps = usePendingButtonProps();
    const { value, onChange, pending = false, estimateEligible = false } = props;
    const model = useRecurrenceModel(value, onChange);
    const transfer = props.transferAcrossCurrencies ?? null;
    const transferLineId = useId();
    // Every text-like field's pending props, and a choice's with its change.
    const textField = pendingTextProps<HTMLInputElement>(pending);
    const choice = <E extends HTMLElement>(change: ChangeEventHandler<E>) =>
        pendingChoiceProps<E>(pending, { onChange: change });
    const { recurrence, monthDayIsLast, monthDayNumber } = model;

    return (
        <div className="space-y-3">
            {/* Frequency + interval */}
            <div className="flex items-end gap-3">
                <div className="block flex-1">
                    <FieldLabel className="block">Frequency</FieldLabel>
                    <select
                        className={inputClass}
                        value={recurrence.freq}
                        aria-label="Frequency"
                        {...choice<HTMLSelectElement>((e) => model.setFreq(e.target.value as ScheduleValue['recurrence']['freq']))}
                    >
                        {FREQ_OPTIONS.map((f) => (
                            <option key={f.value} value={f.value}>{f.label}</option>
                        ))}
                    </select>
                </div>
                <div className="block flex-1">
                    <FieldLabel className="block">Every</FieldLabel>
                    <div className="mt-1 flex items-center gap-2">
                        <input
                            type="number"
                            min={1}
                            className={cn(inputClass, 'mt-0 w-fixed-80px')}
                            value={recurrence.interval}
                            {...textField}
                            aria-label="Interval"
                            onChange={(e) => model.setIntervalText(e.target.value)}
                        />
                        <span className="text-sm text-text-muted">
                            {model.intervalUnit}
                        </span>
                    </div>
                </div>
            </div>

            {/* Weekly: weekday toggles */}
            {recurrence.freq === 'weekly' ? (
                <div>
                    <FieldLabel className="block">On days</FieldLabel>
                    <div className="mt-1 flex gap-1.5" role="group" aria-label="Weekdays">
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
                                        'size-control-32px rounded-full border text-xs font-medium transition-colors',
                                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                        'disabled:pointer-events-none disabled:opacity-50',
                                        // Pending looks as disabled does, and keeps its
                                        // pointer events: no hover (pending.ts).
                                        'aria-disabled:cursor-default aria-disabled:opacity-50',
                                        on
                                            ? 'border-accent bg-accent text-text-inverse'
                                            : 'border-border bg-surface text-text hover:bg-surface-hover aria-disabled:hover:bg-surface',
                                    )}
                                >
                                    {/* Distinguish the two S / two T columns for screen readers via aria-label. */}
                                    <span aria-hidden>{d.label}</span>
                                    <span className="sr-only">{` (${d.code}) column ${i + 1}`}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            ) : null}

            {/* Monthly: day-of-month + last-day toggle */}
            {recurrence.freq === 'monthly' ? (
                <div>
                    <div className="flex items-end gap-3">
                        <div className="block">
                            <FieldLabel className="block">Day of month</FieldLabel>
                            <input
                                type="number"
                                min={1}
                                max={31}
                                className={cn(inputClass, 'mt-1 w-fixed-96px')}
                                value={monthDayIsLast ? '' : monthDayNumber}
                                disabled={monthDayIsLast}
                                {...textField}
                                aria-label="Day of month"
                                onChange={(e) => model.setMonthDayText(e.target.value)}
                            />
                        </div>
                        <label className="flex items-center gap-2 pb-2">
                            <input
                                type="checkbox"
                                checked={monthDayIsLast}
                                className={PENDING_LOOK}
                                {...choice<HTMLInputElement>((e) => model.setLastDay(e.target.checked))}
                            />
                            <span className="text-sm text-text">Last day</span>
                        </label>
                    </div>
                    {model.shortMonthHint ? (
                        <p className="mt-1 text-xs text-text-muted">
                            {SHORT_MONTH_HINT}
                        </p>
                    ) : null}
                </div>
            ) : null}

            {/* Start date */}
            <div className="block">
                <FieldLabel className="block">Start date</FieldLabel>
                <input
                    type="date"
                    className={inputClass}
                    value={value.startDate}
                    {...textField}
                    aria-label="Start date"
                    onChange={(e) => model.setStartDate(e.target.value)}
                />
            </div>

            {/* End */}
            <div>
                <FieldLabel className="block">Ends</FieldLabel>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-text">
                    <label className="flex items-center gap-1.5">
                        <input
                            type="radio"
                            name="recurrence-end-mode"
                            checked={value.endDate === null}
                            className={PENDING_LOOK}
                            {...choice<HTMLInputElement>(model.setNeverEnds)}
                        />
                        <span>Never</span>
                    </label>
                    <label className="flex items-center gap-1.5">
                        <input
                            type="radio"
                            name="recurrence-end-mode"
                            checked={value.endDate !== null}
                            className={PENDING_LOOK}
                            // Selecting "On" seeds a concrete end date (one year
                            // out) so the choice registers and the date field is
                            // populated and editable; "Never" clears it again.
                            {...choice<HTMLInputElement>(model.setEndsOn)}
                        />
                        <span>On</span>
                    </label>
                    <input
                        type="date"
                        className={cn(inputClass, 'mt-0 w-fixed-176px')}
                        value={value.endDate ?? ''}
                        {...textField}
                        aria-label="End date"
                        onChange={(e) => model.setEndDate(e.target.value)}
                    />
                </div>
            </div>

            {/* Estimated amount (mig 220) */}
            {estimateEligible ? (
                <div>
                    <FieldLabel className="block">Amount</FieldLabel>
                    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-text">
                        <label className="flex items-center gap-1.5">
                            <input
                                type="radio"
                                name="recurrence-amount-mode"
                                checked={value.estimateSampleCount === null}
                                className={PENDING_LOOK}
                                {...choice<HTMLInputElement>(model.setAmountAsEntered)}
                            />
                            <span>As entered</span>
                        </label>
                        <label className="flex items-center gap-1.5">
                            <input
                                type="radio"
                                name="recurrence-amount-mode"
                                checked={value.estimateSampleCount !== null}
                                aria-describedby={transfer !== null && value.estimateSampleCount !== null
                                    ? transferLineId
                                    : undefined}
                                className={PENDING_LOOK}
                                // 3 is the default: enough to smooth a variable bill,
                                // short enough to track a real change in it.
                                {...choice<HTMLInputElement>(model.setAmountEstimated)}
                            />
                            <span>Estimate from history</span>
                        </label>
                        {value.estimateSampleCount !== null ? (
                            <div className="flex items-center gap-2">
                                <span className="text-text-muted">average of the last</span>
                                <input
                                    type="number"
                                    min={1}
                                    /* Matches the server CHECK, which REJECTS out of range
                                       rather than clamping — the column has always carried
                                       its cap, so there are no out-of-range rows to keep
                                       editable. */
                                    max={ESTIMATE_SAMPLE_MAX}
                                    className={cn(inputClass, 'mt-0 w-fixed-64px')}
                                    value={value.estimateSampleCount}
                                    {...textField}
                                    aria-label="Occurrences to average"
                                    onChange={(e) => model.setEstimateCountText(e.target.value)}
                                />
                                <span className="text-text-muted">occurrences</span>
                            </div>
                        ) : null}
                    </div>
                    {value.estimateSampleCount !== null ? (
                        <p className="mt-1 text-[0.6875rem] text-text-subtle">
                            Until this reminder has posted at least once, the amount entered
                            below is used.
                        </p>
                    ) : null}
                    {/* Where an estimate's other side comes from, on a transfer between
                        currencies (ADR-0114 D13, board OT-4). */}
                    {value.estimateSampleCount !== null && transfer !== null ? (
                        <p id={transferLineId} className="mt-1 text-[0.6875rem] text-text-subtle">
                            {transfer.direction === 'received'
                                ? `The amount received in ${transfer.accountName}`
                                : `The amount sent from ${transfer.accountName}`} is set from the stored{' '}
                            {transfer.fromCurrency} to {transfer.toCurrency} rate on each due date. With no
                            stored rate for that date, the occurrence is not posted until you enter that amount.
                        </p>
                    ) : null}
                </div>
            ) : null}

            {/* Auto-commit */}
            <div>
                <FieldLabel className="block">Posting</FieldLabel>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-text">
                    <label className="flex items-center gap-1.5">
                        <input
                            type="radio"
                            name="recurrence-commit-mode"
                            checked={value.autoCommitDaysBefore === null}
                            className={PENDING_LOOK}
                            {...choice<HTMLInputElement>(model.setManualApproval)}
                        />
                        <span>Manual approval</span>
                    </label>
                    <label className="flex items-center gap-1.5">
                        <input
                            type="radio"
                            name="recurrence-commit-mode"
                            checked={value.autoCommitDaysBefore !== null}
                            className={PENDING_LOOK}
                            {...choice<HTMLInputElement>(model.setAutoPost)}
                        />
                        <span>Auto-post</span>
                    </label>
                    {value.autoCommitDaysBefore !== null ? (
                        <div className="flex items-center gap-2">
                            <input
                                type="number"
                                min={0}
                                /*
                                 * Capped to match ReminderAutoPostLimits, which the
                                 * server CLAMPS rather than rejects — an existing row
                                 * above the cap must stay editable, so the bound is
                                 * enforced where the behaviour happens and mirrored
                                 * here so nobody sets a number that quietly will not
                                 * be honoured. Beyond this the transaction is written
                                 * so far ahead of its due date that the balance drops
                                 * long before the money leaves.
                                 */
                                max={AUTO_COMMIT_MAX_DAYS}
                                className={cn(inputClass, 'mt-0 w-fixed-80px')}
                                value={value.autoCommitDaysBefore}
                                {...textField}
                                aria-label="Days before due"
                                onChange={(e) => model.setAutoCommitDaysText(e.target.value)}
                            />
                            <span className="text-text-muted">days before</span>
                        </div>
                    ) : null}
                </div>
            </div>

            {/* Live preview */}
            <p className="text-xs text-text-muted"><SchedulePreviewText text={model.preview} /></p>
        </div>
    );
}
