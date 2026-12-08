import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';

import { formatLedgerDate } from '@/lib/dates';

import { CheckList, LinkButton, type CheckListOption } from './CheckList';
import { PillField } from './PillField';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from './popoverDismissal';

/**
 * One list a table's Filter popover offers: the rows to tick (a CheckList), the ids
 * ticked, and what a change does. `none` is no filter: an empty selection keeps every row.
 */
export interface TableFilterList {
    key: string;
    /** Plural: names the field and its chip ("Accounts"). */
    label: string;
    options: readonly CheckListOption[];
    selected: readonly string[];
    onChange: (ids: string[]) => void;
}

/**
 * The filter of a table that holds all its rows: a "Filter ▾ · N" button over a popover
 * of a date range and checkbox lists (the register's filter, ADR-0076 amendment, ADR-0121),
 * a chip for each filter in force with its ✕, and Clear all. `summary` is the toolbar's
 * word on the rows ("41 of 276 match"); `extra` a control of the table's own at the right.
 */
export function TableFilter({ dates, lists, onDates, onClearAll, summary, extra }: {
    dates: { from: string; to: string };
    lists: readonly TableFilterList[];
    onDates: (next: { from: string; to: string }) => void;
    onClearAll: () => void;
    summary?: string | null;
    extra?: ReactNode;
}) {
    const popId = useId();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (!open) return;
        const onDoc = (e: MouseEvent) => {
            if (rootRef.current && !happenedInside(e, rootRef.current)) setOpen(false);
        };
        document.addEventListener('mousedown', onDoc);
        return () => document.removeEventListener('mousedown', onDoc);
    }, [open]);
    useDismissOnPageEscape(open, () => setOpen(false));
    useReturnFocusOnClose(open, toggleRef);

    const hasDates = dates.from !== '' || dates.to !== '';
    const active = lists.filter((l) => l.selected.length > 0);
    const count = (hasDates ? 1 : 0) + active.length;
    const fieldClass = 'h-control-28px w-full rounded border border-border bg-surface px-2 text-xs';

    const datesLabel = dates.from !== '' && dates.to !== ''
        ? `${formatLedgerDate(dates.from)} – ${formatLedgerDate(dates.to)}`
        : dates.from !== '' ? `From ${formatLedgerDate(dates.from)}` : `To ${formatLedgerDate(dates.to)}`;
    const nameOf = (l: TableFilterList, id: string) => l.options.find((o) => o.id === id)?.label ?? id;

    return (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-xs">
            <div ref={rootRef} className="relative shrink-0" onKeyDown={(e) => { if (open) dismissOnEscape(e, () => setOpen(false)); }}>
                <button
                    ref={toggleRef}
                    type="button"
                    onClick={() => setOpen((v) => !v)}
                    aria-expanded={open}
                    aria-controls={popId}
                    className={
                        'inline-flex h-control-28px items-center gap-1 rounded border px-2 text-xs '
                        + (count > 0
                            ? 'border-accent bg-accent-soft text-accent'
                            : 'border-border bg-surface text-text hover:border-accent')
                    }
                >
                    Filter{count > 0 ? ` · ${count}` : ''}
                    <span aria-hidden>▾</span>
                </button>
                {open ? (
                    <div
                        id={popId}
                        className="absolute left-0 z-30 mt-1 w-fixed-320px rounded border border-border bg-surface p-3 text-xs shadow-lg"
                    >
                        <div className="flex gap-2">
                            <label className="mb-2 flex min-w-0 flex-1 flex-col gap-0.5">
                                <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Date from</span>
                                <input
                                    type="date"
                                    value={dates.from}
                                    onChange={(e) => onDates({ ...dates, from: e.target.value })}
                                    className={fieldClass}
                                />
                            </label>
                            <label className="mb-2 flex min-w-0 flex-1 flex-col gap-0.5">
                                <span className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">Date to</span>
                                <input
                                    type="date"
                                    value={dates.to}
                                    onChange={(e) => onDates({ ...dates, to: e.target.value })}
                                    className={fieldClass}
                                />
                            </label>
                        </div>
                        {lists.map((l) => (
                            <PillField
                                key={l.key}
                                label={l.label}
                                values={l.selected.map((id) => ({ key: id, name: nameOf(l, id) }))}
                                onRemove={(id) => l.onChange(l.selected.filter((x) => x !== id))}
                                field={(fieldRef) => (
                                    <CheckList
                                        label={l.label}
                                        inputRef={fieldRef}
                                        options={l.options}
                                        selected={l.selected}
                                        onChange={l.onChange}
                                    />
                                )}
                            />
                        ))}
                    </div>
                ) : null}
            </div>

            {hasDates ? (
                <Chip label={datesLabel} onRemove={() => onDates({ from: '', to: '' })} />
            ) : null}
            {active.map((l) => (
                <Chip
                    key={l.key}
                    label={`${l.label}: ${l.selected.length > 2
                        ? `${nameOf(l, l.selected[0]!)} and ${l.selected.length - 1} more`
                        : l.selected.map((id) => nameOf(l, id)).join(', ')}`}
                    onRemove={() => l.onChange([])}
                />
            ))}
            {count > 0 ? <LinkButton onClick={onClearAll}>Clear all</LinkButton> : null}

            <span className="ml-auto flex items-center gap-3 text-text-muted">
                {summary ? <span role="status" className="font-mono tabular-nums">{summary}</span> : null}
                {extra}
            </span>
        </div>
    );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
    return (
        <span className="inline-flex max-w-fixed-320px items-center gap-1 rounded-full border border-border bg-surface-header py-px pr-1 pl-2 text-text">
            <span className="truncate">{label}</span>
            <button
                type="button"
                aria-label={`Remove ${label}`}
                onClick={onRemove}
                className="rounded-full text-text-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                <X aria-hidden className="size-icon-xs" />
            </button>
        </span>
    );
}
