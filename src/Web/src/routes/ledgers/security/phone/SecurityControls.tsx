import { Funnel } from 'lucide-react';

import { cn } from '@/lib/cn';

/**
 * The Sort button of a security list on a phone: the word "Sort", the column in force, its arrow
 * and the caret that says a sheet follows, in a 44px bordered box that takes the room the Filter
 * button beside it leaves. The accessible name is the register's own form ("Sort: Amount"), so a
 * screen reader hears the choice, not the arrow.
 */
export function SortControl({ column, dir, onClick }: {
    /** The column in force, in the words the desktop's header says. */
    column: string;
    dir: 'asc' | 'desc';
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            aria-label={`Sort: ${column}`}
            aria-haspopup="dialog"
            onClick={onClick}
            className={cn(
                'flex h-control-44px min-w-0 flex-1 items-center gap-1.5 rounded border border-border bg-surface px-3 text-sm text-text',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
            )}
        >
            <span className="flex-none text-text-muted">Sort</span>
            <span className="min-w-0 truncate font-medium">{column}</span>
            <span aria-hidden className="flex-none text-text-subtle">{dir === 'asc' ? '↑' : '↓'}</span>
            <span aria-hidden className="ml-auto flex-none text-[0.6875rem]">▾</span>
        </button>
    );
}

/**
 * The Filter button of a security list on a phone: the funnel in a 44px square, on the soft accent
 * with a count badge while the filter narrows the list, as the registers' Filter button is. The
 * name carries the count the desktop prints ("Filter · 2").
 */
export function FilterControl({ count, onClick }: { count: number; onClick: () => void }) {
    return (
        <button
            type="button"
            aria-label={count > 0 ? `Filter · ${count}` : 'Filter'}
            aria-haspopup="dialog"
            onClick={onClick}
            className={cn(
                'relative flex size-control-44px flex-none items-center justify-center rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                count > 0 ? 'border-accent bg-accent-soft text-accent' : 'border-border bg-surface text-text',
            )}
        >
            <Funnel className="size-icon-lg" aria-hidden />
            {count > 0 ? (
                <span
                    aria-hidden
                    className="absolute -right-1.5 -top-1.5 flex h-control-20px min-w-control-20px items-center justify-center rounded-full border border-accent bg-accent-soft px-1 text-[0.8125rem] text-accent"
                >
                    {count}
                </span>
            ) : null}
        </button>
    );
}
