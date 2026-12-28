import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

/**
 * The key that shows a figure's sign and flips it (the keypad has no minus; the input holds
 * the figure's size alone: `useSignedFigure` for a number, `signedTextFigure` for an amount's
 * text): 52px wide, the height of the field it sits in.
 */
export function SignKey({
    label, negative, onFlip, pending, invalid,
}: {
    /** The field it belongs to: "Shares" or "Amount". Its words name the key to assistive
     *  technology ("Amount sign: negative"), so two keys on one screen carry different
     *  labels (a split line's sheet says "Amount"; the header's is a sum with no key). */
    label: string;
    negative: boolean;
    onFlip: () => void;
    pending: boolean;
    invalid: boolean;
}) {
    const pendingProps = usePendingButtonProps();
    return (
        <button
            type="button"
            aria-label={`${label} sign: ${negative ? 'negative' : 'positive'}`}
            {...pendingProps(pending, onFlip)}
            className={cn(
                'flex w-fixed-52px flex-none items-center justify-center rounded-l border border-r-0 bg-surface-muted',
                'text-[1.375rem] font-semibold text-text',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                invalid ? 'border-state-danger' : 'border-border',
            )}
        >
            <span aria-hidden>{negative ? '−' : '+'}</span>
        </button>
    );
}
