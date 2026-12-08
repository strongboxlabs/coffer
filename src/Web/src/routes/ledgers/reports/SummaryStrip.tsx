import type { ReactNode } from 'react';

/** One figure of the strip: its caption, the figure, a word after it, and a note under it. */
export interface SummaryCell {
    readonly label: string;
    /** The figure, as the report formats it: the server's, never one the browser made (ADR-0109 D8). */
    readonly value: ReactNode;
    /** Said after the figure, smaller: "a year", "on 2026-12-01". */
    readonly suffix?: ReactNode;
    /** A line under the figure: "on 2023-11-28", "in … · out …". */
    readonly note?: ReactNode;
    /** The cell's share of the strip's width (1 when absent). */
    readonly weight?: number;
}

/**
 * The figures a report states above its chart or table (Returns' range, ADR-0118 D10;
 * the loan's balance, next payment, payments left, payoff date and interest to pay,
 * ADR-0118 D11): one bordered row of cells, each a caption over its figure.
 *
 * A description list, so each figure is read with its caption. The cells keep the
 * proportions they are given (`weight`), so a cell with a longer figure has the room it needs
 * and the row does not reflow as the figures change.
 */
export function SummaryStrip({ label, cells }: {
    /** What the strip is, for a screen reader: "Summary of the range". */
    label: string;
    cells: readonly SummaryCell[];
}) {
    return (
        <div role="group" aria-label={label} className="rounded border border-border bg-surface">
            <dl
                className="grid"
                style={{ gridTemplateColumns: cells.map((c) => `${c.weight ?? 1}fr`).join(' ') }}
            >
                {cells.map((cell, i) => (
                    <div
                        key={cell.label}
                        className={`flex min-w-0 flex-col gap-0.5 px-3 py-2${i > 0 ? ' border-l border-border' : ''}`}
                    >
                        <dt className="text-[0.625rem] font-semibold uppercase leading-[1.5] tracking-wider text-text-muted">
                            {cell.label}
                        </dt>
                        <dd className="flex min-w-0 flex-col gap-0.5">
                            <span className="leading-[1.375rem]">
                                <span className="font-mono text-[0.9375rem] font-semibold tabular-nums text-text">{cell.value}</span>
                                {cell.suffix !== undefined ? (
                                    <span className="text-xs text-text-muted"> {cell.suffix}</span>
                                ) : null}
                            </span>
                            {cell.note !== undefined ? (
                                <span className="text-[0.6875rem] leading-[1.4] text-text-muted">{cell.note}</span>
                            ) : null}
                        </dd>
                    </div>
                ))}
            </dl>
        </div>
    );
}
