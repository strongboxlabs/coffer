import type { ReactNode } from 'react';

import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { cn } from '@/lib/cn';

import { useCopy } from './useCopy';

/**
 * A long string the reader copies (an address, a token, a key) on a phone: the string in mono that
 * wraps, where the desktop cuts it short, and under it a 48px Copy button at the full width. The
 * button reads "Copy", then "Copied", as the desktop's do; when the clipboard cannot be reached the
 * caller's own sentence says so under the buttons (`unsupportedNote`: each desktop screen has its
 * own words for it).
 *
 * `copyLabel` is the button's word where the desktop's is longer ("Copy to clipboard"). `children`
 * are further stacked actions under Copy at the same width (the welcome panel's Download). `label`
 * names the string for a screen reader.
 */
export function CopyBlock({
    value,
    label,
    copyLabel = 'Copy',
    unsupportedNote,
    children,
}: {
    value: string;
    label?: string;
    copyLabel?: string;
    unsupportedNote: string;
    children?: ReactNode;
}) {
    const { state, copy } = useCopy(value);
    return (
        <div className="flex flex-col gap-3">
            <code
                aria-label={label}
                className="block select-all break-all rounded border border-border bg-surface-muted p-3 font-mono text-[0.8125rem] leading-snug text-text"
            >
                {value}
            </code>
            <Button type="button" variant="secondary" size="touch" className="w-full" onClick={() => void copy()}>
                {state === 'copied' ? 'Copied' : copyLabel}
            </Button>
            {children}
            {state === 'unsupported' ? (
                <span role="status" className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                    {unsupportedNote}
                </span>
            ) : null}
        </div>
    );
}
