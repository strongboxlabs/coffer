import type { ReactNode, Ref } from 'react';

/**
 * One tab of a page's view bar (a `role="tablist"` nav of `border-b` under the page head):
 * the Reminders page's Upcoming and List, the security page's Holdings, Transactions and
 * Prices. `count` is a figure said beside the label, muted.
 */
export function ViewTab({ label, count, selected, onSelect, tabRef }: {
    label: string;
    count?: ReactNode;
    selected: boolean;
    onSelect: () => void;
    tabRef?: Ref<HTMLButtonElement>;
}) {
    return (
        <button
            ref={tabRef}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={onSelect}
            className={`-mb-px border-b-2 px-3 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${selected
                ? 'border-accent font-semibold text-text'
                : 'border-transparent text-text-muted hover:text-text'}`}
        >
            {label}
            {count !== undefined ? (
                <span className="ml-1.5 font-mono text-[0.6875rem] font-normal tabular-nums text-text-muted">{count}</span>
            ) : null}
        </button>
    );
}
