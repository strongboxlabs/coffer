import { useId, useMemo, useState } from 'react';

import { cn } from '@/lib/cn';

import { SHEET_GROUP_HEADING, SHEET_ROW, SheetSearch } from '../register/investment/phone/editor/SheetSearch';
import { PhoneSheet } from '../register/investment/phone/PhoneSheet';
import { PickedMark } from '../register/shell/registerCues';
import type { SearchableChoice, SearchableChoiceGroup } from './searchableChoices';

/** One group: its printed heading (when it has one) over its rows. */
function ChoiceGroup({
    group,
    value,
    onPick,
}: {
    group: SearchableChoiceGroup;
    value: string | null;
    onPick: (value: string) => void;
}) {
    const headingId = useId();
    return (
        <section aria-labelledby={group.heading !== undefined ? headingId : undefined}>
            {group.heading !== undefined ? (
                <h3 id={headingId} className={SHEET_GROUP_HEADING}>{group.heading}</h3>
            ) : null}
            <ul>
                {group.options.map((o) => {
                    const picked = o.value === value;
                    return (
                        <li key={o.value}>
                            <button
                                type="button"
                                aria-pressed={picked}
                                onClick={() => onPick(o.value)}
                                className={cn(
                                    SHEET_ROW,
                                    'border-b border-border',
                                    picked ? 'bg-accent-soft text-accent' : 'active:bg-surface-hover',
                                )}
                            >
                                <span className="min-w-0 truncate">{o.label}</span>
                                {picked ? <PickedMark /> : null}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

/**
 * A choice from a long list, found by typing, as a sheet: the currency pickers (an account's
 * currency, a ledger's reporting currency, a new ledger's) and the tag-merge target. A 48px search
 * field with 16px text and no magnifier (the desktop's pickers are native lists, and the editors'
 * typeaheads draw none), then the rows in `groups` under their printed headings or, for a flat
 * list, in `options`: 52px rows, the picked one checked on the soft accent. A search narrows the
 * rows whose label holds what was typed (any case) and drops a heading whose group has none left.
 *
 * A tap hands the value to `onPick`; closing the sheet is the caller's, as in `PhoneChoiceSheet`.
 * The currency groups are `currencyChoiceGroups` (`searchableChoices.ts`).
 */
export function SearchableChoiceSheet({
    title,
    groups,
    options,
    value,
    onPick,
    onClose,
    searchLabel,
    placeholder = 'Search…',
    emptyText = (query) => `Nothing matches “${query}”`,
    focused = true,
}: {
    title: string;
    /** The rows in groups, each with an optional heading. Wins over `options`. */
    groups?: readonly SearchableChoiceGroup[];
    /** The rows as one list with no headings (when there are no `groups`). */
    options?: readonly SearchableChoice[];
    /** The picked row's value; null when nothing is picked. */
    value: string | null;
    onPick: (value: string) => void;
    onClose: () => void;
    /** The search field's caption for a screen reader (it prints none). Default "Search <title>". */
    searchLabel?: string;
    placeholder?: string;
    /** What a search that finds nothing says, from the text typed. */
    emptyText?: (query: string) => string;
    /** Put the keyboard up on open, as a list found by typing does (default true). */
    focused?: boolean;
}) {
    const [query, setQuery] = useState('');
    const source = useMemo<readonly SearchableChoiceGroup[]>(
        () => groups ?? [{ options: options ?? [] }],
        [groups, options],
    );
    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (q === '') return source;
        return source
            .map((g) => ({ ...g, options: g.options.filter((o) => o.label.toLowerCase().includes(q)) }))
            .filter((g) => g.options.length > 0);
    }, [source, query]);
    return (
        <PhoneSheet
            title={title}
            picker
            aboveKeypad
            onClose={onClose}
            toolbar={(
                <SheetSearch
                    label={searchLabel ?? `Search ${title}`}
                    value={query}
                    onChange={setQuery}
                    placeholder={placeholder}
                    focused={focused}
                />
            )}
        >
            {shown.map((g, i) => (
                <ChoiceGroup key={g.heading ?? i} group={g} value={value} onPick={onPick} />
            ))}
            {shown.length === 0 && query.trim() !== '' ? (
                <p className="px-4 py-4 text-base text-text-muted">{emptyText(query.trim())}</p>
            ) : null}
        </PhoneSheet>
    );
}
