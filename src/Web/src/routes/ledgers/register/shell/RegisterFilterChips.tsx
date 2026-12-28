import { useEffect, useMemo, useRef, type RefObject } from 'react';

import { buildAccountPathMap } from '@/lib/accountPath';
import { isRegisterFilterActive, type RegisterFilterArgs } from '@/lib/api/register';
import type { CounterpartyKind } from '@/lib/counterparty';
import type { AccountSummary, SecuritySummary } from '@/lib/types';

import { CLEAR_ALL_CLASS, FILTER_CHIP_CLASS, MATCH_COUNT_CLASS } from './registerCues';
import {
    clearChipPatch,
    clearedFilter,
    matchCountLabel,
    registerFilterChips,
    type ChipDim,
} from './registerFilterModel';

// Active-filter chips row (mig 164 UI). Renders one removable chip per active
// dimension — search, date range, amount range, category, tag, security (the
// last three hold a list of values, shown in one chip) — plus
// the match count and a Clear-all. Sits on its own full-width row beneath the
// search/filter controls so wrapping chips never squeeze the controls. Returns
// null when no user filter is active (the row disappears entirely).

export interface RegisterFilterChipsProps {
    filter: RegisterFilterArgs;
    onChange: (next: RegisterFilterArgs) => void;
    /** EVERY account in the ledger — resolves the counterparty chip's id → path.
     *  Not just the categories: on a CATEGORY register the counterparty is a
     *  money account, and a list of categories could not name it. */
    accounts: readonly AccountSummary[];
    /** What the other side of a posting is here; labels the chip. */
    counterpartyKind?: CounterpartyKind;
    /** The amount range's currency: the account's on an account register, null on a
     *  category register (ADR-0114 D14). */
    currency: string | null;
    /** Securities — resolves the security chip's id → ticker/name. */
    securities?: readonly SecuritySummary[];
    /** Total matching entries when a filter is active; null hides the count. */
    resultCount: number | null;
    /** Where focus goes when a press in the row removes the row: the host's
     *  search box. Required: Clear all and the last chip take the row away,
     *  and with nowhere to go, focus would be left on the page. */
    fallbackFocusRef: RefObject<HTMLElement | null>;
}

/** The control focus goes on to after a press in the row: a chip, or Clear all. */
type FocusTarget = ChipDim | 'clearAll';

export function RegisterFilterChips({
    filter,
    onChange,
    accounts,
    securities,
    resultCount,
    counterpartyKind = 'category',
    currency,
    fallbackFocusRef,
}: RegisterFilterChipsProps) {
    // Hooks before the early return — Rules of Hooks.
    const categoryPaths = useMemo(() => buildAccountPathMap(accounts), [accounts]);

    // Removing a chip removes the button that held focus, and Clear all or the
    // last chip removes the row. Focus goes on to the control that takes its
    // place (ADR-0023 §L): the next chip, else Clear all, and with the row
    // gone, the host's fallback. Left on the page, it would sit outside every
    // control of the register's header.
    const chipRefs = useRef(new Map<ChipDim, HTMLButtonElement>());
    const clearAllRef = useRef<HTMLButtonElement>(null);
    const focusNext = useRef<FocusTarget | null>(null);
    useEffect(() => {
        const target = focusNext.current;
        if (target === null) return;
        focusNext.current = null;
        const el = target === 'clearAll' ? clearAllRef.current : chipRefs.current.get(target);
        (el ?? clearAllRef.current ?? fallbackFocusRef.current)?.focus();
    }, [filter, fallbackFocusRef]);

    if (!isRegisterFilterActive(filter)) return null;

    // The chips (and their words) are the filter model's; the order they come in is
    // the order focus moves on through when one is removed.
    const chips = registerFilterChips(filter, {
        accounts,
        categoryPaths,
        securities,
        currency,
        counterpartyKind,
    });

    const clearChip = (dim: ChipDim) => {
        focusNext.current = chips[chips.findIndex((c) => c.dim === dim) + 1]?.dim ?? 'clearAll';
        onChange(clearChipPatch(filter, dim));
    };
    const clearAll = () => {
        focusNext.current = 'clearAll';
        onChange(clearedFilter());
    };

    return (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[0.6875rem]">
            {resultCount !== null ? (
                <span className={MATCH_COUNT_CLASS}>{matchCountLabel(resultCount)}</span>
            ) : null}
            {chips.map((c) => (
                <button
                    key={c.dim}
                    ref={(el) => {
                        if (el) chipRefs.current.set(c.dim, el);
                        else chipRefs.current.delete(c.dim);
                    }}
                    type="button"
                    onClick={() => clearChip(c.dim)}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 hover:bg-accent-soft/70 ${FILTER_CHIP_CLASS}`}
                    title="Remove filter"
                >
                    <span>{c.label}</span>
                    <span aria-hidden>✕</span>
                </button>
            ))}
            <button
                ref={clearAllRef}
                type="button"
                onClick={clearAll}
                className={`rounded px-1.5 py-0.5 hover:text-text ${CLEAR_ALL_CLASS}`}
            >
                Clear all
            </button>
        </div>
    );
}
