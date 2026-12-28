import type { ReactNode } from 'react';

import { cn } from '@/lib/cn';

/** One tab: its label and, when it has one, the count said under it. */
export interface StackedTab {
    readonly id: string;
    readonly label: string;
    /** The figure under the label, as the desktop's tab says it beside the label; none draws the label alone. */
    readonly count?: ReactNode;
}

/**
 * The phone's tab control for a page with a few views (a security's Holdings, Transactions
 * and Prices; Structure's Accounts, Categories and Tags): one full-width bar of equal
 * segments, each the label at 16px medium with its count under it at 13px in the desktop's
 * count face (`ViewTab`: mono, muted, tabular figures). A tab with no count is its label
 * alone, centred in the same 56px. It is ONE drawing at every phone width and for every
 * count, so a count never moves beside its label and no width has a second layout.
 *
 * The counts go under the labels because beside them the three tabs outgrow a 360px phone
 * (ADR-0135, stacked tab counts); stacked, the widest of each tab's two lines plus its
 * padding is what a tab needs, and the rest of the row is shared out by `flex-1`. Text is
 * `whitespace-nowrap`, and a tab is never narrower than its text (no `min-w-0` on it), so a
 * long count widens its tab and takes the room from the others; nothing wraps or is cut. The
 * bar itself is `min-w-0` so it cannot widen the page it sits in. jsdom cannot measure, so
 * the width at 360px is a preview-step measurement and these tests hold the classes that
 * produce it.
 *
 * It switches nothing itself: `onChange` is the page's, which writes the route (`replace`,
 * so Back leaves the page rather than walking its tabs). The chosen tab does not call it.
 */
export function StackedTabs({
    label,
    tabs,
    value,
    onChange,
}: {
    /** The bar's accessible name ("Security views", "Structure sections"). */
    label: string;
    tabs: readonly StackedTab[];
    /** The id of the chosen tab. */
    value: string;
    onChange: (id: string) => void;
}) {
    return (
        <div
            role="tablist"
            aria-label={label}
            className="flex w-full min-w-0 overflow-hidden rounded border border-border"
        >
            {tabs.map((tab, i) => {
                const selected = tab.id === value;
                return (
                    <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => { if (!selected) onChange(tab.id); }}
                        className={cn(
                            'flex min-h-fixed-56px flex-1 flex-col items-center justify-center px-3 text-center',
                            // The bar is one piece: its segments touch, a rule between them, so the ring
                            // is drawn inside its own segment.
                            'rounded-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                            i > 0 && 'border-l border-border',
                            // An unselected tab is muted, as the desktop's `ViewTab` draws it.
                            selected
                                ? 'bg-accent-soft text-accent-soft-text'
                                : 'bg-surface text-text-muted hover:text-text',
                        )}
                    >
                        <span className="whitespace-nowrap text-base font-medium">{tab.label}</span>
                        {tab.count !== undefined ? (
                            <span className="whitespace-nowrap font-mono text-[0.8125rem] font-normal tabular-nums text-text-muted">
                                {tab.count}
                            </span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
}
