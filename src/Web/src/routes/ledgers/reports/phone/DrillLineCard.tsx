import type { ReactNode } from 'react';

import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { DRILL_LABEL, DRILL_TEXT, drillFigure } from './drillCardText';

/** One figure of a card's row: its caption and what it reads. */
export interface DrillLineCell {
    label: string;
    value: ReactNode;
}

/**
 * A card's figures, each a caption over a mono figure. `two` is two equal columns filled across (a lot's or a
 * holding's four figures as a two-by-two); `fit` is as many columns as fit, none narrower than 104px, so a
 * row of three sits side by side and a narrower phone wraps the third under them. A figure is never cut.
 * `strong` is the Total card's: its figures in semibold.
 */
export function DrillFigures({ cells, columns, strong = false }: {
    cells: readonly DrillLineCell[];
    columns: 'two' | 'fit';
    strong?: boolean;
}) {
    return (
        <div
            className={cn(
                'grid gap-x-3 gap-y-2 pt-2',
                columns === 'two' ? 'grid-cols-2' : 'grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))]',
            )}
        >
            {cells.map((cell) => (
                <div key={cell.label} className="flex min-w-0 flex-col">
                    <span className={DRILL_LABEL}>{cell.label}</span>
                    <span className={drillFigure(strong)}>{cell.value}</span>
                </div>
            ))}
        </div>
    );
}

/**
 * A sale's or a payment's card in an investment drill sheet (ADR-0135): a heading line (the date, with
 * the term or the amount at the right), the security as a line of its own with the brokerage and what
 * else belongs to it under it in the note size, then the figures in one row, and a footnote (a sale's
 * lots). The Total card is the same frame on the muted ground, with no security line.
 *
 * The figures take one row where three of them fit side by side (`DrillFigures`); on a narrower phone the
 * third wraps under them, so a figure is never cut. A card with no figures (the income Total) draws no row,
 * so it is as tall as its heading. Its lines are 15px (`DRILL_TEXT`); a Total card's figures are semibold.
 */
export function DrillLineCard({ heading, aside, title, detail, cells = [], footnote, total = false }: {
    heading: ReactNode;
    /** At the right of the heading: a sale's term, a payment's amount. */
    aside?: ReactNode;
    /** The line under the heading: the security. */
    title?: ReactNode;
    /** The note under the security: the brokerage and shares, or the brokerage and kind. */
    detail?: ReactNode;
    cells?: readonly DrillLineCell[];
    footnote?: ReactNode;
    /** The Total card: the panel's own total row, on the muted ground. */
    total?: boolean;
}) {
    return (
        <div className={cn('rounded border border-border p-3', total ? 'bg-surface-muted' : 'bg-surface')}>
            <div className="flex items-baseline justify-between gap-2">
                <div className={cn('min-w-0 text-text', DRILL_TEXT, total && 'font-semibold')}>{heading}</div>
                {aside !== undefined ? <div className={cn('shrink-0 text-text-muted', PHONE_FIELD_TEXT.note)}>{aside}</div> : null}
            </div>
            {title !== undefined ? <div className={cn('min-w-0 text-text', DRILL_TEXT)}>{title}</div> : null}
            {detail !== undefined ? <div className={cn('min-w-0 text-text-muted', PHONE_FIELD_TEXT.note)}>{detail}</div> : null}
            {cells.length > 0 ? <DrillFigures cells={cells} columns="fit" strong={total} /> : null}
            {footnote !== undefined ? <p className={cn('mt-2 text-text-subtle', PHONE_FIELD_TEXT.note)}>{footnote}</p> : null}
        </div>
    );
}
