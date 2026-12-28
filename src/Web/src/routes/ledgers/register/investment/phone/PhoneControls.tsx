import { Fragment, useMemo, type ReactNode } from 'react';
import { Link, type LinkOptions } from '@tanstack/react-router';
import { ChevronLeft, Funnel, MoreHorizontal, Search, X } from 'lucide-react';

import { buildAccountPathMap } from '@/lib/accountPath';
import { isRegisterFilterActive, type RegisterFilterArgs } from '@/lib/api/register';
import { cn } from '@/lib/cn';
import type { CounterpartyKind } from '@/lib/counterparty';
import type { AccountSummary, SecuritySummary } from '@/lib/types';

import { CLEAR_ALL_CLASS, FILTER_CHIP_CLASS, MATCH_COUNT_CLASS } from '../../shell/registerCues';
import {
    clearChipPatch,
    clearedFilter,
    matchCountLabel,
    registerFilterChips,
} from '../../shell/registerFilterModel';

/** A 44px icon target of the title bar and control row. */
const ICON_TARGET =
    'flex size-control-44px flex-none items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/** The crumb link: a 44px-tall touch target (ADR-0134 named change 14). It is a flex box so its
 *  label can sit in a truncating span (a flex container cannot ellipsise its own text); the 56px
 *  bar holds it. */
const CRUMB_LINK =
    'flex min-h-control-44px min-w-0 items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent';

/**
 * The page's 56px title bar: back to the ledger's overview, the ledger's name (a link to
 * it, as the desktop's breadcrumb is), the account's name, Select, and More. It sits below
 * the device's top inset. Select and More are drawn only when they have something to offer
 * (Select is not offered in Holdings, which has no rows to pick).
 *
 * `crumb` says what leads the account's name. The default is the ledger's name, a link to
 * its Overview. A category's register reads `‹ Categories / Groceries`: its crumb is the
 * Categories tree, whatever the ledger is called, and the leaf is always shown (the full
 * trail is the More sheet's title). `leading` replaces the Back chevron with a control of the
 * page's own (the Menu button of a page that is not under an account). `titleAs` is the name's
 * element: a heading by default, a paragraph for a page that draws its own h1 under the bar (the
 * Overview: its h1 is "Overview" and the ledger's name is a label, as the desktop's breadcrumb is).
 *
 * A page that is not under an account, or not under a ledger at all, draws the same bar with
 * more parameters (ADR-0135, the generalised title bar; every default draws today's bar byte for byte):
 * - `ledgerId` is optional. With none there is no ledger to link to: no ledger or Categories crumb,
 *   and no Back to the Overview.
 * - `trail` replaces the crumb with the crumbs before the name (`Reports / Income and Expenses`:
 *   the trail is `Reports`, the name is the leaf). A crumb with a `to` is a 44px link; one without
 *   is plain text. `keepTrail` makes the name give way before the trail does.
 * - `backTo` makes Back a link to that target; `onBack` makes it a button that runs the page's own
 *   handler (the page decides between stepping back and replacing, so a section opened from an
 *   index never stacks two entries). `onBack` wins when both are given. With neither, Back is the
 *   Overview's link when there is a `ledgerId`, and is not drawn when there is none (a page then
 *   supplies `leading`, as the Menu button).
 * - `trailing` is a control of the page's own (Edit, the report's More) after the name, before
 *   Select and More.
 */
export function PhoneTitleBar({
    ledgerId,
    ledgerName,
    accountName,
    trail,
    backTo,
    onBack,
    trailing,
    keepTrail = false,
    crumb = 'ledger',
    leading,
    titleAs = 'h1',
    onSelect,
    onMore,
}: {
    ledgerId?: string;
    ledgerName?: string | null;
    accountName: string | null;
    trail?: readonly { label: string; to?: LinkOptions }[];
    backTo?: LinkOptions;
    onBack?: () => void;
    trailing?: ReactNode;
    /** The `trail` keeps its width and the name is cut instead (a report's `Reports` crumb), where the
     *  default lets the trail give way first. */
    keepTrail?: boolean;
    crumb?: 'ledger' | 'categories';
    leading?: ReactNode;
    titleAs?: 'h1' | 'p';
    onSelect?: (() => void) | null;
    onMore?: (() => void) | null;
}) {
    // The ledger crumb names a link to the ledger, so it needs one.
    const crumbLabel = ledgerId === undefined ? null : crumb === 'categories' ? 'Categories' : (ledgerName ?? null);
    const Title = titleAs;
    return (
        <header className="flex-none border-b border-border bg-surface pt-safe">
            <div className="flex h-fixed-56px items-center gap-1 pl-1 pr-1">
                {leading !== undefined ? leading : onBack !== undefined ? (
                    <button
                        type="button"
                        onClick={onBack}
                        aria-label="Back"
                        className={cn(ICON_TARGET, 'text-text')}
                    >
                        <ChevronLeft className="size-icon-lg" aria-hidden />
                    </button>
                ) : backTo !== undefined ? (
                    <Link {...backTo} aria-label="Back" className={cn(ICON_TARGET, 'text-text')}>
                        <ChevronLeft className="size-icon-lg" aria-hidden />
                    </Link>
                ) : ledgerId !== undefined ? (
                    <Link
                        to="/ledgers/$ledgerId"
                        params={{ ledgerId }}
                        aria-label="Back"
                        className={cn(ICON_TARGET, 'text-text')}
                    >
                        <ChevronLeft className="size-icon-lg" aria-hidden />
                    </Link>
                ) : null}
                {/* The crumb gives way first: it shrinks (to nothing if it must) while the
                    account's name keeps its width, and only a name longer than the whole
                    row is cut. */}
                <div className="flex min-w-0 flex-1 items-center">
                    {trail !== undefined && trail.length > 0 ? (
                        <span className={cn('flex min-w-0 max-w-crumb-max items-center overflow-hidden text-[0.9375rem] font-medium text-accent', keepTrail && 'shrink-0')}>
                            {trail.map((c, i) => (
                                <Fragment key={i}>
                                    {c.to !== undefined ? (
                                        <Link {...c.to} className={CRUMB_LINK}>
                                            <span className="min-w-0 truncate">{c.label}</span>
                                        </Link>
                                    ) : (
                                        <span className="flex min-h-control-44px min-w-0 items-center text-text-muted">
                                            <span className="min-w-0 truncate">{c.label}</span>
                                        </span>
                                    )}
                                    <span aria-hidden className="mx-1.5 flex-none text-text-subtle">/</span>
                                </Fragment>
                            ))}
                        </span>
                    ) : crumbLabel !== null && ledgerId !== undefined ? (
                        <span className="flex min-w-0 max-w-crumb-max items-center overflow-hidden text-[0.9375rem] font-medium text-accent">
                            {crumb === 'categories' ? (
                                <Link
                                    to="/ledgers/$ledgerId/categories"
                                    params={{ ledgerId }}
                                    className={CRUMB_LINK}
                                >
                                    <span className="min-w-0 truncate">{crumbLabel}</span>
                                </Link>
                            ) : (
                                <Link
                                    to="/ledgers/$ledgerId"
                                    params={{ ledgerId }}
                                    className={CRUMB_LINK}
                                >
                                    <span className="min-w-0 truncate">{crumbLabel}</span>
                                </Link>
                            )}
                            <span aria-hidden className="mx-1.5 flex-none text-text-subtle">/</span>
                        </span>
                    ) : null}
                    <Title className={cn('max-w-full shrink-0 truncate text-[1.0625rem] font-semibold text-text', keepTrail && 'min-w-0 shrink')}>
                        {accountName ?? 'Account'}
                    </Title>
                </div>
                {trailing}
                {onSelect != null ? (
                    <button
                        type="button"
                        onClick={onSelect}
                        className="flex h-control-44px flex-none items-center rounded px-2.5 text-[0.9375rem] font-semibold text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        Select
                    </button>
                ) : null}
                {onMore != null ? (
                    <button
                        type="button"
                        aria-label="More"
                        onClick={onMore}
                        className={cn(ICON_TARGET, 'text-text')}
                    >
                        <MoreHorizontal className="size-icon-lg" aria-hidden />
                    </button>
                ) : null}
            </div>
        </header>
    );
}

/** The Show or Sort button: the visible choice (never cut), its count (cut first), and the
 *  register's own marks: a subtle count and arrow, and the ▾ caret. */
function ChoiceButton({
    name,
    value,
    count,
    trailing,
    grow,
    onClick,
}: {
    name: string;
    value: string;
    count?: number | null;
    trailing: ReactNode;
    grow?: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            aria-label={count != null ? `${name}: ${value} ${count}` : `${name}: ${value}`}
            aria-haspopup="dialog"
            onClick={onClick}
            className={cn(
                'flex h-control-44px min-w-0 items-center gap-1 rounded border border-border bg-surface px-2 text-sm text-text',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                grow && 'flex-1',
            )}
        >
            <span className="flex-none font-medium">{value}</span>
            {count != null ? (
                <span className="min-w-0 truncate text-[0.8125rem] tabular-nums text-text-subtle">{count}</span>
            ) : null}
            <span className="ml-auto flex flex-none items-center gap-1">{trailing}</span>
        </button>
    );
}

/**
 * The sticky control row: Show, Sort, Search and Filter. The visible prefixes the desktop
 * prints ("Show:", "Sort:") are dropped for room and kept as each button's accessible
 * name. Search takes the Filter button's accent-soft while one applies; Filter carries the
 * count of the dimensions the Filter sheet edits.
 */
export function ControlRow({
    statusLabel,
    statusCount,
    sortLabel,
    sortArrow,
    searchApplied,
    filterCount,
    onShow,
    onSort,
    onSearch,
    onFilter,
}: {
    statusLabel: string;
    statusCount: number | null;
    sortLabel: string;
    sortArrow: string;
    searchApplied: boolean;
    filterCount: number;
    onShow: () => void;
    onSort: () => void;
    onSearch: () => void;
    onFilter: () => void;
}) {
    return (
        <div className="flex h-fixed-56px flex-none items-center gap-1.5 border-b border-border bg-surface px-2">
            <ChoiceButton
                name="Show"
                value={statusLabel}
                count={statusCount}
                trailing={<span aria-hidden>▾</span>}
                grow
                onClick={onShow}
            />
            <ChoiceButton
                name="Sort"
                value={sortLabel}
                trailing={(
                    <>
                        <span aria-hidden className="text-text-subtle">{sortArrow}</span>
                        <span aria-hidden>▾</span>
                    </>
                )}
                grow
                onClick={onSort}
            />
            <button
                type="button"
                aria-label="Search transactions"
                aria-pressed={searchApplied}
                onClick={onSearch}
                className={cn(
                    'flex size-control-44px flex-none items-center justify-center rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    // The applied cue is the Filter button's: accent text on the soft accent.
                    searchApplied
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-surface text-text',
                )}
            >
                <Search className="size-icon-lg" aria-hidden />
            </button>
            <button
                type="button"
                aria-label={filterCount > 0 ? `Filter · ${filterCount}` : 'Filter'}
                aria-haspopup="dialog"
                onClick={onFilter}
                className={cn(
                    'relative flex size-control-44px flex-none items-center justify-center rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    filterCount > 0
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-border bg-surface text-text',
                )}
            >
                <Funnel className="size-icon-lg" aria-hidden />
                {filterCount > 0 ? (
                    <span
                        aria-hidden
                        // The count the desktop prints as "Filter · N", in the same sans face and
                        // weight, on the soft accent the button wears; a badge on the corner because
                        // the phone's button has no room for the words.
                        className="absolute -right-1.5 -top-1.5 flex h-control-20px min-w-control-20px items-center justify-center rounded-full border border-accent bg-accent-soft px-1 text-[0.8125rem] text-accent"
                    >
                        {filterCount}
                    </span>
                ) : null}
            </button>
        </div>
    );
}

/**
 * The open search field: it replaces the control row. Typing applies after a pause
 * (`useDebouncedSearch`), Enter applies at once and closes it, and the X clears the
 * search and closes it.
 */
export function SearchField({
    text,
    onText,
    onSubmit,
    onClear,
    helper,
}: {
    text: string;
    onText: (text: string) => void;
    onSubmit: () => void;
    onClear: () => void;
    helper: string;
}) {
    return (
        <div className="flex h-fixed-56px flex-none items-center gap-2 border-b border-border bg-surface px-2">
            <div className="flex h-control-44px min-w-0 flex-1 items-center gap-2 rounded border-2 border-accent bg-surface pl-3">
                <Search className="size-icon-lg flex-none text-text-muted" aria-hidden />
                <input
                    // The field opens because it was asked for, and is what a person
                    // opening it wants to type into.
                    autoFocus
                    type="search"
                    enterKeyHint="search"
                    value={text}
                    onChange={(e) => onText(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key !== 'Enter') return;
                        e.preventDefault();
                        onSubmit();
                    }}
                    placeholder="Search…"
                    aria-label="Search transactions"
                    title={helper}
                    className="min-w-0 flex-1 bg-transparent text-base text-text focus-visible:outline-none"
                />
                <button
                    type="button"
                    aria-label="Clear search"
                    onClick={onClear}
                    className="flex size-control-44px flex-none items-center justify-center rounded text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                    <X className="size-icon-lg" aria-hidden />
                </button>
            </div>
        </div>
    );
}

/**
 * The query that applies while the field is closed, pinned under the control row so
 * scrolling never loses it: the desktop's search box always shows its text, and so does
 * this. Tapping the text opens the field to edit it; the X clears it.
 */
export function PinnedSearch({
    query,
    onEdit,
    onClear,
}: {
    query: string;
    onEdit: () => void;
    onClear: () => void;
}) {
    return (
        <div className="flex h-fixed-56px flex-none items-center gap-2 border-b border-border bg-surface px-2">
            <div className="flex h-control-44px min-w-0 flex-1 items-center gap-2 rounded border-2 border-accent bg-surface pl-3">
                <Search className="size-icon-lg flex-none text-text-muted" aria-hidden />
                <button
                    type="button"
                    onClick={onEdit}
                    aria-label={`Search: ${query}`}
                    className="min-w-0 flex-1 truncate text-left text-base text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                    {query}
                </button>
                <button
                    type="button"
                    aria-label="Clear search"
                    onClick={onClear}
                    className="flex size-control-44px flex-none items-center justify-center rounded text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                    <X className="size-icon-lg" aria-hidden />
                </button>
            </div>
        </div>
    );
}

/**
 * The active-filter chips row, the first thing in the scrolled list while a filter or a
 * search applies: the match count, one removable chip per dimension, and Clear all. The
 * chips and their words are the filter model's (the desktop's row prints the same); what
 * is the phone's is the 44px remove targets. Nothing is drawn with no filter active.
 */
export function MatchChips({
    filter,
    onChange,
    accounts,
    securities,
    counterpartyKind = 'category',
    currency,
    resultCount,
}: {
    filter: RegisterFilterArgs;
    onChange: (next: RegisterFilterArgs) => void;
    accounts: readonly AccountSummary[];
    securities?: readonly SecuritySummary[];
    /** What the other side of a posting is here: it names the counterparty chip and its unknown-id fallback. */
    counterpartyKind?: CounterpartyKind;
    currency: string | null;
    resultCount: number | null;
}) {
    const categoryPaths = useMemo(() => buildAccountPathMap(accounts), [accounts]);
    if (!isRegisterFilterActive(filter)) return null;
    const chips = registerFilterChips(filter, { accounts, categoryPaths, securities, currency, counterpartyKind });
    return (
        <div className="flex flex-wrap items-center gap-x-2 border-b border-border bg-surface px-4 py-0.5 text-sm text-text-muted">
            {resultCount !== null ? (
                <span className={cn('text-[0.8125rem]', MATCH_COUNT_CLASS)}>{matchCountLabel(resultCount)}</span>
            ) : null}
            {chips.map((c) => (
                <span
                    key={c.dim}
                    className={cn('inline-flex h-control-36px max-w-full items-center pl-2.5 text-sm', FILTER_CHIP_CLASS)}
                >
                    <span className="min-w-0 truncate">{c.label}</span>
                    <button
                        type="button"
                        aria-label={`Remove filter: ${c.label}`}
                        onClick={() => onChange(clearChipPatch(filter, c.dim))}
                        className="-my-1 flex size-control-44px flex-none items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        <span aria-hidden>✕</span>
                    </button>
                </span>
            ))}
            <button
                type="button"
                onClick={() => onChange(clearedFilter())}
                className={cn(
                    'ml-auto flex min-h-control-44px items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    CLEAR_ALL_CLASS,
                )}
            >
                Clear all
            </button>
        </div>
    );
}
