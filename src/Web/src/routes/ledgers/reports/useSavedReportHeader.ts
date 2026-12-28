import { useNavigate } from '@tanstack/react-router';

import type { ReportSpec, SavedReport } from '@/types/report';

import { sameSpec, type ReportSearch } from './reportSpec';
import { useSavedReport } from './useSavedReport';

export interface SavedReportHeader {
    /** The saved report the view was opened as, once read. */
    report: SavedReport | undefined;
    /** Whether the reader owns it: only the owner may change it. */
    mine: boolean;
    /** Whether the open report asks something other than the saved one does. */
    edited: boolean;
    /** Put the saved question back in the URL, whole. */
    revert: () => void;
    /** Land on a report just saved, so a second Save updates it rather than creating another copy. */
    onSaved: (saved: SavedReport) => void;
    /** Carry a rename into the URL, so the title, the breadcrumb and a copied link say it. */
    onRenamed: (saved: SavedReport) => void;
}

/**
 * A report header's Edited / Revert state (ADR-0104 D3), for the layout that draws it.
 *
 * EDITED compares the two specs after filling the same defaults on both (normalizeSpec): a
 * stored spec may be sparse (an older save, the Demo's) or full, and a key one spells out and
 * the other leaves to the default is no change. Table or Chart and the sort are part of what a
 * save records, so they count; a folded row is how the table is being read, not what the
 * report is, and is not in the spec at all. Revert puts the saved spec back in the URL, the
 * spec's one home.
 *
 * Every move here replaces the history entry, as the controls do: Back leaves the report.
 */
export function useSavedReportHeader({ ledgerId, search, spec }: {
    ledgerId: string;
    /** The URL as it is. */
    search: ReportSearch;
    /** The spec the view runs, its defaults filled. */
    spec: ReportSpec;
}): SavedReportHeader {
    const navigate = useNavigate();
    const { report, mine } = useSavedReport(ledgerId, search.saved);
    const edited = report !== undefined && !sameSpec(spec, report.spec);

    const go = (next: ReportSearch) => {
        void navigate({ to: '/ledgers/$ledgerId/reports/view', params: { ledgerId }, search: next, replace: true });
    };

    return {
        report,
        mine,
        edited,
        // The saved question, whole: the stored spec replaces the URL's rather than merging into
        // it, so a filter added since is gone. Where the report was opened from is navigation,
        // not the question, and stays.
        revert: () => {
            if (report === undefined) return;
            go({ ...report.spec, saved: report.id, name: report.name, back: search.back });
        },
        onSaved: (saved) => go({ ...search, saved: saved.id, name: saved.name }),
        onRenamed: (saved) => go({ ...search, name: saved.name }),
    };
}
