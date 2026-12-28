import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
    fetchQuoteProviders,
    fetchQuotesPrefs,
    saveQuotesPrefs,
} from '@/lib/api';
import { useLedgerRole } from '@/lib/useLedgerRole';
import { useMutation } from '@/lib/mutation';
import type { QuotesPrefs } from '@/lib/types';

/** The Yahoo Finance provider's key: the prices and benchmarks provider (ADR-0114 D8). */
export const YAHOO = 'yahoo';
/** Frankfurter's key: the exchange-rate provider (ADR-0114 D4, D8). */
export const FRANKFURTER = 'frankfurter';

/** ` (host)`, the host a provider's requests go to, or nothing when it is not known. */
const at = (host: string | null) => (host ? ` (${host})` : '');

/** What each provider fetches and sends, and where, under its name (the data-sources
 *  board): the host in brackets is the install's own, so one that points Frankfurter
 *  at its own container shows that. A provider the SPA does not know yet shows its
 *  name alone. */
const PROVIDER_LINES: Record<string, (host: string | null) => readonly string[]> = {
    [YAHOO]: (host) => [
        `End-of-day prices from Yahoo Finance${at(host)} for holdings that have a public ticker.`,
        "Also checks and fetches this ledger's benchmark funds for the Returns report.",
    ],
    [FRANKFURTER]: (host) => [
        `Daily exchange rates from Frankfurter${at(host)}, so totals that combine accounts in different currencies are converted into the ledger's reporting currency.`,
        'Sent: currency codes and dates only. No amounts and no account data.',
    ],
};

/** The paragraphs under a provider's name: what it fetches and sends, and where. */
export function providerLines(key: string, host: string | null): readonly string[] {
    return PROVIDER_LINES[key]?.(host) ?? [];
}

/**
 * The Quotes section's read and write model (ADR-0057): the providers this install offers, the
 * reader's own switches for this ledger, and the save a switch makes. The desktop's panel and the
 * phone's section both read it, so the two cannot come to write different lists.
 *
 * Every switch writes the WHOLE list, built from the last one read, never one provider alone: a
 * second change never drops the first. A provider stays off until it is enabled here.
 */
export function useMarketData(ledgerId: string) {
    const queryClient = useQueryClient();
    // The providers are the reader's own choice, which a viewer makes too; the
    // ledger's refresh schedule is an owner's or an editor's (PUT /schedules).
    const { canEdit } = useLedgerRole(ledgerId);
    const providersQuery = useQuery({
        queryKey: ['quote-providers', ledgerId],
        queryFn: () => fetchQuoteProviders(ledgerId),
    });
    const prefsQuery = useQuery({
        queryKey: ['quotes-prefs', ledgerId],
        queryFn: () => fetchQuotesPrefs(ledgerId),
    });

    const mutation = useMutation({
        mutationFn: (next: QuotesPrefs) => saveQuotesPrefs(ledgerId, next),
        onSuccess: (saved) => {
            queryClient.setQueryData(['quotes-prefs', ledgerId], saved);
            // Turning Frankfurter on starts a backfill of the ledger's rates (ADR-0114
            // D11), which the Exchange rates tab shows as they land; the benchmark
            // list's availability reads the reader's Yahoo switch and those rates.
            void queryClient.invalidateQueries({ queryKey: ['fx-rates', ledgerId] });
            void queryClient.invalidateQueries({ queryKey: ['benchmarks', ledgerId] });
        },
    });

    const enabled = prefsQuery.data?.enabledProviders ?? [];

    function toggle(key: string, on: boolean) {
        const next = on
            ? Array.from(new Set([...enabled, key]))
            : enabled.filter((k) => k !== key);
        mutation.mutate({ enabledProviders: next });
    }

    return {
        canEdit,
        providersQuery,
        prefsQuery,
        /** The save a switch makes (its `isPending` holds every switch). */
        mutation,
        providers: providersQuery.data ?? [],
        /** The provider keys the reader has switched on. */
        enabled,
        toggle,
        /** The reader's Yahoo opt-in; undefined while it is read. */
        yahooOn: prefsQuery.isSuccess ? enabled.includes(YAHOO) : undefined,
        loading: providersQuery.isPending || prefsQuery.isPending,
        /** Why the lists could not be read, or null. */
        loadError: providersQuery.error ?? prefsQuery.error,
        loadFailed: providersQuery.isError || prefsQuery.isError,
        /** The refusal of the last save, or null. */
        saveError: mutation.isError ? mutation.error : null,
    };
}
