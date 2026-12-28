import { ExchangeRatesLink, MissingRateNote } from '@/components/ConversionNote';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { AllocationResult } from '@/lib/types';

import { NoRate } from '../../home/Money';
import { formatShare } from '../reportTableModel';
import { cashNote, cashNoteTail, type AllocationGrouping } from './allocationLabels';

const NOTE = 'text-[0.6875rem] leading-[1.4] text-text-muted';
const TOUCH_NOTE = cn('text-text-muted', PHONE_FIELD_TEXT.note);

/**
 * The notes under the allocation's figures: brokerage cash, which is in no bucket
 * (ADR-0118 D7); a fund look-through cannot split, under the groupings that split funds; and
 * any rate a figure needed and the ledger lacks (ADR-0114 D9). `touch` is the phone's size for them
 * (ADR-0135): the phone's 13px note.
 */
export function AllocationNotes({ ledgerId, result, grouping, className, touch = false }: {
    ledgerId: string;
    result: AllocationResult;
    grouping: AllocationGrouping;
    className?: string;
    touch?: boolean;
}) {
    const note = touch ? TOUCH_NOTE : NOTE;
    const cash = result.excludedBrokerageCash;
    const splits = grouping === 'AssetClass' || grouping === 'Region';
    return (
        <div className={className}>
            {cash === null ? (
                <p className={note}>Brokerage cash of <NoRate missing={result.rateUnavailable} />{cashNoteTail(grouping)}</p>
            ) : cash !== 0 ? (
                <p className={note}>{cashNote(grouping, formatCurrency(cash, result.currencyCode))}</p>
            ) : null}
            {splits && result.undecomposedMultiAssets.length > 0 ? (
                <p className={cn(note, 'mt-1')}>
                    {result.undecomposedMultiAssets
                        .map((u) => (u.percentOfTotal === null ? (u.ticker ?? u.name) : `${u.ticker ?? u.name} (${formatShare(u.percentOfTotal)})`))
                        .join(', ')}{' '}
                    isn&apos;t split into {grouping === 'Region' ? 'regions' : 'asset classes'}, so the other rows read low.
                </p>
            ) : null}
            <MissingRateNote className={cn('mt-1', touch && PHONE_FIELD_TEXT.note)} missing={result.rateUnavailable} ratesLink={<ExchangeRatesLink ledgerId={ledgerId} />} />
        </div>
    );
}
