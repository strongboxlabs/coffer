import type { ReactNode } from 'react';
import { Search } from 'lucide-react';

import { Checkbox } from '@/components/ui/Checkbox';
import { Input } from '@/components/ui/Input';

/**
 * The strip above a Structure list on a phone (ADR-0135, the phone Structure page): the search box and, where the list
 * has an inactive state, the "Show inactive" row. It is the desktop toolbar's search and checkbox
 * in a phone's sizes; New is not here, it is the floating pill (`StructurePill`).
 *
 * The box is 48px (the field scope sets it), draws the magnifier the desktop draws, and is named
 * and prompted as the desktop's is ("Search accounts"). "Show inactive" is a 44px row. A list
 * with nothing inactive (tags) leaves the row out, as the desktop does: pass neither
 * `showInactive` nor `onShowInactive`. `disabled` greys both for a list that failed to load,
 * `pending` for one still on its way. `children` is a slot after the row, for a control
 * particular to one list.
 *
 * It must be drawn inside the frame's field scope for the 48px; the frame supplies it.
 */
export function StructureSearch({
    noun,
    query,
    onQuery,
    showInactive,
    onShowInactive,
    disabled,
    pending,
    children,
}: {
    /** What the list holds, plural, as the search box names it: "accounts". */
    noun: string;
    query: string;
    onQuery: (next: string) => void;
    showInactive?: boolean;
    onShowInactive?: (next: boolean) => void;
    disabled?: boolean;
    pending?: boolean;
    children?: ReactNode;
}) {
    return (
        <div className="space-y-1 px-4 pt-3">
            <div className="relative">
                <Search
                    aria-hidden
                    className="pointer-events-none absolute left-3 top-1/2 size-icon-md -translate-y-1/2 text-text-subtle"
                />
                <Input
                    type="search"
                    aria-label={`Search ${noun}`}
                    placeholder={`Search ${noun}`}
                    value={query}
                    disabled={disabled}
                    pending={pending}
                    onChange={(e) => onQuery(e.target.value)}
                    className="pl-10"
                />
            </div>
            {onShowInactive !== undefined ? (
                <Checkbox
                    boxSize="lg"
                    label="Show inactive"
                    checked={showInactive ?? false}
                    disabled={disabled}
                    pending={pending}
                    onChange={(e) => onShowInactive(e.target.checked)}
                    wrapperClassName="min-h-control-44px gap-3 text-[0.9375rem] text-text"
                />
            ) : null}
            {children}
        </div>
    );
}
