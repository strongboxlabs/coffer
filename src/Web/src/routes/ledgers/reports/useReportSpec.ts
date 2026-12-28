import { useMemo } from 'react';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';

import type { ReportKind, ReportSpec } from '@/types/report';

import { kindSpecFromSearch } from './kindSpecs';
import type { ReportSearch } from './reportSpec';

/**
 * The URL a change to a report's controls writes: the search as it is, the kind's marker
 * where the kind has one, the change, and (the Transactions report only) the name an
 * unsaved report a figure opened goes without.
 *
 * An unsaved Transactions report a figure opened is named for that figure (ADR-0117 D6)
 * only while it lists the figure's lines: a change to which lines it lists lets the name
 * go, so the title, the file name and Save as stop naming a figure the page no longer
 * shows. A sort lists the same lines and keeps it; a saved report keeps its own name and
 * says Edited.
 */
export function searchAfterPatch(
    search: ReportSearch,
    kind: ReportKind | undefined,
    next: Partial<ReportSpec>,
): ReportSearch {
    const marker = kind === undefined ? {} : { kind };
    if (kind !== 'transactions') return { ...search, ...marker, ...next };
    const sameLines = Object.keys(next).every((k) => k === 'sortBy' || k === 'sortDir');
    return {
        ...search,
        ...marker,
        ...next,
        name: search.saved === undefined && !sameLines ? undefined : search.name,
    };
}

export interface ReportSpecState {
    ledgerId: string;
    /** The URL as it is: which saved report this is, its name, where it was opened from, and the spec. */
    search: ReportSearch;
    /** The spec the view runs, its kind's defaults filled. */
    spec: ReportSpec;
    /** The report's own name, or the saved report's: never a preset name carried in the URL. */
    title: string;
    /**
     * Change some of the spec's controls. Replaces the history entry: Back leaves the
     * report, and does not step back through every adjustment made to it.
     */
    patch: (next: Partial<ReportSpec>) => void;
    /** Replace the whole search (Revert, landing on a saved report), as `patch` does, in place. */
    replaceSearch: (next: ReportSearch) => void;
}

/**
 * A report's spec as the URL carries it, and the one way every report's controls write it
 * back (ADR-0104 D4: THE SPEC LIVES IN THE URL, so a report someone is looking at is a link
 * they can send). Every report view reads and writes through this, so a change from the
 * desktop's control and from the phone's sheet is the same `replace`.
 *
 * `kind` is the report's marker, or undefined for the aggregation (a spec with no `kind` is
 * the aggregation, so a saved row written before a second report existed opens as it always
 * did). `defaultName` is what the report calls itself when the URL names none.
 */
export function useReportSpec(kind: ReportKind | undefined, defaultName: string): ReportSpecState {
    const { ledgerId } = useParams({ strict: false }) as { ledgerId: string };
    const search = useSearch({ strict: false }) as ReportSearch;
    const navigate = useNavigate();

    // The Transactions report is read as such whatever marker the link carries; every other kind's
    // marker is the one its view was routed by, so reading it from the search is the same.
    const spec = useMemo(
        () => kindSpecFromSearch(kind === 'transactions' ? { ...search, kind } : search),
        [search, kind],
    );

    const replaceSearch = (next: ReportSearch) => {
        void navigate({ to: '/ledgers/$ledgerId/reports/view', params: { ledgerId }, search: next, replace: true });
    };
    const patch = (next: Partial<ReportSpec>) => replaceSearch(searchAfterPatch(search, kind, next));

    return { ledgerId, search, spec, title: search.name ?? defaultName, patch, replaceSearch };
}
