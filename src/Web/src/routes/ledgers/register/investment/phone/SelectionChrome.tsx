import { useEffect, useRef } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import {
    CLEAR_SELECTION_CLASS, CLEAR_SELECTION_MARK, SELECTION_COUNT_CLASS, selectionCountLabel,
} from '@/components/ui/selectionCues';
import { cn } from '@/lib/cn';

import { REGISTER_SELECT_ALL_LABEL } from '../../shell/registerLabels';

/**
 * The title bar while the register selects: it replaces the ordinary one, and the control
 * row is not drawn. The ✕ leaves the mode and clears what was picked; the count is the
 * desktop footer's own words and face ("N selected" in mono, with "· M read-only" when some
 * are), and says `0 selected` at once after Select is pressed.
 */
export function SelectionTitleBar({
    selectedCount,
    readOnlyCount,
    onExit,
}: {
    selectedCount: number;
    readOnlyCount: number;
    onExit: () => void;
}) {
    return (
        <header className="flex-none border-b border-border bg-surface pt-safe">
            <div className="flex h-fixed-56px items-center gap-1 pl-1 pr-3">
                <button
                    type="button"
                    onClick={onExit}
                    aria-label="Clear selection"
                    className={cn(
                        CLEAR_SELECTION_CLASS,
                        'flex size-control-44px flex-none items-center justify-center px-0 text-xl',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    )}
                >
                    <span aria-hidden>{CLEAR_SELECTION_MARK}</span>
                </button>
                <h1 className={cn('min-w-0 flex-1 truncate text-[1.0625rem]', SELECTION_COUNT_CLASS)}>
                    {selectionCountLabel(selectedCount, readOnlyCount)}
                </h1>
            </div>
        </header>
    );
}

/**
 * The pinned bar under the selection title: one checkbox that selects every transaction
 * matching the current filter, not only the cards on screen (the desktop's header
 * checkbox, with its label printed). Indeterminate while some of the cards on screen are
 * picked and not all.
 */
export function SelectAllBar({
    allSelected,
    someSelected,
    onToggleAll,
}: {
    allSelected: boolean;
    someSelected: boolean;
    onToggleAll: () => void;
}) {
    const box = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (box.current) box.current.indeterminate = someSelected;
    }, [someSelected]);
    return (
        <label className="flex min-h-fixed-60px flex-none items-center gap-1.5 border-b border-border-strong bg-surface-muted py-1 pl-1 pr-4 text-[0.9375rem] leading-snug text-text">
            <span className="flex size-control-44px flex-none items-center justify-center">
                <Checkbox
                    ref={box}
                    checked={allSelected}
                    onChange={onToggleAll}
                    className="size-control-24px"
                />
            </span>
            <span>{REGISTER_SELECT_ALL_LABEL}</span>
        </label>
    );
}
