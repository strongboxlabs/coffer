import { useQuery } from '@tanstack/react-query';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { fetchAllocationHoldings, specToQuery } from '@/lib/api';
import { formatCurrency } from '@/lib/money';
import type { AllocationRow, RateUnavailable } from '@/lib/types';
import type { ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import { allocationHoldingsCsv, drillOf, hasPartialHoldings } from '../allocation/allocationModel';
import { bucketLabel, bucketNoun, type AllocationGrouping } from '../allocation/allocationLabels';
import { exportFileName } from '../reportExport';
import { formatShare } from '../reportTableModel';
import { DrillCard, DrillState, InvestmentDrillSheet } from './InvestmentDrillSheet';

/**
 * The holdings behind an allocation bucket as a phone sheet (ADR-0135): the Asset allocation panel's own
 * read (`/reports/allocation/holdings`, computed from the same per-position parts as the bucket, so the
 * Total is the bucket's value), a card per holding (its part of the position where a fund is split, its
 * value and its share of the bucket), a Total card, the "Of position" note where it applies, and the
 * count and Export CSV in the footer.
 */
export function HoldingsDrillSheet({ ledgerId, spec, grouping, row, asOf, onClose }: {
    ledgerId: string;
    /** The report's spec: the drill's question is the report's. */
    spec: ReportSpec;
    grouping: AllocationGrouping;
    /** The bucket opened. */
    row: AllocationRow;
    /** The report's day, `yyyy-MM-dd`. */
    asOf: string;
    onClose: () => void;
}) {
    const drill = drillOf(row);
    const query = useQuery({
        queryKey: ['allocation-holdings', ledgerId, specToQuery(spec), drill],
        queryFn: () => fetchAllocationHoldings(ledgerId, spec, drill),
    });
    const result = query.data;
    const name = bucketLabel(grouping, row.bucket);
    const partial = result !== undefined && hasPartialHoldings(result);
    const share = grouping === 'Security' || grouping === 'Account' ? '%' : `% of ${bucketNoun(grouping)}`;
    const missingOf = (own: readonly RateUnavailable[] | undefined) =>
        (own !== undefined && own.length > 0 ? own : result?.rateUnavailable ?? []);

    return (
        <InvestmentDrillSheet
            title={`${name} · holdings on ${asOf}`}
            subtitle={result === undefined ? undefined : (
                <>
                    {row.percent === null ? null : `${formatShare(row.percent)} of the total · `}
                    value {result.total === null ? NO_RATE_LABEL : formatCurrency(result.total, result.currencyCode)}
                </>
            )}
            onClose={onClose}
            count={result === undefined ? undefined : `Showing all ${result.holdings.length}`}
            exportCsv={result === undefined ? undefined : {
                fileName: exportFileName(`${name} holdings`, asOf),
                build: () => allocationHoldingsCsv(result),
            }}
        >
            {result === undefined ? (
                <DrillState failed={query.isError} error={query.error} fallback="Could not read the holdings." waiting="Reading the holdings…" />
            ) : (
                <>
                    {result.holdings.map((h) => (
                        <DrillCard
                            key={`${h.securityId}:${h.accountId ?? ''}`}
                            heading={h.name}
                            cells={[
                                ...(partial ? [{ label: 'Of position', value: h.share === null ? '' : formatShare(h.share * 100) }] : []),
                                {
                                    label: 'Value',
                                    value: h.value === null ? <NoRate missing={missingOf(h.rateUnavailable)} /> : formatCurrency(h.value, h.currencyCode),
                                },
                                {
                                    label: share,
                                    value: h.percentOfBucket === null ? <NoRate missing={missingOf(h.rateUnavailable)} /> : formatShare(h.percentOfBucket),
                                },
                            ]}
                        />
                    ))}
                    <DrillCard
                        total
                        heading="Total"
                        cells={[
                            {
                                label: 'Value',
                                value: result.total === null ? <NoRate missing={result.rateUnavailable ?? []} /> : formatCurrency(result.total, result.currencyCode),
                            },
                            { label: share, value: result.total === null ? '' : formatShare(100) },
                        ]}
                    />
                    {partial ? (
                        <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                            Of position: the part of a fund&apos;s value its components put in this {bucketNoun(grouping)}.
                        </p>
                    ) : null}
                </>
            )}
        </InvestmentDrillSheet>
    );
}
