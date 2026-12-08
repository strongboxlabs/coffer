import { useEffect, useRef, type RefObject } from 'react';

import type { ReportSpec } from '@/types/report';

import {
    clearAllFilters, clearFilter, filterChips, type FilterDim, type SpecNames,
} from './reportFilters';

/**
 * The filters that are on, as chips beside the Filter button (the register's
 * chip look): one per filter, its values whole, each removing its filter, and
 * Clear all. Nothing when no filter is on.
 */
export function ReportFilterChips({
    spec, names, onChange, fallbackFocusRef,
}: {
    spec: ReportSpec;
    names: SpecNames;
    onChange: (patch: Partial<ReportSpec>) => void;
    /** Where focus goes when the row goes: the Filter button. */
    fallbackFocusRef: RefObject<HTMLElement | null>;
}) {
    const chips = filterChips(spec, names);

    // Removing a chip removes the button that held focus, and Clear all or the
    // last chip removes the row. Focus goes on to the control that takes its
    // place (ADR-0023 §L): the next chip, else Clear all, and with the row gone,
    // the Filter button.
    const chipRefs = useRef(new Map<FilterDim, HTMLButtonElement>());
    const clearAllRef = useRef<HTMLButtonElement>(null);
    const focusNext = useRef<FilterDim | 'clearAll' | null>(null);
    const dims = chips.map((c) => c.dim).join(',');
    useEffect(() => {
        const target = focusNext.current;
        if (target === null) return;
        focusNext.current = null;
        const el = target === 'clearAll' ? clearAllRef.current : chipRefs.current.get(target);
        (el ?? clearAllRef.current ?? fallbackFocusRef.current)?.focus();
    }, [dims, fallbackFocusRef]);

    if (chips.length === 0) return null;

    return (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {chips.map((c, i) => (
                <button
                    key={c.dim}
                    ref={(el) => {
                        if (el) chipRefs.current.set(c.dim, el);
                        else chipRefs.current.delete(c.dim);
                    }}
                    type="button"
                    onClick={() => {
                        focusNext.current = chips[i + 1]?.dim ?? 'clearAll';
                        onChange(clearFilter(c.dim));
                    }}
                    title="Remove filter"
                    className="inline-flex items-center gap-1 rounded border border-accent bg-accent-soft px-1.5 py-0.5 text-accent hover:bg-accent-soft/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                    <span>{c.label}</span>
                    <span aria-hidden>✕</span>
                </button>
            ))}
            <button
                ref={clearAllRef}
                type="button"
                onClick={() => {
                    focusNext.current = 'clearAll';
                    onChange(clearAllFilters());
                }}
                className="rounded px-1.5 py-0.5 text-text-subtle underline hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                Clear all
            </button>
        </div>
    );
}
