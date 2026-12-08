import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { AllocationResult } from '@/lib/types';

import { NoRate } from '../../home/Money';
import { formatShare } from '../reportTableModel';
import { cashNote, cashNoteTail, type AllocationGrouping } from './allocationLabels';

const NOTE = 'text-[0.6875rem] leading-[1.4] text-text-muted';

/**
 * The notes under the allocation's figures: brokerage cash, which is in no bucket
 * (ADR-0118 D7); a fund look-through cannot split, under the groupings that split funds; and
 * any rate a figure needed and the ledger lacks (ADR-0114 D9).
 */
export function AllocationNotes({ ledgerId, result, grouping, className }: {
    ledgerId: string;
    result: AllocationResult;
    grouping: AllocationGrouping;
    className?: string;
}) {
    const cash = result.excludedBrokerageCash;
    const splits = grouping === 'AssetClass' || grouping === 'Region';
    return (
        <div className={className}>
            {cash === null ? (
                <p className={NOTE}>Brokerage cash of <NoRate missing={result.rateUnavailable} />{cashNoteTail(grouping)}</p>
            ) : cash !== 0 ? (
                <p className={NOTE}>{cashNote(grouping, formatCurrency(cash, result.currencyCode))}</p>
            ) : null}
            {splits && result.undecomposedMultiAssets.length > 0 ? (
                <p className={cn(NOTE, 'mt-1')}>
                    {result.undecomposedMultiAssets
                        .map((u) => (u.percentOfTotal === null ? (u.ticker ?? u.name) : `${u.ticker ?? u.name} (${formatShare(u.percentOfTotal)})`))
                        .join(', ')}{' '}
                    isn&apos;t split into {grouping === 'Region' ? 'regions' : 'asset classes'}, so the other rows read low.
                </p>
            ) : null}
            <MissingRateNote className="mt-1" missing={result.rateUnavailable} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
        </div>
    );
}
