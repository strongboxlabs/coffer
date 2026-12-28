import type { SelectionPart } from './returnsSelection';

/**
 * What a line chart's selected period end says (ADR-0135), in a bordered 13px box between the plot and its key:
 * the parts in order, the figures (the date, a line's value) in bold mono and the names plain. A polite live
 * region, so a screen reader hears the selection change.
 */
export function SelectionBox({ parts }: { parts: readonly SelectionPart[] }) {
    return (
        <p aria-live="polite" className="rounded border border-border bg-surface-muted p-3 text-[0.8125rem] leading-[1.4] text-text">
            {parts.map((part, i) => (part.figure
                ? <span key={i} className="font-mono font-semibold tabular-nums">{part.text}</span>
                : part.text))}
        </p>
    );
}
