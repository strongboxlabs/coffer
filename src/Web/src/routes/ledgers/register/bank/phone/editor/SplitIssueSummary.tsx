import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import type { CounterpartyWords } from '@/lib/counterparty';

import { issueGroups } from '../../../../bank-edit/issueGroups';
import type { PostingIssue } from '../../../../bank-edit/validation';

/**
 * The split's defects grouped by what is wrong ("Enter an amount: 11 18 24"), the same groups in the
 * same order as the desktop's strip (`bank-edit/issueGroups.ts`), with each line number a 44 px
 * link: a tap scrolls to that line's card and opens its "Split line N" sheet, where the field is
 * (ADR-0134 C23, the desktop's "row numbers focus the field"). Nothing is drawn while nothing is wrong.
 */
export function SplitIssueSummary({
    issues, counterparty, pending, onOpenLine,
}: {
    issues: readonly PostingIssue[];
    counterparty: Pick<CounterpartyWords, 'withArticle'>;
    pending: boolean;
    onOpenLine: (key: string) => void;
}) {
    const pendingProps = usePendingButtonProps();
    const groups = issueGroups(issues, counterparty);
    if (groups.length === 0) return null;
    return (
        <div
            role="group"
            aria-label="Problems with the splits"
            className={cn(
                'flex flex-col gap-1 rounded border border-state-danger/30 bg-state-danger-soft/60 px-3 py-1',
                'text-[0.8125rem] leading-[1.3] text-state-danger',
            )}
        >
            {groups.map(({ kind, label, hits }) => (
                <div key={`${kind}:${label}`} className="flex flex-wrap items-center gap-x-1">
                    <span aria-hidden className="font-bold">!</span>
                    <strong className="font-semibold">{label}:</strong>
                    {hits.map((issue) => (
                        <button
                            key={issue.key}
                            type="button"
                            // Names the posting, not just the digit: "11" tells a screen reader nothing.
                            aria-label={`${issue.message} Go to posting ${issue.n}.`}
                            {...pendingProps(pending, () => onOpenLine(issue.key))}
                            className={cn(
                                'flex min-h-control-44px min-w-control-44px items-center justify-center rounded px-1 font-semibold underline underline-offset-2',
                                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-state-danger',
                                'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                            )}
                        >
                            {issue.n}
                        </button>
                    ))}
                </div>
            ))}
        </div>
    );
}
