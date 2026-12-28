import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';

import { ProvenanceIcon } from '@/components/register/ProvenanceIcon';
import { TagColorsProvider } from '@/components/tags/TagColorsContext';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { buildAccountPathMap } from '@/lib/accountPath';
import { systemCategoryIds } from '@/lib/categoryChip';
import { cn } from '@/lib/cn';
import { formatLedgerDateCompact } from '@/lib/dates';
import type { LedgerEntry } from '@/lib/types';

import { reviewByAccount, reviewRemainders } from '../attention';
import { EntryAmount, EntryCategory } from '../EntryCells';
import { useHome, useWidgetFrame, widgetDomId } from '../homeContext';
import { useRailAccounts, useReviewEntries } from '../queries';
import { ReviewDialog } from '../ReviewDialog';
import { reviewRowFacts, reviewRowItems } from '../reviewRowFacts';
import { entryKey } from '../rows';
import { WidgetError } from '../WidgetPanel';
import { KebabSheet, PhoneWidgetPanel } from './PhoneWidgetPanel';
import { PHONE_TEXT_LINK, PhoneTextButton } from './phoneParts';

// A row is two lines at every phone width: the provenance mark, date, payee and amount, then the
// account, the category cell, Review… and the kebab. The rounded-at-import note is a line of its
// own under them. The lines are 36 and 44px, so a row is 80px.
const ROW = 'px-4 text-sm';
const LINE_ONE = 'flex min-h-control-36px items-center gap-x-3';
const LINE_TWO = 'flex min-h-control-44px items-center gap-x-3';
const LEAD = 'flex w-fixed-80px shrink-0 items-center gap-3';
const INDENT = 'w-fixed-80px shrink-0';

/** What opened the dialog in its row: its Review…, or Review… in its actions sheet. */
type Opener = 'review' | 'menu';

/** Where focus goes once the dialog closes: the row it was opened from, by key and place then. */
interface ReturnTarget {
    key: string;
    index: number;
    via: Opener;
    focused: HTMLElement | null;
}

const rowsOf = (panelId: string): HTMLElement[] => {
    const panel = document.getElementById(panelId);
    return panel ? Array.from(panel.querySelectorAll<HTMLElement>('li[data-review-row]')) : [];
};

const openerIn = (row: HTMLElement, via: Opener): HTMLElement | null =>
    via === 'menu'
        ? row.querySelector<HTMLElement>('button[aria-haspopup="dialog"]')
        : row.querySelector<HTMLElement>('[data-review-open]');

/**
 * To review on a phone: the desktop widget's head, per-account counts, rows, rounded-at-import
 * notes and "+N more" footer (the same read hooks and row facts), with each row in two lines, its
 * Review… (Open → for a viewer) and kebab at 44px, and the kebab opening an actions sheet.
 * Review… opens the same dialog the desktop does, which draws as a sheet on a phone.
 */
export function PhoneReviewWidget() {
    const home = useHome();
    const frame = useWidgetFrame();
    const rows = Number(frame.settings.rows ?? 5);
    const grouped = frame.settings.groupByAccount === true;
    const accounts = useRailAccounts(home.ledgerId);
    const review = useMemo(() => (accounts.data ? reviewByAccount(accounts.data) : null), [accounts.data]);
    const entries = useReviewEntries(home.ledgerId, rows, (review?.total ?? 0) > 0);
    const names = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.id, a.name])), [accounts.data]);
    const paths = useMemo(() => buildAccountPathMap(accounts.data ?? []), [accounts.data]);
    // The ledger's Uncategorized, whose chip is always neutral, as in the register.
    const systemIds = useMemo(() => systemCategoryIds(accounts.data), [accounts.data]);
    // One dialog at a time, here rather than in a row: a row leaves the list when its review
    // saves, and the dialog must outlive it to close itself.
    const [reviewing, setReviewing] = useState<LedgerEntry | null>(null);
    const closeReview = useCallback(() => setReviewing(null), []);
    const panelId = widgetDomId(frame.widget.id);
    const returnTo = useRef<ReturnTarget | null>(null);
    const openReview = useCallback((item: LedgerEntry, via: Opener) => {
        const key = entryKey(item);
        returnTo.current = { key, via, index: rowsOf(panelId).findIndex((r) => r.dataset.reviewRow === key), focused: null };
        setReviewing(item);
    }, [panelId]);

    // Focus goes back to what opened the dialog once it closes, and on to the row now in its
    // place when a saved review took its row out of the list (as the desktop's does).
    useEffect(() => {
        const target = returnTo.current;
        if (reviewing !== null || target === null) return;
        const drawn = rowsOf(panelId);
        if (target.focused === null) {
            const row = drawn.find((r) => r.dataset.reviewRow === target.key);
            const opener = row ? openerIn(row, target.via) : null;
            if (opener) {
                opener.focus();
                target.focused = opener;
                return;
            }
        } else {
            const active = document.activeElement;
            const lost = !target.focused.isConnected && (active === null || active === document.body);
            if (!lost) {
                if (active !== target.focused) returnTo.current = null;
                return;
            }
        }
        const next = drawn[Math.max(0, Math.min(target.index, drawn.length - 1))];
        ((next ? openerIn(next, target.via) : null) ?? document.getElementById(panelId))?.focus();
        returnTo.current = null;
    });

    const link = (
        <Link to="/ledgers/$ledgerId/accounts" params={{ ledgerId: home.ledgerId }} className="text-xs font-medium text-accent hover:underline">
            Registers →
        </Link>
    );

    // Rendered whatever the body shows: a refresh behind an open dialog may change it.
    const dialog = reviewing ? <ReviewDialog ledgerId={home.ledgerId} item={reviewing} onClose={closeReview} /> : null;

    if (accounts.isError) {
        return (
            <PhoneWidgetPanel title="To review" link={link}>
                <WidgetError what="the review queue" error={accounts.error} onRetry={() => void accounts.refetch()} />
                {dialog}
            </PhoneWidgetPanel>
        );
    }
    if (review === null) {
        return <PhoneWidgetPanel title="To review" link={link}><SkeletonRows rows={rows} label="Loading the review queue" /></PhoneWidgetPanel>;
    }

    const n = review.accounts.length;
    const title = review.total === 0
        ? 'To review'
        : <>To review <span className="font-normal text-text-muted">· {review.total} in {n} account{n === 1 ? '' : 's'}</span></>;

    if (review.total === 0) {
        return (
            <PhoneWidgetPanel title={title} link={link}>
                <p className="p-4 text-sm text-text-muted">Nothing to review · imports land here when a feed brings new rows.</p>
                {dialog}
            </PhoneWidgetPanel>
        );
    }

    const row = (item: LedgerEntry) => (
        <ReviewRow key={entryKey(item)} item={item} accountName={names.get(item.accountId)} paths={paths} systemIds={systemIds} onReview={openReview} />
    );

    return (
        <PhoneWidgetPanel title={title} link={link}>
            <ul className="flex flex-wrap gap-x-4 px-4 text-sm" aria-label="Rows to review by account">
                {review.accounts.map((a) => (
                    <li key={a.id}>
                        <Link
                            to="/ledgers/$ledgerId/accounts/$accountId"
                            params={{ ledgerId: home.ledgerId, accountId: a.id }}
                            search={{ status: 'needs_review' }}
                            className="flex min-h-control-44px items-center hover:underline"
                        >
                            {a.name}&nbsp;<span className="font-mono font-semibold tabular-nums">{a.count}</span>&nbsp;
                            <span className="text-accent">→</span>
                        </Link>
                    </li>
                ))}
            </ul>
            {entries.isError ? (
                <WidgetError what="the rows to review" error={entries.error} onRetry={() => void entries.refetch()} />
            ) : !entries.data ? (
                <SkeletonRows rows={rows} label="Loading the rows to review" />
            ) : (
                <TagColorsProvider ledgerId={home.ledgerId}>
                    {grouped ? (
                        <div>
                            {byAccount(entries.data.entries).map((g) => {
                                const name = names.get(g.accountId) ?? '—';
                                return (
                                    <section key={g.accountId} aria-label={name}>
                                        <h3 className="px-4 pt-2 text-[0.625rem] font-semibold uppercase tracking-wider text-text-subtle">{name}</h3>
                                        <ul className="divide-y divide-border/60">{g.entries.map(row)}</ul>
                                    </section>
                                );
                            })}
                        </div>
                    ) : (
                        <ul aria-label="Rows to review" className="divide-y divide-border/60">{entries.data.entries.map(row)}</ul>
                    )}
                    <Remainders accounts={reviewRemainders(review.accounts, entries.data.entries).accounts} />
                </TagColorsProvider>
            )}
            {dialog}
        </PhoneWidgetPanel>
    );
}

/** The list cut into one group per account, newest row first in each, the groups in the order
 *  of their newest rows. */
function byAccount(entries: readonly LedgerEntry[]): { accountId: string; entries: LedgerEntry[] }[] {
    const groups = new Map<string, LedgerEntry[]>();
    for (const e of entries) {
        const group = groups.get(e.accountId);
        if (group) group.push(e);
        else groups.set(e.accountId, [e]);
    }
    return [...groups].map(([accountId, list]) => ({ accountId, entries: list }));
}

/** "+N more: <account> N →": what the list leaves out, per account, each a 44px link to that
 *  register's Needs review view. Nothing when the list shows every row. */
function Remainders({ accounts }: { accounts: readonly { id: string; name: string; count: number }[] }) {
    const home = useHome();
    if (accounts.length === 0) return null;
    const total = accounts.reduce((sum, a) => sum + a.count, 0);
    return (
        <p className="flex flex-wrap items-center gap-x-2 border-t border-border/60 px-4 text-xs text-text-muted">
            <span>+{total} more:</span>
            {accounts.map((a) => (
                <Link
                    key={a.id}
                    to="/ledgers/$ledgerId/accounts/$accountId"
                    params={{ ledgerId: home.ledgerId, accountId: a.id }}
                    search={{ status: 'needs_review' }}
                    className={PHONE_TEXT_LINK}
                >
                    {a.name}&nbsp;<span className="font-mono font-semibold tabular-nums">{a.count}</span>&nbsp;→
                </Link>
            ))}
        </p>
    );
}

function ReviewRow({ item, accountName, paths, systemIds, onReview }: {
    item: LedgerEntry;
    accountName: string | undefined;
    paths: ReadonlyMap<string, string>;
    /** The ledger's system category ids (its Uncategorized): a neutral chip. */
    systemIds: ReadonlySet<string>;
    onReview: (item: LedgerEntry, via: Opener) => void;
}) {
    const home = useHome();
    const navigate = useNavigate();
    const { row, name, rounded, register: { accountId } } = reviewRowFacts(item);
    const register = { ledgerId: home.ledgerId, accountId };
    const openRegister = () => void navigate({
        to: '/ledgers/$ledgerId/accounts/$accountId', params: register, search: { focus: row.headerId },
    });
    const items = reviewRowItems(home.canEdit, { onReview: () => onReview(item, 'menu'), onOpenRegister: openRegister });

    return (
        <li className={ROW} data-review-row={entryKey(item)}>
            <div className={LINE_ONE}>
                <span className={LEAD}>
                    <ProvenanceIcon origin={row.origin} providerKey={row.providerKey} isMergeWinner={row.isMergeWinner} />
                    <span className="font-mono text-xs tabular-nums text-text-subtle">{formatLedgerDateCompact(row.postedAt)}</span>
                </span>
                <span className="min-w-0 flex-1 truncate" title={row.payee ?? undefined}>
                    {row.payee ?? <span className="text-text-subtle">—</span>}
                </span>
                <span className="shrink-0 text-right"><EntryAmount item={item} /></span>
            </div>
            <div className={LINE_TWO}>
                <span aria-hidden className={INDENT} />
                <span className="max-w-[40%] min-w-0 shrink-0 truncate text-xs text-text-muted" title={accountName}>{accountName ?? '—'}</span>
                <span className="flex min-w-0 flex-1 flex-col items-start gap-1"><EntryCategory item={item} paths={paths} systemIds={systemIds} /></span>
                {/* One trailing group, with no gap between its two targets and the kebab's empty
                    right side in the row's padding, so the category keeps the width. */}
                <span className="-mr-3 flex shrink-0 items-center">
                    {home.canEdit ? (
                        <PhoneTextButton data-review-open="" onClick={() => onReview(item, 'review')}>Review…</PhoneTextButton>
                    ) : (
                        <Link
                            to="/ledgers/$ledgerId/accounts/$accountId"
                            params={register}
                            search={{ focus: row.headerId }}
                            className={PHONE_TEXT_LINK}
                            data-review-open=""
                        >
                            Open →
                        </Link>
                    )}
                    <KebabSheet label={`Actions for ${name}`} title={name} items={items} />
                </span>
            </div>
            {/* After the amount in reading order, so it is read with the row and seen without
                hovering; at the note size, under the row. */}
            {rounded !== null ? (
                <p className={cn('pb-2 text-right text-text-muted', PHONE_FIELD_TEXT.note)}>{rounded}</p>
            ) : null}
        </li>
    );
}
