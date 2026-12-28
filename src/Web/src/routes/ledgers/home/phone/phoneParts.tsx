import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { PendingLabel } from '@/components/ui/PendingLabel';
import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

// Small pieces the phone Overview's widgets share: the desktop's accent text action
// ("Post or skip…", "Sync now", "Retry"), drawn at a 44px target (ADR-0134 divergence 3).

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * The class of a text link that is a 44px target: the desktop's link look (accent, medium, 12px)
 * in a box a thumb can hit. For a router `Link` or an anchor.
 */
export const PHONE_TEXT_LINK = 'inline-flex min-h-control-44px items-center rounded px-1 text-xs font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent';

/**
 * A row-wide link: the whole row is the target and is at least 44px tall, text at the row's
 * own size. The home lists whose rows are links (Recent transactions, Accounts) draw it.
 */
export const PHONE_ROW_LINK = 'flex min-h-control-44px items-center gap-3 px-4 py-1 text-sm hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent';

interface PhoneTextButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> {
    /** A request this button waits on is in flight: it keeps focus and refuses to act (pending.ts). */
    pending?: boolean;
    /** What it reads while `pending`. */
    pendingLabel?: ReactNode;
    /** The text size: the desktop's 12px (`xs`, the default) or the phone's 13px note size
     *  (`note`, for a page's links, which `PHONE_FIELD_TEXT.note` sizes the notes beside). */
    textSize?: 'xs' | 'note';
}

/**
 * The desktop's text action button at a 44px target: accent text, underlined on hover, at least
 * 44px tall and wide. A raw button over `usePendingButtonProps`, as `Button` is, because `Button`
 * refuses a link look at any size but its 28px `xs`.
 */
export const PhoneTextButton = forwardRef<HTMLButtonElement, PhoneTextButtonProps>(function PhoneTextButton(
    { className, type, pending, pendingLabel, textSize = 'xs', onClick, children, ...props },
    ref,
) {
    const pendingProps = usePendingButtonProps();
    return (
        <button
            ref={ref}
            type={type ?? 'button'}
            className={cn(
                'inline-flex min-h-control-44px min-w-control-44px items-center justify-center whitespace-nowrap rounded px-1',
                textSize === 'note' ? 'text-[0.8125rem]' : 'text-xs',
                'font-medium text-accent hover:underline underline-offset-2',
                'aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:no-underline',
                FOCUS,
                className,
            )}
            {...props}
            {...pendingProps(pending, onClick)}
        >
            {pendingLabel === undefined
                ? children
                : <PendingLabel pending={pending === true} label={children} pendingLabel={pendingLabel} />}
        </button>
    );
});
