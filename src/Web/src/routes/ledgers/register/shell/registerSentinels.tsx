import type { ReactNode } from 'react';
import type { Components } from 'react-virtuoso';

// Shared Virtuoso timeline sentinels (ADR-0030 reuse). The
// `─── Newest transaction ───` / `─── Oldest transaction · DATE ───`
// edge markers — honest cues for "yes, this really is the end" so the
// user isn't second-guessing whether the scrollbar means "absolute
// end" or "edge of the loaded window." One builder means both registers render the
// identical sentinels off the same `atTimelineHead`/`atTimelineTail`
// flags from `useRegisterController`.

export const SENTINEL_CLASS =
    'border-y border-border/40 bg-surface-muted/30 py-2 text-center text-[0.625rem] uppercase tracking-wider text-text-subtle';

/** A sentinel's words between its box-drawing rules: `─── Newest transaction ───`. */
export const sentinelMarker = (text: string): string => `─── ${text} ───`;

/** Draws one sentinel from its words (`Newest transaction`, `Oldest transaction · <date>`). */
export type SentinelRenderer = (text: string) => ReactNode;

/** The desktop's: small caps between box-drawing rules. The default. */
const desktopSentinel: SentinelRenderer = (text) => (
    <div role="presentation" className={SENTINEL_CLASS}>
        {sentinelMarker(text)}
    </div>
);

export interface TimelineSentinelArgs {
    /** True when the window covers the absolute timeline head. */
    atTimelineHead: boolean;
    /** True when the window covers the absolute timeline tail. */
    atTimelineTail: boolean;
    /** Optional date label appended to the oldest sentinel (the tail
     *  entry's posted date) so the user has a date anchor at the end.
     *  Null omits the ` · DATE` suffix. */
    oldestLabel: string | null;
    /** How a sentinel is drawn; the desktop's style when omitted. */
    renderSentinel?: SentinelRenderer;
    /** A node that ends the list, after the oldest sentinel when the tail is reached and alone
     *  when it is not: the room a floating control (the phone's New transaction pill) needs so
     *  the last row and its marker can scroll clear of it. None when omitted. Keep it a stable
     *  element (a module constant), or the list re-mounts its foot. */
    endSpacer?: ReactNode;
}

/**
 * Build the `{ Header, Footer }` object for Virtuoso's `components`
 * prop. Header renders the "Newest transaction" sentinel only when
 * `atTimelineHead`; Footer renders the "Oldest transaction" sentinel
 * only when `atTimelineTail`. Returns `undefined` for an edge that
 * isn't reached (Virtuoso treats an undefined Header/Footer as none).
 *
 * Callers memoize the result on the three args so Virtuoso doesn't
 * re-mount the Header/Footer on every parent render.
 */
export function buildTimelineSentinels<TData>({
    atTimelineHead,
    atTimelineTail,
    oldestLabel,
    renderSentinel = desktopSentinel,
    endSpacer,
}: TimelineSentinelArgs): Pick<Components<TData>, 'Header' | 'Footer'> {
    const hasSpacer = endSpacer !== undefined && endSpacer !== null;
    return {
        Header: atTimelineHead ? () => renderSentinel('Newest transaction') : undefined,
        Footer: atTimelineTail || hasSpacer
            ? () => (
                <>
                    {atTimelineTail
                        ? renderSentinel(`Oldest transaction${oldestLabel ? ` · ${oldestLabel}` : ''}`)
                        : null}
                    {endSpacer}
                </>
            )
            : undefined,
    };
}
