import type { RegisterWindowPosition } from '@/lib/useWindowedRegister';

/**
 * Where the loaded window sits in the whole register, for the sorts the date rail
 * cannot index (ADR-0124). The native scrollbar's thumb only reflects the loaded
 * window, which resizes and moves as pages load and evict, so this says the true
 * place instead: a readout "first to last of total", in entries as the server
 * counts them.
 *
 * It is text only, with nothing drawn at the list's edge: a bar there sits beside the
 * native scrollbar and reads as a second scrollbar whose thumb disagrees with the
 * first. It takes no pointer events, cannot seek, and claims no row index or count
 * for the grid (which stays `aria-rowcount={-1}`).
 */
export interface RegisterPositionIndicatorProps {
    position: RegisterWindowPosition | null;
    /** `phone` draws the readout in the bottom-left corner (the floating button is at the
     *  right) and at the phone's smallest text size. */
    variant?: 'desktop' | 'phone';
}

export function RegisterPositionIndicator({ position, variant = 'desktop' }: RegisterPositionIndicatorProps) {
    if (position === null) return null;
    const { first, last, total } = position;
    return (
        <p
            data-testid="register-position-readout"
            className={
                'pointer-events-none absolute whitespace-nowrap rounded border border-border bg-surface px-1.5 py-0.5 font-medium tabular-nums text-text-muted shadow-md '
                + (variant === 'phone'
                    ? 'bottom-3 left-4 text-[0.8125rem]'
                    : 'bottom-2 right-3 text-[0.6875rem]')
            }
        >
            {`${first.toLocaleString()} to ${last.toLocaleString()} of ${total.toLocaleString()}`}
        </p>
    );
}
