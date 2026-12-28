import { ChevronRight } from 'lucide-react';

import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import { formatSignedAmount } from '@/lib/money';

import { signedFigureText } from '../../../../bank-edit/bankSummary';
import type { PostingDraft } from '../../../../bank-edit/postingDraft';
import { amountIsRed } from '../../../../bank-edit/signedAmount';
import type { PostingIssue } from '../../../../bank-edit/validation';
import { COUNTERPARTY_PLACEHOLDER, firstMemoLine, tagCountLabel } from './splitLineText';

/**
 * One split line as a card: a number badge, the counterparty's full path (the desktop's own
 * placeholder while none is picked), the first line of its memo and its tag count under it, the
 * signed amount in the register's pairing (red when money out, plain when in, a dash while there is
 * none) and a chevron. 64 px tall; a tap opens the line's sheet (ADR-0134 D1 (a)).
 *
 * A card with a problem (ADR-0134 C24) has a red border and a red number badge, and its reason replaces the
 * memo line, in the validation's own hint words. The reason is the first of the line's defects, in
 * rule order: amount, counterparty, second amount.
 */
export function SplitLineCard({
    n, posting, path, currency, sumCurrency, issue, pending, onOpen, cardRef,
}: {
    n: number;
    posting: PostingDraft;
    /** The counterparty's full path; null while none is picked or it cannot be named. */
    path: string | null;
    /** The currency this line's Amount is in. */
    currency: string;
    /** The transaction's currency (the editor's `sourceTotal.currency`): a line in it prints no symbol. */
    sumCurrency: string;
    /** The line's first defect, if it has one. */
    issue: PostingIssue | undefined;
    pending: boolean;
    onOpen: () => void;
    cardRef?: (el: HTMLButtonElement | null) => void;
}) {
    const pendingProps = usePendingButtonProps();
    const typed = posting.amount.trim() === '' ? null : Number(posting.amount);
    const figure = typed === null || !Number.isFinite(typed) ? null : typed;
    const memo = firstMemoLine(posting.legMemo);
    const tags = tagCountLabel(posting.tags.length);
    const detail = [memo === '' ? null : memo, tags].filter((s): s is string => s !== null).join(' · ');
    const bad = issue !== undefined;
    // The card prints the bare figure, as the Amount box and the total under the cards do: a symbol
    // only on a line in another currency than the transaction. The name always has it.
    const figureText = figure === null ? '—'
        : currency === sumCurrency ? signedFigureText(figure, currency) : formatSignedAmount(figure, currency);
    const spokenFigure = figure === null ? '—' : formatSignedAmount(figure, currency);
    // The card's name leads with its number (a screen reader and a test find "Split line 2"), then says
    // what the line holds.
    const name = [`Split line ${n}`, path ?? COUNTERPARTY_PLACEHOLDER, spokenFigure, bad ? issue.hint : null]
        .filter((part): part is string => part !== null)
        .join(', ');
    return (
        <button
            ref={cardRef}
            type="button"
            data-line-key={posting.key}
            aria-label={name}
            {...pendingProps(pending, onOpen)}
            className={cn(
                'flex min-h-fixed-64px w-full items-center gap-3 rounded border bg-surface px-3 py-2 text-left',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                bad ? 'border-state-danger' : 'border-border active:bg-surface-hover',
            )}
        >
            <span
                aria-hidden
                className={cn(
                    'flex size-control-24px flex-none items-center justify-center rounded-full border text-[0.75rem] leading-none tabular-nums',
                    bad ? 'border-state-danger text-state-danger' : 'border-border text-text-muted',
                )}
            >
                {n}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn('truncate text-base font-medium leading-6', path === null && 'text-text-subtle')}>
                    {path ?? COUNTERPARTY_PLACEHOLDER}
                </span>
                {bad ? (
                    <span className="truncate text-[0.8125rem] leading-[1.3] text-state-danger">{issue.hint}</span>
                ) : detail !== '' ? (
                    <span className="truncate text-[0.8125rem] leading-[1.3] text-text-muted">{detail}</span>
                ) : null}
            </span>
            <span
                className={cn(
                    'flex-none font-mono text-base tabular-nums',
                    amountIsRed(posting.amount) ? 'text-state-danger' : 'text-text',
                    figure === null && 'text-text-muted',
                )}
            >
                {figureText}
            </span>
            <ChevronRight className="size-icon-lg flex-none text-text-subtle" aria-hidden />
        </button>
    );
}
