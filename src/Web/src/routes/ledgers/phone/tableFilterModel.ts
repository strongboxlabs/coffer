import type { ReactNode } from 'react';

import type { CheckListOption } from '@/components/ui/checkListModel';

// What `TableFilterSheet` holds and counts. Apart from the sheet so that a file that draws a
// component exports nothing else (react-refresh), and so a caller maps its own filter to and
// from this one without importing the drawing.

/** What a table filter holds. A dimension that is not filtering is '' or []. */
export interface TableFilterValue {
    /** A date range (YYYY-MM-DD, as a native date field holds it). */
    readonly dateFrom: string;
    readonly dateTo: string;
    /** The ticked ids of each checkbox list, by the list's id. */
    readonly lists: Readonly<Record<string, readonly string[]>>;
    /** The chosen id of each single-choice list, by the list's id; '' is "all". */
    readonly singles: Readonly<Record<string, string>>;
    /** The text of each field the caller draws (`renderFields`), by name; '' is not filtering. */
    readonly fields: Readonly<Record<string, string>>;
}

/** The filter that filters nothing. */
export const NO_TABLE_FILTER: TableFilterValue = {
    dateFrom: '',
    dateTo: '',
    lists: {},
    singles: {},
    fields: {},
};

/** A checkbox list: its row on the first page and its page of tick rows (`FilterListPage`). */
export interface TableFilterList {
    id: string;
    /** The picker row's word and the list page's title ("Accounts"). */
    title: string;
    /** The caption over the row, when it says more than the title ("Categories · includes subcategories"). */
    caption?: string;
    rows: readonly CheckListOption[];
    /** Names a ticked id on its pill; the row's label, else the id, when omitted. */
    pillName?: (id: string) => string;
    /** Drawn under the picker row (a tick that narrows the list, which the caller owns). */
    extra?: ReactNode;
}

/** A single-choice list: "all" or one row, picked on a page of its own. */
export interface TableFilterSingle {
    id: string;
    /** The list page's title ("Account"). */
    title: string;
    caption?: string;
    /** The choice that filters nothing ("All accounts"). */
    allLabel: string;
    rows: readonly { id: string; label: string; detail?: string }[];
}

/** How many dimensions the value filters: a date range is one, each list that holds a tick one,
 *  each single choice that is not "all" one, and each field that has text one unless the caller
 *  counts its fields itself (`extraCount`: Amount min and max are one dimension). */
export function tableFilterCount(
    value: TableFilterValue,
    extraCount?: (fields: Readonly<Record<string, string>>) => number,
): number {
    return (value.dateFrom !== '' || value.dateTo !== '' ? 1 : 0)
        + Object.values(value.lists).filter((ids) => ids.length > 0).length
        + Object.values(value.singles).filter((id) => id !== '').length
        + (extraCount !== undefined
            ? extraCount(value.fields)
            : Object.values(value.fields).filter((text) => text !== '').length);
}
