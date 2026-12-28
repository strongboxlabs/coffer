import { useEffect, useId, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';

import { cn } from '@/lib/cn';
import { RATES_LINK_CLASS } from '@/lib/conversion';
import { FieldLabel } from '@/components/ui/FieldLabel';
import {
    dismissOnEscape,
    happenedInside,
    useDismissOnPageEscape,
    useReturnFocusOnClose,
} from '@/components/ui/popoverDismissal';

import {
    LOADING_BENCHMARKS_TEXT, NO_BENCHMARKS_TEXT, REMOVED_BENCHMARK_TEXT, benchmarkAddersText, useBenchmarkChoices,
} from './benchmarkModel';

/**
 * The Returns report's Benchmark control (ADR-0114 D1): a popover in the Range
 * picker's shape, listing None and the ledger's benchmarks in their order.
 *
 * The choices, the reason a benchmark cannot be drawn and the words are
 * benchmarkModel's, which the phone's Benchmark sheet reads too. A pick that cannot
 * be drawn is listed disabled with its reason, and stays focusable (aria-disabled)
 * so the reason is heard.
 */

const OPTION = 'flex w-full items-center px-2.5 py-1 text-left text-xs hover:bg-surface-hover';
const PICKED = 'bg-accent-soft text-accent-soft-text';

export function BenchmarkPicker({ ledgerId, value, onChange, canEdit, seriesCurrency }: {
    ledgerId: string;
    /** The picked symbol; undefined for None. */
    value: string | undefined;
    onChange: (symbol: string | undefined) => void;
    /** The currency of the line a benchmark is drawn against; undefined while unknown. */
    seriesCurrency: string | undefined;
    /** Whether the reader can manage the list: the empty list's pointer says who can. */
    canEdit: boolean;
}) {
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);
    const ids = useId();
    const { shown, noneActive, choices, removed, list } = useBenchmarkChoices(ledgerId, value, seriesCurrency);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            if (rootRef.current && !happenedInside(e, rootRef.current)) setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open]);
    useDismissOnPageEscape(open, () => setOpen(false));
    useReturnFocusOnClose(open, toggleRef);

    const choose = (symbol: string | undefined) => {
        onChange(symbol);
        setOpen(false);
    };

    return (
        <div
            ref={rootRef}
            className="relative flex min-w-0 flex-col gap-1"
            onKeyDown={(e) => { if (open) dismissOnEscape(e, () => setOpen(false)); }}
        >
            <FieldLabel htmlFor={`${ids}-toggle`}>Benchmark</FieldLabel>
            <button
                ref={toggleRef}
                id={`${ids}-toggle`}
                type="button"
                aria-expanded={open}
                aria-haspopup="listbox"
                aria-controls={open ? `${ids}-list` : undefined}
                aria-label={`Benchmark: ${shown}`}
                onClick={() => setOpen((v) => !v)}
                className="flex h-control-28px items-center gap-2 rounded border border-border bg-surface px-2 text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
                <span className="truncate">{shown}</span>
                <span aria-hidden className="text-[0.625rem] text-text-subtle">▾</span>
            </button>

            {open ? (
                <div className="absolute top-full left-0 z-50 mt-1 w-fixed-320px overflow-hidden rounded border border-border-strong bg-surface shadow-lg">
                    <p className="px-2.5 pt-2 pb-1 text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                        Compare with
                    </p>
                    <ul id={`${ids}-list`} role="listbox" aria-label="Benchmark" className="pb-1">
                        <li>
                            <button
                                type="button"
                                role="option"
                                aria-selected={noneActive}
                                onClick={() => choose(undefined)}
                                className={cn(OPTION, noneActive ? PICKED : 'text-text')}
                            >
                                None
                            </button>
                        </li>
                        {choices.map((b) => {
                            if (b.unavailable !== null) {
                                return (
                                    <li key={b.id}>
                                        <button
                                            type="button"
                                            role="option"
                                            aria-selected={b.active}
                                            aria-disabled
                                            aria-describedby={`${ids}-why-${b.id}`}
                                            // Disabled: kept focusable (aria-disabled) so the reason is heard.
                                            onClick={() => undefined}
                                            className={cn(
                                                'flex w-full cursor-not-allowed flex-col items-start gap-0.5 px-2.5 py-1 text-left text-xs text-text-subtle',
                                                b.active && PICKED,
                                            )}
                                        >
                                            <span className="flex w-full items-center justify-between gap-2">
                                                <span className="truncate">{b.label}</span>
                                                <span className="shrink-0 font-mono text-[0.625rem]">{b.currencyCode}</span>
                                            </span>
                                            <span id={`${ids}-why-${b.id}`} className="text-[0.6875rem] leading-[1.4] text-text-muted">
                                                {b.unavailable}
                                            </span>
                                        </button>
                                    </li>
                                );
                            }
                            return (
                                <li key={b.id}>
                                    <button
                                        type="button"
                                        role="option"
                                        aria-selected={b.active}
                                        onClick={() => choose(b.symbol)}
                                        className={cn(OPTION, 'justify-between gap-2', b.active ? PICKED : 'text-text')}
                                    >
                                        <span className="truncate">{b.label}</span>
                                        <span className={cn('shrink-0 font-mono text-[0.625rem]', !b.active && 'text-text-subtle')}>
                                            {b.currencyCode}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                        {removed ? (
                            <li>
                                <button
                                    type="button"
                                    role="option"
                                    aria-selected
                                    aria-disabled
                                    aria-describedby={`${ids}-removed`}
                                    // Disabled: nothing to pick, and it is the pick already.
                                    onClick={() => undefined}
                                    className="flex w-full cursor-not-allowed flex-col items-start gap-0.5 px-2.5 py-1 text-left text-xs text-text-subtle"
                                >
                                    <span className="truncate">{value}</span>
                                    <span id={`${ids}-removed`} className="text-[0.6875rem] leading-[1.4] text-text-muted">
                                        {REMOVED_BENCHMARK_TEXT}
                                    </span>
                                </button>
                            </li>
                        ) : null}
                    </ul>
                    {list.state === 'loading' ? (
                        <p className="border-t border-border px-2.5 py-2 text-xs text-text-muted">{LOADING_BENCHMARKS_TEXT}</p>
                    ) : list.state === 'error' ? (
                        <p role="alert" className="border-t border-border px-2.5 py-2 text-xs text-state-danger">
                            {list.message}
                        </p>
                    ) : list.state === 'empty' ? (
                        <p className="border-t border-border px-2.5 py-2 text-[0.6875rem] leading-[1.4] text-text-muted">
                            {NO_BENCHMARKS_TEXT}{' '}
                            {benchmarkAddersText(canEdit)}
                            <Link
                                to="/ledgers/$ledgerId/settings"
                                params={{ ledgerId }}
                                search={{ tab: 'quotes' }}
                                className={RATES_LINK_CLASS}
                            >
                                Settings → Quotes
                            </Link>
                            .
                        </p>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
