import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { AttentionDot } from '@/components/AttentionDot';
import { shiftDateInputValue } from '@/lib/dates';
import { useLedgerAttention } from '@/lib/useLedgerAttention';

import { checkedPhrase, dueWithin, HEADER_HORIZON_DAYS, overdueBySeries, reviewByAccount } from './attention';
import type { WidgetKey } from './dashboardCatalog';
import { useHome, widgetDomId } from './homeContext';
import { useAgenda, useConsistencyState, useFeedConnections, useRailAccounts, useReminderList, useSchedules } from './queries';

/** "Thu, Oct 29" for a `YYYY-MM-DD` calendar date. */
export function longDay(iso: string): string {
    const [y, m, d] = iso.split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
        .format(new Date(Date.UTC(y!, m! - 1, d!)));
}

/** One phrase of the attention sentence: what needs the reader, and where it is listed. */
export interface AttentionPhrase {
    key: string;
    content: ReactNode;
    /** The widget that lists it, focused when shown. */
    widget: WidgetKey;
    /** Where to go when that widget is hidden. */
    go: () => void;
    tone?: string;
}

/** A check that could not be made, with the read to run again. */
export interface AttentionFailure {
    key: string;
    what: string;
    retry: () => void;
}

export interface AttentionModel {
    /** Any of the reads is still loading: the sentence shows its day and a skeleton. */
    pending: boolean;
    today: string;
    phrases: AttentionPhrase[];
    failures: AttentionFailure[];
    /** Nothing needs the reader and nothing failed to check. */
    quiet: boolean;
    /** The oldest feed sync, as an ISO instant; undefined when no feed has synced. */
    oldestSync: string | undefined;
    /** The "consistency checked ..." phrase of the quiet line (lower case). */
    checked: string;
    /** The consistency verdict read, for the narrow quiet line's capitalised form. */
    consistency: ReturnType<typeof useConsistencyState>['data'];
    /** Scrolls to and focuses the widget that lists a phrase, or goes where it is fixed when that widget is hidden. */
    focusOr: (widget: WidgetKey, go: () => void) => () => void;
}

/**
 * The Overview's attention sentence as data (the day, then what is broken and what is
 * waiting): the desktop header draws it as one sentence or a list of tap rows, a phone
 * page draws the rows only. Its horizons are fixed, so editing a widget never changes it.
 *
 * @param visible The widgets currently on screen, so a phrase can move focus to its list.
 */
export function useAttentionModel(visible: ReadonlySet<WidgetKey>): AttentionModel {
    const home = useHome();
    const navigate = useNavigate();
    const attention = useLedgerAttention();
    const agenda = useAgenda(home.ledgerId, home.today);
    const reminders = useReminderList(home.ledgerId);
    const schedules = useSchedules(home.ledgerId);
    const accounts = useRailAccounts(home.ledgerId);
    const feeds = useFeedConnections(home.ledgerId);
    const consistency = useConsistencyState(home.ledgerId);

    const pending = attention.isPending || agenda.isPending || reminders.isPending || schedules.isPending || accounts.isPending;

    const focusOr = (widget: WidgetKey, go: () => void) => () => {
        if (!visible.has(widget)) { go(); return; }
        const el = document.getElementById(widgetDomId(widget));
        el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        el?.focus({ preventScroll: true });
    };

    const phrases: AttentionPhrase[] = [];
    const failures: AttentionFailure[] = [];

    if (!pending) {
        // Problems: the rail's own count, so the two cannot disagree.
        const severity = attention.severityFor(home.ledgerId);
        const problems = attention.countFor(home.ledgerId) ?? 0;
        if (attention.isError) {
            failures.push({ key: 'problems', what: 'for problems', retry: attention.refetch });
        } else if (problems > 0) {
            phrases.push({
                key: 'problems',
                widget: 'problems',
                tone: severity === 'critical' ? 'text-state-danger' : 'text-state-warning',
                content: (
                    <>
                        <AttentionDot severity={severity} count={problems} context="This ledger" className="mr-1" />
                        {problems} problem{problems === 1 ? '' : 's'}
                    </>
                ),
                go: () => void navigate({ to: '/ledgers/$ledgerId/settings', params: { ledgerId: home.ledgerId }, search: { tab: 'notifications' } }),
            });
        }

        // To review: the rail's accounts read, real accounts only.
        if (accounts.isError) {
            failures.push({ key: 'review', what: 'the review queue', retry: () => void accounts.refetch() });
        } else {
            const review = reviewByAccount(accounts.data);
            if (review.total > 0) {
                const busiest = review.accounts[0]!;
                phrases.push({
                    key: 'review',
                    widget: 'review',
                    content: <>{review.total} to review</>,
                    go: () => void navigate({
                        to: '/ledgers/$ledgerId/accounts/$accountId',
                        params: { ledgerId: home.ledgerId, accountId: busiest.id },
                        search: { status: 'needs_review' },
                    }),
                });
            }
        }

        // Bills: overdue per series, and what a person has to post within the week.
        if (agenda.isError || reminders.isError || schedules.isError) {
            failures.push({
                key: 'bills', what: 'bills',
                retry: () => { void agenda.refetch(); void reminders.refetch(); void schedules.refetch(); },
            });
        } else {
            const toReminders = () => void navigate({ to: '/ledgers/$ledgerId/reminders', params: { ledgerId: home.ledgerId } });
            const overdue = overdueBySeries(agenda.data, reminders.data, home.today).length;
            const autoPostEnabled = schedules.data['reminder-auto-post']?.enabled === true;
            const due = dueWithin(agenda.data, home.today, HEADER_HORIZON_DAYS, autoPostEnabled).length;
            if (overdue > 0) phrases.push({ key: 'overdue', widget: 'bills', content: <>{overdue} overdue</>, go: toReminders });
            if (due > 0) {
                phrases.push({
                    key: 'due',
                    widget: 'bills',
                    content: <>{due} to post by {longDay(shiftDateInputValue(home.today, HEADER_HORIZON_DAYS))}</>,
                    go: toReminders,
                });
            }
        }
    }

    const oldestSync = (feeds.data ?? [])
        .map((f) => f.lastSyncedAt)
        .filter((t): t is string => t !== null)
        .sort()[0];

    return {
        pending,
        today: home.today,
        phrases,
        failures,
        quiet: phrases.length === 0 && failures.length === 0,
        oldestSync,
        checked: checkedPhrase(consistency.data),
        consistency: consistency.data,
        focusOr,
    };
}
