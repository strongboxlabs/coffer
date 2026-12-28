import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import type { SimilarPayeeDto } from '@/lib/types';

import { similarChipParts } from '../../../../bank-edit/fields/similarChipParts';

/**
 * The "Similar:" chips under Payee on a phone: payees this ledger has used for rows like this
 * one, each at the 44px touch size. What a chip says (`similarChipParts`) and what a tap does
 * (`onApply`, the editor's `applyRecalled`) are the desktop panel's own; this draws them.
 * Nothing is drawn when there are no suggestions. A chip shows "→ account" only when a tap
 * will apply it (`showsCounterparty`), so a chip never claims what it then skips.
 */
export function SimilarChips({
    suggestions, accountPaths, pending, showsCounterparty, onApply,
}: {
    suggestions: readonly SimilarPayeeDto[];
    accountPaths: ReadonlyMap<string, string>;
    /** The editor's save is in flight: the chips keep focus and refuse a pick (pending.ts). */
    pending: boolean;
    showsCounterparty: (suggestion: SimilarPayeeDto) => boolean;
    onApply: (suggestion: SimilarPayeeDto) => void;
}) {
    const pendingProps = usePendingButtonProps();
    if (suggestions.length === 0) return null;
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 text-[0.8125rem]">
            <span className="text-text-subtle">Similar:</span>
            {suggestions.map((s) => {
                const parts = similarChipParts(s, accountPaths, showsCounterparty(s));
                return (
                    <button
                        key={`${s.payee}::${s.counterpartyAccountId}`}
                        type="button"
                        {...pendingProps(pending, () => onApply(s))}
                        title={parts.title}
                        className={cn(
                            'inline-flex h-control-44px max-w-full items-center gap-1.5 rounded border border-border bg-surface px-3 text-text',
                            'active:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                            'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                        )}
                    >
                        <span className="min-w-0 truncate font-medium">{parts.payee}</span>
                        {parts.counterparty !== null ? (
                            <>
                                <span className="text-text-subtle">→</span>
                                <span className="min-w-0 truncate">{parts.counterparty}</span>
                            </>
                        ) : null}
                        {parts.countLabel !== null ? (
                            <span className="flex-none text-text-subtle">{parts.countLabel}</span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
}
