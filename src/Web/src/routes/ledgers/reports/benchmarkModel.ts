import { errorMessage } from '@/lib/errorMessage';
import { useBenchmarks } from '@/lib/marketSeriesQueries';
import type { Benchmark } from '@/lib/types';

import { benchmarkLabel } from './returnsModel';

/**
 * The Returns and Holdings performance Benchmark control (ADR-0114 D1) as data: None
 * and the ledger's benchmarks in their order, each with the reason it cannot be drawn
 * when it cannot. The Benchmark popover and the phone's Benchmark sheet both read it.
 *
 * The pick is the spec's `benchmark`, so it saves with the report and rides the URL.
 * The list is the ledger's, managed in Settings → Quotes, which an empty list points
 * to. A pick that cannot be drawn is listed with its reason and cannot be chosen: a
 * saved pick of a symbol the ledger no longer holds stays the pick, and the list says
 * why it draws nothing. The server says what it knows stands in a benchmark's way
 * (ADR-0114 D1): no history stored yet, or no rate from its currency into the series'
 * at all, so no point of its line could be drawn. A benchmark with only some days
 * missing stays pickable; the chart says which points it has no value for.
 */

/** Why `b` cannot be drawn against a series in `seriesCurrency`, in words; null when it
 *  can, or when the list has not said. */
export function benchmarkUnavailableText(b: Benchmark, seriesCurrency: string | undefined): string | null {
    const a = b.availability;
    if (!a) return null;
    if (a.unavailableReason === 'yahoo-off') {
        return 'No history is stored for it yet, and Yahoo Finance is off for you on this ledger, so nothing fetches it. Turn Yahoo on in Settings → Quotes.';
    }
    if (a.unavailableReason === 'no-history') {
        return 'No history is stored for it yet. It is fetched with the next refresh.';
    }
    if (seriesCurrency !== undefined && b.currencyCode !== seriesCurrency && a.noRatesInto.includes(seriesCurrency)) {
        return `Priced in ${b.currencyCode}, and these lines are in ${seriesCurrency}. No ${b.currencyCode} → ${seriesCurrency} rate is stored, so it cannot be converted.`;
    }
    return null;
}

/** What the list says of a pick the ledger no longer holds. */
export const REMOVED_BENCHMARK_TEXT = 'No longer one of this ledger’s benchmarks, so it draws nothing.';
/** What the list says while the benchmarks are read. */
export const LOADING_BENCHMARKS_TEXT = 'Loading benchmarks…';
/** What the list says of an empty ledger list; the pointer to Settings follows it. */
export const NO_BENCHMARKS_TEXT = 'This ledger has no benchmarks yet.';
/** Who adds a benchmark: the sentence's lead-in to its "Settings → Quotes" pointer. */
export const benchmarkAddersText = (canEdit: boolean): string =>
    (canEdit ? 'Add one in ' : 'An owner or editor adds them in ');

/** One benchmark of the list: its words, its currency, whether it is the pick, and why it cannot be drawn. */
export interface BenchmarkChoice {
    readonly id: string;
    readonly symbol: string;
    readonly label: string;
    readonly currencyCode: string;
    readonly active: boolean;
    /** Null when it can be drawn: a choice with a reason is listed but cannot be chosen. */
    readonly unavailable: string | null;
}

export interface BenchmarkChoices {
    /** What the closed control says: None, the pick's name, or the symbol a removed pick held. */
    readonly shown: string;
    /** None is the pick. */
    readonly noneActive: boolean;
    readonly choices: readonly BenchmarkChoice[];
    /** The pick is a symbol the list, once read, does not hold: listed last, disabled, with its reason. */
    readonly removed: boolean;
}

/**
 * The choices over a list. `loaded` is whether the list has answered: a symbol the
 * list does not hold is "removed" only then, never while the list is on its way.
 */
export function benchmarkChoices(
    list: readonly Benchmark[],
    value: string | undefined,
    seriesCurrency: string | undefined,
    loaded: boolean,
): BenchmarkChoices {
    const picked = value === undefined ? undefined : list.find((b) => b.symbol === value);
    return {
        shown: value === undefined ? 'None' : picked ? benchmarkLabel(picked.name, picked.symbol) : value,
        noneActive: value === undefined,
        choices: list.map((b) => ({
            id: b.id,
            symbol: b.symbol,
            label: benchmarkLabel(b.name, b.symbol),
            currencyCode: b.currencyCode,
            active: b.symbol === value,
            unavailable: benchmarkUnavailableText(b, seriesCurrency),
        })),
        removed: value !== undefined && loaded && picked === undefined,
    };
}

/** What sits under the list: nothing once it is read and holds benchmarks. */
export type BenchmarkListState =
    | { readonly state: 'loading' }
    | { readonly state: 'error'; readonly message: string }
    | { readonly state: 'empty' }
    | { readonly state: 'ready' };

/** The ledger's benchmarks as the control's choices, read under the key every benchmark list shares. */
export function useBenchmarkChoices(
    ledgerId: string,
    value: string | undefined,
    seriesCurrency: string | undefined,
): BenchmarkChoices & { readonly list: BenchmarkListState } {
    const benchmarks = useBenchmarks(ledgerId);
    const data = benchmarks.data ?? [];
    const list: BenchmarkListState = benchmarks.isPending
        ? { state: 'loading' }
        : benchmarks.isError
            ? { state: 'error', message: errorMessage(benchmarks.error, 'The benchmarks could not be loaded.') }
            : data.length === 0 ? { state: 'empty' } : { state: 'ready' };
    return { ...benchmarkChoices(data, value, seriesCurrency, benchmarks.isSuccess), list };
}
