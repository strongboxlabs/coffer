import { useEffect, useId, useRef, useState } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from '@/components/ui/popoverDismissal';
import type { ReportTransactionKind } from '@/types/report';

/** The kinds in the order the control lists them. */
const TRANSACTION_KINDS: readonly ReportTransactionKind[] = ['Expense', 'Income', 'Transfer'];

/**
 * The Transactions report's Kinds (ADR-0117 D5): which lines it lists, by
 * the other side of each one: an expense category, an income category, or another
 * real account (a transfer). All three by default.
 *
 * ALL IS THE ABSENCE OF A CHOICE, and it also lists the adjustment lines no kind
 * names (ADR-0117 D5), so ticking the third kind back on returns to it rather than
 * to the three kinds without adjustments. At least one stays ticked: a list of no
 * kind is no report.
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

    const on = (k: ReportTransactionKind) => kinds === undefined || kinds.includes(k);
    const toggle = (k: ReportTransactionKind) => {
        const next = TRANSACTION_KINDS.filter((x) => (x === k ? !on(x) : on(x)));
        if (next.length === 0) return;
        onChange(next.length === TRANSACTION_KINDS.length ? undefined : next);
    };
    const label = kinds === undefined ? 'All' : TRANSACTION_KINDS.filter(on).join(', ');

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
                        All three also lists adjustments. At least one stays on.
                    </p>
                </div>
            ) : null}
        </div>
    );
}
