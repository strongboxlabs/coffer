import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { fetchCurrentUser } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatInstantDateCompact, formatLedgerDateTime } from '@/lib/dates';
import type { OutstandingProblem, Schedule } from '@/lib/types';
import { useLedgerAttention } from '@/lib/useLedgerAttention';

import { checkedPhrase, problemDestination, type ProblemDestination } from '../attention';
import { useHome, useWidgetFrame } from '../homeContext';
import { useConsistencyState, useOutstanding, useSchedules } from '../queries';
import { WidgetError } from '../WidgetPanel';
import { PhoneWidgetPanel } from './PhoneWidgetPanel';
import { PHONE_TEXT_LINK } from './phoneParts';

const MAX_ROWS = 5;

/**
 * Problems on a phone: the desktop widget's rows and words (the Critical or Warning
 * word, the summary, "since <date>", the last good run of a job), each with its destination link
 * as a row of its own at 44px. Up to five rows, then "+N more · All notices →". The data and
 * the count are the desktop widget's, so the header's "N problems" and this panel agree.
 */
export function PhoneProblemsWidget() {
    const home = useHome();
    const frame = useWidgetFrame();
    const attention = useLedgerAttention();
    const count = attention.countFor(home.ledgerId) ?? (attention.isPending ? undefined : 0);
    const outstanding = useOutstanding(home.ledgerId, count);
    const consistency = useConsistencyState(home.ledgerId);
    const schedules = useSchedules(home.ledgerId);
    const me = useQuery({ queryKey: ['me'], queryFn: fetchCurrentUser });

    const link = (
        <Link to="/ledgers/$ledgerId/settings" params={{ ledgerId: home.ledgerId }} search={{ tab: 'notifications' }} className="text-xs font-medium text-accent hover:underline">
            All notices →
        </Link>
    );
    const title = count ? `Problems · ${count}` : 'Problems';

    if (attention.isError) {
        return (
            <PhoneWidgetPanel title="Problems" link={link}>
                <WidgetError what="problems" error={new Error('The attention check failed.')} onRetry={attention.refetch} />
            </PhoneWidgetPanel>
        );
    }
    if (count === undefined || (count > 0 && outstanding.isPending)) {
        return (
            <PhoneWidgetPanel title={title} link={link}>
                <SkeletonRows rows={1} label="Loading problems" rowClassName="h-fixed-40px" />
            </PhoneWidgetPanel>
        );
    }
    if (count === 0) {
        const collapse = frame.settings.collapseWhenClear !== false;
        return (
            <PhoneWidgetPanel title={title} link={link}>
                <p className={collapse ? cn('px-4 py-2 text-text-muted', PHONE_FIELD_TEXT.note) : 'p-4 text-sm text-text-muted'}>
                    No open problems · {checkedPhrase(consistency.data)}
                </p>
            </PhoneWidgetPanel>
        );
    }
    if (outstanding.isError) {
        return (
            <PhoneWidgetPanel title={title} link={link}>
                <WidgetError what="problems" error={outstanding.error} onRetry={() => void outstanding.refetch()} />
            </PhoneWidgetPanel>
        );
    }

    const rows = outstanding.data ?? [];
    return (
        <PhoneWidgetPanel title={title} link={link}>
            <ul className="divide-y divide-border/60">
                {rows.slice(0, MAX_ROWS).map((p) => (
                    <ProblemRow
                        key={p.subjectKey}
                        problem={p}
                        lastSuccessAt={lastSuccessFor(p, schedules.data)}
                        canEdit={home.canEdit}
                        isAdmin={me.data?.isAdmin === true}
                    />
                ))}
            </ul>
            {rows.length > MAX_ROWS ? (
                <p className="flex flex-wrap items-center gap-x-1 border-t border-border/60 px-4 text-xs text-text-muted">
                    +{rows.length - MAX_ROWS} more ·
                    <Link
                        to="/ledgers/$ledgerId/settings"
                        params={{ ledgerId: home.ledgerId }}
                        search={{ tab: 'notifications' }}
                        className={PHONE_TEXT_LINK}
                    >
                        All notices →
                    </Link>
                </p>
            ) : null}
        </PhoneWidgetPanel>
    );
}

/** The job behind a subject, when it is one: its last good run is the useful detail. */
function lastSuccessFor(p: OutstandingProblem, schedules: Record<string, Schedule> | undefined): string | null {
    const job = p.subjectKey.slice(0, -1);
    return schedules?.[job]?.lastSuccessAt ?? null;
}

function ProblemRow({ problem, lastSuccessAt, canEdit, isAdmin }: {
    problem: OutstandingProblem;
    lastSuccessAt: string | null;
    canEdit: boolean;
    isAdmin: boolean;
}) {
    const critical = problem.severity === 'critical';
    const destination = problemDestination(problem.subjectKey, problem.eventKey);
    return (
        <li className="px-4 pt-2 text-sm">
            <p className="flex flex-wrap items-baseline gap-x-2">
                <span className={critical ? 'text-xs font-medium text-state-danger' : 'text-xs font-medium text-state-warning'}>
                    {critical ? 'Critical' : 'Warning'}
                </span>
                <span className="min-w-0">
                    {problem.summary}
                    <span className="text-text-muted"> · since {formatInstantDateCompact(problem.firstUnresolvedAt)}</span>
                </span>
            </p>
            {lastSuccessAt ? (
                <p className="text-xs text-text-muted">last success {formatLedgerDateTime(lastSuccessAt)}</p>
            ) : null}
            <DestinationLink destination={destination} canEdit={canEdit} isAdmin={isAdmin} />
        </li>
    );
}

/**
 * The link to the page that fixes a problem, as a 44px row. A viewer can read the page but not
 * act on it, so every link reads "Details →" for them; the backups page is admin-only, so for
 * anyone else it is named but not linked (as on the desktop).
 */
function DestinationLink({ destination, canEdit, isAdmin }: {
    destination: ProblemDestination;
    canEdit: boolean;
    isAdmin: boolean;
}) {
    const home = useHome();
    const className = 'flex min-h-control-44px items-center text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';
    if (destination.kind === 'reminders') {
        return (
            <Link to="/ledgers/$ledgerId/reminders" params={{ ledgerId: home.ledgerId }} className={className}>
                {canEdit ? 'Reminders →' : 'Details →'}
            </Link>
        );
    }
    if (destination.kind === 'system-backups') {
        return isAdmin
            ? <Link to="/system" search={{ tab: 'backups' }} className={className}>{canEdit ? 'Backups →' : 'Details →'}</Link>
            : <span className="flex min-h-control-44px items-center text-xs text-text-muted">System → Backups</span>;
    }
    const label = !canEdit ? 'Details →'
        : destination.check ? 'Check and repair →'
        : destination.tab === 'feeds' ? 'Bank feeds →'
        : destination.tab === 'quotes' ? 'Quotes →'
        : destination.tab === 'snapshots' ? 'Snapshots →'
        : 'Notifications →';
    return (
        <Link
            to="/ledgers/$ledgerId/settings"
            params={{ ledgerId: home.ledgerId }}
            search={{
                // General is named too: on a phone an address with no tab is the section index
                // (ADR-0135, the section routes), where the desktop twin writes no key.
                tab: destination.tab,
                ...(destination.check && canEdit ? { check: true as const } : {}),
            }}
            className={className}
        >
            {label}
        </Link>
    );
}
