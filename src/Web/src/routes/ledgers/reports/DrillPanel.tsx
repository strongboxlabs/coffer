import { useLayoutEffect, useRef } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, Download, X } from 'lucide-react';

import { errorMessage } from '@/lib/errorMessage';
import type { AccountSummary } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { dismissOnEscape, useDismissOnPageEscape } from '@/components/ui/popoverDismissal';
import type { ReportResult, ReportSpec } from '@/types/report';

import { NoRate } from '../home/Money';
import { ListError } from '../structure/StructureStates';
import type { DrillTarget } from './reportDrill';
import type { SpecNames } from './reportFilters';
import { LineAmount, LineCategory, LineDate, LinePayee } from './ReportLineCells';
import type { ReportSearch } from './reportSpec';
import { useDrillLines } from './useDrillLines';

const TH = 'sticky top-0 z-10 border-b border-border bg-surface-header px-1.5 py-1.5 text-left text-[0.625rem] font-semibold uppercase tracking-wider text-text-subtle';

/**
 * The transactions behind one figure, in a panel at the right of the report, over
 * the table (ADR-0117 D1). The report stays in view to its left, and
 * clicking another figure replaces what the panel lists.
 *
 * THE PANEL'S FIGURE IS THE SERVER'S. The lines are read with the request that drew
 * the figure, and the server returns their total computed by the same code that
 * computed the cell, so it is the cell's figure, never a sum the browser made
 * (ADR-0109 D8). Until it arrives the panel shows the cell's own figure.
 *
 * One row per posting that makes up the figure, a split's postings each on its own
 * row with a Split mark, in the report's sign (an expense is positive under
 * Expenses). A line in another currency shows its own amount and, under it, what the
 * report counted. A hundred lines at a time.
 *
 * A Tag report's Total and Other count a transaction once for each tag it carries,
 * so they list it once under each, every line naming its tag, and the count is of
 * lines (countsPerTag).
 *
 * Esc closes it, from the panel or from the page, and focus goes back to the figure
 * that opened it.
 */
export function DrillPanel({
    ledgerId, request, target, result, reportName, names, accounts, back, onClose,
}: {
    ledgerId: string;
    /** The request that drew the figure: a chart's cut is what Other means, a table's roll-up what a parent's figure holds. */
    request: ReportSpec;
    target: DrillTarget;
    /** The report the figure is on: its window, and the compared one's. */
    result: ReportResult;
    /** What the report is called, for the file's name. */
    reportName: string;
    names: SpecNames;
    /** Every account and category, closed ones included; undefined until read. */
    accounts: readonly AccountSummary[] | undefined;
    /** The report's own search, for the Transactions report's "Back to". */
    back: ReportSearch;
    onClose: () => void;
}) {
    const {
        drillKey, linesQuery, first, lines, countedIn, paths, ownNames, systemIds, title, filtersLine, perTag,
        figure: figureOf, status, shown, openAs, exporting, exportError, exportCsv,
    } = useDrillLines({ ledgerId, request, target, result, names, accounts, back, reportName });
    const figure = figureOf.kind === 'withheld' ? <NoRate missing={figureOf.missing} /> : figureOf.text;

    useDismissOnPageEscape(true, onClose);

    // Focus goes back to the figure that opened the panel when the panel goes with
    // focus in it (its ✕ goes with it), or with focus nowhere. Read as each figure
    // opens: the one clicked last is the one to go back to. Whether focus is in the
    // panel is followed as it moves, since the panel is still on the page when its
    // cleanup runs: a control outside that took focus (a change to the report that
    // closed the panel) keeps it.
    const opener = useRef<HTMLElement | SVGElement | null>(null);
    const focusInside = useRef(false);
    useLayoutEffect(() => {
        const active = document.activeElement;
        if ((active instanceof HTMLElement || active instanceof SVGElement) && active !== document.body) {
            opener.current = active;
        }
    }, [drillKey]);
    useLayoutEffect(() => {
        const returnTo = opener;
        const inside = focusInside;
        return () => {
            const holder = document.activeElement;
            if (!inside.current && holder !== null && holder !== document.body) return;
            if (returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true });
        };
    }, []);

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
                        {filtersLine !== '' ? <p className="text-xs text-text-muted">{filtersLine}</p> : null}
                    </div>
                    <span data-print="hide">
                        <IconButton aria-label="Close transactions" onClick={onClose}>
                            <X aria-hidden className="size-icon-sm" />
                        </IconButton>
                    </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-2.5">
                    <span className="font-mono text-xl font-semibold tabular-nums text-text">{figure}</span>
                    {/* Said as the lines arrive, and again when another figure replaces them. */}
                    <span role="status" className="text-xs text-text-muted">
                        {status}
                    </span>
                </div>
                {perTag ? (
                    <p className="mt-1 text-[0.6875rem] leading-[1.4] text-text-muted">
                        A transaction with several tags is listed once under each, as this figure counts it.
                    </p>
                ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
                {linesQuery.isError ? (
                    <div className="p-4">
                        <ListError
                            message={errorMessage(linesQuery.error, 'Could not load these transactions.')}
                            onRetry={() => void linesQuery.refetch()}
                        />
                    </div>
                ) : first === undefined ? null : lines.length === 0 ? (
                    <p className="p-4 text-xs text-text-muted">No transactions make up this figure.</p>
                ) : (
                    <table className="w-full table-fixed text-xs">
                        <colgroup>
                            <col className="w-fixed-96px" />
                            <col className="w-fixed-80px" />
                            <col />
                            <col className="w-fixed-96px" />
                            <col className="w-fixed-96px" />
                        </colgroup>
                        <thead>
                            <tr>
                                <th scope="col" className={`${TH} pl-4`}>Date</th>
                                <th scope="col" className={TH}>Account</th>
                                <th scope="col" className={TH}>Payee</th>
                                <th scope="col" className={TH}>Category</th>
                                <th scope="col" className={`${TH} pr-4 text-right`}>Amount</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                            {lines.map((line) => (
                                // A transaction a figure counts under two tags is two lines of one leg.
                                <tr key={`${line.legId}:${line.countedTag?.id ?? ''}`} className="align-top">
                                    <td className="py-2 pr-1.5 pl-4 text-text-muted"><LineDate line={line} /></td>
                                    <td className="truncate px-1.5 py-2 text-text" title={line.accountName}>{line.accountName}</td>
                                    <td className="min-w-0 px-1.5 py-2"><LinePayee ledgerId={ledgerId} line={line} /></td>
                                    <td className="min-w-0 px-1.5 py-2">
                                        <LineCategory line={line} paths={paths} names={ownNames} systemIds={systemIds} />
                                        {line.countedTag ? (
                                            <span className="mt-0.5 block truncate text-[0.6875rem] text-text-muted" title={line.countedTag.name}>
                                                Counted under {line.countedTag.name}
                                            </span>
                                        ) : null}
                                    </td>
                                    <td className="py-2 pr-4 pl-1.5 text-right tabular-nums text-text">
                                        <LineAmount line={line} countedIn={countedIn} taxDates={request.dateBasis === 'Tax'} />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-2.5 text-xs text-text-muted">
                <span className="mr-auto">{shown}</span>
                <span data-print="hide" className="flex flex-wrap items-center gap-2">
                    {linesQuery.hasNextPage ? (
                        <Button
                            size="xs"
                            variant="secondary"
                            pending={linesQuery.isFetchingNextPage}
                            pendingLabel="Loading…"
                            onClick={() => void linesQuery.fetchNextPage()}
                        >
                            Load more
                        </Button>
                    ) : null}
                    <Button size="xs" variant="secondary" pending={exporting} onClick={() => void exportCsv()}>
                        <Download aria-hidden className="size-icon-sm" />
                        Export CSV
                    </Button>
                    {openAs !== null ? (
                        <Link
                            to="/ledgers/$ledgerId/reports/view"
                            params={{ ledgerId }}
                            search={openAs}
                            className="inline-flex items-center gap-1 rounded-sm px-1 text-xs font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                            Open as Transactions report
                            <ArrowRight aria-hidden className="size-icon-xs" />
                        </Link>
                    ) : null}
                </span>
                {exportError !== null ? <p role="alert" className="w-full text-[0.6875rem] text-state-danger">{exportError}</p> : null}
            </div>
        </aside>
    );
}
