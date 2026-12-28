import { useQuery } from '@tanstack/react-query';
import { fetchOpenLots } from '@/lib/api';
import type { InvestmentLotDto, LedgerInvestmentAction } from '@/lib/types';
import {
    abs, compare, fromNumber, min, mul, placesOf, roundAwayFromZero, sign, sub, sum, toNumber, ZERO,
    type Decimal,
} from '@/lib/decimal';
import {
    formatCurrency, formatExactShares, formatPriceAt, pricePlacesCap, roundDecimalToMinorUnits,
} from '@/lib/money';

export interface UseFifoPreviewArgs {
    /** Action currently being edited. The preview applies only to
     *  sell / sellx / transfer_shares (all consume source lots FIFO). Null while none is picked. */
    action: LedgerInvestmentAction | null;
    /** The brokerage account id (NOT the Holdings sibling): the API endpoint
     *  resolves the sibling internally. */
    brokerageAccountId: string;
    ledgerId: string;
    /** Security being disposed. The preview applies only when set. */
    securityId: string | null;
    /** Shares the user has entered. Disposals are signed negative on the wire
     *  but the user types the magnitude here; this is the raw input value (may
     *  be null / 0 / negative). The preview takes the absolute magnitude. */
    sharesInput: number | null;
    /** The draft's date (yyyy-mm-dd). The preview is the position on that day,
     *  sent as the same instant the save sends (FU-097). Blank asks about today. */
    postedAt: string;
    /** The transaction being edited, left out of the position it is measured
     *  against, and its place among the disposals at the same instant: a
     *  transfer's among transfers, a sale's among sales. Null for a new one. */
    excludeHeaderId: string | null;
    /** The brokerage's currency, which every lot's cost is in. Null while the
     *  editor does not know it: the costs are left blank until it does. */
    currency: string | null;
}

/** One lot of the preview table, every figure already in words. */
export interface FifoPreviewRow {
    lotId: string;
    /** yyyy-mm-dd */
    acquired: string;
    /** The count taken, and of how many when only part of the lot is. */
    shares: string;
    unitCost: string;
    basis: string;
}

export type FifoPreview =
    /** Nothing to preview: another action, no security, or no shares entered. */
    | { state: 'hidden' }
    | { state: 'loading'; label: string; message: string }
    | { state: 'error'; label: string; message: string }
    | {
          state: 'ready';
          label: string;
          /** "Will close 2 lots" / "No open lots". */
          headline: string;
          /** "Total basis closed" / "Total basis carried". */
          basisCaption: string;
          /** The total basis, at the currency's places ('' while the currency is unknown). */
          totalBasis: string;
          /** The same total as a number, for a summary that prints it elsewhere. */
          totalBasisValue: number;
          /** An error the save refuses (ADR-0023 §I); null when the lots cover the shares. */
          shortfallSentence: string | null;
          /** An advisory; null unless another disposal shares this instant. */
          mayDifferSentence: string | null;
          /** Why the rows do not add up to the total; null when they do. */
          roundingSentence: string | null;
          /** The table's caption. */
          tableCaption: string;
          rows: readonly FifoPreviewRow[];
      };

/**
 * The FIFO consumption preview for Sell / SellXfr (ADR-0029 §A4.c.4) and
 * Transfer-shares (ADR-0065): the open lots the save will consume (sell) or
 * move in kind (transfer_shares), oldest first, and the cost basis closed or
 * carried (ADR-0119 D14). The state and every sentence live here; a desktop
 * popover and a phone card each draw them.
 *
 * The lots are those open on the transaction's date, without the transaction
 * itself (FU-097): an old sale is measured against what it met, not against
 * today's lots, which on a since-closed account are none. The server is the
 * authority, and refuses a save that sells more than was held; the preview's
 * warning says so before Save.
 *
 * Every figure is exact (lib/decimal): the shares taken from each lot, the
 * shortfall, and each lot's basis, rounded at the brokerage currency's places
 * as the server rounds it. Until the lots arrive the preview says it is loading
 * and warns of nothing; a failed read says so rather than showing a guess.
 */
export function useFifoPreview({
    action,
    brokerageAccountId,
    ledgerId,
    securityId,
    sharesInput,
    postedAt,
    excludeHeaderId,
    currency,
}: UseFifoPreviewArgs): FifoPreview {
    const money = (amount: Decimal) => (currency === null ? '' : formatCurrency(toNumber(amount), currency));
    const isTransfer = action === 'transfer_shares';
    const visible = (action === 'sell' || action === 'sellx' || isTransfer)
        && securityId !== null
        && sharesInput !== null
        && Number.isFinite(sharesInput)
        && sharesInput !== 0;

    // The instant the save sends for this date: UTC midnight of it.
    const asOf = postedAt ? new Date(postedAt).toISOString() : undefined;
    // Each asks for the lots its save takes: a transfer where it stands among the
    // transfers leaving at its instant, a sale where it stands among the sales,
    // before every transfer (ADR-0119), not merely without itself.
    const lotsQuery = useQuery({
        queryKey: ['open-lots', ledgerId, brokerageAccountId, securityId, asOf ?? null, excludeHeaderId, isTransfer],
        queryFn: () => fetchOpenLots(ledgerId, brokerageAccountId, securityId!, {
            asOf,
            excludeHeaderId,
            transfer: isTransfer,
        }),
        enabled: visible,
        staleTime: 10_000,
    });

    if (!visible) return { state: 'hidden' };

    const label = isTransfer ? 'In-kind lot transfer preview' : 'FIFO lot consumption preview';
    const noun = isTransfer ? 'transfer' : 'sale';

    // No lots yet: nothing is known about the position, so nothing is warned of.
    if (lotsQuery.data === undefined) {
        return lotsQuery.isError
            ? {
                state: 'error',
                label,
                message: `The lots held on this date could not be read, so this ${noun} cannot be previewed. Save still checks them.`,
            }
            : { state: 'loading', label, message: 'Loading the lots held on this date…' };
    }

    const plan = computeFifoPlan(lotsQuery.data.lots, abs(fromNumber(sharesInput)), currency, isTransfer ? 'per-lot' : 'total');
    const verb = isTransfer ? 'move' : 'close';
    const count = plan.consumed.length;
    // One count of places per column, every row at the most any row needs, so a column
    // reads as one: the shares, both figures of a lot taken in part among them, and the
    // unit costs, those at most at a price's places.
    const sharesPlaces = Math.max(0, ...plan.consumed.flatMap((c) =>
        compare(c.taken, c.available) === 0 ? [placesOf(c.taken)] : [placesOf(c.taken), placesOf(c.available)]));
    const costPlaces = currency === null
        ? 0
        : Math.max(0, ...plan.consumed.map((c) => placesOf(roundAwayFromZero(c.unitCost, pricePlacesCap(currency)))));

    return {
        state: 'ready',
        label,
        headline: count === 0 ? 'No open lots' : `Will ${verb} ${count} lot${count === 1 ? '' : 's'}`,
        basisCaption: isTransfer ? 'Total basis carried' : 'Total basis closed',
        totalBasis: money(plan.totalBasis),
        totalBasisValue: toNumber(plan.totalBasis),
        shortfallSentence: sign(plan.shortfall) > 0
            ? `Exceeds the position held on this date by ${formatExactShares(plan.shortfall)} sh. Save will be refused.`
            : null,
        mayDifferSentence: lotsQuery.data.mayDiffer === true
            ? `Another ${noun} of these shares leaves this account on this date, so the lots saved may differ from these.`
            : null,
        roundingSentence: plan.rowsDiffer
            ? `Each lot's basis is rounded; the total is their exact sum rounded once, as the sale stores it.`
            : null,
        tableCaption: `${isTransfer ? 'Lots the transfer moves' : 'Lots the sale closes'}, oldest first`,
        rows: plan.consumed.map((c) => ({
            lotId: c.lotId,
            acquired: c.acquiredAt.slice(0, 10),
            shares: sharesTaken(c, sharesPlaces),
            unitCost: currency === null ? '' : formatPriceAt(c.unitCost, currency, costPlaces),
            basis: money(c.basis),
        })),
    };
}

/** A lot's shares in the table, at the column's `places`: the count taken, and of how
 *  many when only part is (a part of a lot reads "taken of available" beside a whole one). */
function sharesTaken(c: ConsumedLot, places: number): string {
    if (compare(c.taken, c.available) === 0) return formatExactShares(c.taken, places);
    return `${formatExactShares(c.taken, places)}${TAKEN_OF} ${formatExactShares(c.available, places)}`;
}

/** What stands between the count taken and the count open in a part of a lot. */
const TAKEN_OF = ' of';

/**
 * A row's `shares` as the two lines a narrow drawing sets it on: the count taken, and "of" the
 * count open when only part of the lot is taken (null for a whole lot). Both lines, the
 * joining word included, are cut from `sharesTaken`'s text, so the two cannot drift.
 */
export function sharesTakenParts(shares: string): { taken: string; availableLine: string | null } {
    const at = shares.indexOf(`${TAKEN_OF} `);
    return at < 0
        ? { taken: shares, availableLine: null }
        : { taken: shares.slice(0, at), availableLine: shares.slice(at + 1) };
}

export interface ConsumedLot {
    lotId: string;
    acquiredAt: string;
    /** The lot's open shares. */
    available: Decimal;
    /** The shares this disposal takes from it. */
    taken: Decimal;
    unitCost: Decimal;
    /** taken × unitCost, at the currency's places (unrounded while it is not known). */
    basis: Decimal;
}

export interface FifoPlan {
    consumed: ConsumedLot[];
    totalBasis: Decimal;
    /** Magnitude of the disposal not covered by open lots; zero when they cover it. */
    shortfall: Decimal;
    /** True when the lots' rounded bases do not add up to the total, which a sale rounds
     *  once ('total'): the table then says so rather than show rows that miss it. */
    rowsDiffer: boolean;
}

/**
 * How the server rounds the basis: a transfer of shares rounds each lot's basis at the
 * currency's places and carries their sum (`PriceMovedLotsAsync`, `TransferLots`); a
 * sale rounds its whole cost basis sold once (`holdings_fifo_walk`, migration 301).
 */
export type BasisRounding = 'per-lot' | 'total';

/**
 * Pure function — given the open lots (already FIFO-ordered by the API) and the
 * magnitude of shares to dispose, walk them FIFO and return each lot's take and basis,
 * the total basis and the shortfall, all exact (lib/decimal). Exported for testability.
 */
export function computeFifoPlan(
    lots: readonly InvestmentLotDto[],
    sharesToDispose: Decimal,
    currency: string | null,
    rounding: BasisRounding,
): FifoPlan {
    const consumed: ConsumedLot[] = [];
    const exactBases: Decimal[] = [];
    let remaining = sharesToDispose;

    for (const lot of lots) {
        if (sign(remaining) <= 0) break;
        const available = fromNumber(lot.quantity);
        if (sign(available) <= 0) continue;
        const take = min(remaining, available);
        const unitCost = fromNumber(lot.unitCost);
        const exact = mul(take, unitCost);
        exactBases.push(exact);
        consumed.push({
            lotId: lot.lotId,
            acquiredAt: lot.acquiredAt,
            available,
            taken: take,
            unitCost,
            basis: roundDecimalToMinorUnits(exact, currency),
        });
        remaining = sub(remaining, take);
    }

    const rowsTotal = sum(consumed.map((c) => c.basis));
    const totalBasis = rounding === 'per-lot'
        ? rowsTotal
        : roundDecimalToMinorUnits(sum(exactBases), currency);
    return {
        consumed,
        totalBasis,
        shortfall: sign(remaining) > 0 ? remaining : ZERO,
        rowsDiffer: compare(rowsTotal, totalBasis) !== 0,
    };
}
