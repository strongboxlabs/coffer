import { useState } from 'react';

import { cn } from '@/lib/cn';

import { useSidewaysReach } from '../register/investment/phone/useSidewaysReach';

/**
 * Preformatted text on a phone, in mono: a YAML document, a command. Its lines keep their shape and
 * the block scrolls sideways, with the shipped fade at the right edge for as long as there is more
 * to reach (`useSidewaysReach`); it is a Tab stop so a keyboard can scroll it.
 *
 * `wrap` is for text the desktop wraps (release notes): the lines break to the width and there is
 * nothing to scroll. `label` names the block for a screen reader.
 */
export function CodeBlock({ label, wrap = false, children }: { label: string; wrap?: boolean; children: string }) {
    const [scroller, setScroller] = useState<HTMLElement | null>(null);
    const reach = useSidewaysReach(wrap ? null : scroller, children);
    return (
        <div className="relative min-w-0">
            <pre
                ref={setScroller}
                tabIndex={0}
                role="region"
                aria-label={label}
                className={cn(
                    'scrollbar-themed rounded border border-border bg-surface-muted p-3 font-mono text-[0.8125rem] leading-snug text-text',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                    wrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-pre',
                )}
            >
                {children}
            </pre>
            {reach.more ? (
                <div
                    aria-hidden
                    data-testid="code-block-fade"
                    className="pointer-events-none absolute inset-y-0 right-0 w-fixed-36px rounded-r bg-linear-to-r from-transparent to-surface-muted"
                />
            ) : null}
        </div>
    );
}
