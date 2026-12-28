import { useCallback, useSyncExternalStore } from 'react';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';

import type { SecurityPricesPage } from '@/lib/types';

/**
 * The currency a new price takes when none is typed (`SecurityPricesPage.defaultCurrencyCode`), read
 * from the prices the security's page holds, so the price sheet needs no prop for it: a currency
 * (the code), null when nothing settles one, and undefined while the prices page has not arrived.
 *
 * The page's prices are an infinite query, so this reads its cache entry and follows it (a plain
 * `useQuery` on the same key would write one page over the pages the list holds). The value is a
 * primitive, so a cache event that changes nothing here draws nothing again.
 */
export function useDefaultPriceCurrency(ledgerId: string, securityId: string): string | null | undefined {
    const queryClient = useQueryClient();
    const read = (): string | null | undefined => {
        const data = queryClient.getQueryData<InfiniteData<SecurityPricesPage>>(['security-prices', ledgerId, securityId]);
        return data ? (data.pages[0]?.defaultCurrencyCode ?? null) : undefined;
    };
    const subscribe = useCallback(
        (notify: () => void) => queryClient.getQueryCache().subscribe(() => notify()),
        [queryClient],
    );
    return useSyncExternalStore(subscribe, read, read);
}
