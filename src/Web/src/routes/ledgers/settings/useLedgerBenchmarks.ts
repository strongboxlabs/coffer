import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { ApiError, addBenchmark, removeBenchmark } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useBenchmarks } from '@/lib/marketSeriesQueries';
import { useMutation } from '@/lib/mutation';
import type { Benchmark } from '@/lib/types';

/** How many benchmarks a ledger keeps (ADR-0114 D1); the server refuses a fourth. */
export const MAX_BENCHMARKS = 3;

/** The refusals that are about the symbol typed, which marks the field invalid. The
 *  others (Yahoo off, the cap, Yahoo unreachable) are about the moment, not the symbol. */
const SYMBOL_REFUSALS: ReadonlySet<string> = new Set([
    'benchmark-symbol-invalid',
    'benchmark-already-added',
    'benchmark-is-index',
    'benchmark-instrument-unsupported',
    'benchmark-no-adjusted-close',
    'currency-missing',
    'currency-unknown',
    'ticker-not-resolved',
]);

/** A benchmark as a confirm names it: the fund and its symbol, or the symbol alone when
 *  Yahoo gave no name. */
export function benchmarkLabel(b: Benchmark): string {
    return b.name === b.symbol ? b.symbol : `${b.name} (${b.symbol})`;
}

/**
 * A refused add in plain words, naming the symbol (ADR-0114 D1, D2). Each code the
 * server answers has its own sentence; one it does not know falls back to its detail.
 */
export function refusalText(error: unknown, symbol: string): string {
    const code = error instanceof ApiError ? error.code : undefined;
    switch (code) {
        case 'benchmark-symbol-invalid':
            return 'Enter a Yahoo Finance symbol for a fund or ETF, such as VT.';
        case 'benchmark-already-added':
            return `${symbol} is already one of this ledger's benchmarks.`;
        case 'benchmark-limit-reached':
            return `A ledger keeps up to three benchmarks. Remove one to add another.`;
        case 'benchmark-is-index':
            return `${symbol} is an index, not a fund. An index has no dividend-adjusted close, so it cannot show total return. Add a fund or ETF that tracks it.`;
        case 'benchmark-instrument-unsupported':
            return `Yahoo Finance does not list ${symbol} as a fund or ETF. A benchmark is a fund or ETF, so its total return can be measured.`;
        case 'benchmark-no-adjusted-close':
            return `Yahoo Finance returned no dividend-adjusted close for ${symbol}, so its total return cannot be measured. A benchmark needs a fund or ETF that has one.`;
        case 'currency-missing':
            return `Yahoo Finance names no currency for ${symbol}, so its line could not be converted. It cannot be a benchmark.`;
        case 'currency-unknown':
            return `Yahoo Finance quotes ${symbol} in a currency Coffer does not recognise, so it cannot be a benchmark.`;
        case 'ticker-not-resolved':
            return `Yahoo Finance found nothing for ${symbol}. Check the symbol as Yahoo Finance writes it, such as VT or a listing with its exchange suffix.`;
        case 'rate-limited':
            return `Yahoo Finance is limiting requests right now, so ${symbol} could not be checked. Try again in a few minutes.`;
        case 'fetch-failed':
            return `Coffer could not reach Yahoo Finance to check ${symbol}. Nothing was added. Try again later.`;
        case 'parse-failed':
            return `Yahoo Finance answered with something Coffer could not read, so ${symbol} was not checked. Nothing was added. Try again later.`;
        default:
            return errorMessage(error, 'Could not add the benchmark.');
    }
}

/** What sits under the symbol field: the cap reached, the Yahoo switch off (with the way to it), or the count. */
export type BenchmarkHint =
    | { kind: 'cap' }
    | { kind: 'yahoo-off' }
    | { kind: 'count'; used: number; max: number };

/**
 * The ledger's benchmarks, read and written (ADR-0114 D1, D2): up to three funds or ETFs a Returns
 * report can draw beside the ledger's return. Owners and editors add and remove them; a viewer reads
 * the list. The desktop's section and the phone's both read it.
 *
 * Adding one asks Yahoo Finance (egress), under the reader's own Yahoo opt-in (`yahooOn`), so with
 * Yahoo off, or the opt-in not yet read, or three already, adding is `unavailable` before anything is
 * typed. The server refuses too, in the same words. Removing one asks first (`removing`), because a
 * saved Returns report may carry it.
 */
export function useLedgerBenchmarks(
    ledgerId: string,
    { canEdit, yahooOn }: {
        canEdit: boolean;
        /** The reader's Yahoo opt-in; undefined while it is read. */
        yahooOn: boolean | undefined;
    },
) {
    const queryClient = useQueryClient();
    const [symbol, setSymbol] = useState('');
    const [removing, setRemoving] = useState<Benchmark | null>(null);

    const benchmarksQuery = useBenchmarks(ledgerId);
    const benchmarks = benchmarksQuery.data ?? [];

    const addMutation = useMutation({
        mutationFn: (s: string) => addBenchmark(ledgerId, s),
        onSuccess: () => {
            setSymbol('');
            void queryClient.invalidateQueries({ queryKey: ['benchmarks', ledgerId] });
        },
    });
    const removeMutation = useMutation({
        mutationFn: (id: string) => removeBenchmark(ledgerId, id),
        onSuccess: async () => {
            setRemoving(null);
            await queryClient.invalidateQueries({ queryKey: ['benchmarks', ledgerId] });
        },
    });

    const typed = symbol.trim().toUpperCase();
    const atCap = benchmarks.length >= MAX_BENCHMARKS;
    // Unavailable, not busy: three already, Yahoo off, or the opt-in not yet read.
    const unavailable = atCap || yahooOn !== true;
    const busy = addMutation.isPending || removeMutation.isPending;
    const addRefusal = addMutation.error ?? null;
    const addCode = addRefusal instanceof ApiError ? addRefusal.code : undefined;
    const symbolInvalid = addCode !== undefined && SYMBOL_REFUSALS.has(addCode);
    const sentSymbol = addMutation.variables ?? typed;

    let hint: BenchmarkHint;
    if (atCap) hint = { kind: 'cap' };
    else if (yahooOn === false) hint = { kind: 'yahoo-off' };
    else hint = { kind: 'count', used: benchmarks.length, max: MAX_BENCHMARKS };

    return {
        benchmarksQuery,
        benchmarks,
        loading: benchmarksQuery.isPending,
        failed: benchmarksQuery.isError,
        /** Adding is offered: an owner or an editor, once the list is read. */
        canAdd: canEdit && benchmarksQuery.isSuccess,
        canRemove: canEdit,
        symbol, setSymbol,
        /** The symbol as it is sent: trimmed and upper-cased. */
        typed,
        removing, setRemoving,
        addMutation, removeMutation,
        atCap, unavailable, busy,
        addRefusal, addCode, symbolInvalid,
        /** The symbol the last add sent, which a refusal names; the typed one before any. */
        sentSymbol,
        hint,
        /** Sends the typed symbol, when there is one and adding is available. */
        submit: () => {
            if (typed.length > 0 && !unavailable) addMutation.mutate(typed);
        },
        /** Removes the benchmark being asked about. */
        confirmRemove: () => {
            if (removing) removeMutation.mutate(removing.id);
        },
    };
}
