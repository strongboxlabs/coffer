import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';

import { fetchAccounts, fetchSecurities, specToQuery } from '@/lib/api';
import { todayInputValue } from '@/lib/dates';
import type { ReportKind, ReportSpec } from '@/types/report';

import { goneFilterMessage, type SpecNames } from './reportFilters';
import type { ReportSearch } from './reportSpec';

/**
 * What every report of its own kind (ADR-0118) reads before it asks its own question:
 * the ledger and the URL, the kind's spec as the URL holds it, the one patch that
 * writes a control into the URL, the key the question is asked under, and what its
 * filters name (every account, closed ones included, and the securities when a
 * filter names one). Each kind's hook (`useAllocationReport` and the rest) builds on
 * it, so the desktop page and the phone's page read one answer.
 *
 * A control REPLACES the history entry, as every report's controls do: Back leaves
 * the report.
 */
export function useKindReportBase({ kind, readSpec, defaultName, securities = false }: {
    kind: ReportKind;
    /** The kind's spec from the URL: every gap filled from the kind's one default set. */
    readSpec: (search: ReportSearch) => ReportSpec;
    /** The title when the report is no saved one. */
    defaultName: string;
    /** Whether a security filter names securities: they are read only when one is set. */
    securities?: boolean;
}) {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();

    const spec = useMemo(() => readSpec(search), [readSpec, search]);
    const title = search.name ?? defaultName;
    const today = todayInputValue();

    const patch = (next: Partial<ReportSpec>) => {
        void navigate({
            to: '/ledgers/$ledgerId/reports/view',
            params: { ledgerId },
            search: { ...search, kind, ...next },
            replace: true,
        });
    };

    const requestKey = specToQuery(spec);
    // What the filters name: every account, closed ones included, and the securities
    // (the key the filter's own picker reads).
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
    });
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
        enabled: securities && (spec.securityIds?.length ?? 0) > 0,
    });
    const names: SpecNames = securities
        ? { accounts: accountsQuery.data, securities: securitiesQuery.data }
        : { accounts: accountsQuery.data };
    const gone = goneFilterMessage(spec, names);

    return { ledgerId, search, spec, title, today, patch, requestKey, accountsQuery, names, gone };
}

/**
 * The figure, row or holding a report has opened a drill for. It belongs to the question
 * that drew it: any change to the request closes it, so it is never shown against an
 * answer it was not drawn from.
 */
export function useRequestDrill<T>(requestKey: string): {
    drilled: T | null;
    open: (value: T) => void;
    close: () => void;
} {
    const [state, setState] = useState<{ request: string; value: T } | null>(null);
    if (state !== null && state.request !== requestKey) setState(null);
    const drilled = state !== null && state.request === requestKey ? state.value : null;
    return {
        drilled,
        open: (value) => setState({ request: requestKey, value }),
        close: () => setState(null),
    };
}
