import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

import { cn } from '@/lib/cn';

/**
 * The heading over a group of cards on a phone's Structure list (ADR-0135, the phone Structure
 * page): the accounts of one type, the categories of one kind. It is the desktop's
 * `StructureGroupHeading` at a phone's size, with the same label, `(count)` and optional leading
 * mark, so the two layouts name a group the same way. Accounts draws no total, so `total` is a slot
 * the Categories tab may fill with its own figure, outside the toggle: a button that both reads a
 * number and folds the list is a trap.
 *
 * A group that can be folded away (the Categories kind sections) takes a `disclosure`, and the
 * heading is then a 44px toggle. A group that cannot (the Accounts groups, always open) is the
 * plain heading. `disabled` on the disclosure is a search that has opened the group.
 */
export interface PhoneGroupHeadingProps {
    label: string;
    /** How many rows the group has. Said as `(3)` beside the label. */
    count: number;
    /** A leading mark, already drawn at its size and colour by the caller; decoration only. */
    icon?: ReactNode;
    /** A figure for the group, set outside the toggle. */
    total?: ReactNode;
    /** Makes the heading the group's toggle. `controls` is the id of what it folds. */
    disclosure?: {
        expanded: boolean;
        onToggle: () => void;
        controls: string;
        /** The group cannot be folded right now (a search has opened it). */
        disabled?: boolean;
    };
}

export function PhoneGroupHeading({ label, count, icon, total, disclosure }: PhoneGroupHeadingProps) {
    const words = (
        <>
            {icon}
            {label}
            <span className="text-[0.8125rem] font-normal text-text-subtle">({count})</span>
        </>
    );
    return (
        <div className="flex min-h-control-44px items-center justify-between gap-2 px-1">
            <h3 className="min-w-0 flex-1 text-[0.9375rem] font-semibold text-text">
                {disclosure ? (
                    <button
                        type="button"
                        onClick={disclosure.onToggle}
                        disabled={disclosure.disabled}
                        aria-expanded={disclosure.expanded}
                        aria-controls={disclosure.controls}
                        className="flex min-h-control-44px w-full items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 disabled:cursor-default"
                    >
                        <ChevronDown
                            className={cn(
                                'size-icon-md shrink-0 text-text-muted transition-transform',
                                disclosure.expanded ? 'rotate-0' : '-rotate-90',
                            )}
                            aria-hidden
                        />
                        {words}
                    </button>
                ) : (
                    <span className="flex items-center gap-1.5">{words}</span>
                )}
            </h3>
            {total !== undefined && total !== null ? (
                <span className="shrink-0 text-[0.9375rem] font-semibold tabular-nums text-text">{total}</span>
            ) : null}
        </div>
    );
}
