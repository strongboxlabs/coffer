import { useState } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';

import {
    deleteSavedReport, fetchAccounts, fetchCurrentUser, fetchSavedReports, fetchSecurities, fetchTags, fetchVisibleLedgers,
} from '@/lib/api';
import { errorMessage } from '@/lib/errorMessage';
import { useMutation } from '@/lib/mutation';
import type { LedgerSummary } from '@/lib/types';
import type { ReportSpec, SavedReport } from '@/types/report';

import { kindSpecFromSearch } from './kindSpecs';
import { amountCurrencyOf, type SpecNames } from './reportFilters';

export interface ReportsCatalog {
    ledgerId: string;
    /** This ledger, once the reader's ledgers are read. */
    ledger: LedgerSummary | undefined;
    savedQuery: UseQueryResult<SavedReport[], Error>;
    /** The ledger's saved reports, alphabetical as the server lists them; empty until read. */
    saved: SavedReport[];
    /**
     * Each saved spec as its own report reads it (kindSpecFromSearch): its kind's defaults filled,
     * the keys it does not read dropped, a stored legacy key read. Index for index with `saved`.
     */
    specs: ReportSpec[];
    /** What names a saved report's filters on its card, as far as each has been read. */
    names: SpecNames;
    /** The reader, once known. */
    readerId: string | undefined;
    /**
     * Whether the reader owns the report. Only a report's owner may change or delete it; the server
     * answers anyone else 404 (SavedReportsRepository). A member reading a report someone shared with
     * the ledger therefore gets only its pin, and until the reader is known no card offers more, rather
     * than a press that may fail.
     */
    isMine: (report: SavedReport) => boolean;
    /** The report a delete was asked about, until it is confirmed or cancelled. */
    pendingDelete: SavedReport | null;
    /** Ask to delete a report: a failure from an earlier attempt belongs to that attempt, and is let go. */
    askDelete: (report: SavedReport) => void;
    cancelDelete: () => void;
    confirmDelete: () => void;
    /** What the confirm says: a shared report is gone for everyone granted the ledger, not just its author. */
    deleteBody: string;
    /** The confirm stays open on a failure (it closes only on success), so it is where the failure is said. */
    deleteError: string | null;
    deleting: boolean;
}

/**
 * The Reports destination's reads and its delete (ADR-0104 D1), for the layout that draws them: the
 * desktop page and the phone catalog. SAVED FIRST, catalog below: a memorized report is one you come
 * back to every month, and putting the two in one undifferentiated list makes the frequent case pay
 * for the rare one. The catalog itself is static (`CATALOG`), so it is read from there.
 *
 * Creating something you cannot remove is a trap, so delete ships with Save rather than after it.
 * Each saved report's filters are named only when a card needs them: the ledger's tags under the key
 * every tag list shares; its accounts and categories, closed ones included, under the key the report
 * view reads them by, which also say how an amount bound prints; its securities under the key every
 * security list shares. Every kind that names accounts is read, Returns' and the loan's among them.
 */
export function useReportsCatalog(): ReportsCatalog {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };

    const ledgersQuery = useQuery({ queryKey: ['ledgers'], queryFn: fetchVisibleLedgers });
    const ledger = ledgersQuery.data?.find((l) => l.id === ledgerId);

    const savedQuery = useQuery({
        queryKey: ['saved-reports', ledgerId],
        queryFn: () => fetchSavedReports(ledgerId),
    });
    const saved = savedQuery.data ?? [];
    const specs = saved.map((r) => kindSpecFromSearch(r.spec));
    const tagsQuery = useQuery({
        queryKey: ['tags', ledgerId],
        queryFn: () => fetchTags(ledgerId),
        enabled: specs.some((s) => (s.tagIds?.length ?? 0) > 0),
    });
    const accountsQuery = useQuery({
        queryKey: ['accounts', ledgerId, { includeInactive: true }],
        queryFn: () => fetchAccounts(ledgerId, { includeInactive: true }),
        enabled: specs.some((s) => (s.accountIds?.length ?? 0) > 0
            || (s.categoryIds?.length ?? 0) > 0
            || s.minAmount !== undefined || s.maxAmount !== undefined
            || s.loanAccountId !== undefined),
    });
    const securitiesQuery = useQuery({
        queryKey: ['securities', ledgerId],
        queryFn: () => fetchSecurities(ledgerId),
        enabled: specs.some((s) => (s.securityIds?.length ?? 0) > 0),
    });
    const names: SpecNames = {
        tags: tagsQuery.data,
        accounts: accountsQuery.data,
        amountCurrency: amountCurrencyOf(ledger?.currencyCode, accountsQuery.data),
        securities: securitiesQuery.data,
    };
    const me = useQuery({ queryKey: ['me'], queryFn: fetchCurrentUser });
    const readerId = me.data?.id;

    const [pendingDelete, setPendingDelete] = useState<SavedReport | null>(null);
    const queryClient = useQueryClient();
    const remove = useMutation({
        mutationFn: (id: string) => deleteSavedReport(ledgerId, id),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['saved-reports', ledgerId] });
            // The rail's pins carry each saved report's name and spec, and the server drops a pin
            // whose report is gone (ADR-0104 Consequences). Read them again, or the rail keeps a
            // link to a report that no longer exists until something else refetches it.
            void queryClient.invalidateQueries({ queryKey: ['report-pins', ledgerId] });
            setPendingDelete(null);
        },
    });

    return {
        ledgerId,
        ledger,
        savedQuery,
        saved,
        specs,
        names,
        readerId,
        isMine: (report) => readerId !== undefined && report.ownerUserId === readerId,
        pendingDelete,
        askDelete: (report) => {
            remove.reset();
            setPendingDelete(report);
        },
        cancelDelete: () => setPendingDelete(null),
        confirmDelete: () => {
            if (pendingDelete) remove.mutate(pendingDelete.id);
        },
        deleteBody: pendingDelete === null ? ''
            : pendingDelete.visibility === 'ledger'
                // Worth saying: a shared report is gone for everyone granted the ledger, not just its author.
                ? `"${pendingDelete.name}" is shared — deleting it removes it for everyone on this ledger. The transactions it reports on are untouched.`
                : `"${pendingDelete.name}" will be removed. The transactions it reports on are untouched.`,
        deleteError: remove.isError ? errorMessage(remove.error, 'Could not delete the report.') : null,
        deleting: remove.isPending,
    };
}
