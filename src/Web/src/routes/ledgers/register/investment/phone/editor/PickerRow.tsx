import { useId, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

import { FieldLabel } from '@/components/ui/FieldLabel';
import { FIELD_ERROR_CLASS, useFieldSizeClass, useFieldText } from '@/components/ui/fieldSize';
import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';

/** The chevron every phone row that opens a picker sheet ends in: a picker row, the Fee category
 *  row and a Filter list row. One component, so the glyph, size and colour cannot differ. */
export function PickerChevron() {
    return <ChevronDown className="size-icon-lg flex-none text-text-subtle" aria-hidden />;
}

/**
 * A field whose value is chosen in a sheet: its caption, then a 48px row showing the value
 * (or the placeholder) with a down chevron, and a tap opens the picker. The row is a button,
 * not a combobox: nothing is typed into it. Every row that opens a picker sheet ends in the
 * same chevron, whatever the sheet holds.
 *
 * A press while a save is in flight is refused and the row keeps focus (pending.ts).
 *
 * The caption is the `label`, or a `caption` a caller draws (a Tags caption that says whose
 * tags are shown), which then names the row through `htmlFor` and `id`.
 */
export function PickerRow({
    label, caption, id, value, valueNode, placeholder, error, pending, onOpen, describedBy,
}: {
    label: string;
    /** In place of the plain caption; it must point at this row (`htmlFor` = `id`). */
    caption?: ReactNode;
    /** The row's DOM id, for a caption of the caller's. */
    id?: string;
    /** What is picked, as text; null while nothing is. */
    value: string | null;
    /** What is picked, drawn (a tag line), in place of the text; `value` still says whether
     *  anything is picked. */
    valueNode?: ReactNode;
    placeholder: string;
    error?: string | null;
    pending: boolean;
    onOpen?: () => void;
    /** The id of a line that describes the row too. */
    describedBy?: string;
}) {
    const labelId = useId();
    const valueId = useId();
    const errorId = useId();
    const sizeClass = useFieldSizeClass();
    const { note } = useFieldText();
    const pendingProps = usePendingButtonProps();
    const described = [error ? errorId : null, describedBy ?? null, caption !== undefined ? valueId : null]
        .filter((s): s is string => s !== null)
        .join(' ');
    return (
        <div className="flex min-w-0 flex-col gap-1.5 text-xs">
            {caption ?? <FieldLabel id={labelId}>{label}</FieldLabel>}
            <button
                id={id}
                type="button"
                aria-haspopup="dialog"
                aria-labelledby={caption === undefined ? `${labelId} ${valueId}` : undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={described === '' ? undefined : described}
                {...pendingProps(pending, onOpen)}
                className={cn(
                    'flex h-control-28px w-full items-center justify-between gap-2.5 rounded border bg-surface px-2 text-left text-xs',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                    error ? 'border-state-danger' : 'border-border',
                    sizeClass,
                )}
            >
                {valueNode !== undefined ? (
                    <span id={valueId} className="flex min-w-0 flex-1 items-center">{valueNode}</span>
                ) : (
                    <span id={valueId} className={cn('min-w-0 truncate', value === null && 'text-text-subtle')}>
                        {value ?? placeholder}
                    </span>
                )}
                <PickerChevron />
            </button>
            {error ? (
                <span id={errorId} className={cn(FIELD_ERROR_CLASS, note)}>
                    {error}
                </span>
            ) : null}
        </div>
    );
}
