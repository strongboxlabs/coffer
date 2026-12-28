import type { ReactNode } from 'react';

import { FIELD_HINT_CLASS, useFieldText } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

// The small parts the security editors' phone sheets (the price editor and Edit security) are drawn
// from. Each takes the phone's field scope from the frame it is drawn in (`EditorSheetFrame`), so a
// note is 13px with no size of its own.

/** A line of explanation under a control, at the phone's note size; `danger` is a refusal's alert. */
export function SheetNote({ id, children, tone = 'muted' }: {
    id?: string;
    children: ReactNode;
    tone?: 'muted' | 'danger';
}) {
    const { note } = useFieldText();
    return (
        <p
            id={id}
            role={tone === 'danger' ? 'alert' : undefined}
            className={cn(FIELD_HINT_CLASS, note, tone === 'danger' ? 'text-state-danger' : 'text-text-muted')}
        >
            {children}
        </p>
    );
}
