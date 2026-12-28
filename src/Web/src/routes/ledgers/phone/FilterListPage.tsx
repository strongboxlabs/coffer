import { useId, useState, type ComponentProps } from 'react';
import { ChevronLeft } from 'lucide-react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Checkbox } from '@/components/ui/Checkbox';
import { LinkButton, SHOWN_COUNT_CLASS } from '@/components/ui/CheckList';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import {
    CHECKLIST_EMPTY_TEXT,
    checkListSearchPlaceholder,
    clearShown,
    matchOptions,
    selectShown,
    shownCountLabel,
    toggleId,
    type CheckListOption,
} from '@/components/ui/checkListModel';
import { cn } from '@/lib/cn';

import { SHEET_GROUP_HEADING } from '../register/investment/phone/editor/SheetSearch';
import type { PhoneSheet } from '../register/investment/phone/PhoneSheet';

// One list of a filter as a page of its own: a tall sheet with a Back chevron and the list's
// title, a search box over tick rows, and a footer with the desktop list's Select all and
// Clear (acting on the rows the search shows, with the count of those beside them) and Done.
//
// It is the second page of the register's `FilterSheet` and of `TableFilterSheet`, one drawing
// for both. It is written as the page's PARTS, to be spread onto the caller's one `PhoneSheet`,
// and not as a sheet of its own: the Filter moves between its first page and a list page inside
// one sheet, so the Modal (its history entry, its focus, its stacking) stays mounted and only
// the header, body and footer change. A second `PhoneSheet` at another place in the tree would
// unmount the first and mount a new one on every move.

/** A native field at the touch height, as every phone form field is. */
export const FILTER_SEARCH_CLASS =
    'h-control-44px w-full rounded border border-border bg-surface px-3 text-base text-text';

/** The search text of a list page, and the id of its box: held by the caller, which clears the
 *  text each time a list opens (`reset`). */
export function useFilterListSearch() {
    const [query, setQuery] = useState('');
    const searchId = useId();
    return { query, setQuery, searchId, reset: () => setQuery('') };
}

/** The header of a filter's list page: a 44px Back chevron and the list's title. */
export function filterPageHeader(title: string, onBack: () => void) {
    return (
        <div className="flex items-center gap-1">
            <button
                type="button"
                aria-label="Back"
                onClick={onBack}
                className="flex size-control-44px flex-none items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text"
            >
                <ChevronLeft className="size-icon-lg" aria-hidden />
            </button>
            <h2 className="min-w-0 flex-1 truncate text-[1.0625rem] font-semibold text-text">
                {title}
            </h2>
        </div>
    );
}

export interface FilterListPageArgs {
    /** The list's name: the sheet's name and the search box's hint ("Search tags…"). */
    title: string;
    rows: readonly CheckListOption[];
    /** The ticked ids. */
    selected: readonly string[];
    /** The ticked ids after a tick, Select all or Clear. */
    onChange: (ids: string[]) => void;
    /** Back to the filter's first page (the chevron and Done). */
    onBack: () => void;
    search: Pick<ReturnType<typeof useFilterListSearch>, 'query' | 'setQuery' | 'searchId'>;
}

/**
 * The parts of a checkbox list page, for `<PhoneSheet tall onClose={…} {...filterListPageParts(…)}>`.
 * A group on an option (`CheckListOption.group`) prints its heading ahead of each run of it.
 */
export function filterListPageParts({
    title,
    rows,
    selected,
    onChange,
    onBack,
    search,
}: FilterListPageArgs): Pick<ComponentProps<typeof PhoneSheet>, 'ariaLabel' | 'header' | 'footer' | 'children'> {
    const shown: readonly CheckListOption[] = matchOptions(rows, search.query);
    return {
        ariaLabel: title,
        header: filterPageHeader(title, onBack),
        // The desktop list's buttons: Select all and Clear are the desktop's matching pair of
        // text buttons (`LinkButton`, at the touch size), acting on the rows the search shows,
        // with the count of those beside them. They carry no hover title (input method). Done
        // is the sheet's own.
        footer: (
            <ActionFooter
                layout="stacked"
                summary={(
                    <div className="flex items-center gap-1">
                        <LinkButton
                            touch
                            onClick={() => onChange(selectShown(selected, shown))}
                            disabled={shown.length === 0}
                        >
                            Select all
                        </LinkButton>
                        <LinkButton
                            touch
                            onClick={() => onChange(clearShown(selected, shown))}
                            disabled={shown.length === 0}
                        >
                            Clear
                        </LinkButton>
                        <span role="status" className={cn('ml-auto', SHOWN_COUNT_CLASS, PHONE_FIELD_TEXT.note)}>
                            {shownCountLabel(shown.length)}
                        </span>
                    </div>
                )}
                confirm={{ label: 'Done', onClick: onBack }}
            />
        ),
        children: (
            <div className="flex flex-col">
                <div className="px-4 py-2">
                    <label htmlFor={search.searchId} className="sr-only">Search {title.toLowerCase()}</label>
                    <input
                        id={search.searchId}
                        type="search"
                        value={search.query}
                        onChange={(e) => search.setQuery(e.target.value)}
                        placeholder={checkListSearchPlaceholder(title)}
                        className={FILTER_SEARCH_CLASS}
                    />
                </div>
                {shown.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-text-muted">{CHECKLIST_EMPTY_TEXT}</p>
                ) : (
                    <ul>
                        {shown.map((o, i) => (
                            <li key={o.id}>
                                {o.group !== undefined && o.group !== shown[i - 1]?.group ? (
                                    <div className={SHEET_GROUP_HEADING}>
                                        {o.group}
                                    </div>
                                ) : null}
                                <Checkbox
                                    label={(
                                        <span className="flex min-w-0 items-baseline gap-2">
                                            <span className="min-w-0 truncate">{o.label}</span>
                                            {o.detail !== undefined ? (
                                                <span className="flex-none text-sm text-text-muted">{o.detail}</span>
                                            ) : null}
                                        </span>
                                    )}
                                    // A long name is cut inside its row; the box keeps its size.
                                    className="flex-none"
                                    labelClassName="min-w-0"
                                    wrapperClassName="min-h-control-44px gap-3 border-b border-border/50 px-4 text-base"
                                    checked={selected.includes(o.id)}
                                    onChange={() => onChange(toggleId(selected, o.id))}
                                />
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        ),
    };
}
