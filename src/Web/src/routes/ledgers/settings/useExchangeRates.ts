import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';

import { addFxRate, fetchFxRatePage, fetchQuotesPrefs } from '@/lib/api';
import { serverDayInputValue, shiftDateInputValue } from '@/lib/dates';
import { useFxRatesView } from '@/lib/marketSeriesQueries';
import { useMutation } from '@/lib/mutation';
import { invalidateConvertedReads } from '@/lib/registerInvalidation';
import type { FxPair } from '@/lib/types';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { PAGE_SIZE, addRateRefusal, pairKey } from './exchangeRatesModel';
import { FRANKFURTER } from './useMarketData';

/**
 * Settings → Exchange rates (ADR-0114 D9, D10): the currency pairs the ledger needs to combine its
 * accounts into its reporting currency, how far each is covered, and which pair's rates are open. A
 * day with no stored rate can take one typed by an owner or an editor (`startAdding`); a viewer reads
 * the same view without it. A stored rate is never changed, so nothing edits one.
 */
export function useExchangeRates(ledgerId: string) {
    const { canEdit } = useLedgerRole(ledgerId);
    const viewQuery = useFxRatesView(ledgerId);
    // The reader's own Frankfurter switch (ADR-0114 D8), which a fetch of rates needs;
    // the Quotes tab's read, so a change there shows here.
    const prefsQuery = useQuery({
        queryKey: ['quotes-prefs', ledgerId],
        queryFn: () => fetchQuotesPrefs(ledgerId),
    });
    const fetching = prefsQuery.data ? prefsQuery.data.enabledProviders.includes(FRANKFURTER) : undefined;
    // The pairs whose stored rates are open, by key.
    const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
    const [adding, setAdding] = useState<FxPair | null>(null);

    const toggle = (p: FxPair) =>
        setOpen((was) => {
            const next = new Set(was);
            if (next.has(pairKey(p))) next.delete(pairKey(p));
            else next.add(pairKey(p));
            return next;
        });

    return {
        canEdit,
        viewQuery,
        view: viewQuery.data,
        /** Whether Frankfurter is on for the reader; undefined until that is read. */
        fetching,
        toggle,
        isOpen: (p: FxPair) => open.has(pairKey(p)),
        /** The pair a rate is being added to, or null. A reader who cannot edit never has one. */
        adding: canEdit ? adding : null,
        startAdding: (p: FxPair) => { if (canEdit) setAdding(p); },
        stopAdding: () => setAdding(null),
    };
}

/** A pair's newest stored rate, one row of its first page. */
export function usePairLatest(ledgerId: string, pair: FxPair) {
    const query = useQuery({
        queryKey: ['fx-rates', ledgerId, pair.fromCurrency, pair.toCurrency, 'latest'],
        queryFn: () => fetchFxRatePage(ledgerId, pair.fromCurrency, pair.toCurrency, { limit: 1 }),
    });
    return { query, latest: query.data?.rates[0] ?? null };
}

/** One pair's stored rates, newest first, a page at a time (RATES-2). */
export function usePairRates(ledgerId: string, pair: FxPair) {
    const ratesQuery = useInfiniteQuery({
        queryKey: ['fx-rates', ledgerId, pair.fromCurrency, pair.toCurrency, 'pages'],
        queryFn: ({ pageParam }) =>
            fetchFxRatePage(ledgerId, pair.fromCurrency, pair.toCurrency, {
                before: pageParam ?? undefined,
                limit: PAGE_SIZE,
            }),
        initialPageParam: null as string | null,
        getNextPageParam: (last) => last.nextBefore,
    });
    const rates = useMemo(() => ratesQuery.data?.pages.flatMap((p) => p.rates) ?? [], [ratesQuery.data]);
    return {
        ratesQuery,
        rates,
        hasMore: ratesQuery.hasNextPage,
        loadingMore: ratesQuery.isFetchingNextPage,
        loadMore: () => void ratesQuery.fetchNextPage(),
    };
}

/** What sits under the day field of Add rate. */
export type AddRateHint =
    | { kind: 'taken' }
    | { kind: 'future' }
    /** The day was looked up and holds no rate. */
    | { kind: 'free' }
    | { kind: 'default' };

/**
 * Type a rate for a day with none (RATES-3, RATES-4). The pair is fixed; the day must have begun on
 * the server (UTC) and hold no stored rate, which is looked up as the day is picked, naming the rate
 * already stored (`taken`). A saved rate is marked Manual and never changed. The server refuses a taken
 * day too, as the backstop. The rate is sent as typed: no currency's places round it. `onDone` runs
 * once a rate is saved.
 */
export function useAddRate(ledgerId: string, pair: FxPair, onDone: () => void) {
    const queryClient = useQueryClient();
    const [date, setDate] = useState('');
    const [rateText, setRateText] = useState('');
    // No rate can be stored for a day after the server's (ADR-0114 D9), so the field stops there.
    const today = serverDayInputValue();
    const dateValid = /^\d{4}-\d{2}-\d{2}$/.test(date);

    // What is stored on the day picked: the newest rate before the day after it.
    const dayQuery = useQuery({
        queryKey: ['fx-rates', ledgerId, pair.fromCurrency, pair.toCurrency, 'day', date],
        queryFn: () => fetchFxRatePage(ledgerId, pair.fromCurrency, pair.toCurrency, {
            before: shiftDateInputValue(date, 1),
            limit: 1,
        }),
        enabled: dateValid,
    });
    const stored = dayQuery.data?.rates[0];
    const taken = stored !== undefined && stored.date === date ? stored : null;
    const inFuture = dateValid && date > today;

    const addMutation = useMutation({
        mutationFn: (entry: { date: string; rate: number }) => addFxRate(ledgerId, {
            fromCurrency: pair.fromCurrency,
            toCurrency: pair.toCurrency,
            date: entry.date,
            rate: entry.rate,
        }),
        onSuccess: () => {
            // A new rate can turn a "no rate" figure into a number anywhere the
            // ledger converts, and fills the pair's coverage.
            invalidateConvertedReads(queryClient, ledgerId);
            onDone();
        },
    });

    const rate = Number(rateText);
    const rateValid = rateText.trim().length > 0 && Number.isFinite(rate) && rate > 0;
    const unavailable = !dateValid || !rateValid || taken !== null || inFuture;

    let hint: AddRateHint;
    if (taken !== null) hint = { kind: 'taken' };
    else if (inFuture) hint = { kind: 'future' };
    else if (dateValid && dayQuery.isSuccess) hint = { kind: 'free' };
    else hint = { kind: 'default' };

    return {
        date, setDate,
        rateText, setRateText,
        today,
        dateValid,
        dayQuery,
        /** The rate already stored on the day picked, or null. */
        taken,
        inFuture,
        hint,
        rate, rateValid,
        unavailable,
        addMutation,
        /** Saves the rate, when a valid day and rate are given and the day is free. */
        submit: () => {
            if (!unavailable) addMutation.mutate({ date, rate });
        },
        /** The refusal in words, naming the day that was sent; null when there is none. */
        refusal: addMutation.isError
            ? addRateRefusal(addMutation.error, pair, addMutation.variables?.date ?? date)
            : null,
    };
}
