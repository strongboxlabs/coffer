import { useMemo, useState } from 'react';

import {
    accountRowLabelParts,
    buildAccountCategoryRows,
    type AccountCategoryDomain,
} from '@/components/register/accountCategoryRows';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/SegmentedControl';
import { buildAccountPathMap } from '@/lib/accountPath';
import { cn } from '@/lib/cn';
import type { AccountSummary, FrequentCounterpartiesResponse } from '@/lib/types';

import { PickedMark } from '../../../shell/registerCues';
import { PhoneSheet } from '../PhoneSheet';
import { SHEET_GROUP_HEADING, SHEET_ROW, SheetSearch } from './SheetSearch';

const DOMAINS: readonly SegmentedOption<AccountCategoryDomain>[] = [
    { value: 'all', label: 'All' },
    { value: 'accounts', label: 'Accounts' },
    { value: 'categories', label: 'Categories' },
];

/**
 * The account and category picker as a sheet (Transfer to / from, Transfer shares to,
 * Category, Fee category): the desktop list's rows, in its order, over the same row model
 * (`buildAccountCategoryRows`): the pinned Frequent group, accounts by type, then the
 * categories as a tree under Income, Expense, Adjustment and Other. The search is path-aware
 * (`Bills/El`; a trailing slash lists a subtree), and All / Accounts / Categories narrow the
 * list only while both kinds are eligible. A tap on a row picks it and closes the sheet; the
 * picked row is marked. Unlike the desktop's panel, the sheet stays open when the page behind
 * it scrolls or the keyboard opens.
 *
 * What is offered is the caller's `isEligible`, the same predicate the desktop field asks.
 */
export function AccountCategorySheet({
    title, searchPlaceholder, accounts, isEligible, frequent, valueId, onPick, onClose,
}: {
    title: string;
    searchPlaceholder: string;
    /** Every account in the ledger, for category paths; eligibility is `isEligible`. */
    accounts: readonly AccountSummary[];
    isEligible: (a: AccountSummary) => boolean;
    frequent: FrequentCounterpartiesResponse | null;
    valueId: string | null;
    onPick: (accountId: string) => void;
    onClose: () => void;
}) {
    const [query, setQuery] = useState('');
    const [domain, setDomain] = useState<AccountCategoryDomain>('all');
    const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
    const paths = useMemo(() => buildAccountPathMap(accounts), [accounts]);
    const eligible = useMemo(() => accounts.filter(isEligible), [accounts, isEligible]);
    // The kinds are told apart only when both can be picked.
    const showFilters = eligible.some((a) => a.accountType !== 'category')
        && eligible.some((a) => a.accountType === 'category');
    const rows = useMemo(
        () => buildAccountCategoryRows({
            eligible, byId, frequent, domain: showFilters ? domain : 'all', filterText: query,
        }),
        [eligible, byId, frequent, domain, showFilters, query],
    );
    return (
        <PhoneSheet
            title={title}
            picker
            aboveKeypad
            onClose={onClose}
            toolbar={(
                <>
                    <SheetSearch
                        label={`Search ${title.toLowerCase()}`}
                        value={query}
                        onChange={setQuery}
                        placeholder={searchPlaceholder}
                    />
                    {showFilters ? (
                        <div className="px-4 pb-2">
                            <SegmentedControl
                                label="Show"
                                size="touch"
                                options={DOMAINS}
                                value={domain}
                                onChange={setDomain}
                                className="flex w-full"
                            />
                        </div>
                    ) : null}
                </>
            )}
        >
            {rows.length === 0 ? (
                <p className="px-4 py-4 text-base text-text-subtle">No matches</p>
            ) : (
                <ul>
                    {rows.map((row) => {
                        if (row.kind === 'header') {
                            return (
                                <li key={row.key} className={SHEET_GROUP_HEADING}>
                                    {row.label}
                                </li>
                            );
                        }
                        const picked = row.account.id === valueId;
                        const path = paths.get(row.account.id) ?? row.account.name;
                        const { ancestors, leaf } = accountRowLabelParts(row.account, row.depth, path);
                        return (
                            <li key={row.key}>
                                <button
                                    type="button"
                                    aria-pressed={picked}
                                    title={path}
                                    onClick={() => onPick(row.account.id)}
                                    // Nested categories step in; an inline length, as the desktop's list has it.
                                    style={{ paddingLeft: `${1 + row.depth}rem` }}
                                    className={cn(SHEET_ROW, 'border-b border-border', picked ? 'bg-accent-soft' : 'active:bg-surface-hover')}
                                >
                                    <span className={cn('flex min-w-0 items-baseline', picked && 'text-accent')}>
                                        {ancestors !== null ? (
                                            <span className="min-w-0 truncate text-text-muted">{ancestors}</span>
                                        ) : null}
                                        <span className={cn(ancestors !== null ? 'shrink-0' : 'min-w-0 truncate')}>{leaf}</span>
                                    </span>
                                    <span className="flex flex-none items-center gap-2">
                                        {row.qualifier !== null ? (
                                            <span className="text-[0.8125rem] text-text-muted">{row.qualifier}</span>
                                        ) : null}
                                        {picked ? <PickedMark /> : null}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </PhoneSheet>
    );
}
