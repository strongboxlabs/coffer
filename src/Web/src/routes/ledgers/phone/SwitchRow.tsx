import { useId, type ChangeEventHandler, type ReactNode } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

/**
 * A checkbox setting on a phone: the whole row is the target, at least 44px tall, with the
 * desktop's label and, under it, its hint at 13px. The box is the large one (`boxSize="lg"`, 20px),
 * at the left as every board draws it; `boxAt="end"` puts it at the right.
 *
 * `pending` is a write this checkbox started and is waiting on (it keeps focus and refuses a second
 * change, pending.ts); `disabled` is a box that is unavailable for another reason.
 */
export function SwitchRow({
    label,
    hint,
    checked,
    onChange,
    pending,
    disabled,
    boxAt = 'start',
}: {
    label: ReactNode;
    hint?: ReactNode;
    checked: boolean;
    onChange: ChangeEventHandler<HTMLInputElement>;
    pending?: boolean;
    disabled?: boolean;
    boxAt?: 'start' | 'end';
}) {
    const hintId = useId();
    const hasHint = hint !== undefined && hint !== null;
    const box = (
        <Checkbox
            boxSize="lg"
            checked={checked}
            onChange={onChange}
            pending={pending}
            disabled={disabled}
            aria-describedby={hasHint ? hintId : undefined}
            className="flex-none"
        />
    );
    return (
        <div>
            <label className={cn('flex min-h-control-44px items-center gap-3 py-1 text-base text-text', boxAt === 'end' && 'justify-between')}>
                {boxAt === 'start' ? box : null}
                <span className="min-w-0">{label}</span>
                {boxAt === 'end' ? box : null}
            </label>
            {hasHint ? (
                // Under the label, not the box: the large box (20px) and the row's gap (12px).
                <p id={hintId} className={cn('text-text-muted', PHONE_FIELD_TEXT.note, boxAt === 'start' && 'pl-8')}>{hint}</p>
            ) : null}
        </div>
    );
}
