import { useId, useMemo, useState, type KeyboardEvent } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { useFieldSizeClass } from '@/components/ui/fieldSize';
import { pendingTextProps } from '@/components/ui/pending';
import { rankItems } from '@/components/ui/typeaheadMatches';
import { useTypeaheadKeys } from '@/components/ui/useTypeaheadKeys';
import { cn } from '@/lib/cn';
import type { PayeeSuggestion } from '@/lib/types';

/** The same row cap as the desktop's payee list. */
const MAX_ROWS = 8;

/**
 * Payee on a phone: a text input with the ledger's payee suggestions listed in the page's
 * flow under it, pushing the form down, rather than floating over it. Matching and the row
 * cap are the desktop Typeahead's (`rankItems`). The list appears once something is typed,
 * and a tap on a row writes that payee.
 *
 * Return does what Enter does on the desktop (`useTypeaheadKeys`): with the list on screen
 * it takes the highlighted row, the first one until an arrow key from an attached keyboard
 * moves it, and with no list it presses Save (`onEnter`).
 */
export function PhonePayeeField({
    value, onChange, payees, pending, onEnter,
}: {
    value: string;
    onChange: (next: string) => void;
    payees: readonly PayeeSuggestion[];
    pending: boolean;
    /** Return with no list on screen: the editor presses its Save. */
    onEnter: () => void;
}) {
    const inputId = useId();
    const listId = useId();
    const sizeClass = useFieldSizeClass();
    // Open from the moment the field takes focus or the user types, closed by a pick,
    // Escape or blur: the desktop Typeahead's own state.
    const [open, setOpen] = useState(false);
    const rows = useMemo(
        () => rankItems({
            items: payees, query: value, getSearchableText: (p) => p.name, limit: MAX_ROWS,
        }).items,
        [payees, value],
    );
    const { highlightIndex: highlight, step, taken } = useTypeaheadKeys({
        rows, creationRow: false, open,
    });
    const shown = open && !pending && value.trim().length > 0 && rows.length > 0;

    const pick = (name: string) => {
        onChange(name);
        setOpen(false);
    };

    function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (pending) {
            if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                onEnter();
            }
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) setOpen(true);
            else step(event.key === 'ArrowDown' ? 1 : -1);
            return;
        }
        // What Enter and Tab take: the highlighted row, only while the list is on screen.
        const pickable = shown && taken?.kind === 'row' ? taken.item : undefined;
        if (event.key === 'Tab' && pickable !== undefined) {
            pick(pickable.name);
            return;
        }
        if (event.key === 'Escape' && shown) {
            // This Escape put the list away and nothing more: marked and stopped, as every
            // list in the editors marks it, so the sheet stays.
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            return;
        }
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (pickable !== undefined) pick(pickable.name);
            else onEnter();
        }
    }

    return (
        <div className="flex min-w-0 flex-col gap-1 text-xs">
            <FieldLabel htmlFor={inputId}>Payee</FieldLabel>
            <input
                id={inputId}
                type="text"
                role="combobox"
                aria-expanded={shown}
                aria-controls={listId}
                aria-autocomplete="list"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="done"
                value={value}
                onChange={(e) => {
                    onChange(e.target.value);
                    setOpen(true);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={onKeyDown}
                className={cn(
                    'h-control-28px w-full rounded border border-border bg-surface px-2 text-xs',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                    sizeClass,
                )}
                {...pendingTextProps<HTMLInputElement>(pending)}
            />
            {shown ? (
                <ul
                    id={listId}
                    role="listbox"
                    aria-label="Payee suggestions"
                    className="overflow-hidden rounded border border-border bg-surface"
                >
                    {rows.map((p, i) => (
                        <li
                            key={p.name}
                            role="option"
                            aria-selected={i === highlight}
                            // A press on a row must not move focus off the input first: the
                            // list would be gone before the tap lands.
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => pick(p.name)}
                            className={cn(
                                'flex min-h-fixed-48px items-center px-4 text-base',
                                i > 0 && 'border-t border-border',
                                // The register's highlight: the hover surface, not the accent.
                                i === highlight ? 'bg-surface-hover text-text' : 'active:bg-surface-hover',
                            )}
                        >
                            {p.name}
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}
