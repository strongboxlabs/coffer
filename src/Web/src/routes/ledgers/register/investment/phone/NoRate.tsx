import { NO_RATE_LABEL, rateUnavailableTitle } from '@/lib/conversion';
import { cn } from '@/lib/cn';
import type { RateUnavailable } from '@/lib/types';

import { PhoneSheet } from './PhoneSheet';

/**
 * A figure that needs a rate the ledger lacks, as the phone draws it: the app's "no rate"
 * words, dotted underlined, in a 44px target that opens the sheet naming the missing pair
 * and day (what the desktop keeps in a tooltip, which a phone has no hover for). The
 * button grows its box with negative margins, so the line it sits in keeps its height.
 */
export function NoRateButton({
    missing,
    onOpen,
    className,
}: {
    missing: readonly RateUnavailable[];
    onOpen: (missing: readonly RateUnavailable[]) => void;
    className?: string;
}) {
    return (
        <button
            type="button"
            onClick={() => onOpen(missing)}
            className={cn(
                'pointer-events-auto -my-3 inline-flex min-h-control-44px items-center font-mono tabular-nums',
                'text-text-subtle underline decoration-dotted underline-offset-4',
                className,
            )}
        >
            {NO_RATE_LABEL}
        </button>
    );
}

/** The sheet a "no rate" figure opens: the missing pair and its earliest day, in a sentence. */
export function NoRateSheet({
    missing,
    onClose,
}: {
    missing: readonly RateUnavailable[];
    onClose: () => void;
}) {
    return (
        <PhoneSheet title="No rate" onClose={onClose}>
            <p className="min-h-fixed-64px px-4 py-4 text-base text-text">
                {rateUnavailableTitle(missing)}
            </p>
        </PhoneSheet>
    );
}
