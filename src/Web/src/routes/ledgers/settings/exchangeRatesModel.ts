import { ApiError } from '@/lib/api';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { formatLedgerDateCompact, formatLedgerDateLong } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import type { FxMissingSpan, FxPair, FxPairSource, FxRate } from '@/lib/types';

/** How many of a pair's stored rates one page lists. */
export const PAGE_SIZE = 50;

export const pairKey = (p: { fromCurrency: string; toCurrency: string }) => `${p.fromCurrency}-${p.toCurrency}`;
export const pairName = (p: { fromCurrency: string; toCurrency: string }) => `${p.fromCurrency} → ${p.toCurrency}`;

/** A security's or a benchmark's name with its symbol, once when they are the same. */
const withSymbol = (name: string, symbol: string | null) =>
    symbol && symbol !== name ? `${name} (${symbol})` : name;

/** One thing that needs a pair, as data (RATES-1b); the layout draws the link. */
export interface NeededByLine {
    /** `position`: a security (its page); `benchmark`: Quotes; `account`: the account's register. */
    kind: 'position' | 'benchmark' | 'account';
    /** The security's, the benchmark's or the account's id. */
    id: string;
    /** What the link says. */
    label: string;
    /** The line under it, or null. */
    note: string | null;
}

/**
 * One thing that needs a pair, named: an account with its currency; a security with the currency it
 * is priced in and the account holding it; a benchmark with the returns it is drawn against.
 */
export function neededByLine(pair: FxPair, source: FxPairSource): NeededByLine {
    switch (source.neededFor) {
        case 'position':
            return {
                kind: 'position',
                id: source.id,
                label: withSymbol(source.name, source.symbol),
                note: `priced in ${pair.fromCurrency}`
                    + (source.accountName !== null ? `, held in ${source.accountName} (${pair.toCurrency})` : ''),
            };
        case 'benchmark':
            return {
                kind: 'benchmark',
                id: source.id,
                label: withSymbol(source.name, source.symbol),
                note: `benchmark, drawn against ${pair.toCurrency} returns`,
            };
        default:
            return { kind: 'account', id: source.id, label: `${source.name} (${pair.fromCurrency})`, note: null };
    }
}

/** How many days a span holds, both ends included. */
function spanDays(span: FxMissingSpan): number {
    return Math.round((Date.parse(span.throughDate) - Date.parse(span.fromDate)) / 86_400_000) + 1;
}

/** A span in words: `Nov 6, 2026`, `Oct 31 to Nov 10, 2026`, or both years when it
 *  crosses one. */
function spanText(span: FxMissingSpan): string {
    if (span.fromDate === span.throughDate) return formatLedgerDateLong(span.fromDate);
    const from = span.fromDate.slice(0, 4) === span.throughDate.slice(0, 4)
        ? formatLedgerDateCompact(span.fromDate)
        : formatLedgerDateLong(span.fromDate);
    return `${from} to ${formatLedgerDateLong(span.throughDate)}`;
}

/** The Missing days cell (ADR-0114 D9) as data. */
export type MissingDaysModel =
    /** No day is missing. */
    | { kind: 'none' }
    /** No rate is stored: every needed day, or only today's. */
    | { kind: 'nothing-stored'; headline: string; note: string }
    /** How many days, and which. */
    | { kind: 'days'; headline: string; spans: { key: string; text: string }[] };

/** The Missing days cell (ADR-0114 D9): none; every needed day, when no rate is stored;
 *  or how many days and which. */
export function missingDaysModel(pair: FxPair): MissingDaysModel {
    const spans = pair.missingDays;
    if (spans.length === 0) return { kind: 'none' };
    if (pair.firstRateDate === null) {
        return {
            kind: 'nothing-stored',
            headline: pair.neededFrom === null ? 'Today' : 'Every day',
            note: pair.neededFrom === null
                ? 'only the latest rate is needed'
                : `from ${formatLedgerDateLong(spans[0]!.fromDate)}`,
        };
    }
    const days = spans.reduce((n, s) => n + spanDays(s), 0);
    return {
        kind: 'days',
        headline: days === 1 ? '1 day' : `${days} days`,
        spans: spans.map((s) => ({ key: s.fromDate, text: spanText(s) })),
    };
}

/**
 * The line over the pairs when any has days with no rate (RATES-1b): how many, what those days read
 * (the mark every screen prints, ADR-0114 D9), and what can fill them: a rate typed by an owner or an
 * editor (ADR-0114 D10), and a fetch only while the reader's Frankfurter switch is on (ADR-0114 D8).
 * Null when every pair is covered. `fetching`: whether Frankfurter is on for the reader; undefined
 * until that is read.
 */
export function missingSummary(
    pairs: readonly FxPair[],
    canEdit: boolean,
    fetching: boolean | undefined,
): { headline: string; detail: string } | null {
    const short = pairs.filter((p) => p.missingDays.length > 0).length;
    if (short === 0) return null;
    const fill = canEdit
        ? (fetching ? 'Add a rate for a missing day, or wait for the next fetch.' : 'Add a rate for a missing day.')
        : (fetching
            ? 'Wait for the next fetch, or ask an owner or editor to add a rate for a missing day.'
            : 'An owner or editor can add a rate for a missing day.');
    return {
        headline: pairs.length === 1
            ? 'The pair has days with no rate.'
            : `${short} of ${pairs.length} pairs ${short === 1 ? 'has' : 'have'} days with no rate.`,
        detail: `On those days a total that combines the pair's currencies reads "${NO_RATE_LABEL}" instead of a figure. ${fill}`
            + (fetching === false ? ' Frankfurter is off for you on this ledger, so nothing fetches them.' : ''),
    };
}

/** The Source cell: Frankfurter (marked when some days were typed), Manual alone, or nothing yet. */
export type PairSource =
    | { kind: 'fetched'; manual: boolean }
    | { kind: 'manual' }
    | { kind: 'none' };

export function sourceOfPair(pair: FxPair): PairSource {
    const fetched = pair.fetchedThroughDate !== null;
    const manual = pair.latestManualDate !== null;
    if (fetched) return { kind: 'fetched', manual };
    return manual ? { kind: 'manual' } : { kind: 'none' };
}

/** The Covered through cell: the day, and whether it was fetched or is the latest entry; null when none. */
export function coveredThrough(pair: FxPair): { date: string; caption: 'fetched through' | 'latest entry' } | null {
    if (pair.coveredThroughDate === null) return null;
    return {
        date: pair.coveredThroughDate,
        caption: pair.coveredThroughDate === pair.fetchedThroughDate ? 'fetched through' : 'latest entry',
    };
}

/** A stored rate's source, as the rates table names it: Manual, or Frankfurter with the source it named. */
export function rateSourceOf(rate: FxRate): { manual: true } | { manual: false; title: string | undefined } {
    return rate.source === 'manual'
        ? { manual: true }
        : { manual: false, title: rate.upstream ? `Frankfurter names ${rate.upstream} as its source.` : undefined };
}

/** How far a pair is covered, in a sentence, from the fields the rates view gives. */
export function coverageSentence(pair: FxPair): string {
    const parts: string[] = [];
    if (pair.fetchedFromDate !== null && pair.fetchedThroughDate !== null) {
        parts.push(`Fetched from Frankfurter for ${formatLedgerDateLong(pair.fetchedFromDate)} through ${formatLedgerDateLong(pair.fetchedThroughDate)}.`);
    } else {
        parts.push('Not fetched from Frankfurter yet.');
    }
    if (pair.latestManualDate !== null) {
        parts.push(`Latest rate entered by hand: ${formatLedgerDateLong(pair.latestManualDate)}.`);
    }
    parts.push(pair.neededFrom !== null
        ? `Needed from ${formatLedgerDateLong(pair.neededFrom)}.`
        : 'Only the latest rate is needed.');
    return parts.join(' ');
}

/** A refused rate in plain words (ADR-0114 D9, D10). */
export function addRateRefusal(error: unknown, pair: FxPair, date: string): string {
    const code = error instanceof ApiError ? error.code : undefined;
    const day = date.length > 0 ? formatLedgerDateLong(date) : 'That day';
    switch (code) {
        case 'fx-rate-day-taken':
            return `${day} already has a ${pair.fromCurrency} to ${pair.toCurrency} rate. A stored rate is never changed or replaced, so pick a day with no rate.`;
        case 'fx-rate-date-in-future':
            return `${day} has not begun yet in UTC, the server's day. A rate can be entered only for today or an earlier day.`;
        case 'fx-rate-date-invalid':
            return 'Enter the day the rate is for as a date.';
        case 'fx-rate-invalid':
            return `A rate is a positive number: how much one ${pair.fromCurrency} is worth in ${pair.toCurrency}. This one is zero, negative or too large to store.`;
        case 'fx-pair-not-needed':
            return `This ledger no longer converts ${pair.fromCurrency} into ${pair.toCurrency}, so it takes no rate for it. Close this and the list shows the pairs it needs.`;
        case 'fx-rate-currency-invalid':
            return 'A rate converts one 3-letter currency into a different one.';
        default:
            return errorMessage(error, 'Could not save the rate.');
    }
}
