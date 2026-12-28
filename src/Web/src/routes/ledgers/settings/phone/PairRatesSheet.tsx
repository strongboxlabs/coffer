import { Link } from '@tanstack/react-router';

import { formatLedgerDateLong } from '@/lib/dates';
import { errorMessage } from '@/lib/errorMessage';
import { formatFxRate } from '@/lib/money';
import type { FxPair, FxPairSource, FxRate } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { useLeaveSheets } from '../../phone/GoToLeave';
import { coverageSentence, neededByLine, pairName, rateSourceOf } from '../exchangeRatesModel';
import { usePairRates } from '../useExchangeRates';
import { pairCountText } from './pairCount';

const NOTE = PHONE_FIELD_TEXT.note;

/** The target of a link in the sheet: the desktop's accent link at a 44px row. */
const LINK =
    'inline-flex min-h-control-44px items-center rounded text-[0.9375rem] text-accent hover:underline '
    + 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * One thing that needs a pair, named and linked: an account with its currency; a security with the
 * currency it is priced in and the account holding it; a benchmark with the returns it is drawn
 * against (`neededByLine`, the desktop's words). The links leave the sheet through `useLeaveSheets`, so
 * Back from the page they open does not land on a spare history entry.
 */
function NeededBy({ ledgerId, pair, source }: { ledgerId: string; pair: FxPair; source: FxPairSource }) {
    const leave = useLeaveSheets();
    const line = neededByLine(pair, source);
    const note = line.note !== null ? (
        <span className={cn('block text-text-subtle', NOTE)}>{line.note}</span>
    ) : null;
    switch (line.kind) {
        case 'position':
            return (
                <li>
                    <Link
                        to="/ledgers/$ledgerId/securities/$securityId"
                        params={{ ledgerId, securityId: line.id }}
                        onClick={leave}
                        className={LINK}
                    >
                        {line.label}
                    </Link>
                    {note}
                </li>
            );
        case 'benchmark':
            return (
                <li>
                    <Link
                        to="/ledgers/$ledgerId/settings"
                        params={{ ledgerId }}
                        search={{ tab: 'quotes' }}
                        onClick={leave}
                        className={LINK}
                    >
                        {line.label}
                    </Link>
                    {note}
                </li>
            );
        default:
            return (
                <li>
                    <Link
                        to="/ledgers/$ledgerId/accounts/$accountId"
                        params={{ ledgerId, accountId: line.id }}
                        onClick={leave}
                        className={LINK}
                    >
                        {line.label}
                    </Link>
                </li>
            );
    }
}

/** A stored rate's source, as the desktop's rates table names it. */
function SourceCell({ rate }: { rate: FxRate }) {
    const source = rateSourceOf(rate);
    return source.manual
        ? <Chip>Manual</Chip>
        : <span title={source.title}>Frankfurter</span>;
}

/**
 * One pair's stored rates on a phone (ADR-0114 D9, D10): the desktop's inline panel as a partial
 * sheet over `usePairRates`. The pair, in mono, with how many are loaded of how many are stored; the
 * "Needed for" list as links (the desktop's column, moved here for width); how far the pair is covered, in
 * the desktop's sentence; for an owner or editor "+ Add rate"; the rates newest first (as of, rate, source
 * with the Manual chip), 50 to a page with Load more; and the desktop's closing note. A stored rate is
 * never changed, so no row has an edit control.
 *
 * It holds no draft, so a tap on the backdrop closes it. "+ Add rate" is the page's: the add sheet opens
 * over this one.
 */
export function PairRatesSheet({ ledgerId, pair, onAdd, onClose }: {
    ledgerId: string;
    pair: FxPair;
    /** Absent for a viewer: no rate can be added. */
    onAdd?: () => void;
    onClose: () => void;
}) {
    const { ratesQuery, rates, hasMore, loadingMore, loadMore } = usePairRates(ledgerId, pair);
    const name = pairName(pair);

    return (
        <PhoneSheet
            tall
            ariaLabel={name}
            onClose={onClose}
            header={(
                <span className="flex items-center gap-2">
                    <span className="font-mono text-[1.0625rem] font-semibold text-text">{name}</span>
                    {ratesQuery.data ? (
                        <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[0.6875rem] tabular-nums text-text-muted">
                            {pairCountText(rates.length, pair.rateCount)}
                        </span>
                    ) : null}
                </span>
            )}
        >
            <div className="flex flex-col gap-3 px-4 py-3">
                {pair.neededBy.length > 0 ? (
                    <div>
                        <p className={cn('font-semibold uppercase tracking-wider text-text-muted', NOTE)}>Needed for</p>
                        <ul>
                            {pair.neededBy.map((s) => (
                                <NeededBy
                                    key={`${s.neededFor}-${s.id}-${s.accountId ?? ''}`}
                                    ledgerId={ledgerId}
                                    pair={pair}
                                    source={s}
                                />
                            ))}
                        </ul>
                    </div>
                ) : null}

                <p className={cn('text-text-muted', NOTE)}>{coverageSentence(pair)}</p>

                {onAdd !== undefined ? (
                    <Button
                        type="button"
                        variant="secondary"
                        size="touch"
                        className="w-full"
                        onClick={onAdd}
                    >
                        + Add rate
                    </Button>
                ) : null}

                {ratesQuery.isPending ? (
                    <p className="text-sm text-text-subtle">Loading…</p>
                ) : ratesQuery.isError ? (
                    <p role="alert" className="text-sm text-state-danger">
                        {errorMessage(ratesQuery.error, 'Could not load the rates.')}
                    </p>
                ) : rates.length === 0 ? (
                    <p className="text-sm text-text-muted">No rate is stored for this pair yet.</p>
                ) : (
                    <>
                        <table className="w-full text-[0.9375rem]" aria-label={`${name} rates`}>
                            <thead className="border-b border-border text-[0.75rem] uppercase tracking-wider text-text-muted">
                                <tr>
                                    <th className="py-2 text-left font-semibold">As of</th>
                                    <th className="py-2 text-right font-semibold">Rate</th>
                                    <th className="py-2 pl-3 text-left font-semibold">Source</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                                {rates.map((r) => (
                                    <tr key={r.date}>
                                        <td className="py-3 font-mono text-[0.8125rem] tabular-nums">
                                            {formatLedgerDateLong(r.date)}
                                        </td>
                                        <td className="py-3 text-right font-mono tabular-nums">
                                            {formatFxRate(r.rate, pair.fromCurrency, pair.toCurrency)}
                                        </td>
                                        <td className="py-3 pl-3 text-left text-[0.8125rem] text-text-muted">
                                            <SourceCell rate={r} />
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {hasMore ? (
                            <Button
                                type="button"
                                variant="ghost"
                                size="touch"
                                className="w-full"
                                onClick={loadMore}
                                pending={loadingMore}
                                pendingLabel="Loading…"
                            >
                                Load more
                            </Button>
                        ) : null}
                    </>
                )}

                <p className={cn('border-t border-border/60 pt-3 text-text-subtle', NOTE)}>
                    A stored rate is never changed, whatever its source. A fetch skips a day
                    that already has a rate.
                </p>
            </div>
        </PhoneSheet>
    );
}
