import { LedgerConversionNote } from '@/components/LedgerConversionNote';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { cn } from '@/lib/cn';
import { formatCurrency } from '@/lib/money';
import type { AllocationRow, RateUnavailable } from '@/lib/types';

import { NoRate } from '../../../home/Money';
import { ALLOCATION_REPORT_NAME } from '../../catalog';
import { HOLDINGS_HINT } from '../../allocation/AllocationChart';
import { bucketLabel, chartLabel, type AllocationGrouping } from '../../allocation/allocationLabels';
import { bucketKey, largestPercent } from '../../allocation/allocationModel';
import { AllocationNotes } from '../../allocation/AllocationNotes';
import { AllocationTable } from '../../allocation/AllocationTable';
import { useAllocationReport } from '../../allocation/useAllocationReport';
import { formatShare } from '../../reportTableModel';
import { CONVERSION_NOTE_CLASS } from '../conversionNoteClass';
import { HoldingsDrillSheet } from '../HoldingsDrillSheet';
import { ReportFramePhone } from '../ReportFramePhone';
import { KindBody, KindStates, TapHint, type KindPhoneProps } from './kindPhoneParts';

/**
 * The ranked bars on a phone (ADR-0135): the desktop chart's figures (`rankedBuckets`, the largest share
 * as a full bar, "no rate" for a bucket a missing rate leaves unvalued) over two lines, the bucket's name
 * with its value and share on the first and the bar across the full width on the second, so a long name
 * never squeezes the bar. The rows sit in one bordered card with a divider between them. A bucket is one
 * 44px-or-taller target that opens its holdings.
 */
function AllocationBarsPhone({ rows, grouping, missing, label, drilled, onOpen }: {
    rows: readonly AllocationRow[];
    grouping: AllocationGrouping;
    missing: readonly RateUnavailable[];
    label: string;
    drilled: string | null;
    onOpen: (row: AllocationRow) => void;
}) {
    const top = largestPercent(rows);
    return (
        <ul aria-label={label} className="flex flex-col divide-y divide-border rounded border border-border bg-surface text-sm">
            {rows.map((row) => {
                const key = bucketKey(row);
                const name = bucketLabel(grouping, row.bucket);
                const value = row.marketValue === null ? NO_RATE_LABEL : formatCurrency(row.marketValue, row.currencyCode);
                const percent = row.percent === null ? NO_RATE_LABEL : formatShare(row.percent);
                const width = row.percent !== null && top !== null && top > 0 ? (row.percent / top) * 100 : null;
                const own = row.rateUnavailable.length > 0 ? row.rateUnavailable : missing;
                const picked = drilled === key;
                return (
                    <li key={key}>
                        <button
                            type="button"
                            aria-label={`${name} · ${value} · ${percent}`}
                            aria-current={picked ? 'true' : undefined}
                            className="flex min-h-control-44px w-full flex-col justify-center gap-1.5 rounded-sm px-4 py-3 text-left text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            onClick={() => onOpen(row)}
                        >
                            <span className="flex items-baseline gap-3">
                                <span className={cn('min-w-0 flex-1 break-words', picked && 'font-medium')}>{name}</span>
                                <span className="shrink-0 font-mono tabular-nums">
                                    {row.marketValue === null ? <NoRate missing={own} /> : value}
                                </span>
                                <span className="w-fixed-48px shrink-0 text-right font-mono tabular-nums">
                                    {row.percent === null ? <NoRate missing={own} /> : percent}
                                </span>
                            </span>
                            <span aria-hidden className="relative block h-fixed-12px w-full rounded-sm bg-surface-hover">
                                {width === null ? null : (
                                    <span
                                        data-bar-fill
                                        className={cn(
                                            'absolute inset-y-0 left-0 rounded-sm bg-accent',
                                            picked && 'outline-2 outline-offset-2 outline-accent',
                                        )}
                                        style={{ width: `${width}%` }}
                                    />
                                )}
                            </span>
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}

/**
 * The Asset allocation report on a phone (ADR-0135): the ranked bars over the table (the Table view is the
 * table alone), drawn from the page model the desktop's view reads (`useAllocationReport`). The table has
 * three short columns and draws without a sideways scroller where it fits (ADR-0135 D2). A bucket opens its
 * holdings as a sheet of holding cards.
 */
export function AllocationPhone({ spec, onSpecChange, report }: KindPhoneProps) {
    const m = useAllocationReport();
    return (
        <ReportFramePhone
            kind="allocation"
            spec={spec ?? m.spec}
            report={report}
            onSpecChange={onSpecChange ?? m.patch}
            status={{ running: m.running, failed: m.query.isError }}
            exports={{ question: m.requestKey, table: m.result ? m.csv : undefined }}
            // The buckets convert each holding into the reporting currency (ADR-0114 D7), as the desktop's header says.
            conversionNote={<LedgerConversionNote ledgerId={m.ledgerId} className={CONVERSION_NOTE_CLASS} />}
        >
            <KindBody>
                <KindStates
                    running={m.running}
                    failed={m.query.isError}
                    error={m.query.error}
                    onRetry={() => void m.query.refetch()}
                    emptyText={m.result === undefined || m.empty ? m.emptyText : null}
                >
                    {m.result === undefined ? null : (
                        <>
                            {m.chart ? (
                                <>
                                    <TapHint hint={HOLDINGS_HINT} />
                                    <AllocationBarsPhone
                                        rows={m.rows}
                                        grouping={m.grouping}
                                        missing={m.result.rateUnavailable}
                                        label={chartLabel(m.grouping)}
                                        drilled={m.drilledKey}
                                        onOpen={m.openDrill}
                                    />
                                </>
                            ) : null}
                            <AllocationTable
                                touch
                                result={m.result}
                                rows={m.rows}
                                grouping={m.grouping}
                                label={ALLOCATION_REPORT_NAME}
                                drilled={m.drilledKey}
                                onOpen={m.openDrill}
                            />
                            <AllocationNotes touch ledgerId={m.ledgerId} result={m.result} grouping={m.grouping} />
                        </>
                    )}
                </KindStates>
            </KindBody>
            {m.drilled !== null ? (
                <HoldingsDrillSheet
                    ledgerId={m.ledgerId}
                    spec={m.spec}
                    grouping={m.grouping}
                    row={m.drilled}
                    asOf={m.holdingsAsOf}
                    onClose={m.closeDrill}
                />
            ) : null}
        </ReportFramePhone>
    );
}
