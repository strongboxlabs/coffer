import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';

/**
 * A fact and its value on a phone: the label at the left in the muted colour, the value at the
 * right, and neither is cut: a value that does not fit wraps within its own half. `mono` is for a
 * value the desktop draws in mono (a key id, a version, an address); a long unbroken string then
 * breaks anywhere, where words break between words. `stacked` puts the value on its own line under
 * the label, left-aligned, for a string too long to sit beside one (a fingerprint). The rows of a
 * list divide with a hairline. `field` is one fact drawn as a form field's box (ADR-0135, Public
 * pages on a phone): bordered and rounded as the inputs above and below it are, 48px tall at the
 * least, its text 16px and centred in the box, not a row of a list.
 */
export function KeyValueRow({
    label,
    mono = false,
    stacked = false,
    field = false,
    children,
}: {
    label: ReactNode;
    mono?: boolean;
    stacked?: boolean;
    field?: boolean;
    children: ReactNode;
}) {
    // One description list per row, so a row is valid on its own and a stack of them needs no wrapper.
    return (
        <dl
            className={cn(
                'border-b border-border py-2 text-sm last:border-b-0',
                stacked ? 'flex flex-col gap-1' : 'flex items-baseline justify-between gap-4',
                field && 'min-h-control-48px items-center rounded border px-3 py-0 text-base last:border-b',
            )}
        >
            <dt className="flex-none text-text-muted">{label}</dt>
            <dd
                className={cn(
                    'min-w-0',
                    stacked ? 'text-left' : 'text-right',
                    mono ? 'break-all font-mono text-[0.8125rem]' : 'break-words',
                )}
            >
                {children}
            </dd>
        </dl>
    );
}
