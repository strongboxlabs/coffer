import { useRef, useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { ContextMenu, type ContextMenuAnchor } from '@/components/ui/ContextMenu';
import { RowActionsButton } from '@/components/ui/RowActionsButton';
import { useFocusHandOff } from '@/components/ui/rowRemovalFocus';
import type { ReportSpec, SavedReport } from '@/types/report';

import { EditDetailsDialog } from './EditDetailsDialog';
import { sameSpec, type ReportSearch } from './reportSpec';
import { SaveReportControl } from './SaveReportControl';
import { useSavedReport } from './useSavedReport';

/**
 * A report's header (ADR-0104 D3), the same on every report view: the title,
 * "Edited" beside it when the open report differs from the saved one, and on the
 * right Revert, Export, Save, Save as… and the owner's ⋯ (Edit details…). Under the
 * title the saved report's description, then what the view passes (its describer
 * sentence and notes).
 *
 * EDITED compares the two specs after filling the same defaults on both
 * (normalizeSpec): a stored spec may be sparse (an older save, the Demo's) or full,
 * and a key one spells out and the other leaves to the default is no change. Table or
 * Chart and the sort are part of what a save records (ADR-0104 D3), so they count; a
 * folded row is how the table is being read, not what the report is, and is not in
 * the spec at all. Revert puts the saved spec back in the URL, the spec's one home.
 *
 * THE TITLE READS THE URL's `name`, so a rename made here also writes the new name
 * into the URL: the title, the breadcrumb and a link copied afterwards all say it.
 */
export function ReportHeader({ ledgerId, search, spec, title, exportMenu, children }: {
    ledgerId: string;
    /** The URL as it is: which saved report this is, its name, and the spec. */
    search: ReportSearch;
    /** The spec the view runs, its defaults filled. */
    spec: ReportSpec;
    title: string;
    /** The view's Export menu, which sits between Revert and Save. */
    exportMenu: ReactNode;
    /** Under the title and description: the describer and the view's notes. */
    children: ReactNode;
}) {
    const navigate = useNavigate();
    const { report, mine } = useSavedReport(ledgerId, search.saved);
    const edited = report !== undefined && !sameSpec(spec, report.spec);
    const [menu, setMenu] = useState<ContextMenuAnchor | null>(null);
    const [editing, setEditing] = useState(false);
    // Revert takes itself away (the report is no longer Edited): focus goes on to
    // the next button in the row, Export, never to the page (ADR-0023 §L).
    const actionsRef = useRef<HTMLDivElement | null>(null);
    const revertHandOff = useFocusHandOff(() => actionsRef.current?.querySelector<HTMLElement>('button') ?? null);

    // Every move here replaces the history entry, as the controls do: Back leaves the report.
    const go = (next: ReportSearch) => {
        void navigate({ to: '/ledgers/$ledgerId/reports/view', params: { ledgerId }, search: next, replace: true });
    };
    // The saved question, whole: the stored spec replaces the URL's rather than
    // merging into it, so a filter added since is gone. Where the report was opened
    // from is navigation, not the question, and stays.
    const revert = (saved: SavedReport) => go({ ...saved.spec, saved: saved.id, name: saved.name, back: search.back });

    return (
        <>
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                    <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
                    {edited ? <Chip variant="warn" data-print="hide">Edited</Chip> : null}
                </div>
                <div ref={actionsRef} className="flex items-start gap-1.5" data-print="hide">
                    {edited && report !== undefined ? (
                        <Button ref={revertHandOff} size="sm" variant="ghost" onClick={() => revert(report)}>
                            <RotateCcw aria-hidden className="size-icon-sm" />
                            Revert
                        </Button>
                    ) : null}
                    {exportMenu}
                    <SaveReportControl
                        ledgerId={ledgerId}
                        spec={spec}
                        savedId={search.saved}
                        savedName={search.name}
                        // Land on the saved report, so a second Save updates it
                        // rather than creating another copy.
                        onSaved={(saved) => go({ ...search, saved: saved.id, name: saved.name })}
                    />
                    {mine ? (
                        <RowActionsButton label="More actions" onOpen={setMenu} />
                    ) : null}
                </div>
            </div>
            <div className="mb-3 space-y-1">
                {/* The owner's words on what the report is for, above the
                    sentence that says what it asks. */}
                {report?.description ? <p className="text-sm text-text">{report.description}</p> : null}
                {children}
            </div>
            {menu !== null && report !== undefined ? (
                <ContextMenu
                    anchor={menu}
                    label="More actions"
                    items={[{ id: 'details', label: 'Edit details…', onSelect: () => setEditing(true) }]}
                    onClose={() => setMenu(null)}
                />
            ) : null}
            {editing && report !== undefined ? (
                <EditDetailsDialog
                    ledgerId={ledgerId}
                    report={report}
                    onClose={() => setEditing(false)}
                    onSaved={(saved) => go({ ...search, name: saved.name })}
                />
            ) : null}
        </>
    );
}
