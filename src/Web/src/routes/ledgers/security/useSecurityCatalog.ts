import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/lib/mutation';

import { fetchSecurities, refreshQuotes } from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { marketSeriesParts } from '@/lib/ledgerOperationDisplay';
import { invalidateConvertedReads, invalidateHomeReads } from '@/lib/registerInvalidation';
import type { QuoteRunOutcome, SecuritySummary } from '@/lib/types';

// The securities catalog's state, apart from how it is drawn: the search, the "Show inactive
// securities" box, the server's list, the on-demand price refresh and the words around them. The
// desktop table and the phone's cards draw the same hook, so a refresh's outcome line, a count and
// an empty wording are each one source.
//
// The role is the host's: only an editor is shown Refresh prices, and the page that draws it asks
// the role (ADR-0023 §L). Query keys are the Overview's and the page's, unchanged.

/** The columns the catalog sorts by. */
export type CatalogSort = 'ticker' | 'cusip' | 'name' | 'assetClass' | 'quantity' | 'price' | 'amount';

/** The order the catalog opens in, which is the Ledger Hub's Securities-section order: market value
 *  descending (see {@link sortKey}). */
export const DEFAULT_CATALOG_SORT = { key: 'amount', dir: 'desc' } as const;

/** A row's value in a sortable column; null when the row shows none ("—"). */
export function catalogSortValue(s: SecuritySummary, key: CatalogSort): string | number | null {
    switch (key) {
        case 'ticker': return s.ticker;
        case 'cusip': return s.cusip;
        case 'name': return s.name;
        case 'assetClass': return s.assetClass;
        case 'quantity': return s.totalQuantity !== 0 ? s.totalQuantity : null;
        case 'price': return s.latestPrice;
        // The order the page opens in (and the hub's): value, else shares, never null.
        case 'amount': return sortKey(s);
    }
}

/** Sort key for the catalog list — matches the Ledger Hub's
 *  Securities-section order. Market value when priced
 *  (qty × latest); raw qty as fallback when no price exists. Zero
 *  for never-held securities so they sort to the end. */
export function sortKey(s: SecuritySummary): number {
    if (s.totalQuantity === 0) return 0;
    if (s.latestPrice !== null) return Math.abs(s.totalQuantity * s.latestPrice);
    return Math.abs(s.totalQuantity);
}

/** One-line summary of a price-refresh outcome for the inline status. */
export function summarizeRefresh(o: QuoteRunOutcome): string {
    const changed = o.pricesInserted + o.pricesUpdated;
    // Rates, benchmark days and currency checks are stored by the same run (ADR-0114 D11).
    const series = marketSeriesParts(o);
    if (changed === 0 && series.length > 0) {
        const parts = [...series];
        if (o.securitiesUnresolved.length > 0) parts.push(`${o.securitiesUnresolved.length} unresolved`);
        return `No prices updated. Stored ${parts.join(' · ')}.`;
    }
    if (changed === 0) {
        return o.securitiesUnresolved.length > 0
            ? `No prices updated — ${o.securitiesUnresolved.length} ${
                  o.securitiesUnresolved.length === 1
                      ? 'security'
                      : 'securities'
              } had no available quote.`
            : 'Prices are already up to date.';
    }
    const parts = [`${o.pricesInserted} new`];
    if (o.pricesUpdated > 0) parts.push(`${o.pricesUpdated} updated`);
    if (o.securitiesUnresolved.length > 0) {
        parts.push(`${o.securitiesUnresolved.length} unresolved`);
    }
    parts.push(...series);
    return `Refreshed prices: ${parts.join(' · ')}.`;
}

/** The count beside the filters: "N of M securities" while the box hides some, else "N securities". */
export function catalogCountText(rows: readonly SecuritySummary[] | undefined, all: readonly SecuritySummary[] | undefined): string {
    return rows !== undefined && all !== undefined && rows.length !== all.length
        ? `${rows.length} of ${all.length} securities`
        : `${rows?.length ?? 0} securities`;
}

/** What an empty catalog says, and what to do about it: a search with no match, a catalog of only
 *  inactive securities, or none yet (the last offers an import to an editor). */
export function emptyCatalogWords(
    { search, all, canEdit }: { search: string; all: readonly SecuritySummary[] | undefined; canEdit: boolean },
): { message: string; hint: string | undefined } {
    return {
        message: search.length > 0
            ? `No securities match "${search}".`
            : all !== undefined && all.length > 0
                ? 'Every security is inactive.'
                : 'No securities yet.',
        hint: search.length > 0
            ? 'Try a different search.'
            : all !== undefined && all.length > 0
                ? 'Tick Show inactive securities to list them.'
                : canEdit ? 'Add one manually or import from Moneydance.' : undefined,
    };
}

export function useSecurityCatalog(ledgerId: string) {
    const queryClient = useQueryClient();

    const [search, setSearch] = useState('');
    // Inactive securities are listed, greyed, until this is unticked (as closed accounts and
    // inactive categories are in the filter lists).
    const [showInactive, setShowInactive] = useState(true);
    const [refreshOutcome, setRefreshOutcome] = useState<QuoteRunOutcome | null>(null);

    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId, search],
        queryFn: () => fetchSecurities(ledgerId, search),
    });

    // ADR-0054 D3: on-demand, ledger-wide price refresh. Fans out to every
    // enabled quote provider server-side; the outcome (new / updated /
    // unresolved) renders inline. Invalidates the catalog so refreshed
    // "Latest price" cells repaint.
    const refreshMutation = useMutation({
        mutationFn: () => refreshQuotes(ledgerId),
        onSuccess: (outcome) => {
            setRefreshOutcome(outcome);
            void queryClient.invalidateQueries({
                queryKey: ['securities', ledgerId],
            });
            // New prices move the market value of every account holding a
            // refreshed security, which the sidebar's figures include (FU-052),
            // and the home screen's balances (ADR-0079).
            void queryClient.invalidateQueries({
                queryKey: ['accounts', ledgerId],
            });
            invalidateHomeReads(queryClient, ledgerId);
            // The refresh also fetches exchange rates and benchmark history (ADR-0114
            // D11), which every converted figure, the rates view and the benchmark
            // list's availability read.
            invalidateConvertedReads(queryClient, ledgerId);
        },
    });

    const all = securitiesQuery.data;
    const rows = useMemo(
        () => (showInactive ? all : all?.filter((s) => s.isActive)),
        [all, showInactive],
    );

    return {
        search, setSearch,
        showInactive, setShowInactive,
        securitiesQuery,
        /** Every security the search matched. */
        all,
        /** Those the "Show inactive securities" box leaves showing. */
        rows,
        countText: catalogCountText(rows, all),
        refresh: () => refreshMutation.mutate(),
        isRefreshing: refreshMutation.isPending,
        /** The outcome of the last refresh as one line, or the sentence of its failure; null before either. */
        refreshLine: refreshMutation.isError
            ? { failed: true as const, text: `Could not refresh prices: ${errorMessage(refreshMutation.error, 'Could not load securities.')}` }
            : refreshOutcome ? { failed: false as const, text: summarizeRefresh(refreshOutcome) } : null,
    };
}
