import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Download } from 'lucide-react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { useLeaveSheets } from '../../phone/GoToLeave';
import type { ReportSearch } from '../reportSpec';

/**
 * The foot of a report's drill sheet (ADR-0135): the count of what is listed with Load more beside it when
 * there is more, Export CSV, and the link that opens the same lines or balances as a report of their own,
 * full width under it. A failure of the export is said above them until the next press.
 *
 * Two shapes. A sheet that can open its lines as a report is stacked: a full-width Export CSV with its
 * icon, the link under it. A sheet with no such report (the investment panels' sheets) is one row: the
 * count at the left and Export CSV at the right; where Load more is there too, the count row carries it
 * and Export CSV sits under it at the right.
 *
 * The link leaves the sheet through `useLeaveSheets`: the sheet's history entry is given back first, so
 * the report it opens is one step from this one, as a plain link would leave it. Every press is a pending
 * button (the export, Load more): it keeps focus and refuses to act while its request is out.
 */
export function DrillSheetFooter({ count, more, exportCsv, failure, openAs }: {
    /** "Showing 100 of 412", "Showing all 12"; absent until the first read. */
    count?: ReactNode;
    /** Load more, when there are more lines to read. */
    more?: { pending: boolean; onLoad: () => void };
    exportCsv?: { pending: boolean; onExport: () => void };
    failure: string | null;
    /** The report the lines open as, or absent where no report can say them. */
    openAs?: { ledgerId: string; label: string; search: ReportSearch };
}) {
    const leave = useLeaveSheets();
    // No report to open: the count and the export share one row.
    const oneRow = openAs === undefined && exportCsv !== undefined && more === undefined;
    const countNode = (
        <span role="status" className={cn('min-w-0 text-text-muted', PHONE_FIELD_TEXT.note)}>{count}</span>
    );
    const failureNode = failure === null ? null
        : <p role="alert" className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>{failure}</p>;
    const plainExport =exportCsv === undefined ? null : (
        <Button
            size="touch"
            variant="secondary"
            pending={exportCsv.pending}
            onClick={exportCsv.onExport}
            className="flex-none"
        >
            Export CSV
        </Button>
    );
    return (
        <div className="flex flex-col gap-2">
            {oneRow ? (
                <>
                    {failureNode}
                    <div className="flex items-center justify-between gap-3">
                        {countNode}
                        {plainExport}
                    </div>
                </>
            ) : (
                <>
                    {count !== undefined || more !== undefined ? (
                        <div className="flex items-center justify-between gap-3">
                            {countNode}
                            {more !== undefined ? (
                                <Button
                                    size="lg"
                                    variant="secondary"
                                    pending={more.pending}
                                    pendingLabel="Loading…"
                                    onClick={more.onLoad}
                                >
                                    Load more
                                </Button>
                            ) : null}
                        </div>
                    ) : null}
                    {failureNode}
                    {openAs === undefined ? (
                        plainExport === null ? null : <div className="flex justify-end">{plainExport}</div>
                    ) : exportCsv !== undefined ? (
                        <ActionFooter
                            layout="stacked"
                            cancel={{
                                label: (
                                    <>
                                        <Download aria-hidden className="size-icon-sm" />
                                        Export CSV
                                    </>
                                ),
                                onClick: exportCsv.onExport,
                                pending: exportCsv.pending,
                            }}
                        />
                    ) : null}
                </>
            )}
            {openAs !== undefined ? (
                <Link
                    to="/ledgers/$ledgerId/reports/view"
                    params={{ ledgerId: openAs.ledgerId }}
                    search={openAs.search}
                    onClick={leave}
                    className={cn(
                        'inline-flex h-control-48px w-full items-center justify-center gap-2 rounded-md border border-border bg-surface',
                        'text-sm font-medium text-text hover:bg-surface-hover',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    )}
                >
                    {openAs.label}
                    <ArrowRight aria-hidden className="size-icon-sm" />
                </Link>
            ) : null}
        </div>
    );
}
