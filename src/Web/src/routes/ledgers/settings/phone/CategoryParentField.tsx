import { useId } from 'react';

import { Checkbox } from '@/components/ui/Checkbox';
import { FieldLabel } from '@/components/ui/FieldLabel';

import { PickerRow } from '../../register/investment/phone/editor/PickerRow';

/**
 * The Parent control of the Create and Move sheets, the desktop's pair drawn for a thumb: the
 * caption, the 44px "Top level (no parent)" checkbox row and, under it, a picker row that opens the
 * category sheet. The desktop greys its picker while Top level is ticked; the row is held the same
 * way here (a press is refused and it reads as unavailable), so a parent chosen earlier is kept for
 * when the box is cleared.
 *
 * The caption belongs to the picker row (`htmlFor`), so the row is named by it and described by the
 * parent it shows, though the checkbox sits between the two as it does on the desktop.
 */
export function CategoryParentField({
    label, topLevel, onTopLevel, value, placeholder, pending, onOpen,
}: {
    /** "Parent" on a create, "New parent" on a move. */
    label: string;
    topLevel: boolean;
    onTopLevel: (next: boolean) => void;
    /** The chosen parent's path, or null while none is. */
    value: string | null;
    placeholder: string;
    /** The sheet's request is in flight. */
    pending: boolean;
    onOpen: () => void;
}) {
    const rowId = useId();
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            <FieldLabel htmlFor={rowId}>{label}</FieldLabel>
            <Checkbox
                boxSize="lg"
                label="Top level (no parent)"
                checked={topLevel}
                pending={pending}
                onChange={(e) => onTopLevel(e.target.checked)}
                wrapperClassName="min-h-control-44px gap-3 text-base text-text"
            />
            <PickerRow
                label={label}
                // The caption above is this row's label; an empty one keeps the row from drawing a second.
                caption={<></>}
                id={rowId}
                value={value}
                placeholder={placeholder}
                pending={pending || topLevel}
                onOpen={onOpen}
            />
        </div>
    );
}
