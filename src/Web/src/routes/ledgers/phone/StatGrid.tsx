import { FIELD_LABEL_CLASS, PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import type { SummaryCell } from '../reports/SummaryStrip';

/** A caption as the desktop's figures print it (small capitals, muted), at the phone's 13px. */
const LABEL_CLASS = cn(FIELD_LABEL_CLASS, PHONE_FIELD_TEXT.label);

/** One figure of the grid: the desktop strip's `SummaryCell`, and whether its figure is bold. */
export interface StatGridCell extends SummaryCell {
    /** The figure in semibold, as the portfolio bar prints its Total. */
    readonly strong?: boolean;
}

/**
 * The phone's stat grid: captions over figures in two columns, the way the desktop's one-row
 * strips (`SummaryStrip`: a report's summary, the loan's figures) and a security's hero
 * state the same figures. It takes the strip's own model (`SummaryCell`: the caption, the
 * figure as the report formats it, a word after it, a line under it), so a figure is
 * formatted once and a phone cannot print it another way.
 *
 * Two equal columns, filled across; an odd last cell sits alone in the first column. A
 * cell's `weight` is the strip's share of a single row and has no meaning here, so it is
 * not read. A long figure wraps inside its column (`min-w-0`); nothing is cut.
 *
 * Unframed (the default) it is the portfolio bar's grid: it sits on the surface around it and
 * the figures are regular weight unless a cell is `strong`. `framed` is a report's or a
 * security's: its own bordered box, every figure semibold as the desktop strip's are.
 * `label` names the figures as a group for a screen reader ("Summary of the range"); the
 * portfolio bar, which sits under its own heading, gives none.
 */
export function StatGrid({
    cells,
    label,
    framed = false,
}: {
    cells: readonly StatGridCell[];
    label?: string;
    framed?: boolean;
}) {
    return (
        <div
            role={label !== undefined ? 'group' : undefined}
            aria-label={label}
            className={cn(
                'grid grid-cols-2 gap-x-4',
                framed ? 'gap-y-4 rounded border border-border bg-surface p-4' : 'gap-y-2 py-2',
            )}
        >
            {cells.map((cell) => (
                <div key={cell.label} className="flex min-w-0 flex-col">
                    <span className={LABEL_CLASS}>{cell.label}</span>
                    <span
                        className={cn(
                            'font-mono text-base tabular-nums text-text',
                            (framed || cell.strong === true) && 'font-semibold',
                        )}
                    >
                        {cell.value}
                        {cell.suffix !== undefined ? (
                            <span className="font-sans text-sm font-normal text-text-muted"> {cell.suffix}</span>
                        ) : null}
                    </span>
                    {cell.note !== undefined ? (
                        <span className="text-[0.8125rem] leading-[1.4] text-text-muted">{cell.note}</span>
                    ) : null}
                </div>
            ))}
        </div>
    );
}
