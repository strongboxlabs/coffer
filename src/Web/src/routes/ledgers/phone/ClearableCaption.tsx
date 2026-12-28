import type { ReactNode } from 'react';

import { FieldLabel } from '@/components/ui/FieldLabel';

import { PhoneTextButton } from '../home/phone/phoneParts';

/**
 * A field's caption with, while the field holds a value that may be emptied, a "Clear" at the right
 * end of the same line (ADR-0135, the account editor sheet). The desktop empties an optional date or
 * pick from its own control; a phone's date field and picker row cannot, so every such field takes
 * its Clear from here and draws it in the one place: the caption's line, so the field is no taller
 * than one without it.
 *
 * The button is a 44px target placed over the caption's line, centred on it and at its right end
 * (absolutely, so it takes no height), above the field's own box, so it is as easy to hit as any
 * text button without lengthening the line.
 *
 * `htmlFor` is the field's id (the caption names it); `clearLabel` names the button ("Clear Opened
 * on"); `onClear` is absent while there is nothing to empty.
 */
export function ClearableCaption({
    htmlFor, id, children, clearLabel, onClear, pending,
}: {
    htmlFor: string;
    /** The caption's own id, for a field that is named by it (a picker row). */
    id?: string;
    children: ReactNode;
    clearLabel: string;
    onClear?: () => void;
    pending: boolean;
}) {
    return (
        <div className="relative flex items-center justify-between gap-2">
            <FieldLabel id={id} htmlFor={htmlFor}>{children}</FieldLabel>
            {onClear !== undefined ? (
                <PhoneTextButton
                    textSize="note"
                    pending={pending}
                    aria-label={clearLabel}
                    onClick={onClear}
                    className="absolute right-0 top-1/2 z-10 -translate-y-1/2"
                >
                    Clear
                </PhoneTextButton>
            ) : null}
        </div>
    );
}
