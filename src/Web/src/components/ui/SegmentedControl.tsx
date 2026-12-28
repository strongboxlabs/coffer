import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';

import { usePendingButtonProps } from './pending';

// SegmentedControl — one choice from a few, shown side by side (was three
// hand-rolled toggles: Reports' View and Bars, and the account picker's
// All / Accounts / Categories filter, none with a focus ring). A group of
// `aria-pressed` buttons, the pattern those toggles already used, so a screen
// reader hears "View, group; Table, toggle button, pressed".

export interface SegmentedOption<T extends string> {
    value: T;
    label: ReactNode;
    /** Trailing, quieter text: a keyboard hint such as "⌥1". */
    hint?: ReactNode;
}

export interface SegmentedControlProps<T extends string> {
    /** The group's accessible name ("View", "Columns"). */
    label: string;
    options: readonly SegmentedOption<T>[];
    value: T;
    onChange: (value: T) => void;
    /** `sm` sits in a toolbar or a popover; `md` is a 28px control in a form row; `touch` is
     *  the phone's: 44px segments sharing the row as one bar, in the same colours and weight
     *  (the caller gives the group its width). */
    size?: 'sm' | 'md' | 'touch';
    /**
     * Leave focus where it is. A popover over a text input (the account picker)
     * needs typing to keep working after a click, so a mouse press neither
     * focuses the button nor blurs the input; the keyboard path still works.
     */
    keepFocus?: boolean;
    /**
     * A request the choice belongs to is in flight: every option keeps focus
     * and refuses to be chosen, from a press, Enter or Space, until it is not
     * (pending.ts, ADR-0023 §L).
     */
    pending?: boolean;
    className?: string;
}

export function SegmentedControl<T extends string>({
    label,
    options,
    value,
    onChange,
    size = 'sm',
    keepFocus = false,
    pending,
    className,
}: SegmentedControlProps<T>) {
    const pendingProps = usePendingButtonProps();
    const touch = size === 'touch';
    return (
        <div
            role="group"
            aria-label={label}
            className={cn(
                'inline-flex items-center rounded border border-border',
                // The phone's bar is one piece: its segments touch, a rule between them, the
                // outer corners clipped to the frame.
                touch ? 'overflow-hidden' : 'gap-0.5 p-0.5',
                className,
            )}
        >
            {options.map((o, i) => {
                const selected = o.value === value;
                const first = i === 0;
                return (
                    <button
                        key={o.value}
                        type="button"
                        aria-pressed={selected}
                        onMouseDown={keepFocus
                            ? (e) => {
                                e.preventDefault();
                                // Pending: the press chooses nothing, as its click does not.
                                if (pending !== true) onChange(o.value);
                            }
                            : undefined}
                        // With keepFocus the press already chose; a click with no
                        // pointer behind it (Enter or Space) still has to.
                        {...pendingProps(pending, (e) => { if (!keepFocus || e.detail === 0) onChange(o.value); })}
                        className={cn(
                            'whitespace-nowrap font-medium',
                            'focus-visible:outline-none focus-visible:ring-2',
                            // The phone's bar clips its segments to the frame and each one touches the
                            // next, so the ring is drawn inside its own segment; the toolbar sizes
                            // keep the outside ring.
                            touch
                                ? 'rounded-none focus-visible:ring-accent focus-visible:ring-inset focus-visible:ring-offset-0'
                                : 'rounded focus-visible:ring-accent focus-visible:ring-offset-1',
                            // Pending looks as disabled does and keeps its pointer
                            // events, so it shows no hover (pending.ts).
                            'aria-disabled:cursor-default aria-disabled:opacity-50',
                            touch
                                ? 'h-control-44px flex-1 px-3 text-base'
                                : size === 'md' ? 'h-control-28px px-3 text-[0.8125rem]' : 'px-2 py-0.5 text-xs',
                            touch && !first && 'border-l border-border',
                            // The chosen segment is the soft accent on every size; the others are muted
                            // (the phone's rest on the surface its clipped bar needs, and have no hover).
                            selected
                                ? 'bg-accent-soft text-accent-soft-text'
                                : touch
                                    ? 'bg-surface text-text-muted'
                                    : 'text-text-muted hover:bg-surface-hover hover:text-text aria-disabled:hover:bg-transparent aria-disabled:hover:text-text-muted',
                        )}
                    >
                        {o.label}
                        {o.hint !== undefined ? <span className="ml-1 opacity-60">{o.hint}</span> : null}
                    </button>
                );
            })}
        </div>
    );
}
