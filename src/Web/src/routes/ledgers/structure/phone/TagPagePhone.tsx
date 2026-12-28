import { useState } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { Funnel, Search } from 'lucide-react';

import { useEffectiveLedger } from '@/components/useEffectiveLedger';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { MainArea } from '@/components/ui/SidebarLayout';
import { cn } from '@/lib/cn';
import { formatLedgerDate } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { formatCurrency } from '@/lib/money';
import { useHideRail } from '@/lib/shellChrome';
import type { TagDto, TagTransactionLine } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';

import { PhoneFieldScope } from '../../phone/PhoneFieldScope';
import { TableFilterSheet } from '../../phone/TableFilterSheet';
import { NO_TABLE_FILTER, tableFilterCount, type TableFilterValue } from '../../phone/tableFilterModel';
import { WindowedList, useWindowedList } from '../../phone/useWindowedList';
import { PhoneTitleBar } from '../../register/investment/phone/PhoneControls';
import { mergeSummaryText } from '../../settings/mergeSummary';
import { TagEditSheet, TagMergeSheet } from '../../settings/phone/TagSheets';
import { transactionCountLabel } from '../rowStyles';
import { useTagPage } from '../useTagPage';
import { PhoneListError, PhoneListLoading } from './PhoneStructureStates';

/** The tag's colour dot, the desktop's 12px round mark; a tag with no colour draws the grey one. */
function TagDot({ tag }: { tag: TagDto }) {
    return (
        <span
            aria-hidden
            className={cn('size-dot-lg shrink-0 rounded-full border border-border/50', tag.color ? '' : 'bg-surface-hover')}
            style={tag.color ? { backgroundColor: tag.color } : undefined}
        />
    );
}

/**
 * `/ledgers/:ledgerId/tags/:tagId` on a phone (ADR-0135, ADR-0111 D6): what one tag labels, across every
 * account. The desktop page's other drawing over the same hook (`useTagPage`: the tag, the filters with
 * the search debounced, the lines a page at a time, the flows open over the page, the merge's
 * confirmation), so the two layouts read and refresh the same things.
 *
 * What it draws: a title bar whose crumb is `Tags / <name>` and whose back goes to the Tags tab; the
 * colour dot with the desktop's sentence ("N transactions carry this tag.") and, for an editor, "Edit
 * tag…" (Edit and Merge are the Tags tab's sheets); the search and a Filter button opening the table
 * filter (Account, From and To, held as a draft and applied by Done); one card per line in the desktop's
 * column facts: the payee (a link to the line in its account's register), the amount in the line's own
 * currency in the default text colour with its minus, the date and the account, the other side's
 * account name in muted text and the line's other tags; then "Showing N so far" and Load more (50 a page).
 * The desktop's words for a tag that is gone, a read that failed, nothing tagged and nothing matching
 * stand. The cards are windowed against the page's scroll container.
 */
export function TagPagePhone() {
    useHideRail();
    // The rail is what remembers the last ledger on the desktop, and it is not drawn here: the
    // same hook writes the memory, so a reload of the page comes back to this ledger.
    useEffectiveLedger();
    const { ledgerId, tagId } = useParams({ strict: false }) as { ledgerId: string; tagId: string };
    const { canEdit } = useLedgerRole(ledgerId);
    const page = useTagPage(ledgerId, tagId);
    const {
        tagsQuery, tags, tag, accountOptions, search, setSearch, accountId, setAccountId,
        dateFrom, setDateFrom, dateTo, setDateTo, filtered, clearFilters, linesQuery, lines,
        dialog, setDialog, mergeNotice, setMergeNotice, onSaved, onMergeSaved, gone, tagFailed,
    } = page;
    const { scrollParent, scrollRef } = useWindowedList();
    const [filtering, setFiltering] = useState(false);

    const applied: TableFilterValue = { ...NO_TABLE_FILTER, dateFrom, dateTo, singles: { account: accountId } };
    const filterCount = tableFilterCount(applied);

    return (
        <MainArea>
            <PhoneTitleBar
                ledgerId={ledgerId}
                ledgerName={null}
                accountName={gone ? 'Tag not found' : (tag?.name ?? 'Tag')}
                trail={[{ label: 'Tags', to: { to: '/ledgers/$ledgerId/tags', params: { ledgerId } } }]}
                backTo={{ to: '/ledgers/$ledgerId/tags', params: { ledgerId } }}
                onSelect={null}
                onMore={null}
            />
            <div className="relative min-h-0 flex-1">
                <div
                    ref={scrollRef}
                    role="region"
                    aria-label="Tag transactions"
                    tabIndex={-1}
                    className="absolute inset-0 overflow-y-auto focus-visible:outline-none"
                >
                    <PhoneFieldScope>
                        <div className="space-y-3 pb-6 pt-3">
                            {/* What a merge did, said where the reader is. The tag merged away is gone as soon
                                as the list refreshes, and this page is the one that has it. */}
                            {mergeNotice !== null ? (
                                <p
                                    role="status"
                                    className="mx-4 rounded border border-border bg-surface-muted/40 px-3 py-2 text-[0.8125rem] text-text-muted"
                                >
                                    {mergeNotice}
                                </p>
                            ) : null}
                            {gone ? (
                                <div className="px-4">
                                    <EmptyState
                                        message="That tag no longer exists"
                                        hint="It was deleted or merged into another tag."
                                        action={(
                                            <Link
                                                to="/ledgers/$ledgerId/tags"
                                                params={{ ledgerId }}
                                                className="inline-flex min-h-control-48px items-center rounded px-3 text-base font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                            >
                                                Back to Tags
                                            </Link>
                                        )}
                                    />
                                </div>
                            ) : (
                                <>
                                    <div className="flex items-center justify-between gap-3 px-4">
                                        <div className="flex min-w-0 items-center gap-2">
                                            {tag ? <TagDot tag={tag} /> : null}
                                            {tagFailed ? null : (
                                                <p className="text-[0.8125rem] text-text-muted">
                                                    {tag === undefined
                                                        ? 'Loading…'
                                                        : tag.transactionCount === 0
                                                            ? 'No transaction carries this tag yet.'
                                                            : `${transactionCountLabel(tag.transactionCount)} ${tag.transactionCount === 1 ? 'carries' : 'carry'} this tag.`}
                                                </p>
                                            )}
                                        </div>
                                        {canEdit && tag ? (
                                            <button
                                                type="button"
                                                onClick={() => setDialog({ kind: 'edit' })}
                                                className="flex min-h-control-44px flex-none items-center rounded px-2 text-[0.9375rem] font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                            >
                                                Edit tag…
                                            </button>
                                        ) : null}
                                    </div>

                                    {tagFailed ? (
                                        <PhoneListError
                                            message={errorMessage(tagsQuery.error, 'Could not load this tag.')}
                                            onRetry={() => void tagsQuery.refetch()}
                                        />
                                    ) : null}

                                    <div className="flex items-center gap-2 px-4">
                                        <div className="relative min-w-0 flex-1">
                                            <Search
                                                aria-hidden
                                                className="pointer-events-none absolute left-3 top-1/2 size-icon-md -translate-y-1/2 text-text-subtle"
                                            />
                                            {/* The register's search box: the server matches what the register's
                                                search does, the other side being the Category column's. */}
                                            <Input
                                                type="search"
                                                aria-label="Search transactions"
                                                placeholder="Search…"
                                                title="Search payee, memo, check #, category, or tag"
                                                value={search}
                                                onChange={(e) => setSearch(e.target.value)}
                                                className="pl-10"
                                            />
                                        </div>
                                        <button
                                            type="button"
                                            aria-label={filterCount > 0 ? `Filter · ${filterCount}` : 'Filter'}
                                            aria-haspopup="dialog"
                                            onClick={() => setFiltering(true)}
                                            className={cn(
                                                'relative flex size-control-48px flex-none items-center justify-center rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                                filterCount > 0
                                                    ? 'border-accent bg-accent-soft text-accent'
                                                    : 'border-border bg-surface text-text',
                                            )}
                                        >
                                            <Funnel className="size-icon-lg" aria-hidden />
                                            {filterCount > 0 ? (
                                                <span
                                                    aria-hidden
                                                    className="absolute -right-1.5 -top-1.5 flex h-control-20px min-w-control-20px items-center justify-center rounded-full border border-accent bg-accent-soft px-1 text-[0.8125rem] text-accent"
                                                >
                                                    {filterCount}
                                                </span>
                                            ) : null}
                                        </button>
                                    </div>

                                    {linesQuery.isError ? (
                                        <PhoneListError
                                            message={errorMessage(linesQuery.error, 'Could not load this tag’s transactions.')}
                                            onRetry={() => void linesQuery.refetch()}
                                        />
                                    ) : linesQuery.isPending ? (
                                        <PhoneListLoading noun="transactions" />
                                    ) : lines.length === 0 ? (
                                        <div className="px-4">
                                            <EmptyState
                                                message={filtered ? 'No transaction matches' : 'Nothing is tagged with this yet'}
                                                hint={filtered
                                                    ? 'Loosen the search or the dates, or clear them to see every transaction with this tag.'
                                                    : 'Add the tag to a transaction in its register and it will be listed here.'}
                                                action={filtered
                                                    ? <Button type="button" variant="secondary" size="touch" onClick={clearFilters}>Clear filters</Button>
                                                    : undefined}
                                            />
                                        </div>
                                    ) : (
                                        <>
                                            <WindowedList
                                                rows={lines}
                                                getRowKey={(line) => line.legId}
                                                renderRow={(line) => (
                                                    <div className="px-4 pb-2">
                                                        <LineCard line={line} ledgerId={ledgerId} thisTag={tag} />
                                                    </div>
                                                )}
                                                scrollParent={scrollParent}
                                            />
                                            {linesQuery.hasNextPage ? (
                                                <div className="px-4">
                                                    <div className="flex items-center justify-between gap-3 rounded border border-border bg-surface px-3 py-2.5 text-[0.8125rem] text-text-muted">
                                                        <span>Showing {lines.length} so far</span>
                                                        <Button
                                                            type="button"
                                                            variant="secondary"
                                                            size="lg"
                                                            onClick={() => void linesQuery.fetchNextPage()}
                                                            pending={linesQuery.isFetchingNextPage}
                                                            pendingLabel="Loading…"
                                                        >
                                                            Load more
                                                        </Button>
                                                    </div>
                                                </div>
                                            ) : null}
                                        </>
                                    )}
                                </>
                            )}
                        </div>
                    </PhoneFieldScope>
                </div>
            </div>

            {filtering ? (
                <TableFilterSheet
                    value={applied}
                    singles={[{
                        id: 'account',
                        title: 'Account',
                        allLabel: 'All accounts',
                        rows: accountOptions.map((a) => ({ id: a.id, label: a.name })),
                    }]}
                    dates="last"
                    dateLabels={{ from: 'From', to: 'To' }}
                    onApply={(next) => {
                        setAccountId(next.singles.account ?? '');
                        setDateFrom(next.dateFrom);
                        setDateTo(next.dateTo);
                        setFiltering(false);
                    }}
                    onClose={() => setFiltering(false)}
                />
            ) : null}

            {dialog?.kind === 'edit' && tag && tags ? (
                <TagEditSheet
                    ledgerId={ledgerId}
                    tag={tag}
                    allTags={tags}
                    onClose={() => setDialog(null)}
                    onSaved={onSaved}
                    onRequestMerge={(target: TagDto) => setDialog({ kind: 'merge', presetTargetId: target.id })}
                />
            ) : null}
            {dialog?.kind === 'merge' && tag && tags ? (
                <TagMergeSheet
                    ledgerId={ledgerId}
                    tag={tag}
                    allTags={tags}
                    presetTargetId={dialog.presetTargetId}
                    onClose={() => setDialog(null)}
                    onSaved={onMergeSaved}
                    // This tag is gone after a merge. The page stays to say what happened, which is what a
                    // move to the list would lose: that page cannot know a merge was made here. Once the
                    // lists refresh it says the tag no longer exists, and leads back.
                    onMerged={(summary) => setMergeNotice(mergeSummaryText(summary))}
                />
            ) : null}
        </MainArea>
    );
}

/**
 * One line of the tag's page as a card: the payee (the register link, stretched over the card so the
 * whole card is the target) and the amount, then the date and account, then the other side's account
 * name and the line's other tags (this page's own tag is left out).
 */
function LineCard({ line, ledgerId, thisTag }: { line: TagTransactionLine; ledgerId: string; thisTag: TagDto | undefined }) {
    const others = line.tags.filter((n) => n.toLowerCase() !== thisTag?.name.toLowerCase());
    return (
        <div className="relative flex flex-col gap-0.5 rounded border border-border bg-surface px-3 py-2.5">
            <div className="flex min-w-0 items-baseline justify-between gap-3">
                <Link
                    to="/ledgers/$ledgerId/accounts/$accountId"
                    params={{ ledgerId, accountId: line.accountId }}
                    search={{ focus: line.headerId }}
                    className={cn(
                        'min-w-0 truncate rounded text-base text-text',
                        'after:absolute after:inset-0 after:content-[""]',
                        'focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent',
                    )}
                >
                    {line.payee ?? '—'}
                </Link>
                <span className="shrink-0 whitespace-nowrap text-base tabular-nums text-text">
                    {/* In the line's own currency: the page lists the lines of every account, and
                        labelling them all in one currency misstates every line kept in another. */}
                    {formatCurrency(line.amount, line.currencyCode)}
                </span>
            </div>
            <p className="min-w-0 truncate text-[0.8125rem] text-text-muted">
                {formatLedgerDate(line.postedAt)}
                <span aria-hidden> · </span>
                <span className="text-text">{line.accountName}</span>
            </p>
            {line.counterpartyAccountName || others.length > 0 ? (
                <div className="flex min-w-0 items-baseline justify-between gap-3 text-[0.8125rem] text-text-muted">
                    <span className="min-w-0 flex-1 truncate">{line.counterpartyAccountName ?? ''}</span>
                    {others.length > 0 ? <span className="max-w-[50%] shrink-0 truncate">{others.join(', ')}</span> : null}
                </div>
            ) : null}
        </div>
    );
}
