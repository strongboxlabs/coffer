import { useEffect, useId, useRef, useState } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from '@/components/ui/popoverDismissal';
import type { ReportTransactionKind } from '@/types/report';

import { KINDS_HINT, TRANSACTION_KINDS, kindOn, kindsLabel, toggleKind } from './kindsModel';

/**
 * The Transactions report's Kinds (ADR-0117 D5): which lines it lists, by
 * the other side of each one: an expense category, an income category, or another
 * real account (a transfer). All three by default.
 *
 * The kinds and the rule that all is the absence of a choice and at least one stays
 * ticked are kindsModel's, which the phone's settings row reads too.
 */
export function KindsPicker({ kinds, onChange }: {
    /** Absent: all three, adjustments included. */
    kinds: readonly ReportTransactionKind[] | undefined;
    onChange: (kinds: ReportTransactionKind[] | undefined) => void;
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
    // Esc closes it, from inside or from the page, and focus goes back to the button
    // however it closes (ADR-0023 §L).
    useDismissOnPageEscape(open, () => setOpen(false));
    useReturnFocusOnClose(open, toggleRef);

    const on = (k: ReportTransactionKind) => kindOn(kinds, k);
    const toggle = (k: ReportTransactionKind) => {
        const next = toggleKind(kinds, k);
        if (next !== null) onChange(next.kinds);
    };
    const label = kindsLabel(kinds);

    return (
        <div
            ref={rootRef}
            className="relative shrink-0"
            onKeyDown={(e) => { if (open) dismissOnEscape(e, () => setOpen(false)); }}
        >
            <button
                ref={toggleRef}
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                aria-controls={popId}
                className="inline-flex h-control-28px items-center gap-1 rounded border border-border bg-surface px-2 text-xs text-text hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
                Kinds: {label}
                <span aria-hidden className="text-[0.625rem] text-text-subtle">▾</span>
            </button>
            {open ? (
                <div
                    id={popId}
                    role="group"
                    aria-label="Kinds"
                    className="absolute top-full left-0 z-30 mt-1 w-fixed-176px space-y-1.5 rounded border border-border bg-surface p-2 text-xs shadow-lg"
                >
                    {TRANSACTION_KINDS.map((k) => (
                        <Checkbox
                            key={k}
                            label={k}
                            checked={on(k)}
                            onChange={() => toggle(k)}
                            wrapperClassName="text-xs text-text"
                        />
                    ))}
                    <p className="text-[0.6875rem] leading-[1.4] text-text-subtle">
                        {KINDS_HINT}
                    </p>
                </div>
            ) : null}
        </div>
    );
}
