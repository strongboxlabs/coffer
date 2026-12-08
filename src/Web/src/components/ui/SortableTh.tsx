import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

import { cn } from '@/lib/cn';
import { nextSort, type SortDir, type SortState } from '@/lib/tableSort';

/**
 * A column header that sorts its table: a button with an arrow while the table is sorted
 * by it, `aria-sort` on the header, as the report tables do. Press it to sort by the
 * column, again to reverse. `firstDir` is the direction a first press sorts in: text A to
 * Z, figures and dates largest or newest first.
 */
export function SortableTh<K extends string>({
    label, column, sort, onSort, firstDir = 'asc', align = 'left', className,
}: {
    label: ReactNode;
    column: K;
    sort: SortState<K> | null;
    onSort: (next: SortState<K>) => void;
    firstDir?: SortDir;
    align?: 'left' | 'right';
    className?: string;
}) {
    const on = sort?.key === column ? sort.dir : null;
    return (
        <th
            scope="col"
            aria-sort={on === 'desc' ? 'descending' : on === 'asc' ? 'ascending' : undefined}
            className={cn(
                'px-4 py-2 font-semibold',
                align === 'right' ? 'text-right' : 'text-left',
                on !== null && 'text-text',
                className,
            )}
        >
            <button
                type="button"
                className="inline-flex items-center gap-0.5 rounded-sm uppercase tracking-wider hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                onClick={() => onSort(nextSort(sort, column, firstDir))}
            >
                {label}
                {on === 'desc' ? <ArrowDown aria-hidden className="size-icon-2xs" />
                    : on === 'asc' ? <ArrowUp aria-hidden className="size-icon-2xs" /> : null}
            </button>
        </th>
    );
}
