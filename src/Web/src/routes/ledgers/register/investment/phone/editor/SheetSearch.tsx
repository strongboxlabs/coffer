import { useId } from 'react';

import { cn } from '@/lib/cn';

/**
 * The search field a picker sheet keeps in view above its list: 48px, 16px text (a smaller
 * size makes iOS zoom on focus), its caption for a screen reader only. `focused` puts the
 * keyboard up on open, for a picker whose list is found by typing (Security, Tags). It
 * carries no magnifier, as the desktop's typeaheads carry none.
 */
export function SheetSearch({
    label, value, onChange, placeholder, focused = false, maxLength,
}: {
    label: string;
    value: string;
    onChange: (next: string) => void;
    placeholder: string;
    focused?: boolean;
    maxLength?: number;
}) {
    const id = useId();
    return (
        <div className="px-4 py-2">
            <label htmlFor={id} className="sr-only">{label}</label>
            <input
                id={id}
                type="search"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={placeholder}
                maxLength={maxLength}
                autoFocus={focused}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                className={cn(
                    'h-control-48px w-full rounded border border-border bg-surface px-3 text-base',
                    // The desktop's typeaheads draw no browser clear mark either.
                    '[&::-webkit-search-cancel-button]:appearance-none',
                    'placeholder:text-text-subtle',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                )}
            />
        </div>
    );
}

/** A group heading in a picker list: the register list's own, small capitals in the subtle
 *  colour, at the phone's 13px, with no band behind it. */
export const SHEET_GROUP_HEADING =
    'px-4 pb-0.5 pt-2 text-[0.8125rem] font-semibold uppercase tracking-wider text-text-subtle';

/** A picker sheet's row: a tap target at least 52px tall, the picked row marked. */
export const SHEET_ROW = 'flex min-h-fixed-52px w-full items-center justify-between gap-3 px-4 py-2 text-left text-base';
