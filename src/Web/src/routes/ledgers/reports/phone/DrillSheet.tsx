import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';
import type { AccountSummary } from '@/lib/types';
import type { ReportResult, ReportSpec } from '@/types/report';

import { NoRate } from '../../home/Money';
import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { ListError } from '../../structure/StructureStates';
import type { DrillTarget } from '../reportDrill';
import type { SpecNames } from '../reportFilters';
import type { ReportSearch } from '../reportSpec';
import { useDrillLines } from '../useDrillLines';
import { DrillSheetFooter } from './DrillSheetFooter';
import { ReportLineCard } from './ReportLineCard';

/**
 * The transactions behind one figure of a report, in a tall partial sheet (ADR-0135; the desktop's
 * `DrillPanel` over the same `useDrillLines`): the grab bar, the figure's name and period as the title, the
 * figure as the server states it with the count, the filters in words, then one card per posting that
 * makes up the figure (`ReportLineCard`), a hundred at a time (Load more), and the footer's Export CSV and
 * "Open as Transactions report".
 *
 * THE FIGURE IS THE SERVER'S, as the desktop panel's is: the lines are read with the request that drew the
 * figure and the server returns their total, so it is the cell's figure and never a sum made here
 * (ADR-0109 D8). Until it arrives the cell's own figure is shown.
 *
 * A change to the request closes the sheet: the open figure belongs to the request that drew it (the view
 * holds it as `useAggregationReport` does), so the sheet is simply not drawn for another request.
 * A payee opens the account's register with the row focused, leaving the sheet through its history entry
 * (`useLeaveSheets`).
 */
export function DrillSheet({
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
        linesQuery, first, lines, countedIn, paths, ownNames, systemIds, title, filtersLine, perTag,
        figure: figureOf, status, shown, openAs, exporting, exportError, exportCsv,
    } = useDrillLines({ ledgerId, request, target, result, names, accounts, back, reportName });
    const figure = figureOf.kind === 'withheld' ? <NoRate missing={figureOf.missing} /> : figureOf.text;
    const note = cn('text-text-muted', PHONE_FIELD_TEXT.note);

    return (
        <PhoneSheet
            tall
            title={title}
            onClose={onClose}
            footer={(
                <DrillSheetFooter
                    count={shown ?? undefined}
                    more={linesQuery.hasNextPage
                        ? { pending: linesQuery.isFetchingNextPage, onLoad: () => void linesQuery.fetchNextPage() }
                        : undefined}
                    exportCsv={{ pending: exporting, onExport: () => void exportCsv() }}
                    failure={exportError}
                    openAs={openAs === null ? undefined : { ledgerId, label: 'Open as Transactions report', search: openAs }}
                />
            )}
        >
            <div className="border-b border-border px-4 py-3">
                <div className="flex items-baseline gap-2.5">
                    <span className="font-mono text-xl font-semibold tabular-nums text-text">{figure}</span>
                    {/* Said as the lines arrive. */}
                    <span role="status" className={note}>{status}</span>
                </div>
                {filtersLine !== '' ? <p className={cn('mt-1', note)}>{filtersLine}</p> : null}
                {perTag ? (
                    <p className={cn('mt-1', note)}>
                        A transaction with several tags is listed once under each, as this figure counts it.
                    </p>
                ) : null}
            </div>
            {linesQuery.isError ? (
                <div className="p-4">
                    <ListError
                        message={errorMessage(linesQuery.error, 'Could not load these transactions.')}
                        onRetry={() => void linesQuery.refetch()}
                    />
                </div>
            ) : first === undefined ? null : lines.length === 0 ? (
                <p className={cn('p-4', note)}>No transactions make up this figure.</p>
            ) : (
                <ul aria-label={title}>
                    {lines.map((line) => (
                        // A transaction a figure counts under two tags is two lines of one leg.
                        <ReportLineCard
                            key={`${line.legId}:${line.countedTag?.id ?? ''}`}
                            ledgerId={ledgerId}
                            line={line}
                            countedIn={countedIn}
                            taxDates={request.dateBasis === 'Tax'}
                            paths={paths}
                            names={ownNames}
                            systemIds={systemIds}
                            drill
                            inSheet
                        />
                    ))}
                </ul>
            )}
        </PhoneSheet>
    );
}
