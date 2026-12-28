import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';
import { Link } from '@tanstack/react-router';

import { SkeletonRows } from '@/components/ui/Skeleton';
import { fetchSecurities, fetchSnapshots, syncFeedConnection } from '@/lib/api';
import { formatLedgerDateCompact, formatLedgerDateTime } from '@/lib/dates';
import { formatRelative } from '@/lib/ledgerOperationDisplay';
import { invalidateLedgerRegister } from '@/lib/registerInvalidation';
import type { FeedConnectionSummary } from '@/lib/types';

import { useHome } from '../homeContext';
import { useConsistencyState, useFeedConnections, useSchedules } from '../queries';
import { WidgetError } from '../WidgetPanel';
import { PhoneWidgetPanel } from './PhoneWidgetPanel';
import { PHONE_TEXT_LINK, PhoneTextButton } from './phoneParts';

/** A feed's status as a word. Only a status that is not ok takes a state colour. */
const STATUS: Record<string, { word: string; tone: string }> = {
    active: { word: 'ok', tone: 'text-text-muted' },
    needs_reauth: { word: 'needs re-auth', tone: 'text-state-warning' },
    error: { word: 'error', tone: 'text-state-danger' },
    disconnected: { word: 'disconnected', tone: 'text-state-danger' },
};

/** A fact row's name and a feed row's name: a link, at least 44px tall. */
const NAME_LINK = 'flex min-h-control-44px items-center hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * Feeds & checks on a phone: the desktop widget's facts and words (each bank feed, then Prices,
 * Auto-post, Backup and Checks), every row a 44px target, with Sync now and Reconnect → at 44px.
 * A viewer gets links and facts only. The reads and the sync are the desktop widget's own.
 */
export function PhoneFeedsChecksWidget() {
    const home = useHome();
    const feeds = useFeedConnections(home.ledgerId);
    const schedules = useSchedules(home.ledgerId);
    const consistency = useConsistencyState(home.ledgerId);
    const snapshots = useQuery({ queryKey: ['snapshots', home.ledgerId], queryFn: () => fetchSnapshots(home.ledgerId) });
    const securities = useQuery({ queryKey: ['securities', home.ledgerId], queryFn: () => fetchSecurities(home.ledgerId) });

    const link = (
        <Link to="/ledgers/$ledgerId/settings" params={{ ledgerId: home.ledgerId }} className="text-xs font-medium text-accent hover:underline">
            Settings →
        </Link>
    );
    const failed = [feeds, schedules, consistency, snapshots, securities].find((q) => q.isError);
    if (failed) {
        return (
            <PhoneWidgetPanel title="Feeds & checks" link={link}>
                <WidgetError
                    what="feeds and checks"
                    error={failed.error}
                    onRetry={() => [feeds, schedules, consistency, snapshots, securities].forEach((q) => void q.refetch())}
                />
            </PhoneWidgetPanel>
        );
    }
    if (!feeds.data || !schedules.data || !consistency.data || !snapshots.data || !securities.data) {
        return <PhoneWidgetPanel title="Feeds & checks" link={link}><SkeletonRows rows={6} label="Loading feeds and checks" /></PhoneWidgetPanel>;
    }

    const quotes = schedules.data['quote-refresh'];
    const autoPost = schedules.data['reminder-auto-post'];
    const held = securities.data.filter((s) => s.totalQuantity !== 0 && s.latestPriceAsOf !== null);
    const oldestPrice = held.length === 0 ? null : held.map((s) => s.latestPriceAsOf!).sort()[0]!;
    const lastSnapshot = snapshots.data[0]?.createdAt ?? null;
    const state = consistency.data;
    const connections = feeds.data;

    return (
        <PhoneWidgetPanel title="Feeds & checks" link={link}>
            <ul className="divide-y divide-border/60 text-sm">
                {connections.length === 0 ? (
                    <li className="flex min-h-control-44px flex-wrap items-center px-4 text-text-muted">
                        No bank feeds connected
                        {home.isOwner ? (
                            <>
                                {' · '}
                                <Link to="/ledgers/$ledgerId/settings" params={{ ledgerId: home.ledgerId }} search={{ tab: 'feeds' }} className={PHONE_TEXT_LINK}>
                                    Connect →
                                </Link>
                            </>
                        ) : null}
                    </li>
                ) : connections.map((f) => <FeedRow key={f.id} feed={f} />)}
                <FactRow
                    name="Prices"
                    to={{ kind: 'settings', tab: 'quotes' }}
                    fact={quotes?.lastSuccessAt ? `refreshed ${formatRelative(quotes.lastSuccessAt)}` : 'not refreshed yet'}
                    detail={oldestPrice ? `oldest price used ${formatLedgerDateCompact(oldestPrice).replaceAll(' ', '\u00a0')}` : null}
                />
                <FactRow
                    name="Auto-post"
                    to={{ kind: 'reminders' }}
                    fact={!autoPost?.enabled ? 'off' : autoPost.lastRunAt ? `ran ${formatRelative(autoPost.lastRunAt)}` : 'not run yet'}
                />
                <FactRow
                    name="Backup"
                    to={{ kind: 'settings', tab: 'snapshots' }}
                    fact={lastSnapshot ? `last snapshot ${formatRelative(lastSnapshot)}` : 'no snapshot yet'}
                />
                <FactRow
                    name="Checks"
                    to={{ kind: 'settings', tab: 'general' }}
                    fact={!state?.lastCheckedAt || state.healthy === null ? 'not checked yet'
                        : state.healthy ? `consistent · ${formatRelative(state.lastCheckedAt)}`
                        : `${state.failingProjections.length} disagree · ${formatRelative(state.lastCheckedAt)}`}
                    tone={state?.healthy === false ? 'text-state-warning' : undefined}
                />
            </ul>
        </PhoneWidgetPanel>
    );
}

function FeedRow({ feed }: { feed: FeedConnectionSummary }) {
    const home = useHome();
    const queryClient = useQueryClient();
    const status = STATUS[feed.status] ?? { word: feed.status, tone: 'text-state-warning' };
    const sync = useMutation({
        mutationFn: () => syncFeedConnection(home.ledgerId, feed.id),
        onSuccess: () => {
            invalidateLedgerRegister(queryClient, home.ledgerId);
            void queryClient.invalidateQueries({ queryKey: ['feed-connections', home.ledgerId] });
            void queryClient.invalidateQueries({ queryKey: ['ledger-operations', home.ledgerId] });
        },
    });
    const name = feed.institutionName ?? 'SimpleFIN';
    const lastSynced = feed.lastSyncedAt ? formatRelative(feed.lastSyncedAt) : 'never synced';

    return (
        <li className="flex flex-wrap items-center gap-x-2 px-4">
            <Link
                to="/ledgers/$ledgerId/settings"
                params={{ ledgerId: home.ledgerId }}
                search={{ tab: 'feeds' }}
                className={`${NAME_LINK} min-w-0 flex-1 truncate`}
                title={feed.lastSyncedAt ? `${name} · last synced ${formatLedgerDateTime(feed.lastSyncedAt)}` : name}
            >
                {name}
            </Link>
            <span className={status.tone}>{status.word}</span>
            <span className="text-xs text-text-muted">{lastSynced}</span>
            {home.canEdit && feed.status === 'active' ? (
                <PhoneTextButton pending={sync.isPending} pendingLabel="Syncing…" onClick={() => sync.mutate()}>
                    Sync now
                </PhoneTextButton>
            ) : null}
            {home.isOwner && feed.status === 'needs_reauth' ? (
                <Link to="/ledgers/$ledgerId/settings" params={{ ledgerId: home.ledgerId }} search={{ tab: 'feeds' }} className={PHONE_TEXT_LINK}>
                    Reconnect →
                </Link>
            ) : null}
        </li>
    );
}

type FactDestination = { kind: 'settings'; tab: 'quotes' | 'snapshots' | 'general' } | { kind: 'reminders' };

function FactRow({ name, to, fact, detail, tone }: {
    name: string;
    to: FactDestination;
    fact: string;
    detail?: string | null;
    tone?: string;
}) {
    const home = useHome();
    const nameClass = `${NAME_LINK} w-fixed-80px shrink-0`;
    return (
        <li className="flex flex-wrap items-baseline gap-x-2 px-4">
            {to.kind === 'reminders' ? (
                <Link to="/ledgers/$ledgerId/reminders" params={{ ledgerId: home.ledgerId }} className={nameClass}>{name}</Link>
            ) : (
                <Link
                    to="/ledgers/$ledgerId/settings"
                    params={{ ledgerId: home.ledgerId }}
                    // General is named too: on a phone an address with no tab is the section index, so
                    // the desktop twin's "no key for General" would land the reader there (ADR-0135,
                    // the section routes).
                    search={{ tab: to.tab }}
                    className={nameClass}
                >
                    {name}
                </Link>
            )}
            {/* One run of text, so a detail that wraps flows on after the fact rather than
                starting a line with its separator. */}
            <span className="min-w-0 flex-1 self-start pt-3 pb-1">
                <span className={tone ?? 'text-text-muted'}>{fact}</span>
                {detail ? <span className="text-xs text-text-muted"> · {detail}</span> : null}
            </span>
        </li>
    );
}
