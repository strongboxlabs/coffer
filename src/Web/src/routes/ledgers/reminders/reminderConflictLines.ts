import { day, pushDiff, text, type ConflictLine } from '@/components/conflict/conflictLines';
import { humanizeRrule } from '@/lib/recurrence';
import type { ReminderDetail } from '@/lib/types';

// The lines of the reminder editor's version-conflict dialog (FU-100): the schedule and
// header fields the Save would write that differ from the series now, labelled as the
// editor labels them. The template's lines are not compared; the dialog's other two
// choices show them whole.

export interface ReminderEdit {
    rrule: string;
    startDate: string;
    endDate: string | null;
    autoCommitDaysBefore: number | null;
    /** Bank series only. */
    payee?: string | null;
    checkNumber?: string | null;
}

const repeats = (rrule: string | null, startDate: string): string =>
    rrule === null ? '' : humanizeRrule(rrule, startDate);

export function reminderConflictLines(mine: ReminderEdit, current: ReminderDetail): ConflictLine[] {
    const out: ConflictLine[] = [];
    if (mine.payee !== undefined) pushDiff(out, 'Payee', text(mine.payee), text(current.payee));
    if (mine.checkNumber !== undefined)
        pushDiff(out, 'Check number', text(mine.checkNumber), text(current.checkNumber));
    pushDiff(out, 'Repeats', repeats(mine.rrule, mine.startDate), repeats(current.rrule, current.startDate));
    pushDiff(out, 'Start date', day(mine.startDate), day(current.startDate));
    pushDiff(out, 'End date', day(mine.endDate), day(current.endDate));
    pushDiff(
        out, 'Post days before due',
        mine.autoCommitDaysBefore === null ? '' : String(mine.autoCommitDaysBefore),
        current.autoCommitDaysBefore === null ? '' : String(current.autoCommitDaysBefore));
    return out;
}
