import {
    useCallback, useId, useLayoutEffect, useMemo, useRef, useState,
    type FocusEvent, type KeyboardEvent, type ReactNode, type Ref, type UIEvent,
} from 'react';

import { cn } from '@/lib/cn';

import { Checkbox } from './Checkbox';
import {
    CHECKLIST_EMPTY_TEXT, checkListSearchPlaceholder, clearShown, flattenRows, matchOptions,
    scrollToShow, selectShown, shownCountLabel, toggleId, visibleWindow,
    type CheckListOption,
} from './checkListModel';

export type { CheckListOption } from './checkListModel';

/**
 * A multi-select list: a search box that narrows the rows, and under it, once the
 * search is pressed, typed in or opened with the arrow keys, "Select all" and
 * "Clear" over a scrolling list of checkboxes. The list STAYS OPEN while rows are
 * ticked; Esc closes it (and only it: the Esc is marked handled, so a popover around
 * it closes on the next, ADR-0023 §F, §L), as does focus moving to another control.
 *
 * "Select all" ticks, and "Clear" unticks, the rows the search leaves SHOWN, so with
 * the search empty they act on every row. The selection is exactly the ticked ids,
 * an explicit list: ticking every row is not "no filter". A ticked row the search
 * hides, and an id no row offers, are left as they are.
 *
 * Every row is shown, however many there are: the list is windowed (rows of one
 * height, only those in view and a few beyond rendered), so a ledger's thousands of
 * payees cost a screenful of rows, and "Select all" never ticks a row the scroll
 * could not reach. The shown count is said beside the buttons.
 *
 * Keyboard: Down from the search (or in the rows) moves to the next row, Up to the
 * previous and, from the first, back to the search; Home and End go to the first and
 * last row; Space ticks. One row is a tab stop; the buttons and the extra control are
 * ahead of it.
 *
 * The host owns the options (memoise them: the search reads them as given), the
 * selection and what a change does. `extra` is a slot for a control of the host's own
 * that shapes the options, such as a "Show closed accounts" checkbox.
 */
export interface CheckListProps {
    /** What the rows are, plural: names the group and the search ("Accounts"). */
    label: string;
    options: readonly CheckListOption[];
    /** The ticked ids. */
    selected: readonly string[];
    onChange: (ids: string[]) => void;
    /** A control of the host's, shown above the buttons while the list is open. */
    extra?: ReactNode;
    /** What the list says when nothing is shown. */
    emptyText?: string;
    /** The search input, for a host that hands focus to it. */
    inputRef?: Ref<HTMLInputElement>;
}

/** The row height the window assumes until a row has been measured, and the view's. */
const ROW_FALLBACK_PX = 24;
const VIEW_FALLBACK_PX = 256;
/** Rows rendered beyond each edge of the view. */
const OVERSCAN = 4;

/** The shown-count line beside the list's buttons ("12 shown"). */
export const SHOWN_COUNT_CLASS = 'text-[0.6875rem] text-text-muted';

/** A text button of the popover: "Select all", "Clear". `touch` is the phone's size: a 44px target
 *  and 13px text, the weight and colour unchanged. */
export function LinkButton({ children, touch = false, ...props }: {
    children: ReactNode;
    onClick: () => void;
    disabled?: boolean;
    title?: string;
    touch?: boolean;
}) {
    return (
        <button
            type="button"
            {...props}
            className={cn(
                'rounded text-xs text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline',
                touch && 'min-h-control-44px px-2 text-[0.8125rem]',
            )}
        >
            {children}
        </button>
    );
}

export function CheckList({
    label, options, selected, onChange, extra, emptyText = CHECKLIST_EMPTY_TEXT, inputRef,
}: CheckListProps) {
    const baseId = useId();
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [scrollTop, setScrollTop] = useState(0);
    const [rowHeight, setRowHeight] = useState(ROW_FALLBACK_PX);
    const [viewHeight, setViewHeight] = useState(VIEW_FALLBACK_PX);
    const [activeId, setActiveId] = useState<string | null>(null);

    const rootRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement | null>(null);
    const scrollerRef = useRef<HTMLDivElement>(null);
    const pendingFocus = useRef<string | null>(null);
    const setSearchRef = useCallback((el: HTMLInputElement | null) => {
        searchRef.current = el;
        if (typeof inputRef === 'function') inputRef(el);
        else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = el;
    }, [inputRef]);

    const shown = useMemo(() => matchOptions(options, query), [options, query]);
    const rows = useMemo(() => flattenRows(shown), [shown]);
    // Where each shown option sits among the rows, headings counted.
    const rowOfItem = useMemo(() => {
        const at: number[] = [];
        rows.forEach((r, i) => { if (r.kind === 'option') at[r.itemIndex] = i; });
        return at;
    }, [rows]);
    const ticked = useMemo(() => new Set(selected), [selected]);

    const { start, end } = visibleWindow(rows.length, rowHeight, scrollTop, viewHeight, OVERSCAN);
    const rendered = rows.slice(start, end);
    const firstRenderedOption = rendered.find((r) => r.kind === 'option');
    const tabId = activeId !== null && rendered.some((r) => r.kind === 'option' && r.option.id === activeId)
        ? activeId
        : firstRenderedOption?.kind === 'option' ? firstRenderedOption.option.id : null;

    // The real row and view heights, once there is a layout to read (none in a test DOM).
    // Then a focus a keystroke asked for, once the row it names is rendered.
    useLayoutEffect(() => {
        if (!open) return;
        const view = scrollerRef.current;
        if (view === null) return;
        if (view.clientHeight > 0 && view.clientHeight !== viewHeight) setViewHeight(view.clientHeight);
        const row = view.querySelector('li');
        if (row !== null && row.offsetHeight > 0 && row.offsetHeight !== rowHeight) setRowHeight(row.offsetHeight);
    }, [open, viewHeight, rowHeight, rows]);
    useLayoutEffect(() => {
        const want = pendingFocus.current;
        const view = scrollerRef.current;
        if (want === null || view === null) return;
        for (const input of view.querySelectorAll<HTMLInputElement>('input[data-option-id]')) {
            if (input.dataset.optionId === want) {
                pendingFocus.current = null;
                input.focus({ preventScroll: true });
                return;
            }
        }
    });

    const moveScroll = (top: number) => {
        if (scrollerRef.current) scrollerRef.current.scrollTop = top;
        setScrollTop(top);
    };

    /** Focus the shown option at `itemIndex`, scrolling to it first when it is out of view. */
    const focusItem = (itemIndex: number) => {
        const target = shown[itemIndex];
        if (target === undefined) return;
        setActiveId(target.id);
        pendingFocus.current = target.id;
        moveScroll(scrollToShow(rowOfItem[itemIndex]!, rowHeight, scrollTop, viewHeight));
    };

    const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            if (shown.length > 0) focusItem(0);
        } else if (e.key === 'Enter') {
            // Never a form's submit; the rows are ticked with Space.
            e.preventDefault();
        }
    };

    const onRowKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const id = (e.target as HTMLElement).dataset.optionId;
        if (id === undefined) return;
        const at = shown.findIndex((o) => o.id === id);
        if (at < 0) return;
        let next: number;
        if (e.key === 'ArrowDown') next = Math.min(at + 1, shown.length - 1);
        else if (e.key === 'ArrowUp') next = at - 1;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = shown.length - 1;
        else return;
        e.preventDefault();
        if (next < 0) searchRef.current?.focus();
        else focusItem(next);
    };

    // Esc with the list open closes the list and nothing else.
    const onRootKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key !== 'Escape' || !open) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        searchRef.current?.focus();
    };

    // Focus going to another control closes the list; focus going nowhere (a press on
    // a scrollbar, the window losing focus) does not.
    const onRootBlur = (e: FocusEvent<HTMLDivElement>) => {
        const next = e.relatedTarget;
        if (!open || next === null) return;
        if (rootRef.current?.contains(next as Node) === true) return;
        setOpen(false);
    };

    const onScroll = (e: UIEvent<HTMLDivElement>) => setScrollTop(e.currentTarget.scrollTop);

    const listId = `${baseId}-list`;
    const noun = label.toLowerCase();
    const inView = shownCountLabel(shown.length);

    return (
        <div
            ref={rootRef}
            role="group"
            aria-label={label}
            tabIndex={-1}
            onKeyDown={onRootKeyDown}
            onBlur={onRootBlur}
            className="flex min-w-0 flex-col gap-1 focus-visible:outline-none"
        >
            <input
                ref={setSearchRef}
                type="search"
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value);
                    setOpen(true);
                    moveScroll(0);
                }}
                onClick={() => setOpen(true)}
                onKeyDown={onSearchKeyDown}
                placeholder={checkListSearchPlaceholder(label)}
                aria-label={`Search ${noun}`}
                aria-controls={open ? listId : undefined}
                className="h-control-28px w-full rounded border border-border bg-surface px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
            {open ? (
                <>
                    {extra}
                    <div className="flex items-center gap-3">
                        <LinkButton
                            onClick={() => onChange(selectShown(selected, shown))}
                            disabled={shown.length === 0}
                            title="Tick every row shown"
                        >
                            Select all
                        </LinkButton>
                        <LinkButton
                            onClick={() => onChange(clearShown(selected, shown))}
                            disabled={shown.length === 0}
                            title="Untick every row shown"
                        >
                            Clear
                        </LinkButton>
                        <span role="status" className={cn('ml-auto', SHOWN_COUNT_CLASS)}>{inView}</span>
                    </div>
                    <div
                        ref={scrollerRef}
                        id={listId}
                        onScroll={onScroll}
                        onKeyDown={onRowKeyDown}
                        className="max-h-fixed-256px overflow-y-auto rounded border border-border"
                    >
                        <ul
                            aria-label={`${label} to choose from`}
                            style={{ paddingTop: start * rowHeight, paddingBottom: (rows.length - end) * rowHeight }}
                        >
                            {rendered.map((row, i) => {
                                const posProps = { 'aria-posinset': start + i + 1, 'aria-setsize': rows.length };
                                if (row.kind === 'heading') {
                                    return (
                                        <li
                                            key={row.key}
                                            {...posProps}
                                            className="flex h-control-24px items-end px-2 pb-0.5 text-[0.5625rem] font-semibold uppercase tracking-wider text-text-subtle"
                                        >
                                            {row.label}
                                        </li>
                                    );
                                }
                                const o = row.option;
                                const detailId = `${baseId}-d${row.itemIndex}`;
                                return (
                                    <li key={row.key} {...posProps} className="h-control-24px">
                                        <label className="flex h-full cursor-pointer items-center gap-2 px-2 hover:bg-surface-hover">
                                            <Checkbox
                                                data-option-id={o.id}
                                                aria-label={o.label}
                                                aria-describedby={o.detail !== undefined ? detailId : undefined}
                                                tabIndex={o.id === tabId ? 0 : -1}
                                                checked={ticked.has(o.id)}
                                                onFocus={() => setActiveId(o.id)}
                                                onChange={() => onChange(toggleId(selected, o.id))}
                                            />
                                            <span className="min-w-0 flex-1 truncate" title={o.label}>{o.label}</span>
                                            {o.detail !== undefined ? (
                                                <span id={detailId} className="shrink-0 text-[0.625rem] text-text-muted">
                                                    {o.detail}
                                                </span>
                                            ) : null}
                                        </label>
                                    </li>
                                );
                            })}
                        </ul>
                        {shown.length === 0 ? (
                            <p className="px-2 py-1 text-text-muted">{emptyText}</p>
                        ) : null}
                    </div>
                </>
            ) : null}
        </div>
    );
}
