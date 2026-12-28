import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

import { AttentionDot } from '@/components/AttentionDot';
import { cn } from '@/lib/cn';
import type { AttentionSeverity } from '@/lib/useLedgerAttention';

/** What a row says needs a look: the desktop's dot, or the dot with its count beside it. */
export interface SectionAttention {
    kind: 'dot' | 'count';
    /** The number printed beside the dot, for `count`. */
    count?: number;
    /** The sentence that names the problem: the row's accessible name carries it after the label. */
    sentence: string;
    /**
     * The dot's weight: an outline for `warning`, filled for `critical`, as the desktop draws them
     * (ADR-0102). Warning when not given.
     */
    severity?: AttentionSeverity;
}

export interface SectionRow {
    id: string;
    label: string;
    /** Where the desktop's tab has an icon; none is drawn when it has none. */
    icon?: ReactNode;
    attention?: SectionAttention;
}

/**
 * The index of a page whose desktop drawing is a strip of tabs (ADR-0135 D1): one 44px row per
 * section, in the desktop's order, with the icon where the desktop has one, the label, the desktop's
 * attention dot or count, and a chevron at the right. A row is a button: the page decides where
 * opening it goes (`onOpen`), because the history rule (a section opened from the index steps back,
 * one opened by address is replaced) lives with each area.
 *
 * A row's accessible name is its label then its attention sentence, as the desktop tab's is.
 */
export function PhoneSectionIndex({
    title,
    rows,
    onOpen,
}: {
    /** What the index lists, for its accessible name ("System" reads "System sections"). */
    title: string;
    rows: readonly SectionRow[];
    onOpen: (id: string) => void;
}) {
    return (
        <nav aria-label={`${title} sections`}>
            <ul className="divide-y divide-border border border-border bg-surface">
                {rows.map((row) => (
                    <li key={row.id}>
                        <button
                            type="button"
                            onClick={() => onOpen(row.id)}
                            className="flex min-h-control-44px w-full items-center gap-3 px-4 py-1 text-left text-base text-text hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                        >
                            {row.icon !== undefined ? (
                                <span aria-hidden className="flex flex-none text-text-muted">{row.icon}</span>
                            ) : null}
                            <span className="min-w-0 flex-1">
                                {row.label}
                                {row.attention !== undefined ? (
                                    <>
                                        {/* A real space: the name is the label, then the sentence. */}
                                        {' '}
                                        <Attention label={row.label} attention={row.attention} />
                                    </>
                                ) : null}
                            </span>
                            <ChevronRight className="size-icon-md flex-none text-text-subtle" aria-hidden />
                        </button>
                    </li>
                ))}
            </ul>
        </nav>
    );
}

function Attention({ label, attention }: { label: string; attention: SectionAttention }) {
    const severity = attention.severity ?? 'warning';
    return (
        <span className="ml-1 inline-flex items-center gap-1 align-middle">
            <AttentionDot severity={severity} context={label} sentence={attention.sentence} />
            {attention.kind === 'count' && attention.count !== undefined ? (
                <span
                    aria-hidden
                    // The number keeps the state tokens, as the desktop's count does: it is a word on a surface.
                    className={cn(
                        'text-[0.6875rem] font-medium leading-none',
                        severity === 'critical' ? 'text-state-danger' : 'text-state-warning',
                    )}
                >
                    {attention.count}
                </span>
            ) : null}
        </span>
    );
}
