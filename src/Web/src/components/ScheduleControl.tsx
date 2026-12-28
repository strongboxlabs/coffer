import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import { formatRelative } from '@/lib/ledgerOperationDisplay';
import { pendingTextProps, usePendingChoiceProps } from '@/components/ui/pending';

/** The subset of a schedule this control reads — satisfied by both the
 *  per-ledger Schedule and the global BackupSchedule. */
export interface ScheduleView {
    enabled: boolean;
    hourLocal: number;
    minuteLocal: number;
    timezone: string | null;
    nextRunAt: string | null;
    /** Health, all optional so a caller whose endpoint does not carry it compiles
     *  unchanged. Every surface that HAS the data should pass it — a control that
     *  silently renders healthy is worse than one that renders nothing. */
    lastRunAt?: string | null;
    /** The last run that did its work, fully or in part (mig 252). */
    lastSuccessAt?: string | null;
    /** Set when the last run did NONE of its work: the last success, or when the
     *  schedule was set up if there never was one (FU-071). */
    nothingDoneSince?: string | null;
    consecutiveFailures?: number;
    lastError?: string | null;
    disabledReason?: string | null;
}

/** A daily job that has done nothing for longer than this is in danger, not merely
 *  "completed with warnings" — the server escalates its notification at the same point. */
export const NOTHING_DONE_DANGER_MS = 24 * 60 * 60 * 1000;

/** Values of scheduled_jobs.disabled_reason (mig 216). */
export const DISABLED_BY_FAILURES = 'consecutive-failures';
export const DISABLED_BY_KEY_MATERIAL = 'key-material-missing';

export interface ScheduleSaveBody {
    enabled: boolean;
    hourLocal: number;
    minuteLocal: number;
    timezone: string;
}

/**
 * Reusable daily-schedule control: an enable toggle + a time-of-day input,
 * backed by a caller-supplied load/save pair. Used by the per-ledger panels
 * (quote-refresh, snapshot — `/api/ledgers/{id}/schedules/{jobType}`) and the
 * global admin backup schedule (`/api/admin/backups/schedule`). Generic over
 * the data source rather than hardcoding ledgerId/jobType so there's one
 * control, not a per-surface copy.
 *
 * `canEnable=false` (with `disabledHint`) blocks turning the schedule on — the
 * backup panel uses it to require a passphrase first.
 */
export function ScheduleControl({
    queryKey,
    load,
    save,
    label,
    note,
    canEnable = true,
    disabledHint,
    enabledElsewhere = false,
    touch = false,
}: {
    queryKey: readonly unknown[];
    load: () => Promise<ScheduleView>;
    save: (body: ScheduleSaveBody) => Promise<ScheduleView>;
    label: string;
    note: string;
    canEnable?: boolean;
    disabledHint?: string;
    /**
     * This job is switched on by something the user does elsewhere, so it offers no
     * on/off checkbox — only the time.
     *
     * Reminder auto-post: ticking "Auto-post / N days before" on a reminder IS the
     * opt-in, and the API turns the job on when a reminder first asks. A second
     * checkbox here would be a switch the user has to go and find before their first
     * tick does anything. An opt-in the user has given must not wait on a second one.
     *
     * A RE-ENABLE control still appears when the job has been switched OFF, because it
     * auto-disables after five consecutive failures and a time-only panel would
     * otherwise be a state nobody can escape from the UI.
     */
    enabledElsewhere?: boolean;
    /**
     * The phone's form (the Reminders page's auto-post card): the time field is 48px tall
     * and every note is 13px, as the rest of the phone's notes are. Nothing else changes:
     * the same writes, on change, with no Save. With no switch to indent under
     * (`enabledElsewhere`) the lines sit flush left. The desktop form is the default.
     */
    touch?: boolean;
}) {
    const queryClient = useQueryClient();
    // The on/off switch writes: it holds from the change (pending.ts).
    const pendingChoiceProps = usePendingChoiceProps();
    const query = useQuery({ queryKey: [...queryKey], queryFn: load });
    const mutation = useMutation({
        mutationFn: (body: ScheduleSaveBody) => save(body),
        onSuccess: (saved) => queryClient.setQueryData([...queryKey], saved),
    });

    const schedule = query.data;
    // The user's browser timezone — captured on every save so the schedule runs
    // at the user's local time, not the server's.
    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

    function setEnabled(on: boolean) {
        mutation.mutate({
            enabled: on,
            hourLocal: schedule?.hourLocal ?? 19,
            minuteLocal: schedule?.minuteLocal ?? 0,
            timezone: browserTz,
        });
    }

    function setTime(value: string) {
        const [h, m] = value.split(':').map(Number);
        if (Number.isNaN(h) || Number.isNaN(m)) return;
        mutation.mutate({
            // `schedule?.enabled ?? true` alone is not enough. GET synthesizes
            // `enabled: false` when no row exists, so the ?? never fires and setting a
            // time would CREATE A DISABLED ROW — after which auto-post could never turn
            // itself on, because a reminder only creates the schedule when absent.
            // A job that has no disabled state is always saved enabled.
            enabled: enabledElsewhere ? true : (schedule?.enabled ?? true),
            hourLocal: h,
            minuteLocal: m,
            timezone: browserTz,
        });
    }

    // Allow turning OFF even when canEnable is false (you can always disable);
    // only block turning ON. While the schedule is read or saved the switch
    // waits on it: pending, so it keeps focus (pending.ts), not disabled.
    const toggleDisabled = !canEnable && !(schedule?.enabled ?? false);
    const toggleWaits = query.isPending || mutation.isPending;
    // The touch form's notes are the phone's 13px notes on the phone's note leading.
    const noteSize = touch ? 'text-[0.8125rem] leading-[1.35]' : 'text-[0.6875rem]';
    // Under the switch the notes line up with its text: the box and the gap (16 + 8 px on the
    // desktop, the large 20 + 8 px on the phone).
    const indent = touch ? (enabledElsewhere ? '' : 'pl-icon-lg ml-2') : 'pl-6';

    return (
        <div className={touch ? 'space-y-1.5' : 'space-y-2'}>
            {enabledElsewhere ? (
                /*
                 * No switch, and no "turn back on" either. This job has no disabled
                 * state: it runs because a reminder asked to be auto-posted, and it stops
                 * because none does. A re-enable control here would be shown for jobs
                 * nobody had ever turned on, because GET synthesizes `enabled: false`
                 * for a job with no row.
                 */
                <div className={touch ? 'text-[0.9375rem] font-semibold' : 'text-sm font-medium'}>{label}</div>
            ) : (
                <label
                    className={
                        // The switch is a touch target (ADR-0132): a 44 px row, the large box, the phone's text.
                        touch
                            ? 'flex min-h-control-44px items-center gap-2 text-base font-medium'
                            : 'flex items-center gap-2 text-sm font-medium'
                    }
                >
                    <input
                        type="checkbox"
                        checked={schedule?.enabled ?? false}
                        disabled={toggleDisabled}
                        className={
                            touch
                                ? 'size-icon-lg shrink-0 rounded border-border accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
                                : 'size-icon-md shrink-0 rounded border-border accent-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
                        }
                        {...pendingChoiceProps<HTMLInputElement>(toggleWaits, {
                            onChange: (e) => setEnabled(e.target.checked),
                        })}
                    />
                    <span>{label}</span>
                </label>
            )}
            {!canEnable && disabledHint ? (
                <p className={cn(indent, noteSize, 'text-text-subtle')}>{disabledHint}</p>
            ) : null}
            <div className={cn('flex flex-wrap items-center gap-2 text-text-muted', indent, touch ? 'text-base' : 'text-sm')}>
                <span>at</span>
                <input
                    type="time"
                    value={timeValue(schedule?.hourLocal ?? 19, schedule?.minuteLocal ?? 0)}
                    disabled={!enabledElsewhere && !schedule?.enabled}
                    onChange={(e) => setTime(e.target.value)}
                    className={cn(
                        'rounded border border-border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50',
                        touch ? 'h-control-48px px-4 text-base' : 'px-2 py-1 text-sm',
                    )}
                    aria-label="Daily run time"
                    {...pendingTextProps<HTMLInputElement>(mutation.isPending)}
                />
                <span className={noteSize}>
                    {schedule?.enabled && !schedule.timezone
                        ? 'server time zone — re-save to use yours'
                        : schedule?.timezone ?? browserTz}
                    {' · '}{note}
                </span>
            </div>
            {schedule?.enabled && schedule.nextRunAt ? (
                <p className={cn(indent, noteSize, 'text-text-subtle')}>
                    Next run: {new Date(schedule.nextRunAt).toLocaleString()}
                </p>
            ) : null}
            {/* Health sits OUTSIDE the enabled gate above, and that is the whole point.
                A job the scheduler switched off has enabled=false and nextRunAt=null, so
                anything sharing that condition renders nothing for precisely the case
                worth showing. */}
            <ScheduleHealth schedule={schedule} noteClass={cn(indent, noteSize)} />
            {mutation.isError ? (
                <p role="alert" className={cn(indent, touch ? 'text-base' : 'text-sm', 'text-state-danger')}>
                    {errorMessage(mutation.error, 'Could not update the schedule.')}
                </p>
            ) : null}
        </div>
    );
}

/**
 * Whether a job has done nothing for at least NOTHING_DONE_DANGER_MS. Outside the
 * component because reading the clock in a render body is impure — the answer changes
 * without a state change. Same accepted limitation as formatRelative and the feed
 * panel's stale check: it updates on the next fetch or remount, not on a timer, which
 * for a one-day threshold on a daily job is not worth an interval.
 */
function doneNothingForADay(sinceIso: string): boolean {
    const idleMs = Date.now() - new Date(sinceIso).getTime();
    return Number.isFinite(idleMs) && idleMs >= NOTHING_DONE_DANGER_MS;
}

function timeValue(hour: number, minute: number): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(hour)}:${pad(minute)}`;
}

/**
 * The health of a schedule, rendered whether or not it is enabled.
 */
function ScheduleHealth({ schedule, noteClass }: { schedule: ScheduleView | undefined; noteClass: string }) {
    if (!schedule) return null;

    const failures = schedule.consecutiveFailures ?? 0;
    const reason = schedule.disabledReason ?? null;
    const lastError = schedule.lastError ?? null;

    // Three distinct states, because collapsing them is the defect this replaces.
    // A job the scheduler gave up on, a job switched off because its key material
    // went away, and a job someone deliberately turned off all render `enabled:
    // false` and need different responses from the reader.
    if (reason === DISABLED_BY_FAILURES) {
        return (
            <p role="status" className={cn(noteClass, 'text-state-danger')}>
                Switched off automatically after {failures} failed{' '}
                {failures === 1 ? 'run' : 'runs'} — it will not run again until you turn
                it back on.
                {lastError ? <> Last error: {lastError}</> : null}
            </p>
        );
    }

    if (reason === DISABLED_BY_KEY_MATERIAL) {
        return (
            <p role="status" className={cn(noteClass, 'text-state-danger')}>
                Switched off because its stored passphrase could not be opened after a
                restore. Set a new one to turn it back on.
            </p>
        );
    }

    // Enabled and failing, but not yet given up on. The count is the health signal,
    // NOT the presence of lastError: a degraded run leaves a message behind with the
    // count at zero, and badging that red would call a healthy job broken.
    if (failures > 0) {
        return (
            <p role="status" className={cn(noteClass, 'text-state-warning')}>
                {failures} failed {failures === 1 ? 'run' : 'runs'} in a row.
                {lastError ? <> Last error: {lastError}</> : null}
                {schedule.lastSuccessAt ? (
                    <> Last succeeded {formatRelative(schedule.lastSuccessAt)}.</>
                ) : null}
            </p>
        );
    }

    // Ran without failing and did NONE of its work: an auto-snapshot skipped because every
    // slot holds a manual one, every quote provider down, every feed connection waiting to
    // be reconnected (FU-071). Such a run does not count as a failure, so without this it
    // read as grey "completed with warnings" for as long as it went on. A day in, it is
    // coverage that has stopped.
    if (schedule.nothingDoneSince) {
        const since = schedule.nothingDoneSince;
        const stopped = doneNothingForADay(since);
        return (
            <p
                role="status"
                className={cn(noteClass, stopped ? 'text-state-danger' : 'text-state-warning')}
            >
                {stopped ? 'Has done nothing' : 'Did nothing on its last run'} — nothing since{' '}
                {formatRelative(since)}.
                {lastError ? <> {lastError}</> : null}
            </p>
        );
    }

    // Ran, did not fail, and did part of its work.
    if (lastError) {
        return (
            <p className={cn(noteClass, 'text-text-subtle')}>
                Last run completed with warnings: {lastError}
            </p>
        );
    }

    // The last SUCCESS when there is one (mig 252, FU-070). last_run_at is stamped when the
    // scheduler CLAIMS the slot, before the handler runs, so on its own it says nothing
    // about success; it is shown, as "attempted", only when no success is recorded.
    if (schedule.lastSuccessAt) {
        return (
            <p className={cn(noteClass, 'text-text-subtle')}>
                Last succeeded {formatRelative(schedule.lastSuccessAt)}
            </p>
        );
    }

    if (schedule.lastRunAt) {
        return (
            <p className={cn(noteClass, 'text-text-subtle')}>
                Last attempted {formatRelative(schedule.lastRunAt)}
            </p>
        );
    }

    return null;
}
