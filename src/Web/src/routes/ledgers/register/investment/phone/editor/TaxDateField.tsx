import { useId } from 'react';

import { useFieldText } from '@/components/ui/fieldSize';
import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

import { DateField } from '../../../../components/DateField';

/**
 * The phone editors' "Tax date (optional)" block, shared by the investment and bank sheets:
 * the date field, "Blank = same as posted" under it while it is empty, and a Clear button
 * once it holds a date.
 *
 * Clear is its own control because a date input cannot be emptied by hand on every phone: the
 * way back to "not entered" is this button. It writes the empty string, which a host's
 * `setTransactedAt` reads as "not entered" (null is not stored for a default: store entered,
 * derive implied).
 *
 * A stored tax date the person has not seen is never cleared by this block: it only writes
 * what the person types or clears, and the host's model decides what an untouched field sends.
 */
export function TaxDateField({
    value, onChange, pending, label = 'Tax date (optional)',
}: {
    /** `YYYY-MM-DD`, or the empty string for "not entered". */
    value: string;
    onChange: (next: string) => void;
    /** The save is in flight: the field and Clear keep focus and refuse to act (pending.ts). */
    pending: boolean;
    label?: string;
}) {
    const id = useId();
    const text = useFieldText();
    const pendingProps = usePendingButtonProps();
    return (
        <div className="flex flex-col gap-1">
            <div className="relative">
                <DateField
                    id={id}
                    label={label}
                    value={value}
                    onChange={onChange}
                    pending={pending}
                    hint="Blank = same as posted"
                />
                {value !== '' ? (
                    <button
                        type="button"
                        aria-label="Clear tax date"
                        {...pendingProps(pending, () => onChange(''))}
                        className={cn(
                            'absolute bottom-0 right-10 flex h-control-48px items-center px-3',
                            'text-base font-semibold text-accent',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                            'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                        )}
                    >
                        Clear
                    </button>
                ) : null}
            </div>
            {value === '' ? (
                <span className={cn('text-[0.625rem] leading-tight text-text-subtle', text.note)}>
                    Blank = same as posted
                </span>
            ) : null}
        </div>
    );
}
