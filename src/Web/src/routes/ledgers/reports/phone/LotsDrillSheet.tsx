import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { NO_RATE_LABEL } from '@/lib/conversion';
import { fetchPortfolioLots, specToQuery } from '@/lib/api';
import { atDisplayPrecision, formatCurrency, formatShares, formatSignedChange } from '@/lib/money';
import type { RateUnavailable } from '@/lib/types';
import type { PortfolioLotsDrill, ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import { exportFileName } from '../reportExport';
import { portfolioLotsCsv } from '../portfolio/portfolioModel';
import { DRILL_DATE } from './drillCardText';
import { DrillCard, DrillState, InvestmentDrillSheet } from './InvestmentDrillSheet';

/**
 * A holding's lots on the report's date as a phone sheet (ADR-0135): the Portfolio panel's own read
 * (`/reports/portfolio/lots`, valued by the code that valued the holding, so the Total is the tapped
 * holding's shares, cost and value), drawn as a card per lot (acquired and term on one row, the account
 * under them, then shares, cost, value and unrealized gain as a two-by-two grid), a Total card, the term footnote, and the count and Export CSV in the footer.
 * The gain is red only when it is a loss as printed, as the desktop's panel draws it.
 */
export function LotsDrillSheet({ ledgerId, spec, drill, name, asOf, onClose }: {
    ledgerId: string;
    /** The report's spec: the drill's question is the report's. */
    spec: ReportSpec;
    drill: PortfolioLotsDrill;
    /** The holding's name, for the title while the lots are read. */
    name: string;
    /** The report's day, `yyyy-MM-dd`. */
    asOf: string;
    onClose: () => void;
}) {
    const query = useQuery({
        queryKey: ['portfolio-lots', ledgerId, specToQuery(spec), drill.securityId, drill.accountId],
        queryFn: () => fetchPortfolioLots(ledgerId, spec, drill),
    });
    const result = query.data;
    const c = result?.currencyCode ?? '';
    const missing: readonly RateUnavailable[] = result?.rateUnavailable ?? [];
    const money = (amount: number | null): ReactNode =>
        (amount === null ? <NoRate missing={missing} /> : formatCurrency(amount, c));
    const gain = (amount: number | null): ReactNode =>
        (amount === null ? <NoRate missing={missing} />
            : <span className={cn(atDisplayPrecision(amount, c) < 0 && 'text-state-danger')}>{formatSignedChange(amount, c)}</span>);

    return (
        <InvestmentDrillSheet
            title={`${result?.name ?? name} · lots on ${result?.asOf ?? asOf}`}
            subtitle={result === undefined ? undefined
                : `${formatShares(result.quantity)} shares · value ${result.total.value === null ? NO_RATE_LABEL : formatCurrency(result.total.value, c)}`}
            onClose={onClose}
            count={result === undefined ? undefined : `Showing all ${result.lots.length}`}
            exportCsv={result === undefined ? undefined : {
                fileName: exportFileName(`${result.name} lots`, result.asOf),
                build: () => portfolioLotsCsv(result),
            }}
        >
            {result === undefined ? (
                <DrillState failed={query.isError} error={query.error} fallback="Could not read the lots." waiting="Reading the lots…" />
            ) : (
                <>
                    {result.lots.map((lot, i) => (
                        <DrillCard
                            key={`${lot.accountId}:${lot.acquiredOn}:${i}`}
                            heading={(
                                <>
                                    <span><span className="text-text-muted">Acquired </span><span className={DRILL_DATE}>{lot.acquiredOn}</span></span>
                                    <span className={cn('block text-text-muted', PHONE_FIELD_TEXT.note)}>{lot.accountName}</span>
                                </>
                            )}
                            aside={`Term: ${lot.term}`}
                            cells={[
                                { label: 'Shares', value: formatShares(lot.quantity) },
                                { label: 'Cost', value: money(lot.cost) },
                                { label: 'Value', value: money(lot.value) },
                                { label: 'Unrealized', value: gain(lot.unrealizedGain) },
                            ]}
                        />
                    ))}
                    <DrillCard
                        total
                        heading="Total"
                        cells={[
                            { label: 'Shares', value: formatShares(result.total.quantity) },
                            { label: 'Cost', value: money(result.total.cost) },
                            { label: 'Value', value: money(result.total.value) },
                            { label: 'Unrealized', value: gain(result.total.unrealizedGain) },
                        ]}
                    />
                    <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                        Term is as of {result.asOf}: long after more than a year held.
                    </p>
                </>
            )}
        </InvestmentDrillSheet>
    );
}
