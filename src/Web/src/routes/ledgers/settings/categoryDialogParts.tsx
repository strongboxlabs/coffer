import type { ReactElement } from 'react';

import type { CategoryNode, RateUnavailable } from '@/lib/types';
import { ExchangeRatesLink } from '@/components/ConversionNote';
import { monthLabel } from '@/lib/calendar';
import { formatLedgerDateLong } from '@/lib/dates';

/** The body of the delete confirm: what the category still holds, or what deleting it does, and the failure. */
export function CategoryDeleteBody({ node, error }: { node: CategoryNode; error: string | null }) {
    const inUse = node.transactionCount > 0 || node.childCount > 0;
    const txns = node.transactionCount;
    const kids = node.childCount;
    return (
        <>
            {inUse ? (
                <>
                    It still has{' '}
                    <span className="font-medium text-text">{txns} transaction{txns === 1 ? '' : 's'}</span>
                    {kids > 0 ? (
                        <> and <span className="font-medium text-text">{kids} sub-categor{kids === 1 ? 'y' : 'ies'}</span></>
                    ) : null}
                    , so deleting it would orphan them. Merge it into another category to fold those in.
                </>
            ) : (
                // The server counts transactions and sub-categories before it deletes and not
                // budget targets, which go with the category, so the line says so.
                <>
                    This permanently deletes the category. It has no transactions or
                    sub-categories, and any budget targets set on it go with it.
                </>
            )}
            {error !== null ? (
                <p role="alert" className="mt-2 text-state-danger">{error}</p>
            ) : null}
        </>
    );
}

/**
 * A merge refused: in plain words, or for a missing rate (ADR-0114 D12). Both categories have a target
 * for the month in different currencies, and the rate that would add them is missing.
 */
export type MergeRefusal =
    | { kind: 'text'; message: string }
    | { kind: 'rate'; missing: RateUnavailable };

/** A merge refusal in words: for a missing rate, naming the month and the pair and where to add the rate. */
export function MergeRefusalText({ refusal, ledgerId }: { refusal: MergeRefusal; ledgerId: string }): ReactElement {
    if (refusal.kind === 'text') return <>{refusal.message}</>;
    const missing = refusal.missing;
    const [y, m] = missing.date.split('-').map(Number);
    return (
        <>
            Nothing was merged. Both categories have a budget target for {monthLabel(y!, m!)}, one
            in {missing.fromCurrency} and one in {missing.toCurrency}, and there is
            no {missing.fromCurrency} to {missing.toCurrency} rate for {formatLedgerDateLong(missing.date)} to
            add them with. Add that rate, then merge again.{' '}
            <ExchangeRatesLink ledgerId={ledgerId} />
        </>
    );
}
