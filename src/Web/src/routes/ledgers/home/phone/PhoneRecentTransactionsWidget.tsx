import { useMemo } from 'react';
import { Link } from '@tanstack/react-router';

import { SkeletonRows } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TagColorsProvider } from '@/components/tags/TagColorsContext';
import type { EntriesDirection } from '@/lib/api';
import { buildAccountPathMap } from '@/lib/accountPath';
import { systemCategoryIds } from '@/lib/categoryChip';
import { cn } from '@/lib/cn';
import { formatLedgerDateCompact } from '@/lib/dates';
import type { LedgerEntry } from '@/lib/types';

import { registerRowChrome } from '../../register/shell/registerRowChrome';
import { resolveRowStatus } from '../../register/shell/registerStatus';
import { EntryAmount, EntryCategory } from '../EntryCells';
import { useHome, useWidgetFrame } from '../homeContext';
import { useRailAccounts, useRecentEntries } from '../queries';
import { entryKey, shownRow } from '../rows';
import { WidgetError } from '../WidgetPanel';
import { PhoneWidgetPanel } from './PhoneWidgetPanel';
import { PHONE_TEXT_LINK } from './phoneParts';

const HEAD: Record<EntriesDirection, string> = { all: 'all accounts', outflow: 'outflows', inflow: 'inflows' };

/**
 * Recent transactions on a phone: the desktop widget's entries and words, each row two lines (the
 * status badge, date, payee and amount; then the account and the category cell) and the whole row
 * one link, at least 44px tall, to its register at the entry. Nothing is edited here. A row
 * awaiting review carries the register's needs-review chrome.
 */
export function PhoneRecentTransactionsWidget() {
    const home = useHome();
    const frame = useWidgetFrame();
    const rows = Number(frame.settings.rows ?? 10);
    const direction = (String(frame.settings.direction ?? 'all')) as EntriesDirection;
    const entries = useRecentEntries(home.ledgerId, home.today, rows, direction);
    const accounts = useRailAccounts(home.ledgerId);
    const names = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.id, a.name])), [accounts.data]);
    const paths = useMemo(() => buildAccountPathMap(accounts.data ?? []), [accounts.data]);
    // The ledger's Uncategorized, whose chip is always neutral, as in the register.
    const systemIds = useMemo(() => systemCategoryIds(accounts.data), [accounts.data]);

    const registers = (
        <Link to="/ledgers/$ledgerId/accounts" params={{ ledgerId: home.ledgerId }} className="text-xs font-medium text-accent hover:underline">
            Registers →
        </Link>
    );
    const title = <>Recent transactions <span className="font-normal text-text-muted">· {HEAD[direction] ?? HEAD.all}</span></>;

    if (entries.isError) {
        return (
            <PhoneWidgetPanel title={title} link={registers}>
                <WidgetError what="recent transactions" error={entries.error} onRetry={() => void entries.refetch()} />
            </PhoneWidgetPanel>
        );
    }
    if (!entries.data) {
        return <PhoneWidgetPanel title={title} link={registers}><SkeletonRows rows={rows} label="Loading recent transactions" /></PhoneWidgetPanel>;
    }

    return (
        <PhoneWidgetPanel title={title} link={registers}>
            {entries.data.entries.length === 0 ? (
                <p className="flex flex-wrap items-center gap-x-1 p-4 text-sm text-text-muted">
                    No transactions yet ·
                    <Link to="/ledgers/$ledgerId/accounts" params={{ ledgerId: home.ledgerId }} className={PHONE_TEXT_LINK}>
                        Registers →
                    </Link>
                </p>
            ) : (
                <TagColorsProvider ledgerId={home.ledgerId}>
                    <ul aria-label="Recent transactions" className="divide-y divide-border/60">
                        {entries.data.entries.map((item) => (
                            <EntryRow key={entryKey(item)} item={item} accountName={names.get(item.accountId)} paths={paths} systemIds={systemIds} />
                        ))}
                    </ul>
                </TagColorsProvider>
            )}
        </PhoneWidgetPanel>
    );
}

function EntryRow({ item, accountName, paths, systemIds }: {
    item: LedgerEntry;
    accountName: string | undefined;
    paths: ReadonlyMap<string, string>;
    /** The ledger's system category ids (its Uncategorized): a neutral chip. */
    systemIds: ReadonlySet<string>;
}) {
    const home = useHome();
    const row = shownRow(item.entry);
    const status = resolveRowStatus(row, localDate(home.today));
    const chrome = registerRowChrome({ focused: false, needsReview: row.needsReview });

    return (
        <li>
            <Link
                to="/ledgers/$ledgerId/accounts/$accountId"
                params={{ ledgerId: home.ledgerId, accountId: item.accountId }}
                search={{ focus: row.headerId }}
                className={cn(
                    'block min-h-control-44px px-4 py-1 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
                    chrome.bgClass,
                )}
                style={chrome.boxShadow ? { boxShadow: chrome.boxShadow } : undefined}
                title={row.needsReview ? 'Needs review' : undefined}
            >
                <span className="flex min-h-control-36px items-center gap-x-3">
                    <span className="flex w-fixed-80px shrink-0 items-center gap-3">
                        <StatusBadge status={status} className="shrink-0" />
                        <span className="font-mono text-xs tabular-nums text-text-subtle">{formatLedgerDateCompact(row.postedAt)}</span>
                    </span>
                    {row.needsReview ? <span className="sr-only">Needs review</span> : null}
                    <span className="min-w-0 flex-1 truncate" title={row.payee ?? undefined}>
                        {row.payee ?? <span className="text-text-subtle">—</span>}
                    </span>
                    <span className="shrink-0 text-right"><EntryAmount item={item} /></span>
                </span>
                <span className="flex items-center gap-x-3 pb-1">
                    <span aria-hidden className="w-fixed-80px shrink-0" />
                    <span className="min-w-0 max-w-[40%] shrink-0 truncate text-xs text-text-muted" title={accountName}>{accountName ?? '—'}</span>
                    <span className="flex min-w-0 flex-1 flex-col items-start gap-1"><EntryCategory item={item} paths={paths} systemIds={systemIds} /></span>
                </span>
            </Link>
        </li>
    );
}

/** `YYYY-MM-DD` as a local date, the form the register's status rule reads. */
function localDate(day: string): Date {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y!, m! - 1, d!);
}
