// The words a register row says about itself, decided apart from the markup that draws
// them: where it came from, why it is read-only, which way the other leg's money moved,
// what sync detected, and where an inherited value lives. The desktop cells print them
// as tooltips and badges; any other surface that prints the same facts (a card, a sheet
// header) reads them from here, so no two surfaces word one fact differently. Pure
// module (no React): it is imported from components, so it sits under lib.

import { displayAccountPath } from '@/lib/accountPath';
import { formatCurrency, formatSignedAmount } from '@/lib/money';
import type { RateUnavailable, RegisterRowBase, RegisterRowNotes } from '@/lib/types';

// ---- Provenance (mig 107) ----------------------------------------------------------

/** A provider's key as people name it: "SimpleFIN", "MD+", "Fidelity CSV". An unknown key
 *  is its own name. */
export function providerLabel(providerKey: string): string {
    switch (providerKey) {
        case 'simplefin': return 'SimpleFIN';
        case 'mdplus':    return 'MD+';
        case 'ofx':       return 'OFX';
        case 'qif':       return 'QIF';
        case 'csv':       return 'CSV';
        // A CSV file import's rows carry their reader's key (IngestOrchestrator's origin map).
        case 'csv-generic':  return 'CSV';
        case 'csv-fidelity': return 'Fidelity CSV';
        default:          return providerKey;
    }
}

/** Where a row came from, without the merge note: "Online import · SimpleFIN",
 *  "File import", "Manual entry". The provider joins the label when the row names one. */
export function provenanceBaseLabel(origin: string, providerKey: string | null): string {
    switch (origin) {
        case 'online_import':
            return providerKey ? `Online import · ${providerLabel(providerKey)}` : 'Online import';
        case 'file_import':
            return providerKey ? `File import · ${providerLabel(providerKey)}` : 'File import';
        case 'manual':
        default:
            return 'Manual entry';
    }
}

/** Where a row came from, as the provenance icon's label and a sheet header both say it:
 *  the base label, then " · merged ←" on a row other rows were merged into. */
export function provenanceLabel(
    origin: string,
    providerKey: string | null,
    isMergeWinner: boolean,
): string {
    const label = provenanceBaseLabel(origin, providerKey);
    return isMergeWinner ? `${label} · merged ←` : label;
}

// ---- Read-only rows ----------------------------------------------------------------

/** Which register owns a read-only row: an investment event's counterpart, or one line of a split. */
export type ReadOnlyBadgeKind = 'investment' | 'split';

/**
 * What the investment register says about a read-only row: the badge's text and the
 * sentence that names where the row is edited. (The bank register words the investment
 * case for its own side and keeps it.)
 */
export function readOnlyBadgeWords(badge: ReadOnlyBadgeKind): { text: string; sentence: string } {
    return badge === 'investment'
        ? {
            text: '↗ Investment',
            sentence: 'Part of an investment transaction in another account · view + edit it there',
        }
        : {
            text: '↗ Split',
            sentence: 'One line of a split transaction · edit it in the split’s own register',
        };
}

// ---- The other leg of a transfer ----------------------------------------------------

/**
 * Which way the money moved for the account on the other side of a transfer between
 * currencies. `otherAmount` is signed, in the other account's currency: positive when
 * the money arrived there. A zero (a mirrored zero pair that a move left across
 * currencies) takes its direction from this side's `amount`, which it opposes.
 */
export function otherLegWords(otherAmount: number, amount: number): 'Received in' | 'Sent from' {
    const received = otherAmount > 0 || (otherAmount === 0 && amount <= 0);
    return received ? 'Received in' : 'Sent from';
}

/** The sentence a transfer's other-leg figure carries: "Received in <account>: <figure>".
 *  `figure` is the other leg's amount already formatted in its own currency. */
export function otherLegTitle(
    otherAmount: number,
    amount: number,
    label: string | null | undefined,
    figure: string,
): string {
    return `${otherLegWords(otherAmount, amount)} ${label ?? ''}: ${figure}`;
}

/** What a transfer between currencies prints after its account chip: the other leg's own
 *  figure and the sentence that carries its direction. Null when the transfer mirrors (no
 *  other amount, or no currency to print it in). */
export function otherLegFact(
    otherAmount: number | null | undefined,
    otherCurrency: string | null | undefined,
    amount: number,
    label: string | null | undefined,
): { figure: string; title: string } | null {
    if (otherAmount === null || otherAmount === undefined || !otherCurrency) return null;
    const figure = formatCurrency(otherAmount, otherCurrency);
    return { figure, title: otherLegTitle(otherAmount, amount, label, figure) };
}

// ---- Sync hints and inherited values -----------------------------------------------

/** What sync detected on a row the user has not yet upgraded to a real investment
 *  transaction. `actionWord` is the action as the register names it (the hint, formatted). */
export function hintDetectedText(actionWord: string): string {
    return `Detected ${actionWord} from sync`;
}

/** What the marker on an inherited memo or tag set says: which account it is from. */
export function inheritedLabel(from: string | null | undefined): string {
    return from ? `From ${from}` : 'From the other side';
}

/** The account an inherited memo or tag set is from, as the register names it (its path
 *  where the register knows one); null when the row names none. */
export function inheritedFromName(
    row: Pick<RegisterRowNotes, 'inheritFromAccountId'>,
    accountPaths: ReadonlyMap<string, string> | undefined,
): string | null {
    return displayAccountPath(accountPaths, row.inheritFromAccountId, null) ?? null;
}

// ---- A row's two figures -------------------------------------------------------------

/** The signed Amount, in the currency it was posted in (ADR-0114 D7). */
export function rowAmountText(row: Pick<RegisterRowBase, 'amount' | 'currencyCode'>): string {
    return formatSignedAmount(row.amount, row.currencyCode);
}

/** What the running Balance prints: a figure, "no rate" with the missing pairs (a category
 *  balance that needs a rate the ledger lacks, ADR-0114 D9), or nothing (the surface
 *  prints its own placeholder). */
export type BalanceFact =
    | { kind: 'text'; text: string }
    | { kind: 'noRate'; missing: readonly RateUnavailable[] }
    | { kind: 'none' };

export function balanceFact(
    row: Pick<RegisterRowBase, 'balanceAfter' | 'balanceCurrencyCode' | 'balanceRateUnavailable'>,
): BalanceFact {
    if (row.balanceAfter === null) {
        const missing = row.balanceRateUnavailable ?? [];
        return missing.length > 0 ? { kind: 'noRate', missing } : { kind: 'none' };
    }
    return { kind: 'text', text: formatCurrency(row.balanceAfter, row.balanceCurrencyCode) };
}
