import type { ReactNode } from 'react';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/errorMessage';

import { PhoneSheet } from '../../register/investment/phone/PhoneSheet';
import { useCsvExport } from '../useCsvExport';
import { DRILL_TEXT } from './drillCardText';
import { DrillFigures, type DrillLineCell } from './DrillLineCard';
import { DrillSheetFooter } from './DrillSheetFooter';

/**
 * The frame of the sheet an investment report's figure opens (ADR-0135; the desktop's side panel,
 * `ReportSidePanel`, for lots, holdings, sales and income lines): a partial sheet as high as its cards (the body scrolls inside it past the room the page's title bar leaves) with a grab bar, the
 * panel's title and the line under it, the cards the view hands it, and a footer with the count and Export
 * CSV. These panels read their own drill, not report lines, so they are no report of their own to open:
 * the footer has no "Open as Transactions report", as the desktop's panels have none.
 *
 * The footer is the report drill sheets' own (`DrillSheetFooter`) without its report link: the count with Load more
 * beside it, and a full-width Export CSV. The export is the panel's own (`exportCsv`: built in the browser or
 * fetched, saved under its name); a failure is said above the footer until the next press, as the panel says it.
 */
export function InvestmentDrillSheet({ title, subtitle, onClose, count, more, exportCsv, children }: {
    /** The sheet's heading and its name: "Fund A · lots on 2026-12-25". */
    title: string;
    /** The line under the title, where the rows have one: the holding's share count and its value, in the sheet's currency. */
    subtitle?: ReactNode;
    onClose: () => void;
    /** The footer's count: "Showing all 3", "Showing 100 of 316". */
    count?: ReactNode;
    /** Load more, beside the count, while there are more rows to read. */
    more?: { pending: boolean; onLoad: () => void };
    /** The rows as CSV: built in the browser (a string) or fetched (a Blob), saved under `fileName`. */
    exportCsv?: {
        fileName: string;
        build: () => Promise<string | Blob> | string | Blob;
        /** What a failure says when the error has no message of its own. */
        failure?: string;
    };
    children: ReactNode;
}) {
    // The failure stays until the next press: the rows change under it with no question to follow.
    const exporter = useCsvExport();
    const runExport = () => {
        if (exportCsv === undefined) return;
        void exporter.run(exportCsv.failure ?? 'Could not export these rows.', async () => ({
            content: await exportCsv.build(),
            fileName: exportCsv.fileName,
        }));
    };

    return (
        <PhoneSheet
            partial
            ariaLabel={title}
            header={(
                <div className="min-w-0 py-1">
                    <h2 className="text-[1.0625rem] font-semibold leading-[1.4] text-text">{title}</h2>
                    {subtitle !== undefined ? <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>{subtitle}</p> : null}
                </div>
            )}
            onClose={onClose}
            footer={(
                <DrillSheetFooter
                    count={count}
                    more={more}
                    exportCsv={exportCsv === undefined ? undefined : { pending: exporter.busy, onExport: runExport }}
                    failure={exporter.failure}
                />
            )}
        >
            <div className="flex flex-col gap-3 p-4">{children}</div>
        </PhoneSheet>
    );
}

/**
 * One row of a drill's rows as a card: a heading line (the lot's acquired date and term, the holding's
 * name), the note under it, then the figures as a two-column grid. A card's lines are 15px (`DRILL_TEXT`);
 * the Total card's figures are semibold.
 */
export function DrillCard({ heading, aside, cells, total = false, footnote }: {
    heading: ReactNode;
    /** At the right of the heading: a lot's term. */
    aside?: ReactNode;
    cells: readonly DrillLineCell[];
    /** The Total card: the panel's own total row, on the muted ground. */
    total?: boolean;
    /** A line under the figures: a sale's lots. */
    footnote?: ReactNode;
}) {
    return (
        <div className={cn('rounded border border-border p-3', total ? 'bg-surface-muted' : 'bg-surface')}>
            <div className="flex items-baseline justify-between gap-2">
                <div className={cn('min-w-0 text-text', DRILL_TEXT, total && 'font-semibold')}>{heading}</div>
                {aside !== undefined ? <div className={cn('shrink-0 text-text-muted', PHONE_FIELD_TEXT.note)}>{aside}</div> : null}
            </div>
            <DrillFigures cells={cells} columns="two" strong={total} />
            {footnote !== undefined ? <p className={cn('mt-1 text-text-subtle', PHONE_FIELD_TEXT.note)}>{footnote}</p> : null}
        </div>
    );
}

/** A drill's read states: the failure in the panel's own words, or the wait. */
export function DrillState({ failed, error, fallback, waiting }: {
    failed: boolean;
    error: unknown;
    fallback: string;
    waiting: string;
}) {
    return failed
        ? <p role="alert" className="text-sm text-state-danger">{errorMessage(error, fallback)}</p>
        : <p className="text-sm text-text-muted">{waiting}</p>;
}
