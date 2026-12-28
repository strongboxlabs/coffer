import { Pin, PinOff } from 'lucide-react';

import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

/**
 * The pin toggle's 44px drawing for a phone (ADR-0135): the report pin button of a card, as a button of
 * its own because `IconButton`'s size is its own and cannot be overridden by a class. It is the desktop
 * toggle's look and words over the same pending mechanism (pending.ts): a press while its request is in
 * flight is refused, and focus stays. What it asks and sends is `ReportPinToggle`'s, which draws it.
 */
export function PhonePinButton({ pinned, name, busy, onPress }: {
    pinned: boolean;
    /** The report's name, which the label says. */
    name: string;
    /** A request this button waits on is in flight. */
    busy: boolean;
    onPress: () => void;
}) {
    const pendingProps = usePendingButtonProps();
    return (
        <button
            type="button"
            aria-label={pinned ? `Unpin ${name}` : `Pin ${name} to sidebar`}
            aria-pressed={pinned}
            className={cn(
                'inline-flex size-control-44px shrink-0 items-center justify-center rounded',
                pinned ? 'text-accent' : 'text-text-muted',
                'hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                'aria-disabled:cursor-default aria-disabled:opacity-50',
            )}
            {...pendingProps(busy, onPress)}
        >
            {pinned
                ? <PinOff aria-hidden className="size-icon-sm" />
                : <Pin aria-hidden className="size-icon-sm" />}
        </button>
    );
}
