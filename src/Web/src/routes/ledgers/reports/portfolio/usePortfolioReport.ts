import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchPortfolio } from '@/lib/api';
import type { RateUnavailable } from '@/lib/types';
import type { PortfolioGroup, PortfolioLotsDrill, PortfolioResult, PortfolioRow } from '@/types/report';

import { resolveAsOf } from '../asOf';
import { PORTFOLIO_REPORT_NAME } from '../catalog';
import { kindSpecFromSearch } from '../kindSpecs';
import { exportFileName } from '../reportExport';
import { useKindReportBase, useRequestDrill } from '../useKindReportBase';
import { holdingKey, holdsAnything, portfolioTableCsv } from './portfolioModel';

/** The holding whose lots are open: the drill and its row's name, under the key the table marks. */
export interface LotsDrillState {
    key: string;
    drill: PortfolioLotsDrill;
    name: string;
}

/** Every rate a figure needed and the ledger lacks, each pair and day once. */
export function portfolioMissingRates(result: PortfolioResult): RateUnavailable[] {
    const all = [
        ...(result.rateUnavailable ?? []),
        ...result.groups.flatMap((g) => [...(g.rateUnavailable ?? []), ...g.rows.flatMap((r) => r.rateUnavailable ?? [])]),
    ];
    const seen = new Set<string>();
    return all.filter((m) => {
        const key = `${m.fromCurrency}\u0000${m.toCurrency}\u0000${m.date}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/**
 * The Portfolio report's page model (ADR-0118 D7): its spec and controls' patch, the
 * answer to the question on screen, the holding whose lots are open, the figures the
 * body says when it has nothing to draw, and the table as CSV. The desktop view and the
 * phone's page both draw from it.
 *
 * The holding whose lots are open belongs to the question that drew it: any change to
 * the report closes it.
 */
export function usePortfolioReport() {
    const base = useKindReportBase({
        kind: 'portfolio', readSpec: kindSpecFromSearch, defaultName: PORTFOLIO_REPORT_NAME, securities: true,
    });
    const { ledgerId, spec, title, today, requestKey, gone } = base;
    const queryClient = useQueryClient();

    const portfolioQuery = {
        queryKey: ['portfolio-report', ledgerId, requestKey],
        queryFn: () => fetchPortfolio(ledgerId, spec),
    };
    const query = useQuery({ ...portfolioQuery, placeholderData: keepPreviousData });

    const { drilled, open, close } = useRequestDrill<LotsDrillState>(requestKey);
    const openDrill = (group: PortfolioGroup, row: PortfolioRow) => {
        if (row.securityId === null) return;
        open({
            key: holdingKey(group, row),
            // Under Account grouping the holding is the security in that brokerage.
            drill: { securityId: row.securityId, accountId: group.groupId },
            name: row.name,
        });
    };

    const result = query.data;
    const asOfDay = result?.asOf ?? resolveAsOf(spec.asOf, today);

    return {
        ...base,
        query,
        result,
        running: query.isPending || query.isPlaceholderData,
        /** The day the figures value: the server's when it has answered, else the spec's as of today. */
        asOfDay,
        drilled,
        openDrill,
        closeDrill: close,
        /** Nothing was held: the body says why, "gone" filters first. */
        empty: result === undefined || !holdsAnything(result),
        emptyText: gone ?? `Nothing was held on ${asOfDay}.`,
        missing: result ? portfolioMissingRates(result) : [],
        /** The table as CSV, built from the answer to the question on screen. */
        csv: {
            fileName: exportFileName(title, asOfDay),
            build: async () => portfolioTableCsv(await queryClient.ensureQueryData(portfolioQuery)),
        },
    };
}
