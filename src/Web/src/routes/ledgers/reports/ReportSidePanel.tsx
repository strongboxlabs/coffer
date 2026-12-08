import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Download, X } from 'lucide-react';

import { triggerDownload } from '@/lib/download';
import { errorMessage } from '@/lib/errorMessage';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { dismissOnEscape, useDismissOnPageEscape } from '@/components/ui/popoverDismissal';

import { csvBlob } from './reportExport';
import type { ReportSearch } from './reportSpec';

/**
 * The side panel a figure of a balance, investment or loan report opens in (ADR-0118
 * D4: balances, lots, holdings, sales, income lines): the panel PR 1's
 * DrillPanel is, for rows that are not a page of report lines. PR 1's panel reads
 * `/reports/lines`; each of these reads its own drill, so the view hands the panel
 * its rows and the panel is only the frame.
 *
 * THE FRAME: a title (the panel's name), then the figure it opened on, or a line
 * under the title where the rows have no one figure; the rows; and a footer of the
 * count, Export CSV and, where the rows are a report of their own, a link to open it.
 * The figure is the server's, computed with the clicked one (ADR-0117 D2); the panel
 * adds nothing up.
 *
 * As PR 1's: Esc closes it, from the panel or from the page, and focus goes back to
 * the figure that opened it; clicking another figure replaces what it shows, and the
 * one clicked last is the one focus goes back to.
 */
export function ReportSidePanel({
    title,
    openKey,
    figure,
    subtitle,
    closeLabel,
    onClose,
    count,
    exportCsv,
    openAs,
    children,
}: {
    /** The panel's heading and its name as a region: "Balances on 2026-10-31". */
    title: string;
    /** Changes when another figure opens the panel: the opener is read again. */
    openKey: string;
    /** The figure the panel opened on, captioned: { label: 'Net worth', value: <the figure as printed> }. */
    figure?: { label: string; value: ReactNode };
    /** A line under the title: "<count> sales · <signed figure>". */
    subtitle?: ReactNode;
    /** The ✕'s name: "Close balances". */
    closeLabel: string;
    onClose: () => void;
    /** The footer's count: "8 accounts", "Showing all 4". Said as it changes. */
    count?: ReactNode;
    /** The rows as CSV: built in the browser (a string) or fetched (a Blob), saved under `fileName`. */
    exportCsv?: {
        fileName: string;
        build: () => Promise<string | Blob> | string | Blob;
        /** What a failure says when the error has no message of its own. */
        failure?: string;
    };
    /** The rows opened as a report of their own: "Open as Account balances report". */
    openAs?: { ledgerId: string; label: string; search: ReportSearch };
    children: ReactNode;
}) {
    useDismissOnPageEscape(true, onClose);

    // Focus goes back to the figure that opened the panel when the panel goes with
    // focus in it (its ✕ goes with it), or with focus nowhere. Read as each figure
    // opens. Whether focus is in the panel is followed as it moves, since the panel is
    // still on the page when its cleanup runs: a control outside that took focus (a
    // change to the report that closed the panel) keeps it. (As DrillPanel.)
    const opener = useRef<HTMLElement | SVGElement | null>(null);
    const focusInside = useRef(false);
    useLayoutEffect(() => {
        const active = document.activeElement;
        if ((active instanceof HTMLElement || active instanceof SVGElement) && active !== document.body) {
            opener.current = active;
        }
    }, [openKey]);
    useLayoutEffect(() => {
        const returnTo = opener;
        const inside = focusInside;
        return () => {
            const holder = document.activeElement;
            if (!inside.current && holder !== null && holder !== document.body) return;
            if (returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true });
        };
    }, []);

    const [exporting, setExporting] = useState(false);
    const [exportError, setExportError] = useState<string | null>(null);
    const runExport = async () => {
        if (!exportCsv) return;
        setExportError(null);
        setExporting(true);
        try {
            const built = await exportCsv.build();
            triggerDownload(typeof built === 'string' ? csvBlob(built) : built, exportCsv.fileName);
        } catch (e) {
            setExportError(errorMessage(e, exportCsv.failure ?? 'Could not export these rows.'));
        } finally {
            setExporting(false);
        }
    };

    return (
        <aside
            aria-label={title}
            data-print="drill"
            onKeyDown={(e) => dismissOnEscape(e, onClose)}
            onFocus={() => { focusInside.current = true; }}
            onBlur={() => { focusInside.current = false; }}
            className="absolute inset-y-0 right-0 z-30 flex w-fixed-480px max-w-full flex-col border-l border-border bg-surface shadow-lg"
        >
            <div className="border-b border-border px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                        <h2 className="text-base font-semibold text-text">{title}</h2>
                        {subtitle !== undefined ? <p className="text-xs text-text-muted">{subtitle}</p> : null}
                    </div>
                    <span data-print="hide">
                        <IconButton aria-label={closeLabel} onClick={onClose}>
                            <X aria-hidden className="size-icon-sm" />
                        </IconButton>
                    </span>
                </div>
                {figure !== undefined ? (
                    <div className="mt-1.5 flex items-baseline gap-2.5">
                        <span className="text-xs text-text-muted">{figure.label}</span>
                        <span className="font-mono text-xl font-semibold tabular-nums text-text">{figure.value}</span>
                    </div>
                ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-auto">{children}</div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-2.5 text-xs text-text-muted">
                <span role="status" className="mr-auto">{count}</span>
                {exportCsv !== undefined || openAs !== undefined ? (
                    <span data-print="hide" className="flex flex-wrap items-center gap-2">
                        {exportCsv !== undefined ? (
                            <Button size="xs" variant="secondary" pending={exporting} onClick={() => void runExport()}>
                                <Download aria-hidden className="size-icon-sm" />
                                Export CSV
                            </Button>
                        ) : null}
                        {openAs !== undefined ? (
                            <Link
                                to="/ledgers/$ledgerId/reports/view"
                                params={{ ledgerId: openAs.ledgerId }}
                                search={openAs.search}
                                className="inline-flex items-center gap-1 rounded-sm px-1 text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            >
                                {openAs.label}
                                <ArrowRight aria-hidden className="size-icon-xs" />
                            </Link>
                        ) : null}
                    </span>
                ) : null}
                {exportError !== null ? <p role="alert" className="w-full text-[0.6875rem] text-state-danger">{exportError}</p> : null}
            </div>
        </aside>
    );
}
