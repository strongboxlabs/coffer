import { formatLedgerDate } from '@/lib/dates';
import { formatSignedAmount } from '@/lib/money';
import { humanizeRrule } from '@/lib/recurrence';
import { addMonths } from '@/lib/calendar';
import { estimateTitle, isEstimating } from '@/lib/reminderEstimate';
import type { ReminderSummary, UpcomingOccurrence } from '@/lib/types';

// What the phone's Reminders cards and rows say, as plain data: the words and the figures,
// computed once here so the drawing components only lay them out. The desktop prints the same
// facts in its own markup (RemindersListPanel, RemindersUpcomingPanel); the words are the same.

/** The card's name for a series that has no payee, as the desktop row prints it. */
export const UNTITLED_REMINDER = 'Untitled reminder';

/** What a series card or an occurrence row prints for its amount. */
export interface ReminderFigure {
    /** The signed amount in the series' own currency (`formatSignedAmount`: a credit has no sign). */
    text: string;
    /** The series estimates its amount: "≈" goes before the figure, and this says what it rests on. */
    estimate: string | null;
}

/** A series' name for its card and its actions sheet. */
export const seriesName = (r: ReminderSummary): string => r.payee ?? UNTITLED_REMINDER;

/**
 * The card's second line: `<rule> · next <date> · Manual|Imported`, the desktop row's own
 * sentence. No "next" part for a series with no next due date.
 */
export function seriesRuleLine(r: ReminderSummary): string {
    const rule = humanizeRrule(r.rrule, r.startDate);
    const next = r.nextDueDate !== null ? ` · next ${formatLedgerDate(r.nextDueDate)}` : '';
    return `${rule}${next} · ${r.origin === 'manual' ? 'Manual' : 'Imported'}`;
}

/**
 * A series' amount, or null for a series with no single source account: its amount is in no
 * currency, so the card prints a dash, never dollars (as the desktop row does).
 */
export function seriesFigure(r: ReminderSummary): ReminderFigure | null {
    if (!r.currencyCode) return null;
    return {
        text: formatSignedAmount(r.amount, r.currencyCode),
        estimate: isEstimating(r) ? estimateTitle(r.estimate) : null,
    };
}

/** Whether the series' actions sheet offers Skip next: only an active series with a next due date. */
export const canSkipNext = (r: ReminderSummary): boolean => r.isActive && r.nextDueDate !== null;

/** An occurrence's amount, or null when its series has no single source (no figure, as the desktop chip). */
export function occurrenceFigure(o: UpcomingOccurrence): ReminderFigure | null {
    if (!o.currencyCode) return null;
    return {
        text: formatSignedAmount(o.amount, o.currencyCode),
        estimate: isEstimating(o) ? estimateTitle(o.estimate) : null,
    };
}

/** The glyph an occurrence is drawn with: due, posted, skipped. */
export type OccurrenceGlyph = '●' | '✓' | '⊘';

export function glyphOf(o: UpcomingOccurrence): OccurrenceGlyph {
    return o.kind === 'scheduled' ? '✓' : o.kind === 'skipped' ? '⊘' : '●';
}

/** Glyphs a month cell draws before a "+" stands for the rest (ADR-0134 D4). */
export const MAX_CELL_GLYPHS = 3;

/** A cell's drawn glyphs, in the API's order, and how many more there are. */
export function cellGlyphs(items: readonly UpcomingOccurrence[]): { shown: OccurrenceGlyph[]; more: number } {
    return {
        shown: items.slice(0, MAX_CELL_GLYPHS).map(glyphOf),
        more: Math.max(0, items.length - MAX_CELL_GLYPHS),
    };
}

const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });

/**
 * The cell's accessible name: its date, then what is on it in words, since the glyphs alone say
 * nothing to a screen reader. "Dec 24, 2026, 1 reminder due, 1 posted".
 */
export function cellLabel(date: string, items: readonly UpcomingOccurrence[]): string {
    const due = items.filter((o) => o.kind === 'reminder').length;
    const posted = items.filter((o) => o.kind === 'scheduled').length;
    const skipped = items.filter((o) => o.kind === 'skipped').length;
    const parts = [
        due > 0 ? `${due} due` : null,
        posted > 0 ? `${posted} posted` : null,
        skipped > 0 ? `${skipped} skipped` : null,
    ].filter((p): p is string => p !== null);
    return [formatLedgerDate(date), ...parts].join(', ');
}

/** The day list's heading: `Today · Dec 24, 2026`, or `Fri · Dec 25, 2026`. */
export function dayHeading(date: string, todayDate: string): { lead: string; today: boolean; date: string } {
    const today = date === todayDate;
    const lead = today ? 'Today' : WEEKDAY.format(new Date(`${date}T00:00:00Z`));
    return { lead, today, date: formatLedgerDate(date) };
}

/** The month of a 'YYYY-MM-DD' date. */
export const monthOf = (date: string): { year: number; month: number } =>
    ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });

/** The first day of a month, as 'YYYY-MM-DD'. */
export const firstOfMonth = (m: { year: number; month: number }): string =>
    `${String(m.year).padStart(4, '0')}-${String(m.month).padStart(2, '0')}-01`;

/**
 * The day selected after the month changes by Prev, Next or Today (ADR-0134 D4): today when it is in
 * that month, otherwise the 1st.
 */
export function dayAfterMonthChange(m: { year: number; month: number }, todayDate: string): string {
    const t = monthOf(todayDate);
    return t.year === m.year && t.month === m.month ? todayDate : firstOfMonth(m);
}

/** The month `delta` months from the one shown. */
export const stepMonth = (m: { year: number; month: number }, delta: number) => addMonths(m.year, m.month, delta);
