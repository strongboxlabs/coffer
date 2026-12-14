import type { RegisterWindowPosition } from '@/lib/useWindowedRegister';

/**
 * Where the loaded window sits in the whole register, for the sorts the date rail
 * cannot index (FU-026). The native scrollbar's thumb only reflects the loaded
 * window, which resizes and moves as pages load and evict, so this says the true
 * place instead: a slim marker in the gutter at the window's span of the whole
 * result, and a readout "first to last of total", all in entries as the server
 * counts them.
 *
 * An indicator only: it takes no pointer events and cannot seek, and it does not
 * stand in for the scrollbar, which keeps working inside the window. The marker is
 * decoration; the readout is plain text, with no row index or count claimed
 * for the grid (which stays `aria-rowcount={-1}`).
 */
export interface RegisterPositionIndicatorProps {
    position: RegisterWindowPosition | null;
}

/** The marker never gets thinner than this share of the gutter, so a window that is
 *  a sliver of a long register is still visible. */
const MIN_MARKER_PERCENT = 1.5;

export function RegisterPositionIndicator({ position }: RegisterPositionIndicatorProps) {
    if (position === null) return null;
    const { first, last, total } = position;
    const span = Math.min(100, Math.max(MIN_MARKER_PERCENT, ((last - first + 1) / total) * 100));
    const top = Math.min(100 - span, ((first - 1) / total) * 100);
    return (
        <>
            <div
                aria-hidden
                data-testid="register-position-marker"
                className="pointer-events-none absolute top-0 right-0 bottom-0 w-fixed-8px"
            >
                <div className="absolute right-0 top-1 bottom-1 w-fixed-2px bg-text-muted/30" />
                <div
                    className="absolute right-0 w-fixed-6px rounded-full bg-accent"
                    style={{ top: `${top}%`, height: `${span}%` }}
                />
            </div>
            <p
                data-testid="register-position-readout"
                className="pointer-events-none absolute right-3 bottom-2 whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 text-[0.6875rem] font-medium tabular-nums text-text-muted shadow-md"
            >
                {`${first.toLocaleString()} to ${last.toLocaleString()} of ${total.toLocaleString()}`}
            </p>
        </>
    );
}
