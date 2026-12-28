import { Fragment, useId } from 'react';

import { usePendingButtonProps } from '@/components/ui/pending';
import { cn } from '@/lib/cn';
import type { MergeCandidateDto } from '@/lib/types';

import type { BankMergeCandidateParts } from '../../../../bank-edit/bankMergeCandidateParts';
import {
    mergeCandidateSpans,
    type MergeCandidateSpan,
    type MergeCandidateSpanKey,
} from '../../../../investment-edit/mergeCandidateSpans';

/** The two lines of a card read left to right with the register's own separator. */
const JOIN = ' · ';

/** The parts of a line, each its own face (the desktop chip's, `mergeCandidateSpans`), read left to
 *  right with the separator between; the other account follows its arrow with a space. */
function Line({ parts }: { parts: readonly MergeCandidateSpan[] }) {
    return parts.map((p, i) => (
        <Fragment key={p.key}>
            {i > 0 ? (p.key === 'counterparty' ? ' ' : JOIN) : null}
            {p.node}
        </Fragment>
    ));
}

/** Which line of a card a part is on: the row's identity, then where its money went. */
const FIRST_LINE: ReadonlySet<MergeCandidateSpanKey> = new Set(['date', 'action', 'payee']);

/**
 * Merge candidates on a phone: the settled rows this fresh row could fold into, each a card at least
 * 64px tall, stacked (the investment editor's twin is `investment/phone/editor/MergeCandidates`).
 * A card reads as the candidate's register row, in the register's order and faces: the date and
 * payee on the first line, then `→` its counterparty (or "N splits") and the signed amount, which is
 * the edited row's own (the server matches on an equal sum) and is left off on a category's
 * register. A tap arms the merge, a second tap clears it. An empty ring on the right says a card
 * can be picked; the armed card's ring is filled with the chip's ✓, and under it a note says which
 * row survives, ending "Tap again to cancel." (the desktop chip's tooltip, which a touch screen
 * cannot hover to read). Nothing is drawn with no candidates.
 */
export function BankMergeCandidates({
    candidates, partsFor, selectedHeaderId, pending, onSelect,
}: {
    candidates: readonly MergeCandidateDto[];
    /** The editor's `merge.partsFor`: what a card says. Asked with 'tap' here. */
    partsFor: (candidate: MergeCandidateDto, input: 'click' | 'tap') => BankMergeCandidateParts;
    selectedHeaderId: string | null;
    /** The editor's save is in flight: the cards keep focus and refuse a pick (pending.ts). */
    pending: boolean;
    onSelect: (candidate: MergeCandidateDto) => void;
}) {
    const pendingProps = usePendingButtonProps();
    const noteId = useId();
    if (candidates.length === 0) return null;
    return (
        <div className="flex min-w-0 flex-col gap-2 text-[0.8125rem]">
            <span className="text-text-subtle">Merge candidates:</span>
            {candidates.map((c) => {
                const armed = selectedHeaderId === c.headerId;
                const parts = partsFor(c, 'tap');
                const { title } = parts;
                const spans = mergeCandidateSpans(parts);
                const first = spans.filter((span) => FIRST_LINE.has(span.key));
                const second = spans.filter((span) => !FIRST_LINE.has(span.key));
                const describedBy = armed ? `${noteId}-${c.headerId}` : undefined;
                return (
                    <div key={c.headerId} className="flex flex-col">
                        <button
                            type="button"
                            aria-pressed={armed}
                            aria-describedby={describedBy}
                            title={title}
                            {...pendingProps(pending, () => onSelect(c))}
                            className={cn(
                                'flex min-h-fixed-64px w-full items-center justify-between gap-3 rounded border px-3 py-2 text-left',
                                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                                'aria-disabled:cursor-not-allowed aria-disabled:opacity-50',
                                // The desktop chip's selected face (accent text and rule on the soft
                                // accent), with a ring besides: a thumb hides the rule.
                                armed
                                    ? 'border-accent bg-accent-soft text-accent ring-1 ring-accent'
                                    : 'border-border bg-surface text-text active:bg-surface-hover',
                            )}
                        >
                            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <span className="break-words text-[0.9375rem] leading-5"><Line parts={first} /></span>
                                <span className="break-words leading-[1.4]"><Line parts={second} /></span>
                            </span>
                            <span
                                aria-hidden
                                className={cn(
                                    'flex size-control-24px flex-none items-center justify-center rounded-full border-2',
                                    armed ? 'border-accent bg-accent text-text-inverse' : 'border-text-subtle',
                                )}
                            >
                                {armed ? <span className="text-base font-bold leading-none">✓</span> : null}
                            </span>
                        </button>
                        {armed ? (
                            <p id={describedBy} className="mx-0.5 mt-2 leading-[1.3] text-text-muted">{title}</p>
                        ) : null}
                    </div>
                );
            })}
        </div>
    );
}
