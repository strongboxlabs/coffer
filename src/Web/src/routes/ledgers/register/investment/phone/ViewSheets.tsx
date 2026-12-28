import type { ReactElement, ReactNode } from 'react';

import type { RegisterStatusCounts } from '@/lib/api/register';
import { cn } from '@/lib/cn';
import type { CounterpartyKind } from '@/lib/counterparty';

import {
    MENU_COUNT_CLASS,
    MENU_MARK_CLASS,
    MENU_ROW_CLASS,
    MENU_ROW_PICKED_CLASS,
    PickedMark,
} from '../../shell/registerCues';
import {
    REGISTER_SORT_COLUMNS,
    nextSort,
    sortColumnLabel,
    type RegisterSortColumn,
    type RegisterSortState,
} from '../../shell/registerSort';
import {
    REGISTER_STATUS_VIEWS,
    statusCountFor,
    type StatusFilter,
} from '../../shell/registerStatus';
import { PhoneSheet } from './PhoneSheet';

/** One choice in a sheet's list: a 52px row, the chosen one in the accent colour. */
function ChoiceRow({
    label,
    selected,
    onPick,
    trailing,
}: {
    label: string;
    selected: boolean;
    onPick: () => void;
    trailing?: ReactNode;
}) {
    return (
        <button
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={onPick}
            className={cn(
                'flex min-h-fixed-52px w-full items-center gap-3 border-b border-border/50 px-4 py-1.5 text-left text-base',
                selected ? MENU_ROW_PICKED_CLASS : MENU_ROW_CLASS,
            )}
        >
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {trailing}
        </button>
    );
}

/**
 * The Show choice as a sheet: the register's seven views, in the desktop menu's order and
 * with its counts (hidden until the counts have loaded), Hidden set apart. Picking one
 * applies it and closes the sheet.
 */
export function ShowSheet({
    statusFilter,
    statusCounts,
    onPick,
    onClose,
}: {
    statusFilter: StatusFilter;
    statusCounts: RegisterStatusCounts | null;
    onPick: (view: StatusFilter) => void;
    onClose: () => void;
}) {
    return (
        <PhoneSheet title="Show" onClose={onClose}>
            <div role="radiogroup" aria-label="Show">
                {REGISTER_STATUS_VIEWS.map((view) => {
                    const count = statusCountFor(statusCounts, view.value);
                    const selected = view.value === statusFilter;
                    return (
                        <div key={view.value}>
                            {/* A hairline sets Hidden apart from the recon and review views, as
                                the register's menu does; it covers the row above's own rule. */}
                            {view.value === 'hidden' ? <div aria-hidden className="-mt-px border-t border-border" /> : null}
                            <ChoiceRow
                                label={view.label}
                                selected={selected}
                                onPick={() => onPick(view.value)}
                                trailing={(
                                    <>
                                        {count !== null ? (
                                            <span className={cn('text-[0.9375rem]', MENU_COUNT_CLASS)}>{count}</span>
                                        ) : null}
                                        <span className="flex size-icon-lg flex-none items-center justify-center">
                                            {selected ? <PickedMark /> : null}
                                        </span>
                                    </>
                                )}
                            />
                        </div>
                    );
                })}
            </div>
        </PhoneSheet>
    );
}

/** A sort in force on a column list of the caller's own: the column and its direction. */
export interface SortSheetState<K extends string> {
    column: K;
    dir: 'asc' | 'desc';
}

/** The Sort sheet over the register's own columns (what every register passes). */
interface RegisterSortSheetProps {
    sort: RegisterSortState;
    /** Offer the investment-only columns. */
    investment?: boolean;
    /** What the other side of a posting is here; names the counterparty column. */
    counterpartyKind?: CounterpartyKind;
    onPick: (next: RegisterSortState) => void;
    onClose: () => void;
}

/** The Sort sheet over a column list of the caller's own (a table that holds all its rows). */
interface ColumnSortSheetProps<K extends string> {
    /** The sort in force, or null for the table's own order (nothing checked, no arrow). */
    sort: SortSheetState<K> | null;
    /** The columns offered, in the order the sheet lists them. */
    columns: readonly K[];
    /** A column's words. */
    labelOf: (column: K) => string;
    /** The direction a column starts in when first picked: descending for a figure or a date,
     *  ascending for text. Default ascending. */
    firstDir?: (column: K) => 'asc' | 'desc';
    onPick: (next: SortSheetState<K>) => void;
    onClose: () => void;
}

/**
 * The Sort choice as a sheet. The chosen column shows its direction; picking it again flips it,
 * and any other starts in its own natural direction. Picking closes the sheet.
 *
 * With no `columns` it is the register's: its columns in the desktop menu's order, the natural
 * direction from `nextSort`. As the desktop menu does, it drops the investment-only columns
 * (Security, Shares, Price, Action: they read off the security leg, so a bank register would sort
 * them all equal) when `investment` is false, and names the counterparty column for the register
 * it is on (`sortColumnLabel`: "Account" on a category's register). Both default to what the
 * investment register shows.
 *
 * With `columns` and `labelOf` it is any table's: those columns, in that order and those words,
 * each first picked in `firstDir`'s direction (ascending by default). A table whose sort state is
 * `lib/tableSort`'s (`key`, not `column`) maps it at the call.
 */
export function SortSheet<K extends string>(props: ColumnSortSheetProps<K>): ReactElement;
export function SortSheet(props: RegisterSortSheetProps): ReactElement;
export function SortSheet(props: RegisterSortSheetProps | ColumnSortSheetProps<string>): ReactElement {
    if ('columns' in props) {
        const { sort, columns, labelOf, firstDir, onPick, onClose } = props;
        return (
            <SortSheetList
                rows={columns.map((column) => ({ column, label: labelOf(column) }))}
                selected={sort?.column ?? null}
                dir={sort?.dir ?? null}
                onPick={(column) => onPick(
                    sort !== null && sort.column === column
                        ? { column, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
                        : { column, dir: firstDir?.(column) ?? 'asc' },
                )}
                onClose={onClose}
            />
        );
    }
    const { sort, investment = true, counterpartyKind = 'category', onPick, onClose } = props;
    return (
        <SortSheetList
            rows={REGISTER_SORT_COLUMNS
                .filter((c) => investment || !c.investmentOnly)
                .map((c) => ({ column: c.value, label: sortColumnLabel(c.value, counterpartyKind) }))}
            selected={sort.column}
            dir={sort.dir}
            onPick={(column) => onPick(nextSort(sort, column as RegisterSortColumn))}
            onClose={onClose}
        />
    );
}

/** The sheet itself: a radio row per column, the chosen one with its arrow. */
function SortSheetList({
    rows,
    selected,
    dir,
    onPick,
    onClose,
}: {
    rows: readonly { column: string; label: string }[];
    selected: string | null;
    dir: 'asc' | 'desc' | null;
    onPick: (column: string) => void;
    onClose: () => void;
}) {
    return (
        <PhoneSheet title="Sort" onClose={onClose}>
            <div role="radiogroup" aria-label="Sort">
                {rows.map(({ column, label }) => {
                    const isSelected = column === selected;
                    return (
                        <ChoiceRow
                            key={column}
                            label={label}
                            selected={isSelected}
                            onPick={() => onPick(column)}
                            trailing={isSelected ? (
                                <span aria-hidden className={cn('text-lg', MENU_MARK_CLASS)}>
                                    {dir === 'asc' ? '↑' : '↓'}
                                </span>
                            ) : null}
                        />
                    );
                })}
            </div>
        </PhoneSheet>
    );
}
