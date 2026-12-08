import { accountTypeMeta } from '@/lib/accountTypes';
import { formatCurrency } from '@/lib/money';
import { NO_RATE_LABEL } from '@/lib/conversion';
import type { RateUnavailable } from '@/lib/types';
import type { NetWorthExcludedAccount } from '@/lib/types/overview';
import type { BalanceGroup, BalancesResult } from '@/types/report';

import { csvOf, csvText, moneyCell } from '../reportExport';

/**
 * The Account balances report's words and file (ADR-0118 D5), and the balances
 * panel's a Net worth point opens (ADR-0118 D4). Every figure is the server's (ADR-0109 D8):
 * the subtotals, net worth and the type totals' sum come with the result, and the
 * browser adds nothing up.
 */

/** The group a no-folder account is in, under Folder grouping. */
export const NO_FOLDER_LABEL = 'Not in a folder';

/** A group's name: its type as the app names it ("Banking"), or its folder's path. */
export function groupLabel(group: BalanceGroup, grouping: BalancesResult['grouping']): string {
    if (grouping === 'Type') return accountTypeMeta(group.key ?? '').label;
    return group.folderPath !== null && group.folderPath.length > 0 ? group.folderPath.join(' / ') : NO_FOLDER_LABEL;
}

/** Names as a sentence lists them: "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
    if (names.length <= 1) return names[0] ?? '';
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** A figure in a sentence: the amount, or "no rate" where it needed a missing one. */
const figure = (amount: number | null, currency: string) =>
    (amount === null ? NO_RATE_LABEL : formatCurrency(amount, currency));

/**
 * The note under the report (ADR-0118 D5): which accounts net worth leaves out, each with its
 * balance, and what the group totals add up to with them, which is more (or less)
 * than the net worth row. Null when nothing listed is left out.
 */
export function excludedTotalsNote(result: BalancesResult): string | null {
    const excluded = result.excludedAccounts;
    if (excluded.length === 0) return null;
    const c = result.currencyCode;
    const names = joinNames(excluded.map((a) => `${a.name} (${figure(a.balance, c)})`));
    const totals = result.grouping === 'Folder' ? 'folder totals' : 'type totals';
    return `${names} ${excluded.length === 1 ? 'is' : 'are'} not counted in net worth, so the ${totals} add up to ${figure(result.groupsTotal, c)}.`;
}

/**
 * The notes under the balances panel: each group whose subtotal includes an
 * account net worth leaves out, as the sidebar's does.
 */
export function subtotalNotes(result: BalancesResult): string[] {
    return result.groups.flatMap((g) => {
        const left = g.accounts.filter((a) => !a.countsInNetWorth).map((a) => a.name);
        if (left.length === 0) return [];
        return [`${groupLabel(g, result.grouping)} subtotal includes ${joinNames(left)}, which net worth leaves out.`];
    });
}

/** "Club Treasury is not counted in net worth." / "A and B are not counted in net worth." */
export function notCountedSentence(excluded: readonly NetWorthExcludedAccount[]): string | null {
    if (excluded.length === 0) return null;
    return `${joinNames(excluded.map((a) => a.name))} ${excluded.length === 1 ? 'is' : 'are'} not counted in net worth.`;
}

/** Every rate a figure of the result needed and the ledger does not hold, each once. */
export function missingRatesOf(result: BalancesResult): RateUnavailable[] {
    const all = [
        ...(result.rateUnavailable ?? []),
        ...result.groups.flatMap((g) => [...(g.rateUnavailable ?? []), ...g.accounts.flatMap((a) => a.rateUnavailable ?? [])]),
    ];
    const seen = new Set<string>();
    return all.filter((m) => {
        const key = `${m.fromCurrency}\u0000${m.toCurrency}\u0000${m.date}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** How many accounts the result lists. */
export const accountCount = (result: BalancesResult): number =>
    result.groups.reduce((n, g) => n + g.accounts.length, 0);

/**
 * The balances as CSV, as the table lists them: each account under its group's name,
 * in its own currency, and whether net worth counts it; each group's subtotal after
 * its accounts; net worth last. Every figure is the server's.
 */
export function balancesTableCsv(result: BalancesResult): string {
    const c = result.currencyCode;
    const lines: string[][] = [[result.grouping, 'Account', 'Balance', 'Currency', 'In net worth']];
    for (const g of result.groups) {
        const label = csvText(groupLabel(g, result.grouping));
        for (const a of g.accounts) {
            lines.push([label, csvText(a.name), moneyCell(a.balance, a.currencyCode), a.currencyCode, a.countsInNetWorth ? 'Yes' : 'No']);
        }
        lines.push([label, 'Subtotal', moneyCell(g.subtotal, c), c, '']);
    }
    lines.push(['', 'Net worth', moneyCell(result.netWorth, c), c, '']);
    return csvOf(lines);
}
