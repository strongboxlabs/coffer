import type { AccountSummary } from '@/lib/types';

/**
 * What an account row shows once one is picked: its path, or its name where the path is not
 * known; null while none is. An archived account still shows, so a row that names one reads
 * as it is stored.
 */
export function pickedAccountText(
    accounts: readonly AccountSummary[],
    accountPaths: ReadonlyMap<string, string>,
    id: string | null,
): string | null {
    if (id === null) return null;
    return accountPaths.get(id) ?? accounts.find((a) => a.id === id)?.name ?? null;
}
