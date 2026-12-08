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

interface FifoPreviewPopoverProps {
    /** Action currently being edited. Popover renders only on
     *  sell / sellx / transfer_shares (all consume source lots FIFO). */
    action: LedgerInvestmentAction;
    /** The brokerage account id (NOT the Holdings sibling) — the
     *  API endpoint resolves the sibling internally. */
    brokerageAccountId: string;
    ledgerId: string;
    /** Security being disposed. Popover renders only when set. */
    securityId: string | null;
    /** Shares the user has entered. Disposals are signed negative on
     *  the wire but the user types the magnitude here; this is the
     *  raw input value (may be null / 0 / negative). The popover
     *  takes the absolute magnitude. */
    sharesInput: number | null;
    /** The draft's date (yyyy-mm-dd). The preview is the position on that
     *  day, sent as the same instant the save sends (FU-097). Blank asks
     *  about today. */
    postedAt: string;
    /** The transaction being edited, left out of the position it is
     *  measured against, and its place among the disposals at the same
     *  instant: a transfer's among transfers, a sale's among sales.
     *  Null for a new one. */
    excludeHeaderId: string | null;
    /** The brokerage's currency, which every lot's cost is in. Null while the
     *  editor does not know it: the costs are left blank until it does. */
    currency: string | null;
}

/** The box every state of the preview sits in: left under the shares fields, at most
 *  560px, so its four compact columns stay together; narrower, it fits the row. */
const BOX = 'mt-1 w-full min-w-0 max-w-fixed-560px rounded border border-border bg-surface text-[0.6875rem] shadow-sm';
const HEAD_CELL = 'px-2 py-1 font-semibold';
const CELL = 'whitespace-nowrap px-2 py-0.5';

/**
 * FIFO consumption preview for Sell / SellXfr (ADR-0029 §A4.c.4) and
 * Transfer-shares (ADR-0065): the open lots the save will consume (sell)
 * or move in kind (transfer_shares), oldest first, and the cost basis
 * closed or carried (ADR-0119 D14).
 *
 * The lots are those open on the transaction's date, without the
 * transaction itself (FU-097): an old sale is measured against what it
 * met, not against today's lots, which on a since-closed account are
 * none. The server is the authority, and refuses a save that sells
 * more than was held; the preview's warning says so before Save.
 *
 * Every figure is exact (lib/decimal): the shares taken from each lot, the
 * shortfall, and each lot's basis, rounded at the brokerage currency's places as
 * the server rounds it. Until the lots arrive the preview says it is loading and
 * warns of nothing; a failed read says so rather than showing a guess.
 */
export function FifoPreviewPopover({
    action,
    brokerageAccountId,
    ledgerId,
    securityId,
    sharesInput,
    postedAt,
    excludeHeaderId,
    currency,
}: FifoPreviewPopoverProps) {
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

    if (!visible) return null;

    const label = isTransfer ? 'In-kind lot transfer preview' : 'FIFO lot consumption preview';
    const noun = isTransfer ? 'transfer' : 'sale';

    // No lots yet: nothing is known about the position, so nothing is warned of.
    if (lotsQuery.data === undefined) {
        return (
            <section aria-label={label} aria-busy={lotsQuery.isError ? undefined : true} className={BOX}>
                {lotsQuery.isError ? (
                    <p role="alert" className="px-2 py-1 text-state-danger">
                        The lots held on this date could not be read, so this {noun} cannot be
                        previewed. Save still checks them.
                    </p>
                ) : (
                    <p className="px-2 py-1 text-text-subtle">Loading the lots held on this date…</p>
                )}
            </section>
        );
    }

    const mayDiffer = lotsQuery.data.mayDiffer === true;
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

    return (
        <section aria-label={label} className={BOX}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-2 py-1 text-text">
                <span className="font-semibold">
                    {count === 0 ? 'No open lots' : `Will ${verb} ${count} lot${count === 1 ? '' : 's'}`}
                </span>
                <span>
                    {isTransfer ? 'Total basis carried' : 'Total basis closed'}{' '}
                    <span className="font-mono font-semibold tabular-nums">{money(plan.totalBasis)}</span>
                </span>
            </div>

            {/* Read out as they appear: the shortfall is an error the save refuses
                (ADR-0023 §I), the may-differ line an advisory. */}
            {sign(plan.shortfall) > 0 ? (
                <p role="alert" className="mx-2 mb-1 rounded bg-state-danger-soft px-1.5 py-1 text-state-danger">
                    Exceeds the position held on this date by {formatExactShares(plan.shortfall)}{' '}
                    sh. Save will be refused.
                </p>
            ) : null}

            {mayDiffer ? (
                <p role="status" className="mx-2 mb-1 text-text-muted">
                    Another {noun} of these shares leaves this account on this date, so the lots
                    saved may differ from these.
                </p>
            ) : null}

            {plan.rowsDiffer ? (
                <p className="mx-2 mb-1 text-text-muted">
                    Each lot&apos;s basis is rounded; the total is their exact sum rounded once, as
                    the sale stores it.
                </p>
            ) : null}

            {count > 0 ? (
                // Ten lots show whole, the column headings stay put while the rest
                // scroll, and the scrollbar is drawn in the theme's colours so the
                // overflow shows; narrower than its columns, the box scrolls sideways.
                <div className="scrollbar-themed max-h-fixed-256px overflow-auto border-t border-border">
                    <table className="w-full">
                        <caption className="sr-only">
                            {isTransfer ? 'Lots the transfer moves' : 'Lots the sale closes'}, oldest first
                        </caption>
                        <thead className="sticky top-0">
                            <tr className="bg-surface-header text-[0.625rem] uppercase tracking-wider text-text-muted">
                                <th scope="col" className={`${HEAD_CELL} text-left`}>Acquired</th>
                                <th scope="col" className={`${HEAD_CELL} text-right`}>Shares</th>
                                <th scope="col" className={`${HEAD_CELL} text-right`}>Unit cost</th>
                                <th scope="col" className={`${HEAD_CELL} text-right`}>Basis</th>
                            </tr>
                        </thead>
                        <tbody className="font-mono tabular-nums">
                            {plan.consumed.map((c) => (
                                <tr key={c.lotId} className="border-t border-border/50">
                                    <td className={`${CELL} text-text-muted`}>{c.acquiredAt.slice(0, 10)}</td>
                                    <td className={`${CELL} text-right`}>{sharesTaken(c, sharesPlaces)}</td>
                                    <td className={`${CELL} text-right`}>
                                        {currency === null ? '' : formatPriceAt(c.unitCost, currency, costPlaces)}
                                    </td>
                                    <td className={`${CELL} text-right text-text`}>{money(c.basis)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </section>
    );
}

/** A lot's shares in the table, at the column's `places`: the count taken, and of how
 *  many when only part is (a part of a lot reads "taken of available" beside a whole one). */
function sharesTaken(c: ConsumedLot, places: number): string {
    if (compare(c.taken, c.available) === 0) return formatExactShares(c.taken, places);
    return `${formatExactShares(c.taken, places)} of ${formatExactShares(c.available, places)}`;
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
